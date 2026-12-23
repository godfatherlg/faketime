import { Notice, Plugin, TFile, normalizePath, type WorkspaceLeaf } from 'obsidian';
import {
    acceptCarryOver as engineAcceptCarryOver,
    archiveIfNeeded,
    addPoolBlock as engineAddPoolBlock,
    addPreset as engineAddPreset,
    addPresetInstanceToPool as engineAddPresetInstanceToPool,
    compactPresetSeries as engineCompactPresetSeries,
    completeCurrent as engineCompleteCurrent,
    dismissCarryOver as engineDismissCarryOver,
    extendCurrent as engineExtendCurrent,
    handleSuspendGap as engineHandleSuspendGap,
    insertBreak as engineInsertBreak,
    movePlanned as engineMovePlanned,
    movePoolItem as engineMovePoolItem,
    pauseCurrent as enginePauseCurrent,
    placePoolItem as enginePlacePoolItem,
    planExtraBlock as enginePlanExtraBlock,
    removePoolBlock as engineRemovePoolBlock,
    removePlannedBlock as engineRemovePlannedBlock,
    removePreset as engineRemovePreset,
    resumeCurrentAfterLoad,
    returnPlannedToPool as engineReturnPlannedToPool,
    schedulePoolBlock as engineSchedulePoolBlock,
    setPlannedOrder as engineSetPlannedOrder,
    snapshotCurrent,
    startPoolBlock as engineStartPoolBlock,
    startTowerBlock as engineStartTowerBlock,
    startBreakNow as engineStartBreakNow,
    updatePlannedBreakDuration as engineUpdatePlannedBreakDuration,
    updatePoolBlock as engineUpdatePoolBlock,
    updatePlannedBlock as engineUpdatePlannedBlock,
    updatePreset as engineUpdatePreset,
} from './src/engine';
import { isBackupData, normalizePluginData, normalizeSettings } from './src/storage';
import { contrastTextColor, currentElapsedSec, dateKey, summarizeDoneBlocks } from './src/timing';
import type { BlockKind, FtState, PluginData, PoolBlock, Quadrant, Settings, TowerBlock } from './src/types';
import { isChinese, tt, ttf } from './src/i18n';
import { FakeTimeView, MAIN_VIEW_TYPE } from './src/mainView';
import { STATS_VIEW_TYPE, StatsView } from './src/statsView';
import { FakeTimeSettingTab } from './src/settingsTab';
import { AddBlockModal, PresetModal } from './src/modals';
import { WHATS_NEW_VERSION, WhatsNewModal } from './src/whatsNew';
import { buildDayJournalSection, upsertManagedSection } from './src/journal';

const SUSPEND_THRESHOLD_SEC = 120;

function cloneData(data: PluginData): PluginData {
    return JSON.parse(JSON.stringify(data)) as PluginData;
}

export default class FakeTimePlugin extends Plugin {
    settings!: Settings;
    state!: FtState;
    private tickHandle: number | null = null;
    private tickCount = 0;
    private unloaded = false;
    private whatsNewTimer: number | null = null;
    private statusBarEl: HTMLElement | null = null;
    private lastNotifiedKey: string | null = null;
    private lastTickAt = Date.now();
    private rolloverPending = false;
    private saveQueue: Promise<void> = Promise.resolve();
    private lastSaveErrorNoticeAt = 0;
    private settingTab!: FakeTimeSettingTab;
    private openingMain = false;
    private openingStats = false;
    private breakStartInFlight = false;
    private sidebarSyncToken = 0;
    private sidebarOpenBySetting = false;
    private sidebarLayoutTimer: number | null = null;
    private lastImportError: 'invalid' | 'save' | null = null;
    private audioCtx: AudioContext | null = null;

    getLastImportError(): 'invalid' | 'save' | null {
        return this.lastImportError;
    }

