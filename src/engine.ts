import {
    QUADRANTS,
    type BlockKind,
    type CarryOverItem,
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
    return { dayKey: dateKey(now), tower: [], pool: [], history: [], lastActiveAt: now };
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

/** Record a heartbeat without shifting the current run's real start timestamp. */
export function snapshotCurrent(state: FtState, now: number): void {
    state.lastActiveAt = now;
}

function cleanLink(value: unknown): string | undefined {
    if (typeof value !== 'string') return undefined;
    const trimmed = value.trim().replace(/^\[\[/, '').replace(/\]\]$/, '').trim();
    return trimmed ? trimmed.slice(0, 300) : undefined;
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
        plannedSec: Math.max(1, poolBlock.remainingSec),
        doneSec: poolBlock.doneSec,
        status: 'planned',
        ...(poolBlock.noteLink ? { noteLink: poolBlock.noteLink } : {}),
        ...seriesProps(poolBlock),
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
    input: { title: string; minutes: number; quadrant: Quadrant; presetId?: string; noteLink?: string; presetSeries?: string; seriesOrder?: number },
): PoolBlock {
    const title = input.title.trim();
    const minutes = Number.isFinite(input.minutes) ? Math.min(1440, Math.max(1, Math.round(input.minutes))) : 25;
    const noteLink = cleanLink(input.noteLink);
    const block: PoolBlock = {
        id: uid('p'),
        title: title || 'Untitled',
        quadrant: input.quadrant,
        remainingSec: minutes * 60,
        doneSec: 0,
        ...(noteLink ? { noteLink } : {}),
        ...(input.presetSeries ? { presetSeries: input.presetSeries, seriesOrder: input.seriesOrder ?? 0 } : {}),
    };
    state.pool.push(block);
    return block;
}

export function updatePoolBlock(
    state: FtState,
    id: string,
    patch: { title?: string; minutes?: number; quadrant?: Quadrant; noteLink?: string },
): PoolBlock | null {
    const block = state.pool.find((item) => item.id === id);
    if (!block) return null;
    if (typeof patch.title === 'string' && patch.title.trim() && patch.title.trim() !== block.title) {
        block.title = patch.title.trim();
        if (block.presetSeries) {
            delete block.presetSeries;
            delete block.seriesOrder;
            compactPresetSeries(state);
        }
    }
    if (typeof patch.minutes === 'number' && Number.isFinite(patch.minutes)) {
        block.remainingSec = Math.max(1, Math.min(1440 * 60, Math.round(patch.minutes * 60)));
    }
    if (patch.quadrant && QUADRANTS.includes(patch.quadrant)) block.quadrant = patch.quadrant;
    if ('noteLink' in patch) {
        const link = cleanLink(patch.noteLink);
        if (link) block.noteLink = link;
        else delete block.noteLink;
    }
    return block;
}

/** Chinese numeral for compact daily series labels (1 -> 一, 10 -> 十, 11 -> 十一, 105 -> 一百零五). */
export function toChineseNumeral(value: number): string {
    const digits = ['零', '一', '二', '三', '四', '五', '六', '七', '八', '九'];
    const units = ['', '十', '百', '千'];
    let n = Math.max(1, Math.floor(Number.isFinite(value) ? value : 1));
    if (n >= 10000) return String(n);
    let out = '';
    let pos = 0;
    let zeroPending = false;
    while (n > 0) {
        const d = n % 10;
        if (d === 0) {
            if (out && !zeroPending) zeroPending = true;
        } else {
            if (zeroPending) {
                out = digits[0] + out;
                zeroPending = false;
            }
            out = digits[d] + units[pos] + out;
        }
        pos++;
        n = Math.floor(n / 10);
    }
    return out.replace(/^一十/, '十');
}

function seriesProps(source: { presetSeries?: string; seriesOrder?: number }): { presetSeries?: string; seriesOrder?: number } {
    return source.presetSeries
        ? { presetSeries: source.presetSeries, seriesOrder: source.seriesOrder ?? 0 }
        : {};
}

function nextSeriesOrder(state: FtState, series: string): number {
    let max = 0;
    for (const block of [...state.tower, ...state.pool]) {
        if (block.presetSeries === series && typeof block.seriesOrder === 'number' && block.seriesOrder > max) {
            max = block.seriesOrder;
        }
    }
    return max + 1;
}

/**
 * Re-number today's preset instances in each series as 1..N with no gaps, ordered
 * by their immutable creation rank. Only today's live tower and quadrant pool are
 * touched; archived history from earlier days keeps its recorded titles.
 */
export function compactPresetSeries(state: FtState): void {
    const groups = new Map<string, Array<{ item: PoolBlock | TowerBlock; order: number; pos: number }>>();
    [...state.tower, ...state.pool].forEach((block, pos) => {
        const series = block.presetSeries;
        if (!series) return;
        const order = typeof block.seriesOrder === 'number' && Number.isFinite(block.seriesOrder) ? block.seriesOrder : pos;
        block.seriesOrder = order;
        const list = groups.get(series) ?? [];
        list.push({ item: block, order, pos });
        groups.set(series, list);
    });
    for (const [series, entries] of groups) {
        entries.sort((a, b) => a.order - b.order || a.pos - b.pos);
        entries.forEach((entry, index) => {
            entry.item.title = series + toChineseNumeral(index + 1);
        });
    }
}

/** Add one preset instance to a quadrant pool with today's next number in that series. */
export function addPresetInstanceToPool(
    state: FtState,
    preset: { title: string; minutes: number; quadrant: Quadrant },
    targetQuadrant?: Quadrant,
): PoolBlock {
    const series = preset.title.trim() || 'Untitled';
    const block = addPoolBlock(state, {
        title: series,
        minutes: preset.minutes,
        quadrant: targetQuadrant ?? preset.quadrant,
        presetSeries: series,
        seriesOrder: nextSeriesOrder(state, series),
    });
    compactPresetSeries(state);
    return block;
}

/** Move a pool card earlier (-1) or later (+1) within its quadrant. */
export function movePoolItem(state: FtState, id: string, delta: number): boolean {
    const index = state.pool.findIndex((block) => block.id === id);
    if (index < 0 || delta === 0) return false;
    const block = state.pool[index];
    const othersInQuadrant = state.pool.filter((item) => item.quadrant === block.quadrant && item.id !== id);
    const currentPos = state.pool.slice(0, index).filter((item) => item.quadrant === block.quadrant).length;
    const targetPos = Math.min(othersInQuadrant.length, Math.max(0, currentPos + Math.trunc(delta)));
    if (targetPos === currentPos) return false;
    state.pool.splice(index, 1);
    const anchor = othersInQuadrant[targetPos];
    if (anchor) {
        state.pool.splice(state.pool.indexOf(anchor), 0, block);
    } else {
        const lastSame = state.pool.reduce((acc, item, i) => (item.quadrant === block.quadrant ? i : acc), -1);
        state.pool.splice(lastSame >= 0 ? lastSame + 1 : state.pool.length, 0, block);
    }
    return true;
}

/** Place a pool card into a quadrant before `beforeId`, or at the end of that quadrant. */
export function placePoolItem(state: FtState, id: string, targetQuadrant: Quadrant, beforeId?: string | null): boolean {
    const index = state.pool.findIndex((block) => block.id === id);
    if (index < 0 || !QUADRANTS.includes(targetQuadrant)) return false;
    const [block] = state.pool.splice(index, 1);
    block.quadrant = targetQuadrant;
    if (beforeId && beforeId !== id) {
        const anchorIndex = state.pool.findIndex((item) => item.id === beforeId && item.quadrant === targetQuadrant);
        if (anchorIndex >= 0) {
            state.pool.splice(anchorIndex, 0, block);
            return true;
        }
    }
    const lastSame = state.pool.reduce((acc, item, i) => (item.quadrant === targetQuadrant ? i : acc), -1);
    state.pool.splice(lastSame >= 0 ? lastSame + 1 : state.pool.length, 0, block);
    return true;
}

export function removePoolBlock(state: FtState, id: string): boolean {
    const index = state.pool.findIndex((block) => block.id === id);
    if (index < 0) return false;
    state.pool.splice(index, 1);
    compactPresetSeries(state);
    return true;
}

export interface PauseResult {
    done: TowerBlock | null;
    plannedRemainder: TowerBlock | null;
    /** True whenever a current block was removed, even if it ran for <1s. */
    hadCurrent: boolean;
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
function pauseParts(current: TowerBlock, now: number, remainderId: string): { doneBlock: TowerBlock | null; plannedRemainder: TowerBlock | null } {
    const elapsedSec = currentElapsedSec(current, now);
    const priorDone = Math.max(0, current.doneSec ?? 0);
    let doneBlock: TowerBlock | null = null;
    if (elapsedSec >= 1) {
        doneBlock = {
            ...current,
            status: 'done',
            actualSec: elapsedSec,
            startedAt: current.runningSince ?? (now - elapsedSec * 1000),
            endedAt: now,
            elapsedSec: undefined,
            runningSince: undefined,
        };
    }
    let plannedRemainder: TowerBlock | null = null;
    if (current.kind === 'focus') {
        const remainingSec = current.plannedSec - elapsedSec;
        if (remainingSec > 0.5) {
            plannedRemainder = {
                id: remainderId,
                title: current.title,
                kind: 'focus',
                quadrant: current.quadrant ?? 'q1',
                plannedSec: remainingSec,
                doneSec: priorDone + elapsedSec,
                status: 'planned',
                ...(current.noteLink ? { noteLink: current.noteLink } : {}),
                ...seriesProps(current),
            };
        }
    }
    return { doneBlock, plannedRemainder };
}

function pauseCurrentInternal(state: FtState, now: number): PauseResult {
    const { done, current, planned } = splitTower(state.tower);
    state.lastActiveAt = now;
    if (!current) return { done: null, plannedRemainder: null, hadCurrent: false };
    const { doneBlock, plannedRemainder } = pauseParts(current, now, uid('p'));
    if (doneBlock) done.push(doneBlock);
    if (plannedRemainder) planned.unshift(plannedRemainder);
    state.tower = joinTower(done, null, planned);
    return { done: doneBlock, plannedRemainder, hadCurrent: true };
}

export function pauseCurrent(state: FtState, now: number): PauseResult {
    return pauseCurrentInternal(state, now);
}

/** Add seconds to the remaining estimate of the running block (stacks on repeat). */
export function extendCurrent(state: FtState, seconds: number, now: number): boolean {
    const current = state.tower.find((block) => block.status === 'current');
    const addSec = Math.round(Number.isFinite(seconds) ? seconds : 0);
    if (!current || addSec < 1) return false;
    const elapsedSec = currentElapsedSec(current, now);
    current.plannedSec = Math.max(current.plannedSec, elapsedSec) + addSec;
    state.lastActiveAt = now;
    return true;
}

/**
 * Lock the elapsed segment and put a continuation at the END of the reserved
 * queue. Remaining estimate is used when present; overtime blocks get
 * `fallbackEstimateSec` so the task can genuinely be moved later.
 */
export function deferCurrent(state: FtState, now: number, fallbackEstimateSec = 15 * 60): { done: TowerBlock | null; deferred: TowerBlock | null } {
    const { done, current, planned } = splitTower(state.tower);
    if (!current) return { done: null, deferred: null };
    const elapsedSec = Math.max(0, currentElapsedSec(current, now));
    let doneBlock: TowerBlock | null = null;
    if (elapsedSec >= 1) {
        doneBlock = {
            ...current,
            status: 'done',
            actualSec: elapsedSec,
            startedAt: current.runningSince ?? (now - elapsedSec * 1000),
            endedAt: now,
            doneSec: undefined,
            elapsedSec: undefined,
            runningSince: undefined,
        };
        done.push(doneBlock);
    }
    const remainingSec = current.plannedSec - elapsedSec;
    const nextSec = remainingSec > 0.5
        ? remainingSec
        : Math.max(1, Math.round(Number.isFinite(fallbackEstimateSec) ? fallbackEstimateSec : 15 * 60));
    const continuation: TowerBlock = {
        id: uid('p'),
        title: current.title,
        kind: current.kind,
        quadrant: current.quadrant,
        plannedSec: nextSec,
        doneSec: Math.max(0, current.doneSec ?? 0) + (doneBlock?.actualSec ?? 0),
        status: 'planned',
        ...(current.noteLink ? { noteLink: current.noteLink } : {}),
        ...seriesProps(current),
    };
    planned.push(continuation);
    state.tower = joinTower(done, null, planned);
    state.lastActiveAt = now;
    return { done: doneBlock, deferred: continuation };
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
        startedAt: current.runningSince ?? (now - elapsedSec * 1000),
        endedAt: now,
        doneSec: undefined,
        elapsedSec: undefined,
        runningSince: undefined,
    };
    done.push(doneBlock);
    state.tower = joinTower(done, null, planned);
    state.lastActiveAt = now;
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
        plannedSec: Math.max(1, poolBlock.remainingSec),
        doneSec: poolBlock.doneSec,
        status: 'current',
        elapsedSec: 0,
        runningSince: now,
        ...(poolBlock.noteLink ? { noteLink: poolBlock.noteLink } : {}),
        ...seriesProps(poolBlock),
    };
    state.tower = joinTower(done, current, planned);
    state.lastActiveAt = now;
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
    state.lastActiveAt = now;
    return true;
}

