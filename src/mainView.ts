import { ItemView, Menu, Notice, WorkspaceLeaf, setIcon } from 'obsidian';
import type FakeTimePlugin from '../main';
import { MAX_PARALLEL_WATCHES, breakReminderState, canAddParallelWatch, canInterruptFocus, immediateBreakEligibility, isMergedShortBlock, parallelWatchView, toChineseNumeral, type BreakEligibility } from './engine';
import {
    QUADRANTS,
    type ParallelWatch,
    type PoolBlock,
    type PresetBlock,
    type Quadrant,
    type Settings,
    type TodoItem,
    type TowerBlock,
} from './types';
import {
    BREAK_COLOR,
    DAILY_COLOR,
    REST_COLOR,
    URGENT_COLOR,
    computeSchedule,
    contrastTextColor,
    elapsedDaySec,
    formatClock,
    formatShortDuration,
    formatTimer,
    hexToRgba,
    poolShadow,
    requiredWeightColor,
    requiredWeightToTarget,
    standardTargetScore,
    summarizeDoneBlocks,
    effectiveBlockWeight,
    isTaskWeight,
    weightTintColor,
    type Schedule,
} from './timing';
import { isChinese, quadrantLabel, tt, ttf } from './i18n';
import {
    AddBlockModal,
    EditBreakModal,
    ParallelIntervalModal,
    PlanExtraTimeModal,
    PresetModal,
    PresetTempTimeModal,
    UrgentClassifyModal,
} from './modals';
import { exportStateToMarkdown } from './exportHook';
import { setAccessibleName } from './a11y';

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
    summaryScore: HTMLElement | null;
    overtimeActions: HTMLElement | null;
    flag: HTMLElement | null;
    detail: HTMLElement | null;
    nowLine: HTMLElement | null;
    nowLabel: HTMLElement | null;
    prevNav: HTMLButtonElement | null;
    nextNav: HTMLButtonElement | null;
    undoBtn: HTMLButtonElement | null;
    todoBtn: HTMLButtonElement | null;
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
        summaryScore: null,
        overtimeActions: null,
        flag: null,
        detail: null,
        nowLine: null,
        nowLabel: null,
        prevNav: null,
        nextNav: null,
        undoBtn: null,
        todoBtn: null,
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
    if (block.openEnded && block.status === 'current') {
        if (block.parallelWatchId) {
            return ttf('Parallel: {title}', { title: block.title === 'Untitled' ? tt('Untitled') : block.title });
        }
        return tt('Urgent placeholder');
    }
    if (block.pendingClassify) return tt('Pending classification');
    if (block.daily) return block.title && block.title !== 'Untitled' && block.title !== 'Urgent placeholder'
        ? block.title
        : tt('Daily');
    return block.title === 'Untitled' ? tt('Untitled') : block.title;
}

function dayOffsetFromDayKey(time: number, dayKey: string): number {
    const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(dayKey);
    if (!match) return 0;
    const anchor = new Date(Number(match[1]), Number(match[2]) - 1, Number(match[3]), 12, 0, 0, 0).getTime();
    const d = new Date(time);
    const target = new Date(d.getFullYear(), d.getMonth(), d.getDate(), 12, 0, 0, 0).getTime();
    return Math.round((target - anchor) / (24 * 3600 * 1000));
}

