import { ItemView, Notice, WorkspaceLeaf } from 'obsidian';
import type FakeTimePlugin from '../main';
import { breakEligibility, type BreakEligibility } from './engine';
import {
    QUADRANTS,
    type PoolBlock,
    type PresetBlock,
    type Quadrant,
    type Settings,
    type TowerBlock,
} from './types';
import {
    blockScore,
    computeSchedule,
    contrastTextColor,
    doneShadowRatio,
    formatClock,
    formatShortDuration,
    formatTimer,
    hexToRgba,
    poolShadow,
    standardTargetScore,
    summarizeDoneBlocks,
    type Schedule,
} from './timing';
import { quadrantLabel, tt, ttf } from './i18n';
import { AddBlockModal, PresetModal } from './modals';
import { exportStateToMarkdown } from './exportHook';

export const MAIN_VIEW_TYPE = 'faketime-view';

const MIN_BLOCK_HEIGHT = 20;
const MIN_BREAK_HEIGHT = 18;
const TIMELINE_PAD_TOP = 34;
const TIMELINE_PAD_BOTTOM = 34;
/** Hover delay for all tooltips, so they do not pop up constantly. */
const TOOLTIP_DELAY = 900;
let treeLineGradientSeq = 0;

interface BlockRefs {
    blockEl: HTMLElement;
    timerEl?: HTMLElement;
    progressEl?: HTMLElement;
    timeEl?: HTMLElement;
}

interface LiveRefs {
    currentTimer: HTMLElement | null;
    currentProgress: HTMLElement | null;
    currentBlockProgress: HTMLElement | null;
    currentBlockTimer: HTMLElement | null;
    currentBlockMeta: HTMLElement | null;
    currentBlockEl: HTMLElement | null;
    currentMeta: HTMLElement | null;
    currentStatus: HTMLElement | null;
    summaryDone: HTMLElement | null;
    summaryFinish: HTMLElement | null;
    overtimeActions: HTMLElement | null;
    flag: HTMLElement | null;
    detail: HTMLElement | null;
    nowLine: HTMLElement | null;
    nowLabel: HTMLElement | null;
    blocks: Map<string, BlockRefs>;
}

function emptyLive(): LiveRefs {
    return {
        currentTimer: null,
        currentProgress: null,
        currentBlockProgress: null,
        currentBlockTimer: null,
        currentBlockMeta: null,
        currentBlockEl: null,
        currentMeta: null,
        currentStatus: null,
        summaryDone: null,
        summaryFinish: null,
        overtimeActions: null,
        flag: null,
        detail: null,
        nowLine: null,
        nowLabel: null,
        blocks: new Map(),
    };
}

type DragState =
    | { kind: 'pool'; id: string }
    | { kind: 'planned'; id: string }
    | { kind: 'preset'; id: string; quadrant: Quadrant };

function blockLabel(block: TowerBlock): string {
    if (block.kind === 'shortBreak') return tt('Short break');
    if (block.kind === 'longBreak') return tt('Long break');
    return block.title;
}

function quadrantColor(settings: Settings, quadrant: Quadrant | undefined): string {
    return settings.colors[quadrant ?? 'q1'] ?? '#8c9ba8';
}

function quadrantOf(block: TowerBlock): Quadrant {
    return block.quadrant ?? 'q1';
}

function clockRangeText(start: number, end: number): string {
    return `${formatClock(start)}–${formatClock(end)}`;
}

function startOfLocalDay(now: number): number {
    const date = new Date(now);
    date.setHours(0, 0, 0, 0);
    return date.getTime();
}

export class FakeTimeView extends ItemView {
    private selectedId: string | null = null;
    private dragState: DragState | null = null;
    private tickHandle: number | null = null;
    private tooltipEl: HTMLElement | null = null;
    private tipTimer: number | null = null;
    private pendingTipBuild: (() => string[]) | null = null;
    private pointer = { x: 0, y: 0 };
    private staticTipsBound = false;
    private resizeObserver: ResizeObserver | null = null;
    private live: LiveRefs = emptyLive();
    private lineSvg: SVGSVGElement | null = null;
    private lineFrame: number | null = null;
    private treeLineFrame: number | null = null;
    private timelineTopMs = 0;
    private timelineNowMs = 0;
    private towerEl: HTMLElement | null = null;
    private scrollEl: HTMLElement | null = null;
    private insertLineEl: HTMLElement | null = null;
    private suppressScroll = false;
    private userScrolled = false;
    private lastAutoCenterAt = 0;

    constructor(leaf: WorkspaceLeaf, private readonly plugin: FakeTimePlugin) {
        super(leaf);
    }

    getViewType(): string {
        return MAIN_VIEW_TYPE;
    }

    getDisplayText(): string {
        return tt('faketime');
    }

    getIcon(): string {
        return 'timer';
    }

    async onOpen(): Promise<void> {
        this.bindStaticTooltips();
        this.render();
        this.tickHandle = window.setInterval(() => this.updateLive(), 1000);
    }

    async onClose(): Promise<void> {
        if (this.tickHandle !== null) window.clearInterval(this.tickHandle);
        this.tickHandle = null;
        if (this.lineFrame !== null) window.cancelAnimationFrame(this.lineFrame);
        this.lineFrame = null;
        if (this.treeLineFrame !== null) window.cancelAnimationFrame(this.treeLineFrame);
        this.treeLineFrame = null;
        this.resizeObserver?.disconnect();
        this.resizeObserver = null;
        this.cancelTip();
        this.towerEl = null;
        this.scrollEl = null;
        this.insertLineEl = null;
        this.live = emptyLive();
    }

    /** Called by the plugin after any state change or settings edit. */
    refresh(): void {
        this.render();
    }

    /** Flash the running block when its planned time is up. */
    flashTimeUp(id: string): void {
        const el = this.contentEl.querySelector<HTMLElement>(`.ft-block[data-id="${id}"]`);
        const card = this.contentEl.querySelector<HTMLElement>('.ft-current-card');
        el?.addClass('is-time-up');
        card?.addClass('is-time-up');
        window.setTimeout(() => {
            el?.removeClass('is-time-up');
            card?.removeClass('is-time-up');
        }, 1800);
    }

    private blockExists(id: string | null): boolean {
        if (!id) return false;
        return this.plugin.state.tower.some((block) => block.id === id);
    }

    private selectBlock(id: string | null): void {
        this.selectedId = id;
        this.render();
    }

    private pxPerMin(): number {
        const scale = this.plugin.settings.timelineScale;
        return scale === 'compact' ? 2 : scale === 'roomy' ? 6 : 4;
    }

    /** Vertical position of an epoch time inside the upward-growing timeline. */
    private timeToY(ms: number): number {
        return TIMELINE_PAD_TOP + ((this.timelineTopMs - ms) / 60000) * this.pxPerMin();
    }

    private scrollToNow(force = false): void {
        if (force) this.userScrolled = false;
        const scroll = this.scrollEl;
        if (!scroll || (this.userScrolled && !force)) return;
        this.lastAutoCenterAt = Date.now();
        const nowY = this.timeToY(Date.now());
        const target = Math.max(0, nowY - scroll.clientHeight / 2);
        if (Math.abs(scroll.scrollTop - target) < 0.5) return;
        this.suppressScroll = true;
        scroll.scrollTop = target;
        window.requestAnimationFrame(() => { this.suppressScroll = false; });
    }

    // ------------------------------------------------------------------ render

    render(): void {
        const { contentEl } = this;
        if (this.selectedId && !this.blockExists(this.selectedId)) this.selectedId = null;
        this.cancelTip();
        this.resizeObserver?.disconnect();
        this.resizeObserver = null;
        this.lineSvg = null;
        this.towerEl = null;
        this.scrollEl = null;
        this.insertLineEl = null;
        this.userScrolled = false;
        this.lastAutoCenterAt = 0;
        if (this.lineFrame !== null) {
            window.cancelAnimationFrame(this.lineFrame);
            this.lineFrame = null;
        }
        if (this.treeLineFrame !== null) {
            window.cancelAnimationFrame(this.treeLineFrame);
            this.treeLineFrame = null;
        }

        contentEl.empty();
        contentEl.addClass('faketime-view');
        this.live = emptyLive();

        const state = this.plugin.state;
        const settings = this.plugin.settings;
        const now = Date.now();
        const schedule = computeSchedule(state.tower, now);
        const summary = summarizeDoneBlocks(state.tower, settings);
        const doneColor = summary.mixedColor ?? '#9aa0a6';
        contentEl.style.setProperty('--ft-done-color', doneColor);
        contentEl.style.setProperty('--ft-q1', settings.colors.q1);
        contentEl.style.setProperty('--ft-q2', settings.colors.q2);
        contentEl.style.setProperty('--ft-q3', settings.colors.q3);
        contentEl.style.setProperty('--ft-q4', settings.colors.q4);

        const root = contentEl.createDiv({ cls: 'ft-root' });
        this.renderHeader(root, schedule, summary, settings);
        const body = root.createDiv({ cls: 'ft-body' });
        const svg = body.createSvg('svg', { cls: 'ft-tree-lines' });
        svg.setAttribute('aria-hidden', 'true');
        this.lineSvg = svg;

        const left = body.createDiv({ cls: 'ft-side ft-side-left' });
        this.renderQuadrant(left, 'q1', schedule, settings);
        this.renderQuadrant(left, 'q3', schedule, settings);
        this.renderTower(body, schedule, summary, settings, now);
        const right = body.createDiv({ cls: 'ft-side ft-side-right' });
        this.renderQuadrant(right, 'q2', schedule, settings);
        this.renderQuadrant(right, 'q4', schedule, settings);

        this.updateLive();
        this.observeLayout(body);
        this.lineFrame = window.requestAnimationFrame(() => {
            this.lineFrame = null;
            this.drawTreeLines();
            this.scrollToNow();
        });
    }