export function setPlannedOrder(state: FtState, orderedIds: string[]): boolean {
    const { done, current, planned } = splitTower(state.tower);
    const used = new Set<string>();
    const next: TowerBlock[] = [];
    for (const id of orderedIds) {
        if (used.has(id)) continue;
        const block = planned.find((item) => item.id === id);
        if (block) {
            next.push(block);
            used.add(id);
        }
    }
    for (const block of planned) {
        if (!used.has(block.id)) {
            used.add(block.id);
            next.push(block);
        }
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

/** Move a reserved focus block back into a quadrant (breaks are never deleted this way). */
export function returnPlannedToPool(state: FtState, id: string, targetQuadrant?: Quadrant): boolean {
    const { done, current, planned } = splitTower(state.tower);
    const index = planned.findIndex((block) => block.id === id);
    if (index < 0 || planned[index].kind !== 'focus') return false;
    const [block] = planned.splice(index, 1);
    state.pool.push({
        id: block.id,
        title: block.title,
        quadrant: targetQuadrant ?? block.quadrant ?? 'q1',
        remainingSec: Math.max(1, block.plannedSec),
        doneSec: Math.max(0, block.doneSec ?? 0),
        ...(block.noteLink ? { noteLink: block.noteLink } : {}),
        ...seriesProps(block),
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
    compactPresetSeries(state);
    return true;
}

export function updatePlannedBlock(
    state: FtState,
    id: string,
    patch: { title?: string; minutes?: number; quadrant?: Quadrant; noteLink?: string },
): TowerBlock | null {
    const block = state.tower.find((item) => item.id === id && item.status === 'planned');
    if (!block) return null;
    if (typeof patch.title === 'string' && patch.title.trim() && patch.title.trim() !== block.title) {
        block.title = patch.title.trim();
        if (block.presetSeries) {
            delete block.presetSeries;
            delete block.seriesOrder;
            compactPresetSeries(state);
        }
    }
    if (typeof patch.minutes === 'number' && Number.isFinite(patch.minutes)) {
        block.plannedSec = Math.max(1, Math.min(1440 * 60, Math.round(patch.minutes * 60)));
    }
    if (block.kind === 'focus' && patch.quadrant && QUADRANTS.includes(patch.quadrant)) {
        block.quadrant = patch.quadrant;
    }
    if ('noteLink' in patch) {
        const link = cleanLink(patch.noteLink);
        if (link) block.noteLink = link;
        else delete block.noteLink;
    }
    return block;
}

/** Retiming a single planned break without changing global settings. */
export function updatePlannedBreakDuration(state: FtState, id: string, minutes: number): boolean {
    if (!Number.isFinite(minutes)) return false;
    const block = state.tower.find((item) => item.id === id && item.status === 'planned' && item.kind !== 'focus');
    if (!block) return false;
    block.plannedSec = Math.round(Math.min(240, Math.max(1, minutes)) * 60);
    return true;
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
    /** Extra work seconds still needed on each failing side. */
    lowerNeededSec: number;
    upperNeededSec: number;
    /** Max of both sides (kept for backwards-compatible summary text). */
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
            lowerNeededSec: 0,
            upperNeededSec: 0,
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

    const lowerNeededSec = hasLowerBreak ? Math.max(0, requiredSec - lowerAtBreak) : 0;
    const upperNeededSec = hasUpperBreak ? Math.max(0, requiredSec - upperAtBreak) : 0;
    const blockedSide = lowerNeededSec > 0 ? 'lower' : upperNeededSec > 0 ? 'upper' : null;
    return {
        allowed: blockedSide === null,
        requiredSec,
        lowerWorkSec,
        upperWorkSec,
        blockedSide,
        lowerNeededSec,
        upperNeededSec,
        neededSec: Math.max(lowerNeededSec, upperNeededSec),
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

/**
 * Non-mutating eligibility for starting a break immediately: current work is
 * settled at `now` (so actual worked minutes, not the whole planned estimate,
 * count below the break) and the remainder sits right after the break.
 */
export function immediateBreakEligibility(state: FtState, settings: Settings, now: number): BreakEligibility {
    const { done, current, planned } = splitTower(state.tower);
    const simulatedDone = [...done];
    const simulatedPlanned = [...planned];
    if (current) {
        const parts = pauseParts(current, now, `${current.id}:remainder`);
        if (parts.doneBlock) simulatedDone.push(parts.doneBlock);
        if (parts.plannedRemainder) simulatedPlanned.unshift(parts.plannedRemainder);
    }
    const sequence = [...simulatedDone, ...simulatedPlanned];
    return eligibilityAt(sequence, simulatedDone.length, settings);
}

export interface StartBreakNowResult {
    started: TowerBlock | null;
    eligibility: BreakEligibility;
    pausedDone: TowerBlock | null;
    pausedRemainder: TowerBlock | null;
}

/**
 * Start a short/long break right now. Any running block is paused first using
 * the normal pause rules (focus remainder becomes the first reserved block),
 * then the new break becomes the running `current` block.
 */
export function startBreakNow(
    state: FtState,
    kind: BlockKind,
    settings: Settings,
    now: number,
): StartBreakNowResult {
    const eligibility = immediateBreakEligibility(state, settings, now);
    if (!eligibility.allowed || (kind !== 'shortBreak' && kind !== 'longBreak')) {
        return { started: null, eligibility, pausedDone: null, pausedRemainder: null };
    }
    const paused = pauseCurrentInternal(state, now);
    const minutes = kind === 'shortBreak' ? settings.shortBreakMin : settings.longBreakMin;
    const plannedSec = Math.max(30, Math.round((Number.isFinite(minutes) ? minutes : 5) * 60));
    const started: TowerBlock = {
        id: uid('br'),
        title: kind === 'shortBreak' ? 'Short break' : 'Long break',
        kind,
        plannedSec,
        status: 'current',
        elapsedSec: 0,
        runningSince: now,
    };
    const { done, planned } = splitTower(state.tower);
    state.tower = joinTower(done, started, planned);
    state.lastActiveAt = now;
    return { started, eligibility, pausedDone: paused.done, pausedRemainder: paused.plannedRemainder };
}

const MAX_DETAIL_RECORDS = 400;
const MAX_DAYS_RANGE = 10000;

/** Keep daily summaries indefinitely; only trim heavy block lists older than 400 entries. */
export function pruneHistoryDetails(records: DayRecord[]): DayRecord[] {
    const sorted = records.slice().sort((a, b) => a.date.localeCompare(b.date));
    const trimBefore = Math.max(0, sorted.length - MAX_DETAIL_RECORDS);
    return sorted.map((record, index) => {
        if (index >= trimBefore || record.blocks.length === 0) return record;
        return { ...record, blocks: [], detailPruned: true };
    });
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

function upsertHistoryRecord(state: FtState, incoming: DayRecord, settings: Settings): void {
    const existingIndex = state.history.findIndex((record) => record.date === incoming.date);
    if (existingIndex < 0) {
        state.history.push(incoming);
    } else {
        const existing = state.history[existingIndex];
        if (!existing.detailPruned) {
            const seen = new Set<string>();
            const merged: TowerBlock[] = [];
            for (const block of [...existing.blocks, ...incoming.blocks]) {
                if (seen.has(block.id)) continue;
                seen.add(block.id);
                merged.push({ ...block });
            }
            state.history[existingIndex] = recordFromBlocks(incoming.date, merged, settings);
        } else {
            state.history[existingIndex] = incoming;
        }
    }
    state.history = pruneHistoryDetails(state.history);
}

function localMidnightMs(key: string, nextDay = false): number {
    const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(key);
    if (!match) return NaN;
    return new Date(Number(match[1]), Number(match[2]) - 1, Number(match[3]) + (nextDay ? 1 : 0), 0, 0, 0, 0).getTime();
}

/** Explicit done block for one continuous wall-clock segment. */
function makeSegmentDone(current: TowerBlock, segmentEndMs: number): TowerBlock | null {
    const segmentStartMs = (current.runningSince ?? segmentEndMs) - Math.max(0, current.elapsedSec ?? 0) * 1000;
    const endMs = Math.max(segmentStartMs, segmentEndMs);
    const actualSec = Math.max(0, (endMs - segmentStartMs) / 1000);
    if (actualSec < 1) return null;
    return {
        id: current.id,
        title: current.title,
        kind: current.kind,
        ...(current.quadrant ? { quadrant: current.quadrant } : {}),
        plannedSec: current.plannedSec,
        status: 'done',
        actualSec,
        startedAt: segmentStartMs,
        endedAt: endMs,
        ...(current.noteLink ? { noteLink: current.noteLink } : {}),
        ...seriesProps(current),
    };
}

/**
 * On startup resume a same-day run without folding pre-close work into a false
 * interval: bank the pre-close active span as a done segment ending at the last
 * heartbeat, then start a fresh segment at `now` for the remaining estimate.
 */
export function resumeCurrentAfterLoad(state: FtState, now: number): boolean {
    const { done, current, planned } = splitTower(state.tower);
    const savedLastActive = state.lastActiveAt;
    state.lastActiveAt = now;
    if (!current) return false;
    const segmentEnd = savedLastActive !== undefined
        ? Math.min(now, savedLastActive)
        : (current.runningSince ?? now);
    const doneBlock = makeSegmentDone(current, segmentEnd);
    const workedSec = doneBlock?.actualSec ?? 0;
    if (doneBlock) done.push(doneBlock);
    const remainingSec = current.plannedSec - workedSec;
    let nextCurrent: TowerBlock | null = null;
    if (remainingSec > 0.5) {
        nextCurrent = {
            id: uid('c'),
            title: current.title,
            kind: current.kind,
            ...(current.quadrant ? { quadrant: current.quadrant } : {}),
            plannedSec: remainingSec,
            doneSec: Math.max(0, current.doneSec ?? 0) + workedSec,
            status: 'current',
            elapsedSec: 0,
            runningSince: now,
            ...(current.noteLink ? { noteLink: current.noteLink } : {}),
            ...seriesProps(current),
        };
    }
    state.tower = joinTower(done, nextCurrent, planned);
    return true;
}

/**
 * Roll forward only when the local calendar date advances. Midnight still clears
 * the tower and quadrants (by design), while archiving done time up to local
 * midnight and collecting all unfinished focus tasks into a carry-over offer.
 */
export function archiveIfNeeded(
    state: FtState,
    settings: Settings,
    now: number,
    lastActiveOverride?: number,
): boolean {
    const today = dateKey(now);
    if (!state.dayKey) {
        state.dayKey = today;
        state.lastActiveAt = now;
        return false;
    }
    if (state.dayKey === today) return false;
    // System clock / timezone moved backward: never wipe or re-date the board.
    if (state.dayKey > today) return false;

    const nextMidnight = localMidnightMs(state.dayKey, true);
    if (!Number.isFinite(nextMidnight)) {
        state.dayKey = today;
        state.lastActiveAt = now;
        return false;
    }
    const boundaryMs = Math.min(nextMidnight, now);
    const freezeAt = lastActiveOverride !== undefined && Number.isFinite(lastActiveOverride)
        ? Math.min(boundaryMs, lastActiveOverride)
        : boundaryMs;

    const { done, current, planned } = splitTower(state.tower);
    const items: CarryOverItem[] = [];
    let workedBeforeBoundarySec = 0;
    if (current) {
        const doneBlock = makeSegmentDone(current, freezeAt);
        workedBeforeBoundarySec = doneBlock?.actualSec ?? 0;
        if (doneBlock) done.push(doneBlock);
        if (current.kind === 'focus') {
            const remainingSec = current.plannedSec - workedBeforeBoundarySec;
            if (remainingSec > 0.5) {
                items.push({
                    id: uid('c'),
                    title: current.title,
                    quadrant: current.quadrant ?? 'q1',
                    remainingSec,
                    doneSec: Math.max(0, current.doneSec ?? 0) + workedBeforeBoundarySec,
                    ...(current.noteLink ? { noteLink: current.noteLink } : {}),
                    ...seriesProps(current),
                });
            }
        }
    }
    for (const block of planned) {
        if (block.kind !== 'focus') continue;
        items.push({
            id: uid('p'),
            title: block.title,
            quadrant: block.quadrant ?? 'q1',
            remainingSec: block.plannedSec,
            doneSec: Math.max(0, block.doneSec ?? 0),
            ...(block.noteLink ? { noteLink: block.noteLink } : {}),
            ...seriesProps(block),
        });
    }
    for (const block of state.pool) {
        items.push({
            id: uid('p'),
            title: block.title,
            quadrant: block.quadrant,
            remainingSec: block.remainingSec,
            doneSec: Math.max(0, block.doneSec),
            ...(block.noteLink ? { noteLink: block.noteLink } : {}),
            ...seriesProps(block),
        });
    }

    const previousOfferItems = state.carryOver?.items ?? [];
    if (previousOfferItems.length > 0 || items.length > 0) {
        const seen = new Set<string>();
        const mergedItems: CarryOverItem[] = [];
        for (const item of [...previousOfferItems, ...items]) {
            if (seen.has(item.id)) continue;
            seen.add(item.id);
            mergedItems.push(item);
        }
        state.carryOver = { date: previousOfferItems.length > 0 && state.carryOver ? state.carryOver.date : state.dayKey, items: mergedItems };
    } else {
        state.carryOver = undefined;
    }

    const chronologicalDone = done.slice().sort((a, b) => (a.startedAt ?? 0) - (b.startedAt ?? 0));
    if (chronologicalDone.length > 0) {
        upsertHistoryRecord(state, recordFromBlocks(state.dayKey, chronologicalDone, settings), settings);
    }
    state.tower = [];
    state.pool = [];
    state.dayKey = today;
    state.lastActiveAt = now;
    return true;
}

/** Exclude long inactive/sleep spans by cutting the active segment at the last tick. */
export function handleSuspendGap(
    state: FtState,
    now: number,
    lastTickAt: number,
    thresholdSec = 120,
    resumeFocus = true,
): boolean {
    const { done, current, planned } = splitTower(state.tower);
    if (!current || !Number.isFinite(lastTickAt) || now - lastTickAt <= thresholdSec * 1000) {
        state.lastActiveAt = now;
        return false;
    }
    const doneBlock = makeSegmentDone(current, lastTickAt);
    const workedSec = doneBlock?.actualSec ?? 0;
    if (doneBlock) done.push(doneBlock);
    const remainingSec = current.plannedSec - workedSec;
    let nextCurrent: TowerBlock | null = null;
    if (resumeFocus && current.kind === 'focus' && remainingSec > 0.5) {
        nextCurrent = {
            id: uid('c'),
            title: current.title,
            kind: current.kind,
            quadrant: current.quadrant ?? 'q1',
            plannedSec: remainingSec,
            doneSec: Math.max(0, current.doneSec ?? 0) + workedSec,
            status: 'current',
            elapsedSec: 0,
            runningSince: now,
            ...(current.noteLink ? { noteLink: current.noteLink } : {}),
            ...seriesProps(current),
        };
    }
    state.tower = joinTower(done, nextCurrent, planned);
    state.lastActiveAt = now;
    return true;
}

/** Bring offered unfinished items into today's quadrant pool. */
export function acceptCarryOver(state: FtState): number {
    const offer = state.carryOver;
    if (!offer || offer.items.length === 0) {
        state.carryOver = undefined;
        return 0;
    }
    const existingIds = new Set(state.pool.map((block) => block.id));
    for (const item of offer.items) {
        let id = item.id;
        while (existingIds.has(id)) id = uid('p');
        existingIds.add(id);
        const order = item.presetSeries ? nextSeriesOrder(state, item.presetSeries) : undefined;
        state.pool.push({
            id,
            title: item.title,
            quadrant: item.quadrant,
            remainingSec: Math.max(1, item.remainingSec),
            doneSec: Math.max(0, item.doneSec),
            ...(item.noteLink ? { noteLink: item.noteLink } : {}),
            ...(item.presetSeries && order !== undefined ? { presetSeries: item.presetSeries, seriesOrder: order } : {}),
        });
    }
    compactPresetSeries(state);
    state.carryOver = undefined;
    return offer.items.length;
}

export function dismissCarryOver(state: FtState): void {
    state.carryOver = undefined;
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

/** Last `days` calendar days (oldest first), with today computed live when current. */
export function lastNDays(state: FtState, settings: Settings, now: number, days: number): DayBar[] {
    const count = Math.min(MAX_DAYS_RANGE, Math.max(1, Math.round(Number.isFinite(days) ? days : 7)));
    const byDate = new Map(state.history.map((record) => [record.date, record]));
    const todayKey = dateKey(now);
    const todaySummary: DaySummary = summarizeDoneBlocks(state.tower, settings);
    const bars: DayBar[] = [];
    for (let offset = count - 1; offset >= 0; offset--) {
        const day = new Date(now);
        day.setHours(12, 0, 0, 0);
        day.setDate(day.getDate() - offset);
        const key = dateKey(day);
        const record = byDate.get(key);
        if (key === todayKey && state.dayKey === todayKey) {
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
        // Recompute from stored blocks when available so scores/colors match current settings everywhere.
        const summary = record && !record.detailPruned && record.blocks.length > 0
            ? summarizeDoneBlocks(record.blocks, settings)
            : null;
        bars.push({
            date: key,
            isToday: false,
            focusSec: summary ? summary.focusSec : (record?.focusSec ?? 0),
            breakSec: summary ? summary.breakSec : (record?.breakSec ?? 0),
            score: summary ? summary.score : (record?.score ?? 0),
            quadrantSec: summary ? summary.quadrantSec : (record?.quadrantSec ?? { q1: 0, q2: 0, q3: 0, q4: 0 }),
            mixedColor: summary ? summary.mixedColor : (record?.mixedColor ?? null),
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