    async onload(): Promise<void> {
        const now = Date.now();
        const raw: unknown = await this.loadData();
        const loaded = raw !== null && raw !== undefined;
        if (loaded && this.manifest.dir) {
            await this.app.vault.adapter
                .write(`${this.manifest.dir}/data.last-known-good.json`, JSON.stringify(raw, null, 2))
                .catch(() => undefined);
        }
        const data = normalizePluginData(raw, now);
        this.settings = data.settings;
        this.state = data.state;

        const todayKey = dateKey(now);
        if (this.state.dayKey < todayKey) {
            if (this.settings.journalAutoSave) {
                try {
                    await this.writeJournalFor(this.state, this.settings, false);
                } catch {
                    new Notice(tt('Could not write the journal note'));
                }
            }
            archiveIfNeeded(this.state, this.settings, now, this.state.lastActiveAt);
        } else if (this.state.dayKey === todayKey) {
            resumeCurrentAfterLoad(this.state, now);
        }
        this.lastTickAt = now;
        this.state.lastActiveAt = now;

        const currentVersion = this.manifest.version;
        const isUpdate = loaded && (this.settings.lastSeenVersion === ''
            ? true
            : this.settings.lastSeenVersion !== currentVersion);
        if (!loaded) this.settings.lastSeenVersion = currentVersion;
        if (isUpdate && WHATS_NEW_VERSION === currentVersion) {
            this.app.workspace.onLayoutReady(() => {
                if (this.unloaded) return;
                this.whatsNewTimer = window.setTimeout(() => {
                    this.whatsNewTimer = null;
                    if (this.unloaded || this.settings.lastSeenVersion === currentVersion) return;
                    this.settings.lastSeenVersion = currentVersion;
                    void this.persist().catch(() => this.reportSaveError());
                    this.showWhatsNewOffer(currentVersion);
                }, 1500);
            });
        } else if (isUpdate) {
            this.settings.lastSeenVersion = currentVersion;
        }

        this.registerView(MAIN_VIEW_TYPE, (leaf) => new FakeTimeView(leaf, this));
        this.registerView(STATS_VIEW_TYPE, (leaf) => new StatsView(leaf, this));
        this.settingTab = new FakeTimeSettingTab(this.app, this);
        this.addSettingTab(this.settingTab);

        this.addRibbonIcon('timer', tt('Time tower'), () => {
            void this.openMainView();
        });

        this.addCommand({
            id: 'open-time-tower',
            name: tt('Open time tower'),
            callback: () => { void this.openMainView(); },
        });
        this.addCommand({
            id: 'open-statistics',
            name: tt('Open statistics view'),
            callback: () => { void this.openStats(); },
        });
        this.addCommand({
            id: 'add-event',
            name: tt('New event'),
            callback: () => {
                new AddBlockModal(this.app, this, { mode: 'add', quadrant: 'q2' }).open();
            },
        });
        this.addCommand({
            id: 'quick-add-and-start',
            name: tt('Quick add and start now'),
            callback: () => {
                new AddBlockModal(this.app, this, { mode: 'add', quadrant: 'q2', startNowDefault: true }).open();
            },
        });
        this.addCommand({
            id: 'toggle-focus',
            name: tt('Start or pause focus'),
            callback: () => { void this.toggleFocus(); },
        });
        this.addCommand({
            id: 'complete-and-start-next',
            name: tt('Complete current and start next'),
            callback: () => { void this.completeAndStartNext(); },
        });
        this.addCommand({
            id: 'insert-short-break',
            name: tt('Start short break'),
            callback: () => { void this.startBreakNow('shortBreak'); },
        });
        this.addCommand({
            id: 'insert-long-break',
            name: tt('Start long break'),
            callback: () => { void this.startBreakNow('longBreak'); },
        });
        this.addCommand({
            id: 'pause-current',
            name: tt('Pause current block'),
            callback: () => { void this.pauseCurrent(); },
        });
        this.addCommand({
            id: 'complete-current',
            name: tt('Complete current block'),
            callback: () => { void this.completeCurrent(); },
        });
        this.addCommand({
            id: 'carry-over-unfinished',
            name: tt('Carry over unfinished tasks'),
            callback: () => { void this.acceptCarryOver(); },
        });
        this.addCommand({
            id: 'write-today-to-note',
            name: tt('Write today\'s tower to a note'),
            callback: () => { void this.writeTodayToJournal(); },
        });
        this.addCommand({
            id: 'manage-presets',
            name: tt('Manage preset blocks'),
            callback: () => { new PresetModal(this.app, this).open(); },
        });

        const statusBarEl = this.addStatusBarItem();
        statusBarEl.addClass('faketime-status-chip');
        statusBarEl.setAttribute('role', 'button');
        statusBarEl.setAttribute('tabindex', '0');
        statusBarEl.setAttribute('aria-label', tt('Open time tower'));
        statusBarEl.addEventListener('click', () => { void this.openMainView(); });
        statusBarEl.addEventListener('keydown', (event) => {
            if (event.key === 'Enter' || event.key === ' ') {
                event.preventDefault();
                void this.openMainView();
            }
        });
        this.statusBarEl = statusBarEl;
        this.updateStatusChip();

        if (this.settings.sidebarView) {
            this.app.workspace.onLayoutReady(() => {
                if (!this.unloaded) void this.syncSidebarView();
            });
        }
        this.registerEvent(this.app.workspace.on('layout-change', () => {
            if (this.sidebarLayoutTimer !== null) window.clearTimeout(this.sidebarLayoutTimer);
            this.sidebarLayoutTimer = window.setTimeout(() => {
                this.sidebarLayoutTimer = null;
                this.reconcileManuallyClosedSidebar();
            }, 500);
        }));

        try {
            await this.persist(now);
        } catch {
            this.reportSaveError();
        }
        this.tickHandle = this.registerInterval(window.setInterval(() => this.onTick(), 1000));
    }