    private renderHeader(
        container: HTMLElement,
        schedule: Schedule,
        summary: ReturnType<typeof summarizeDoneBlocks>,
        settings: Settings,
    ): void {
        const header = container.createDiv({ cls: 'ft-header' });
        const titleRow = header.createDiv({ cls: 'ft-title-row' });
        const title = titleRow.createDiv({ cls: 'ft-title' });
        title.createSpan({ cls: 'ft-title-name', text: tt('faketime') });
        title.createSpan({ cls: 'ft-title-date', text: this.plugin.state.dayKey });

        const actions = titleRow.createDiv({ cls: 'ft-actions' });
        const addButton = actions.createEl('button', { cls: 'mod-cta ft-btn ft-btn-add', text: tt('New event') });
        addButton.addEventListener('click', () => {
            new AddBlockModal(this.app, this.plugin, { mode: 'add', quadrant: 'q1' }).open();
        });
        const exportButton = actions.createEl('button', { cls: 'ft-btn ft-btn-export', text: tt('Export MD') });
        exportButton.addEventListener('click', () => { void this.exportToday(); });
        const gapsButton = actions.createEl('button', {
            cls: 'ft-btn ft-btn-gaps',
            text: tt('Gap score'),
            attr: { 'data-tip': tt('Score unrecorded gaps and fill them') },
        });
        gapsButton.addEventListener('click', () => { this.plugin.openGapScoreModal(); });
        const statsButton = actions.createEl('button', { cls: 'ft-btn ft-btn-stats', text: tt('Statistics') });
        statsButton.addEventListener('click', () => { void this.plugin.openStats(); });

        this.renderPalette(header, settings);

        const currentCard = header.createDiv({ cls: 'ft-current-card' });
        const current = schedule.current;
        const status = currentCard.createDiv({ cls: 'ft-current-status' });
        status.createSpan({ text: current ? tt('Now') : tt('Nothing running') });
        if (current) {
            const currentBlock = current.block;
            const color = currentBlock.kind === 'focus' ? quadrantColor(settings, currentBlock.quadrant) : '#8c9ba8';
            const swatch = status.createSpan({ cls: 'ft-dot' });
            swatch.style.backgroundColor = color;
            if (currentBlock.kind === 'focus') {
                status.createSpan({ cls: 'ft-current-quadrant', text: quadrantLabel(quadrantOf(currentBlock)) });
            }
            if (current.overtimeSec > 0) status.addClass('is-overtime');
        }
        this.live.currentStatus = status;

        const currentMain = currentCard.createDiv({ cls: 'ft-current-main' });
        const currentTitle = currentMain.createDiv({
            cls: 'ft-current-title',
            text: current ? blockLabel(current.block) : tt('Pick a block from a quadrant and start it.'),
        });
        if (current) currentTitle.addClass('has-current');
        if (current) {
            const color = current.block.kind === 'focus' ? quadrantColor(settings, current.block.quadrant) : '#8c9ba8';
            const timerRow = currentMain.createDiv({ cls: 'ft-current-timer-row' });
            const timerEl = timerRow.createSpan({ cls: 'ft-current-timer' });
            this.live.currentTimer = timerEl;
            const metaEl = timerRow.createSpan({ cls: 'ft-current-meta' });
            this.live.currentMeta = metaEl;
            const progress = timerRow.createDiv({ cls: 'ft-current-progress' });
            const progressFill = progress.createDiv({ cls: 'ft-current-progress-fill' });
            this.live.currentProgress = progressFill;
            progressFill.style.backgroundColor = color;
            const controls = currentCard.createDiv({ cls: 'ft-current-controls' });
            const pauseBtn = controls.createEl('button', { cls: 'ft-btn ft-btn-pause', text: tt('Pause') });
            pauseBtn.addEventListener('click', () => { void this.plugin.pauseCurrent(); });
            const completeBtn = controls.createEl('button', { cls: 'ft-btn mod-cta ft-btn-complete', text: tt('Complete') });
            completeBtn.addEventListener('click', () => { void this.plugin.completeCurrent(); });

            const overtime = currentCard.createDiv({ cls: 'ft-overtime-actions' });
            if (current.overtimeSec > 0) overtime.addClass('is-visible');
            const fastComplete = overtime.createEl('button', {
                cls: 'ft-mini-btn ft-overtime-complete',
                text: tt('Complete current'),
            });
            fastComplete.addEventListener('click', () => { void this.plugin.completeCurrent(); });
            const extendBtn = overtime.createEl('button', {
                cls: 'ft-mini-btn ft-overtime-extend',
                text: ttf('Give {count} more min', { count: 5 }),
            });
            extendBtn.addEventListener('click', () => { void this.plugin.extendCurrent(5 * 60); });
            const laterBtn = overtime.createEl('button', {
                cls: 'ft-mini-btn ft-overtime-later',
                text: tt('Move to later'),
                attr: { 'data-tip': tt('Pause current; its remainder stays first on the tower') },
            });
            laterBtn.addEventListener('click', () => { void this.plugin.pauseCurrent(); });
            this.live.overtimeActions = overtime;
        }

        const summaryRow = header.createDiv({ cls: 'ft-summary-row' });
        const doneEl = summaryRow.createSpan({ cls: 'ft-summary-done' });
        this.live.summaryDone = doneEl;
        const finishEl = summaryRow.createSpan({ cls: 'ft-summary-finish' });
        this.live.summaryFinish = finishEl;
        const mixPill = summaryRow.createSpan({
            cls: 'ft-summary-score ft-mix-pill',
            text: ttf('Score {score}', { score: summary.score.toFixed(1) }),
        });
        if (summary.mixedColor) {
            mixPill.style.backgroundColor = summary.mixedColor;
            mixPill.style.color = contrastTextColor(summary.mixedColor);
        } else {
            mixPill.addClass('is-empty');
        }

        const detail = header.createDiv({ cls: 'ft-detail' });
        this.live.detail = detail;
    }

    private breakBlockedTip(eligibility: BreakEligibility): string[] {
        const lines = [tt('Rest not ready yet')];
        lines.push(ttf('Cooldown: need {min} min of work between breaks', {
            min: Math.round(eligibility.requiredSec / 60),
        }));
        const missing = Math.max(1, Math.ceil(eligibility.neededSec / 60));
        if (eligibility.blockedSide === 'lower') {
            lines.push(ttf('Still need {min} min of work since the previous break', { min: missing }));
        } else if (eligibility.blockedSide === 'upper') {
            lines.push(ttf('Need {min} min of work before the next break', { min: missing }));
        }
        return lines;
    }

    private applyBreakAvailability(
        btn: HTMLElement,
        kind: 'shortBreak' | 'longBreak',
        allowedTip: string,
        eligibility: BreakEligibility,
    ): void {
        if (eligibility.allowed) {
            btn.removeClass('is-disabled');
            btn.setAttr('aria-disabled', 'false');
            btn.setAttr('data-tip', allowedTip);
        } else {
            btn.addClass('is-disabled');
            btn.setAttr('aria-disabled', 'true');
            btn.setAttr('data-tip', this.breakBlockedTip(eligibility).join('\n'));
        }
        btn.addEventListener('click', () => {
            const check = breakEligibility(this.plugin.state, this.selectedId, this.plugin.settings);
            if (!check.allowed) {
                new Notice(this.breakBlockedTip(check).join('\n'));
                return;
            }
            void this.plugin.insertBreakAtSelection(kind, this.selectedId);
        });
    }

    /** Header palette: short/long break mini blocks and the preset manager. */
    private renderPalette(header: HTMLElement, settings: Settings): void {
        const palette = header.createDiv({ cls: 'ft-palette' });
        const manageBtn = palette.createEl('button', {
            cls: 'ft-palette-block ft-palette-manage',
            attr: { 'data-tip': tt('Manage presets') },
        });
        manageBtn.createSpan({ cls: 'ft-palette-title', text: `+ ${tt('Presets')}` });
        manageBtn.addEventListener('click', () => {
            new PresetModal(this.app, this.plugin).open();
        });

        palette.createSpan({ cls: 'ft-palette-divider' });

        const eligibility = breakEligibility(this.plugin.state, this.selectedId, settings);
        const shortBreak = palette.createEl('button', {
            cls: 'ft-palette-block ft-mini-break ft-mini-short-break',
        });
        shortBreak.createSpan({ cls: 'ft-palette-icon', text: '☕' });
        shortBreak.createSpan({ cls: 'ft-palette-title', text: tt('Short break') });
        shortBreak.createSpan({ cls: 'ft-palette-mins', text: `${settings.shortBreakMin}m` });
        this.applyBreakAvailability(
            shortBreak,
            'shortBreak',
            tt('Insert short break after the selected block, or at the end'),
            eligibility,
        );

        const longBreak = palette.createEl('button', {
            cls: 'ft-palette-block ft-mini-break ft-mini-long-break',
        });
        longBreak.createSpan({ cls: 'ft-palette-icon', text: '🌙' });
        longBreak.createSpan({ cls: 'ft-palette-title', text: tt('Long break') });
        longBreak.createSpan({ cls: 'ft-palette-mins', text: `${settings.longBreakMin}m` });
        this.applyBreakAvailability(
            longBreak,
            'longBreak',
            tt('Insert long break after the selected block, or at the end'),
            eligibility,
        );
    }

