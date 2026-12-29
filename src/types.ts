export type Quadrant = 'q1' | 'q2' | 'q3' | 'q4';
export type BlockKind = 'focus' | 'shortBreak' | 'longBreak';
export type TowerStatus = 'done' | 'current' | 'planned';

export const QUADRANTS: Quadrant[] = ['q1', 'q2', 'q3', 'q4'];

export interface PresetBlock {
    id: string;
    title: string;
    minutes: number;
    /** The quadrant this reusable block belongs to. */
    quadrant: Quadrant;
    /** Optional custom task weight (0–1); also determines the quadrant. */
    weight?: number;
    /** Q4 addictive block: forces an interruption of any main task, never parallel. */
    addictive?: boolean;
}

/** An unscheduled block waiting in one of the four quadrants. */
export interface PoolBlock {
    id: string;
    title: string;
    quadrant: Quadrant;
    /** Estimated time still left to do. */
    remainingSec: number;
    /** Actual time already spent on this task in earlier paused segments. */
    doneSec: number;
    /** Optional custom task weight (0–1); also determines the quadrant. */
    weight?: number;
    /** Q4 addictive block: forces an interruption of any main task, never parallel. */
    addictive?: boolean;
    /** Shared origin id: preset-derived cards and split continuations keep the same sourceId. */
    sourceId?: string;
    /** Task chain identity kept across pause/resume. */
    chainId?: string;
    /** Optional vault note link opened by the task's link button. */
    noteLink?: string;
    /** Base name of the preset-numbered series this block belongs to (today only). */
    presetSeries?: string;
    /** Immutable creation rank used to order items when compacting numbers. */
    seriesOrder?: number;
}

export interface CarryOverItem {
    id: string;
    title: string;
    quadrant: Quadrant;
    remainingSec: number;
    doneSec: number;
    weight?: number;
    sourceId?: string;
    noteLink?: string;
    presetSeries?: string;
    seriesOrder?: number;
}

export interface CarryOverOffer {
    /** The day the unfinished items came from. */
    date: string;
    items: CarryOverItem[];
}

/**
 * A block on the main tower.
 *
 * Invariant: `tower` is ordered bottom (earliest) to top (latest) and is always
 * `done*`, optional `current`, `planned*`.
 */
export interface TowerBlock {
    id: string;
    title: string;
    kind: BlockKind;
    quadrant?: Quadrant;
    plannedSec: number;
    /** Focus blocks resumed after a pause remember the earlier done seconds. */
    doneSec?: number;
    status: TowerStatus;
    /** Done blocks: actual seconds spent. */
    actualSec?: number;
    /** Done blocks: wall-clock boundaries used for hover details. */
    startedAt?: number;
    endedAt?: number;
    /** Current block: seconds already banked before `runningSince`. */
    elapsedSec?: number;
    /** Current block: epoch ms when the running clock last started. */
    runningSince?: number;
    /** Open-ended urgent placeholder: no planned target, stopwatch counts up. */
    openEnded?: boolean;
    /** Done urgent placeholder waiting for the user to fill title + category. */
    pendingClassify?: boolean;
    /** Done block classified into the fifth "daily" bucket (not a quadrant task). */
    daily?: boolean;
    /** Current parallel handling segment linked to a ParallelWatch. */
    parallelWatchId?: string;
    /** Done segment recorded from parallel handling of a watched task. */
    parallel?: boolean;
    /** Optional custom task weight (0–1); also determines the quadrant. */
    weight?: number;
    /** Shared origin id for preset-derived cards and split continuations. */
    sourceId?: string;
    /** Task chain identity kept across pause/resume. */
    chainId?: string;
    /** Main-task chain this parallel tooth belongs to. */
    parentChainId?: string;
    /** Optional vault note link carried through pool/planned/current/done. */
    noteLink?: string;
    /** Base name of the preset-numbered series this block belongs to (today only). */
    presetSeries?: string;
    /** Immutable creation rank used to order items when compacting numbers. */
    seriesOrder?: number;
    /** Id of the original block of this preset instance; pause/resume continuations share its number. */
    continuationOf?: string;
    /** Tiny done fragment merged into an adjacent full-size block (shares its name/series). */
    mergedInto?: string;
    /** Q4 addictive block: forces an interruption of any main task, never parallel. */
    addictive?: boolean;
}

export interface DayRecord {
    date: string;
    blocks: TowerBlock[];
    focusSec: number;
    breakSec: number;
    score: number;
    quadrantSec: Record<Quadrant, number>;
    mixedColor: string | null;
    /** True once old block detail arrays were trimmed to keep daily aggregates. */
    detailPruned?: boolean;
}

