import {
    QUADRANTS,
    type BlockKind,
    type DayRecord,
    type FtState,
    type PoolBlock,
    type PresetBlock,
    type Quadrant,
    type Settings,
    type TowerBlock,
} from './types';
import { currentElapsedSec, dateKey, summarizeDoneBlocks, type DaySummary } from './timing';

let idCounter = 0;

export function uid(prefix = 'b'): string {
    idCounter = (idCounter + 1) % 1_000_000;
    return `${prefix}-${Date.now().toString(36)}-${idCounter.toString(36)}`;
}

export function createEmptyState(now: number): FtState {
    return { dayKey: dateKey(now), tower: [], pool: [], history: [] };
}

interface SplitTower {
    done: TowerBlock[];
    current: TowerBlock | null;
    planned: TowerBlock[];
}

function splitTower(tower: TowerBlock[]): SplitTower {
    const done: TowerBlock[] = [];
    const planned: TowerBlock[] = [];
    let current: TowerBlock | null = null;
    for (const block of tower) {
        if (block.status === 'done') done.push(block);
        else if (block.status === 'current') current = block;
        else planned.push(block);
    }
    return { done, current, planned };
}

function joinTower(done: TowerBlock[], current: TowerBlock | null, planned: TowerBlock[]): TowerBlock[] {
    return current ? [...done, current, ...planned] : [...done, ...planned];
}

/** Bank the running current block's elapsed seconds at `now`, keeping it running. */
export function snapshotCurrent(state: FtState, now: number): void {
    const current = state.tower.find((block) => block.status === 'current');
    if (!current) return;
    const elapsed = currentElapsedSec(current, now);
    current.elapsedSec = elapsed;
    current.runningSince = now;
}

/** Move a pending pool block into the tower's planned (reserved) section. */
export function schedulePoolBlock(state: FtState, poolId: string, position?: number): TowerBlock | null {
    const poolIndex = state.pool.findIndex((block) => block.id === poolId);
    if (poolIndex < 0) return null;
    const [poolBlock] = state.pool.splice(poolIndex, 1);
    const { done, current, planned } = splitTower(state.tower);
    const plannedBlock: TowerBlock = {
        id: poolBlock.id,
        title: poolBlock.title,
        kind: 'focus',
        quadrant: poolBlock.quadrant,
        plannedSec: Math.max(60, poolBlock.remainingSec),
        doneSec: poolBlock.doneSec,
        status: 'planned',
    };
    const at = typeof position === 'number' && Number.isFinite(position)
        ? Math.min(planned.length, Math.max(0, Math.trunc(position)))
        : planned.length;
    planned.splice(at, 0, plannedBlock);
    state.tower = joinTower(done, current, planned);
    return plannedBlock;
}

export function addPoolBlock(
    state: FtState,
    input: { title: string; minutes: number; quadrant: Quadrant; presetId?: string },
): PoolBlock {
    const title = input.title.trim();
    const minutes = Number.isFinite(input.minutes) ? Math.min(1440, Math.max(1, Math.round(input.minutes))) : 25;
    const block: PoolBlock = {
        id: uid('p'),
        title: title || 'Untitled',
        quadrant: input.quadrant,
        remainingSec: minutes * 60,
        doneSec: 0,
    };
    state.pool.push(block);
    return block;
}

export function updatePoolBlock(
    state: FtState,
    id: string,
    patch: { title?: string; minutes?: number; quadrant?: Quadrant },
): PoolBlock | null {
    const block = state.pool.find((item) => item.id === id);
    if (!block) return null;
    if (typeof patch.title === 'string' && patch.title.trim()) block.title = patch.title.trim();
    if (typeof patch.minutes === 'number' && Number.isFinite(patch.minutes)) {
        block.remainingSec = Math.min(1440, Math.max(1, Math.round(patch.minutes))) * 60;
    }
    if (patch.quadrant && QUADRANTS.includes(patch.quadrant)) block.quadrant = patch.quadrant;
    return block;
}

export function removePoolBlock(state: FtState, id: string): boolean {
    const index = state.pool.findIndex((block) => block.id === id);
    if (index < 0) return false;
    state.pool.splice(index, 1);
    return true;
}

export interface PauseResult {
    done: TowerBlock | null;
    plannedRemainder: TowerBlock | null;
}

/**
 * Pause the running block, whether by the Pause button or by switching to
 * another event/block.
 *
 * The time already spent becomes locked done block(s) on the tower. What is
 * left of a focus task stays right on top of the tower as the first reserved
 * block (carrying the earlier done seconds, drawn as its shadow), so it is the
 * first thing to resume and nothing is dropped back into a quadrant by default.
 */
