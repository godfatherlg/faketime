import { Notice, Plugin, TFile, normalizePath, type WorkspaceLeaf } from 'obsidian';
import {
    acceptCarryOver as engineAcceptCarryOver,
    archiveIfNeeded,
    addPoolBlock as engineAddPoolBlock,
    addPoolToParallelWatch as engineAddPoolToParallelWatch,
    adoptPresetSource as engineAdoptPresetSource,
    syncPresetSourceFields as engineSyncPresetSourceFields,
    addPlannedToParallelWatch as engineAddPlannedToParallelWatch,
    addPreset as engineAddPreset,
    addPresetInstanceToPool as engineAddPresetInstanceToPool,
    compactPresetSeries as engineCompactPresetSeries,
    normalizeMergedShortBlocks as engineNormalizeMergedShortBlocks,
    completeCurrent as engineCompleteCurrent,
    createSameNamePlannedBlock as engineCreateSameNamePlannedBlock,
    finishParallelHandling as engineFinishParallelHandling,
    parallelWatchView as engineParallelWatchView,
    removeParallelWatchToPool as engineRemoveParallelWatchToPool,
    propagateSourceWeight as enginePropagateSourceWeight,
    startParallelHandling as engineStartParallelHandling,
    promoteParallelWatchToMain as enginePromoteParallelWatchToMain,
    tickParallelWatches as engineTickParallelWatches,
    updateParallelWatchInterval as engineUpdateParallelWatchInterval,
    dismissCarryOver as engineDismissCarryOver,
    extendCurrent as engineExtendCurrent,
    handleSuspendGap as engineHandleSuspendGap,
    insertBreak as engineInsertBreak,
    interruptAdvisory as engineInterruptAdvisory,
    parallelAdvisory as engineParallelAdvisory,
    movePlanned as engineMovePlanned,
    movePoolItem as engineMovePoolItem,
    pauseCurrent as enginePauseCurrent,
    placePoolItem as enginePlacePoolItem,
    planExtraBlock as enginePlanExtraBlock,
    reorderPresetInQuadrant as engineReorderPresetInQuadrant,
    removePoolBlock as engineRemovePoolBlock,
    backfillDoneBlock as engineBackfillDoneBlock,
    deleteDoneBlock as engineDeleteDoneBlock,
    removePlannedBlock as engineRemovePlannedBlock,
    removePreset as engineRemovePreset,
    resumeCurrentAfterLoad,
    rolloverDoneOnly,
    returnPlannedToPool as engineReturnPlannedToPool,
    schedulePoolBlock as engineSchedulePoolBlock,
    setPlannedOrder as engineSetPlannedOrder,
    snapshotCurrent,
    startPoolBlock as engineStartPoolBlock,
    startTowerBlock as engineStartTowerBlock,
    startBreakNow as engineStartBreakNow,
    startNextPlanned as engineStartNextPlanned,
    startUrgentPlaceholder as engineStartUrgentPlaceholder,
    stopUrgentPlaceholder as engineStopUrgentPlaceholder,
    classifyUrgentBlock as engineClassifyUrgentBlock,
    updatePlannedBreakDuration as engineUpdatePlannedBreakDuration,
    updateDoneBlock as engineUpdateDoneBlock,
    updateDoneBreakDuration as engineUpdateDoneBreakDuration,
    updatePoolBlock as engineUpdatePoolBlock,
    updatePlannedBlock as engineUpdatePlannedBlock,
    updatePreset as engineUpdatePreset,
} from './src/engine';
import { isBackupData, normalizePluginData, normalizeSettings } from './src/storage';
import { contrastTextColor, currentElapsedSec, dateKey, elapsedDaySec, overtimeDurationInfo, summarizeDoneBlocks } from './src/timing';
import type { BlockKind, FtState, ParallelWatch, PluginData, PoolBlock, Quadrant, Settings, TodoItem, TowerBlock } from './src/types';
import { isChinese, tt, ttf } from './src/i18n';
import { FakeTimeView, MAIN_VIEW_TYPE } from './src/mainView';
import { STATS_VIEW_TYPE, StatsView } from './src/statsView';
import { FakeTimeSettingTab } from './src/settingsTab';
import { AddBlockModal, OvertimeRecordModal, PresetModal, UrgentClassifyModal } from './src/modals';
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
    private overtimePromptOpen = false;
    private pendingStartAfterOvertime: { kind: 'pool' | 'tower'; id: string } | null = null;
    private sidebarSyncToken = 0;
    private sidebarOpenBySetting = false;
    private sidebarWidthBeforeToggle: number | null = null;
    private sidebarLayoutTimer: number | null = null;
    private lastImportError: 'invalid' | 'save' | null = null;
    private audioCtx: AudioContext | null = null;
    /** In-memory undo stack of pre-action state snapshots (current session only). */
    private undoStack: Array<{ dayKey: string; json: string }> = [];
    private lastSerializedState = '';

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
            const hasCurrent = this.state.tower.some((block) => block.status === 'current');
            if (!hasCurrent && (this.state.parallel ?? []).length === 0) {
                if (this.settings.journalAutoSave) {
                    try {
                        await this.writeJournalFor(this.state, this.settings, false);
                    } catch {
                        new Notice(tt('Could not write the journal note'));
                    }
                }
                rolloverDoneOnly(this.state, this.settings, now);
            } else {
                // A task spanning midnight: keep timing without counting the offline gap.
                resumeCurrentAfterLoad(this.state, now);
            }
        } else if (this.state.dayKey === todayKey) {
            resumeCurrentAfterLoad(this.state, now);
        }
        this.lastTickAt = now;
        this.state.lastActiveAt = now;
        this.lastSerializedState = JSON.stringify(this.state);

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
        this.bindClockTabWidth();
        this.bindToggleKeys();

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
            id: 'start-urgent-placeholder',
            name: tt('Urgent placeholder'),
            callback: () => { void this.startUrgentPlaceholder(); },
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

    private async commit(options: { undo?: boolean; sideOnly?: boolean } = {}): Promise<void> {
        engineCompactPresetSeries(this.state);
        engineNormalizeMergedShortBlocks(this.state, this.settings);
        engineCompactPresetSeries(this.state);
        const json = JSON.stringify(this.state);
        if (options.undo !== false && this.lastSerializedState && json !== this.lastSerializedState) {
            const currentDay = this.state.dayKey;
            const previous = this.undoStack[this.undoStack.length - 1];
            if (!previous || previous.json !== this.lastSerializedState) {
                this.undoStack.push({ dayKey: currentDay, json: this.lastSerializedState });
                if (this.undoStack.length > 8) this.undoStack.shift();
            }
        }
        this.lastSerializedState = json;
        this.updateStatusChip();
        if (options.sideOnly) this.refreshSideViews();
        else this.refreshViews();
        try {
            await this.persist();
        } catch {
            this.reportSaveError();
        }
    }

    canUndo(): boolean {
        const top = this.undoStack[this.undoStack.length - 1];
        return Boolean(top && top.dayKey === this.state.dayKey);
    }

    async undoLast(): Promise<void> {
        const entry = this.undoStack[this.undoStack.length - 1];
        if (!entry) {
            new Notice(tt('Nothing to undo'));
            return;
        }
        if (entry.dayKey !== this.state.dayKey) {
            this.undoStack = [];
            new Notice(tt('Undo is no longer available after midnight'));
            return;
        }
        this.undoStack.pop();
        this.state = JSON.parse(entry.json) as FtState;
        this.lastNotifiedKey = null;
        this.lastSerializedState = entry.json;
        await this.commit({ undo: false });
        new Notice(tt('Undone'));
    }

    private onTick(): void {
        if (this.unloaded || this.rolloverPending) return;
        const now = Date.now();
        const todayKey = dateKey(now);
        const hasCurrent = this.state.tower.some((block) => block.status === 'current');
        // Midnight no longer force-closes the day: keep timing normally while a
        // task is running, and only roll over once nothing is being timed.
        if (this.state.dayKey < todayKey && !hasCurrent && (this.state.parallel ?? []).length === 0) {
            void this.performRollover(now);
            return;
        }
        if (engineHandleSuspendGap(this.state, now, this.lastTickAt, SUSPEND_THRESHOLD_SEC)) {
            this.lastTickAt = now;
            this.lastNotifiedKey = null;
            new Notice(tt('Inactive time was excluded from tracking'));
            void this.commit({ undo: false });
            return;
        }
        const watchEvents = engineTickParallelWatches(this.state, now, this.lastTickAt, this.settings);
        if (watchEvents.dueEvents.length > 0 || watchEvents.pulseEvents.length > 0) {
            this.lastTickAt = now;
            this.state.lastActiveAt = now;
            this.handleParallelReminderEvents(watchEvents);
            void this.commit({ undo: false });
            return;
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
            if (rolloverDoneOnly(this.state, this.settings, now)) {
                this.lastNotifiedKey = null;
                this.lastTickAt = now;
                await this.commit({ undo: false });
            }
        } finally {
            this.rolloverPending = false;
        }
    }

    /**
     * Midnight refresh on completion: archive yesterday's done blocks and move to
     * today, keeping unfinished tasks in place so auto-start can pick up next.
     * Runs before auto-start so a running next task never blocks the day change.
     */
    private async refreshDayBeforeAutoStart(now: number): Promise<void> {
        if (this.state.dayKey >= dateKey(now)) return;
        if (rolloverDoneOnly(this.state, this.settings, now)) {
            this.lastNotifiedKey = null;
            this.lastTickAt = now;
            await this.commit({ undo: false });
        }
    }

    private handleParallelReminderEvents(events: { dueEvents: ParallelWatch[]; pulseEvents: ParallelWatch[] }): void {
        const unique = new Map<string, ParallelWatch>();
        for (const watch of [...events.dueEvents, ...events.pulseEvents]) unique.set(watch.id, watch);
        if (unique.size === 0) return;
        const names = Array.from(unique.values()).map((watch) => (watch.title === 'Untitled' ? tt('Untitled') : watch.title));
        if (this.settings.parallelReminderSound) this.playBeep();
        new Notice(ttf('Time to check parallel watch: {titles}', {
            titles: names.join(isChinese() ? '、' : ', '),
        }));
    }

    /** Flash/beep once when the running block passes its planned duration. */
    private checkTimeUp(now: number): void {
        const current = this.state.tower.find((block) => block.status === 'current');
        // Open-ended blocks (parallel handling, urgent placeholder) have no
        // planned end, so they must never fire the "time is up" beep.
        if (!current || current.openEnded) {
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
        const summary = summarizeDoneBlocks(this.state.tower, this.settings, elapsedDaySec(Date.now()));
        el.setText(summary.score.toFixed(1));
        el.setAttr('title', ttf('Today score: {score} (click to open the time tower)', { score: summary.score.toFixed(1) }));
        if (summary.mixedColor) {
            el.addClass('has-color');
            el.setCssStyles({
                backgroundColor: summary.mixedColor,
                color: contrastTextColor(summary.mixedColor),
                borderColor: summary.mixedColor,
            });
        } else {
            el.removeClass('has-color');
            el.setCssStyles({ backgroundColor: '', color: '', borderColor: '' });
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

    private refreshSideViews(): void {
        for (const leaf of this.app.workspace.getLeavesOfType(MAIN_VIEW_TYPE)) {
            if (leaf.view instanceof FakeTimeView) leaf.view.refreshCompactSideOnly();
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
        // Never accumulate duplicate sidebar copies (e.g. after reload/toggle).
        for (const extra of sideLeaves.slice(1)) extra.detach();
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
            // Give the sidebar a comfortable default width on first open;
            // user resizes afterwards are left untouched.
        try {
            const split = this.app.workspace.rightSplit as unknown as { setSize?: (size: number) => void } | null;
            split?.setSize?.(this.settings.sidebarDefaultWidth);
        } catch { /* layout not ready */ }
            this.app.workspace.rightSplit?.expand?.();
            void this.app.workspace.revealLeaf(leaf);
        } else {
            this.app.workspace.rightSplit?.expand?.();
            void this.app.workspace.revealLeaf(sideLeaves[0]);
        }
        this.sidebarOpenBySetting = true;
        if (!this.unloaded && token === this.sidebarSyncToken) this.refreshViews();
    }

    private currentSidebarWidth(): number {
        const split = this.app.workspace.rightSplit as unknown as { size?: number; containerEl?: HTMLElement } | null;
        const size = typeof split?.size === 'number' ? split.size : (split?.containerEl?.clientWidth ?? 0);
        return Math.round(size);
    }

    private bindClockTabWidth(): void {
        // Single click activates the tab normally; double-clicking the clock icon
        // toggles the right sidebar between its current and default width.
        const onDoubleClick = (event: MouseEvent): void => {
            const target = event.target as HTMLElement | null;
            if (!target?.closest('.workspace-tab-header[data-type="faketime-view"] .workspace-tab-header-inner-icon')) return;
            const split = this.app.workspace.rightSplit as unknown as { setSize?: (size: number) => void } | null;
            if (typeof split?.setSize !== 'function') return;
            const current = this.currentSidebarWidth();
            if (current < 1) return;
            const targetWidth = Math.max(180, Math.min(600, Math.round(this.settings.sidebarDefaultWidth)));
            event.stopPropagation();
            event.preventDefault();
            if (Math.abs(current - targetWidth) > 2) {
                this.sidebarWidthBeforeToggle = current;
                split.setSize(targetWidth);
            } else if (this.sidebarWidthBeforeToggle !== null && Math.abs(this.sidebarWidthBeforeToggle - targetWidth) > 2) {
                const restore = this.sidebarWidthBeforeToggle;
                this.sidebarWidthBeforeToggle = null;
                split.setSize(restore);
            }
        };
        activeDocument.addEventListener('dblclick', onDoubleClick, true);
        this.register(() => activeDocument.removeEventListener('dblclick', onDoubleClick, true));
    }

    /** One document-level Space / Ctrl+Z handler for every faketime view (sidebar or main). */
    private bindToggleKeys(): void {
        const onKeyDown = (event: KeyboardEvent): void => {
            const target = event.target;
            if (target instanceof Element && target.closest('input, textarea, select, [contenteditable="true"]')) return;
            if (activeDocument.querySelector('.modal:not(.is-hidden)')) return;
            const inFaketime = !!this.app.workspace.getActiveViewOfType(FakeTimeView)
                || (target instanceof Element && !!target.closest('[data-type="faketime-view"]'))
                || !!activeDocument.activeElement?.closest?.('[data-type="faketime-view"]');
            if (!inFaketime) return;
            if (event.code === 'Space' || event.key === ' ') {
                if (event.repeat || event.ctrlKey || event.metaKey || event.altKey || event.shiftKey) return;
                event.preventDefault();
                void this.toggleFocus();
                return;
            }
            if ((event.ctrlKey || event.metaKey) && !event.altKey && !event.shiftKey && event.key.toLowerCase() === 'z') {
                event.preventDefault();
                void this.undoLast();
            }
        };
        activeDocument.addEventListener('keydown', onKeyDown, true);
        this.register(() => activeDocument.removeEventListener('keydown', onKeyDown, true));
    }

    async setSidebarWidthAsDefault(): Promise<void> {
        const current = this.currentSidebarWidth();
        if (current < 180 || current > 600) {
            new Notice(tt('Cannot read the current right sidebar width'));
            return;
        }
        await this.updateSettings({ sidebarDefaultWidth: current });
        this.settingTab?.refreshTab();
        new Notice(ttf('Sidebar default width set to {width} px', { width: current }));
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

    private syncPresetSource(sourceId: string | undefined, weight: number): void {
        if (!sourceId) return;
        const match = /^preset:(.+)$/.exec(sourceId);
        if (!match) return;
        if (this.settings.presets.some((preset) => preset.id === match[1])) {
            engineUpdatePreset(this.settings, match[1], { weight });
        }
    }

    async addPoolBlock(input: { title: string; minutes: number; quadrant: Quadrant; noteLink?: string; weight?: number }): Promise<PoolBlock> {
        const block = engineAddPoolBlock(this.state, input);
        await this.commit();
        return block;
    }

    async addPoolToParallel(id: string, intervalMin?: number): Promise<boolean> {
        const watch = engineAddPoolToParallelWatch(this.state, id, this.settings, intervalMin);
        if (!watch) {
            new Notice(tt('Cannot add to parallel watch with the current main task'));
            return false;
        }
        if (engineParallelAdvisory(this.state, watch.quadrant)) {
            new Notice(tt('Usually not recommended to parallel not-important work with important work'));
        }
        this.lastNotifiedKey = null;
        await this.commit();
        new Notice(ttf('"{title}" is now in parallel watch; reminds every {minutes} min', {
            title: watch.title === 'Untitled' ? tt('Untitled') : watch.title,
            minutes: Math.max(1, Math.round(watch.intervalMs / 60000)),
        }));
        return true;
    }

    async addPlannedToParallel(id: string): Promise<boolean> {
        const watch = engineAddPlannedToParallelWatch(this.state, id, this.settings);
        if (!watch) {
            new Notice(tt('Cannot add to parallel watch with the current main task'));
            return false;
        }
        this.lastNotifiedKey = null;
        await this.commit();
        new Notice(ttf('"{title}" is now in parallel watch; reminds every {minutes} min', {
            title: watch.title === 'Untitled' ? tt('Untitled') : watch.title,
            minutes: Math.max(1, Math.round(watch.intervalMs / 60000)),
        }));
        return true;
    }

    async removeParallelWatch(watchId: string): Promise<boolean> {
        const block = engineRemoveParallelWatchToPool(this.state, watchId);
        if (!block) return false;
        this.lastNotifiedKey = null;
        await this.commit();
        return true;
    }

    async updateParallelWatchInterval(watchId: string, minutes: number): Promise<boolean> {
        const watch = engineUpdateParallelWatchInterval(this.state, watchId, minutes);
        if (!watch) return false;
        await this.commit();
        return true;
    }

    async startParallelHandling(watchId: string): Promise<boolean> {
        const now = Date.now();
        if (archiveIfNeeded(this.state, this.settings, now)) {
            await this.commit();
            return false;
        }
        const watch = (this.state.parallel ?? []).find((item) => item.id === watchId);
        const current = this.state.tower.find((block) => block.status === 'current');
        if (!watch) {
            new Notice(tt('Parallel watch changed; nothing started'));
            return false;
        }
        if (!current) {
            const promoted = enginePromoteParallelWatchToMain(this.state, watch.id, now);
            if (!promoted) {
                new Notice(tt('Parallel watch changed; nothing started'));
                return false;
            }
            this.lastNotifiedKey = null;
            await this.commit();
            return true;
        }
        if (!engineParallelWatchView(this.state, watch).eligible) {
            new Notice(tt('Parallel watch needs a running main task'));
            return false;
        }
        if (overtimeDurationInfo(current, now)) {
            this.openOvertimePrompt('parallel', current.id, now, false, watchId);
            return true;
        }
        const paused = enginePauseCurrent(this.state, now);
        if (!paused.hadCurrent) return false;
        const parentChainId = paused.plannedRemainder?.chainId ?? paused.done?.chainId;
        const started = engineStartParallelHandling(this.state, watchId, Date.now(), parentChainId);
        if (!started) {
            new Notice(tt('Parallel watch changed; nothing started'));
            return false;
        }
        this.lastNotifiedKey = null;
        await this.commit();
        return true;
    }

    async finishParallelHandling(blockId: string, mode: 'temporary' | 'final'): Promise<boolean> {
        const current = this.state.tower.find((block) => block.status === 'current');
        if (!current || current.id !== blockId || !current.openEnded || !current.parallelWatchId) return false;
        const ended = engineFinishParallelHandling(this.state, Date.now(), mode);
        if (!ended) return false;
        engineStartNextPlanned(this.state, Date.now());
        this.lastNotifiedKey = null;
        await this.commit();
        return true;
    }

    async addPresetBlock(
        preset: { title: string; minutes: number; quadrant: Quadrant },
        quadrant?: Quadrant,
        minutesOverride?: number,
    ): Promise<void> {
        const minutes = typeof minutesOverride === 'number' && Number.isFinite(minutesOverride)
            ? Math.min(1440, Math.max(1, Math.round(minutesOverride)))
            : preset.minutes;
        engineAddPresetInstanceToPool(this.state, { ...preset, minutes }, quadrant);
        await this.commit({ sideOnly: true });
    }

    async addPresetToTower(
        preset: { title: string; minutes: number; quadrant: Quadrant },
        position?: number,
        minutesOverride?: number,
    ): Promise<void> {
        const minutes = typeof minutesOverride === 'number' && Number.isFinite(minutesOverride)
            ? Math.min(1440, Math.max(1, Math.round(minutesOverride)))
            : preset.minutes;
        const block = engineAddPresetInstanceToPool(this.state, { ...preset, minutes }, preset.quadrant);
        engineSchedulePoolBlock(this.state, block.id, position);
        await this.commit();
    }

    async instantiatePresetToPool(
        preset: { id?: string; title: string; minutes: number; quadrant: Quadrant; weight?: number },
        minutesOverride?: number,
    ): Promise<string> {
        const minutes = typeof minutesOverride === 'number' && Number.isFinite(minutesOverride)
            ? Math.min(1440, Math.max(1, Math.round(minutesOverride)))
            : preset.minutes;
        const block = engineAddPresetInstanceToPool(this.state, { ...preset, minutes }, preset.quadrant);
        await this.commit();
        return block.id;
    }

    async movePresetInQuadrant(id: string, beforeId: string | null): Promise<void> {
        if (engineReorderPresetInQuadrant(this.settings, id, beforeId)) {
            this.settings = normalizeSettings(this.settings);
            await this.commit();
        }
    }

    async updatePoolBlock(id: string, patch: { title?: string; minutes?: number; quadrant?: Quadrant; noteLink?: string; weight?: number }): Promise<void> {
        const sourceId = this.state.pool.find((block) => block.id === id)?.sourceId;
        engineUpdatePoolBlock(this.state, id, patch);
        if (patch.weight !== undefined) this.syncPresetSource(sourceId, patch.weight);
        await this.commit();
    }

    async movePoolInQuadrant(id: string, delta: number): Promise<void> {
        if (engineMovePoolItem(this.state, id, delta)) await this.commit();
    }

    async pinPoolInQuadrant(id: string): Promise<void> {
        const block = this.state.pool.find((item) => item.id === id);
        if (!block) return;
        const first = this.state.pool.find((item) => item.quadrant === block.quadrant && item.id !== id);
        if (enginePlacePoolItem(this.state, id, block.quadrant, first?.id)) await this.commit();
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
        await this.commit({ undo: false });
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

    /** Confirm the recorded minutes of an overtime current block before a start action interrupts it. */
    private confirmOvertimeBeforeStart(kind: 'pool' | 'tower', id: string): boolean {
        const now = Date.now();
        const current = this.state.tower.find((block) => block.status === 'current');
        if (current && !current.openEnded && overtimeDurationInfo(current, now)) {
            if (this.openOvertimePrompt('pause', current.id, now, false)) {
                this.pendingStartAfterOvertime = { kind, id };
                return true;
            }
            return false;
        }
        return false;
    }

    async startPoolBlock(id: string): Promise<void> {
        if (this.confirmOvertimeBeforeStart('pool', id)) return;
        await this.settleInactiveBeforeAction(Date.now());
        const running = this.state.tower.find((block) => block.status === 'current');
        const incoming = this.state.pool.find((block) => block.id === id);
        const advise = Boolean(running && running.kind === 'focus' && engineInterruptAdvisory(this.state, incoming?.quadrant));
        if (engineStartPoolBlock(this.state, id, Date.now())) {
            if (advise) new Notice(tt('Usually not recommended to interrupt urgent work with non-urgent work'));
            await this.commit();
            if (running && running.kind === 'focus') {
                new Notice(ttf('Paused "{title}"; its remainder is first on the tower', { title: running.title }));
            }
        }
    }

    async startTowerBlock(id: string): Promise<void> {
        if (this.confirmOvertimeBeforeStart('tower', id)) return;
        await this.settleInactiveBeforeAction(Date.now());
        const running = this.state.tower.find((block) => block.status === 'current');
        const incoming = this.state.tower.find((block) => block.id === id);
        const advise = Boolean(running && running.id !== id && running.kind === 'focus' && engineInterruptAdvisory(this.state, incoming?.quadrant));
        if (engineStartTowerBlock(this.state, id, Date.now())) {
            if (advise) new Notice(tt('Usually not recommended to interrupt urgent work with non-urgent work'));
            await this.commit();
            if (running && running.id !== id && running.kind === 'focus') {
                new Notice(ttf('Paused "{title}"; its remainder is first on the tower', { title: running.title }));
            }
        }
    }

    async toggleFocus(): Promise<void> {
        const current = this.state.tower.find((block) => block.status === 'current');
        if (current) {
            if (current.openEnded && current.parallelWatchId) {
                new Notice(tt('Parallel handling is running: use "Done for now, go back" or "Finish completely, go back" to end it'));
                return;
            }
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
        await this.completeCurrent({ forceStartNext: true });
    }

    clearOvertimePrompt(): void {
        this.overtimePromptOpen = false;
        this.pendingStartAfterOvertime = null;
    }

    private openOvertimePrompt(
        action: 'complete' | 'pause' | 'parallel',
        blockId: string,
        clickedAt: number,
        forceStartNext: boolean,
        watchId?: string,
    ): boolean {
        if (this.overtimePromptOpen) return false;
        const current = this.state.tower.find((block) => block.status === 'current');
        if (!current || current.id !== blockId) return false;
        this.overtimePromptOpen = true;
        new OvertimeRecordModal(this.app, this, {
            action,
            blockId,
            clickedAt,
            forceStartNext,
            ...(watchId ? { watchId } : {}),
        }).open();
        return true;
    }

    async finishOvertimeAction(
        action: 'complete' | 'pause' | 'parallel',
        blockId: string,
        clickedAt: number,
        minutes: number,
        forceStartNext = false,
        watchId?: string,
    ): Promise<{ ok: boolean; reason?: 'stale' | 'invalid' }> {
        this.overtimePromptOpen = false;
        if (!Number.isFinite(minutes) || minutes < 1 || minutes > 1440) return { ok: false, reason: 'invalid' };
        const now = Date.now();
        if (archiveIfNeeded(this.state, this.settings, now)) {
            await this.commit();
            return { ok: false, reason: 'stale' };
        }
        const current = this.state.tower.find((block) => block.status === 'current');
        if (!current || current.id !== blockId) return { ok: false, reason: 'stale' };
        const clickedInfo = overtimeDurationInfo(current, Math.min(now, Math.max(clickedAt, current.runningSince ?? clickedAt)));
        if (clickedInfo && Math.round(minutes) > clickedInfo.maxMinutes) return { ok: false, reason: 'invalid' };
        const endAt = Math.min(now, Math.max(clickedAt, current.runningSince ?? clickedAt));
        const recordedSec = Math.round(minutes) * 60;
        if (action === 'parallel') {
            const watch = (this.state.parallel ?? []).find((item) => item.id === watchId);
            if (!watch || !engineParallelWatchView(this.state, watch).eligible) return { ok: false, reason: 'stale' };
            const paused = enginePauseCurrent(this.state, endAt, recordedSec, true);
            if (!paused.hadCurrent) return { ok: false, reason: 'stale' };
            const parentChainId = paused.plannedRemainder?.chainId ?? paused.done?.chainId ?? current.chainId;
            const started = engineStartParallelHandling(this.state, watch.id, Date.now(), parentChainId);
            if (!started) return { ok: false, reason: 'stale' };
            this.lastNotifiedKey = null;
            await this.commit();
            return { ok: true };
        }
        if (action === 'pause') {
            const wasBreak = current.kind !== 'focus';
            const result = enginePauseCurrent(this.state, endAt, recordedSec, true);
            if (!result.hadCurrent) return { ok: false, reason: 'stale' };
            const pending = this.pendingStartAfterOvertime;
            this.pendingStartAfterOvertime = null;
            if (!pending) {
                new Notice(wasBreak ? tt('Break ended') : tt('Block completed'));
                if (!wasBreak && this.settings.autoBreakAfterComplete) {
                    engineInsertBreak(this.state, 'shortBreak', null, this.settings, true);
                }
                await this.refreshDayBeforeAutoStart(now);
                if (this.settings.autoStartNext) engineStartNextPlanned(this.state, Date.now());
            }
            await this.commit();
            if (pending) {
                if (pending.kind === 'pool') await this.startPoolBlock(pending.id);
                else await this.startTowerBlock(pending.id);
            }
            return { ok: true };
        }
        const done = engineCompleteCurrent(this.state, endAt, recordedSec);
        if (!done) return { ok: false, reason: 'stale' };
        if (this.settings.autoBreakAfterComplete && done.kind === 'focus') {
            engineInsertBreak(this.state, 'shortBreak', null, this.settings, true);
        }
        await this.refreshDayBeforeAutoStart(now);
        if (this.settings.autoStartNext || forceStartNext) engineStartNextPlanned(this.state, Date.now());
        await this.commit();
        return { ok: true };
    }

    async pauseCurrent(): Promise<void> {
        const settled = await this.settleInactiveBeforeAction(Date.now());
        const currentBlock = this.state.tower.find((block) => block.status === 'current');
        if (!currentBlock && settled) return; // Already settled at sleep/away start with an explanation.
        if (!currentBlock) {
            new Notice(tt('No running block'));
            return;
        }
        if (currentBlock.openEnded) {
            if (currentBlock.parallelWatchId) {
                await this.finishParallelHandling(currentBlock.id, 'temporary');
                return;
            }
            new Notice(tt('Finish the urgent placeholder to classify it'));
            return;
        }
        const now = Date.now();
        if (overtimeDurationInfo(currentBlock, now)) {
            this.openOvertimePrompt('pause', currentBlock.id, now, false);
            return;
        }
        const wasBreak = currentBlock.kind !== 'focus';
        // Space / pause is "收起当前块": with >= 1 min left it is a real pause
        // (remainder queued first); with no remainder left it is a completion,
        // so run the same follow-up (auto-break / auto-start-next) as Done.
        const hasRemainder = !wasBreak && !currentBlock.openEnded
            && currentBlock.plannedSec - currentElapsedSec(currentBlock, now) >= 60;
        if (!hasRemainder) {
            await this.completeCurrent();
            new Notice(wasBreak ? tt('Break ended') : tt('Block completed'));
            return;
        }
        const result = enginePauseCurrent(this.state, now);
        if (!result.hadCurrent) {
            new Notice(tt('No running block'));
            return;
        }
        new Notice(tt('Paused; the remainder is first on the tower'));
        await this.commit();
    }

    async completeCurrent(options: { forceStartNext?: boolean } = {}): Promise<void> {
        const settled = await this.settleInactiveBeforeAction(Date.now());
        const current = this.state.tower.find((block) => block.status === 'current');
        if (!current && settled) return;
        if (!current) {
            new Notice(tt('No running block'));
            return;
        }
        if (current.openEnded) {
            if (current.parallelWatchId) {
                await this.finishParallelHandling(current.id, 'temporary');
                return;
            }
            const ended = await this.endUrgentPlaceholder(current.id, Date.now());
            if (ended) new UrgentClassifyModal(this.app, this, ended.id, true).open();
            return;
        }
        const now = Date.now();
        if (overtimeDurationInfo(current, now)) {
            this.openOvertimePrompt('complete', current.id, now, options.forceStartNext === true);
            return;
        }
        const done = engineCompleteCurrent(this.state, now);
        if (!done) {
            new Notice(tt('No running block'));
            return;
        }
        if (this.settings.autoBreakAfterComplete && done.kind === 'focus') {
            engineInsertBreak(this.state, 'shortBreak', null, this.settings, true);
        }
        // Refresh the day first (before auto-start), so the next task begins on
        // the new day and an auto-started running task never blocks rollover.
        await this.refreshDayBeforeAutoStart(now);
        if (this.settings.autoStartNext || options.forceStartNext === true) {
            engineStartNextPlanned(this.state, Date.now());
        }
        await this.commit();
    }

    async startUrgentPlaceholder(): Promise<boolean> {
        const active = this.state.tower.find((block) => block.status === 'current');
        if (active?.openEnded && !active.parallelWatchId) {
            new Notice(tt('Urgent placeholder is already running'));
            return false;
        }
        await this.settleInactiveBeforeAction(Date.now());
        const result = engineStartUrgentPlaceholder(this.state, Date.now());
        if (!result.started) {
            if (result.alreadyActive) new Notice(tt('Urgent placeholder is already running'));
            return false;
        }
        this.lastNotifiedKey = null;
        await this.commit();
        new Notice(tt('Current block paused; urgent placeholder is timing. Classify it when you finish.'));
        return true;
    }

    async endUrgentPlaceholder(blockId: string, endedAt: number): Promise<TowerBlock | null> {
        const now = Date.now();
        const current = this.state.tower.find((block) => block.status === 'current');
        if (!current || current.id !== blockId || !current.openEnded) return null;
        const endAt = Math.min(now, Math.max(endedAt, current.runningSince ?? endedAt));
        const ended = engineStopUrgentPlaceholder(this.state, endAt);
        if (!ended) return null;
        this.lastNotifiedKey = null;
        await this.commit();
        return ended;
    }

    async classifyUrgentBlock(
        id: string,
        input: { title: string; category: Quadrant | 'daily'; actualSec?: number },
    ): Promise<boolean> {
        const block = engineClassifyUrgentBlock(this.state, id, input);
        if (!block) return false;
        await this.commit();
        return true;
    }

    async resumeAfterUrgent(): Promise<void> {
        if (!this.settings.autoStartNext) return;
        if (this.state.tower.some((block) => block.status === 'current')) return;
        if (!engineStartNextPlanned(this.state, Date.now())) return;
        this.lastNotifiedKey = null;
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
     * reserved queue. If auto-start-next is enabled, it starts immediately.
     */
    async planExtraBlock(
        blockId: string,
        requestedAt: number,
        minutes: number,
        oldRecordedMinutes?: number,
    ): Promise<{ ok: boolean; reason?: 'stale' | 'invalid' }> {
        if (!Number.isFinite(minutes) || minutes < 1 || minutes > 1440) return { ok: false, reason: 'invalid' };
        const now = Date.now();
        if (archiveIfNeeded(this.state, this.settings, now)) {
            await this.commit();
            return { ok: false, reason: 'stale' };
        }
        const current = this.state.tower.find((block) => block.status === 'current');
        if (!current || current.id !== blockId || current.kind !== 'focus' || current.openEnded) {
            return { ok: false, reason: 'stale' };
        }
        const endAt = Math.min(now, Math.max(requestedAt, current.runningSince ?? requestedAt));
        const overtime = overtimeDurationInfo(current, endAt);
        if (overtime) {
            if (typeof oldRecordedMinutes !== 'number' || !Number.isFinite(oldRecordedMinutes)) {
                return { ok: false, reason: 'invalid' };
            }
            const roundedOld = Math.round(oldRecordedMinutes);
            if (roundedOld < 1 || roundedOld > overtime.maxMinutes) return { ok: false, reason: 'invalid' };
        }
        const result = enginePlanExtraBlock(
            this.state,
            endAt,
            Math.round(minutes),
            overtime && typeof oldRecordedMinutes === 'number' ? Math.round(oldRecordedMinutes) * 60 : undefined,
        );
        if (!result) return { ok: false, reason: 'invalid' };
        if (this.settings.autoStartNext) engineStartNextPlanned(this.state, Date.now());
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

    /** Right-click on a planned focus block: throw it out of the tower back to its quadrant, with Undo. */
    async returnPlannedWithUndo(id: string): Promise<void> {
        const target = this.state.tower.find((block) => block.id === id && block.status === 'planned');
        if (!target) return;
        if (target.kind !== 'focus') {
            await this.removePlannedBlock(id);
            return;
        }
        const dayKey = this.state.dayKey;
        const towerBefore = this.state.tower.map((block) => ({ ...block }));
        const poolBefore = this.state.pool.map((block) => ({ ...block }));
        if (!engineReturnPlannedToPool(this.state, id)) return;
        await this.commit();
        this.showUndoNotice(ttf('Moved "{title}" back to its quadrant', { title: target.title }), async () => {
            if (this.state.dayKey !== dayKey) {
                new Notice(tt('Undo is no longer available after midnight'));
                return;
            }
            this.state.tower = towerBefore.map((block) => ({ ...block }));
            this.state.pool = poolBefore.map((block) => ({ ...block }));
            engineCompactPresetSeries(this.state);
            await this.commit({ undo: false });
        });
    }

    async updateTodos(todos: TodoItem[]): Promise<void> {
        this.state.todos = todos;
        await this.commit({ sideOnly: true });
    }

    async createSameNameBlock(blockId: string): Promise<void> {
        const created = engineCreateSameNamePlannedBlock(this.state, blockId);
        if (!created) return;
        await this.commit();
        new Notice(ttf('Created same-name block "{title}" at the end of the reserved queue', { title: created.title }));
    }

    async backfillDoneBlock(poolId: string, startMs: number, endMs: number): Promise<void> {
        const done = engineBackfillDoneBlock(this.state, poolId, startMs, endMs);
        if (done) {
            await this.commit();
            new Notice(ttf('Recorded "{title}" as {minutes} min', {
                title: done.title,
                minutes: Math.max(1, Math.round((done.endedAt! - done.startedAt!) / 60000)),
            }));
        }
    }

    async deleteDoneBlock(id: string): Promise<void> {
        const indexInTower = this.state.tower.findIndex((block) => block.id === id && block.status === 'done');
        if (indexInTower < 0) return;
        const removed = this.state.tower[indexInTower];
        const dayKey = this.state.dayKey;
        const result = engineDeleteDoneBlock(this.state, id);
        if (!result) return;
        await this.commit();
        this.showUndoNotice(ttf('Deleted "{title}"', { title: removed.title }), async () => {
            if (this.state.dayKey !== dayKey) {
                new Notice(tt('Undo is no longer available after midnight'));
                return;
            }
            if (this.state.tower.some((block) => block.id === result.id)) return;
            const firstDone = this.state.tower.findIndex((block) => block.status === 'done');
            const copy: TowerBlock = { ...result };
            if (firstDone >= 0) {
                const doneItems = this.state.tower.filter((b) => b.status === 'done');
                const insertAt = doneItems.findIndex((b) => (b.startedAt ?? 0) > (copy.startedAt ?? 0));
                const anchor = insertAt >= 0 ? doneItems[insertAt] : undefined;
                if (anchor) this.state.tower.splice(this.state.tower.indexOf(anchor), 0, copy);
                else this.state.tower.splice(firstDone + doneItems.length, 0, copy);
            } else {
                this.state.tower.unshift(copy);
            }
            engineCompactPresetSeries(this.state);
            await this.commit({ undo: false });
        });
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
                await this.commit({ undo: false });
            });
        }
    }

    async updatePlannedBreakDuration(id: string, minutes: number): Promise<void> {
        if (engineUpdatePlannedBreakDuration(this.state, id, minutes)) await this.commit();
    }

    async updateDoneBlock(
        id: string,
        patch: { title?: string; minutes?: number; category?: Quadrant | 'daily'; noteLink?: string; weight?: number },
    ): Promise<boolean> {
        const sourceId = this.state.tower.find((block) => block.id === id)?.sourceId;
        if (!engineUpdateDoneBlock(this.state, id, patch)) return false;
        if (patch.weight !== undefined && patch.category !== 'daily') this.syncPresetSource(sourceId, patch.weight);
        await this.commit();
        return true;
    }

    async updateDoneBreakDuration(id: string, minutes: number): Promise<boolean> {
        if (!engineUpdateDoneBreakDuration(this.state, id, minutes)) return false;
        await this.commit();
        return true;
    }

    async updatePlannedBlock(id: string, patch: { title?: string; minutes?: number; quadrant?: Quadrant; noteLink?: string; weight?: number }): Promise<void> {
        const sourceId = this.state.tower.find((block) => block.id === id)?.sourceId;
        engineUpdatePlannedBlock(this.state, id, patch);
        if (patch.weight !== undefined) this.syncPresetSource(sourceId, patch.weight);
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

    async addPreset(title: string, minutes: number, quadrant: Quadrant = 'q2', weight?: number): Promise<void> {
        engineAddPreset(this.settings, title, minutes, quadrant, weight);
        await this.commit();
    }

    async updatePreset(
        id: string,
        patch: { title?: string; minutes?: number; quadrant?: Quadrant; weight?: number },
    ): Promise<void> {
        const previous = this.settings.presets.find((preset) => preset.id === id);
        const oldTitle = previous?.title;
        const oldMinutes = previous?.minutes;
        engineUpdatePreset(this.settings, id, patch);
        const updated = this.settings.presets.find((preset) => preset.id === id);
        engineAdoptPresetSource(this.state, id, oldTitle, updated?.title);
        const sourceId = `preset:${id}`;
        engineSyncPresetSourceFields(
            this.state,
            sourceId,
            oldTitle,
            updated?.title,
            updated && oldMinutes !== updated.minutes ? updated.minutes : undefined,
            updated?.quadrant,
        );
        if (patch.weight !== undefined) enginePropagateSourceWeight(this.state, sourceId, patch.weight);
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
            await this.commit({ undo: false });
            onRestored?.();
        });
    }
}