    onunload(): void {
        this.unloaded = true;
        this.sidebarSyncToken++;
        if (this.tickHandle !== null) window.clearInterval(this.tickHandle);
        this.tickHandle = null;
        if (this.whatsNewTimer !== null) window.clearTimeout(this.whatsNewTimer);
        this.whatsNewTimer = null;
        if (this.sidebarLayoutTimer !== null) window.clearTimeout(this.sidebarLayoutTimer);
        this.sidebarLayoutTimer = null;
        this.statusBarEl = null;
        if (this.audioCtx) {
            void this.audioCtx.close().catch(() => undefined);
            this.audioCtx = null;
        }
        snapshotCurrent(this.state, Date.now());
        void this.enqueueSaveData(cloneData(this.buildData()));
    }

    private buildData(): PluginData {
        return { version: 1, settings: this.settings, state: this.state };
    }

    /** JSON backup text for settings, today's board and daily history. */
    exportDataJson(): string {
        snapshotCurrent(this.state, Date.now());
        return JSON.stringify(this.buildData(), null, 2);
    }

    private enqueueSaveData(data: PluginData): Promise<void> {
        const run = this.saveQueue.then(() => this.saveData(data));
        this.saveQueue = run.catch(() => undefined);
        return run;
    }

    private reportSaveError(): void {
        const now = Date.now();
        if (now - this.lastSaveErrorNoticeAt < 30_000) return;
        this.lastSaveErrorNoticeAt = now;
        new Notice(tt('Could not save plugin data; changes are kept in memory'));
    }

    /** Restore a JSON backup; returns false only when the text is not a valid backup. */
    async importDataJson(text: string): Promise<boolean> {
        let raw: unknown;
        try {
            raw = JSON.parse(text);
        } catch {
            return false;
        }
        this.lastImportError = null;
        if (!isBackupData(raw)) {
            this.lastImportError = 'invalid';
            return false;
        }

        const now = Date.now();
        const previous = cloneData(this.buildData());
        try {
            // Keep a file-level safety copy before touching anything.
            if (this.manifest.dir) {
                const backupPath = `${this.manifest.dir}/data.pre-import.json`;
                await this.app.vault.adapter.write(backupPath, JSON.stringify(previous, null, 2)).catch(() => undefined);
            }

            const candidate = normalizePluginData(raw, now);
            candidate.settings.lastSeenVersion = this.manifest.version;
            if (candidate.state.dayKey < dateKey(now)) {
                // Old backups: archive their done work, but keep unfinished tasks for today.
                archiveIfNeeded(candidate.state, candidate.settings, now);
                engineAcceptCarryOver(candidate.state);
            } else if (candidate.state.dayKey === dateKey(now)) {
                resumeCurrentAfterLoad(candidate.state, now);
            }
            candidate.state.lastActiveAt = now;

            // Persist the candidate first; only swap live state after the disk write succeeds.
            await this.enqueueSaveData(cloneData(candidate));
            this.settings = candidate.settings;
            this.state = candidate.state;
            this.lastNotifiedKey = null;
            this.lastTickAt = now;
            try {
                this.updateStatusChip();
                this.refreshViews();
                this.settingTab?.refreshTab();
            } catch { /* state is already persisted; views will catch up on next refresh */ }
            try {
                await this.syncSidebarView();
            } catch { /* data is already imported; sidebar sync is non-critical */ }
            this.showUndoNotice(tt('Data imported; click Undo to restore the pre-import state'), async () => {
                await this.restoreSnapshot(previous);
            });
            return true;
        } catch {
            this.lastImportError = 'save';
            return false;
        }
    }

    private async restoreSnapshot(snapshot: PluginData): Promise<void> {
        const copy = cloneData(snapshot);
        try {
            await this.enqueueSaveData(cloneData(copy));
            this.settings = copy.settings;
            this.state = copy.state;
            this.lastTickAt = Date.now();
            this.updateStatusChip();
            this.refreshViews();
            this.settingTab?.refreshTab();
            await this.syncSidebarView();
        } catch {
            this.reportSaveError();
        }
    }

    async persist(now = Date.now()): Promise<void> {
        snapshotCurrent(this.state, now);
        await this.enqueueSaveData(cloneData(this.buildData()));
    }

    private async commit(): Promise<void> {
        this.updateStatusChip();
        this.refreshViews();
        try {
            await this.persist();
        } catch {
            this.reportSaveError();
        }
    }

    private onTick(): void {
        if (this.unloaded || this.rolloverPending) return;
        const now = Date.now();
        const todayKey = dateKey(now);
        if (this.state.dayKey < todayKey) {
            void this.performRollover(now);
            return;
        }
        if (this.state.dayKey === todayKey) {
            if (engineHandleSuspendGap(this.state, now, this.lastTickAt, SUSPEND_THRESHOLD_SEC)) {
                this.lastTickAt = now;
                this.lastNotifiedKey = null;
                new Notice(tt('Inactive time was excluded from tracking'));
                void this.commit();
                return;
            }
        }
        this.lastTickAt = now;
        this.state.lastActiveAt = now;
        this.checkTimeUp(now);
        this.tickCount++;
        if (this.tickCount % 15 === 0) {
            void this.persist(now).catch(() => this.reportSaveError());
        }
    }