function pauseCurrentInternal(state: FtState, now: number): PauseResult {
    const { done, current, planned } = splitTower(state.tower);
    if (!current) return { done: null, plannedRemainder: null };
    const elapsedSec = currentElapsedSec(current, now);
    const priorDone = Math.max(0, current.doneSec ?? 0);
    let doneBlock: TowerBlock | null = null;
    if (elapsedSec >= 1) {
        doneBlock = {
            ...current,
            status: 'done',
            actualSec: elapsedSec,
            startedAt: now - elapsedSec * 1000,
            endedAt: now,
            elapsedSec: undefined,
            runningSince: undefined,
        };
        done.push(doneBlock);
    }

    let plannedRemainder: TowerBlock | null = null;
    if (current.kind === 'focus') {
        const remainingSec = current.plannedSec - elapsedSec;
        if (remainingSec > 0.5) {
            plannedRemainder = {
                id: uid('p'),
                title: current.title,
                kind: 'focus',
                quadrant: current.quadrant ?? 'q1',
                plannedSec: remainingSec,
                doneSec: priorDone + elapsedSec,
                status: 'planned',
            };
            planned.unshift(plannedRemainder);
        }
    }

    state.tower = joinTower(done, null, planned);
    return { done: doneBlock, plannedRemainder };
}

export function pauseCurrent(state: FtState, now: number): PauseResult {
    return pauseCurrentInternal(state, now);
}

export interface TimeGap {
    start: number;
    end: number;
    durationSec: number;
}

export interface GapRating {
    start: number;
    end: number;
    quadrant: Quadrant;
    /** 0–5; defaults to the chosen quadrant's score in the modal. */
    score: number;
}

/**
 * Find uncovered intervals of today's elapsed timeline (local midnight → now).
 * Only real elapsed blocks count: done blocks use their wall-clock boundaries
 * and a running block covers its elapsed span; planned future blocks do not
 * fill anything. Gaps shorter than `minGapSec` (default 60s) are ignored.
 */
export function findTodayGaps(state: FtState, now: number, minGapSec = 60): TimeGap[] {
    const dayStart = new Date(now);
    dayStart.setHours(0, 0, 0, 0);
    const from = dayStart.getTime();
    const to = now;
    if (to - from < minGapSec * 1000) return [];

    const intervals: Array<{ start: number; end: number }> = [];
    for (const block of state.tower) {
        let start: number | null = null;
        let end: number | null = null;
        if (block.status === 'done') {
            if (typeof block.startedAt === 'number' && typeof block.endedAt === 'number') {
                start = block.startedAt;
                end = block.endedAt;
            } else if (typeof block.endedAt === 'number' && typeof block.actualSec === 'number') {
                start = block.endedAt - block.actualSec * 1000;
                end = block.endedAt;
            } else if (typeof block.startedAt === 'number' && typeof block.actualSec === 'number') {
                start = block.startedAt;
                end = block.startedAt + block.actualSec * 1000;
            }
        } else if (block.status === 'current') {
            const elapsedSec = Math.max(0, currentElapsedSec(block, now));
            start = now - elapsedSec * 1000;
            end = now;
        }
        if (start === null || end === null || end <= start) continue;
        const clippedStart = Math.max(from, start);
        const clippedEnd = Math.min(to, end);
        if (clippedEnd > clippedStart) intervals.push({ start: clippedStart, end: clippedEnd });
    }

    intervals.sort((a, b) => a.start - b.start || a.end - b.end);
    const merged: Array<{ start: number; end: number }> = [];
    for (const interval of intervals) {
        const last = merged[merged.length - 1];
        if (last && interval.start <= last.end) {
            last.end = Math.max(last.end, interval.end);
        } else {
            merged.push({ ...interval });
        }
    }

    const minMs = Math.max(1, minGapSec) * 1000;
    const gaps: TimeGap[] = [];
    let cursor = from;
    for (const interval of merged) {
        if (interval.start - cursor >= minMs) {
            gaps.push({ start: cursor, end: interval.start, durationSec: (interval.start - cursor) / 1000 });
        }
        cursor = Math.max(cursor, interval.end);
    }
    if (to - cursor >= minMs) {
        gaps.push({ start: cursor, end: to, durationSec: (to - cursor) / 1000 });
    }
    return gaps;
}