    private renderQuadrant(
        side: HTMLElement,
        quadrant: Quadrant,
        schedule: Schedule,
        settings: Settings,
    ): void {
        const color = quadrantColor(settings, quadrant);
        const panel = side.createDiv({ cls: `ft-quadrant ft-q-${quadrant}` });
        panel.setAttr('data-quadrant', quadrant);
        panel.style.setProperty('--ft-qcolor', color);
        const blocks = this.plugin.state.pool.filter((block) => block.quadrant === quadrant);
        const head = panel.createDiv({ cls: 'ft-quadrant-head' });
        const dot = head.createSpan({ cls: 'ft-dot' });
        dot.style.backgroundColor = color;
        head.createSpan({ cls: 'ft-quadrant-label', text: quadrantLabel(quadrant) });
        head.createSpan({ cls: 'ft-quadrant-count', text: String(blocks.length) });
        const addBtn = head.createEl('button', {
            cls: 'ft-icon-btn ft-quadrant-add',
            text: '+',
            attr: { 'data-tip': tt('New event') },
        });
        addBtn.addEventListener('click', () => {
            new AddBlockModal(this.app, this.plugin, { mode: 'add', quadrant }).open();
        });

        const bodyRow = panel.createDiv({ cls: 'ft-quadrant-body' });
        const list = bodyRow.createDiv({ cls: 'ft-quadrant-list' });
        if (blocks.length === 0) {
            list.createDiv({ cls: 'ft-empty-hint', text: tt('Drop blocks here') });
        } else {
            for (const block of blocks) {
                this.renderPoolCard(list, block, settings, schedule);
            }
        }

        const presets = settings.presets.filter((preset) => (preset.quadrant ?? 'q1') === quadrant);
        if (presets.length > 0) {
            const shelf = bodyRow.createDiv({ cls: 'ft-preset-shelf' });
            for (const preset of presets) {
                this.renderShelfPreset(shelf, preset, quadrant, settings);
            }
        }

        panel.addEventListener('dragover', (event) => {
            if (!this.dragState) return;
            event.preventDefault();
            if (event.dataTransfer) event.dataTransfer.dropEffect = 'move';
            panel.addClass('is-drop-target');
        });
        panel.addEventListener('dragleave', (event) => {
            if (event.target === panel) panel.removeClass('is-drop-target');
        });
        panel.addEventListener('drop', (event) => {
            const drag = this.dragState;
            panel.removeClass('is-drop-target');
            if (!drag) return;
            event.preventDefault();
            event.stopPropagation();
            this.clearDragState();
            if (drag.kind === 'pool') {
                void this.plugin.updatePoolBlock(drag.id, { quadrant });
            } else if (drag.kind === 'planned') {
                void this.plugin.returnPlannedToPool(drag.id, quadrant);
            } else {
                const preset = this.plugin.settings.presets.find((item) => item.id === drag.id);
                if (preset) void this.plugin.addPresetBlock(preset, quadrant);
            }
        });
    }

    private renderShelfPreset(
        shelf: HTMLElement,
        preset: PresetBlock,
        quadrant: Quadrant,
        settings: Settings,
    ): void {
        const color = quadrantColor(settings, quadrant);
        const mini = shelf.createEl('button', { cls: 'ft-shelf-preset' });
        mini.setAttr('draggable', 'true');
        mini.draggable = true;
        mini.style.borderLeftColor = color;
        mini.style.setProperty('--ft-qcolor', color);
        mini.setAttr('data-tip', ttf('Click to add to {quadrant}; drag to the tower to reserve', {
            quadrant: quadrantLabel(quadrant),
        }));
        mini.createSpan({ cls: 'ft-shelf-title', text: preset.title });
        mini.createSpan({ cls: 'ft-shelf-mins', text: `${preset.minutes}m` });
        mini.addEventListener('click', () => {
            void this.plugin.addPresetBlock(preset, quadrant);
        });
        mini.addEventListener('dragstart', (event) => {
            this.dragState = { kind: 'preset', id: preset.id, quadrant };
            if (event.dataTransfer) {
                event.dataTransfer.setData('text/plain', preset.id);
                event.dataTransfer.effectAllowed = 'copy';
            }
            mini.addClass('is-dragging');
            this.contentEl.addClass('is-dragging-active');
        });
        mini.addEventListener('dragend', () => {
            mini.removeClass('is-dragging');
            this.clearDragState();
        });
    }

    private renderPoolCard(
        container: HTMLElement,
        block: PoolBlock,
        settings: Settings,
        schedule: Schedule,
    ): void {
        const color = quadrantColor(settings, block.quadrant);
        const card = container.createDiv({ cls: 'ft-pool-card' });
        card.setAttr('data-id', block.id);
        card.setAttr('draggable', 'true');
        card.draggable = true;
        card.style.borderLeftColor = color;
        card.style.backgroundColor = hexToRgba(color, 0.1);

        const shadow = poolShadow(block);
        if (block.doneSec >= 1) {
            card.addClass('has-shadow');
            const shade = card.createDiv({ cls: 'ft-card-shadow' });
            shade.style.height = `${Math.round(shadow.ratio * 100)}%`;
            shade.style.backgroundColor = hexToRgba(color, 0.55);
        }

        const top = card.createDiv({ cls: 'ft-pool-card-top' });
        top.createSpan({ cls: 'ft-pool-title', text: block.title });
        const minutes = Math.max(1, Math.round(block.remainingSec / 60));
        top.createSpan({ cls: 'ft-pool-minutes', text: ttf('{minutes} min', { minutes }) });

        if (block.doneSec >= 1) {
            card.createDiv({
                cls: 'ft-shadow-label',
                text: ttf('Shadow: {done} done, {left} left', {
                    done: formatShortDuration(block.doneSec),
                    left: formatShortDuration(block.remainingSec),
                }),
            });
        }

        const actions = card.createDiv({ cls: 'ft-card-actions' });
        const scheduleBtn = actions.createEl('button', {
            cls: 'ft-mini-btn ft-pool-schedule',
            text: tt('Schedule'),
            attr: { 'data-tip': tt('Schedule') },
        });
        scheduleBtn.addEventListener('click', (event) => {
            event.stopPropagation();
            void this.plugin.schedulePoolBlock(block.id);
        });
        const startBtn = actions.createEl('button', {
            cls: 'ft-mini-btn ft-pool-start',
            text: tt('Start now'),
            attr: { 'data-tip': tt('Start now (pauses current; its remainder goes first on the tower)') },
        });
        startBtn.addEventListener('click', (event) => {
            event.stopPropagation();
            void this.plugin.startPoolBlock(block.id);
        });
        const editBtn = actions.createEl('button', {
            cls: 'ft-icon-btn ft-pool-edit',
            text: '✎',
            attr: { 'data-tip': tt('Edit') },
        });
        editBtn.addEventListener('click', (event) => {
            event.stopPropagation();
            new AddBlockModal(this.app, this.plugin, { mode: 'edit-pool', targetId: block.id }).open();
        });
        const deleteBtn = actions.createEl('button', {
            cls: 'ft-icon-btn ft-pool-delete',
            text: '✕',
            attr: { 'data-tip': tt('Delete') },
        });
        deleteBtn.addEventListener('click', (event) => {
            event.stopPropagation();
            void this.plugin.removePoolBlock(block.id);
        });

        card.addEventListener('dblclick', () => {
            new AddBlockModal(this.app, this.plugin, { mode: 'edit-pool', targetId: block.id }).open();
        });
        card.addEventListener('dragstart', (event) => {
            this.dragState = { kind: 'pool', id: block.id };
            if (event.dataTransfer) {
                event.dataTransfer.setData('text/plain', block.id);
                event.dataTransfer.effectAllowed = 'move';
            }
            card.addClass('is-dragging');
            this.contentEl.addClass('is-dragging-active');
        });
        card.addEventListener('dragend', () => {
            card.removeClass('is-dragging');
            this.clearDragState();
        });
        this.attachTooltip(card, () => this.poolTooltip(block, settings, schedule));
    }

