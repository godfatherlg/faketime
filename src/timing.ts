import { QUADRANTS, type PoolBlock, type Quadrant, type Settings, type TowerBlock } from './types';

/** Weight-ordered palette: Q1 most positive/vivid → daily neutral → Q4 negative. */
export const DEFAULT_COLORS: Record<Quadrant, string> = {
    q1: '#16a34a',
    q2: '#22a6a0',
    q3: '#e0a33e',
    q4: '#b25b6b',
};

export const DEFAULT_STANDARD_HOURS = 8;
/** Neutral gray-blue at weight 0.3: everyday / break / unrecorded time. */
export const REST_COLOR = '#8c9ba8';
export const BREAK_COLOR = REST_COLOR;
export const DAILY_COLOR = REST_COLOR;
export const URGENT_COLOR = '#b45309';
export const DEFAULT_DAILY_SCORE = 0.3;
export const OVERTIME_PROMPT_THRESHOLD_SEC = 60;

/** Default midpoint weights for the five equal 0.20 bands. */
export const DEFAULT_SCORES: Record<Quadrant, number> = {
    q1: 0.9,
    q2: 0.7,
    q3: 0.5,
    q4: 0.1,
};

export interface WeightBand {
    min: number;
    max: number;
    default: number;
}

export const TASK_WEIGHT_BANDS: Record<Quadrant, WeightBand> = {
    q1: { min: 0.81, max: 1.0, default: 0.9 },
    q2: { min: 0.61, max: 0.8, default: 0.7 },
    q3: { min: 0.41, max: 0.6, default: 0.5 },
    q4: { min: 0.0, max: 0.2, default: 0.1 },
};

/** Reserved score band for the fifth Daily category; task cards may not use it. */
export const DAILY_WEIGHT_BAND: WeightBand = { min: 0.21, max: 0.4, default: 0.3 };

function roundWeight(value: number): number {
    return Math.round(value * 100) / 100;
}

export function isTaskWeight(value: unknown): value is number {
    if (typeof value !== 'number' || !Number.isFinite(value)) return false;
    const w = roundWeight(value);
    return w >= 0 && w <= 1;
}

export function weightToQuadrant(value: number): Quadrant | null {
    if (!isTaskWeight(value)) return null;
    const w = roundWeight(value);
    if (w >= 0.81) return 'q1';
    if (w >= 0.61) return 'q2';
    if (w >= 0.41) return 'q3';
    return 'q4';
}

export function defaultWeightFor(settings: Settings, quadrant: Quadrant): number {
    const fromSettings = settings.scores[quadrant];
    if (isTaskWeight(fromSettings) && weightToQuadrant(fromSettings) === quadrant) return roundWeight(fromSettings);
    return TASK_WEIGHT_BANDS[quadrant].default;
}

export function effectiveBlockWeight(block: Pick<TowerBlock, 'weight' | 'quadrant'>, settings: Settings): number {
    // Always honour an explicit weight, even if it falls outside the block's
    // quadrant band — users can freely correct a mistyped weight later.
    if (isTaskWeight(block.weight)) return roundWeight(block.weight);
    const quadrant = block.quadrant ?? 'q1';
    return defaultWeightFor(settings, quadrant);
}

/** Mix a quadrant theme color toward white for lower weights (higher = deeper/more saturated). */
export function weightTintColor(baseColor: string, weight: number): string {
    const match = /^#?([0-9a-f]{6})$/i.exec(baseColor);
    if (!match) return baseColor;
    const w = Math.min(1, Math.max(0, Number.isFinite(weight) ? weight : 0));
    const factor = 0.25 + 0.75 * w;
    const raw = match[1];
    const out = [0, 2, 4].map((i) => {
        const channel = parseInt(raw.slice(i, i + 2), 16);
        const mixed = Math.round(255 + (channel - 255) * factor);
        return mixed.toString(16).padStart(2, '0');
    });
    return `#${out.join('')}`;
}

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
const SHORT_MONTHS_EN = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const SHORT_WEEKDAYS_EN = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
const WEEKDAYS_ZH = ['周日', '周一', '周二', '周三', '周四', '周五', '周六'];