/** Turn scored gaps into completed backfill blocks on today's tower. */
export function fillTimeGaps(state: FtState, ratings: GapRating[], title: string): TowerBlock[] {
    const { done, current, planned } = splitTower(state.tower);
    const added: TowerBlock[] = [];
    for (const rating of ratings) {
        if (!Number.isFinite(rating.start) || !Number.isFinite(rating.end) || rating.end - rating.start < 1000) continue;
        if (!QUADRANTS.includes(rating.quadrant)) continue;
        const durationSec = Math.max(1, Math.round((rating.end - rating.start) / 1000));
        const score = Number.isFinite(rating.score) ? Math.round(Math.min(5, Math.max(0, rating.score)) * 100) / 100 : 0;
        const block: TowerBlock = {
            id: uid('gap'),
            title: title.trim() || 'Backfilled gap',
            kind: 'focus',
            quadrant: rating.quadrant,
            plannedSec: durationSec,
            actualSec: durationSec,
            status: 'done',
            startedAt: rating.start,
            endedAt: rating.end,
            isBackfill: true,
            scoreOverride: score,
        };
        done.push(block);
        added.push(block);
    }
    if (added.length === 0) return [];
    const startOf = (block: TowerBlock): number => {
        if (typeof block.startedAt === 'number') return block.startedAt;
        if (typeof block.endedAt === 'number' && typeof block.actualSec === 'number') return block.endedAt - block.actualSec * 1000;
        return Number.POSITIVE_INFINITY;
    };
    done.sort((a, b) => startOf(a) - startOf(b));
    state.tower = joinTower(done, current, planned);
    return added;
}

/** Give a running (usually overtime) block a fresh extension in seconds from now. */
export function extendCurrent(state: FtState, seconds: number, now: number): boolean {
    const current = state.tower.find((block) => block.status === 'current');
    if (!current || !Number.isFinite(seconds) || seconds <= 0) return false;
    const elapsedSec = currentElapsedSec(current, now);
    current.plannedSec = elapsedSec + Math.round(seconds);
    return true;
}

/** Finish the running block now; everything elapsed is locked in as done. */
export function completeCurrent(state: FtState, now: number): TowerBlock | null {
    const { done, current, planned } = splitTower(state.tower);
    if (!current) return null;
    const elapsedSec = Math.max(0, currentElapsedSec(current, now));
    const doneBlock: TowerBlock = {
        ...current,
        status: 'done',
        actualSec: elapsedSec,
        startedAt: now - elapsedSec * 1000,
        endedAt: now,
        elapsedSec: undefined,
        runningSince: undefined,
    };
    done.push(doneBlock);
    state.tower = joinTower(done, null, planned);
    return doneBlock;
}

/** Pull a pending pool block straight into the current slot, pausing first. */
export function startPoolBlock(state: FtState, poolId: string, now: number): boolean {
    const poolIndex = state.pool.findIndex((block) => block.id === poolId);
    if (poolIndex < 0) return false;
    const [poolBlock] = state.pool.splice(poolIndex, 1);
    if (state.tower.some((block) => block.status === 'current')) pauseCurrentInternal(state, now);
    const { done, planned } = splitTower(state.tower);
    const current: TowerBlock = {
        id: poolBlock.id,
        title: poolBlock.title,
        kind: 'focus',
        quadrant: poolBlock.quadrant,
        plannedSec: Math.max(60, poolBlock.remainingSec),
        doneSec: poolBlock.doneSec,
        status: 'current',
        elapsedSec: 0,
        runningSince: now,
    };
    state.tower = joinTower(done, current, planned);
    return true;
}

/** Start a reserved block from the tower (pausing the current one first). */
export function startTowerBlock(state: FtState, id: string, now: number): boolean {
    const target = state.tower.find((block) => block.id === id && block.status === 'planned');
    if (!target) return false;
    if (state.tower.some((block) => block.status === 'current')) pauseCurrentInternal(state, now);
    const { done, planned } = splitTower(state.tower);
    const index = planned.findIndex((block) => block.id === id);
    if (index < 0) return false;
    const [moved] = planned.splice(index, 1);
    const current: TowerBlock = {
        ...moved,
        status: 'current',
        elapsedSec: 0,
        runningSince: now,
        actualSec: undefined,
        startedAt: undefined,
        endedAt: undefined,
    };
    state.tower = joinTower(done, current, planned);
    return true;
}

