import { Notice, Plugin, type WorkspaceLeaf } from 'obsidian';
import {
    archiveIfNeeded,
    addPoolBlock as engineAddPoolBlock,
    addPreset as engineAddPreset,
    completeCurrent as engineCompleteCurrent,
    extendCurrent as engineExtendCurrent,
    fillTimeGaps as engineFillTimeGaps,
    findTodayGaps as engineFindTodayGaps,
    insertBreak as engineInsertBreak,
    movePlanned as engineMovePlanned,
    pauseCurrent as enginePauseCurrent,
    removePoolBlock as engineRemovePoolBlock,
    removePlannedBlock as engineRemovePlannedBlock,
    removePreset as engineRemovePreset,
    returnPlannedToPool as engineReturnPlannedToPool,
    schedulePoolBlock as engineSchedulePoolBlock,
    setPlannedOrder as engineSetPlannedOrder,
    snapshotCurrent,
    startPoolBlock as engineStartPoolBlock,
    startTowerBlock as engineStartTowerBlock,
    updatePoolBlock as engineUpdatePoolBlock,
    updatePlannedBlock as engineUpdatePlannedBlock,
    updatePreset as engineUpdatePreset,
    type GapRating,
} from './src/engine';
import { normalizePluginData } from './src/storage';
import { contrastTextColor, currentElapsedSec, summarizeDoneBlocks } from './src/timing';
import type { BlockKind, FtState, PluginData, PoolBlock, Quadrant, Settings } from './src/types';
import { tt, ttf } from './src/i18n';
import { FakeTimeView, MAIN_VIEW_TYPE } from './src/mainView';
import { STATS_VIEW_TYPE, StatsView } from './src/statsView';
import { FakeTimeSettingTab } from './src/settingsTab';
import { AddBlockModal, GapScoreModal, PresetModal } from './src/modals';
import { WHATS_NEW_VERSION, WhatsNewModal } from './src/whatsNew';

export default class FakeTimePlugin extends Plugin {
    settings!: Settings;
    state!: FtState;
    private tickHandle: number | null = null;
    private tickCount = 0;
    private unloaded = false;
    private whatsNewTimer: number | null = null;
    private statusBarEl: HTMLElement | null = null;
    private lastNotifiedBlockId: string | null = null;
    private audioCtx: AudioContext | null = null;