export type ParallelQuadrant = 'q1' | 'q2' | 'q3' | 'q4';

/** A Q2/Q3 task hung beside an eligible Q1/Q3 main task for periodic handling. */
export interface ParallelWatch {
    id: string;
    title: string;
    quadrant: ParallelQuadrant;
    noteLink?: string;
    /** Optional custom weight inherited from the watched task. */
    weight?: number;
    /** Shared origin id inherited from the watched task. */
    sourceId?: string;
    /** Estimated task seconds still left. */
    remainingSec: number;
    /** Seconds already handled (including earlier done parts). */
    handledSec: number;
    /** Number of parallel handling segments recorded. */
    handledCount: number;
    /** Active eligible ms until the next reminder while not due. */
    remainingMs: number;
    /** True once a reminder is waiting to be handled. */
    due: boolean;
    /** Active eligible ms until the next repeat sound/flash while due. */
    pulseRemainingMs: number;
    /** Last tick eligibility snapshot (for pause/resume reminders). */
    eligible?: boolean;
    /** Reminder interval captured for resets. */
    intervalMs: number;
    /** Stable parallel lane offset (0 = innermost), fixed until this watch completes. */
    lane?: number;
}

export interface FtState {
    dayKey: string;
    tower: TowerBlock[];
    pool: PoolBlock[];
    history: DayRecord[];
    /** Q2/Q3 tasks attached as periodic parallel watch items. */
    parallel: ParallelWatch[];
    /** Last heartbeat timestamp used to avoid counting sleep/downtime. */
    lastActiveAt?: number;
    /** Offer to bring yesterday's unfinished tasks back (board still resets at midnight). */
    carryOver?: CarryOverOffer;
}

export interface Settings {
    shortBreakMin: number;
    longBreakMin: number;
    defaultFocusMin: number;
    breakCooldownEnabled: boolean;
    breakCooldownMin: number;
    /** Visual-only break suggestions based on recorded focus work since the last break. */
    breakReminderEnabled: boolean;
    /** Recorded focus minutes between two break suggestions. */
    breakReminderMin: number;
    /** Every Nth break suggestion is a long-break suggestion instead of short. */
    longBreakEvery: number;
    colors: Record<Quadrant, string>;
    scores: Record<Quadrant, number>;
    statsDays: number;
    /** Standard daily meaningful height (hours of important-not-urgent work). */
    standardHours: number;
    notifyOnFlash: boolean;
    notifyOnSound: boolean;
    /** Reminder sound volume 0–100. */
    notifyVolume: number;
    /** Reminder sound tone preset. */
    notifyTone: 'bright' | 'soft';
    /** Keep the running block / now line centred while time passes. */
    autoFollowNow: boolean;
    /** Minimum minutes between automatic re-centering moves. */
    autoFollowIntervalMin: number;
    /** Clock timeline vertical scale. */
    timelineScale: 'compact' | 'standard' | 'roomy';
    /** Insert a short break automatically when a focus block completes. */
    autoBreakAfterComplete: boolean;
    /** Automatically start the first reserved block after an explicit completion. */
    autoStartNext: boolean;
    /** Minutes between parallel-watch reminders while a Q1/Q3 main task is active. */
    parallelIntervalMin: number;
    /** Play the reminder sound for parallel-watch due/pulse reminders. */
    parallelReminderSound: boolean;
    /** Score weight of the fifth "daily" bucket (automatic residual of 24h). */
    dailyScore: number;
    /** Keep a time-tower view in the right sidebar. */
    sidebarView: boolean;
    /** Default right-sidebar width (px); clicking the timer tab icon toggles to it. */
    sidebarDefaultWidth: number;
    /** Color of finished tower bricks: daily blend or per-quadrant. */
    doneColorMode: 'blend' | 'quadrant';
    /** Timeline window: around today's activity or full 24 hours. */
    timelineWindow: 'active' | 'full';
    /** Show estimated start–end clock times on not-yet-done reserved tower blocks (off by default). */
    showPlannedTimes: boolean;
    /** Completed segments shorter than this many minutes are ignored on the tower (0 = keep all). */
    minRecordMin: number;
    /** Folder for exported tower Markdown notes (empty = vault root). */
    journalFolder: string;
    /** Write the day's tower note automatically before midnight rollover. */
    journalAutoSave: boolean;
    lastSeenVersion: string;
    presets: PresetBlock[];
}

export interface PluginData {
    version: 1;
    settings: Settings;
    state: FtState;
}