    private renderTower(
        body: HTMLElement,
        schedule: Schedule,
        summary: ReturnType<typeof summarizeDoneBlocks>,
        settings: Settings,
        now: number,
    ): void {
        const column = body.createDiv({ cls: 'ft-tower-column' });
        const head = column.createDiv({ cls: 'ft-tower-head' });
        const headLeft = head.createDiv({ cls: 'ft-tower-head-left' });
        headLeft.createSpan({ cls: 'ft-tower-title', text: tt('Main tower') });
        headLeft.createSpan({ cls: 'ft-tower-done-total', text: ttf('Done {duration}', { duration: formatShortDuration(summary.focusSec) }) });
        const nav = head.createDiv({ cls: 'ft-tower-nav' });
        const prevBtn = nav.createEl('button', {
            cls: 'ft-icon-btn ft-btn-prev-planned',
            text: '▼',
            attr: { 'data-tip': tt('Previous reserved block') },
        });
        prevBtn.addEventListener('click', () => this.jumpPlanned('prev'));
        const nextBtn = nav.createEl('button', {
            cls: 'ft-icon-btn ft-btn-next-planned',
            text: '▲',
            attr: { 'data-tip': tt('Next reserved block') },
        });
        nextBtn.addEventListener('click', () => this.jumpPlanned('next'));
        const nowBtn = nav.createEl('button', {
            cls: 'ft-icon-btn ft-btn-now',
            text: '⌖',
            attr: { 'data-tip': tt('Center on now') },
        });
        nowBtn.addEventListener('click', () => {
            this.userScrolled = false;
            this.scrollToNow(true);
        });

        const dayStartMs = startOfLocalDay(now);
        const dayEndMs = dayStartMs + 24 * 3600 * 1000;
        const bottomMs = Math.min(dayStartMs, now - 2 * 3600 * 1000);
        const latestKnown = Math.max(dayEndMs, schedule.finishAt ?? now, now + 2 * 3600 * 1000);
        this.timelineTopMs = latestKnown + 30 * 60 * 1000;
        this.timelineNowMs = now;
        const totalMinutes = (this.timelineTopMs - bottomMs) / 60000;
        const totalHeight = TIMELINE_PAD_TOP + totalMinutes * this.pxPerMin() + TIMELINE_PAD_BOTTOM;

        const towerBody = column.createDiv({ cls: 'ft-tower-body' });
        const scroll = towerBody.createDiv({ cls: 'ft-tower-scroll' });
        this.scrollEl = scroll;
        const tower = scroll.createDiv({ cls: 'ft-tower' });
        this.towerEl = tower;
        tower.style.height = `${Math.round(totalHeight)}px`;

        // Hour ruler & grid lines.
        const firstHour = new Date(bottomMs);
        firstHour.setMinutes(0, 0, 0);
        for (let time = firstHour.getTime(); time <= this.timelineTopMs; time += 3600 * 1000) {
            const y = this.timeToY(time);
            if (y < 0 || y > totalHeight) continue;
            const line = tower.createDiv({ cls: 'ft-hour-line' });
            line.style.top = `${Math.round(y)}px`;
            const label = tower.createDiv({ cls: 'ft-hour-label' });
            label.style.top = `${Math.round(y)}px`;
            let labelText = formatClock(time);
            if (time >= dayEndMs) labelText += '+1';
            else if (time < dayStartMs) labelText += '-1';
            label.setText(labelText);
            if (time >= dayStartMs && time < dayEndMs) {
                const hour = new Date(time).getHours();
                if (hour % 2 === 0) {
                    line.addClass('is-major');
                    label.addClass('is-major');
                }
            }
            const halfTime = time + 30 * 60 * 1000;
            if (halfTime < this.timelineTopMs) {
                const halfY = this.timeToY(halfTime);
                if (halfY >= 0 && halfY <= totalHeight) {
                    const half = tower.createDiv({ cls: 'ft-hour-half' });
                    half.style.top = `${Math.round(halfY)}px`;
                }
            }
        }

        for (const block of this.plugin.state.tower) {
            this.renderTowerBlock(tower, block, schedule, summary, settings);
        }
        const flag = tower.createDiv({ cls: 'ft-flag' });
        this.live.flag = flag;

        const nowLine = tower.createDiv({ cls: 'ft-now-line' });
        const nowLabel = nowLine.createSpan({ cls: 'ft-now-label' });
        this.live.nowLine = nowLine;
        this.live.nowLabel = nowLabel;

        const insertLine = tower.createDiv({ cls: 'ft-insert-line' });
        this.insertLineEl = insertLine;

        tower.addEventListener('dragover', (event) => {
            if (!this.dragState) return;
            event.preventDefault();
            if (event.dataTransfer) event.dataTransfer.dropEffect = 'move';
            tower.addClass('is-drop-target');
            const info = this.dropInfo(event, schedule);
            const draggingId = this.dragState.kind === 'planned' ? this.dragState.id : null;
            if (draggingId && draggingId === info.targetId) {
                insertLine.removeClass('is-visible');
            } else {
                insertLine.style.top = `${Math.round(info.lineY)}px`;
                insertLine.addClass('is-visible');
            }
        });
        tower.addEventListener('dragleave', (event) => {
            if (event.target === tower) {
                tower.removeClass('is-drop-target');
                insertLine.removeClass('is-visible');
            }
        });
        tower.addEventListener('drop', (event) => {
            const drag = this.dragState;
            tower.removeClass('is-drop-target');
            insertLine.removeClass('is-visible');
            if (!drag) return;
            event.preventDefault();
            event.stopPropagation();
            this.handleTowerDrop(event, drag, schedule);
        });

        // Height meter compared to the daily standard height.
        const standard = standardTargetScore(settings);
        const meter = towerBody.createDiv({ cls: 'ft-meter' });
        meter.setAttr('data-tip', ttf('Standard height: {hours}h of important-not-urgent work = {score} points', {
            hours: settings.standardHours,
            score: Math.round(standard),
        }));
        meter.createDiv({
            cls: 'ft-meter-label',
            text: ttf('Target {score}', { score: Math.round(standard) }),
        });
        const track = meter.createDiv({ cls: 'ft-meter-track' });
        const fill = track.createDiv({ cls: 'ft-meter-fill' });
        const fillPct = standard > 0 ? Math.min(100, (summary.score / standard) * 100) : 0;
        fill.style.height = `${fillPct}%`;
        fill.style.backgroundColor = summary.mixedColor ?? '#9aa0a6';
        track.createDiv({ cls: 'ft-meter-target' });
        meter.createDiv({ cls: 'ft-meter-value', text: summary.score.toFixed(1) });

        const dropPlanned = column.createDiv({ cls: 'ft-drop-planned', text: tt('Drag a block here to reserve it, then press start') });
        dropPlanned.addEventListener('dragover', (event) => {
            if (!this.dragState) return;
            event.preventDefault();
            dropPlanned.addClass('is-drop-target');
            if (insertLine && this.towerEl) {
                insertLine.style.top = `${Math.round(this.timeToY(this.timelineNowMs))}px`;
                insertLine.addClass('is-visible');
            }
        });
        dropPlanned.addEventListener('dragleave', () => {
            dropPlanned.removeClass('is-drop-target');
            insertLine.removeClass('is-visible');
        });
        dropPlanned.addEventListener('drop', (event) => {
            const drag = this.dragState;
            dropPlanned.removeClass('is-drop-target');
            insertLine.removeClass('is-visible');
            if (!drag) return;
            event.preventDefault();
            event.stopPropagation();
            this.clearDragState();
            if (drag.kind === 'pool') void this.plugin.schedulePoolBlock(drag.id);
            else if (drag.kind === 'preset') {
                const preset = this.plugin.settings.presets.find((item) => item.id === drag.id);
                if (preset) void this.plugin.addPresetToTower(preset);
            }
        });

        scroll.addEventListener('scroll', () => {
            if (!this.suppressScroll) this.userScrolled = true;
            this.scheduleTreeLines();
        });
        scroll.addEventListener('wheel', () => { this.userScrolled = true; }, { passive: true });
    }

    /** Jump the viewport to the nearest reserved block above or below the view centre. */
    private jumpPlanned(direction: 'prev' | 'next'): void {
        const scroll = this.scrollEl;
        const tower = this.towerEl;
        if (!scroll || !tower) return;
        const towerRect = tower.getBoundingClientRect();
        const viewCenter = scroll.scrollTop + scroll.clientHeight / 2;
        const candidates = Array.from(tower.querySelectorAll<HTMLElement>('.ft-block[data-status="planned"]'))
            .map((el) => {
                const rect = el.getBoundingClientRect();
                const center = rect.top - towerRect.top + rect.height / 2;
                return { center };
            });
        if (candidates.length === 0) return;
        // 'next' moves to the future (visually above, smaller y); 'prev' goes back toward now.
        const target = direction === 'next'
            ? candidates
                .filter((item) => item.center < viewCenter - 12)
                .sort((a, b) => b.center - a.center)[0]
            : candidates
                .filter((item) => item.center > viewCenter + 12)
                .sort((a, b) => a.center - b.center)[0];
        if (!target) return;
        this.userScrolled = true;
        scroll.scrollTo({
            top: Math.max(0, target.center - scroll.clientHeight / 2),
            behavior: 'smooth',
        });
    }