/** Localized compact day label such as `12月24日 周四` or `Dec 24, Thu` (no moment dependency). */
export function formatDayLabel(key: string, chinese: boolean): string {
    const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(key);
    if (!match) return key;
    const year = Number(match[1]);
    const month = Number(match[2]);
    const day = Number(match[3]);
    const date = new Date(year, month - 1, day, 12, 0, 0, 0);
    const valid = date.getFullYear() === year && date.getMonth() === month - 1 && date.getDate() === day;
    const weekday = date.getDay();
    if (!valid) return `${month}/${day}`;
    return chinese
        ? `${month}月${day}日 ${WEEKDAYS_ZH[weekday]}`
        : `${SHORT_MONTHS_EN[month - 1]} ${day}, ${SHORT_WEEKDAYS_EN[weekday]}`;
}

export function formatShortDuration(sec: number): string {
    const safe = Number.isFinite(sec) ? Math.max(0, sec) : 0;
    const roundedSeconds = Math.round(safe);
    if (roundedSeconds < 60) return `${roundedSeconds}s`;
    const totalMinutes = Math.round(safe / 60);
    if (totalMinutes < 60) return `${totalMinutes}m`;
    const hours = Math.floor(totalMinutes / 60);
    const minutes = totalMinutes % 60;
    return minutes === 0 ? `${hours}h` : `${hours}h${minutes}m`;
}

