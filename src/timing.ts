import { QUADRANTS, type PoolBlock, type Quadrant, type Settings, type TowerBlock } from './types';

export const DEFAULT_COLORS: Record<Quadrant, string> = {
    q1: '#d64545',
    q2: '#e09a3e',
    q3: '#7b7fd4',
    q4: '#8c9ba8',
};

/** Score per focused minute: important+urgent 1.0, important 0.9, urgent 0.4, neither 0.1. */
export const DEFAULT_SCORES: Record<Quadrant, number> = {
    q1: 1.0,
    q2: 0.9,
    q3: 0.4,
    q4: 0.1,
};

const pad2 = (value: number): string => String(value).padStart(2, '0');

/** Local calendar day, `YYYY-MM-DD`, used as the history key. */
export function dateKey(now: number | Date): string {
    const date = typeof now === 'number' ? new Date(now) : now;
    return `${date.getFullYear()}-${pad2(date.getMonth() + 1)}-${pad2(date.getDate())}`;
}

/** Local `HH:MM` clock text for a timestamp. */
export function formatClock(ms: number): string {
    const date = new Date(ms);
    return `${pad2(date.getHours())}:${pad2(date.getMinutes())}`;
}

/** `14:05` style range helper. */
export function formatClockRange(start: number, end: number): string {
    return `${formatClock(start)}–${formatClock(end)}`;
}

/** Short human duration for labels: `45s`, `25m`, `1h20m`. */
export function formatShortDuration(sec: number): string {
    const safe = Math.max(0, sec);
    if (safe < 60) return `${Math.round(safe)}s`;
    const totalMinutes = Math.round(safe / 60);
    if (totalMinutes < 60) return `${totalMinutes}m`;
    const hours = Math.floor(totalMinutes / 60);
    const minutes = totalMinutes % 60;
    return minutes === 0 ? `${hours}h` : `${hours}h${minutes}m`;
}

/** Countdown text: `mm:ss`, or `h:mm:ss` past one hour. */
export function formatTimer(sec: number): string {
    const total = Math.max(0, Math.floor(sec));
    const hours = Math.floor(total / 3600);
    const minutes = Math.floor((total % 3600) / 60);
    const seconds = total % 60;
    return hours > 0
        ? `${hours}:${pad2(minutes)}:${pad2(seconds)}`
        : `${pad2(minutes)}:${pad2(seconds)}`;
}

export function parseHexColor(hex: string): [number, number, number] | null {
    const value = hex.trim();
    const short = /^#?([0-9a-f])([0-9a-f])([0-9a-f])$/i.exec(value);
    if (short) {
        return [
            parseInt(short[1] + short[1], 16),
            parseInt(short[2] + short[2], 16),
            parseInt(short[3] + short[3], 16),
        ];
    }
    const full = /^#?([0-9a-f]{2})([0-9a-f]{2})([0-9a-f]{2})$/i.exec(value);
    if (!full) return null;
    return [
        parseInt(full[1], 16),
        parseInt(full[2], 16),
        parseInt(full[3], 16),
    ];
}

export function toHexColor(rgb: [number, number, number]): string {
    return `#${rgb.map((part) => Math.min(255, Math.max(0, Math.round(part))).toString(16).padStart(2, '0')).join('')}`;
}

/** Convert `#rrggbb`/`#rgb` into `rgba(...)` for tinted backgrounds. */
export function hexToRgba(hex: string, alpha: number): string {
    const rgb = parseHexColor(hex);
    if (!rgb) return hex;
    const a = Math.min(1, Math.max(0, alpha));
    return `rgba(${rgb[0]}, ${rgb[1]}, ${rgb[2]}, ${a})`;
}

/** Readable foreground color (dark or light) for a background hex. */
export function contrastTextColor(hex: string): string {
    const rgb = parseHexColor(hex);
    if (!rgb) return 'var(--text-on-accent)';
    const luminance = (0.299 * rgb[0] + 0.587 * rgb[1] + 0.114 * rgb[2]) / 255;
    return luminance > 0.62 ? '#1f2328' : '#ffffff';
}

/** Weighted RGB blend. Returns null when there is no weight. */
export function mixColors(entries: Array<{ color: string; weight: number }>): string | null {
    let total = 0;
    let r = 0;
    let g = 0;
    let b = 0;
    for (const entry of entries) {
        if (!(entry.weight > 0)) continue;
        const rgb = parseHexColor(entry.color);
        if (!rgb) continue;
        total += entry.weight;
        r += rgb[0] * entry.weight;
        g += rgb[1] * entry.weight;
        b += rgb[2] * entry.weight;
    }
    if (total <= 0) return null;
    return toHexColor([r / total, g / total, b / total]);
}

export interface DaySummary {
    focusSec: number;
    breakSec: number;
    /** Weighted meaningful minutes: sum(actual minutes * quadrant score). */
    score: number;
    quadrantSec: Record<Quadrant, number>;
    /** Weighted minutes per quadrant, the color-mix weights. */
    quadrantWeight: Record<Quadrant, number>;
    mixedColor: string | null;
}

function emptyQuadrantRecord(): Record<Quadrant, number> {
    return { q1: 0, q2: 0, q3: 0, q4: 0 };
}

/** Effective score per minute for a block: gap ratings can override the quadrant score. */
export function blockScore(block: TowerBlock, settings: Settings): number {
    if (typeof block.scoreOverride === 'number' && Number.isFinite(block.scoreOverride)) {
        return Math.max(0, Math.min(5, block.scoreOverride));
    }
    const quadrant = block.quadrant ?? 'q1';
    return settings.scores[quadrant] ?? 0;
}