    private dropInfo(
        event: DragEvent,
        schedule: Schedule,
    ): { targetId: string | null; position: number; upperHalf: boolean; lineY: number } {
        const tower = this.towerEl;
        const towerRect = tower?.getBoundingClientRect();
        const targetEl = (event.target as HTMLElement | null)?.closest<HTMLElement>('.ft-block[data-status="planned"]') ?? null;
        const fallbackY = this.timeToY(this.timelineNowMs) - 8;
        if (!tower || !towerRect || !targetEl) {
            return { targetId: null, position: schedule.planned.length, upperHalf: true, lineY: fallbackY };
        }
        const targetId = targetEl.getAttribute('data-id') ?? '';
        const timing = schedule.planned.find((item) => item.block.id === targetId);
        if (!timing) {
            return { targetId: null, position: schedule.planned.length, upperHalf: true, lineY: fallbackY };
        }
        const rect = targetEl.getBoundingClientRect();
        const upperHalf = event.clientY < rect.top + rect.height / 2;
        const lineY = upperHalf
            ? rect.top - towerRect.top - 2
            : rect.bottom - towerRect.top + 2;
        const position = upperHalf ? timing.index + 1 : timing.index;
        return { targetId, position, upperHalf, lineY };
    }

    private handleTowerDrop(event: DragEvent, drag: DragState, schedule: Schedule): void {
        const info = this.dropInfo(event, schedule);
        this.clearDragState();
        if (drag.kind === 'pool') {
            void this.plugin.schedulePoolBlock(drag.id, info.position);
            return;
        }
        if (drag.kind === 'preset') {
            const preset = this.plugin.settings.presets.find((item) => item.id === drag.id);
            if (preset) void this.plugin.addPresetToTower(preset, info.position);
            return;
        }
        // Reorder an already reserved block.
        const ids = schedule.planned.map((item) => item.block.id).filter((id) => id !== drag.id);
        if (info.targetId && info.targetId !== drag.id) {
            const targetIndex = ids.indexOf(info.targetId);
            if (targetIndex >= 0) ids.splice(targetIndex + (info.upperHalf ? 1 : 0), 0, drag.id);
            else ids.push(drag.id);
        } else if (!info.targetId) {
            ids.push(drag.id);
        }
        void this.plugin.setPlannedOrder(ids);
    }

    private renderTowerBlock(
        tower: HTMLElement,
        block: TowerBlock,
        schedule: Schedule,
        summary: ReturnType<typeof summarizeDoneBlocks>,
        settings: Settings,
    ): void {
        const timing = schedule.timings[block.id];
        const isBreak = block.kind !== 'focus';
        const status = block.status;
        const color = isBreak ? '#8c9ba8' : quadrantColor(settings, block.quadrant);
        const now = this.timelineNowMs;
        const start = timing?.start ?? now;
        const end = timing?.end ?? now;
        const top = this.timeToY(end);
        const contentHeight = Math.max(0, ((end - start) / 60000) * this.pxPerMin());

        const el = tower.createDiv({
            cls: `ft-block ft-${status} ft-kind-${block.kind}`,
        });
        el.setAttr('data-id', block.id);
        el.setAttr('data-status', status);
        el.setAttr('data-kind', block.kind);
        if (!isBreak) el.addClass(`ft-quadrant-q${quadrantOf(block)}`);
        if (isBreak) el.addClass('ft-break');
        if (block.isBackfill) el.addClass('is-backfill');
        if (this.selectedId === block.id) el.addClass('is-selected');

        const minHeight = isBreak ? MIN_BREAK_HEIGHT : MIN_BLOCK_HEIGHT;
        let height = Math.max(minHeight, Math.round(contentHeight));
        const isSlab = contentHeight < 14;
        if (isSlab) {
            height = Math.max(10, Math.round(contentHeight));
            el.addClass('is-slab');
        } else if (height < 24) {
            el.addClass('is-tiny');
        }
        if (!isSlab && height < 42) el.addClass('is-compact');
        el.style.top = `${Math.round(top)}px`;
        el.style.height = `${height}px`;
        el.style.setProperty('--ft-block-color', color);

        const priorDone = Math.max(0, block.doneSec ?? 0);
        const hasShadow = !isBreak && status === 'planned' && priorDone >= 1;
        if (hasShadow) el.addClass('has-shadow');

        if (status === 'planned' || status === 'current') el.setAttr('draggable', 'true');
        if (status === 'planned') el.draggable = true;
        if (status === 'done') {
            if (isBreak) {
                el.addClass('ft-done-break');
            } else {
                const doneColor = summary.mixedColor ?? '#9aa0a6';
                el.style.backgroundColor = doneColor;
                el.style.color = contrastTextColor(doneColor);
            }
        } else if (status === 'planned') {
            el.style.borderColor = color;
            el.style.backgroundColor = hexToRgba(color, 0.22);
            el.style.borderLeft = `4px solid ${color}`;
        } else if (status === 'current') {
            el.style.borderColor = color;
            el.style.backgroundColor = hexToRgba(color, 0.16);
            el.style.borderLeft = `4px solid ${color}`;
        }

        // Progress fill for the running block.
        let progressEl: HTMLElement | undefined;
        if (status === 'current') {
            progressEl = el.createDiv({ cls: 'ft-block-progress' });
            progressEl.style.backgroundColor = hexToRgba(color, 0.45);
            if (schedule.current) progressEl.style.height = `${Math.round(schedule.current.progress * 100)}%`;
        }

        const row = el.createDiv({ cls: 'ft-block-row' });
        const titleWrap = row.createDiv({ cls: 'ft-block-title-wrap' });
        if (isBreak) {
            titleWrap.createSpan({ cls: 'ft-block-icon', text: block.kind === 'shortBreak' ? '☕' : '🌙' });
        }
        titleWrap.createSpan({ cls: 'ft-block-title', text: blockLabel(block) });

        const badge = row.createSpan({ cls: 'ft-block-badge' });
        let timerEl: HTMLElement | undefined;
        let timeEl: HTMLElement | undefined;
        let metaEl: HTMLElement | undefined;
        if (status === 'current') {
            timerEl = badge.createSpan({ cls: 'ft-block-timer' });
            this.live.currentBlockTimer = timerEl;
        } else if (status === 'planned') {
            timerEl = badge.createSpan({ cls: 'ft-block-duration', text: ttf('Planned {duration}', { duration: formatShortDuration(block.plannedSec) }) });
            timeEl = badge.createSpan({ cls: 'ft-block-time' });
        } else if (status === 'done') {
            badge.createSpan({
                cls: 'ft-block-badge-text',
                text: ttf('Actual {duration}', { duration: formatShortDuration(block.actualSec ?? 0) }),
            });
            const done = el.createDiv({ cls: 'ft-block-meta' });
            if (timing && timing.start && timing.end) {
                done.setText(clockRangeText(timing.start, timing.end));
            }
        }

        if (status === 'current' || status === 'planned') {
            metaEl = el.createDiv({ cls: 'ft-block-meta' });
            if (isBreak) metaEl.setText(tt('Break'));
            else if (hasShadow) {
                metaEl.setText(ttf('Shadow: {done} done, {left} left', {
                    done: formatShortDuration(priorDone),
                    left: formatShortDuration(block.plannedSec),
                }));
            }
        }
        if (hasShadow) {
            const shade = el.createDiv({ cls: 'ft-block-shadow' });
            shade.style.height = `${Math.round(doneShadowRatio(priorDone, block.plannedSec) * 100)}%`;
            shade.style.backgroundColor = hexToRgba(color, 0.55);
        }

        if (status === 'current') {
            this.live.currentBlockEl = el;
            this.live.currentBlockProgress = progressEl ?? null;
            this.live.currentBlockMeta = metaEl ?? null;
        }
        this.live.blocks.set(block.id, { blockEl: el, timerEl, progressEl, timeEl });

        el.addEventListener('click', (event) => {
            const target = event.target as HTMLElement | null;
            if (target?.closest('button')) return;
            this.selectBlock(block.id === this.selectedId ? null : block.id);
        });

        if (status === 'current') {
            const actions = el.createDiv({ cls: 'ft-block-actions ft-current-actions' });
            const pauseBtn = actions.createEl('button', {
                cls: 'ft-icon-btn ft-block-pause',
                text: '⏸',
                attr: { 'data-tip': tt('Pause (remainder stays first on the tower)') },
            });
            pauseBtn.addEventListener('click', (event) => {
                event.stopPropagation();
                void this.plugin.pauseCurrent();
            });
            const completeBtn = actions.createEl('button', {
                cls: 'ft-icon-btn ft-block-complete',
                text: '✓',
                attr: { 'data-tip': tt('Complete') },
            });
            completeBtn.addEventListener('click', (event) => {
                event.stopPropagation();
                void this.plugin.completeCurrent();
            });
        }

        if (status === 'planned') {
            el.draggable = true;
            el.addEventListener('dragstart', (event) => {
                this.dragState = { kind: 'planned', id: block.id };
                if (event.dataTransfer) {
                    event.dataTransfer.setData('text/plain', block.id);
                    event.dataTransfer.effectAllowed = 'move';
                }
                el.addClass('is-dragging');
                this.contentEl.addClass('is-dragging-active');
            });
            el.addEventListener('dragend', () => {
                el.removeClass('is-dragging');
                this.clearDragState();
            });
            el.addEventListener('dblclick', (event) => {
                event.stopPropagation();
                if (!isBreak) new AddBlockModal(this.app, this.plugin, { mode: 'edit-planned', targetId: block.id }).open();
            });

            const actions = el.createDiv({ cls: 'ft-block-actions' });
            const startBtn = actions.createEl('button', {
                cls: 'ft-icon-btn ft-block-start',
                text: '▶',
                attr: { 'data-tip': tt('Start (pauses current; its remainder goes first on the tower)') },
            });
            startBtn.addEventListener('click', (event) => {
                event.stopPropagation();
                void this.plugin.startTowerBlock(block.id);
            });
            if (!isBreak) {
                const editBtn = actions.createEl('button', {
                    cls: 'ft-icon-btn ft-block-edit',
                    text: '✎',
                    attr: { 'data-tip': tt('Edit') },
                });
                editBtn.addEventListener('click', (event) => {
                    event.stopPropagation();
                    new AddBlockModal(this.app, this.plugin, { mode: 'edit-planned', targetId: block.id }).open();
                });
            }
            const upBtn = actions.createEl('button', {
                cls: 'ft-icon-btn ft-block-up',
                text: '↑',
                attr: { 'data-tip': tt('Move up') },
            });
            upBtn.addEventListener('click', (event) => {
                event.stopPropagation();
                void this.plugin.movePlanned(block.id, 1);
            });
            const downBtn = actions.createEl('button', {
                cls: 'ft-icon-btn ft-block-down',
                text: '↓',
                attr: { 'data-tip': tt('Move down') },
            });
            downBtn.addEventListener('click', (event) => {
                event.stopPropagation();
                void this.plugin.movePlanned(block.id, -1);
            });
            const removeBtn = actions.createEl('button', {
                cls: `ft-icon-btn ${isBreak ? 'ft-block-delete' : 'ft-block-return'}`,
                text: isBreak ? '✕' : '↩',
                attr: {
                    'data-tip': isBreak ? tt('Delete') : tt('Return to quadrant'),
                },
            });
            removeBtn.addEventListener('click', (event) => {
                event.stopPropagation();
                if (isBreak) void this.plugin.removePlannedBlock(block.id);
                else void this.plugin.returnPlannedToPool(block.id);
            });
        }

        this.attachTooltip(el, () => this.towerTooltip(block, schedule, summary, settings));
    }