    private async performRollover(now: number): Promise<void> {
        this.rolloverPending = true;
        try {
            if (this.settings.journalAutoSave) {
                try {
                    await this.writeJournalFor(this.state, this.settings, false);
                } catch {
                    new Notice(tt('Could not write the journal note'));
                }
            }
            if (archiveIfNeeded(this.state, this.settings, now, this.lastTickAt)) {
                this.lastNotifiedKey = null;
                this.lastTickAt = now;
                await this.commit();
            }
        } finally {
            this.rolloverPending = false;
        }
    }

    /** Flash/beep once when the running block passes its planned duration. */
    private checkTimeUp(now: number): void {
        const current = this.state.tower.find((block) => block.status === 'current');
        if (!current) {
            this.lastNotifiedKey = null;
            return;
        }
        const key = `${current.id}:${Math.round(current.plannedSec)}`;
        if (this.lastNotifiedKey === key) return;
        const elapsed = currentElapsedSec(current, now);
        if (elapsed < current.plannedSec) return;
        this.lastNotifiedKey = key;
        const title = current.kind === 'shortBreak'
            ? tt('Short break')
            : current.kind === 'longBreak'
                ? tt('Long break')
                : current.title;
        if (this.settings.notifyOnFlash) {
            new Notice(ttf('Time is up: {title}', { title }));
            for (const leaf of this.app.workspace.getLeavesOfType(MAIN_VIEW_TYPE)) {
                if (leaf.view instanceof FakeTimeView) leaf.view.flashTimeUp(current.id);
            }
        }
        if (this.settings.notifyOnSound) this.playBeep();
    }

    previewSound(): void {
        this.playBeep();
    }

    private playBeep(): void {
        try {
            const Ctor = window.AudioContext;
            if (!Ctor) return;
            if (!this.audioCtx) this.audioCtx = new Ctor();
            const ctx = this.audioCtx;
            if (ctx.state === 'suspended') {
                void ctx.resume()
                    .then(() => { if (!this.unloaded && ctx.state !== 'closed') this.scheduleTones(ctx); })
                    .catch(() => undefined);
            } else if (ctx.state !== 'closed') {
                this.scheduleTones(ctx);
            }
        } catch {
            // Sound is optional; ignore audio device failures.
        }
    }

    private scheduleTones(ctx: AudioContext): void {
        try {
            const start = ctx.currentTime;
            const volume = Math.min(1, Math.max(0, (this.settings.notifyVolume ?? 60) / 100));
            if (volume <= 0) return;
            const soft = this.settings.notifyTone === 'soft';
            const tones = soft ? [660, 520] : [880, 1320];
            for (let i = 0; i < 2; i++) {
                const osc = ctx.createOscillator();
                const gain = ctx.createGain();
                const at = start + i * (soft ? 0.28 : 0.22);
                osc.type = soft ? 'sine' : 'triangle';
                osc.frequency.value = tones[i];
                gain.gain.setValueAtTime(0.0001, at);
                gain.gain.exponentialRampToValueAtTime(0.18 * volume, at + 0.02);
                gain.gain.exponentialRampToValueAtTime(0.0001, at + (soft ? 0.24 : 0.19));
                osc.connect(gain);
                gain.connect(ctx.destination);
                osc.onended = () => {
                    try {
                        osc.disconnect();
                        gain.disconnect();
                    } catch { /* already disconnected */ }
                };
                osc.start(at);
                osc.stop(at + (soft ? 0.26 : 0.2));
            }
        } catch { /* optional audio */ }
    }

    private showWhatsNewOffer(version: string): void {
        const notice = new Notice('', 12_000);
        notice.messageEl.empty();
        notice.messageEl.createSpan({ text: ttf('What\'s new in {version}', { version }) });
        const button = notice.messageEl.createEl('button', { cls: 'ft-undo-btn', text: tt('View details') });
        button.addEventListener('click', (event) => {
            event.stopPropagation();
            notice.hide();
            new WhatsNewModal(this.app, version).open();
        });
    }

    private updateStatusChip(): void {
        const el = this.statusBarEl;
        if (!el) return;
        const summary = summarizeDoneBlocks(this.state.tower, this.settings);
        el.setText(`faketime · ${ttf('Score {score}', { score: summary.score.toFixed(1) })}`);
        if (summary.mixedColor) {
            el.addClass('has-color');
            el.setCssStyles({
                backgroundColor: summary.mixedColor,
                color: contrastTextColor(summary.mixedColor),
            });
        } else {
            el.removeClass('has-color');
            el.setCssStyles({ backgroundColor: '', color: '' });
        }
    }

    refreshViews(): void {
        for (const leaf of this.app.workspace.getLeavesOfType(MAIN_VIEW_TYPE)) {
            if (leaf.view instanceof FakeTimeView) leaf.view.refresh();
        }
        for (const leaf of this.app.workspace.getLeavesOfType(STATS_VIEW_TYPE)) {
            if (leaf.view instanceof StatsView) leaf.view.refresh();
        }
    }