/**
 * Completed blocks only: running/planned time never changes the day's score or
 * blended color, so ticking the clock every second costs nothing here.
 */
export function summarizeDoneBlocks(blocks: TowerBlock[], settings: Settings): DaySummary {
    const quadrantSec = emptyQuadrantRecord();
    const quadrantWeight = emptyQuadrantRecord();
    let focusSec = 0;
    let breakSec = 0;
    for (const block of blocks) {
        if (block.status !== 'done') continue;
        const actual = Math.max(0, block.actualSec ?? 0);
        if (block.kind !== 'focus') {
            breakSec += actual;
            continue;
        }
        const quadrant = block.quadrant ?? 'q1';
        const score = blockScore(block, settings);
        focusSec += actual;
        quadrantSec[quadrant] += actual;
        quadrantWeight[quadrant] += (actual / 60) * score;
    }
    const score = QUADRANTS.reduce((sum, q) => sum + quadrantWeight[q], 0);
    const entries = QUADRANTS
        .filter((q) => quadrantWeight[q] > 0)
        .map((q) => ({ color: settings.colors[q] ?? DEFAULT_COLORS[q], weight: quadrantWeight[q] }));
    return {
        focusSec,
        breakSec,
        score,
        quadrantSec,
        quadrantWeight,
        mixedColor: mixColors(entries),
    };
}

/**
 * Standard daily height for comparison: `standardHours` of important but not
 * urgent work (the typical "8-hour workday" quadrant).
 */
export function standardTargetScore(settings: Settings): number {
    const q2 = settings.scores.q2 ?? DEFAULT_SCORES.q2;
    const hours = settings.standardHours > 0 ? settings.standardHours : 8;
    return hours * 60 * q2;
}

export interface BlockTiming {
    start: number;
    end: number;
}

export interface CurrentTiming {
    block: TowerBlock;
    elapsedSec: number;
    plannedSec: number;
    remainingSec: number;
    overtimeSec: number;
    progress: number;
}

export interface PlannedTiming {
    block: TowerBlock;
    start: number;
    end: number;
    index: number;
}

export interface Schedule {
    current: CurrentTiming | null;
    planned: PlannedTiming[];
    timings: Record<string, BlockTiming>;
    /** Estimated finish time of the whole tower (current + planned). */
    finishAt: number | null;
    /** Remaining current time + all planned durations, in seconds. */
    totalRemainingSec: number;
}

/** Seconds a current block has been running, including banked time. */
export function currentElapsedSec(block: TowerBlock, now: number): number {
    const banked = Math.max(0, block.elapsedSec ?? 0);
    const runningSince = block.runningSince ?? now;
    return banked + Math.max(0, (now - runningSince) / 1000);
}

/**
 * Projected clock times for every block on the tower.
 *
 * Future blocks are chained from "now": the running block's remaining time
 * comes first, then each reserved block in tower order. Nothing is persisted,
 * so every change (inserting a break, pausing, reordering) updates the finish
 * time immediately.
 */
export function computeSchedule(tower: TowerBlock[], now: number): Schedule {
    const timings: Record<string, BlockTiming> = {};
    let current: CurrentTiming | null = null;
    const planned: PlannedTiming[] = [];

    for (const block of tower) {
        if (block.status === 'done') {
            const end = block.endedAt ?? now;
            const start = block.startedAt ?? end;
            timings[block.id] = { start, end };
        }
    }

    let cursor = now;
    let totalRemainingSec = 0;

    const currentBlock = tower.find((block) => block.status === 'current');
    if (currentBlock) {
        const elapsedSec = currentElapsedSec(currentBlock, now);
        const plannedSec = Math.max(0, currentBlock.plannedSec);
        const remainingSec = Math.max(0, plannedSec - elapsedSec);
        const overtimeSec = Math.max(0, elapsedSec - plannedSec);
        const start = now - elapsedSec * 1000;
        const end = remainingSec > 0 ? now + remainingSec * 1000 : now;
        timings[currentBlock.id] = { start, end };
        current = {
            block: currentBlock,
            elapsedSec,
            plannedSec,
            remainingSec,
            overtimeSec,
            progress: plannedSec > 0 ? Math.min(1, elapsedSec / plannedSec) : 1,
        };
        cursor = now + remainingSec * 1000;
        totalRemainingSec += remainingSec;
    }

    let index = 0;
    for (const block of tower) {
        if (block.status !== 'planned') continue;
        const durationSec = Math.max(0, block.plannedSec);
        const start = cursor;
        const end = start + durationSec * 1000;
        timings[block.id] = { start, end };
        planned.push({ block, start, end, index });
        cursor = end;
        totalRemainingSec += durationSec;
        index++;
    }

    const finishAt = current || planned.length > 0 ? cursor : null;
    return { current, planned, timings, finishAt, totalRemainingSec };
}

/** Shadow proportion for a paused/resumed task block. */
export function doneShadowRatio(doneSec: number, remainingSec: number): number {
    const total = Math.max(0, doneSec) + Math.max(0, remainingSec);
    if (total <= 0) return 0;
    return Math.min(1, Math.max(0, doneSec / total));
}

export type PoolShadow = { ratio: number; doneSec: number; remainingSec: number };

export function poolShadow(block: PoolBlock): PoolShadow {
    return {
        ratio: doneShadowRatio(block.doneSec, block.remainingSec),
        doneSec: block.doneSec,
        remainingSec: block.remainingSec,
    };
}