function nextLocalMidnight(now: number): number {
    const d = new Date(now);
    return new Date(d.getFullYear(), d.getMonth(), d.getDate() + 1, 0, 0, 0, 0).getTime();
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
    private hoveredTaskKey: string | null = null;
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
    private gapPreviewEl: HTMLElement | null = null;
    private suppressScroll = false;
    private userScrolled = false;
    private detailStructureKey = '';
    private detailTextEl: HTMLElement | null = null;
    private poolDrop: { quadrant: Quadrant; beforeId: string | null } | null = null;
    private flashTimer: number | null = null;
    private presetOverrides = new Map<string, { minutes: number; timer: number }>();
    private breakButtonsBound = new WeakSet<HTMLElement>();
    private lastBreakSignature = '';
    private resizeCompact: boolean | null = null;
    private preservedScrollTop: number | null = null;
    private preservedRootScrollTop: number | null = null;
    private preservedSideScrollTop: number | null = null;
    private scrollSideToTop = false;
    private sideScrollResetTimer: number | null = null;
    private todoOpen = false;
    /** Visual now-line/tower geometry is frozen at the last centering; timers still use real time. */
    private frozenNowMs: number | null = null;
    private lastBottomMs = 0;
    private lastDailyRefreshAt = 0;

    private win(): Window {
        return this.contentEl.ownerDocument.defaultView ?? window;
    }

    constructor(leaf: WorkspaceLeaf, private readonly plugin: FakeTimePlugin) {
        super(leaf);
    }

    getViewType(): string {
        return MAIN_VIEW_TYPE;
    }

    getDisplayText(): string {
        return tt('Time tower');
    }

    getIcon(): string {
        return 'timer';
    }

    async onOpen(): Promise<void> {
        this.bindStaticTooltips();
        this.render();
        this.tickHandle = this.registerInterval(this.win().setInterval(() => this.updateLive(), 1000));
    }

    async onClose(): Promise<void> {
        this.clearPresetOverrideTimers();
        if (this.tickHandle !== null) window.clearInterval(this.tickHandle);
        this.tickHandle = null;
        if (this.lineFrame !== null) this.win().cancelAnimationFrame(this.lineFrame);
        this.lineFrame = null;
        if (this.treeLineFrame !== null) this.win().cancelAnimationFrame(this.treeLineFrame);
        this.treeLineFrame = null;
        if (this.flashTimer !== null) this.win().clearTimeout(this.flashTimer);
        this.flashTimer = null;
        if (this.sideScrollResetTimer !== null) this.win().clearTimeout(this.sideScrollResetTimer);
        this.sideScrollResetTimer = null;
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

    /** Refresh only the compact bottom section so the tower DOM never moves when adding to the pool. */
    refreshCompactSideOnly(): void {
        const side = this.contentEl.querySelector<HTMLElement>('.ft-side-compact');
        if (!side || this.contentEl.clientWidth > 620) {
            this.render();
            return;
        }
        const scrollTop = this.scrollSideToTop ? 0 : side.scrollTop;
        this.scrollSideToTop = false;
        this.preservedSideScrollTop = scrollTop;
        const settings = this.plugin.settings;
        const schedule = computeSchedule(this.plugin.state.tower, Date.now());
        side.empty();
        this.renderCompactQuickRow(side, settings);
        for (const q of ['q1', 'q2', 'q3', 'q4'] as const) {
            this.renderQuadrant(side, q, schedule, settings);
        }
        side.scrollTop = scrollTop;
        this.scheduleSideScrollReset(side);
        this.updateLive();
    }

    /** Return the bottom section to top after 5 minutes of scrolled idle time (parallel tasks live at the top). */
    private scheduleSideScrollReset(side: HTMLElement): void {
        if (this.sideScrollResetTimer !== null) {
            this.win().clearTimeout(this.sideScrollResetTimer);
            this.sideScrollResetTimer = null;
        }
        if (side.scrollTop <= 0) return;
        this.sideScrollResetTimer = this.win().setTimeout(() => {
            this.sideScrollResetTimer = null;
            if (!side.isConnected) return;
            side.scrollTop = 0;
            this.preservedSideScrollTop = 0;
        }, 5 * 60 * 1000);
    }

    /** Flash the running block when its planned time is up. */
    flashTimeUp(id: string): void {
        const el = Array.from(this.contentEl.querySelectorAll<HTMLElement>('.ft-block'))
            .find((item) => item.getAttribute('data-id') === id) ?? null;
        const card = this.contentEl.querySelector<HTMLElement>('.ft-current-card');
        el?.addClass('is-time-up');
        card?.addClass('is-time-up');
        if (this.flashTimer !== null) this.win().clearTimeout(this.flashTimer);
        this.flashTimer = this.win().setTimeout(() => {
            this.flashTimer = null;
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
        for (const blockEl of Array.from(this.contentEl.querySelectorAll<HTMLElement>('.ft-block'))) {
            const selected = blockEl.getAttribute('data-id') === id;
            blockEl.toggleClass('is-selected', selected);
            blockEl.setAttribute('aria-pressed', String(selected));
        }
        if (this.live.detail) {
            const now = Date.now();
            this.renderDetail(
                this.live.detail,
                computeSchedule(this.plugin.state.tower, now),
                summarizeDoneBlocks(this.plugin.state.tower, this.plugin.settings, elapsedDaySec(now)),
                this.plugin.settings,
            );
        }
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
        this.frozenNowMs = Date.now();
        const nowY = this.timeToY(this.frozenNowMs);
        const topStr = `${Math.round(nowY)}px`;
        if (this.live.nowLine && this.live.nowLine.style.top !== topStr) {
            this.live.nowLine.setCssStyles({ top: topStr });
            this.scheduleTreeLines();
        }
        this.live.nowLabel?.setText(formatClock(this.frozenNowMs));
        // Keep "now" near the bottom (90% down) so the tower mainly shows the future.
        const target = Math.max(0, nowY - scroll.clientHeight * 0.9);
        if (Math.abs(scroll.scrollTop - target) < 0.5) return;
        this.suppressScroll = true;
        scroll.scrollTop = target;
        this.preservedScrollTop = target;
        this.win().requestAnimationFrame(() => { this.suppressScroll = false; });
    }

    // ------------------------------------------------------------------ render

    render(): void {
        const { contentEl } = this;
        const prevScrollTop = this.scrollEl ? this.scrollEl.scrollTop : null;
        if (prevScrollTop !== null) this.preservedScrollTop = prevScrollTop;
        // In the compact sidebar .ft-root (not .ft-tower-scroll) is the actual
        // scroll container; preserve it across full re-renders so clicking a
        // preset never snaps the sidebar back to the top/tower.
        const prevRoot = contentEl.querySelector<HTMLElement>('.ft-root');
        if (prevRoot && prevRoot.scrollTop > 0) this.preservedRootScrollTop = prevRoot.scrollTop;
        const prevSide = contentEl.querySelector<HTMLElement>('.ft-side-compact');
        if (prevSide) this.preservedSideScrollTop = prevSide.scrollTop;
        const hadTower = this.towerEl !== null;
        if (this.selectedId && !this.blockExists(this.selectedId)) this.selectedId = null;
        this.cancelTip();
        this.resizeObserver?.disconnect();
        this.resizeObserver = null;
        this.lineSvg = null;
        this.towerEl = null;
        this.scrollEl = null;
        this.insertLineEl = null;
        this.detailStructureKey = '';
        this.detailTextEl = null;
        this.lastBreakSignature = '';
        if (this.lineFrame !== null) {
            this.win().cancelAnimationFrame(this.lineFrame);
            this.lineFrame = null;
        }
        if (this.treeLineFrame !== null) {
            this.win().cancelAnimationFrame(this.treeLineFrame);
            this.treeLineFrame = null;
        }

        contentEl.empty();
        contentEl.addClass('faketime-view');
        this.live = emptyLive();

        const state = this.plugin.state;
        const settings = this.plugin.settings;
        const now = Date.now();
        const schedule = computeSchedule(state.tower, now);
        const summary = summarizeDoneBlocks(state.tower, settings, elapsedDaySec(now));
        this.prunePresetOverrides(settings);

        const root = contentEl.createDiv({ cls: 'ft-root' });
        const compact = contentEl.clientWidth > 0 && contentEl.clientWidth <= 620;
        this.resizeCompact = compact;
        root.addEventListener('scroll', () => {
            this.preservedRootScrollTop = root.scrollTop;
        }, { passive: true });
        this.renderCarryOverBanner(root);
        const body = root.createDiv({ cls: 'ft-body' });
        const svg = body.createSvg('svg', { cls: 'ft-tree-lines' });
        svg.setAttribute('aria-hidden', 'true');
        this.lineSvg = svg;

        if (compact) {
            this.renderTower(body, schedule, summary, settings, now);
            const side = body.createDiv({ cls: 'ft-side ft-side-compact' });
            this.renderCompactQuickRow(side, settings);
            for (const q of ['q1', 'q2', 'q3', 'q4'] as const) {
                this.renderQuadrant(side, q, schedule, settings);
            }
        } else {
            const left = body.createDiv({ cls: 'ft-side ft-side-left' });
            this.renderQuickPanel(left, 'left', settings);
            this.renderQuadrant(left, 'q1', schedule, settings);
            this.renderQuadrant(left, 'q3', schedule, settings);
            this.renderTower(body, schedule, summary, settings, now);
            const right = body.createDiv({ cls: 'ft-side ft-side-right' });
            this.renderQuickPanel(right, 'right', settings);
            this.renderQuadrant(right, 'q2', schedule, settings);
            this.renderQuadrant(right, 'q4', schedule, settings);
        }
        root.createDiv({ cls: 'ft-bottom-spacer' });

        this.updateLive();
        // Restore scroll synchronously: observeLayout's ResizeObserver cancels
        // this.lineFrame on its first callback, so deferring scroll restore into
        // that frame could drop the user's position (apparent jump to the tower).
        if (compact && this.preservedRootScrollTop !== null) {
            root.scrollTop = Math.min(this.preservedRootScrollTop, Math.max(0, root.scrollHeight - root.clientHeight));
        }
        const newSide = contentEl.querySelector<HTMLElement>('.ft-side-compact');
        if (newSide) {
            // Adding a preset keeps the user's place in the reserve area;
            // explicitly starting a task scrolls the bottom section to top.
            newSide.scrollTop = this.scrollSideToTop
                ? 0
                : Math.min(this.preservedSideScrollTop ?? 0, Math.max(0, newSide.scrollHeight - newSide.clientHeight));
            newSide.addEventListener('scroll', () => {
                this.preservedSideScrollTop = newSide.scrollTop;
                this.scheduleSideScrollReset(newSide);
            }, { passive: true });
            this.scheduleSideScrollReset(newSide);
            this.scrollSideToTop = false;
        }
        const scrollEl = contentEl.querySelector<HTMLElement>('.ft-tower-scroll');
        if (hadTower && this.preservedScrollTop !== null && scrollEl) {
            this.suppressScroll = true;
            scrollEl.scrollTop = this.preservedScrollTop;
            this.win().requestAnimationFrame(() => { this.suppressScroll = false; });
        }
        this.observeLayout(body);
        this.lineFrame = this.win().requestAnimationFrame(() => {
            this.lineFrame = null;
            this.fitTowerText();
            this.drawTreeLines();
            // Center once on open / full re-render, then freeze visual geometry
            // until focus or an empty-tower click brings us back to now again.
            this.scrollToNow(true);
        });
    }

    private renderCarryOverBanner(root: HTMLElement): void {
        const offer = this.plugin.state.carryOver;
        if (!offer || offer.items.length === 0) return;
        const totalSec = offer.items.reduce((sum, item) => sum + item.remainingSec, 0);
        const banner = root.createDiv({ cls: 'ft-carryover-banner', attr: { role: 'region' } });
        banner.createDiv({
            cls: 'ft-carryover-text',
            text: ttf('Yesterday ({date}) has {count} unfinished task(s) (~{duration})', {
                date: offer.date,
                count: offer.items.length,
                duration: formatShortDuration(totalSec),
            }),
        });
        const actions = banner.createDiv({ cls: 'ft-carryover-actions' });
        const bringBtn = actions.createEl('button', {
            cls: 'ft-btn mod-cta ft-carryover-accept',
            text: tt('Bring into today'),
        });
        bringBtn.addEventListener('click', () => { void this.plugin.acceptCarryOver(); });
        const dismissBtn = actions.createEl('button', {
            cls: 'ft-btn ft-carryover-dismiss',
            text: tt('Ignore'),
        });
        dismissBtn.addEventListener('click', () => { void this.plugin.dismissCarryOver(); });
    }

    private async finishUrgent(blockId: string): Promise<void> {
        const ended = await this.plugin.endUrgentPlaceholder(blockId, Date.now());
        if (ended) new UrgentClassifyModal(this.app, this.plugin, ended.id, true).open();
    }

    private parallelUnavailableTip(_block?: { quadrant?: Quadrant }): string {
        if ((this.plugin.state.parallel ?? []).length >= MAX_PARALLEL_WATCHES) return tt('Parallel watch limit reached');
        return tt('Parallel requires Q1 / Q2 / Q3 alongside a Q1 / Q2 / Q3 main task');
    }

    private parallelStatusText(watch: ParallelWatch, view: ReturnType<typeof parallelWatchView>): string {
        if (view.phase === 'handling') return tt('Handling…');
        if (view.phase === 'waiting') {
            const waiting = tt('Waiting for a main task');
            return watch.due ? `${tt('Due')} · ${waiting}` : waiting;
        }
        if (view.phase === 'due') return tt('Time to handle');
        return ttf('Next reminder {time}', { time: formatTimer(Math.ceil(Math.max(0, watch.remainingMs) / 1000)) });
    }

    private applyParallelChipState(
        chip: HTMLElement,
        watch: ParallelWatch,
        view: ReturnType<typeof parallelWatchView>,
    ): void {
        chip.toggleClass('is-handling', view.phase === 'handling');
        chip.toggleClass('is-waiting', view.phase === 'waiting');
        chip.toggleClass('is-due', watch.due && view.phase !== 'handling');
        chip.toggleClass('is-active', view.phase === 'active');
        const meta = chip.querySelector<HTMLElement>('.ft-watch-meta');
        if (meta) meta.setText(this.parallelStatusText(watch, view));
        const go = chip.querySelector<HTMLButtonElement>('.ft-watch-go');
        if (go) {
            go.disabled = !view.canHandle;
            go.setText(tt('Handle now'));
            go.setAttr('data-tip', view.phase === 'waiting'
                ? (watch.quadrant === 'q2'
                    ? tt('Needs a running Q1 or Q3 main task to handle this watched task')
                    : tt('Needs a running Q1 main task to handle this watched task'))
                : tt('Pause the current main task, handle this watched task and come back'));
        }
        const interval = chip.querySelector<HTMLButtonElement>('.ft-watch-interval');
        if (interval) interval.disabled = view.phase === 'handling';
        const remove = chip.querySelector<HTMLButtonElement>('.ft-watch-remove');
        if (remove) remove.disabled = view.phase === 'handling';
    }

    private renderParallelStrip(container: HTMLElement, settings: Settings): void {
        const watches = this.plugin.state.parallel ?? [];
        if (watches.length === 0) return;
        const strip = container.createDiv({ cls: 'ft-parallel-strip' });
        strip.createSpan({ cls: 'ft-parallel-label', text: tt('Parallel watch') });
        const chips = strip.createDiv({ cls: 'ft-parallel-chips' });
        // Multiple instances from the same template/source are distinct tasks;
        // label them 一/二/三 just like numbered preset series.
        const suffixes = this.parallelSuffixes();
        for (const watch of watches) {
            const suffix = suffixes.get(watch.id) ?? '';
            const color = weightTintColor(quadrantColor(settings, watch.quadrant), effectiveBlockWeight(watch, settings), watch.quadrant);
            const chip = chips.createDiv({ cls: 'ft-watch-chip' });
            chip.setAttr('data-watch-id', watch.id);
            chip.setCssProps({ '--ft-qcolor': color });
            const dot = chip.createSpan({ cls: 'ft-dot' });
            dot.setCssStyles({ backgroundColor: color });
            const main = chip.createDiv({ cls: 'ft-watch-main' });
            main.createSpan({
                cls: 'ft-watch-title',
                text: `${watch.title === 'Untitled' ? tt('Untitled') : watch.title}${suffix}`,
            });
            main.createSpan({ cls: 'ft-watch-meta' });
            const actions = chip.createDiv({ cls: 'ft-watch-actions' });
            const go = actions.createEl('button', { cls: 'ft-mini-btn ft-watch-go', text: tt('Handle now'), attr: { type: 'button' } });
            go.addEventListener('click', (event) => {
                event.stopPropagation();
                void this.plugin.startParallelHandling(watch.id);
            });
            this.iconButton(actions, 'ft-watch-interval', 'clock', tt('Change reminder interval for this watched task'), () => {
                new ParallelIntervalModal(this.app, this.plugin, watch.id).open();
            });
            this.iconButton(actions, 'ft-watch-remove', 'corner-up-left', tt('Remove from parallel watch and return it to its quadrant'), () => {
                void this.plugin.removeParallelWatch(watch.id);
            });
            chip.addEventListener('dblclick', (event) => {
                if ((event.target as HTMLElement | null)?.closest('button')) return;
                event.preventDefault();
                event.stopPropagation();
                new ParallelIntervalModal(this.app, this.plugin, watch.id).open();
            });
            const view = parallelWatchView(this.plugin.state, watch);
            this.applyParallelChipState(chip, watch, view);
            this.attachTooltip(chip, () => {
                const live = (this.plugin.state.parallel ?? []).find((item) => item.id === watch.id);
                if (!live) return [];
                const liveView = parallelWatchView(this.plugin.state, live);
                const lines = [
                    live.title === 'Untitled' ? tt('Untitled') : live.title,
                    `${quadrantLabel(live.quadrant)} · ${this.parallelStatusText(live, liveView)}`,
                    ttf('Handled {count} time(s), {duration} total', {
                        count: live.handledCount,
                        duration: formatShortDuration(live.handledSec),
                    }),
                    ttf('Remaining estimate {duration}', { duration: live.remainingSec > 1 ? formatShortDuration(live.remainingSec) : '—' }),
                    ttf('Reminder interval {minutes} min', { minutes: Math.max(1, Math.round(live.intervalMs / 60000)) }),
                    tt('Double-click to change this task\'s interval, or use the clock button'),
                ];
                return lines;
            });
        }
    }

    private isIgnoredShortBlock(block: TowerBlock, settings: Settings): boolean {
        return isMergedShortBlock(block, settings);
    }

    /**
     * Fixed horizontal geometry: left ruler 32 + 2-slot breathing 40 + 1 channel
     * slot 20; right 3 parallel slots 60 + matching ruler 32. Both margins are
     * 92px, so the default block is centered and never shrinks with lanes.
     */
    private towerGeometry(scrollWidth: number): {
        CH: number; BASE_L: number; BASE_R: number; chL: number; MAX_LANE: number; LANE_CH: number;
    } {
        // Narrow sidebar scales slots and ruler down so the default block keeps
        // roughly the same share of tower width as the full page (~65–70%).
        const CH = scrollWidth < 300 ? 10 : scrollWidth < 460 ? 12 : 20;
        const RULER = scrollWidth < 300 ? 22 : scrollWidth < 460 ? 26 : 32;
        const LEFT_SLOT = CH;
        const MAX_LANE = 6;
        // Both gutters hold 6 channel widths, symmetric left and right.
        const LANE_CH = Math.max(4, Math.floor(CH / 2));
        const BASE_L = RULER + 2 * CH + LEFT_SLOT;
        const BASE_R = Math.max(BASE_L + 60, scrollWidth - (RULER + MAX_LANE * LANE_CH));
        return { CH, BASE_L, BASE_R, chL: BASE_L - LANE_CH, MAX_LANE, LANE_CH };
    }

    /** Keep the topmost daily brick flush with the now line between 5-min rebuilds. */
    private syncLastDailyBrickToNow(now: number): void {
        const tower = this.towerEl;
        if (!tower) return;
        const bricks = tower.querySelectorAll<HTMLElement>('.ft-daily-visual');
        const seg = bricks[bricks.length - 1];
        if (!seg) return;
        const start = Number(seg.getAttribute('data-start-ms'));
        if (!Number.isFinite(start)) return;
        // Stop at the first block that began after this daily stretch; otherwise
        // extending to `now` would cover a block started since the last rebuild.
        let end = Math.min(this.timelineTopMs, now);
        const schedule = computeSchedule(this.plugin.state.tower, now);
        for (const t of Object.values(schedule.timings)) {
            if (t.start > start && t.start < end) end = t.start;
        }
        const yTop = this.timeToY(end);
        const height = this.timeToY(start) - yTop;
        if (height < 2) {
            seg.remove();
            return;
        }
        seg.setCssStyles({ top: `${Math.round(yTop)}px`, height: `${Math.round(height)}px` });
    }

    /** Rebuild daily bricks (heights and duration pills) at the auto-follow cadence. */
    private refreshDailyBlocksLive(schedule: Schedule, settings: Settings, now: number): void {
        const tower = this.towerEl;
        if (!tower) return;
        for (const el of Array.from(tower.querySelectorAll<HTMLElement>('.ft-daily-visual'))) el.remove();
        const geometry = this.towerGeometry(tower.clientWidth || 600);
        this.renderDailyBlocks(tower, schedule, settings, this.lastBottomMs, Math.min(this.timelineTopMs, now), geometry);
    }

    /** Visible block intervals plus short fragments absorbed into a nearby visible task. */
    private visibleOccupiedIntervals(schedule: Schedule, settings: Settings): Array<[number, number]> {
        const visible: Array<{ start: number; end: number }> = [];
        const ignored: Array<{ start: number; end: number }> = [];
        for (const block of this.plugin.state.tower) {
            const t = schedule.timings[block.id];
            const start = block.status === 'done' && block.startedAt !== undefined ? block.startedAt : t?.start;
            const end = block.status === 'done' && block.endedAt !== undefined ? block.endedAt : t?.end;
            if (start === undefined || end === undefined || end <= start) continue;
            if (this.isIgnoredShortBlock(block, settings)) ignored.push({ start, end });
            else visible.push({ start, end });
        }
        const ABSORB_TOL_MS = 120000;
        for (const ig of ignored) {
            const near = (iv: { start: number; end: number }): number => {
                if (iv.start >= ig.end) return iv.start - ig.end;
                if (iv.end <= ig.start) return ig.start - iv.end;
                return 0;
            };
            if (visible.some((iv) => near(iv) <= ABSORB_TOL_MS)) visible.push(ig);
        }
        return visible.map((iv): [number, number] => [iv.start, iv.end]).sort((a, b) => a[0] - b[0]);
    }

    /**
     * Render unrecorded ("daily") stretches as visual-only bricks in the same
     * shape as task blocks, using the 0.3 gray-green rest color. Never stored in
     * state, never editable, never enters the score or the mixed color.
     */
    private renderDailyBlocks(
        tower: HTMLElement,
        schedule: Schedule,
        settings: Settings,
        bottomMs: number,
        topMs: number,
        g: ReturnType<FakeTimeView['towerGeometry']>,
    ): void {
        // Use the same occupied intervals as the chain renderer: standalone
        // short blocks below minRecordMin are daily time (no white hole), while
        // short fragments absorbed into a nearby visible task stay occupied so
        // daily bricks never cover that task's band.
        const intervals = this.visibleOccupiedIntervals(schedule, settings);
        // Any gap within minRecordMin counts as an accidental/temporary change
        // and is absorbed into the adjacent block, matching the task-chain rule.
        const gapFillMs = Math.max(60_000, (settings.minRecordMin || 2) * 60_000);
        const merged: Array<[number, number]> = [];
        for (const [start, end] of intervals) {
            const last = merged[merged.length - 1];
            if (last && start <= last[1] + gapFillMs) last[1] = Math.max(last[1], end);
            else merged.push([start, end]);
        }
        const gaps: Array<[number, number]> = [];
        let cursor = bottomMs;
        for (const [start, end] of merged) {
            if (start > cursor + gapFillMs) gaps.push([cursor, Math.min(start, topMs)]);
            cursor = Math.max(cursor, end);
            if (cursor >= topMs) break;
        }
        if (cursor < topMs) gaps.push([cursor, topMs]);
        for (const [start, end] of gaps) {
            const yTop = this.timeToY(end);
            const height = this.timeToY(start) - yTop;
            if (height < 2) continue;
            const seg = tower.createDiv({ cls: 'ft-block ft-done ft-daily-visual' });
            seg.setAttr('data-start-ms', String(start));
            seg.setCssStyles({
                top: `${Math.round(yTop)}px`,
                height: `${Math.round(height)}px`,
                left: `${g.BASE_L}px`,
                width: `${g.BASE_R - g.BASE_L}px`,
            });
            seg.setCssProps({ '--ft-block-color': REST_COLOR });
            // Same height rule as task blocks: tiny slivers (< 22px) carry no text.
            if (height >= 22) {
                seg.createSpan({ cls: 'ft-daily-pill', text: formatShortDuration((end - start) / 1000) });
            }
        }
    }

    private renderChainGroups(
        tower: HTMLElement,
        schedule: Schedule,
        settings: Settings,
        geometry: ReturnType<FakeTimeView['towerGeometry']>,
    ): void {
        // Remove previous visual layer and reset block styling.
        for (const sel of ['.ft-tower-layers', '.ft-task-band', '.ft-lane-badge', '.ft-spine-line', '.ft-rail', '.ft-card-outline']) {
            for (const el of Array.from(tower.querySelectorAll(sel))) el.remove();
        }
        for (const el of Array.from(tower.querySelectorAll<HTMLElement>('.ft-block'))) {
            for (const cls of [
                'ft-rail-block', 'ft-rail-parent', 'ft-rail-child',
                'is-chain-segment', 'is-chain-continuation', 'is-chain-holder',
                'is-comb-main', 'is-comb-inserted', 'has-comb-right',
                'is-rail-continuation', 'is-flush-neighbor', 'is-card-hover',
                'is-band-cont', 'is-band-hover', 'is-lane-segment', 'ft-layered',
                'is-anchor', 'is-dim',
            ]) el.removeClass(cls);
            el.setCssProps({
                '--ft-rail-left': '', '--ft-rail-right': '',
                '--ft-radius-top': '', '--ft-radius-bottom': '',
                '--ft-col-left': '', '--ft-col-right': '', '--ft-col-width': '',
                '--ft-text-color': '',
            });
        }

        type Iv = { start: number; end: number; status: TowerBlock['status']; ignored?: boolean };
        const intervalOf = (block: TowerBlock): Iv | null => {
            if (block.status === 'done' && block.startedAt !== undefined && block.endedAt !== undefined) {
                return { start: block.startedAt, end: block.endedAt, status: block.status };
            }
            const timing = schedule.timings[block.id];
            return timing ? { start: timing.start, end: timing.end, status: block.status } : null;
        };
        interface Item { block: TowerBlock; interval: Iv }
        const items: Item[] = this.plugin.state.tower
            .filter((block) => !this.isIgnoredShortBlock(block, settings))
            .map((block) => ({ block, interval: intervalOf(block) }))
            .filter((item): item is Item => item.interval !== null)
            .sort((a, b) => a.interval.start - b.interval.start);
        const intervalById = new Map(items.map((item) => [item.block.id, item.interval]));
        const blockEl = (id: string): HTMLElement | null => Array.from(tower.querySelectorAll<HTMLElement>('.ft-block'))
            .find((candidate) => candidate.getAttribute('data-id') === id) ?? null;
        const isParallel = (block: TowerBlock): boolean => block.parallel === true || !!block.parallelWatchId;
        const activeWatches = this.plugin.state.parallel ?? [];

        // Compute the same color as renderTowerBlock instead of reading stale DOM
        // styles, so a partial updateLive pass can never desync shape and label.
        const colorOf = (block: TowerBlock): string => {
            if (block.daily && block.status === 'done') return DAILY_COLOR;
            if (block.pendingClassify && block.status === 'done') return URGENT_COLOR;
            if (block.kind !== 'focus') return BREAK_COLOR;
            if (block.openEnded && !block.parallelWatchId) return URGENT_COLOR;
            if (!block.quadrant) return DAILY_COLOR;
            return weightTintColor(quadrantColor(settings, block.quadrant), effectiveBlockWeight(block, settings), block.quadrant);
        };
        const filled = (color: string, solid: boolean, rest: boolean): string => solid
            ? color
            : `color-mix(in srgb, ${color} ${rest ? 42 : 75}%, var(--background-primary))`;

        // ---- Group blocks into tasks ----
        interface Task {
            key: string;
            blocks: TowerBlock[];
            intervals: Iv[];
            parallel: boolean;
            watchId?: string;
            color: string;
            solid: boolean;
            lane: number;
            contLane: number;
            interrupted: boolean;
            hasContinuation: boolean;
            rest: boolean;
            firstStart: number;
            lastEnd: number;
        }
        const taskMap = new Map<string, Task>();
        const addToTask = (key: string, block: TowerBlock, iv: Iv, parallel: boolean): void => {
            const existing = taskMap.get(key);
            if (existing) {
                existing.blocks.push(block);
                existing.intervals.push(iv);
            } else {
                taskMap.set(key, {
                    key,
                    blocks: [block],
                    intervals: [iv],
                    parallel,
                    watchId: block.parallelWatchId,
                    color: colorOf(block),
                    solid: false,
                    lane: 0,
                    contLane: 0,
                    interrupted: false,
                    hasContinuation: false,
                    rest: block.kind !== 'focus' || block.daily === true || !block.quadrant,
                    firstStart: iv.start,
                    lastEnd: iv.end,
                });
            }
        };
        // Parallel tasks: group by watchId (same watch across multiple sessions = one task).
        const parallelKeys = new Map<string, string>();
        for (const item of items) {
            const b = item.block;
            if (!isParallel(b)) continue;
            const key = b.parallelWatchId ?? b.chainId ?? b.title;
            parallelKeys.set(b.id, `p:${key}`);
            addToTask(`p:${key}`, b, item.interval, true);
        }
        // Non-parallel tasks: by chainId, else consecutive same-title+quadrant (legacy).
        const noChain: Item[] = [];
        for (const item of items) {
            const b = item.block;
            if (isParallel(b)) continue;
            if (b.chainId) addToTask(`m:${b.chainId}`, b, item.interval, false);
            else noChain.push(item);
        }
        let legacyKey = 0;
        let legacyTitle = '';
        let legacyQuad = '';
        let legacyLastEnd = -Infinity;
        for (const item of noChain) {
            const b = item.block;
            const same = legacyTitle === b.title && legacyQuad === (b.quadrant ?? 'q1')
                && item.interval.start - legacyLastEnd >= -1000
                && item.interval.start - legacyLastEnd <= 30 * 60000;
            if (!same) legacyKey++;
            legacyTitle = b.title;
            legacyQuad = b.quadrant ?? 'q1';
            legacyLastEnd = item.interval.end;
            addToTask(`m:legacy:${legacyKey}`, b, item.interval, false);
        }

        const tasks = Array.from(taskMap.values());
        for (const task of tasks) {
            task.intervals.sort((a, b) => a.start - b.start);
            task.firstStart = task.intervals[0].start;
            task.lastEnd = Math.max(...task.intervals.map((iv) => iv.end));
            task.blocks.sort((a, b) => (intervalById.get(a.id)?.start ?? 0) - (intervalById.get(b.id)?.start ?? 0));
            const watchActive = task.watchId ? activeWatches.some((w) => w.id === task.watchId) : false;
            task.solid = task.blocks.every((b) => b.status === 'done') && !watchActive;
            // A paused task with a planned remainder keeps a continuation channel
            // linking its done segment up to the remaining planned work.
            const past = task.intervals.filter((iv) => iv.status !== 'planned' && iv.start < this.timelineNowMs);
            const pastVisible = past.filter((iv) => !iv.ignored).sort((a, b) => a.start - b.start);
            const pastEnd = past.length > 0 ? Math.max(...past.map((iv) => iv.end)) : task.firstStart;
            task.hasContinuation = pastVisible.length > 0 && task.intervals.some((iv) => iv.status === 'planned');
            task.rest = task.blocks.every((b) => b.kind !== 'focus' || b.daily === true);
            const others = items.filter((it) => !task.blocks.some((b) => b.id === it.block.id));
            // Same-chain segments only a short gap apart (e.g. a done block
            // followed immediately by its running continuation) are one run,
            // not an interruption; ignored narrow fragments never count either.
            const joinTolMs = Math.max(60_000, (settings.minRecordMin || 2) * 60_000);
            let pastRuns = 0;
            let runEnd = -Infinity;
            for (const iv of pastVisible) {
                if (iv.start > runEnd + joinTolMs) pastRuns++;
                runEnd = Math.max(runEnd, iv.end);
            }
            task.interrupted = task.hasContinuation || pastRuns > 1 || others.some((it) =>
                it.interval.start >= task.firstStart - 1000 && it.interval.end <= pastEnd + 1000);
        }
        // Parallel lanes: honour each watch's fixed lane (assigned when created,
        // reused only after it completes). Legacy watches without a lane get one
        // that does not collide with still-unfinished parallel tasks.
        const parallelTasks = tasks.filter((t) => t.parallel).sort((a, b) => a.firstStart - b.firstStart);
        const usedLanes = new Set<number>();
        for (const t of parallelTasks) {
            const watch = t.watchId ? activeWatches.find((w) => w.id === t.watchId) : undefined;
            if (typeof watch?.lane === 'number') {
                t.lane = Math.max(0, watch.lane);
                usedLanes.add(t.lane);
            }
        }
        const unused = () => {
            let n = 0;
            while (usedLanes.has(n)) n++;
            return n;
        };
        for (const t of parallelTasks) {
            const watch = t.watchId ? activeWatches.find((w) => w.id === t.watchId) : undefined;
            if (typeof watch?.lane === 'number') continue;
            if (t.solid) { t.lane = 0; continue; }
            const lane = unused();
            t.lane = lane;
            usedLanes.add(lane);
        }
        for (const t of parallelTasks) t.lane = Math.min(MAX_PARALLEL_WATCHES - 1, Math.max(0, t.lane));

        // Left channels: 6 channel widths symmetric with the right, allocated
        // by time overlap so nested interruptions each get their own channel.
        const leftEnds: number[] = [];
        const leftTasks = tasks.filter((t) => !t.parallel && t.interrupted)
            .sort((a, b) => a.firstStart - b.firstStart);
        for (const t of leftTasks) {
            let lane = leftEnds.findIndex((end) => end <= t.firstStart);
            if (lane < 0) lane = leftEnds.length;
            if (lane >= MAX_PARALLEL_WATCHES) lane = MAX_PARALLEL_WATCHES - 1;
            leftEnds[lane] = t.lastEnd;
            t.contLane = lane;
        }

        // Blocks filtered by minRecordMin are too brief to be records or their own
        // teeth, but their time still belongs to the main task they interrupted —
        // do not carve a white hole in the main task's continuous band.
        const mergeIntervals = <T extends { start: number; end: number }>(ivs: T[], tol = 1000): T[] => {
            const sorted = ivs.slice().sort((a, b) => a.start - b.start);
            const out: T[] = [];
            for (const iv of sorted) {
                const last = out[out.length - 1];
                if (last && iv.start - last.end <= tol) last.end = Math.max(last.end, iv.end);
                else out.push({ ...iv });
            }
            return out;
        };
        const ignored: Item[] = this.plugin.state.tower
            .filter((block) => this.isIgnoredShortBlock(block, settings))
            .map((block) => ({ block, interval: intervalOf(block) }))
            .filter((item): item is Item => item.interval !== null);
        // A brief fragment only ever belongs to one of the two tasks immediately
        // adjacent to it in time (before / after), never to a distant task with
        // the same chain or title. When both neighbours exist, prefer the earlier
        // one so a newly started task never appears to have extra time prepended
        // at its beginning; fall back to the later neighbour when no earlier task
        // is within tolerance.
        const ABSORB_TOL_MS = 120000;
        for (const ig of ignored) {
            const s = ig.interval.start;
            const e = ig.interval.end;
            let prev: Task | undefined;
            let prevGap = Infinity;
            let next: Task | undefined;
            let nextGap = Infinity;
            for (const t of tasks) {
                for (const iv of t.intervals) {
                    const beforeGap = s - iv.end;
                    if (beforeGap >= -1000 && beforeGap < prevGap) { prevGap = beforeGap; prev = t; }
                    const afterGap = iv.start - e;
                    if (afterGap >= -1000 && afterGap < nextGap) { nextGap = afterGap; next = t; }
                }
            }
            // Prefer the earlier neighbour; only fall back to the later one
            // when there is no earlier task within ABSORB_TOL_MS.
            const host = prev && prevGap <= ABSORB_TOL_MS ? prev : next;
            if (host && Math.min(...host.intervals.map((iv) =>
                Math.max(0, iv.start - e, s - iv.end))) <= ABSORB_TOL_MS) {
                host.intervals.push({ start: s, end: e, status: ig.block.status, ignored: true });
            }
        }
        for (const t of tasks) {
            t.intervals = mergeIntervals(t.intervals, 1000);
        }

        // Absorb hairline blank gaps between blocks: a very short unrecorded gap
        // (a stray click / pause-then-resume sliver) is folded into the adjacent
        // task's tooth instead of showing as a thin white band. Real pauses stay blank.
        const gapFillMs = Math.max(60000, (settings.minRecordMin || 2) * 60000);
        const occupied: Array<{ start: number; end: number; task: Task }> = [];
        for (const t of tasks) {
            for (const iv of t.intervals) occupied.push({ start: iv.start, end: iv.end, task: t });
        }
        occupied.sort((a, b) => a.start - b.start);
        for (let i = 1; i < occupied.length; i++) {
            const prev = occupied[i - 1];
            const cur = occupied[i];
            const gap = cur.start - prev.end;
            if (gap > 0 && gap <= gapFillMs) {
                // Prefer a non-parallel (main) task to carry the gap.
                const carrier = !prev.task.parallel ? prev.task : !cur.task.parallel ? cur.task : prev.task;
                carrier.intervals.push({ start: prev.end, end: cur.start, status: 'done' });
            }
        }
        for (const t of tasks) {
            t.intervals = mergeIntervals(t.intervals, 1000);
            t.firstStart = Math.min(...t.intervals.map((iv) => iv.start));
            t.lastEnd = Math.max(...t.intervals.map((iv) => iv.end));
        }

        // ---- Geometry (in .ft-tower pixel space) ----
        const totalWidth = tower.clientWidth || 600;
        const { BASE_L, BASE_R, chL, MAX_LANE, LANE_CH } = geometry;
        const baseWidth = BASE_R - BASE_L;
        // updateLive re-renders this layer with a fresh geometry; keep daily
        // visual bricks in sync so they never end up wider than task blocks.
        for (const dailyEl of Array.from(tower.querySelectorAll<HTMLElement>('.ft-daily-visual'))) {
            dailyEl.setCssStyles({ left: `${BASE_L}px`, width: `${baseWidth}px` });
        }
        const nowMs = this.timelineNowMs;
        const yOf = (t: number): number => this.timeToY(t);

        // One continuous polygon per task: channel (spine) + all its teeth.
        const plainTooth = (s: { start: number; end: number }): string =>
            `M ${BASE_L} ${Math.round(yOf(s.end))} H ${BASE_R} V ${Math.round(yOf(s.start))} H ${BASE_L} Z`;
        const buildPath = (task: Task): string => {
            // Paused tasks with a planned remainder keep one continuous left
            // channel up to that remainder, so the user can see it still has
            // work left. Other future planned blocks stay standalone teeth.
            const past = task.intervals.filter((iv) => iv.status !== 'planned' && iv.start < nowMs);
            const future = task.hasContinuation ? [] : task.intervals.filter((iv) => iv.status === 'planned' || iv.start >= nowMs);
            if (past.length === 0) return task.intervals.map(plainTooth).join(' ');
            const lastPastEnd = Math.max(...past.map((iv) => iv.end));
            const top = task.hasContinuation
                ? Math.max(task.lastEnd, nowMs)
                : task.solid ? lastPastEnd : Math.max(lastPastEnd, nowMs);
            const yTop = Math.round(yOf(top));
            const yBot = Math.round(yOf(past[0].start));
            const segs = task.hasContinuation ? task.intervals : past;
            const d: string[] = [];
            const hasLeft = !task.parallel && task.interrupted;
            const hasRight = task.parallel;
            if (hasLeft) {
                const contChL = chL - task.contLane * LANE_CH;
                d.push(`M ${contChL} ${yTop}`, `V ${yBot}`, `H ${BASE_L}`);
                for (const s of segs) {
                    d.push(`V ${Math.round(yOf(s.start))}`, `H ${BASE_R}`, `V ${Math.round(yOf(s.end))}`, `H ${BASE_L}`);
                }
                d.push(`V ${yTop}`, 'Z');
            } else if (hasRight) {
                const bandR = BASE_R + Math.min(MAX_LANE, task.lane + 1) * LANE_CH;
                d.push(`M ${bandR} ${yTop}`, `V ${yBot}`, `H ${BASE_R}`);
                for (const s of segs) {
                    d.push(`V ${Math.round(yOf(s.start))}`, `H ${BASE_L}`, `V ${Math.round(yOf(s.end))}`, `H ${BASE_R}`);
                }
                d.push(`V ${yTop}`, `H ${bandR}`, 'Z');
            } else {
                // Plain uninterrupted task: one narrow base-width tooth (or several if legacy).
                for (const s of segs) d.push(plainTooth(s));
            }
            for (const s of future) d.push(plainTooth(s));
            return d.join(' ');
        };

        // ---- Render SVG layer (behind blocks, above hour lines) ----
        const svg = tower.createSvg('svg', { cls: 'ft-tower-layers' });
        svg.setAttribute('aria-hidden', 'true');
        svg.setAttribute('width', String(totalWidth));
        const maxHeight = Math.max(1, tower.clientHeight || parseFloat(tower.style.height || '0') || 1000);
        svg.setAttribute('height', String(maxHeight));
        tower.insertBefore(svg, tower.firstChild);

        // Draw order: earlier-created tasks on top (later in DOM). Main/lane0 in front of lane1.
        const drawOrder = tasks.slice().sort((a, b) => {
            if (a.parallel && b.parallel) return b.lane - a.lane;
            return b.firstStart - a.firstStart;
        });
        const pathByTask = new Map<string, SVGPathElement>();
        const blocksByTask = new Map<string, HTMLElement[]>();
        for (const task of drawOrder) {
            const path = svg.createSvg('path');
            path.setAttribute('d', buildPath(task));
            path.setAttribute('class', 'ft-task-shape');
            // Break and daily time share the 0.3 neutral weight; render them at
            // the same 42% strength as the daily visual bricks (not solid).
            path.setAttribute('fill', filled(task.color, task.solid && !task.rest, task.rest));
            path.dataset.task = task.key;
            const rep = task.blocks.find((b) => b.status === 'current')
                ?? task.blocks.find((b) => b.status === 'planned')
                ?? task.blocks[task.blocks.length - 1];
            if (rep) {
                path.setAttribute('data-tip', blockLabel(rep));
                path.addEventListener('click', (event) => {
                    event.preventDefault();
                    event.stopPropagation();
                    this.selectBlock(rep.id === this.selectedId ? null : rep.id);
                });
                path.addEventListener('dblclick', (event) => {
                    event.preventDefault();
                    event.stopPropagation();
                    this.editRepresentative(rep);
                });
            }
            svg.appendChild(path);
            pathByTask.set(task.key, path);
            const els: HTMLElement[] = [];
            for (const b of task.blocks) {
                const el = blockEl(b.id);
                if (!el) continue;
                el.addClass('ft-layered');
                el.setCssProps({
                    '--ft-col-left': `${BASE_L}px`,
                    '--ft-col-right': 'auto',
                    '--ft-col-width': `${baseWidth}px`,
                    '--ft-text-color': task.solid ? contrastTextColor(task.color) : 'var(--text-normal)',
                });
                els.push(el);
            }
            blocksByTask.set(task.key, els);
        }

        // ---- Whole-card anchor highlight ----
        const applyAnchor = (key: string | null): void => {
            this.hoveredTaskKey = key;
            for (const [k, path] of pathByTask) {
                path.classList.toggle('is-anchor', key !== null && k === key);
                path.classList.toggle('is-dim', key !== null && k !== key);
                const t = tasks.find((x) => x.key === k);
                if (t) path.style.setProperty('--ft-anchor-color', t.color);
            }
            for (const [k, els] of blocksByTask) {
                for (const el of els) {
                    el.classList.toggle('is-anchor', key !== null && k === key);
                    el.classList.toggle('is-dim', key !== null && k !== key);
                }
            }
        };
        for (const [key, path] of pathByTask) {
            path.addEventListener('mouseenter', () => applyAnchor(key));
            path.addEventListener('mouseleave', () => applyAnchor(null));
        }
        for (const [key, els] of blocksByTask) {
            for (const el of els) {
                el.addEventListener('mouseenter', () => applyAnchor(key));
                el.addEventListener('mouseleave', () => applyAnchor(null));
            }
        }
        if (this.hoveredTaskKey && pathByTask.has(this.hoveredTaskKey)) {
            applyAnchor(this.hoveredTaskKey);
        }
    }

    private editRepresentative(block: TowerBlock): void {
        if (block.status === 'planned') {
            new AddBlockModal(this.app, this.plugin, { mode: 'edit-planned', targetId: block.id }).open();
        } else {
            new AddBlockModal(this.app, this.plugin, { mode: 'edit-done', targetId: block.id }).open();
        }
    }

    private updateParallelStripLive(): void {
        const chips = Array.from(this.contentEl.querySelectorAll<HTMLElement>('.ft-watch-chip[data-watch-id]'));
        if (chips.length === 0) return;
        const watches = this.plugin.state.parallel ?? [];
        for (const chip of chips) {
            const id = chip.getAttribute('data-watch-id');
            const watch = watches.find((item) => item.id === id);
            if (!watch) continue;
            this.applyParallelChipState(chip, watch, parallelWatchView(this.plugin.state, watch));
        }
    }

    private renderHeader(
        container: HTMLElement,
        schedule: Schedule,
        summary: ReturnType<typeof summarizeDoneBlocks>,
        settings: Settings,
        compact = false,
    ): void {
        const header = container.createDiv({ cls: compact ? 'ft-header is-compact' : 'ft-header' });
        if (!compact) {
            const titleRow = header.createDiv({ cls: 'ft-title-row' });
            const title = titleRow.createDiv({ cls: 'ft-title' });
            title.createSpan({ cls: 'ft-title-name', text: tt('faketime') });
            title.createSpan({ cls: 'ft-title-date', text: this.plugin.state.dayKey });
            const actions = titleRow.createDiv({ cls: 'ft-actions' });
            const addButton = actions.createEl('button', { cls: 'mod-cta ft-btn ft-btn-add', text: tt('New event') });
            addButton.addEventListener('click', () => {
                new AddBlockModal(this.app, this.plugin, { mode: 'add', quadrant: 'q2' }).open();
            });
            const exportButton = actions.createEl('button', {
                cls: 'ft-btn ft-btn-export',
                text: tt('Copy MD'),
                attr: { 'data-tip': tt('Copy today\'s focus checklist (without breaks) as Markdown to clipboard') },
            });
            exportButton.addEventListener('click', () => { void this.exportToday(); });
            const statsButton = actions.createEl('button', { cls: 'ft-btn ft-btn-stats', text: tt('Statistics') });
            statsButton.addEventListener('click', () => { void this.plugin.openStats(); });

            this.renderPalette(header, settings);
        }

        const currentCard = header.createDiv({ cls: 'ft-current-card' });
        const current = schedule.current;
        const isParallelHandling = current?.block.openEnded === true && !!current.block.parallelWatchId;
        const status = currentCard.createDiv({ cls: 'ft-current-status' });
        status.createSpan({
            text: current
                ? (current.block.openEnded ? (isParallelHandling ? tt('Parallel handling') : tt('Urgent placeholder')) : tt('Now'))
                : tt('Nothing running'),
        });
        if (current) {
            const currentBlock = current.block;
            const color = currentBlock.openEnded && !isParallelHandling
                ? URGENT_COLOR
                : currentBlock.kind === 'focus'
                    ? quadrantColor(settings, currentBlock.quadrant)
                    : BREAK_COLOR;
            const swatch = status.createSpan({ cls: 'ft-dot' });
            swatch.setCssStyles({ backgroundColor: color });
            if (currentBlock.openEnded && !isParallelHandling) {
                status.createSpan({ cls: 'ft-current-quadrant', text: tt('Open-ended') });
            } else if (currentBlock.kind === 'focus') {
                status.createSpan({ cls: 'ft-current-quadrant', text: quadrantLabel(quadrantOf(currentBlock)) });
            }
            if (current.overtimeSec > 0 && !currentBlock.openEnded) status.addClass('is-overtime');
        }
        this.live.currentStatus = status;

        const currentMain = currentCard.createDiv({ cls: 'ft-current-main' });
        const currentTitle = currentMain.createDiv({
            cls: 'ft-current-title',
            text: current ? blockLabel(current.block) : tt('Pick a block from a quadrant and start it.'),
        });
        if (current) currentTitle.addClass('has-current');
        if (current) {
            const color = current.block.openEnded && !isParallelHandling
                ? URGENT_COLOR
                : current.block.kind === 'focus' ? quadrantColor(settings, current.block.quadrant) : BREAK_COLOR;
            if (current.block.openEnded) currentCard.addClass(isParallelHandling ? 'is-parallel-handling' : 'is-urgent-placeholder');
            const timerEl = currentMain.createSpan({ cls: 'ft-current-timer' });
            this.live.currentTimer = timerEl;
            const metaEl = currentMain.createSpan({ cls: 'ft-current-meta' });
            this.live.currentMeta = metaEl;
            const progress = currentMain.createDiv({ cls: 'ft-current-progress' });
            const progressFill = progress.createDiv({ cls: 'ft-current-progress-fill' });
            this.live.currentProgress = progressFill;
            progressFill.setCssStyles({ backgroundColor: color });
            if (current.block.openEnded) progress.addClass('is-hidden');
            const controls = currentCard.createDiv({ cls: 'ft-current-controls' });
            if (current.block.openEnded) {
                if (isParallelHandling) {
                    const tempBtn = controls.createEl('button', {
                        cls: 'ft-btn mod-cta ft-btn-parallel-temp',
                        text: tt('Done for now, go back'),
                        attr: { 'data-tip': tt('Record this handled segment, keep this task in parallel watch and resume the paused urgent task') },
                    });
                    tempBtn.addEventListener('click', () => { void this.plugin.finishParallelHandling(current.block.id, 'temporary'); });
                    const finalBtn = controls.createEl('button', {
                        cls: 'ft-btn ft-btn-parallel-final',
                        text: tt('Finish completely, go back'),
                        attr: { 'data-tip': tt('Record this segment, remove this task from parallel watch and resume the paused urgent task') },
                    });
                    finalBtn.addEventListener('click', () => { void this.plugin.finishParallelHandling(current.block.id, 'final'); });
                } else {
                    const finishBtn = controls.createEl('button', {
                        cls: 'ft-btn mod-cta ft-btn-finish-urgent',
                        text: tt('Finish and classify'),
                        attr: { 'data-tip': tt('Stop this open-ended urgent timer and fill what it was + its category') },
                    });
                    finishBtn.addEventListener('click', () => { void this.finishUrgent(current.block.id); });
                }
            } else {
                const pauseTip = current.block.kind === 'focus'
                    ? tt('Pause (remainder stays first on the tower)')
                    : tt('End break now (remaining break time is not kept)');
                const pauseBtn = controls.createEl('button', {
                    cls: 'ft-btn ft-btn-pause',
                    text: tt('Pause'),
                    attr: { 'data-tip': pauseTip },
                });
                pauseBtn.addEventListener('click', () => { void this.plugin.pauseCurrent(); });
                const completeBtn = controls.createEl('button', { cls: 'ft-btn mod-cta ft-btn-complete', text: tt('Complete') });
                completeBtn.addEventListener('click', () => { void this.plugin.completeCurrent(); });
                const addFiveBtn = controls.createEl('button', {
                    cls: 'ft-btn ft-btn-plus5',
                    text: '+5m',
                    attr: { 'data-tip': tt('Add 5 minutes to the running block') },
                });
                addFiveBtn.addEventListener('click', () => { void this.plugin.extendCurrent(5 * 60); });
                if (current.block.noteLink) {
                    this.iconButton(controls, 'ft-current-open-link', 'link-2', ttf('Open linked note: {link}', { link: current.block.noteLink }), () => {
                        if (current.block.noteLink) this.plugin.openNoteLink(current.block.noteLink);
                    });
                }

                const overtime = currentCard.createDiv({ cls: 'ft-overtime-actions' });
                if (current.overtimeSec > 0) overtime.addClass('is-visible');
                if (current.block.kind === 'focus') {
                    const planBtn = overtime.createEl('button', {
                        cls: 'ft-mini-btn ft-overtime-plan',
                        text: tt('Plan more time…'),
                        attr: {
                            'data-tip': tt('End this segment now, enter how many minutes you plan next, and create another block for the same task at the top of the reserved queue (Cancel keeps the timer running)'),
                        },
                    });
                    planBtn.addEventListener('click', () => {
                        new PlanExtraTimeModal(this.app, this.plugin, current.block.id, Date.now()).open();
                    });
                }
                this.live.overtimeActions = overtime;
            }
        }
        if (!compact) {
            this.renderParallelStrip(header, settings);
            const summaryRow = header.createDiv({ cls: 'ft-summary-row' });
            const doneEl = summaryRow.createSpan({ cls: 'ft-summary-done' });
            this.live.summaryDone = doneEl;
            const finishEl = summaryRow.createSpan({ cls: 'ft-summary-finish' });
            this.live.summaryFinish = finishEl;
            const mixPill = summaryRow.createSpan({
                cls: 'ft-summary-score ft-mix-pill',
                text: ttf('Score {score}', { score: summary.score.toFixed(1) }),
            });
            this.live.summaryScore = mixPill;
            if (summary.mixedColor) {
                mixPill.setCssStyles({ backgroundColor: summary.mixedColor });
                mixPill.setCssStyles({ color: contrastTextColor(summary.mixedColor) });
            } else {
                mixPill.addClass('is-empty');
            }
            const detail = header.createDiv({ cls: 'ft-detail' });
            this.live.detail = detail;
        }
    }

    private iconButton(
        parent: HTMLElement,
        cls: string,
        icon: string,
        tip: string,
        onClick: (event: MouseEvent) => void,
    ): HTMLButtonElement {
        const button = parent.createEl('button', {
            cls: `ft-icon-btn ${cls}`,
            attr: { type: 'button', 'data-tip': tip },
        });
        setIcon(button, icon);
        setAccessibleName(button, tip);
        button.addEventListener('click', (event) => {
            event.stopPropagation();
            onClick(event);
        });
        return button;
    }

    private breakAllowedTip(kind: 'shortBreak' | 'longBreak'): string {
        return kind === 'shortBreak'
            ? tt('Start short break now (pauses current focus; remainder stays first on the tower)')
            : tt('Start long break now (pauses current focus; remainder stays first on the tower)');
    }

    private breakBlockedTip(eligibility: BreakEligibility): string[] {
        const lines = [tt('Rest not ready yet')];
        lines.push(ttf('Minimum work between breaks: {min} min', {
            min: Math.round(eligibility.requiredSec / 60),
        }));
        if (eligibility.lowerNeededSec > 0) {
            lines.push(ttf('Still need {min} min of work since the previous break', {
                min: Math.max(1, Math.ceil(eligibility.lowerNeededSec / 60)),
            }));
        }
        if (eligibility.upperNeededSec > 0) {
            lines.push(ttf('Need {min} min of work before the next break', {
                min: Math.max(1, Math.ceil(eligibility.upperNeededSec / 60)),
            }));
        }
        return lines;
    }

    private syncBreakButton(
        btn: HTMLElement,
        allowedTip: string,
        eligibility: BreakEligibility,
        due = false,
        dueMinutes = 0,
    ): void {
        const tip = due
            ? ttf('Break suggested after {minutes} min of recorded work', { minutes: dueMinutes })
            : eligibility.allowed ? allowedTip : this.breakBlockedTip(eligibility).join('\n');
        btn.toggleClass('is-disabled', !eligibility.allowed);
        btn.toggleClass('is-break-due', due);
        btn.setAttr('aria-disabled', String(!eligibility.allowed));
        btn.setAttr('data-tip', tip);
    }

    private refreshBreakButtons(): void {
        const now = Date.now();
        const eligibility = immediateBreakEligibility(this.plugin.state, this.plugin.settings, now);
        const reminder = breakReminderState(this.plugin.state, this.plugin.settings, now);
        const dueMinutes = Math.floor(reminder.workSinceBreakSec / 60);
        const signature = [
            eligibility.allowed,
            eligibility.lowerNeededSec,
            eligibility.upperNeededSec,
            this.plugin.settings.shortBreakMin,
            this.plugin.settings.longBreakMin,
            reminder.due,
            dueMinutes,
        ].join('|');
        if (signature === this.lastBreakSignature) return;
        this.lastBreakSignature = signature;
        for (const btn of Array.from(this.contentEl.querySelectorAll<HTMLElement>('.ft-mini-short-break'))) {
            this.syncBreakButton(btn, this.breakAllowedTip('shortBreak'), eligibility, reminder.due === 'short', dueMinutes);
        }
        for (const btn of Array.from(this.contentEl.querySelectorAll<HTMLElement>('.ft-mini-long-break'))) {
            this.syncBreakButton(btn, this.breakAllowedTip('longBreak'), eligibility, reminder.due === 'long', dueMinutes);
        }
    }

    private applyBreakAvailability(
        btn: HTMLElement,
        kind: 'shortBreak' | 'longBreak',
        allowedTip: string,
        eligibility: BreakEligibility,
        due = false,
        dueMinutes = 0,
    ): void {
        this.syncBreakButton(btn, allowedTip, eligibility, due, dueMinutes);
        const now = Date.now();
        const reminder = breakReminderState(this.plugin.state, this.plugin.settings, now);
        this.lastBreakSignature = [
            eligibility.allowed,
            eligibility.lowerNeededSec,
            eligibility.upperNeededSec,
            this.plugin.settings.shortBreakMin,
            this.plugin.settings.longBreakMin,
            reminder.due,
            Math.floor(reminder.workSinceBreakSec / 60),
        ].join('|');
        if (this.breakButtonsBound.has(btn)) return;
        this.breakButtonsBound.add(btn);
        btn.addEventListener('click', () => {
            const check = immediateBreakEligibility(this.plugin.state, this.plugin.settings, Date.now());
            if (!check.allowed) {
                new Notice(this.breakBlockedTip(check).join(' · '));
                return;
            }
            void this.plugin.startBreakNow(kind);
        });
    }

    /** Header palette: short/long break mini blocks and the preset manager. */
    private renderPalette(header: HTMLElement, settings: Settings): void {
        const palette = header.createDiv({ cls: 'ft-palette' });
        const manageBtn = palette.createEl('button', {
            cls: 'ft-palette-block ft-palette-manage',
            attr: { 'data-tip': tt('Manage presets') },
        });
        const manageIcon = manageBtn.createSpan({ cls: 'ft-palette-icon' });
        setIcon(manageIcon, 'sliders-horizontal');
        manageBtn.createSpan({ cls: 'ft-palette-title', text: tt('Presets') });
        manageBtn.addEventListener('click', () => {
            new PresetModal(this.app, this.plugin).open();
        });

        palette.createSpan({ cls: 'ft-palette-divider' });

        const now = Date.now();
        const eligibility = immediateBreakEligibility(this.plugin.state, settings, now);
        const reminder = breakReminderState(this.plugin.state, settings, now);
        const dueMinutes = Math.floor(reminder.workSinceBreakSec / 60);
        const shortBreak = palette.createEl('button', {
            cls: 'ft-palette-block ft-mini-break ft-mini-short-break',
        });
        const coffeeIcon = shortBreak.createSpan({ cls: 'ft-palette-icon', attr: { 'aria-hidden': 'true' } });
        setIcon(coffeeIcon, 'coffee');
        shortBreak.createSpan({ cls: 'ft-palette-title', text: tt('Short break') });
        shortBreak.createSpan({ cls: 'ft-palette-mins', text: `${settings.shortBreakMin}m` });
        this.applyBreakAvailability(
            shortBreak,
            'shortBreak',
            this.breakAllowedTip('shortBreak'),
            eligibility,
            reminder.due === 'short',
            dueMinutes,
        );

        const longBreak = palette.createEl('button', {
            cls: 'ft-palette-block ft-mini-break ft-mini-long-break',
        });
        const moonIcon = longBreak.createSpan({ cls: 'ft-palette-icon', attr: { 'aria-hidden': 'true' } });
        setIcon(moonIcon, 'moon');
        longBreak.createSpan({ cls: 'ft-palette-title', text: tt('Long break') });
        longBreak.createSpan({ cls: 'ft-palette-mins', text: `${settings.longBreakMin}m` });
        this.applyBreakAvailability(
            longBreak,
            'longBreak',
            this.breakAllowedTip('longBreak'),
            eligibility,
            reminder.due === 'long',
            dueMinutes,
        );
    }

    private renderTowerNav(nav: HTMLElement): void {
        const undoBtn = nav.createEl('button', {
            cls: 'ft-icon-btn ft-btn-undo',
            attr: { 'data-tip': tt('Undo last action (Ctrl+Z)') },
        });
        setIcon(undoBtn, 'undo-2');
        setAccessibleName(undoBtn, tt('Undo last action (Ctrl+Z)'));
        undoBtn.disabled = !this.plugin.canUndo();
        undoBtn.addEventListener('click', () => { void this.plugin.undoLast(); });
        this.live.undoBtn = undoBtn;
        const prevBtn = nav.createEl('button', {
            cls: 'ft-icon-btn ft-btn-prev-planned',
            attr: { 'data-tip': tt('Previous reserved block') },
        });
        setIcon(prevBtn, 'chevron-down');
        setAccessibleName(prevBtn, tt('Previous reserved block'));
        prevBtn.addEventListener('click', () => this.jumpPlanned('prev'));
        const nextBtn = nav.createEl('button', {
            cls: 'ft-icon-btn ft-btn-next-planned',
            attr: { 'data-tip': tt('Next reserved block') },
        });
        setIcon(nextBtn, 'chevron-up');
        setAccessibleName(nextBtn, tt('Next reserved block'));
        this.live.prevNav = prevBtn;
        this.live.nextNav = nextBtn;
        nextBtn.addEventListener('click', () => this.jumpPlanned('next'));
        const todoBtn = nav.createEl('button', {
            cls: 'ft-icon-btn ft-btn-todo',
            attr: { 'data-tip': tt('To-do list') },
        });
        setIcon(todoBtn, 'list-checks');
        setAccessibleName(todoBtn, tt('To-do list'));
        todoBtn.addEventListener('click', () => {
            this.todoOpen = !this.todoOpen;
            this.syncTodoOverlay();
        });
        this.live.todoBtn = todoBtn;
    }

    private syncTodoOverlay(): void {
        const column = this.contentEl.querySelector<HTMLElement>('.ft-tower-column');
        const btn = this.live.todoBtn;
        btn?.toggleClass('is-active', this.todoOpen);
        if (!column) return;
        const existing = column.querySelector<HTMLElement>('.ft-todo-overlay');
        if (!this.todoOpen) {
            existing?.remove();
            return;
        }
        const overlay = existing ?? column.createDiv({ cls: 'ft-todo-overlay' });
        this.renderTodoOverlay(overlay);
    }

    private renderTodoOverlay(overlay: HTMLElement): void {
        overlay.empty();
        const header = overlay.createDiv({ cls: 'ft-todo-header' });
        header.createSpan({ cls: 'ft-todo-title', text: tt('To-do list') });
        const close = header.createEl('button', {
            cls: 'ft-icon-btn ft-todo-close',
            attr: { 'data-tip': tt('Close to-do list'), 'aria-label': tt('Close to-do list') },
        });
        setIcon(close, 'x');
        close.addEventListener('click', () => {
            this.todoOpen = false;
            this.syncTodoOverlay();
        });

        const list = overlay.createDiv({ cls: 'ft-todo-list' });
        const todos = this.plugin.state.todos ?? [];
        const renderItem = (item: TodoItem): void => {
            const row = list.createDiv({ cls: `ft-todo-row${item.done ? ' is-done' : ''}` });
            const tip = item.done ? tt('Unmark to-do') : tt('Complete to-do');
            const check = row.createEl('button', {
                cls: `ft-todo-check${item.done ? ' is-checked' : ''}`,
                attr: { 'aria-label': tip, 'data-tip': tip },
            });
            if (item.done) setIcon(check, 'check');
            check.addEventListener('click', () => {
                const next: TodoItem[] = (this.plugin.state.todos ?? []).map((entry) =>
                    entry === item ? { text: entry.text, done: !entry.done } : entry);
                void this.plugin.updateTodos(next);
                this.renderTodoOverlay(overlay);
            });
            row.createSpan({ cls: 'ft-todo-text', text: item.text });
        };
        // Unfinished items first in written order (earliest at top), completed below.
        todos.filter((item) => !item.done).forEach(renderItem);

        const newRow = list.createDiv({ cls: 'ft-todo-row is-new' });
        const input = newRow.createEl('input', {
            cls: 'ft-todo-input',
            attr: { type: 'text', placeholder: tt('Click to add a to-do') },
        });
        newRow.addEventListener('click', () => input.focus());
        input.addEventListener('keydown', (event) => {
            if (event.key === 'Enter') {
                event.preventDefault();
                const text = input.value.trim();
                if (!text) return;
                const next: TodoItem[] = [...(this.plugin.state.todos ?? []), { text, done: false }];
                void this.plugin.updateTodos(next);
                this.renderTodoOverlay(overlay);
                overlay.querySelector<HTMLInputElement>('.ft-todo-input')?.focus();
            } else if (event.key === 'Escape') {
                event.preventDefault();
                this.todoOpen = false;
                this.syncTodoOverlay();
            }
        });

        todos.filter((item) => item.done).forEach(renderItem);
    }

    private renderUrgentButton(container: HTMLElement): void {
        const urgent = container.createEl('button', {
            cls: 'ft-btn ft-btn-urgent ft-quick-urgent',
            text: tt('Urgent'),
            attr: { 'data-tip': tt('Start urgent placeholder immediately: pauses the current block, times open-ended with no title, and asks for title + category when you finish (right-click blank tower space also works)') },
        });
        urgent.addEventListener('click', () => { void this.plugin.startUrgentPlaceholder(); });
    }

    private renderQuickTiles(row: HTMLElement): void {
        const now = Date.now();
        const eligibility = immediateBreakEligibility(this.plugin.state, this.plugin.settings, now);
        const reminder = breakReminderState(this.plugin.state, this.plugin.settings, now);
        const dueMinutes = Math.floor(reminder.workSinceBreakSec / 60);
        for (const [kind, cls, label] of [
            ['shortBreak', 'ft-mini-short-break', tt('Short break')],
            ['longBreak', 'ft-mini-long-break', tt('Long break')],
        ] as const) {
            const btn = row.createEl('button', { cls: `ft-btn ft-quick-tile ft-mini-break ${cls}`, text: label });
            this.applyBreakAvailability(
                btn, kind, this.breakAllowedTip(kind), eligibility,
                reminder.due === (kind === 'shortBreak' ? 'short' : 'long'), dueMinutes,
            );
        }
        const plus = row.createEl('button', {
            cls: 'ft-btn ft-quick-tile ft-btn-plus5',
            text: '+5m',
            attr: { 'data-tip': tt('Add 5 minutes to the running block') },
        });
        plus.addEventListener('click', () => { void this.plugin.extendCurrent(5 * 60); });
    }

    /** Score / mixed-color bar / required weight, with all text outside the bar. */
    private renderMixBar(panel: HTMLElement, settings: Settings, compact: boolean): void {
        const row = panel.createDiv({ cls: 'ft-mix-row' });
        const elapsedSec = elapsedDaySec(Date.now());
        const summary = summarizeDoneBlocks(this.plugin.state.tower, settings, elapsedSec);
        const standard = standardTargetScore(settings);
        // Left: average weight actually earned over elapsed time today
        // (elapsedMin * achievedWeight = current score).
        // Right: weight needed over the remaining minutes until midnight
        // to reach the 24h standard target.
        const elapsedMin = elapsedSec / 60;
        const achieved = elapsedMin > 0 ? summary.score / elapsedMin : null;
        const required = standard > 0 ? requiredWeightToTarget(summary.score, standard, elapsedSec) : null;
        const afterTower = standard > 0
            ? requiredWeightToTarget(summary.score + this.towerRemainingScore(settings), standard, elapsedSec)
            : null;
        const rightColor = required !== null ? requiredWeightColor(required, settings) : null;
        const weightText = achieved === null || required === null
            ? '—'
            : `${achieved.toFixed(2)} / ${required.toFixed(2)}`;
        const weightTip = ttf('Earned weight {achieved} (score ÷ elapsed time); needed weight {required} (remaining points ÷ remaining time); after tower {after}', {
            achieved: achieved === null ? '—' : achieved.toFixed(2),
            required: required === null ? '—' : required.toFixed(2),
            after: afterTower === null ? '—' : afterTower.toFixed(2),
        });
        if (!compact) {
            row.createSpan({
                cls: 'ft-mix-score',
                text: standard > 0
                    ? ttf('Score {score} / {target}', { score: summary.score.toFixed(1), target: Math.round(standard) })
                    : ttf('Score {score}', { score: summary.score.toFixed(1) }),
            });
        }
        const bar = row.createDiv({ cls: 'ft-mix-bar' });
        if (rightColor) bar.setCssStyles({ background: rightColor });
        if (!compact) {
            bar.setAttr('data-tip', standard > 0
                ? ttf('24h standard: {hours}h of {quadrant} + {dailyHours}h daily = {score} points', {
                    hours: settings.standardHours,
                    quadrant: quadrantLabel('q2'),
                    dailyHours: Math.max(0, 24 - settings.standardHours),
                    score: Math.round(standard),
                })
                : tt('Standard target disabled (Important, not urgent score is 0)'));
        }
        const fill = bar.createDiv({ cls: 'ft-mix-bar-fill' });
        const pct = standard > 0 ? Math.min(100, (summary.score / standard) * 100) : 0;
        fill.setCssStyles({ width: `${pct}%`, backgroundColor: summary.mixedColor ?? '#9aa0a6' });
        row.createSpan({
            cls: 'ft-mix-required',
            attr: { 'data-tip': weightTip },
            text: compact ? weightText : ttf('Weight achieved / required {weight}', { weight: weightText }),
        });
    }

    /** Score still expected from the running remainder plus all reserved tower blocks. */
    private towerRemainingScore(settings: Settings): number {
        const schedule = computeSchedule(this.plugin.state.tower, Date.now());
        let score = 0;
        for (const block of this.plugin.state.tower) {
            if (block.kind !== 'focus' || block.status === 'done' || block.pendingClassify || block.daily) continue;
            let sec = 0;
            if (block.status === 'current') {
                sec = schedule.current && schedule.current.block.id === block.id
                    ? Math.max(0, schedule.current.remainingSec)
                    : Math.max(0, block.plannedSec - (block.elapsedSec ?? 0));
            } else if (block.status === 'planned') {
                sec = Math.max(0, block.plannedSec - (block.doneSec ?? 0));
            }
            score += (sec / 60) * effectiveBlockWeight(block, settings);
        }
        return score;
    }

    /** What required weight would become if every pool block were completed after all tower work. */
    private poolForecast(settings: Settings, compact: boolean): string | null {
        const pool = this.plugin.state.pool;
        if (pool.length === 0) return null;
        const standard = standardTargetScore(settings);
        if (standard <= 0) return null;
        const elapsedSec = elapsedDaySec(Date.now());
        const summary = summarizeDoneBlocks(this.plugin.state.tower, settings, elapsedSec);
        const towerScore = summary.score + this.towerRemainingScore(settings);
        const poolSec = pool.reduce((sum, b) => sum + Math.max(0, b.remainingSec), 0);
        const poolScore = pool.reduce(
            (sum, b) => sum + (Math.max(0, b.remainingSec) / 60) * effectiveBlockWeight(b, settings),
            0,
        );
        const before = requiredWeightToTarget(towerScore, standard, elapsedSec);
        const after = requiredWeightToTarget(towerScore + poolScore, standard, elapsedSec);
        const from = before === null ? '—' : before.toFixed(2);
        const to = after === null ? '—' : after.toFixed(2);
        return compact
            ? ttf('Pool {duration} → {to}', { duration: formatShortDuration(poolSec), to })
            : ttf('Pool {duration} · doing all lowers required weight {from} → {to}', {
                duration: formatShortDuration(poolSec), from, to,
            });
    }

    private renderCompactQuickRow(side: HTMLElement, settings: Settings): void {
        const panel = side.createDiv({ cls: 'ft-quick-panel' });
        const body = panel.createDiv({ cls: 'ft-quick-body' });
        const row = body.createDiv({ cls: 'ft-quick-row' });
        this.renderQuickTiles(row);
        this.renderUrgentButton(body);
        const finishBadge = panel.createDiv({ cls: 'ft-finish-badge' });
        this.live.flag = finishBadge;
        this.renderMixBar(panel, settings, true);
        const compactForecast = this.poolForecast(settings, true);
        if (compactForecast) {
            const line = panel.createDiv({ cls: 'ft-pool-forecast' });
            line.setText(compactForecast);
            line.setAttr('data-tip', tt('If all pool blocks were completed today, using their weights'));
        }
        this.renderParallelStrip(panel, settings);
    }

    private renderToolTiles(row: HTMLElement): void {
        const add = row.createEl('button', { cls: 'mod-cta ft-btn ft-quick-tile', text: tt('New event') });
        add.addEventListener('click', () => {
            new AddBlockModal(this.app, this.plugin, { mode: 'add', quadrant: 'q2' }).open();
        });
        const copy = row.createEl('button', { cls: 'ft-btn ft-quick-tile', text: tt('Copy MD') });
        copy.addEventListener('click', () => { void this.exportToday(); });
        const stats = row.createEl('button', { cls: 'ft-btn ft-quick-tile', text: tt('Statistics') });
        stats.addEventListener('click', () => { void this.plugin.openStats(); });
        const presets = row.createEl('button', { cls: 'ft-btn ft-quick-tile', text: tt('Presets') });
        presets.addEventListener('click', () => { new PresetModal(this.app, this.plugin).open(); });
    }

    /** Top panel of each side column: all actions on the left, tools / watches on the right. */
    private renderQuickPanel(side: HTMLElement, which: 'left' | 'right', settings: Settings): void {
        const panel = side.createDiv({ cls: 'ft-quick-panel' });
        const head = panel.createDiv({ cls: 'ft-quadrant-head' });
        head.createSpan({ cls: 'ft-quadrant-label', text: tt(which === 'left' ? 'Quick actions' : 'Tools') });
        if (which === 'left') {
            const body = panel.createDiv({ cls: 'ft-quick-body' });
            const row = body.createDiv({ cls: 'ft-quick-row' });
            this.renderQuickTiles(row);
            this.renderToolTiles(row);
            this.renderUrgentButton(body);
        } else {
            const finishBadge = head.createDiv({ cls: 'ft-finish-badge ft-head-finish' });
            this.live.flag = finishBadge;
            this.renderParallelStrip(panel, settings);
            this.renderMixBar(panel, settings, false);
            const forecast = this.poolForecast(settings, false);
            if (forecast) {
                const line = panel.createDiv({ cls: 'ft-pool-forecast' });
                line.setText(forecast);
                line.setAttr('data-tip', tt('If all pool blocks were completed today, using their weights'));
            }
        }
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
        panel.setCssProps({ '--ft-qcolor': color });
        // Preserve the user's manual pool order (up/down/pin/drag); do not re-sort by weight.
        const blocks = this.plugin.state.pool.filter((block) => block.quadrant === quadrant);
        const head = panel.createDiv({ cls: 'ft-quadrant-head' });
        const dot = head.createSpan({ cls: 'ft-dot' });
        dot.setCssStyles({ backgroundColor: color });
        head.createSpan({ cls: 'ft-quadrant-label', text: quadrantLabel(quadrant) });
        head.createSpan({ cls: 'ft-quadrant-count', text: String(blocks.length) });
        const addBtn = head.createEl('button', {
            cls: 'ft-icon-btn ft-quadrant-add',
            text: '+',
            attr: { 'data-tip': tt('New event') },
        });
        setAccessibleName(addBtn, tt('New event'));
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

        const presets = settings.presets
            .filter((preset) => (preset.quadrant ?? 'q1') === quadrant)
            .slice()
            .sort((a, b) => {
                const wa = isTaskWeight(a.weight) ? a.weight : (settings.scores[a.quadrant] ?? 0.5);
                const wb = isTaskWeight(b.weight) ? b.weight : (settings.scores[b.quadrant] ?? 0.5);
                return wb - wa;
            });
        if (presets.length > 0) {
            const shelf = bodyRow.createDiv({ cls: 'ft-preset-shelf' });
            for (const preset of presets) {
                this.renderShelfPreset(shelf, preset, quadrant, settings);
            }
            shelf.addEventListener('dragover', (event) => {
                if (this.dragState?.kind !== 'preset' || this.dragState.quadrant !== quadrant) return;
                event.preventDefault();
                event.stopPropagation();
                if (event.dataTransfer) event.dataTransfer.dropEffect = 'move';
                shelf.addClass('is-drop-target');
                for (const pill of Array.from(shelf.querySelectorAll('.is-drop-before, .is-drop-after'))) {
                    pill.removeClass('is-drop-before');
                    pill.removeClass('is-drop-after');
                }
                const pill = (event.target as HTMLElement | null)?.closest<HTMLElement>('.ft-shelf-preset') ?? null;
                if (pill && shelf.contains(pill)) {
                    const rect = pill.getBoundingClientRect();
                    const horizontal = getComputedStyle(shelf).flexDirection.startsWith('row');
                    const before = horizontal ? event.clientX < rect.left + rect.width / 2 : event.clientY < rect.top + rect.height / 2;
                    pill.addClass(before ? 'is-drop-before' : 'is-drop-after');
                }
            });
            shelf.addEventListener('dragleave', (event) => {
                if (event.target === shelf) {
                    shelf.removeClass('is-drop-target');
                    for (const pill of Array.from(shelf.querySelectorAll('.is-drop-before, .is-drop-after'))) {
                        pill.removeClass('is-drop-before');
                        pill.removeClass('is-drop-after');
                    }
                }
            });
            shelf.addEventListener('drop', (event) => {
                if (this.dragState?.kind !== 'preset' || this.dragState.quadrant !== quadrant) return;
                event.preventDefault();
                event.stopPropagation();
                const drag = this.dragState;
                let beforeId: string | null = null;
                const pill = (event.target as HTMLElement | null)?.closest<HTMLElement>('.ft-shelf-preset') ?? null;
                if (pill && shelf.contains(pill)) {
                    const targetId = pill.getAttribute('data-preset-id');
                    if (targetId && targetId !== drag.id) {
                        const rect = pill.getBoundingClientRect();
                        const horizontal = getComputedStyle(shelf).flexDirection.startsWith('row');
                        const before = horizontal ? event.clientX < rect.left + rect.width / 2 : event.clientY < rect.top + rect.height / 2;
                        if (before) {
                            beforeId = targetId;
                        } else {
                            const pills = Array.from(shelf.querySelectorAll<HTMLElement>('.ft-shelf-preset'));
                            const index = pills.indexOf(pill);
                            beforeId = pills[index + 1]?.getAttribute('data-preset-id') ?? null;
                        }
                    } else if (targetId === drag.id) {
                        this.clearDragState();
                        return;
                    }
                }
                this.clearDragState();
                if (drag.id) void this.plugin.movePresetInQuadrant(drag.id, beforeId);
            });
        }

        panel.addEventListener('dragover', (event) => {
            if (!this.dragState) return;
            event.preventDefault();
            if (event.dataTransfer) event.dataTransfer.dropEffect = 'move';
            panel.addClass('is-drop-target');
            for (const card of Array.from(panel.querySelectorAll('.is-drop-before, .is-drop-after'))) {
                card.removeClass('is-drop-before');
                card.removeClass('is-drop-after');
            }
            if (this.dragState.kind === 'pool') {
                const card = (event.target as HTMLElement | null)?.closest<HTMLElement>('.ft-pool-card') ?? null;
                if (card && panel.contains(card)) {
                    const rect = card.getBoundingClientRect();
                    const before = event.clientY < rect.top + rect.height / 2;
                    card.addClass(before ? 'is-drop-before' : 'is-drop-after');
                    this.poolDrop = { quadrant, beforeId: card.getAttribute('data-id') };
                } else {
                    this.poolDrop = { quadrant, beforeId: null };
                }
            }
        });
        panel.addEventListener('dragleave', (event) => {
            if (event.target === panel) {
                panel.removeClass('is-drop-target');
                for (const card of Array.from(panel.querySelectorAll('.is-drop-before, .is-drop-after'))) {
                    card.removeClass('is-drop-before');
                    card.removeClass('is-drop-after');
                }
            }
        });
        panel.addEventListener('drop', (event) => {
            const drag = this.dragState;
            const dropInfo = this.poolDrop ?? { quadrant, beforeId: null };
            panel.removeClass('is-drop-target');
            if (!drag) return;
            event.preventDefault();
            event.stopPropagation();
            this.clearDragState();
            if (drag.kind === 'pool') {
                void this.plugin.movePoolToPosition(drag.id, dropInfo.quadrant, dropInfo.beforeId);
            } else if (drag.kind === 'planned') {
                void this.plugin.returnPlannedToPool(drag.id, quadrant);
            } else {
                const preset = this.plugin.settings.presets.find((item) => item.id === drag.id);
                if (preset) void this.addPresetWithOverride(preset, quadrant);
            }
        });
    }

    private presetTipFor(preset: PresetBlock, quadrant: Quadrant): string {
        const override = this.presetOverrides.get(preset.id);
        if (override) {
            return ttf('Temporary {minutes} min for the next add (default {default} min; restores after one use or 5 minutes unused). Left-click adds to {quadrant}, right-click opens add-to-tower options.', {
                minutes: override.minutes,
                default: preset.minutes,
                quadrant: quadrantLabel(quadrant),
            });
        }
        return ttf('Click to add a numbered block to {quadrant} today (auto-numbers, compacts on delete); right-click opens add-to-tower options (reserve / parallel / start now); double-click for temporary minutes; drag to another quadrant or the tower', {
            quadrant: quadrantLabel(quadrant),
        });
    }

    private syncPresetOverrideDom(presetId: string): void {
        const preset = this.plugin.settings.presets.find((item) => item.id === presetId);
        if (!preset) return;
        const quadrant = preset.quadrant ?? 'q1';
        const override = this.presetOverrides.get(presetId);
        for (const el of Array.from(this.contentEl.querySelectorAll<HTMLElement>(`.ft-shelf-preset[data-preset-id="${presetId}"]`))) {
            el.toggleClass('is-temp-time', !!override);
            const mins = el.querySelector<HTMLElement>('.ft-shelf-mins');
            if (mins) mins.setText(override ? ttf('{minutes}m temp', { minutes: override.minutes }) : `${preset.minutes}m`);
            el.setAttr('data-tip', this.presetTipFor(preset, quadrant));
        }
    }

    private prunePresetOverrides(settings: Settings): void {
        const ids = new Set(settings.presets.map((preset) => preset.id));
        for (const id of Array.from(this.presetOverrides.keys())) {
            if (!ids.has(id)) this.clearPresetOverride(id);
        }
    }

    private clearPresetOverrideTimers(): void {
        for (const entry of this.presetOverrides.values()) this.win().clearTimeout(entry.timer);
        this.presetOverrides.clear();
    }

    private clearPresetOverride(presetId: string): void {
        const entry = this.presetOverrides.get(presetId);
        if (entry) this.win().clearTimeout(entry.timer);
        this.presetOverrides.delete(presetId);
        this.syncPresetOverrideDom(presetId);
    }

    private setPresetOverride(presetId: string, minutes: number): void {
        const preset = this.plugin.settings.presets.find((item) => item.id === presetId);
        if (!preset) return;
        const existing = this.presetOverrides.get(presetId);
        if (existing) this.win().clearTimeout(existing.timer);
        const timer = this.win().setTimeout(() => {
            this.presetOverrides.delete(presetId);
            this.syncPresetOverrideDom(presetId);
        }, 5 * 60 * 1000);
        this.presetOverrides.set(presetId, { minutes: Math.min(1440, Math.max(1, Math.round(minutes))), timer });
        this.syncPresetOverrideDom(presetId);
    }

    private consumePresetOverride(preset: PresetBlock): number {
        const override = this.presetOverrides.get(preset.id);
        if (!override) return preset.minutes;
        this.clearPresetOverride(preset.id);
        return override.minutes;
    }

    private openPresetTempModal(preset: PresetBlock): void {
        new PresetTempTimeModal(
            this.app,
            this.plugin,
            preset.id,
            (minutes) => { this.setPresetOverride(preset.id, minutes); },
            () => { this.clearPresetOverride(preset.id); },
        ).open();
    }

    /** Explicit start (right-click "start now") brings the bottom section back to top on the next render. */
    private scrollSideToTopOnNextRender(): void {
        this.scrollSideToTop = true;
    }

    private async addPresetWithOverride(preset: PresetBlock, quadrant: Quadrant): Promise<void> {
        const minutes = this.consumePresetOverride(preset);
        await this.plugin.addPresetBlock(preset, quadrant, minutes);
    }

    private async addPresetToTowerWithOverride(preset: PresetBlock, position?: number): Promise<void> {
        const minutes = this.consumePresetOverride(preset);
        await this.plugin.addPresetToTower(preset, position, minutes);
    }

    /** Right-click menu that separates "reserve / parallel / start immediately" explicitly. */
    private openAddToTowerMenu(
        event: MouseEvent,
        quadrant: Quadrant,
        getPoolId: () => Promise<string | null>,
    ): void {
        const state = this.plugin.state;
        const hasCurrent = state.tower.some((block) => block.status === 'current');
        const parallelEligible = canAddParallelWatch(state, quadrant);
        const menu = new Menu();

        menu.addItem((item) => {
            item.setTitle(tt('Add to reserved time'));
            item.setIcon('calendar-clock');
            item.onClick(() => { void getPoolId().then((id) => { if (id) void this.plugin.schedulePoolBlock(id); }); });
        });

        if (parallelEligible) {
            menu.addItem((item) => {
                item.setTitle(tt('Add as parallel and start'));
                item.setIcon('git-branch');
                item.onClick(() => {
                    void getPoolId().then((id) => {
                        if (!id) return;
                        new ParallelIntervalModal(this.app, this.plugin, null, async (minutes) => {
                            const before = new Set((this.plugin.state.parallel ?? []).map((w) => w.id));
                            const ok = await this.plugin.addPoolToParallel(id, minutes);
                            if (!ok) return;
                            const watch = (this.plugin.state.parallel ?? []).find((w) => !before.has(w.id));
                            if (watch) await this.plugin.startParallelHandling(watch.id);
                        }).open();
                    });
                });
            });
        }

        if (canInterruptFocus(state, quadrant)) {
            menu.addItem((item) => {
                item.setTitle(hasCurrent ? tt('Start now (interrupt current)') : tt('Add and start now'));
                item.setIcon('play');
                item.onClick(() => { void getPoolId().then((id) => { if (id) { this.scrollSideToTopOnNextRender(); void this.plugin.startPoolBlock(id); } }); });
            });
        }

        menu.showAtMouseEvent(event);
    }

    private renderShelfPreset(
        shelf: HTMLElement,
        preset: PresetBlock,
        quadrant: Quadrant,
        settings: Settings,
    ): void {
        const color = weightTintColor(quadrantColor(settings, quadrant), effectiveBlockWeight(preset, settings), quadrant);
        const mini = shelf.createEl('button', { cls: 'ft-shelf-preset' });
        mini.setAttr('data-preset-id', preset.id);
        mini.setAttr('draggable', 'true');
        mini.draggable = true;
        mini.setCssStyles({ borderLeftColor: color });
        mini.setCssProps({ '--ft-qcolor': color });
        mini.setAttr('data-tip', this.presetTipFor(preset, quadrant));
        const override = this.presetOverrides.get(preset.id);
        if (override) mini.addClass('is-temp-time');
        mini.createSpan({ cls: 'ft-shelf-title', text: preset.title });
                mini.createSpan({
            cls: 'ft-shelf-mins',
            text: override ? ttf('{minutes}m temp', { minutes: override.minutes }) : `${preset.minutes}m`,
        });
        let clickTimer: number | null = null;
        const cancelPendingClick = (): void => {
            if (clickTimer !== null) {
                this.win().clearTimeout(clickTimer);
                clickTimer = null;
            }
        };
        mini.addEventListener('click', (event) => {
            if (event.detail > 1) {
                cancelPendingClick();
                return;
            }
            cancelPendingClick();
            clickTimer = this.win().setTimeout(() => {
                clickTimer = null;
                void this.addPresetWithOverride(preset, quadrant);
            }, 300);
        });
        mini.addEventListener('dblclick', (event) => {
            event.preventDefault();
            event.stopPropagation();
            cancelPendingClick();
            this.openPresetTempModal(preset);
        });
        mini.addEventListener('contextmenu', (event) => {
            if ((event.target as HTMLElement | null)?.closest('button:not(.ft-shelf-preset)')) return;
            event.preventDefault();
            event.stopPropagation();
            cancelPendingClick();
            this.openAddToTowerMenu(event, quadrant, async () => {
                const minutes = this.consumePresetOverride(preset);
                return this.plugin.instantiatePresetToPool(preset, minutes);
            });
        });
        mini.addEventListener('dragstart', (event) => {
            cancelPendingClick();
            this.dragState = { kind: 'preset', id: preset.id, quadrant };
            if (event.dataTransfer) {
                event.dataTransfer.setData('text/plain', preset.id);
                event.dataTransfer.effectAllowed = 'copyMove';
            }
            mini.addClass('is-dragging');
            this.contentEl.addClass('is-dragging-active');
        });
        mini.addEventListener('dragend', () => {
            cancelPendingClick();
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
        const baseColor = quadrantColor(settings, block.quadrant);
        const weight = effectiveBlockWeight(block, settings);
        const color = weightTintColor(baseColor, weight, block.quadrant);
        const card = container.createDiv({ cls: 'ft-pool-card' });
        card.setAttr('data-id', block.id);
        card.setAttr('draggable', 'true');
        card.draggable = true;
        card.setCssStyles({ borderLeftColor: color });
        card.setCssStyles({ backgroundColor: hexToRgba(color, 0.06) });

        const shadow = poolShadow(block);
        if (block.doneSec >= 1) {
            card.addClass('has-shadow');
            const shade = card.createDiv({ cls: 'ft-card-shadow' });
            shade.setCssStyles({ height: `${Math.round(shadow.ratio * 100)}%` });
            shade.setCssStyles({ backgroundColor: hexToRgba(color, 0.55) });
        }

        const top = card.createDiv({ cls: 'ft-pool-card-top' });
        top.createSpan({ cls: 'ft-pool-title', text: block.title === 'Untitled' ? tt('Untitled') : block.title });
                const minutes = Math.max(1, Math.round(block.remainingSec / 60));
        top.createSpan({ cls: 'ft-pool-minutes', text: ttf('{minutes} min', { minutes }) });
        if (block.noteLink) {
            this.iconButton(top, 'ft-pool-link', 'link-2', ttf('Open linked note: {link}', { link: block.noteLink }), () => {
                if (block.noteLink) this.plugin.openNoteLink(block.noteLink);
            });
        }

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
        const scheduleTip = tt('Reserve on the tower (does not start timer)');
        const scheduleBtn = actions.createEl('button', {
            cls: 'ft-mini-btn ft-pool-schedule',
            text: tt('Schedule'),
            attr: { 'data-tip': scheduleTip },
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
        startBtn.disabled = !canInterruptFocus(this.plugin.state, block?.quadrant);
        startBtn.addEventListener('click', (event) => {
            event.stopPropagation();
            this.scrollSideToTopOnNextRender();
            void this.plugin.startPoolBlock(block.id);
        });
        const sameQuadrant = this.plugin.state.pool.filter((item) => item.quadrant === block.quadrant);
        const posInQuadrant = sameQuadrant.findIndex((item) => item.id === block.id);
        const poolTop = this.iconButton(actions, 'ft-pool-top', 'chevrons-up', tt('Pin to top of quadrant'), () => {
            void this.plugin.pinPoolInQuadrant(block.id);
        });
        poolTop.disabled = posInQuadrant <= 0;
        const poolUp = this.iconButton(actions, 'ft-pool-up', 'arrow-up', tt('Move earlier in quadrant'), () => {
            void this.plugin.movePoolInQuadrant(block.id, -1);
        });
        poolUp.disabled = posInQuadrant <= 0;
        const poolDown = this.iconButton(actions, 'ft-pool-down', 'arrow-down', tt('Move later in quadrant'), () => {
            void this.plugin.movePoolInQuadrant(block.id, 1);
        });
        poolDown.disabled = posInQuadrant < 0 || posInQuadrant >= sameQuadrant.length - 1;
        this.iconButton(actions, 'ft-pool-edit', 'pencil', tt('Edit'), () => {
            new AddBlockModal(this.app, this.plugin, { mode: 'edit-pool', targetId: block.id }).open();
        });
        const parallelEligible = canAddParallelWatch(this.plugin.state, block.quadrant);
        const parallelBtn = this.iconButton(
            actions,
            'ft-pool-parallel',
            'clock',
            parallelEligible ? tt('Join parallel watch') : this.parallelUnavailableTip(block),
            () => { void this.plugin.addPoolToParallel(block.id); },
        );
        parallelBtn.disabled = !parallelEligible;
        this.iconButton(actions, 'ft-pool-delete', 'trash-2', tt('Delete'), () => {
            void this.plugin.removePoolBlock(block.id);
        });

        card.addEventListener('dblclick', () => {
            new AddBlockModal(this.app, this.plugin, { mode: 'edit-pool', targetId: block.id }).open();
        });
        card.addEventListener('contextmenu', (event) => {
            if ((event.target as HTMLElement | null)?.closest('button')) return;
            event.preventDefault();
            event.stopPropagation();
            this.openAddToTowerMenu(event, block.quadrant, async () => block.id);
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
        this.attachTooltip(card, () => this.poolTooltip(block, settings));
    }

    /** Chinese numeral suffix for repeated parallel watches from the same template source. */
    private parallelSuffixes(): Map<string, string> {
        const grouped = new Map<string, string[]>();
        for (const watch of this.plugin.state.parallel ?? []) {
            const key = watch.sourceId || watch.title;
            const ids = grouped.get(key) ?? [];
            ids.push(watch.id);
            grouped.set(key, ids);
        }
        const suffixes = new Map<string, string>();
        for (const ids of grouped.values()) {
            ids.forEach((id, index) => {
                const watch = (this.plugin.state.parallel ?? []).find((w) => w.id === id);
                const alreadyNumbered = !!watch && /[一二三四五六七八九十百零]+$/.test(watch.title);
                suffixes.set(id, ids.length > 1 && !alreadyNumbered ? toChineseNumeral(index + 1) : '');
            });
        }
        return suffixes;
    }

    /** Fixed dots at the top of the tower: one per currently active parallel watch. */
    private renderSideRails(towerBody: HTMLElement, settings: Settings): void {
        const rail = towerBody.createDiv({ cls: 'ft-watch-rail' });
        const suffixes = this.parallelSuffixes();
        for (const watch of this.plugin.state.parallel ?? []) {
            const dot = rail.createDiv({ cls: 'ft-watch-dot' });
            const color = weightTintColor(quadrantColor(settings, watch.quadrant), effectiveBlockWeight(watch, settings), watch.quadrant);
            dot.setCssStyles({ backgroundColor: color });
            const base = watch.title === 'Untitled' ? tt('Untitled') : watch.title;
            dot.setAttr('data-tip', `${base}${suffixes.get(watch.id) ?? ''}`);
            dot.addEventListener('click', () => { void this.plugin.startParallelHandling(watch.id); });
        }
    }

    private renderTower(
        body: HTMLElement,
        schedule: Schedule,
        summary: ReturnType<typeof summarizeDoneBlocks>,
        settings: Settings,
        now: number,
    ): void {
        const column = body.createDiv({ cls: 'ft-tower-column' });
        // Only the current running block box sits above the tower; everything
        // else (urgent button, finish badge) lives in the side panels.
        this.renderHeader(column, schedule, summary, settings, true);
        const navRail = column.createDiv({ cls: 'ft-tower-nav-rail' });
        this.renderTowerNav(navRail);
        this.syncTodoOverlay();

        const dayStartMs = startOfLocalDay(now);
        const dayEndMs = nextLocalMidnight(now);
        let bottomMs: number;
        let topMs: number;
        if (settings.timelineWindow === 'full') {
            bottomMs = Math.min(dayStartMs, now - 2 * 3600 * 1000);
            topMs = Math.max(dayEndMs, schedule.finishAt ?? now, now + 2 * 3600 * 1000) + 30 * 60 * 1000;
        } else {
            const starts: number[] = [];
            for (const block of this.plugin.state.tower) {
                const t = schedule.timings[block.id];
                if (t) starts.push(block.status === 'done' && block.startedAt !== undefined ? block.startedAt : t.start);
            }
            const earliest = starts.length > 0 ? Math.min(...starts) : now - 2 * 3600 * 1000;
            bottomMs = Math.max(dayStartMs, Math.min(earliest - 30 * 60 * 1000, now - 90 * 60 * 1000));
            topMs = Math.max(now + 3 * 3600 * 1000, (schedule.finishAt ?? now) + 60 * 60 * 1000);
            if (topMs - bottomMs < 5 * 3600 * 1000) topMs = bottomMs + 5 * 3600 * 1000;
        }
        this.timelineTopMs = topMs;
        this.timelineNowMs = now;
        const totalMinutes = (this.timelineTopMs - bottomMs) / 60000;
        const totalHeight = TIMELINE_PAD_TOP + totalMinutes * this.pxPerMin() + TIMELINE_PAD_BOTTOM;

        const towerBody = column.createDiv({ cls: 'ft-tower-body' });
        const scroll = towerBody.createDiv({ cls: 'ft-tower-scroll' });
        this.scrollEl = scroll;
        // Keyboard focus arriving at the tower container centers once; focus on
        // child blocks does not re-trigger, so tabbing inside stays put.
        scroll.setAttr('tabindex', '0');
        scroll.addEventListener('focusin', (event) => {
            if (event.target !== scroll) return;
            this.userScrolled = false;
            this.scrollToNow(true);
        });
        const tower = scroll.createDiv({ cls: 'ft-tower' });
        this.towerEl = tower;
        tower.setCssStyles({ height: `${Math.round(totalHeight)}px` });
        // Left-clicking empty tower space brings the now line back once,
        // without interfering with block selection, buttons or right-click actions.
        tower.addEventListener('click', (event) => {
            if (event.button !== 0) return;
            const target = event.target as HTMLElement | null;
            if (target?.closest('.ft-block, button, input, a, .ft-watch-rail, .ft-parallel-strip, .ft-todo-overlay')) return;
            this.userScrolled = false;
            this.scrollToNow(true);
        });
        tower.addEventListener('contextmenu', (event) => {
            const target = event.target as HTMLElement | null;
            if (target?.closest('.ft-block')) return;
            event.preventDefault();
            void this.plugin.startUrgentPlaceholder();
        });

        // Half-hour UTC steps with local-minute checks handle 23h/25h DST days accurately.
        const firstStep = Math.floor(bottomMs / (30 * 60 * 1000)) * 30 * 60 * 1000;
        for (let time = firstStep; time <= this.timelineTopMs; time += 30 * 60 * 1000) {
            const date = new Date(time);
            const minute = date.getMinutes();
            const hourY = this.timeToY(time);
            if (minute === 0) {
                if (hourY < 0 || hourY > totalHeight) continue;
                const line = tower.createDiv({ cls: 'ft-hour-line' });
                line.setCssStyles({ top: `${Math.round(hourY)}px` });
                const label = tower.createDiv({ cls: 'ft-hour-label' });
                label.setCssStyles({ top: `${Math.round(hourY)}px` });
                const dayOffset = dayOffsetFromDayKey(time, this.plugin.state.dayKey);
                const suffix = dayOffset > 0 ? `+${dayOffset}d` : dayOffset < 0 ? `${dayOffset}d` : '';
                label.setText(`${formatClock(time)}${suffix}`);
                if (date.getHours() % 2 === 0) {
                    line.addClass('is-major');
                    label.addClass('is-major');
                }
                if (dayOffset !== 0) label.addClass('is-day-offset');
            } else if (minute === 30) {
                if (hourY >= 0 && hourY <= totalHeight) {
                    const half = tower.createDiv({ cls: 'ft-hour-half' });
                    half.setCssStyles({ top: `${Math.round(hourY)}px` });
                }
            }
        }

        const geometry = this.towerGeometry(tower.clientWidth || 600);
        this.lastBottomMs = bottomMs;
        this.lastDailyRefreshAt = now;
        // Daily bricks only describe time already lived through, never the future plan.
        this.renderDailyBlocks(tower, schedule, settings, bottomMs, Math.min(this.timelineTopMs, now), geometry);
        for (const block of this.plugin.state.tower) {
            if (this.isIgnoredShortBlock(block, settings)) continue;
            this.renderTowerBlock(tower, block, schedule, summary, settings);
        }
        this.renderChainGroups(tower, schedule, settings, geometry);
        this.renderSideRails(towerBody, settings);
        const nowLine = tower.createDiv({ cls: 'ft-now-line' });
        const nowLabel = nowLine.createSpan({ cls: 'ft-now-label' });
        this.live.nowLine = nowLine;
        this.live.nowLabel = nowLabel;

        const insertLine = tower.createDiv({ cls: 'ft-insert-line' });
        this.insertLineEl = insertLine;
        const gapPreview = tower.createDiv({ cls: 'ft-gap-preview' });
        this.gapPreviewEl = gapPreview;

        const backfillDuration = (drag: DragState): number => {
            if (drag.kind === 'pool') {
                const card = this.plugin.state.pool.find((b) => b.id === drag.id);
                return (card?.remainingSec ?? 0) * 1000;
            }
            if (drag.kind === 'preset') {
                const preset = this.plugin.settings.presets.find((p) => p.id === drag.id);
                return (preset?.minutes ?? 0) * 60000;
            }
            return 0;
        };
        const isGapDroppable = (drag: DragState): boolean =>
            drag.kind === 'pool' || drag.kind === 'preset';

        tower.addEventListener('dragover', (event) => {
            if (!this.dragState) return;
            event.preventDefault();
            if (event.dataTransfer) event.dataTransfer.dropEffect = 'move';
            tower.addClass('is-drop-target');
            const drag = this.dragState;
            const dur = backfillDuration(drag);
            const gap = isGapDroppable(drag) && dur > 0
                ? this.gapBackfill(event, schedule, dur)
                : null;
            if (gap) {
                insertLine.removeClass('is-visible');
                gapPreview.setCssStyles({ top: `${gap.top}px`, height: `${gap.height}px` });
                gapPreview.addClass('is-visible');
            } else {
                gapPreview.removeClass('is-visible');
                const info = this.dropInfo(event, schedule);
                const draggingId = drag.kind === 'planned' ? drag.id : null;
                if (draggingId && draggingId === info.targetId) {
                    insertLine.removeClass('is-visible');
                } else {
                    insertLine.setCssStyles({ top: `${Math.round(info.lineY)}px` });
                    insertLine.addClass('is-visible');
                }
            }
        });
        tower.addEventListener('dragleave', (event) => {
            if (event.target === tower) {
                tower.removeClass('is-drop-target');
                insertLine.removeClass('is-visible');
                gapPreview.removeClass('is-visible');
            }
        });
        tower.addEventListener('drop', (event) => {
            const drag = this.dragState;
            tower.removeClass('is-drop-target');
            insertLine.removeClass('is-visible');
            gapPreview.removeClass('is-visible');
            if (!drag) return;
            event.preventDefault();
            event.stopPropagation();
            const dur = backfillDuration(drag);
            if (isGapDroppable(drag) && dur > 0) {
                const gap = this.gapBackfill(event, schedule, dur);
                if (gap) {
                    this.clearDragState();
                    void this.applyBackfill(drag, gap.start, gap.end);
                    return;
                }
            }
            this.handleTowerDrop(event, drag, schedule);
        });

        const dropPlanned = column.createDiv({ cls: 'ft-drop-planned', text: tt('Drag a card onto a blank gap to record it, or here to reserve it') });
        dropPlanned.addEventListener('dragover', (event) => {
            if (!this.dragState) return;
            event.preventDefault();
            dropPlanned.addClass('is-drop-target');
            if (insertLine && this.towerEl) {
                insertLine.setCssStyles({ top: `${Math.round(this.timeToY(this.timelineNowMs))}px` });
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
            else if (drag.kind === 'planned') {
                const ids = this.plugin.state.tower
                    .filter((block) => block.status === 'planned' && block.id !== drag.id)
                    .map((block) => block.id);
                ids.push(drag.id);
                void this.plugin.setPlannedOrder(ids);
            } else if (drag.kind === 'preset') {
                const preset = this.plugin.settings.presets.find((item) => item.id === drag.id);
                if (preset) void this.plugin.addPresetToTower(preset);
            }
        });

        scroll.addEventListener('scroll', () => {
            if (!this.suppressScroll) {
                this.userScrolled = true;
                this.preservedScrollTop = scroll.scrollTop;
            }
            this.scheduleTreeLines();
        });
        scroll.addEventListener('wheel', () => {
            this.userScrolled = true;
        }, { passive: true });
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

    private hasPlannedInDirection(direction: 'prev' | 'next'): boolean {
        const scroll = this.scrollEl;
        const tower = this.towerEl;
        if (!scroll || !tower) return false;
        const towerRect = tower.getBoundingClientRect();
        const viewCenter = scroll.scrollTop + scroll.clientHeight / 2;
        for (const el of Array.from(tower.querySelectorAll<HTMLElement>('.ft-block[data-status="planned"]'))) {
            const rect = el.getBoundingClientRect();
            const center = rect.top - towerRect.top + rect.height / 2;
            if (direction === 'next' && center < viewCenter - 12) return true;
            if (direction === 'prev' && center > viewCenter + 12) return true;
        }
        return false;
    }

    /**
     * Resolve the blank (unrecorded) time window at a drop point on the tower.
     * Returns null when the drop is not inside a usable blank gap (e.g. over an
     * existing block, or the gap is too small to hold any record).
     */
    private gapBackfill(
        event: DragEvent,
        schedule: Schedule,
        durationMs: number,
    ): { start: number; end: number; top: number; height: number } | null {
        const tower = this.towerEl;
        const towerRect = tower?.getBoundingClientRect();
        if (!tower || !towerRect) return null;
        const localY = event.clientY - towerRect.top;
        const dropMs = this.timelineTopMs - ((localY - TIMELINE_PAD_TOP) / this.pxPerMin()) * 60000;
        const nowMs = this.timelineNowMs;
        // Backfill is for recording past time after the fact; dropping in the
        // future falls through to the normal "reserve / insert" behaviour.
        if (dropMs > nowMs) return null;

        // Merge all occupied intervals on the tower.
        const occupied = Object.values(schedule.timings)
            .map((t) => ({ s: Math.min(t.start, t.end), e: Math.max(t.start, t.end) }))
            .sort((a, b) => a.s - b.s);
        const merged: Array<{ s: number; e: number }> = [];
        for (const iv of occupied) {
            const last = merged[merged.length - 1];
            if (last && iv.s <= last.e + 1000) last.e = Math.max(last.e, iv.e);
            else merged.push({ ...iv });
        }
        // A drop directly over an existing block is not blank space.
        if (merged.some((iv) => dropMs > iv.s && dropMs < iv.e)) return null;
        // Bound the blank region by the start of today and "now", so the earliest
        // gap of the day (e.g. sleep before the first task) and an entirely empty
        // tower are both backfillable even when no task is currently running.
        const dayStart = startOfLocalDay(nowMs);
        let gapStart = dayStart;
        let gapEnd = nowMs;
        for (const iv of merged) {
            if (iv.e <= dropMs) gapStart = Math.max(gapStart, iv.e);
            if (iv.s >= dropMs) { gapEnd = Math.min(gapEnd, iv.s); break; }
        }
        const gapMs = gapEnd - gapStart;
        const minMs = 60000; // require at least 1 minute of blank space
        if (gapMs < minMs) return null;

        // Place the card's duration at the drop point, clamped inside the gap.
        const dur = Math.min(Math.max(minMs, durationMs), gapMs);
        let start = Math.round((dropMs - dur / 2) / 60000) * 60000;
        start = Math.max(gapStart, Math.min(start, gapEnd - dur));
        const end = start + dur;
        // Snap to whole minutes inside the gap to keep boundaries clean.
        const top = Math.round(this.timeToY(end));
        const bottom = Math.round(this.timeToY(start));
        return { start, end, top, height: Math.max(1, bottom - top) };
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

    /** Backfill a pool card or preset instance into a blank gap as a done block. */
    private async applyBackfill(drag: DragState, startMs: number, endMs: number): Promise<void> {
        if (drag.kind === 'pool') {
            await this.plugin.backfillDoneBlock(drag.id, startMs, endMs);
        } else if (drag.kind === 'preset') {
            const preset = this.plugin.settings.presets.find((p) => p.id === drag.id);
            if (!preset) return;
            const override = this.consumePresetOverride(preset);
            const id = await this.plugin.instantiatePresetToPool(preset, override);
            await this.plugin.backfillDoneBlock(id, startMs, endMs);
        }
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
            if (preset) void this.addPresetToTowerWithOverride(preset, info.position);
            return;
        }
        // Reorder an already reserved block; self-drop is a no-op.
        if (drag.kind === 'planned' && info.targetId === drag.id) return;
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

    private applyBlockSize(el: HTMLElement, contentHeight: number, isBreak: boolean, keepReadable = false): void {
        const minHeight = isBreak ? MIN_BREAK_HEIGHT : MIN_BLOCK_HEIGHT;
        let height = Math.max(minHeight, Math.round(contentHeight));
        const isSlab = contentHeight < 14 && !keepReadable;
        if (isSlab) height = Math.max(10, Math.round(contentHeight));
        el.toggleClass('is-slab', isSlab);
        el.toggleClass('is-tiny', !isSlab && height < 24);
        el.toggleClass('is-compact', !isSlab && height < 42);
        const heightStr = `${height}px`;
        if (el.style.height !== heightStr) el.setCssStyles({ height: heightStr });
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
        const isOpenEnded = block.openEnded === true && status === 'current';
        const isParallelHandling = isOpenEnded && !!block.parallelWatchId;
        const isParallelDone = status === 'done' && block.parallel === true;
        const isPending = block.pendingClassify === true && status === 'done';
        const isDaily = block.daily === true && status === 'done';
        const focusWeight = block.kind === 'focus' && block.quadrant ? effectiveBlockWeight(block, settings) : 1;
        const weightColor = block.kind === 'focus' && block.quadrant
            ? weightTintColor(quadrantColor(settings, block.quadrant), focusWeight, block.quadrant)
            : BREAK_COLOR;
        const color = isPending || (isOpenEnded && !isParallelHandling)
            ? URGENT_COLOR
            : isDaily
                ? DAILY_COLOR
                : isBreak ? BREAK_COLOR : weightColor;
        const now = this.timelineNowMs;
        const start = timing?.start ?? now;
        const end = timing?.end ?? now;
        const top = this.timeToY(end);
        const contentHeight = Math.max(0, ((end - start) / 60000) * this.pxPerMin());

        const el = tower.createDiv({ cls: `ft-block ft-${status} ft-kind-${block.kind}` });
        el.setAttr('data-id', block.id);
        el.setAttr('data-status', status);
        el.setAttr('data-kind', block.kind);
        el.setAttr('tabindex', '0');
        el.setAttr('role', 'button');
        el.setAttr('aria-pressed', String(this.selectedId === block.id));
        const showPlannedTime = status === 'planned' && !!timing;
        if (showPlannedTime) el.addClass('has-planned-time');
        if (isOpenEnded) el.addClass('is-open-ended');
        if (isParallelHandling) el.addClass('is-parallel-handling');
        if (isParallelDone) el.addClass('is-parallel-segment');
        if (isPending) el.addClass('is-pending-classify');
        if (isDaily) el.addClass('is-daily');
        setAccessibleName(
            el,
            showPlannedTime && timing
                ? `${blockLabel(block)} ${clockRangeText(timing.start, timing.end)}`
                : blockLabel(block),
        );
        if (!isBreak && !isPending && !isDaily && (!isOpenEnded || isParallelHandling)) el.addClass(`ft-quadrant-${quadrantOf(block)}`);
        if (isBreak) el.addClass('ft-break');
        if (this.selectedId === block.id) el.addClass('is-selected');
        this.applyBlockSize(el, contentHeight, isBreak, showPlannedTime || isOpenEnded || isPending);
        el.setCssStyles({ top: `${Math.round(top)}px` });
        let finalHeight = parseFloat(el.style.height || '0');
        if (!block.openEnded && timing) {
            const exactHeight = Math.max(1, Math.round(this.timeToY(timing.start)) - Math.round(this.timeToY(timing.end)));
            el.setCssStyles({ height: `${exactHeight}px` });
            finalHeight = exactHeight;
        }
        // Very short / narrow bars never show text (title, meta, actions).
        el.toggleClass('is-slab', finalHeight < 22);
        el.toggleClass('is-tiny', finalHeight >= 22 && finalHeight < 32);
        // Capsule-first height tiers: <22 hide, 22–36 capsule only,
        // 36–52 capsule + title, >=52 capsule + title + meta.
        el.toggleClass('ft-tier-hide', finalHeight < 22);
        el.toggleClass('ft-tier-capsule', finalHeight >= 22 && finalHeight < 36);
        el.toggleClass('ft-tier-title', finalHeight >= 36 && finalHeight < 52);
        el.setCssProps({ '--ft-block-color': color });

        const priorDone = Math.max(0, block.doneSec ?? 0);
        const hasShadow = !isBreak && status === 'planned' && priorDone >= 1;
        if (hasShadow) el.addClass('has-shadow');

        if (status === 'planned') el.draggable = true;
        if (isBreak) {
            el.setCssProps({ '--ft-block-color': BREAK_COLOR });
        }
        if (isPending) el.setCssProps({ '--ft-block-color': URGENT_COLOR });

        let progressEl: HTMLElement | undefined;

        // Capsule is the first row; title and meta stack below it.
        const badge = el.createDiv({ cls: 'ft-block-badge' });
        const row = el.createDiv({ cls: 'ft-block-row' });
        const titleWrap = row.createDiv({ cls: 'ft-block-title-wrap' });
        if (isBreak) {
            const iconSpan = titleWrap.createSpan({ cls: 'ft-block-icon', attr: { 'aria-hidden': 'true' } });
            setIcon(iconSpan, block.kind === 'shortBreak' ? 'coffee' : 'moon');
        }
        const watchSuffix = block.parallelWatchId
            ? (this.parallelSuffixes().get(block.parallelWatchId) ?? '')
            : '';
        const displayTitle = `${blockLabel(block)}${watchSuffix}`;
        const titleEl = titleWrap.createSpan({ cls: 'ft-block-title', text: displayTitle });
        titleEl.setAttr('title', displayTitle);
        
        let timerEl: HTMLElement | undefined;
        let timeEl: HTMLElement | undefined;
        let metaEl: HTMLElement | undefined;
        if (status === 'current') {
            timerEl = badge.createSpan({ cls: 'ft-block-timer ft-time-pill' });
            this.live.currentBlockTimer = timerEl;
        } else if (status === 'planned') {
            // Only the clock range capsule stays on row 1 so it remains centered;
            // the planned duration goes below the block title.
            timeEl = badge.createSpan({
                cls: 'ft-block-time ft-time-pill',
                text: timing ? clockRangeText(timing.start, timing.end) : '',
            });
        } else if (status === 'done') {
            const durationText = formatShortDuration(block.actualSec ?? 0);
            badge.createSpan({
                cls: 'ft-block-badge-text ft-time-pill',
                text: this.resizeCompact === true
                    ? durationText
                    : ttf('Actual {duration}', { duration: durationText }),
            });
            if (isParallelDone) badge.createSpan({ cls: 'ft-block-parallel-tag', text: tt('Parallel') });
            const done = el.createDiv({ cls: 'ft-block-meta' });
            if (block.startedAt !== undefined && block.endedAt !== undefined) {
                done.setText(clockRangeText(block.startedAt, block.endedAt));
            }
        }

        if (status === 'current' || status === 'planned') {
            metaEl = el.createDiv({ cls: 'ft-block-meta' });
            if (isOpenEnded) {
                metaEl.setText(isParallelHandling
                    ? tt('Parallel handling — returns to the urgent task when done')
                    : tt('Open-ended urgent timing — finish and classify'));
            } else if (isBreak) metaEl.setText(tt('Break'));
            else if (status === 'planned') {
                const plannedText = ttf('Planned {duration}', { duration: formatShortDuration(block.plannedSec) });
                metaEl.setText(hasShadow
                    ? `${plannedText} · ${ttf('Shadow: {done} done, {left} left', {
                        done: formatShortDuration(priorDone),
                        left: formatShortDuration(block.plannedSec),
                    })}`
                    : plannedText);
            }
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
        el.addEventListener('keydown', (event) => {
            if (event.key !== 'Enter' && event.key !== ' ') return;
            if ((event.target as HTMLElement | null)?.closest('button')) return;
            event.preventDefault();
            this.selectBlock(block.id === this.selectedId ? null : block.id);
        });

        if (status === 'current' && !isOpenEnded) {
            const actions = el.createDiv({ cls: 'ft-block-actions ft-current-actions' });
            this.iconButton(actions, 'ft-block-complete', 'check', tt('Complete'), () => { void this.plugin.completeCurrent(); });
            this.iconButton(actions, 'ft-block-plus5', 'plus', tt('Add 5 minutes to the running block'), () => {
                void this.plugin.extendCurrent(5 * 60);
            });
            el.addEventListener('contextmenu', (event) => {
                event.preventDefault();
                event.stopPropagation();
                const menu = new Menu();
                menu.addItem((item) => {
                    item.setTitle(tt('Create same-name block'));
                    item.setIcon('copy');
                    item.onClick(() => { void this.plugin.createSameNameBlock(block.id); });
                });
                menu.showAtMouseEvent(event);
            });
        }

        if (isPending) {
            el.addEventListener('dblclick', (event) => {
                event.preventDefault();
                event.stopPropagation();
                new UrgentClassifyModal(this.app, this.plugin, block.id, false).open();
            });
        } else if (status === 'done') {
            el.addEventListener('dblclick', (event) => {
                event.preventDefault();
                event.stopPropagation();
                if (isBreak) new EditBreakModal(this.app, this.plugin, block.id).open();
                else new AddBlockModal(this.app, this.plugin, { mode: 'edit-done', targetId: block.id }).open();
            });
            el.addEventListener('contextmenu', (event) => {
                event.preventDefault();
                event.stopPropagation();
                const menu = new Menu();
                menu.addItem((item) => {
                    item.setTitle(tt('Edit'));
                    item.setIcon('pencil');
                    item.onClick(() => {
                        if (isBreak) new EditBreakModal(this.app, this.plugin, block.id).open();
                        else new AddBlockModal(this.app, this.plugin, { mode: 'edit-done', targetId: block.id }).open();
                    });
                });
                if (!isBreak) {
                    menu.addItem((item) => {
                        item.setTitle(tt('Create same-name block'));
                        item.setIcon('copy');
                        item.onClick(() => { void this.plugin.createSameNameBlock(block.id); });
                    });
                }
                menu.addItem((item) => {
                    item.setTitle(tt('Delete'));
                    item.setIcon('trash-2');
                    item.onClick(() => { void this.plugin.deleteDoneBlock(block.id); });
                });
                menu.showAtMouseEvent(event);
            });
        }

        if (status === 'planned') {
            el.addEventListener('contextmenu', (event) => {
                event.preventDefault();
                event.stopPropagation();
                if (isBreak) void this.plugin.removePlannedBlock(block.id);
                else void this.plugin.returnPlannedWithUndo(block.id);
            });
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
                if (isBreak) new EditBreakModal(this.app, this.plugin, block.id).open();
                else new AddBlockModal(this.app, this.plugin, { mode: 'edit-planned', targetId: block.id }).open();
            });

            const actions = el.createDiv({ cls: 'ft-block-actions' });
            const startBtn = this.iconButton(actions, 'ft-block-start', 'play', tt('Start (pauses current; its remainder goes first on the tower)'), () => {
                void this.plugin.startTowerBlock(block.id);
            });
            startBtn.disabled = !canInterruptFocus(this.plugin.state, block?.quadrant);
            this.iconButton(actions, 'ft-block-edit', 'pencil', isBreak ? tt('Break duration') : tt('Edit'), () => {
                if (isBreak) new EditBreakModal(this.app, this.plugin, block.id).open();
                else new AddBlockModal(this.app, this.plugin, { mode: 'edit-planned', targetId: block.id }).open();
            });
            if (!isBreak) {
                const eligible = canAddParallelWatch(this.plugin.state, block.quadrant ?? 'q1');
                const parallelBtn = this.iconButton(
                    actions,
                    'ft-block-parallel',
                    'clock',
                    eligible ? tt('Join parallel watch') : this.parallelUnavailableTip(block),
                    () => { void this.plugin.addPlannedToParallel(block.id); },
                );
                parallelBtn.disabled = !eligible;
            }
            this.iconButton(actions, 'ft-block-up', 'arrow-up', tt('Later in time (move up the timeline)'), () => {
                void this.plugin.movePlanned(block.id, 1);
            });
            this.iconButton(actions, 'ft-block-down', 'arrow-down', tt('Earlier in time (move toward now)'), () => {
                void this.plugin.movePlanned(block.id, -1);
            });
            this.iconButton(
                actions,
                isBreak ? 'ft-block-delete' : 'ft-block-return',
                isBreak ? 'trash-2' : 'corner-up-left',
                isBreak ? tt('Delete') : tt('Return to quadrant'),
                () => {
                    if (isBreak) void this.plugin.removePlannedBlock(block.id);
                    else void this.plugin.returnPlannedToPool(block.id);
                },
            );
        }

        this.attachTooltip(el, () => this.towerTooltip(block, settings));
    }

    // ------------------------------------------------------------------- live

    /** Compact minute-based timer for the narrow sidebar capsule (wide view keeps mm:ss / h:mm:ss). */
    private sidebarTimer(sec: number): string {
        if (sec < 60) return `${Math.max(0, Math.floor(sec))}s`;
        const mins = Math.round(sec / 60);
        if (mins < 60) return `${mins}m`;
        const hours = Math.floor(mins / 60);
        const rem = mins % 60;
        return rem ? `${hours}h${rem}m` : `${hours}h`;
    }

    private renderCurrentBlockState(schedule: Schedule): void {
        const current = schedule.current;
        if (!current) return;
        if (current.block.openEnded) {
            const openText = this.resizeCompact === true
                ? this.sidebarTimer(current.elapsedSec)
                : formatTimer(current.elapsedSec);
            if (this.live.currentTimer) this.live.currentTimer.setText(openText);
            if (this.live.currentBlockTimer) this.live.currentBlockTimer.setText(openText);
            this.live.currentBlockEl?.removeClass('is-overtime');
            this.live.currentStatus?.removeClass('is-overtime');
            if (current.block.parallelWatchId) {
                if (this.live.currentMeta) this.live.currentMeta.setText(tt('Parallel handling in progress'));
                if (this.live.currentBlockMeta) this.live.currentBlockMeta.setText(tt('Parallel handling — returns to the urgent task when done'));
            } else {
                if (this.live.currentMeta) this.live.currentMeta.setText(tt('Open-ended urgent timing'));
                if (this.live.currentBlockMeta) this.live.currentBlockMeta.setText(tt('Open-ended urgent timing — finish and classify'));
            }
            return;
        }
        const fullText = this.resizeCompact === true
            ? `${this.sidebarTimer(current.elapsedSec)}/${this.sidebarTimer(current.plannedSec)}`
            : `${formatTimer(current.elapsedSec)} / ${formatTimer(current.plannedSec)}`;
        if (this.live.currentTimer) this.live.currentTimer.setText(fullText);
        if (this.live.currentBlockTimer) this.live.currentBlockTimer.setText(fullText);
        this.live.currentProgress?.setCssStyles({ width: `${Math.round(current.progress * 100)}%` });
        this.live.currentBlockProgress?.setCssStyles({ height: `${Math.round(current.progress * 100)}%` });
        this.live.currentBlockEl?.toggleClass('is-overtime', current.overtimeSec > 0);
        this.live.currentStatus?.toggleClass('is-overtime', current.overtimeSec > 0);
        const metaText = current.overtimeSec > 0
            ? ttf('Overtime {time}', { time: formatTimer(current.overtimeSec) })
            : ttf('Remaining {time}', { time: formatTimer(current.remainingSec) });
        if (this.live.currentMeta) this.live.currentMeta.setText(metaText);
        if (this.live.currentBlockMeta) {
            this.live.currentBlockMeta.setText(current.block.kind === 'focus'
                ? ttf('Estimated {start} – {end}', {
                    start: formatClock(schedule.timings[current.block.id]?.start ?? Date.now()),
                    end: formatClock(schedule.timings[current.block.id]?.end ?? Date.now()),
                })
                : tt('Break'));
        }
    }

    updateLive(): void {
        const state = this.plugin.state;
        const settings = this.plugin.settings;
        const now = Date.now();
        const visualNow = this.frozenNowMs ?? now;
        this.timelineNowMs = visualNow;
        const schedule = computeSchedule(state.tower, visualNow);
        const liveSchedule = computeSchedule(state.tower, now);
        const summary = summarizeDoneBlocks(state.tower, settings, elapsedDaySec(now));

        if (this.live.summaryDone) {
            this.live.summaryDone.setText(ttf('Done {duration}', { duration: formatShortDuration(summary.focusSec) }));
        }
        if (this.live.summaryScore) {
            this.live.summaryScore.setText(ttf('Score {score}', { score: summary.score.toFixed(1) }));
            if (summary.mixedColor) {
                this.live.summaryScore.removeClass('is-empty');
                this.live.summaryScore.setCssStyles({ backgroundColor: summary.mixedColor, color: contrastTextColor(summary.mixedColor) });
            } else {
                this.live.summaryScore.addClass('is-empty');
                this.live.summaryScore.setCssStyles({ backgroundColor: '', color: '' });
            }
        }
        const finishText = schedule.finishAt
            ? ttf('Estimated finish {time}', { time: formatClock(schedule.finishAt) })
            : tt('No reserved time yet');
        if (this.live.summaryFinish) this.live.summaryFinish.setText(finishText);
        const overtimeNow = (liveSchedule.current && !liveSchedule.current.block.openEnded ? liveSchedule.current.overtimeSec : 0) > 0;
        this.live.overtimeActions?.toggleClass('is-visible', overtimeNow);
        this.live.overtimeActions?.parentElement?.toggleClass('is-overtime', overtimeNow);
        if (this.live.flag) {
            this.live.flag.setText(schedule.finishAt ? `⚑ ${finishText}` : finishText);
            this.live.flag.toggleClass('has-finish', schedule.finishAt !== null);
            this.live.flag.toggleClass('is-empty-flag', schedule.finishAt === null);
        }

        if (this.live.nowLine) {
            const topStr = `${Math.round(this.timeToY(visualNow))}px`;
            if (this.live.nowLine.style.top !== topStr) {
                this.live.nowLine.setCssStyles({ top: topStr });
                this.scheduleTreeLines();
            }
        }
        // Compact clock pill lives in the left hour gutter, never over block titles.
        this.live.nowLabel?.setText(formatClock(visualNow));
        const dailyRefreshMs = 5 * 60000;
        if (visualNow - this.lastDailyRefreshAt >= dailyRefreshMs) {
            this.lastDailyRefreshAt = visualNow;
            this.refreshDailyBlocksLive(schedule, settings, visualNow);
        } else {
            this.syncLastDailyBrickToNow(visualNow);
        }

        this.renderCurrentBlockState(liveSchedule);
        this.updateParallelStripLive();
        if (this.towerEl) this.renderChainGroups(this.towerEl, schedule, settings, this.towerGeometry(this.towerEl.clientWidth || 600));

        if (this.live.prevNav) this.live.prevNav.disabled = !this.hasPlannedInDirection('prev');
        if (this.live.nextNav) this.live.nextNav.disabled = !this.hasPlannedInDirection('next');

        const towerById = new Map(state.tower.map((item) => [item.id, item]));
        for (const [id, refs] of this.live.blocks) {
            const block = towerById.get(id);
            if (!block) continue;
            const timing = schedule.timings[id];
            if (timing) {
                const topStr = `${Math.round(this.timeToY(timing.end))}px`;
                if (refs.blockEl.style.top !== topStr) refs.blockEl.setCssStyles({ top: topStr });
                if (block.status === 'current') {
                    const contentHeight = Math.max(0, ((timing.end - timing.start) / 60000) * this.pxPerMin());
                    this.applyBlockSize(refs.blockEl, contentHeight, block.kind !== 'focus', block.openEnded === true);
                    if (!block.openEnded) {
                        const exactHeight = Math.max(1, Math.round(this.timeToY(timing.start)) - Math.round(this.timeToY(timing.end)));
                        refs.blockEl.setCssStyles({ height: `${exactHeight}px` });
                    }
                }
            }
            if (block.status === 'planned' && refs.timeEl && timing) {
                const rangeText = clockRangeText(timing.start, timing.end);
                if (refs.timeEl.textContent !== rangeText) refs.timeEl.setText(rangeText);
            }
        }

        if (this.live.detail) this.renderDetail(this.live.detail, schedule, summary, settings);
        if (this.live.undoBtn) this.live.undoBtn.disabled = !this.plugin.canUndo();
        this.refreshBreakButtons();

    }

    private buildBlockDetailText(block: TowerBlock, schedule: Schedule, settings: Settings): string[] {
        const isBreak = block.kind !== 'focus';
        const timing = schedule.timings[block.id];
        if (block.openEnded && block.status === 'current' && schedule.current) {
            if (block.parallelWatchId) {
                return [
                    blockLabel(block),
                    ttf('Elapsed {time}', { time: formatTimer(schedule.current.elapsedSec) }),
                    tt('Parallel handling — returns to the urgent task when done'),
                ];
            }
            return [
                tt('Urgent placeholder'),
                ttf('Elapsed {time}', { time: formatTimer(schedule.current.elapsedSec) }),
                tt('Open-ended urgent timing — finish and classify'),
            ];
        }
        if (block.pendingClassify) {
            return [
                tt('Pending classification'),
                ttf('Actual {duration}', { duration: formatShortDuration(block.actualSec ?? 0) }),
                ...(block.startedAt !== undefined && block.endedAt !== undefined
                    ? [clockRangeText(block.startedAt, block.endedAt)]
                    : []),
                tt('Double-click to fill title and category'),
            ];
        }
        if (block.daily) {
            return [
                tt('Daily'),
                ttf('Actual {duration}', { duration: formatShortDuration(block.actualSec ?? 0) }),
                ...(block.startedAt !== undefined && block.endedAt !== undefined
                    ? [clockRangeText(block.startedAt, block.endedAt)]
                    : []),
                tt('Included in the automatic daily bucket'),
            ];
        }
        const parts: string[] = [];
        if (!isBreak) parts.push(quadrantLabel(quadrantOf(block)));
        if (block.status === 'done' && block.parallel) parts.push(tt('Parallel'));
        if (block.status === 'done') {
            parts.push(ttf('Actual {duration}', { duration: formatShortDuration(block.actualSec ?? 0) }));
            if (block.startedAt !== undefined && block.endedAt !== undefined) {
                parts.push(clockRangeText(block.startedAt, block.endedAt));
            }
            if (!isBreak) {
                const score = ((block.actualSec ?? 0) / 60) * (settings.scores[quadrantOf(block)] ?? 0);
                parts.push(ttf('Score contribution +{score}', { score: score.toFixed(1) }));
            }
        } else if (block.status === 'current' && schedule.current) {
            parts.push(`${formatTimer(schedule.current.elapsedSec)} / ${formatTimer(schedule.current.plannedSec)}`);
            if (timing) parts.push(ttf('Estimated {start} – {end}', {
                start: formatClock(timing.start),
                end: formatClock(timing.end),
            }));
            if (!isBreak) {
                const score = (block.plannedSec / 60) * (settings.scores[quadrantOf(block)] ?? 0);
                parts.push(ttf('Potential score +{score}', { score: score.toFixed(1) }));
            }
        } else {
            parts.push(ttf('Planned {duration}', { duration: formatShortDuration(block.plannedSec) }));
            if (timing) parts.push(ttf('Estimated {start} – {end}', {
                start: formatClock(timing.start),
                end: formatClock(timing.end),
            }));
            if (!isBreak) {
                const score = (block.plannedSec / 60) * (settings.scores[quadrantOf(block)] ?? 0);
                parts.push(ttf('Potential score +{score}', { score: score.toFixed(1) }));
            }
        }
        return parts;
    }

    private renderDetail(
        el: HTMLElement,
        schedule: Schedule,
        summary: ReturnType<typeof summarizeDoneBlocks>,
        settings: Settings,
    ): void {
        void summary;
        const id = this.selectedId;
        const block = id ? this.plugin.state.tower.find((item) => item.id === id) : undefined;
        if (!block) {
            if (this.detailStructureKey !== '__none__') {
                el.empty();
                el.setText(tt('No block selected'));
                this.detailTextEl = null;
                this.detailStructureKey = '__none__';
            }
            return;
        }
        const key = [
            block.id,
            block.status,
            block.kind,
            block.quadrant ?? '',
            block.title,
            block.plannedSec,
            block.doneSec ?? 0,
            block.noteLink ?? '',
            block.openEnded ? 'open' : '',
            block.parallelWatchId ?? '',
            block.parallel ? 'parallel' : '',
            block.pendingClassify ? 'pending' : '',
            block.daily ? 'daily' : '',
            block.actualSec ?? '',
        ].join('|');
        if (key !== this.detailStructureKey) {
            el.empty();
            this.detailStructureKey = key;
            const isBreak = block.kind !== 'focus';
            const color = block.pendingClassify || (block.openEnded && !block.parallelWatchId)
                ? URGENT_COLOR
                : block.daily
                    ? DAILY_COLOR
                    : isBreak ? BREAK_COLOR : quadrantColor(settings, block.quadrant);
            const dot = el.createSpan({ cls: 'ft-dot' });
            dot.setCssStyles({ backgroundColor: color });
            el.createSpan({ cls: 'ft-detail-title', text: blockLabel(block) });
            this.detailTextEl = el.createSpan({ cls: 'ft-detail-text' });

            const actions = el.createSpan({ cls: 'ft-detail-actions' });
            if (block.pendingClassify) {
                this.iconButton(actions, 'ft-detail-classify', 'pencil', tt('Classify urgent placeholder'), () => {
                    new UrgentClassifyModal(this.app, this.plugin, block.id, false).open();
                });
            }
            if (block.status === 'planned') {
                const detailStart = this.iconButton(actions, 'ft-detail-start', 'play', tt('Start'), () => {
                    void this.plugin.startTowerBlock(block.id);
                });
                detailStart.disabled = !canInterruptFocus(this.plugin.state, block?.quadrant);
                this.iconButton(actions, 'ft-detail-edit', 'pencil', isBreak ? tt('Break duration') : tt('Edit'), () => {
                    if (isBreak) new EditBreakModal(this.app, this.plugin, block.id).open();
                    else new AddBlockModal(this.app, this.plugin, { mode: 'edit-planned', targetId: block.id }).open();
                });
                this.iconButton(actions, 'ft-detail-up', 'arrow-up', tt('Later in time (move up the timeline)'), () => {
                    void this.plugin.movePlanned(block.id, 1);
                });
                this.iconButton(actions, 'ft-detail-down', 'arrow-down', tt('Earlier in time (move toward now)'), () => {
                    void this.plugin.movePlanned(block.id, -1);
                });
                this.iconButton(actions, 'ft-detail-remove', isBreak ? 'trash-2' : 'corner-up-left',
                    isBreak ? tt('Delete') : tt('Return to quadrant'), () => {
                        if (isBreak) void this.plugin.removePlannedBlock(block.id);
                        else void this.plugin.returnPlannedToPool(block.id);
                    });
            }
            if (block.noteLink) {
                this.iconButton(actions, 'ft-detail-link', 'link-2', ttf('Open linked note: {link}', { link: block.noteLink }), () => {
                    if (block.noteLink) this.plugin.openNoteLink(block.noteLink);
                });
            }
        }
        this.detailTextEl?.setText(this.buildBlockDetailText(block, schedule, settings).join(' · '));
    }

    private async exportToday(): Promise<void> {
        const labels: Record<Quadrant, string> = {
            q1: quadrantLabel('q1'),
            q2: quadrantLabel('q2'),
            q3: quadrantLabel('q3'),
            q4: quadrantLabel('q4'),
        };
        const summary = summarizeDoneBlocks(this.plugin.state.tower, this.plugin.settings, elapsedDaySec(Date.now()));
        const markdown = exportStateToMarkdown(this.plugin.state, {
            quadrantLabels: labels,
            breakLabels: { short: tt('Short break'), long: tt('Long break') },
            minuteUnit: isChinese() ? '分钟' : 'm',
            summaryText: `${tt('Today score')}: ${summary.score.toFixed(1)} · ${tt('Today focus')}: ${formatShortDuration(summary.focusSec)}`,
        });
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
        container.addEventListener('focusin', (event) => {
            const target = (event.target as HTMLElement | null)?.closest?.('[data-tip]') as HTMLElement | null;
            if (!target || !container.contains(target)) return;
            const rect = target.getBoundingClientRect();
            this.pointer = { x: rect.left + rect.width / 2, y: rect.bottom };
            const text = target.getAttribute('data-tip') ?? '';
            if (text) this.scheduleTip(() => text.split('\n'));
        });
        container.addEventListener('focusout', (event) => {
            const target = (event.target as HTMLElement | null)?.closest?.('[data-tip]') as HTMLElement | null;
            const related = event.relatedTarget as Node | null;
            if (target && related && target.contains(related)) return;
            this.cancelTip();
        });
        container.addEventListener('mousedown', () => this.cancelTip());
        container.addEventListener('dragstart', () => this.cancelTip());
    }

    private attachTooltip(el: HTMLElement, build: () => string[]): void {
        el.addEventListener('mouseover', (event) => {
            const target = event.target as HTMLElement | null;
            const innerTip = target?.closest?.('[data-tip]') as HTMLElement | null;
            if (innerTip && innerTip !== el) return;
            const related = event.relatedTarget as HTMLElement | null;
            const fromInnerTip = related?.closest?.('[data-tip]') as HTMLElement | null;
            if (related && el.contains(related) && !(fromInnerTip && fromInnerTip !== el)) return;
            this.pointer = { x: event.clientX, y: event.clientY };
            this.scheduleTip(build);
        });
        el.addEventListener('mousemove', (event) => {
            this.pointer = { x: event.clientX, y: event.clientY };
            if (this.tooltipEl) this.positionTooltip();
        });
        el.addEventListener('mouseleave', () => this.cancelTip());
        el.addEventListener('focusin', (event) => {
            if (event.target !== el) return;
            const rect = el.getBoundingClientRect();
            this.pointer = { x: rect.left + Math.min(rect.width, 160) / 2, y: rect.bottom };
            this.scheduleTip(build);
        });
        el.addEventListener('focusout', (event) => {
            const related = event.relatedTarget as Node | null;
            if (related && el.contains(related)) return;
            this.cancelTip();
        });
        el.addEventListener('dblclick', () => this.cancelTip());
        el.addEventListener('click', () => this.cancelTip());
    }

    private scheduleTip(build: () => string[]): void {
        this.clearTipTimer();
        this.removeTooltipEl();
        this.pendingTipBuild = build;
        const win = this.win();
        this.tipTimer = win.setTimeout(() => {
            this.tipTimer = null;
            const pending = this.pendingTipBuild;
            this.pendingTipBuild = null;
            if (pending && !this.contentEl.ownerDocument.hidden) this.showTooltip(pending());
        }, TOOLTIP_DELAY);
    }

    private clearTipTimer(): void {
        if (this.tipTimer !== null) {
            this.win().clearTimeout(this.tipTimer);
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
            this.tooltipEl = doc.body.createDiv({ cls: 'faketime-tooltip', attr: { role: 'tooltip' } });
        }
        this.tooltipEl.empty();
        for (const line of lines) this.tooltipEl.createDiv({ text: line });
        this.tooltipEl.addClass('is-visible');
        this.positionTooltip();
    }

    private positionTooltip(): void {
        if (!this.tooltipEl) return;
        const pad = 14;
        const view = this.contentEl.ownerDocument.defaultView ?? window;
        const rect = this.tooltipEl.getBoundingClientRect();
        let x = this.pointer.x + pad;
        let y = this.pointer.y + pad;
        if (x + rect.width > view.innerWidth - 8) x = Math.max(8, this.pointer.x - rect.width - pad);
        if (y + rect.height > view.innerHeight - 8) y = Math.max(8, this.pointer.y - rect.height - pad);
        this.tooltipEl.setCssStyles({ left: `${Math.round(x)}px`, top: `${Math.round(y)}px` });
    }

    private removeTooltipEl(): void {
        if (this.tooltipEl) {
            this.tooltipEl.remove();
            this.tooltipEl = null;
        }
    }

    private poolTooltip(block: PoolBlock, settings: Settings): string[] {
        const lines: string[] = [block.title === 'Untitled' ? tt('Untitled') : block.title, quadrantLabel(block.quadrant)];
        lines.push(ttf('Remaining {time}', { time: formatShortDuration(block.remainingSec) }));
        if (block.doneSec >= 1) {
            lines.push(ttf('Shadow: {done} done, {left} left', {
                done: formatShortDuration(block.doneSec),
                left: formatShortDuration(block.remainingSec),
            }));
        }
        if (block.noteLink) lines.push(ttf('Linked note: {link}', { link: block.noteLink }));
        const score = (block.remainingSec / 60) * (settings.scores[block.quadrant] ?? 0);
        lines.push(ttf('Potential score +{score}', { score: score.toFixed(1) }));
        return lines;
    }

    private towerTooltip(blockArg: TowerBlock, settings: Settings): string[] {
        // Always recompute from current state at hover time so timers are never stale.
        const now = Date.now();
        const liveBlock = this.plugin.state.tower.find((item) => item.id === blockArg.id) ?? blockArg;
        const schedule = computeSchedule(this.plugin.state.tower, now);
        const isBreak = liveBlock.kind !== 'focus';
        const timing = schedule.timings[liveBlock.id];
        const lines: string[] = [];
        if (liveBlock.openEnded && liveBlock.status === 'current') {
            if (liveBlock.parallelWatchId) {
                lines.push(blockLabel(liveBlock));
                if (schedule.current) lines.push(ttf('Elapsed {time}', { time: formatTimer(schedule.current.elapsedSec) }));
                lines.push(tt('Parallel handling — returns to the urgent task when done'));
                return lines;
            }
            lines.push(tt('Urgent placeholder'));
            if (schedule.current) lines.push(ttf('Elapsed {time}', { time: formatTimer(schedule.current.elapsedSec) }));
            lines.push(tt('Open-ended urgent timing — finish and classify'));
            return lines;
        }
        if (liveBlock.pendingClassify) {
            lines.push(tt('Pending classification'));
            lines.push(ttf('Actual {duration}', { duration: formatShortDuration(liveBlock.actualSec ?? 0) }));
            if (liveBlock.startedAt !== undefined && liveBlock.endedAt !== undefined) {
                lines.push(clockRangeText(liveBlock.startedAt, liveBlock.endedAt));
            }
            lines.push(tt('Double-click to fill title and category'));
            return lines;
        }
        if (liveBlock.daily) {
            lines.push(blockLabel(liveBlock));
            lines.push(tt('Daily'));
            lines.push(ttf('Actual {duration}', { duration: formatShortDuration(liveBlock.actualSec ?? 0) }));
            if (liveBlock.startedAt !== undefined && liveBlock.endedAt !== undefined) {
                lines.push(clockRangeText(liveBlock.startedAt, liveBlock.endedAt));
            }
            lines.push(tt('Included in the automatic daily bucket'));
            return lines;
        }
        if (isBreak) {
            lines.push(liveBlock.kind === 'shortBreak' ? tt('Short break') : tt('Long break'));
        } else {
            lines.push(liveBlock.title === 'Untitled' ? tt('Untitled') : liveBlock.title);
            lines.push(quadrantLabel(quadrantOf(liveBlock)));
            if (liveBlock.parallel) lines.push(tt('Parallel'));
        }
        if (liveBlock.status === 'done') {
            lines.push(ttf('Actual {duration}', { duration: formatShortDuration(liveBlock.actualSec ?? 0) }));
            if (liveBlock.startedAt !== undefined && liveBlock.endedAt !== undefined) {
                lines.push(clockRangeText(liveBlock.startedAt, liveBlock.endedAt));
            }
            if (!isBreak) {
                lines.push(ttf('Weight {weight}', { weight: effectiveBlockWeight(liveBlock, settings).toFixed(2) }));
                const score = ((liveBlock.actualSec ?? 0) / 60) * effectiveBlockWeight(liveBlock, settings);
                lines.push(ttf('Score contribution +{score}', { score: score.toFixed(1) }));
            }
        } else if (liveBlock.status === 'current' && schedule.current) {
            lines.push(`${formatTimer(schedule.current.elapsedSec)} / ${formatTimer(schedule.current.plannedSec)}`);
            if (schedule.current.overtimeSec > 0) {
                lines.push(ttf('Overtime {time}', { time: formatTimer(schedule.current.overtimeSec) }));
            } else {
                lines.push(ttf('Remaining {time}', { time: formatTimer(schedule.current.remainingSec) }));
            }
            if (!isBreak) {
                lines.push(ttf('Weight {weight}', { weight: effectiveBlockWeight(liveBlock, settings).toFixed(2) }));
                const score = (liveBlock.plannedSec / 60) * effectiveBlockWeight(liveBlock, settings);
                lines.push(ttf('Potential score +{score}', { score: score.toFixed(1) }));
            }
        } else {
            lines.push(ttf('Planned {duration}', { duration: formatShortDuration(liveBlock.plannedSec) }));
            if ((liveBlock.doneSec ?? 0) >= 1) {
                lines.push(ttf('Shadow: {done} done, {left} left', {
                    done: formatShortDuration(liveBlock.doneSec ?? 0),
                    left: formatShortDuration(liveBlock.plannedSec),
                }));
            }
            if (timing) {
                lines.push(ttf('Estimated {start} – {end}', {
                    start: formatClock(timing.start),
                    end: formatClock(timing.end),
                }));
            }
            if (!isBreak) {
                lines.push(ttf('Weight {weight}', { weight: effectiveBlockWeight(liveBlock, settings).toFixed(2) }));
                const score = (liveBlock.plannedSec / 60) * effectiveBlockWeight(liveBlock, settings);
                lines.push(ttf('Potential score +{score}', { score: score.toFixed(1) }));
            }
        }
        if (liveBlock.noteLink) lines.push(ttf('Linked note: {link}', { link: liveBlock.noteLink }));
        return lines;
    }

    // --------------------------------------------------------------- tree lines

    /**
     * Keep the normal font size on every tower block; shrink only the blocks
     * whose title or time badge would otherwise clip or crowd each other.
     * Called after render and on layout resize.
     */
    private fitTowerText(): void {
        const root = this.towerEl;
        if (!root) return;
        const steps = [1, 0.92, 0.84, 0.76, 0.68, 0.6, 0.54];
        for (const el of Array.from(root.querySelectorAll<HTMLElement>('.ft-block'))) {
            const row = el.querySelector<HTMLElement>('.ft-block-row');
            if (!row) continue;
            const badge = el.querySelector<HTMLElement>('.ft-block-badge');
            const layout = (): boolean => {
                const pad = parseFloat(getComputedStyle(el).paddingLeft) || 0;
                const bounds = el.getBoundingClientRect();
                if (badge) {
                    // Measure the time capsule itself, not just the badge box:
                    // the badge is capped at 100% width while the pill can overflow it.
                    const capsule = badge.querySelector<HTMLElement>('.ft-time-pill') ?? badge;
                    const b = capsule.getBoundingClientRect();
                    if (b.left < bounds.left + pad - 0.5 || b.right > bounds.right - pad + 0.5) return false;
                }
                return true;
            };
            for (const step of steps) {
                el.style.setProperty('--ft-fit', String(step));
                if (layout()) break;
            }
        }
    }

    private observeLayout(body: HTMLElement): void {
        this.resizeObserver?.disconnect();
        const observer = new ResizeObserver(() => {
            const compact = this.contentEl.clientWidth > 0 && this.contentEl.clientWidth <= 620;
            if (this.resizeCompact !== null && compact !== this.resizeCompact) {
                this.render();
                return;
            }
            if (this.lineFrame !== null) this.win().cancelAnimationFrame(this.lineFrame);
            this.lineFrame = this.win().requestAnimationFrame(() => {
                this.lineFrame = null;
                this.fitTowerText();
                this.drawTreeLines();
            });
        });
        observer.observe(body);
        this.resizeObserver = observer;
    }

    private scheduleTreeLines(): void {
        if (this.treeLineFrame !== null) return;
        this.treeLineFrame = this.win().requestAnimationFrame(() => {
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
        this.poolDrop = null;
        this.contentEl.removeClass('is-dragging-active');
        this.insertLineEl?.removeClass('is-visible');
        this.gapPreviewEl?.removeClass('is-visible');
        for (const el of Array.from(this.contentEl.querySelectorAll<HTMLElement>('.is-drop-target, .is-drop-before, .is-drop-after'))) {
            el.removeClass('is-drop-target');
            el.removeClass('is-drop-before');
            el.removeClass('is-drop-after');
        }
    }

    /** Exposed for tests: selected block id. */
    getSelectedId(): string | null {
        return this.selectedId;
    }
}