export function setPlannedOrder(state: FtState, orderedIds: string[]): boolean {
    const { done, current, planned } = splitTower(state.tower);
    const byId = new Map(planned.map((block) => [block.id, block]));
    const next: TowerBlock[] = [];
    for (const id of orderedIds) {
        const block = byId.get(id);
        if (block) {
            next.push(block);
            byId.delete(id);
        }
    }
    for (const block of planned) {
        if (byId.has(block.id)) next.push(block);
    }
    state.tower = joinTower(done, current, next);
    return true;
}

/** Move a planned block up (+1) or down (-1) the future queue. */
export function movePlanned(state: FtState, id: string, delta: number): boolean {
    const { done, current, planned } = splitTower(state.tower);
    const index = planned.findIndex((block) => block.id === id);
    if (index < 0) return false;
    const target = Math.min(planned.length - 1, Math.max(0, index + delta));
    if (target === index) return false;
    const [block] = planned.splice(index, 1);
    planned.splice(target, 0, block);
    state.tower = joinTower(done, current, planned);
    return true;
}

/** Move a reserved focus block back into a quadrant. */
export function returnPlannedToPool(state: FtState, id: string, targetQuadrant?: Quadrant): boolean {
    const { done, current, planned } = splitTower(state.tower);
    const index = planned.findIndex((block) => block.id === id);
    if (index < 0) return false;
    const [block] = planned.splice(index, 1);
    if (block.kind !== 'focus') {
        // Breaks have no quadrant pool; dropping one back simply removes it.
        state.tower = joinTower(done, current, planned);
        return true;
    }
    state.pool.push({
        id: block.id,
        title: block.title,
        quadrant: targetQuadrant ?? block.quadrant ?? 'q1',
        remainingSec: Math.max(60, block.plannedSec),
        doneSec: Math.max(0, block.doneSec ?? 0),
    });
    state.tower = joinTower(done, current, planned);
    return true;
}

export function removePlannedBlock(state: FtState, id: string): boolean {
    const { done, current, planned } = splitTower(state.tower);
    const index = planned.findIndex((block) => block.id === id);
    if (index < 0) return false;
    planned.splice(index, 1);
    state.tower = joinTower(done, current, planned);
    return true;
}

export function updatePlannedBlock(
    state: FtState,
    id: string,
    patch: { title?: string; minutes?: number; quadrant?: Quadrant },
): TowerBlock | null {
    const block = state.tower.find((item) => item.id === id && item.status === 'planned');
    if (!block) return null;
    if (typeof patch.title === 'string' && patch.title.trim()) block.title = patch.title.trim();
    if (typeof patch.minutes === 'number' && Number.isFinite(patch.minutes)) {
        block.plannedSec = Math.min(1440, Math.max(1, Math.round(patch.minutes))) * 60;
    }
    if (block.kind === 'focus' && patch.quadrant && QUADRANTS.includes(patch.quadrant)) {
        block.quadrant = patch.quadrant;
    }
    return block;
}

function plannedDurationForCooldown(block: TowerBlock): number {
    if (block.kind !== 'focus') return 0;
    if (block.status === 'done') return Math.max(0, block.actualSec ?? 0);
    return Math.max(0, block.plannedSec);
}

export interface BreakEligibility {
    allowed: boolean;
    /** Work required on each side of a break (0 when cooldown is off). */
    requiredSec: number;
    lowerWorkSec: number;
    upperWorkSec: number;
    blockedSide: 'lower' | 'upper' | null;
    /** Extra work minutes still needed before a break can be inserted. */
    neededSec: number;
}

function breakSequence(
    state: FtState,
    afterId: string | null,
    insertNext = false,
): { done: TowerBlock[]; current: TowerBlock | null; planned: TowerBlock[]; sequence: TowerBlock[]; futureStart: number; insertAbs: number } {
    const { done, current, planned } = splitTower(state.tower);
    const sequence: TowerBlock[] = [...done, ...(current ? [current] : []), ...planned];
    const futureStart = done.length + (current ? 1 : 0);
    let insertAbs = sequence.length;
    if (afterId) {
        const index = sequence.findIndex((block) => block.id === afterId);
        if (index >= futureStart - (current ? 1 : 0) && index >= 0) insertAbs = index + 1;
    } else if (insertNext) {
        insertAbs = futureStart;
    }
    return { done, current, planned, sequence, futureStart, insertAbs };
}