    private isMainAreaLeaf(leaf: WorkspaceLeaf): boolean {
        return leaf.getRoot() === this.app.workspace.rootSplit;
    }

    private isRightSidebarLeaf(leaf: WorkspaceLeaf): boolean {
        const right = this.app.workspace.rightSplit;
        return right != null && leaf.getRoot() === right;
    }

    /** Always open/reveal the full main-area page, never just a sidebar copy. */
    async openMainView(): Promise<void> {
        if (this.openingMain) return;
        this.openingMain = true;
        try {
            let leaf = this.app.workspace.getLeavesOfType(MAIN_VIEW_TYPE).find((item) => this.isMainAreaLeaf(item)) ?? null;
            if (!leaf) {
                leaf = this.app.workspace.getLeaf('tab');
                await leaf.setViewState({ type: MAIN_VIEW_TYPE, active: true });
            }
            void this.app.workspace.revealLeaf(leaf);
        } finally {
            this.openingMain = false;
        }
    }

    /** Open or close only right-sidebar copies according to the setting. */
    async syncSidebarView(): Promise<void> {
        const token = ++this.sidebarSyncToken;
        const sideLeaves = this.app.workspace.getLeavesOfType(MAIN_VIEW_TYPE)
            .filter((leaf) => this.isRightSidebarLeaf(leaf));
        if (!this.settings.sidebarView) {
            this.sidebarOpenBySetting = false;
            for (const leaf of sideLeaves) leaf.detach();
            return;
        }
        if (sideLeaves.length === 0) {
            const leaf = this.app.workspace.getRightLeaf(false);
            if (!leaf) return;
            await leaf.setViewState({ type: MAIN_VIEW_TYPE, active: false });
            if (this.unloaded || token !== this.sidebarSyncToken || !this.settings.sidebarView) return;
            this.app.workspace.rightSplit?.expand?.();
            void this.app.workspace.revealLeaf(leaf);
        } else {
            this.app.workspace.rightSplit?.expand?.();
            void this.app.workspace.revealLeaf(sideLeaves[0]);
        }
        this.sidebarOpenBySetting = true;
        if (!this.unloaded && token === this.sidebarSyncToken) this.refreshViews();
    }

    private reconcileManuallyClosedSidebar(): void {
        if (this.unloaded || !this.settings.sidebarView || !this.sidebarOpenBySetting) return;
        const stillOpen = this.app.workspace.getLeavesOfType(MAIN_VIEW_TYPE)
            .some((leaf) => this.isRightSidebarLeaf(leaf));
        if (stillOpen) return;
        // User closed the sidebar copy manually: reflect that in settings instead of reopening or lying.
        this.sidebarOpenBySetting = false;
        this.settings.sidebarView = false;
        this.settingTab?.refreshDomState();
        void this.persist().catch(() => this.reportSaveError());
    }

    async openStats(): Promise<void> {
        if (this.openingStats) return;
        this.openingStats = true;
        try {
            let leaf = this.app.workspace.getLeavesOfType(STATS_VIEW_TYPE)[0] ?? null;
            if (!leaf) {
                leaf = this.app.workspace.getLeaf('tab');
                await leaf.setViewState({ type: STATS_VIEW_TYPE, active: true });
            }
            void this.app.workspace.revealLeaf(leaf);
            if (leaf.view instanceof StatsView) leaf.view.refresh();
        } finally {
            this.openingStats = false;
        }
    }

    // --------------------------------------------------------------- journal

    private journalPath(date: string, settings: Settings): string {
        const folder = settings.journalFolder.trim().replace(/^\/+|\/+$/g, '');
        return normalizePath(folder ? `${folder}/${date}.md` : `${date}.md`);
    }

    private async writeJournalFor(state: FtState, settings: Settings, announce: boolean): Promise<string> {
        const folder = settings.journalFolder.trim().replace(/^\/+|\/+$/g, '');
        if (folder && !this.app.vault.getAbstractFileByPath(normalizePath(folder))) {
            try {
                await this.app.vault.createFolder(normalizePath(folder));
            } catch { /* another writer may have just created it */ }
        }
        const path = this.journalPath(state.dayKey, settings);
        const existing = this.app.vault.getAbstractFileByPath(path);
        let previousText: string | null = null;
        if (existing instanceof TFile) {
            previousText = await this.app.vault.read(existing);
        } else if (existing) {
            throw new Error('Journal path is not a file');
        }
        const inner = buildDayJournalSection(state.dayKey, state.tower, state.pool, settings, isChinese());
        const content = upsertManagedSection(previousText, state.dayKey, inner);
        if (existing instanceof TFile) {
            await this.app.vault.modify(existing, content);
        } else {
            await this.app.vault.create(path, content);
        }
        if (announce) new Notice(ttf('Journal note updated: {path}', { path }));
        return path;
    }