/** Countdown text: `mm:ss`, or `h:mm:ss` past one hour. */
export function formatTimer(sec: number): string {
    const total = Number.isFinite(sec) ? Math.max(0, Math.floor(sec)) : 0;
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

function relativeLuminance(rgb: [number, number, number]): number {
    const channel = (value: number): number => {
        const c = value / 255;
        return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
    };
    return 0.2126 * channel(rgb[0]) + 0.7152 * channel(rgb[1]) + 0.0722 * channel(rgb[2]);
}

/** Readable foreground color chosen by WCAG contrast ratio (dark vs white). */
export function contrastTextColor(hex: string): string {
    const rgb = parseHexColor(hex);
    if (!rgb) return 'var(--text-on-accent)';
    const lum = relativeLuminance(rgb);
    const darkLum = relativeLuminance([31, 35, 40]);
    const contrastWhite = 1.05 / (lum + 0.05);
    const contrastDark = (lum + 0.05) / (darkLum + 0.05);
    return contrastDark >= contrastWhite ? '#1f2328' : '#ffffff';
}

/** Largest-remainder percentage rounding so displayed parts sum to exactly 100. */
export function percentageBreakdown(values: number[]): number[] {
    const cleaned = values.map((value) => (Number.isFinite(value) && value > 0 ? value : 0));
    const total = cleaned.reduce((sum, value) => sum + value, 0);
    if (total <= 0) return cleaned.map(() => 0);
    const exact = cleaned.map((value) => (value / total) * 100);
    const floors = exact.map((value) => Math.floor(value));
    let remainder = 100 - floors.reduce((sum, value) => sum + value, 0);
    const order = exact
        .map((value, index) => ({ index, frac: value - Math.floor(value) }))
        .sort((a, b) => b.frac - a.frac || a.index - b.index);
    for (let i = 0; i < order.length && remainder > 0; i++, remainder--) {
        floors[order[i].index]++;
    }
    return floors;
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

/**
 * Diverging day color driven by score-weighted positivity relative to the daily
 * weight: high-weight work pulls toward Q1's vivid positive color, low-weight
 * Q4 work pulls toward its negative color. Unlike RGB averaging of complementary
 * colors (red + green → gray), this keeps the mixed color meaningful.
 */
export function mixDayColor(
    quadrantWeight: Record<Quadrant, number>,
    settings: Settings,
): string | null {
    const daily = settings.dailyScore ?? DEFAULT_DAILY_SCORE;
    const scores = QUADRANTS.map((q) => settings.scores[q] ?? DEFAULT_SCORES[q]);
    const posSpan = Math.max(0.05, Math.max(...scores) - daily);
    const negSpan = Math.max(0.05, daily - Math.min(...scores));
    let signed = 0;
    let total = 0;
    for (const q of QUADRANTS) {
        const weight = quadrantWeight[q];
        if (!(weight > 0)) continue;
        const score = settings.scores[q] ?? DEFAULT_SCORES[q];
        const deviation = score >= daily
            ? (score - daily) / posSpan
            : (score - daily) / negSpan;
        signed += weight * deviation;
        total += weight;
    }
    if (total <= 0) return null;
    const index = Math.max(-1, Math.min(1, signed / total));
    const neutral = parseHexColor(DAILY_COLOR) ?? [140, 155, 168];
    const positive = parseHexColor(settings.colors.q1 ?? DEFAULT_COLORS.q1) ?? [22, 163, 74];
    const mid = parseHexColor(settings.colors.q2 ?? DEFAULT_COLORS.q2) ?? [34, 166, 160];
    const negative = parseHexColor(settings.colors.q4 ?? DEFAULT_COLORS.q4) ?? [178, 91, 107];
    const lerp = (a: [number, number, number], b: [number, number, number], t: number): [number, number, number] =>
        [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, a[2] + (b[2] - a[2]) * t];
    const rgb = index >= 0
        ? (index <= 0.5 ? lerp(neutral, mid, index * 2) : lerp(mid, positive, (index - 0.5) * 2))
        : lerp(neutral, negative, -index);
    return toHexColor(rgb);
}

export interface DaySummary {
    focusSec: number;
    breakSec: number;
    /** Task-weighted score only (excludes the fifth daily bucket). */
    taskScore: number;
    /** Fifth daily bucket seconds: elapsed day time not classified as a task. */
    dailySec: number;
    /** Weighted score contribution of the fifth daily bucket. */
    dailyScore: number;
    /** Total score including the fifth daily bucket. */
    score: number;
    quadrantSec: Record<Quadrant, number>;
    /** Weighted minutes per quadrant, the color-mix weights. */
    quadrantWeight: Record<Quadrant, number>;
    mixedColor: string | null;
}

function emptyQuadrantRecord(): Record<Quadrant, number> {
    return { q1: 0, q2: 0, q3: 0, q4: 0 };
}

function finalizeSummary(
    quadrantSec: Record<Quadrant, number>,
    quadrantWeight: Record<Quadrant, number>,
    taskScore: number,
    focusSec: number,
    breakSec: number,
    elapsedSec: number | undefined,
    settings: Settings,
): DaySummary {
    const dailySec = typeof elapsedSec === 'number' && Number.isFinite(elapsedSec)
        ? Math.max(0, elapsedSec - focusSec)
        : 0;
    const dailyWeight = settings.dailyScore ?? DEFAULT_DAILY_SCORE;
    const dailyScore = (dailySec / 60) * dailyWeight;
    const score = taskScore + dailyScore;
    // Intentionally completed Q1–Q4 tasks only: Daily/unrecorded time never dilutes the mixed color.
    return {
        focusSec,
        breakSec,
        taskScore,
        dailySec,
        dailyScore,
        score,
        quadrantSec: { ...quadrantSec },
        quadrantWeight: { ...quadrantWeight },
        mixedColor: mixDayColor(quadrantWeight, settings),
    };
}

function buildSummary(
    quadrantSec: Record<Quadrant, number>,
    focusSec: number,
    breakSec: number,
    elapsedSec: number | undefined,
    settings: Settings,
): DaySummary {
    const quadrantWeight = emptyQuadrantRecord();
    for (const q of QUADRANTS) {
        const score = settings.scores[q] ?? 0;
        quadrantWeight[q] = (Math.max(0, quadrantSec[q]) / 60) * score;
    }
    const taskScore = QUADRANTS.reduce((sum, q) => sum + quadrantWeight[q], 0);
    return finalizeSummary(quadrantSec, quadrantWeight, taskScore, focusSec, breakSec, elapsedSec, settings);
}

/**
 * Completed blocks only: running/planned time never changes the day's score or
 * blended color. When `elapsedSec` is supplied, all elapsed time not assigned
 * to task quadrants automatically becomes the fifth "daily" bucket.
 */
export function summarizeDoneBlocks(blocks: TowerBlock[], settings: Settings, elapsedSec?: number): DaySummary {
    const quadrantSec = emptyQuadrantRecord();
    const quadrantWeight = emptyQuadrantRecord();
    let focusSec = 0;
    let breakSec = 0;
    let taskScore = 0;
    for (const block of blocks) {
        if (block.status !== 'done') continue;
        const actual = Math.max(0, block.actualSec ?? 0);
        if (block.kind !== 'focus') {
            breakSec += actual;
            continue;
        }
        if (block.pendingClassify || block.daily) continue;
        const quadrant = block.quadrant ?? 'q1';
        focusSec += actual;
        quadrantSec[quadrant] += actual;
        const weightedMinutes = (actual / 60) * effectiveBlockWeight(block, settings);
        quadrantWeight[quadrant] += weightedMinutes;
        taskScore += weightedMinutes;
    }
    return finalizeSummary(quadrantSec, quadrantWeight, taskScore, focusSec, breakSec, elapsedSec, settings);
}

/** Recompute a stored/pruned day summary from its aggregate fields (full 24h day). */
export function summarizeRecordTotals(
    record: { focusSec: number; breakSec: number; quadrantSec: Record<Quadrant, number> },
    settings: Settings,
): DaySummary {
    return buildSummary(record.quadrantSec, Math.max(0, record.focusSec), Math.max(0, record.breakSec), 86400, settings);
}

/** Seconds elapsed since local midnight for the given timestamp. */
export function elapsedDaySec(now: number): number {
    const start = new Date(now);
    start.setHours(0, 0, 0, 0);
    return Math.max(0, Math.min(86400, (now - start.getTime()) / 1000));
}

/**
 * Standard 24-hour target: `standardHours` of important-not-urgent work at the
 * q2 weight plus the remaining hours of the day at the daily bucket weight.
 */
export function standardTargetScore(settings: Settings): number {
    const q2 = settings.scores.q2 ?? DEFAULT_SCORES.q2;
    const hours = settings.standardHours > 0 ? settings.standardHours : DEFAULT_STANDARD_HOURS;
    const dailyWeight = settings.dailyScore ?? DEFAULT_DAILY_SCORE;
    return hours * 60 * q2 + Math.max(0, 24 - hours) * 60 * dailyWeight;
}

export interface OvertimeDurationInfo {
    plannedSec: number;
    elapsedSec: number;
    maxMinutes: number;
}

/** Return overtime duration prompt info once a block is at least 1 minute over plan. */
export function overtimeDurationInfo(block: TowerBlock, now: number): OvertimeDurationInfo | null {
    if (block.status !== 'current' || block.openEnded) return null;
    const elapsedSec = currentElapsedSec(block, now);
    const plannedSec = Math.max(0, block.plannedSec);
    if (elapsedSec - plannedSec < OVERTIME_PROMPT_THRESHOLD_SEC) return null;
    return {
        plannedSec,
        elapsedSec,
        maxMinutes: Math.max(1, Math.floor(elapsedSec / 60)),
    };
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
        if (currentBlock.openEnded) {
            // Derive the real start from elapsed time rather than runningSince:
            // a plugin reload resets runningSince to "now", which would collapse
            // the open-ended segment to zero width and leave a blank gap.
            const start = now - elapsedSec * 1000;
            timings[currentBlock.id] = { start, end: now };
            current = {
                block: currentBlock,
                elapsedSec,
                plannedSec: 0,
                remainingSec: 0,
                overtimeSec: 0,
                progress: 0,
            };
            cursor = now;
        } else {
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