    // ------------------------------------------------------------------- live

    private renderCurrentBlockState(schedule: Schedule): void {
        const current = schedule.current;
        if (!current) return;
        const remainingText = current.overtimeSec > 0
            ? formatTimer(current.overtimeSec)
            : formatTimer(current.remainingSec);
        const fullText = current.overtimeSec > 0
            ? `+${remainingText}`
            : `${remainingText} / ${formatTimer(current.plannedSec)}`;
        if (this.live.currentTimer) this.live.currentTimer.setText(fullText);
        if (this.live.currentBlockTimer) this.live.currentBlockTimer.setText(fullText);
        if (this.live.currentProgress) {
            this.live.currentProgress.style.width = `${Math.round(current.progress * 100)}%`;
        }
        if (this.live.currentBlockProgress) {
            this.live.currentBlockProgress.style.height = `${Math.round(current.progress * 100)}%`;
        }
        if (this.live.currentBlockEl) {
            this.live.currentBlockEl.toggleClass('is-overtime', current.overtimeSec > 0);
        }
        if (this.live.currentStatus) {
            this.live.currentStatus.toggleClass('is-overtime', current.overtimeSec > 0);
        }
        const timing = schedule.timings[current.block.id];
        const metaText = current.overtimeSec > 0
            ? ttf('Overtime {time}', { time: formatTimer(current.overtimeSec) })
            : ttf('Remaining {time}', { time: formatTimer(current.remainingSec) });
        if (this.live.currentMeta) this.live.currentMeta.setText(metaText);
        if (this.live.currentBlockMeta && timing) {
            this.live.currentBlockMeta.setText(ttf('Estimated {start} – {end}', {
                start: formatClock(timing.start),
                end: formatClock(timing.end),
            }));
        }
    }

    updateLive(): void {
        const state = this.plugin.state;
        const settings = this.plugin.settings;
        const now = Date.now();
        this.timelineNowMs = now;
        const schedule = computeSchedule(state.tower, now);
        const summary = summarizeDoneBlocks(state.tower, settings);

        if (this.live.summaryDone) {
            this.live.summaryDone.setText(ttf('Done {duration}', { duration: formatShortDuration(summary.focusSec) }));
        }
        const finishText = schedule.finishAt
            ? ttf('Estimated finish {time}', { time: formatClock(schedule.finishAt) })
            : tt('No reserved time yet');
        if (this.live.summaryFinish) this.live.summaryFinish.setText(finishText);
        const overtimeNow = (schedule.current?.overtimeSec ?? 0) > 0;
        this.live.overtimeActions?.toggleClass('is-visible', overtimeNow);
        this.live.overtimeActions?.parentElement?.toggleClass('is-overtime', overtimeNow);
        if (this.live.flag) {
            this.live.flag.setText(schedule.finishAt ? `⚑ ${finishText}` : finishText);
            this.live.flag.toggleClass('has-finish', schedule.finishAt !== null);
            this.live.flag.toggleClass('is-empty-flag', schedule.finishAt === null);
            const flagTop = schedule.finishAt ? this.timeToY(schedule.finishAt) : this.timeToY(now) + 28;
            this.live.flag.style.top = `${Math.round(flagTop)}px`;
        }

        if (this.live.nowLine) {
            const topStr = `${Math.round(this.timeToY(now))}px`;
            if (this.live.nowLine.style.top !== topStr) {
                this.live.nowLine.style.top = topStr;
                this.scheduleTreeLines();
            }
        }
        if (this.live.nowLabel) {
            this.live.nowLabel.setText(ttf('Now {time}', { time: formatClock(now) }));
        }

        this.renderCurrentBlockState(schedule);

        for (const [id, refs] of this.live.blocks) {
            const block = state.tower.find((item) => item.id === id);
            if (!block) continue;
            const timing = schedule.timings[id];
            if (timing) {
                const topStr = `${Math.round(this.timeToY(timing.end))}px`;
                if (refs.blockEl.style.top !== topStr) refs.blockEl.style.top = topStr;
                if (block.status === 'current') {
                    const contentHeight = Math.max(0, ((timing.end - timing.start) / 60000) * this.pxPerMin());
                    const minHeight = block.kind === 'focus' ? MIN_BLOCK_HEIGHT : MIN_BREAK_HEIGHT;
                    const heightStr = `${Math.max(minHeight, Math.round(contentHeight))}px`;
                    if (refs.blockEl.style.height !== heightStr) refs.blockEl.style.height = heightStr;
                }
            }
            if (block.status === 'planned' && refs.timeEl && timing) {
                const rangeText = `${formatClock(timing.start)}–${formatClock(timing.end)}`;
                if (refs.timeEl.textContent !== rangeText) refs.timeEl.setText(rangeText);
            }
        }

        if (this.live.detail) {
            this.renderDetail(this.live.detail, schedule, summary, settings);
        }
        if (settings.autoFollowNow !== false && !this.userScrolled) {
            const intervalMs = Math.max(1, settings.autoFollowIntervalMin || 5) * 60000;
            if (Date.now() - this.lastAutoCenterAt >= intervalMs) this.scrollToNow();
        }
    }

    private renderDetail(
        el: HTMLElement,
        schedule: Schedule,
        summary: ReturnType<typeof summarizeDoneBlocks>,
        settings: Settings,
    ): void {
        el.empty();
        const id = this.selectedId;
        const block = id ? this.plugin.state.tower.find((item) => item.id === id) : undefined;
        if (!block) {
            el.setText(tt('No block selected'));
            return;
        }
        this.buildBlockDetail(el, block, schedule, summary, settings);
    }