    async writeTodayToJournal(): Promise<void> {
        try {
            await this.writeJournalFor(this.state, this.settings, true);
        } catch {
            new Notice(tt('Could not write the journal note'));
        }
    }

    // --------------------------------------------------------------- mutations

    async addPoolBlock(input: { title: string; minutes: number; quadrant: Quadrant; noteLink?: string }): Promise<PoolBlock> {
        const block = engineAddPoolBlock(this.state, input);
        await this.commit();
        return block;
    }

    async addPresetBlock(preset: { title: string; minutes: number; quadrant: Quadrant }, quadrant?: Quadrant): Promise<void> {
        engineAddPresetInstanceToPool(this.state, preset, quadrant);
        await this.commit();
    }

    async addPresetToTower(preset: { title: string; minutes: number; quadrant: Quadrant }, position?: number): Promise<void> {
        const block = engineAddPresetInstanceToPool(this.state, preset, preset.quadrant);
        engineSchedulePoolBlock(this.state, block.id, position);
        await this.commit();
    }

    async updatePoolBlock(id: string, patch: { title?: string; minutes?: number; quadrant?: Quadrant; noteLink?: string }): Promise<void> {
        engineUpdatePoolBlock(this.state, id, patch);
        await this.commit();
    }

    async movePoolInQuadrant(id: string, delta: number): Promise<void> {
        if (engineMovePoolItem(this.state, id, delta)) await this.commit();
    }

    async movePoolToPosition(id: string, quadrant: Quadrant, beforeId?: string | null): Promise<void> {
        if (enginePlacePoolItem(this.state, id, quadrant, beforeId)) await this.commit();
    }

    private async restoreRemovedPool(block: PoolBlock, index: number, dayKey: string): Promise<void> {
        if (this.state.dayKey !== dayKey) {
            new Notice(tt('Undo is no longer available after midnight'));
            return;
        }
        if (this.state.pool.some((item) => item.id === block.id)) return;
        const copy = { ...block };
        this.state.pool.splice(Math.min(index, this.state.pool.length), 0, copy);
        engineCompactPresetSeries(this.state);
        await this.commit();
    }

    async removePoolBlock(id: string): Promise<void> {
        const index = this.state.pool.findIndex((block) => block.id === id);
        if (index < 0) return;
        const removed = this.state.pool[index];
        const dayKey = this.state.dayKey;
        if (engineRemovePoolBlock(this.state, id)) {
            await this.commit();
            this.showUndoNotice(ttf('Deleted "{title}"', { title: removed.title }), async () => {
                await this.restoreRemovedPool(removed, index, dayKey);
            });
        }
    }

    private showUndoNotice(message: string, undo: () => Promise<void>): void {
        const notice = new Notice('', 7000);
        notice.messageEl.empty();
        notice.messageEl.createSpan({ text: message });
        const button = notice.messageEl.createEl('button', {
            cls: 'ft-undo-btn',
            text: tt('Undo'),
        });
        button.addEventListener('click', (event) => {
            event.stopPropagation();
            notice.hide();
            void undo();
        });
    }

    async schedulePoolBlock(id: string, position?: number): Promise<void> {
        if (engineSchedulePoolBlock(this.state, id, position)) await this.commit();
    }

    private async settleInactiveBeforeAction(now: number): Promise<boolean> {
        const hasCurrent = this.state.tower.some((block) => block.status === 'current');
        if (!hasCurrent || this.state.dayKey !== dateKey(now)) return false;
        if (!engineHandleSuspendGap(this.state, now, this.lastTickAt, SUSPEND_THRESHOLD_SEC, false)) return false;
        this.lastTickAt = now;
        this.lastNotifiedKey = null;
        new Notice(tt('Inactive time was excluded from tracking'));
        await this.commit();
        return true;
    }

    async startPoolBlock(id: string): Promise<void> {
        await this.settleInactiveBeforeAction(Date.now());
        const running = this.state.tower.find((block) => block.status === 'current');
        if (engineStartPoolBlock(this.state, id, Date.now())) {
            await this.commit();
            if (running && running.kind === 'focus') {
                new Notice(ttf('Paused "{title}"; its remainder is first on the tower', { title: running.title }));
            }
        }
    }

    async startTowerBlock(id: string): Promise<void> {
        await this.settleInactiveBeforeAction(Date.now());
        const running = this.state.tower.find((block) => block.status === 'current');
        if (engineStartTowerBlock(this.state, id, Date.now())) {
            await this.commit();
            if (running && running.id !== id && running.kind === 'focus') {
                new Notice(ttf('Paused "{title}"; its remainder is first on the tower', { title: running.title }));
            }
        }
    }

