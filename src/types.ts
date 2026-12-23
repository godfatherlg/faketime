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
    /** Done block created by scoring an unrecorded gap in today's timeline. */
    isBackfill?: boolean;
    /** Optional per-block score override (0–5) for backfilled gap ratings. */
    scoreOverride?: number;
}

export interface DayRecord {
    date: string;
    blocks: TowerBlock[];
    focusSec: number;
    breakSec: number;
    score: number;
    quadrantSec: Record<Quadrant, number>;
    mixedColor: string | null;
}

export interface FtState {
    dayKey: string;
    tower: TowerBlock[];
    pool: PoolBlock[];
    history: DayRecord[];
}

export interface Settings {
    shortBreakMin: number;
    longBreakMin: number;
    defaultFocusMin: number;
    breakCooldownEnabled: boolean;
    breakCooldownMin: number;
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
    /** Keep a time-tower view in the right sidebar. */
    sidebarView: boolean;
    lastSeenVersion: string;
    presets: PresetBlock[];
}

export interface PluginData {
    version: 1;
    settings: Settings;
    state: FtState;
}