    private buildBlockDetail(
        container: HTMLElement,
        block: TowerBlock,
        schedule: Schedule,
        summary: ReturnType<typeof summarizeDoneBlocks>,
        settings: Settings,
    ): void {
        const timing = schedule.timings[block.id];
        const isBreak = block.kind !== 'focus';
        const color = isBreak ? '#8c9ba8' : quadrantColor(settings, block.quadrant);
        const dot = container.createSpan({ cls: 'ft-dot' });
        dot.style.backgroundColor = color;
        container.createSpan({ cls: 'ft-detail-title', text: blockLabel(block) });
        const parts: string[] = [];
        if (!isBreak) parts.push(quadrantLabel(quadrantOf(block)));
        if (block.status === 'done') {
            parts.push(ttf('Actual {duration}', { duration: formatShortDuration(block.actualSec ?? 0) }));
            if (timing) parts.push(ttf('Actual {start} – {end}', {
                start: formatClock(timing.start),
                end: formatClock(timing.end),
            }));
            if (!isBreak) {
                const score = ((block.actualSec ?? 0) / 60) * blockScore(block, settings);
                parts.push(ttf('Score contribution +{score}', { score: score.toFixed(1) }));
            }
        } else if (block.status === 'current' && schedule.current) {
            parts.push(`${formatTimer(schedule.current.elapsedSec)} / ${formatTimer(schedule.current.plannedSec)}`);
            if (timing) parts.push(ttf('Estimated {start} – {end}', {
                start: formatClock(timing.start),
                end: formatClock(timing.end),
            }));
        } else {
            parts.push(ttf('Planned {duration}', { duration: formatShortDuration(block.plannedSec) }));
            if (timing) parts.push(ttf('Estimated {start} – {end}', {
                start: formatClock(timing.start),
                end: formatClock(timing.end),
            }));
            if (!isBreak) {
                const score = (block.plannedSec / 60) * blockScore(block, settings);
                parts.push(ttf('Score contribution +{score}', { score: score.toFixed(1) }));
            }
        }
        container.createSpan({ cls: 'ft-detail-text', text: parts.join(' · ') });
        if (block.status === 'planned') {
            const actions = container.createSpan({ cls: 'ft-detail-actions' });
            const startBtn = actions.createEl('button', {
                cls: 'ft-mini-btn ft-detail-start',
                text: `▶ ${tt('Start')}`,
            });
            startBtn.addEventListener('click', (event) => {
                event.stopPropagation();
                void this.plugin.startTowerBlock(block.id);
            });
            if (!isBreak) {
                const editBtn = actions.createEl('button', {
                    cls: 'ft-mini-btn ft-detail-edit',
                    text: '✎',
                    attr: { 'data-tip': tt('Edit') },
                });
                editBtn.addEventListener('click', (event) => {
                    event.stopPropagation();
                    new AddBlockModal(this.app, this.plugin, { mode: 'edit-planned', targetId: block.id }).open();
                });
            }
            const upBtn = actions.createEl('button', {
                cls: 'ft-mini-btn ft-detail-up',
                text: '↑',
                attr: { 'data-tip': tt('Move up') },
            });
            upBtn.addEventListener('click', (event) => {
                event.stopPropagation();
                void this.plugin.movePlanned(block.id, 1);
            });
            const downBtn = actions.createEl('button', {
                cls: 'ft-mini-btn ft-detail-down',
                text: '↓',
                attr: { 'data-tip': tt('Move down') },
            });
            downBtn.addEventListener('click', (event) => {
                event.stopPropagation();
                void this.plugin.movePlanned(block.id, -1);
            });
            const removeBtn = actions.createEl('button', {
                cls: 'ft-mini-btn ft-detail-remove',
                text: isBreak ? '✕' : '↩',
                attr: { 'data-tip': isBreak ? tt('Delete') : tt('Return to quadrant') },
            });
            removeBtn.addEventListener('click', (event) => {
                event.stopPropagation();
                if (isBreak) void this.plugin.removePlannedBlock(block.id);
                else void this.plugin.returnPlannedToPool(block.id);
            });
        }
        container.createSpan({ cls: 'ft-detail-hint', text: tt('Hover for details') });
        void summary;
    }

    private async exportToday(): Promise<void> {
        const labels: Record<Quadrant, string> = {
            q1: quadrantLabel('q1'),
            q2: quadrantLabel('q2'),
            q3: quadrantLabel('q3'),
            q4: quadrantLabel('q4'),
        };
        const markdown = exportStateToMarkdown(this.plugin.state, { quadrantLabels: labels });
        try {
            await navigator.clipboard.writeText(markdown);
            new Notice(tt('Copied today\'s to-do list to the clipboard'));
        } catch {
            new Notice(tt('Could not copy to the clipboard'));
        }
    }

    // ---------------------------------------------------------------- tooltip

    private bindStaticTooltips(): void {
        if (this.staticTipsBound) return;
        this.staticTipsBound = true;
        const container = this.contentEl;
        container.addEventListener('mouseover', (event) => {
            const target = (event.target as HTMLElement | null)?.closest?.('[data-tip]') as HTMLElement | null;
            if (!target || !container.contains(target)) return;
            const related = event.relatedTarget as Node | null;
            if (related && target.contains(related)) return;
            const text = target.getAttribute('data-tip') ?? '';
            if (!text) return;
            this.pointer = { x: event.clientX, y: event.clientY };
            this.scheduleTip(() => text.split('\n'));
        });
        container.addEventListener('mousemove', (event) => {
            this.pointer = { x: event.clientX, y: event.clientY };
            if (this.tooltipEl) this.positionTooltip();
        });
        container.addEventListener('mouseout', (event) => {
            const target = (event.target as HTMLElement | null)?.closest?.('[data-tip]') as HTMLElement | null;
            if (!target) return;
            const related = event.relatedTarget as Node | null;
            if (related && target.contains(related)) return;
            this.cancelTip();
        });
        container.addEventListener('mousedown', () => this.cancelTip());
        container.addEventListener('dragstart', () => this.cancelTip());
    }

    private attachTooltip(el: HTMLElement, build: () => string[]): void {
        el.addEventListener('mouseenter', (event) => {
            this.pointer = { x: event.clientX, y: event.clientY };
            this.scheduleTip(build);
        });
        el.addEventListener('mousemove', (event) => {
            this.pointer = { x: event.clientX, y: event.clientY };
            if (this.tooltipEl) this.positionTooltip();
        });
        el.addEventListener('mouseleave', () => this.cancelTip());
        el.addEventListener('dblclick', () => this.cancelTip());
        el.addEventListener('click', () => this.cancelTip());
    }

    private scheduleTip(build: () => string[]): void {
        this.clearTipTimer();
        this.removeTooltipEl();
        this.pendingTipBuild = build;
        this.tipTimer = window.setTimeout(() => {
            this.tipTimer = null;
            const pending = this.pendingTipBuild;
            this.pendingTipBuild = null;
            if (pending) this.showTooltip(pending());
        }, TOOLTIP_DELAY);
    }

    private clearTipTimer(): void {
        if (this.tipTimer !== null) {
            window.clearTimeout(this.tipTimer);
            this.tipTimer = null;
        }
        this.pendingTipBuild = null;
    }

    private cancelTip(): void {
        this.clearTipTimer();
        this.removeTooltipEl();
    }

    private showTooltip(lines: string[]): void {
        if (lines.length === 0) return;
        if (!this.tooltipEl) {
            const doc = this.contentEl.ownerDocument;
            this.tooltipEl = doc.body.createDiv({ cls: 'faketime-tooltip' });
        }
        this.tooltipEl.empty();
        for (const line of lines) this.tooltipEl.createDiv({ text: line });
        this.tooltipEl.addClass('is-visible');
        this.positionTooltip();
    }

    private positionTooltip(): void {
        if (!this.tooltipEl) return;
        const pad = 14;
        const doc = this.contentEl.ownerDocument;
        const view = doc.defaultView ?? window;
        const rect = this.tooltipEl.getBoundingClientRect();
        let x = this.pointer.x + pad;
        let y = this.pointer.y + pad;
        if (x + rect.width > view.innerWidth - 8) x = Math.max(8, this.pointer.x - rect.width - pad);
        if (y + rect.height > view.innerHeight - 8) y = Math.max(8, this.pointer.y - rect.height - pad);
        this.tooltipEl.style.left = `${x}px`;
        this.tooltipEl.style.top = `${y}px`;
    }

    private removeTooltipEl(): void {
        if (this.tooltipEl) {
            this.tooltipEl.remove();
            this.tooltipEl = null;
        }
    }

    private poolTooltip(block: PoolBlock, settings: Settings, schedule: Schedule): string[] {
        void schedule;
        const lines: string[] = [block.title, quadrantLabel(block.quadrant)];
        lines.push(ttf('Remaining {time}', { time: formatShortDuration(block.remainingSec) }));
        if (block.doneSec >= 1) {
            lines.push(ttf('Shadow: {done} done, {left} left', {
                done: formatShortDuration(block.doneSec),
                left: formatShortDuration(block.remainingSec),
            }));
        }
        const score = (block.remainingSec / 60) * (settings.scores[block.quadrant] ?? 0);
        lines.push(ttf('Score contribution +{score}', { score: score.toFixed(1) }));
        return lines;
    }

    private towerTooltip(
        block: TowerBlock,
        schedule: Schedule,
        summary: ReturnType<typeof summarizeDoneBlocks>,
        settings: Settings,
    ): string[] {
        const isBreak = block.kind !== 'focus';
        const timing = schedule.timings[block.id];
        const lines: string[] = [];
        if (isBreak) {
            lines.push(block.kind === 'shortBreak' ? tt('Short break') : tt('Long break'));
        } else {
            lines.push(block.title);
            lines.push(quadrantLabel(quadrantOf(block)));
        }
        if (block.status === 'done') {
            lines.push(ttf('Actual {duration}', { duration: formatShortDuration(block.actualSec ?? 0) }));
            if (timing) {
                lines.push(ttf('Actual {start} – {end}', {
                    start: formatClock(timing.start),
                    end: formatClock(timing.end),
                }));
            }
            if (!isBreak) {
                const score = ((block.actualSec ?? 0) / 60) * blockScore(block, settings);
                lines.push(ttf('Score contribution +{score}', { score: score.toFixed(1) }));
            }
        } else if (block.status === 'current' && schedule.current) {
            lines.push(`${formatTimer(schedule.current.elapsedSec)} / ${formatTimer(schedule.current.plannedSec)}`);
            if (schedule.current.overtimeSec > 0) {
                lines.push(ttf('Overtime {time}', { time: formatTimer(schedule.current.overtimeSec) }));
            } else {
                lines.push(ttf('Remaining {time}', { time: formatTimer(schedule.current.remainingSec) }));
            }
            if (timing) {
                lines.push(ttf('Estimated {start} – {end}', {
                    start: formatClock(timing.start),
                    end: formatClock(timing.end),
                }));
            }
        } else {
            lines.push(ttf('Planned {duration}', { duration: formatShortDuration(block.plannedSec) }));
            if ((block.doneSec ?? 0) >= 1) {
                lines.push(ttf('Shadow: {done} done, {left} left', {
                    done: formatShortDuration(block.doneSec ?? 0),
                    left: formatShortDuration(block.plannedSec),
                }));
            }
            if (timing) {
                lines.push(ttf('Estimated {start} – {end}', {
                    start: formatClock(timing.start),
                    end: formatClock(timing.end),
                }));
            }
            if (!isBreak) {
                const score = (block.plannedSec / 60) * blockScore(block, settings);
                lines.push(ttf('Score contribution +{score}', { score: score.toFixed(1) }));
            }
        }
        if (block.status === 'done') lines.push(tt('Done'));
        void summary;
        return lines;
    }