    async toggleFocus(): Promise<void> {
        const current = this.state.tower.find((block) => block.status === 'current');
        if (current) {
            await this.pauseCurrent();
            return;
        }
        const nextPlanned = this.state.tower.find((block) => block.status === 'planned' && block.kind === 'focus');
        if (nextPlanned) {
            await this.startTowerBlock(nextPlanned.id);
            return;
        }
        const nextPool = this.state.pool[0];
        if (nextPool) {
            await this.startPoolBlock(nextPool.id);
            return;
        }
        new AddBlockModal(this.app, this, { mode: 'add', quadrant: 'q2', startNowDefault: true }).open();
    }

    async completeAndStartNext(): Promise<void> {
        if (!this.state.tower.some((block) => block.status === 'current')) {
            new Notice(tt('No running block'));
            return;
        }
        const nextPlanned = this.state.tower.find((block) => block.status === 'planned');
        await this.completeCurrent();
        if (nextPlanned && this.state.tower.some((block) => block.id === nextPlanned.id && block.status === 'planned')) {
            await this.startTowerBlock(nextPlanned.id);
            return;
        }
        const nextPool = this.state.pool[0];
        if (nextPool) await this.startPoolBlock(nextPool.id);
    }

    async pauseCurrent(): Promise<void> {
        const settled = await this.settleInactiveBeforeAction(Date.now());
        const currentBlock = this.state.tower.find((block) => block.status === 'current');
        if (!currentBlock && settled) return; // Already settled at sleep/away start with an explanation.
        const wasBreak = currentBlock ? currentBlock.kind !== 'focus' : false;
        const result = enginePauseCurrent(this.state, Date.now());
        if (!result.hadCurrent) {
            new Notice(tt('No running block'));
            return;
        }
        if (result.plannedRemainder) {
            new Notice(tt('Paused; the remainder is first on the tower'));
        } else if (wasBreak) {
            new Notice(tt('Break ended'));
        } else {
            new Notice(tt('Current block saved'));
        }
        await this.commit();
    }

    async completeCurrent(): Promise<void> {
        const settled = await this.settleInactiveBeforeAction(Date.now());
        if (!this.state.tower.some((block) => block.status === 'current') && settled) return;
        const done = engineCompleteCurrent(this.state, Date.now());
        if (!done) {
            new Notice(tt('No running block'));
            return;
        }
        if (this.settings.autoBreakAfterComplete && done.kind === 'focus') {
            engineInsertBreak(this.state, 'shortBreak', null, this.settings, true);
        }
        await this.commit();
    }

    async extendCurrent(seconds = 5 * 60): Promise<void> {
        if (!engineExtendCurrent(this.state, seconds, Date.now())) {
            new Notice(tt('No running block'));
            return;
        }
        await this.commit();
    }

    /**
     * End the running focus segment at `requestedAt` and add another block for
     * the same task with the exact minutes the user entered, first in the
     * reserved queue (does not start it automatically).
     */
    async planExtraBlock(
        blockId: string,
        requestedAt: number,
        minutes: number,
    ): Promise<{ ok: boolean; reason?: 'stale' | 'invalid' }> {
        if (!Number.isFinite(minutes) || minutes < 1 || minutes > 1440) return { ok: false, reason: 'invalid' };
        const now = Date.now();
        if (archiveIfNeeded(this.state, this.settings, now)) {
            await this.commit();
            return { ok: false, reason: 'stale' };
        }
        const current = this.state.tower.find((block) => block.status === 'current');
        if (!current || current.id !== blockId || current.kind !== 'focus') return { ok: false, reason: 'stale' };
        const endAt = Math.min(now, Math.max(requestedAt, current.runningSince ?? requestedAt));
        const result = enginePlanExtraBlock(this.state, endAt, Math.round(minutes));
        if (!result) return { ok: false, reason: 'invalid' };
        this.lastNotifiedKey = null;
        await this.commit();
        new Notice(ttf('Ended this segment; created a "{title}" block of {minutes} min at the top of the reserved queue', {
            title: result.next.title === 'Untitled' ? tt('Untitled') : result.next.title,
            minutes: Math.round(result.next.plannedSec / 60),
        }));
        return { ok: true };
    }

    async acceptCarryOver(): Promise<void> {
        const count = engineAcceptCarryOver(this.state);
        if (count === 0) {
            new Notice(tt('No unfinished tasks to carry over'));
            return;
        }
        await this.commit();
        new Notice(ttf('Carried over {count} unfinished task(s) to quadrants', { count }));
    }

    async dismissCarryOver(): Promise<void> {
        engineDismissCarryOver(this.state);
        await this.commit();
    }

    openNoteLink(link: string): void {
        void this.app.workspace.openLinkText(link, '', false);
    }