    async onload(): Promise<void> {
        const now = Date.now();
        const raw: unknown = await this.loadData();
        const loaded = raw !== null && raw !== undefined;
        const data = normalizePluginData(raw, now);
        this.settings = data.settings;
        this.state = data.state;
        archiveIfNeeded(this.state, this.settings, now);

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
                    void this.persist();
                    new WhatsNewModal(this.app, currentVersion).open();
                }, 1500);
            });
        } else if (isUpdate) {
            this.settings.lastSeenVersion = currentVersion;
        }

        this.registerView(MAIN_VIEW_TYPE, (leaf) => new FakeTimeView(leaf, this));
        this.registerView(STATS_VIEW_TYPE, (leaf) => new StatsView(leaf, this));
        this.addSettingTab(new FakeTimeSettingTab(this.app, this));

        this.addRibbonIcon('timer', tt('faketime: time tower'), () => {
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
            name: tt('Add a new event'),
            callback: () => {
                new AddBlockModal(this.app, this, { mode: 'add', quadrant: 'q1' }).open();
            },
        });
        this.addCommand({
            id: 'insert-short-break',
            name: tt('Insert short break'),
            callback: () => { void this.insertBreakAtSelection('shortBreak', null); },
        });
        this.addCommand({
            id: 'insert-long-break',
            name: tt('Insert long break'),
            callback: () => { void this.insertBreakAtSelection('longBreak', null); },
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
            id: 'score-gaps',
            name: tt('Score unrecorded gaps'),
            callback: () => { this.openGapScoreModal(); },
        });
        this.addCommand({
            id: 'manage-presets',
            name: tt('Manage preset blocks'),
            callback: () => { new PresetModal(this.app, this).open(); },
        });

        const statusBarEl = this.addStatusBarItem();
        statusBarEl.addClass('faketime-status-chip');
        statusBarEl.addEventListener('click', () => { void this.openMainView(); });
        this.statusBarEl = statusBarEl;
        this.updateStatusChip();

        if (this.settings.sidebarView) {
            this.app.workspace.onLayoutReady(() => {
                if (!this.unloaded) void this.syncSidebarView();
            });
        }

        await this.persist(now);
        this.tickHandle = window.setInterval(() => this.onTick(), 1000);
    }

    onunload(): void {
        this.unloaded = true;
        if (this.tickHandle !== null) window.clearInterval(this.tickHandle);
        this.tickHandle = null;
        if (this.whatsNewTimer !== null) window.clearTimeout(this.whatsNewTimer);
        this.whatsNewTimer = null;
        this.statusBarEl = null;
        if (this.audioCtx) {
            void this.audioCtx.close().catch(() => undefined);
            this.audioCtx = null;
        }
        snapshotCurrent(this.state, Date.now());
        void this.saveData(this.buildData());
    }

    private buildData(): PluginData {
        return { version: 1, settings: this.settings, state: this.state };
    }

    /** JSON backup text for settings, today's board and daily history. */
    exportDataJson(): string {
        snapshotCurrent(this.state, Date.now());
        return JSON.stringify(this.buildData(), null, 2);
    }

    /** Restore a JSON backup; returns false when the text is not valid data. */
    async importDataJson(text: string): Promise<boolean> {
        try {
            const raw: unknown = JSON.parse(text);
            if (!raw || typeof raw !== 'object') return false;
            const now = Date.now();
            const data = normalizePluginData(raw, now);
            archiveIfNeeded(data.state, data.settings, now);
            this.settings = data.settings;
            this.state = data.state;
            this.lastNotifiedBlockId = null;
            await this.persist(now);
            this.updateStatusChip();
            this.refreshViews();
            await this.syncSidebarView();
            return true;
        } catch {
            return false;
        }
    }

    async persist(now = Date.now()): Promise<void> {
        snapshotCurrent(this.state, now);
        await this.saveData(this.buildData());
    }

    private async commit(): Promise<void> {
        await this.persist();
        this.updateStatusChip();
        this.refreshViews();
    }

    /** Bottom-right status tag: today's blended color as its background. */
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

    private onTick(): void {
        if (this.unloaded) return;
        const now = Date.now();
        if (archiveIfNeeded(this.state, this.settings, now)) {
            this.lastNotifiedBlockId = null;
            void this.commit();
            return;
        }
        this.checkTimeUp(now);
        this.tickCount++;
        if (this.tickCount % 15 === 0) {
            void this.persist(now);
        }
    }

    /** Flash/beep once when the running block passes its planned duration. */
    private checkTimeUp(now: number): void {
        const current = this.state.tower.find((block) => block.status === 'current');
        if (!current) {
            this.lastNotifiedBlockId = null;
            return;
        }
        if (this.lastNotifiedBlockId === current.id) return;
        const elapsed = currentElapsedSec(current, now);
        if (elapsed < current.plannedSec) return;
        this.lastNotifiedBlockId = current.id;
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

    /** Play the reminder tone once (also used by the settings preview row). */
    previewSound(): void {
        this.playBeep();
    }

    private playBeep(): void {
        try {
            const Ctor = window.AudioContext;
            if (!Ctor) return;
            if (!this.audioCtx) this.audioCtx = new Ctor();
            const ctx = this.audioCtx;
            if (ctx.state === 'suspended') void ctx.resume();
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
                osc.start(at);
                osc.stop(at + (soft ? 0.26 : 0.2));
            }
        } catch {
            // Sound is optional; ignore audio device failures.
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

    /** Always open/reveal the full main-area page, never just a sidebar copy. */
    async openMainView(): Promise<void> {
        let leaf = this.app.workspace.getLeavesOfType(MAIN_VIEW_TYPE).find((item) => this.isMainAreaLeaf(item)) ?? null;
        if (!leaf) {
            leaf = this.app.workspace.getLeaf('tab');
            await leaf.setViewState({ type: MAIN_VIEW_TYPE, active: true });
        }
        void this.app.workspace.revealLeaf(leaf);
    }

    /** Open or close the optional right-sidebar copy according to the setting. */
    async syncSidebarView(): Promise<void> {
        const sideLeaves = this.app.workspace.getLeavesOfType(MAIN_VIEW_TYPE)
            .filter((leaf) => !this.isMainAreaLeaf(leaf));
        if (!this.settings.sidebarView) {
            for (const leaf of sideLeaves) leaf.detach();
            return;
        }
        if (sideLeaves.length === 0) {
            const leaf = this.app.workspace.getRightLeaf(false);
            if (!leaf) return;
            await leaf.setViewState({ type: MAIN_VIEW_TYPE, active: false });
            this.app.workspace.rightSplit?.expand?.();
            void this.app.workspace.revealLeaf(leaf);
        } else {
            this.app.workspace.rightSplit?.expand?.();
            void this.app.workspace.revealLeaf(sideLeaves[0]);
        }
        this.refreshViews();
    }

    async openStats(): Promise<void> {
        let leaf = this.app.workspace.getLeavesOfType(STATS_VIEW_TYPE)[0] ?? null;
        if (!leaf) {
            leaf = this.app.workspace.getLeaf('tab');
            await leaf.setViewState({ type: STATS_VIEW_TYPE, active: true });
        }
        void this.app.workspace.revealLeaf(leaf);
        if (leaf.view instanceof StatsView) leaf.view.refresh();
    }

    // --------------------------------------------------------------- mutations

    async addPoolBlock(input: { title: string; minutes: number; quadrant: Quadrant }): Promise<PoolBlock> {
        const block = engineAddPoolBlock(this.state, input);
        await this.commit();
        return block;
    }

    async addPresetBlock(preset: { title: string; minutes: number; quadrant: Quadrant }, quadrant?: Quadrant): Promise<void> {
        engineAddPoolBlock(this.state, {
            title: preset.title,
            minutes: preset.minutes,
            quadrant: quadrant ?? preset.quadrant,
        });
        await this.commit();
    }

    async addPresetToTower(preset: { title: string; minutes: number; quadrant: Quadrant }, position?: number): Promise<void> {
        const block = engineAddPoolBlock(this.state, {
            title: preset.title,
            minutes: preset.minutes,
            quadrant: preset.quadrant,
        });
        engineSchedulePoolBlock(this.state, block.id, position);
        await this.commit();
    }

    async updatePoolBlock(id: string, patch: { title?: string; minutes?: number; quadrant?: Quadrant }): Promise<void> {
        engineUpdatePoolBlock(this.state, id, patch);
        await this.commit();
    }

    async removePoolBlock(id: string): Promise<void> {
        const removed = this.state.pool.find((block) => block.id === id);
        if (!removed) return;
        const dayKey = this.state.dayKey;
        if (engineRemovePoolBlock(this.state, id)) {
            await this.commit();
            this.showUndoNotice(ttf('Deleted "{title}"', { title: removed.title }), async () => {
                if (this.state.dayKey !== dayKey) return;
                if (this.state.pool.some((block) => block.id === removed.id)) return;
                this.state.pool.push(removed);
                await this.commit();
            });
        }
    }

    private showUndoNotice(message: string, undo: () => Promise<void>): void {
        const notice = new Notice('', 6000);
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

    async startPoolBlock(id: string): Promise<void> {
        const running = this.state.tower.find((block) => block.status === 'current');
        if (engineStartPoolBlock(this.state, id, Date.now())) {
            await this.commit();
            if (running && running.kind === 'focus') {
                new Notice(ttf('Paused "{title}"; its remainder is first on the tower', { title: running.title }));
            }
        }
    }

    async startTowerBlock(id: string): Promise<void> {
        const running = this.state.tower.find((block) => block.status === 'current');
        if (engineStartTowerBlock(this.state, id, Date.now())) {
            await this.commit();
            if (running && running.id !== id && running.kind === 'focus') {
                new Notice(ttf('Paused "{title}"; its remainder is first on the tower', { title: running.title }));
            }
        }
    }

    /** Detect unrecorded gaps today and let the user score and fill them. */
    openGapScoreModal(): void {
        const now = Date.now();
        if (archiveIfNeeded(this.state, this.settings, now)) {
            void this.commit();
        }
        const gaps = engineFindTodayGaps(this.state, now);
        if (gaps.length === 0) {
            new Notice(tt('No unrecorded gaps today'));
            return;
        }
        new GapScoreModal(this.app, this, gaps).open();
    }

    /** Fill scored gaps as completed blocks and return how many were added. */
    async fillTimeGaps(ratings: GapRating[]): Promise<number> {
        const added = engineFillTimeGaps(this.state, ratings, tt('Backfilled gap'));
        if (added.length === 0) return 0;
        await this.commit();
        new Notice(ttf('Filled {count} gap(s)', { count: added.length }));
        return added.length;
    }

    async pauseCurrent(): Promise<void> {
        const result = enginePauseCurrent(this.state, Date.now());
        if (!result.done && !result.plannedRemainder) {
            new Notice(tt('No running block'));
            return;
        }
        if (result.plannedRemainder) new Notice(tt('Paused; the remainder is first on the tower'));
        await this.commit();
    }

    async completeCurrent(): Promise<void> {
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
        const now = Date.now();
        if (!engineExtendCurrent(this.state, seconds, now)) {
            new Notice(tt('No running block'));
            return;
        }
        this.lastNotifiedBlockId = null;
        await this.commit();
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
        if (engineReturnPlannedToPool(this.state, id, quadrant)) await this.commit();
    }

    async removePlannedBlock(id: string): Promise<void> {
        if (engineRemovePlannedBlock(this.state, id)) await this.commit();
    }

    async updatePlannedBlock(id: string, patch: { title?: string; minutes?: number; quadrant?: Quadrant }): Promise<void> {
        engineUpdatePlannedBlock(this.state, id, patch);
        await this.commit();
    }

    async updateSettings(patch: Partial<Settings>): Promise<void> {
        Object.assign(this.settings, patch);
        await this.commit();
        if ('sidebarView' in patch) await this.syncSidebarView();
    }

    async addPreset(title: string, minutes: number, quadrant: Quadrant = 'q1'): Promise<void> {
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

    async removePreset(id: string): Promise<void> {
        const removed = this.settings.presets.find((preset) => preset.id === id);
        if (!removed) return;
        engineRemovePreset(this.settings, id);
        await this.commit();
        this.showUndoNotice(ttf('Deleted preset "{title}"', { title: removed.title }), async () => {
            if (this.settings.presets.some((preset) => preset.id === removed.id)) return;
            this.settings.presets.push(removed);
            await this.commit();
        });
    }
}