function eligibilityAt(
    sequence: TowerBlock[],
    insertAbs: number,
    settings: Settings,
): BreakEligibility {
    const requiredSec = settings.breakCooldownEnabled
        ? Math.max(0, settings.breakCooldownMin) * 60
        : 0;
    let lowerWorkSec = 0;
    let upperWorkSec = 0;
    if (requiredSec <= 0) {
        return {
            allowed: true,
            requiredSec: 0,
            lowerWorkSec,
            upperWorkSec,
            blockedSide: null,
            neededSec: 0,
        };
    }

    let lowerAtBreak = 0;
    let hasLowerBreak = false;
    for (let i = insertAbs - 1; i >= 0; i--) {
        const block = sequence[i];
        if (block.kind !== 'focus') {
            lowerAtBreak = lowerWorkSec;
            hasLowerBreak = true;
            break;
        }
        lowerWorkSec += plannedDurationForCooldown(block);
    }
    let upperAtBreak = 0;
    let hasUpperBreak = false;
    for (let i = insertAbs; i < sequence.length; i++) {
        const block = sequence[i];
        if (block.kind !== 'focus') {
            upperAtBreak = upperWorkSec;
            hasUpperBreak = true;
            break;
        }
        upperWorkSec += plannedDurationForCooldown(block);
    }

    let blockedSide: 'lower' | 'upper' | null = null;
    let neededSec = 0;
    if (hasLowerBreak && lowerAtBreak < requiredSec) {
        blockedSide = 'lower';
        neededSec = Math.max(neededSec, requiredSec - lowerAtBreak);
    }
    if (hasUpperBreak && upperAtBreak < requiredSec) {
        if (!blockedSide) blockedSide = 'upper';
        neededSec = Math.max(neededSec, requiredSec - upperAtBreak);
    }
    return {
        allowed: blockedSide === null,
        requiredSec,
        lowerWorkSec,
        upperWorkSec,
        blockedSide,
        neededSec,
    };
}

/** Non-mutating check used to grey out the break buttons before cooldown is met. */
export function breakEligibility(
    state: FtState,
    afterId: string | null,
    settings: Settings,
): BreakEligibility {
    const info = breakSequence(state, afterId);
    return eligibilityAt(info.sequence, info.insertAbs, settings);
}

/**
 * Insert a break block. `afterId` is the block it should follow (current or a
 * planned block); when omitted / not in the future part, the break is appended
 * at the top of the reserved tower. `insertNext` puts it right after the
 * current boundary (or right after the completed part when idle).
 *
 * With the cooldown setting on, a break is refused when it would leave less
 * than `breakCooldownMin` minutes of work on either side of an existing break.
 */
export function insertBreak(
    state: FtState,
    kind: BlockKind,
    afterId: string | null,
    settings: Settings,
    insertNext = false,
): TowerBlock | null {
    if (kind === 'focus') return null;
    const { done, current, planned, sequence, futureStart, insertAbs } = breakSequence(state, afterId, insertNext);
    if (!eligibilityAt(sequence, insertAbs, settings).allowed) return null;

    const minutes = kind === 'shortBreak' ? settings.shortBreakMin : settings.longBreakMin;
    const plannedSec = Math.max(30, Math.round((Number.isFinite(minutes) ? minutes : 5) * 60));
    const breakBlock: TowerBlock = {
        id: uid('br'),
        title: kind === 'shortBreak' ? 'Short break' : 'Long break',
        kind,
        plannedSec,
        status: 'planned',
    };
    const plannedIndex = Math.min(planned.length, Math.max(0, insertAbs - futureStart));
    planned.splice(plannedIndex, 0, breakBlock);
    state.tower = joinTower(done, current, planned);
    return breakBlock;
}

const MAX_HISTORY_RECORDS = 400;

function pruneHistory(state: FtState): void {
    if (state.history.length > MAX_HISTORY_RECORDS) {
        state.history = state.history
            .slice()
            .sort((a, b) => a.date.localeCompare(b.date))
            .slice(-MAX_HISTORY_RECORDS);
    }
}

function recordFromBlocks(date: string, blocks: TowerBlock[], settings: Settings): DayRecord {
    const summary = summarizeDoneBlocks(blocks, settings);
    return {
        date,
        blocks: blocks.map((block) => ({ ...block })),
        focusSec: summary.focusSec,
        breakSec: summary.breakSec,
        score: summary.score,
        quadrantSec: summary.quadrantSec,
        mixedColor: summary.mixedColor,
    };
}

/**
 * Roll the active day over when the calendar date changes.
 *
 * Midnight ends the day completely: the running block is frozen, completed
 * blocks are archived into history, and the whole board (tower, reserved
 * blocks and quadrant pool) is cleared so the new day starts fresh. Presets
 * and settings are kept.
 */