    // --------------------------------------------------------------- tree lines

    private observeLayout(body: HTMLElement): void {
        this.resizeObserver?.disconnect();
        const observer = new ResizeObserver(() => {
            if (this.lineFrame !== null) window.cancelAnimationFrame(this.lineFrame);
            this.lineFrame = window.requestAnimationFrame(() => {
                this.lineFrame = null;
                this.drawTreeLines();
                if (this.plugin.settings.autoFollowNow !== false && !this.userScrolled) this.scrollToNow();
            });
        });
        observer.observe(body);
        this.resizeObserver = observer;
    }

    private scheduleTreeLines(): void {
        if (this.treeLineFrame !== null) return;
        this.treeLineFrame = window.requestAnimationFrame(() => {
            this.treeLineFrame = null;
            this.drawTreeLines();
        });
    }

    private drawTreeLines(): void {
        const svg = this.lineSvg;
        if (!svg || !svg.isConnected) return;
        const body = svg.parentElement;
        if (!body) return;
        const bodyRect = body.getBoundingClientRect();
        if (bodyRect.width <= 0 || bodyRect.height <= 0) return;
        svg.setAttribute('width', String(Math.round(bodyRect.width)));
        svg.setAttribute('height', String(Math.round(bodyRect.height)));
        svg.setAttribute('viewBox', `0 0 ${bodyRect.width} ${bodyRect.height}`);
        svg.empty();

        const towerColumn = body.querySelector<HTMLElement>('.ft-tower-column');
        if (!towerColumn) return;
        const towerRect = towerColumn.getBoundingClientRect();
        if (towerRect.width <= 0 || towerRect.height <= 0) return;
        const scroll = towerColumn.querySelector<HTMLElement>('.ft-tower-scroll');
        const nowLine = towerColumn.querySelector<HTMLElement>('.ft-now-line');
        const scrollRect = scroll?.getBoundingClientRect() ?? towerRect;
        const nowRect = nowLine?.getBoundingClientRect();
        const nowBox = nowRect && nowRect.width > 0 ? nowRect : null;
        const fallbackHubY = towerRect.top + towerRect.height / 2 - bodyRect.top;
        let hubY = nowBox ? nowBox.top - bodyRect.top : fallbackHubY;
        const minHubY = scrollRect.top - bodyRect.top + 14;
        const maxHubY = scrollRect.bottom - bodyRect.top - 14;
        if (maxHubY > minHubY) hubY = Math.min(maxHubY, Math.max(minHubY, hubY));
        const leftHubX = nowBox ? nowBox.left - bodyRect.left : towerRect.left - bodyRect.left;
        const rightHubX = nowBox ? nowBox.right - bodyRect.left : towerRect.right - bodyRect.left;

        const defs = svg.createSvg('defs');
        const settings = this.plugin.settings;

        // Soft halo behind each hub on the now line.
        for (const hubX of [leftHubX, rightHubX]) {
            const halo = svg.createSvg('circle');
            halo.setAttribute('class', 'ft-tree-hub-halo');
            halo.setAttribute('cx', hubX.toFixed(1));
            halo.setAttribute('cy', hubY.toFixed(1));
            halo.setAttribute('r', '11');
        }

        for (const quadrant of QUADRANTS) {
            const panel = body.querySelector<HTMLElement>(`.ft-quadrant[data-quadrant="${quadrant}"]`);
            if (!panel) continue;
            const panelRect = panel.getBoundingClientRect();
            if (panelRect.width <= 0 || panelRect.height <= 0) continue;
            const isLeft = quadrant === 'q1' || quadrant === 'q3';
            const x1 = (isLeft ? panelRect.right + 1 : panelRect.left - 1) - bodyRect.left;
            const y1 = panelRect.top + panelRect.height / 2 - bodyRect.top;
            const hubX = isLeft ? leftHubX : rightHubX;
            const dx = hubX - x1;
            const c1x = x1 + dx * 0.42;
            const c2x = x1 + dx * 0.8;
            const color = quadrantColor(settings, quadrant);

            const gradId = `ft-flow-grad-${++treeLineGradientSeq}`;
            const grad = defs.createSvg('linearGradient');
            grad.setAttribute('id', gradId);
            grad.setAttribute('gradientUnits', 'userSpaceOnUse');
            grad.setAttribute('x1', x1.toFixed(1));
            grad.setAttribute('y1', y1.toFixed(1));
            grad.setAttribute('x2', hubX.toFixed(1));
            grad.setAttribute('y2', hubY.toFixed(1));
            for (const [offset, opacity] of [['0%', '0.03'], ['55%', '0.2'], ['100%', '0.72']] as const) {
                const stop = grad.createSvg('stop');
                stop.setAttribute('offset', offset);
                stop.setAttribute('stop-color', color);
                stop.setAttribute('stop-opacity', opacity);
            }

            // Tapered ribbon: wide at the quadrant, narrowing to the now hub.
            const w1 = 9;
            const w2 = 2;
            const ribbon = svg.createSvg('path');
            ribbon.setAttribute('class', `ft-tree-ribbon ft-tree-line ft-tree-line-${quadrant}`);
            ribbon.setAttribute('d', [
                `M ${x1.toFixed(1)} ${(y1 - w1).toFixed(1)}`,
                `C ${c1x.toFixed(1)} ${(y1 - w1).toFixed(1)}, ${c2x.toFixed(1)} ${(hubY - w2).toFixed(1)}, ${hubX.toFixed(1)} ${(hubY - w2).toFixed(1)}`,
                `L ${hubX.toFixed(1)} ${(hubY + w2).toFixed(1)}`,
                `C ${c2x.toFixed(1)} ${(hubY + w2).toFixed(1)}, ${c1x.toFixed(1)} ${(y1 + w1).toFixed(1)}, ${x1.toFixed(1)} ${(y1 + w1).toFixed(1)}`,
                'Z',
            ].join(' '));
            ribbon.setAttribute('fill', `url(#${gradId})`);

            const spine = svg.createSvg('path');
            spine.setAttribute('class', `ft-tree-spine ft-tree-line ft-tree-line-${quadrant}`);
            spine.setAttribute('d', `M ${x1.toFixed(1)} ${y1.toFixed(1)} C ${c1x.toFixed(1)} ${y1.toFixed(1)}, ${c2x.toFixed(1)} ${hubY.toFixed(1)}, ${hubX.toFixed(1)} ${hubY.toFixed(1)}`);
            spine.setAttribute('fill', 'none');
            spine.setAttribute('stroke', color);
            spine.setAttribute('stroke-width', '1.3');
            spine.setAttribute('stroke-linecap', 'round');
            spine.setAttribute('opacity', '0.42');

            const anchor = svg.createSvg('circle');
            anchor.setAttribute('class', `ft-tree-anchor ft-tree-line-${quadrant}`);
            anchor.setAttribute('cx', x1.toFixed(1));
            anchor.setAttribute('cy', y1.toFixed(1));
            anchor.setAttribute('r', '3');
            anchor.setAttribute('fill', color);
            anchor.setAttribute('opacity', '0.85');
        }

        // Shared hub markers where the ribbons meet the now line.
        for (const hubX of [leftHubX, rightHubX]) {
            const ring = svg.createSvg('circle');
            ring.setAttribute('class', 'ft-tree-hub-ring');
            ring.setAttribute('cx', hubX.toFixed(1));
            ring.setAttribute('cy', hubY.toFixed(1));
            ring.setAttribute('r', '4.6');
            const core = svg.createSvg('circle');
            core.setAttribute('class', 'ft-tree-hub-core');
            core.setAttribute('cx', hubX.toFixed(1));
            core.setAttribute('cy', hubY.toFixed(1));
            core.setAttribute('r', '2');
        }
    }

    private clearDragState(): void {
        this.dragState = null;
        this.contentEl.removeClass('is-dragging-active');
        this.insertLineEl?.removeClass('is-visible');
        for (const el of Array.from(this.contentEl.querySelectorAll<HTMLElement>('.is-drop-target'))) {
            el.removeClass('is-drop-target');
        }
    }

    /** Exposed for tests: selected block id. */
    getSelectedId(): string | null {
        return this.selectedId;
    }
}