    /** Start a break immediately, pausing any running block and keeping its focus remainder first. */
    async startBreakNow(kind: 'shortBreak' | 'longBreak'): Promise<boolean> {
        if (this.breakStartInFlight) return false;
        this.breakStartInFlight = true;
        try {
            await this.settleInactiveBeforeAction(Date.now());
            const result = engineStartBreakNow(this.state, kind, this.settings, Date.now());
            if (!result.started) {
                const lines = [tt('Rest not ready yet')];
                if (result.eligibility.lowerNeededSec > 0) {
                    lines.push(ttf('Still need {min} min of work since the previous break', {
                        min: Math.max(1, Math.ceil(result.eligibility.lowerNeededSec / 60)),
                    }));
                }
                if (result.eligibility.upperNeededSec > 0) {
                    lines.push(ttf('Need {min} min of work before the next break', {
                        min: Math.max(1, Math.ceil(result.eligibility.upperNeededSec / 60)),
                    }));
                }
                new Notice(lines.join(' · '));
                return false;
            }
            this.lastNotifiedKey = null;
            await this.commit();
            return true;
        } finally {
            this.breakStartInFlight = false;
        }
    }

    async insertBreakAtSelection(kind: BlockKind, afterId: string | null): Promise<void> {
        const block = engineInsertBreak(this.state, kind, afterId, this.settings);
        if (!block) {
            new Notice(ttf('Break blocked: keep at least {count} min of work between breaks', {
                count: this.settings.breakCooldownMin,
            }));
            return;
        }
        await this.commit();
    }

    async movePlanned(id: string, delta: number): Promise<void> {
        if (engineMovePlanned(this.state, id, delta)) await this.commit();
    }

    async setPlannedOrder(ids: string[]): Promise<void> {
        if (engineSetPlannedOrder(this.state, ids)) await this.commit();
    }

    async returnPlannedToPool(id: string, quadrant?: Quadrant): Promise<void> {
        const target = this.state.tower.find((block) => block.id === id && block.status === 'planned');
        if (target && target.kind !== 'focus') {
            new Notice(tt('Breaks cannot go back to quadrants; edit duration or delete'));
            return;
        }
        if (engineReturnPlannedToPool(this.state, id, quadrant)) await this.commit();
    }

    async removePlannedBlock(id: string): Promise<void> {
        const indexInTower = this.state.tower.findIndex((block) => block.id === id && block.status === 'planned');
        if (indexInTower < 0) return;
        const removed = this.state.tower[indexInTower];
        const plannedBefore = this.state.tower.slice(0, indexInTower).filter((block) => block.status === 'planned').length;
        const dayKey = this.state.dayKey;
        if (engineRemovePlannedBlock(this.state, id)) {
            await this.commit();
            this.showUndoNotice(ttf('Deleted "{title}"', { title: removed.title }), async () => {
                if (this.state.dayKey !== dayKey) {
                    new Notice(tt('Undo is no longer available after midnight'));
                    return;
                }
                if (this.state.tower.some((block) => block.id === removed.id)) return;
                const plannedNow = this.state.tower.filter((block) => block.status === 'planned');
                const anchor = plannedNow[Math.min(plannedBefore, plannedNow.length)];
                const copy: TowerBlock = { ...removed };
                if (anchor) this.state.tower.splice(this.state.tower.indexOf(anchor), 0, copy);
                else this.state.tower.push(copy);
                engineCompactPresetSeries(this.state);
                await this.commit();
            });
        }
    }

    async updatePlannedBreakDuration(id: string, minutes: number): Promise<void> {
        if (engineUpdatePlannedBreakDuration(this.state, id, minutes)) await this.commit();
    }

    async updatePlannedBlock(id: string, patch: { title?: string; minutes?: number; quadrant?: Quadrant; noteLink?: string }): Promise<void> {
        engineUpdatePlannedBlock(this.state, id, patch);
        await this.commit();
    }

    async updateSettings(patch: Partial<Settings>): Promise<void> {
        this.settings = normalizeSettings({
            ...this.settings,
            ...patch,
            colors: { ...this.settings.colors, ...(patch.colors ?? {}) },
            scores: { ...this.settings.scores, ...(patch.scores ?? {}) },
        });
        await this.commit();
        if ('sidebarView' in patch) await this.syncSidebarView();
    }

    async addPreset(title: string, minutes: number, quadrant: Quadrant = 'q2'): Promise<void> {
        engineAddPreset(this.settings, title, minutes, quadrant);
        await this.commit();
    }

    async updatePreset(
        id: string,
        patch: { title?: string; minutes?: number; quadrant?: Quadrant },
    ): Promise<void> {
        engineUpdatePreset(this.settings, id, patch);
        await this.commit();
    }

    async removePreset(id: string, onRestored?: () => void): Promise<void> {
        const index = this.settings.presets.findIndex((preset) => preset.id === id);
        if (index < 0) return;
        const removed = this.settings.presets[index];
        const dayKey = this.state.dayKey;
        engineRemovePreset(this.settings, id);
        await this.commit();
        this.showUndoNotice(ttf('Deleted preset "{title}"', { title: removed.title }), async () => {
            if (this.state.dayKey !== dayKey) {
                new Notice(tt('Undo is no longer available after midnight'));
                return;
            }
            if (this.settings.presets.some((preset) => preset.id === removed.id)) return;
            this.settings.presets.splice(Math.min(index, this.settings.presets.length), 0, removed);
            await this.commit();
            onRestored?.();
        });
    }
}