export function archiveIfNeeded(state: FtState, settings: Settings, now: number): boolean {
    const today = dateKey(now);
    if (!state.dayKey) {
        state.dayKey = today;
        return false;
    }
    if (state.dayKey === today) return false;

    if (state.tower.some((block) => block.status === 'current')) pauseCurrent(state, now);
    const { done } = splitTower(state.tower);
    if (done.length > 0) {
        state.history.push(recordFromBlocks(state.dayKey, done, settings));
    }
    state.tower = [];
    state.pool = [];
    state.dayKey = today;
    pruneHistory(state);
    return true;
}

export interface AchievementStats {
    /** Consecutive days meeting the standard; an unfinished today does not break it. */
    streak: number;
    metDays: number;
    days: number;
}

/** Compare each day's score with the daily standard height. */
export function achievementStats(bars: DayBar[], standardScore: number): AchievementStats {
    if (!(standardScore > 0)) return { streak: 0, metDays: 0, days: bars.length };
    const EPS = 0.0001;
    let metDays = 0;
    for (const bar of bars) {
        if (bar.score + EPS >= standardScore) metDays++;
    }
    let idx = bars.length - 1;
    if (idx >= 0 && bars[idx].isToday && bars[idx].score + EPS < standardScore) idx--;
    let streak = 0;
    while (idx >= 0 && bars[idx].score + EPS >= standardScore) {
        streak++;
        idx--;
    }
    return { streak, metDays, days: bars.length };
}

export interface DayBar {
    date: string;
    isToday: boolean;
    focusSec: number;
    breakSec: number;
    score: number;
    quadrantSec: Record<Quadrant, number>;
    mixedColor: string | null;
}

/** Last `days` calendar days (oldest first), with today computed live. */
export function lastNDays(state: FtState, settings: Settings, now: number, days: number): DayBar[] {
    const count = Math.min(90, Math.max(1, Math.round(days || 7)));
    const byDate = new Map(state.history.map((record) => [record.date, record]));
    const todayKey = dateKey(now);
    const todaySummary: DaySummary = summarizeDoneBlocks(state.tower, settings);
    const bars: DayBar[] = [];
    for (let offset = count - 1; offset >= 0; offset--) {
        const day = new Date(now);
        day.setHours(12, 0, 0, 0);
        day.setDate(day.getDate() - offset);
        const key = dateKey(day);
        if (key === todayKey) {
            bars.push({
                date: key,
                isToday: true,
                focusSec: todaySummary.focusSec,
                breakSec: todaySummary.breakSec,
                score: todaySummary.score,
                quadrantSec: todaySummary.quadrantSec,
                mixedColor: todaySummary.mixedColor,
            });
            continue;
        }
        const record = byDate.get(key);
        bars.push({
            date: key,
            isToday: false,
            focusSec: record?.focusSec ?? 0,
            breakSec: record?.breakSec ?? 0,
            score: record?.score ?? 0,
            quadrantSec: record?.quadrantSec ?? { q1: 0, q2: 0, q3: 0, q4: 0 },
            mixedColor: record?.mixedColor ?? null,
        });
    }
    return bars;
}

export function addPreset(
    settings: Settings,
    title: string,
    minutes: number,
    quadrant: Quadrant = 'q1',
): PresetBlock {
    const preset: PresetBlock = {
        id: uid('pre'),
        title: title.trim() || 'Untitled',
        minutes: Math.min(1440, Math.max(1, Math.round(Number.isFinite(minutes) ? minutes : 25))),
        quadrant,
    };
    settings.presets.push(preset);
    return preset;
}

export function updatePreset(
    settings: Settings,
    id: string,
    patch: { title?: string; minutes?: number; quadrant?: Quadrant },
): boolean {
    const preset = settings.presets.find((item) => item.id === id);
    if (!preset) return false;
    if (typeof patch.title === 'string' && patch.title.trim()) preset.title = patch.title.trim();
    if (typeof patch.minutes === 'number' && Number.isFinite(patch.minutes)) {
        preset.minutes = Math.min(1440, Math.max(1, Math.round(patch.minutes)));
    }
    if (patch.quadrant && QUADRANTS.includes(patch.quadrant)) preset.quadrant = patch.quadrant;
    return true;
}

export function removePreset(settings: Settings, id: string): boolean {
    const index = settings.presets.findIndex((item) => item.id === id);
    if (index < 0) return false;
    settings.presets.splice(index, 1);
    return true;
}
