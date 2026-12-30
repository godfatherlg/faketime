import {
    QUADRANTS,
    type BlockKind,
    type CarryOverItem,
    type DayRecord,
    type FtState,
    type ParallelQuadrant,
    type ParallelWatch,
    type PoolBlock,
    type PresetBlock,
    type Quadrant,
    type Settings,
    type TowerBlock,
} from './types';
import { currentElapsedSec, dateKey, elapsedDaySec, isTaskWeight, summarizeDoneBlocks, summarizeRecordTotals, weightInQuadrantBand, type DaySummary } from './timing';

let idCounter = 0;

export function uid(prefix = 'b'): string {
    idCounter = (idCounter + 1) % 1_000_000;
    return `${prefix}-${Date.now().toString(36)}-${idCounter.toString(36)}`;
}

export function createEmptyState(now: number): FtState {
    return { dayKey: dateKey(now), tower: [], pool: [], history: [], parallel: [], lastActiveAt: now };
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

// ------------------------------------------------------------ parallel watch

export const PARALLEL_INTERVAL_MAX_MIN = 240;

function parallelIntervalMs(settings: Settings): number {
    const mins = Math.min(PARALLEL_INTERVAL_MAX_MIN, Math.max(1, Math.round(Number.isFinite(settings.parallelIntervalMin) ? settings.parallelIntervalMin : 10)));
    return mins * 60000;
}

/** Only urgent tasks (Q1 / Q3) can be hung as parallel watches. */
export const URGENT_QUADRANTS: Quadrant[] = ['q1', 'q3'];
/** Important tasks (Q1 / Q2) are the ones not-important work should avoid paralleling. */
export const IMPORTANT_QUADRANTS: Quadrant[] = ['q1', 'q2'];

/** Which quadrants may be handled alongside the current main task (all four). */
export function parallelMainEligible(current: TowerBlock | null | undefined): Quadrant[] {
    if (!current || current.status !== 'current' || current.kind !== 'focus' || current.openEnded || current.parallelWatchId) return [];
    return QUADRANTS;
}

export const MAX_PARALLEL_WATCHES = 6;

/** Q1 / Q2 / Q3 may all mutually parallel; Q4 (non-addictive) stays out. */
export function canAddParallelWatch(state: FtState, quadrant: Quadrant): boolean {
    if (!QUADRANTS.includes(quadrant)) return false;
    if ((state.parallel ?? []).length >= MAX_PARALLEL_WATCHES) return false;
    const blocker = blockingQuadrant(state);
    if (blocker && quadrant === 'q4' && blocker !== 'q4') return false;
    const current = state.tower.find((block) => block.status === 'current');
    return parallelMainEligible(current).includes(quadrant) || !current;
}

/**
 * The graded task currently holding focus: the active focus block, or the
 * paused remainder at the queue front when the user stepped out to daily life.
 */
export function blockingQuadrant(state: FtState): Quadrant | null {
    const current = state.tower.find((block) => block.status === 'current');
    if (current && current.kind === 'focus') return current.openEnded ? 'q1' : (current.quadrant ?? null);
    const remainder = state.tower.find((block) =>
        block.status === 'planned' && block.kind === 'focus' && block.continuationOf && block.quadrant);
    return remainder?.quadrant ?? null;
}

/** Q1 / Q2 / Q3 may all mutually interrupt; Q4 (non-addictive) only interrupts Q4. */
export function canInterruptFocus(state: FtState, quadrant: Quadrant | undefined): boolean {
    const blocker = blockingQuadrant(state);
    if (!blocker || !quadrant) return true;
    return quadrant !== 'q4' || blocker === 'q4';
}

/** Q4 addictive blocks ignore the guard and can always interrupt any main task. */
export function canForceInterrupt(state: FtState, block: { quadrant?: Quadrant; addictive?: boolean }): boolean {
    return Boolean(block.addictive) || canInterruptFocus(state, block.quadrant);
}

/** Soft advisory: interrupting an urgent task (Q1/Q3) with a non-urgent one (Q2/Q4). */
export function interruptAdvisory(state: FtState, quadrant: Quadrant | undefined): boolean {
    const blocker = blockingQuadrant(state);
    if (!blocker || !quadrant) return false;
    return !URGENT_QUADRANTS.includes(quadrant) && URGENT_QUADRANTS.includes(blocker);
}

/** Soft advisory: paralleling an important task (Q1/Q2) with a not-important one (Q3/Q4). */
export function parallelAdvisory(state: FtState, quadrant: Quadrant | undefined): boolean {
    const blocker = blockingQuadrant(state);
    if (!blocker || !quadrant) return false;
    return !IMPORTANT_QUADRANTS.includes(quadrant) && IMPORTANT_QUADRANTS.includes(blocker);
}

export type ParallelWatchPhase = 'handling' | 'waiting' | 'due' | 'active';

export interface ParallelWatchView {
    phase: ParallelWatchPhase;
    handling: boolean;
    eligible: boolean;
    canHandle: boolean;
}

export function parallelWatchView(state: FtState, watch: ParallelWatch): ParallelWatchView {
    const current = state.tower.find((block) => block.status === 'current');
    if (current?.parallelWatchId === watch.id) {
        return { phase: 'handling', handling: true, eligible: false, canHandle: false };
    }
    // With no running main task, any parallel watch can be promoted to main.
    const eligible = current ? parallelMainEligible(current).includes(watch.quadrant) : true;
    if (!eligible) return { phase: 'waiting', handling: false, eligible: false, canHandle: false };
    return {
        phase: watch.due ? 'due' : 'active',
        handling: false,
        eligible: true,
        canHandle: true,
    };
}

function makeParallelWatch(
    source: { title: string; quadrant: ParallelQuadrant; noteLink?: string; weight?: number; sourceId?: string },
    remainingSec: number,
    handledSec: number,
    settings: Settings,
    intervalMin?: number,
): ParallelWatch {
    const interval = intervalMin !== undefined
        ? Math.min(PARALLEL_INTERVAL_MAX_MIN, Math.max(1, Math.round(intervalMin))) * 60000
        : parallelIntervalMs(settings);
    const watch: ParallelWatch = {
        id: uid('pw'),
        title: source.title === 'Untitled' ? 'Untitled' : source.title,
        quadrant: source.quadrant,
        remainingSec: Math.max(0, remainingSec),
        handledSec: Math.max(0, handledSec),
        handledCount: 0,
        ...(isTaskWeight((source as { weight?: number }).weight) ? { weight: Math.round((source as { weight?: number }).weight! * 100) / 100 } : {}),
        ...((source as { sourceId?: string }).sourceId ? { sourceId: (source as { sourceId?: string }).sourceId } : {}),
        remainingMs: interval,
        due: false,
        pulseRemainingMs: 0,
        intervalMs: interval,
    };
    if (source.noteLink) watch.noteLink = source.noteLink;
    return watch;
}

/** Pick the smallest lane not occupied by another still-unfinished parallel watch. */
function nextParallelLane(state: FtState): number {
    const used = new Set<number>();
    for (const w of state.parallel ?? []) {
        if (typeof w.lane === 'number') used.add(w.lane);
    }
    let lane = 0;
    while (used.has(lane)) lane++;
    return lane;
}

export function addPoolToParallelWatch(state: FtState, poolId: string, settings: Settings, intervalMin?: number): ParallelWatch | null {
    const block = state.pool.find((item) => item.id === poolId);
    if (!block) return null;
    if (block.addictive) return null;
    if (!canAddParallelWatch(state, block.quadrant)) return null;
    state.pool = state.pool.filter((item) => item.id !== poolId);
    const watch = makeParallelWatch(
        { title: block.title, quadrant: block.quadrant, noteLink: block.noteLink, weight: block.weight, sourceId: block.sourceId ?? `task:${block.id}` },
        block.remainingSec,
        block.doneSec,
        settings,
        intervalMin,
    );
    watch.lane = nextParallelLane(state);
    state.parallel = [...(state.parallel ?? []), watch];
    compactPresetSeries(state);
    return watch;
}

export function addPlannedToParallelWatch(state: FtState, plannedId: string, settings: Settings): ParallelWatch | null {
    const { done, current, planned } = splitTower(state.tower);
    const index = planned.findIndex((block) => block.id === plannedId);
    if (index < 0) return null;
    const block = planned[index];
    if (block.kind !== 'focus' || block.addictive) return null;
    if (!canAddParallelWatch(state, block.quadrant ?? 'q1')) return null;
    planned.splice(index, 1);
    state.tower = joinTower(done, current, planned);
    const watch = makeParallelWatch(
        { title: block.title, quadrant: block.quadrant ?? 'q1', noteLink: block.noteLink, weight: block.weight, sourceId: block.sourceId },
        block.plannedSec,
        Math.max(0, block.doneSec ?? 0),
        settings,
    );
    watch.lane = nextParallelLane(state);
    state.parallel = [...(state.parallel ?? []), watch];
    compactPresetSeries(state);
    return watch;
}

/** Link legacy preset-derived cards (identified by presetSeries) to their preset source. */
export function adoptPresetSource(state: FtState, presetId: string, ...titles: (string | undefined)[]): void {
    const sourceId = `preset:${presetId}`;
    const names = new Set(titles.filter((title): title is string => typeof title === 'string' && title.trim().length > 0));
    if (names.size === 0) return;
    for (const block of state.pool) {
        if (!block.sourceId && block.presetSeries && names.has(block.presetSeries)) block.sourceId = sourceId;
    }
    for (const block of state.tower) {
        if (!block.sourceId && block.presetSeries && names.has(block.presetSeries)) block.sourceId = sourceId;
    }
}

/** Sync today's preset-derived card titles and unstarted durations after preset settings change. */
export function syncPresetSourceFields(
    state: FtState,
    sourceId: string,
    oldTitle: string | undefined,
    newTitle: string | undefined,
    newMinutes?: number,
    newQuadrant?: Quadrant,
    newAddictive?: boolean,
): void {
    const rename = Boolean(oldTitle && newTitle && oldTitle !== newTitle);
    const price = typeof newMinutes === 'number' && Number.isFinite(newMinutes) && newMinutes >= 1;
    const move = Boolean(newQuadrant && QUADRANTS.includes(newQuadrant));
    const addictive = newAddictive === true && newQuadrant === 'q4';
    if (!rename && !price && !move && !addictive) return;
    const applyTitle = (item: { title: string; presetSeries?: string }): void => {
        if (!rename || !oldTitle || !newTitle) return;
        if (item.presetSeries !== oldTitle) return;
        const suffix = item.title.startsWith(oldTitle) ? item.title.slice(oldTitle.length) : '';
        item.presetSeries = newTitle;
        item.title = `${newTitle}${suffix}`;
    };
    for (const block of state.pool) {
        if (block.sourceId !== sourceId && block.presetSeries !== oldTitle) continue;
        applyTitle(block);
        if (price) {
            block.remainingSec = Math.max(1, Math.round(newMinutes * 60));
        }
        if (move) block.quadrant = newQuadrant!;
        if (newAddictive !== undefined) {
            if (addictive) block.addictive = true;
            else delete block.addictive;
        } else if (move && newQuadrant !== 'q4') {
            delete block.addictive;
        }
    }
    for (const block of state.tower) {
        if (block.kind !== 'focus') continue;
        if (block.sourceId !== sourceId && block.presetSeries !== oldTitle) continue;
        applyTitle(block);
        if (block.status === 'planned') {
            if (price) {
                const done = Math.max(0, block.doneSec ?? 0);
                block.plannedSec = Math.max(1, Math.round(newMinutes * 60) - done);
            }
            if (move) block.quadrant = newQuadrant!;
            if (newAddictive === undefined || !addictive) {
                if (move && newQuadrant !== 'q4') delete block.addictive;
            } else block.addictive = true;
        }
    }
}

/** Apply one shared-source weight change to all of today's cards/blocks from the same source. */
export function propagateSourceWeight(state: FtState, sourceId: string, weight: number): void {
    if (!sourceId || !isTaskWeight(weight)) return;
    const w = Math.round(weight * 100) / 100;
    // Quadrant is authoritative; only sync the weight to cards whose quadrant
    // band actually contains it. Never move a card to another quadrant here.
    for (const block of state.pool) {
        if (block.sourceId === sourceId && weightInQuadrantBand(w, block.quadrant)) block.weight = w;
    }
    for (const block of state.tower) {
        if (block.kind !== 'focus' || block.sourceId !== sourceId || block.daily || block.pendingClassify) continue;
        if (weightInQuadrantBand(w, block.quadrant ?? 'q1')) block.weight = w;
    }
    for (const watch of state.parallel ?? []) {
        if (watch.sourceId === sourceId && weightInQuadrantBand(w, watch.quadrant)) watch.weight = w;
    }
}

/** Change one watched task's reminder interval immediately (1–240 minutes). */
export function updateParallelWatchInterval(state: FtState, watchId: string, minutes: number): ParallelWatch | null {
    if (!Number.isFinite(minutes)) return null;
    const watch = (state.parallel ?? []).find((item) => item.id === watchId);
    if (!watch) return null;
    const mins = Math.min(PARALLEL_INTERVAL_MAX_MIN, Math.max(1, Math.round(minutes)));
    const intervalMs = mins * 60000;
    const current = state.tower.find((block) => block.status === 'current');
    const handling = current?.parallelWatchId === watch.id;
    watch.intervalMs = intervalMs;
    if (watch.due) {
        watch.pulseRemainingMs = intervalMs;
    } else if (!handling) {
        watch.remainingMs = intervalMs;
    }
    return watch;
}

export function removeParallelWatchToPool(state: FtState, watchId: string): PoolBlock | null {
    const watches = state.parallel ?? [];
    const watch = watches.find((item) => item.id === watchId);
    if (!watch) return null;
    state.parallel = watches.filter((item) => item.id !== watchId);
    const poolBlock: PoolBlock = {
        id: uid('p'),
        title: watch.title,
        quadrant: watch.quadrant,
        remainingSec: Math.max(60, Math.round(watch.remainingSec > 0.5 ? watch.remainingSec : 60)),
        doneSec: Math.max(0, watch.handledSec),
        ...(watch.weight !== undefined ? { weight: watch.weight } : {}),
        ...(watch.sourceId ? { sourceId: watch.sourceId } : {}),
        ...(watch.noteLink ? { noteLink: watch.noteLink } : {}),
    };
    state.pool.push(poolBlock);
    compactPresetSeries(state);
    return poolBlock;
}

/** Start the open-ended handling segment for a watched task; caller pauses any main current first. */
/** Promote a watched parallel task to the main running task when nothing is running. */
export function promoteParallelWatchToMain(state: FtState, watchId: string, now: number): TowerBlock | null {
    const watches = state.parallel ?? [];
    const watch = watches.find((item) => item.id === watchId);
    const { done, current, planned } = splitTower(state.tower);
    if (!watch || current) return null;
    state.parallel = watches.filter((item) => item.id !== watchId);
    const started: TowerBlock = {
        id: uid('p'),
        title: watch.title,
        kind: 'focus',
        quadrant: watch.quadrant,
        plannedSec: Math.max(60, Math.round(watch.remainingSec)),
        doneSec: Math.max(0, watch.handledSec ?? 0),
        status: 'current',
        elapsedSec: 0,
        runningSince: now,
        ...(watch.weight !== undefined ? { weight: watch.weight } : {}),
        sourceId: watch.sourceId ?? `task:${watch.id}`,
        chainId: uid('ch'),
        ...(watch.noteLink ? { noteLink: watch.noteLink } : {}),
    };
    state.tower = joinTower(done, started, planned);
    state.lastActiveAt = now;
    return started;
}

export function startParallelHandling(state: FtState, watchId: string, now: number, parentChainId?: string): TowerBlock | null {
    const watch = (state.parallel ?? []).find((item) => item.id === watchId);
    if (!watch) return null;
    const { done, current, planned } = splitTower(state.tower);
    if (current) return null;
    const started: TowerBlock = {
        id: uid('p'),
        title: watch.title,
        kind: 'focus',
        quadrant: watch.quadrant,
        plannedSec: 0,
        doneSec: 0,
        status: 'current',
        elapsedSec: 0,
        runningSince: now,
        openEnded: true,
        parallelWatchId: watch.id,
        ...(watch.weight !== undefined ? { weight: watch.weight } : {}),
        sourceId: watch.sourceId ?? `task:${watch.id}`,
        chainId: uid('ch'),
        ...(parentChainId ? { parentChainId } : {}),
        ...(watch.noteLink ? { noteLink: watch.noteLink } : {}),
    };
    state.tower = joinTower(done, started, planned);
    state.lastActiveAt = now;
    watch.eligible = false;
    return started;
}

function finishParallelHandlingInternal(
    state: FtState,
    now: number,
    mode: 'temporary' | 'final',
    actualSecOverride?: number,
): TowerBlock | null {
    const { done, current, planned } = splitTower(state.tower);
    if (!current || !current.openEnded || !current.parallelWatchId) return null;
    const watchId = current.parallelWatchId;
    const wallElapsed = Math.max(0, currentElapsedSec(current, now));
    const elapsedSec = clampRecordedSec(wallElapsed, actualSecOverride);
    const startMs = now - wallElapsed * 1000;
    const ended: TowerBlock = {
        ...current,
        status: 'done',
        actualSec: elapsedSec,
        startedAt: startMs,
        endedAt: startMs + elapsedSec * 1000,
        openEnded: undefined,
        parallelWatchId: watchId,
        parallel: true,
        doneSec: undefined,
        elapsedSec: undefined,
        runningSince: undefined,
    };
    done.push(ended);
    state.tower = joinTower(done, null, planned);
    state.lastActiveAt = now;
    const watches = state.parallel ?? [];
    const watch = watches.find((item) => item.id === watchId);
    if (watch) {
        watch.handledSec = Math.max(0, watch.handledSec) + elapsedSec;
        watch.handledCount = Math.max(0, watch.handledCount) + 1;
        watch.remainingSec = Math.max(0, watch.remainingSec - elapsedSec);
        if (mode === 'final') {
            state.parallel = watches.filter((item) => item.id !== watchId);
        } else {
            watch.due = false;
            watch.pulseRemainingMs = 0;
            watch.eligible = false;
            watch.remainingMs = watch.intervalMs > 0 ? watch.intervalMs : 10 * 60000;
        }
    }
    return ended;
}

export function finishParallelHandling(
    state: FtState,
    now: number,
    mode: 'temporary' | 'final',
    actualSecOverride?: number,
): TowerBlock | null {
    return finishParallelHandlingInternal(state, now, mode, actualSecOverride);
}

export interface ParallelTickResult {
    dueEvents: ParallelWatch[];
    pulseEvents: ParallelWatch[];
}

/**
 * Advance parallel-watch reminders using active eligible time only. Runs while a
 * Q1/Q3 main focus block is active; paused while waiting/handling/sleeping.
 */
export function tickParallelWatches(
    state: FtState,
    now: number,
    lastTickAt: number,
    settings: Settings,
): ParallelTickResult {
    const dueEvents: ParallelWatch[] = [];
    const pulseEvents: ParallelWatch[] = [];
    const watches = state.parallel ?? [];
    if (watches.length === 0) return { dueEvents, pulseEvents };
    let deltaMs = 0;
    if (Number.isFinite(lastTickAt) && now > lastTickAt) {
        const gap = now - lastTickAt;
        if (gap <= 5000) deltaMs = gap;
    }
    const fallbackIntervalMs = parallelIntervalMs(settings);
    const current = state.tower.find((block) => block.status === 'current');
    const handlingId = current?.parallelWatchId ?? null;
    const eligibleQuads = parallelMainEligible(current);
    for (const watch of watches) {
        const watchIntervalMs = watch.intervalMs > 0 && Number.isFinite(watch.intervalMs)
            ? watch.intervalMs
            : fallbackIntervalMs;
        if (!(watch.intervalMs > 0) || !Number.isFinite(watch.intervalMs)) watch.intervalMs = watchIntervalMs;
        if (handlingId === watch.id) {
            watch.eligible = false;
            continue;
        }
        if (!eligibleQuads.includes(watch.quadrant)) {
            watch.eligible = false;
            continue;
        }
        const wasEligible = watch.eligible === true;
        watch.eligible = true;
        if (!watch.due) {
            if (!(watch.remainingMs > 0) || !Number.isFinite(watch.remainingMs)) {
                watch.remainingMs = watchIntervalMs;
            }
            watch.remainingMs = Math.max(0, watch.remainingMs - deltaMs);
            if (watch.remainingMs <= 0) {
                watch.remainingMs = 0;
                watch.due = true;
                watch.pulseRemainingMs = watchIntervalMs;
                dueEvents.push(watch);
            }
            continue;
        }
        if (!wasEligible) {
            // Becoming eligible again (e.g. after handling a parallel watch)
            // starts a fresh interval; do not beep immediately.
            watch.pulseRemainingMs = watchIntervalMs;
            continue;
        }
        if (!(watch.pulseRemainingMs > 0) || !Number.isFinite(watch.pulseRemainingMs)) {
            watch.pulseRemainingMs = watchIntervalMs;
        }
        watch.pulseRemainingMs = Math.max(0, watch.pulseRemainingMs - deltaMs);
        if (watch.pulseRemainingMs <= 0) {
            watch.pulseRemainingMs = watchIntervalMs;
            pulseEvents.push(watch);
        }
    }
    return { dueEvents, pulseEvents };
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
        ...(poolBlock.weight !== undefined ? { weight: poolBlock.weight } : {}),
        sourceId: poolBlock.sourceId ?? `task:${poolBlock.id}`,
        chainId: poolBlock.chainId ?? uid('ch'),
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
    input: { title: string; minutes: number; quadrant: Quadrant; presetId?: string; noteLink?: string; presetSeries?: string; seriesOrder?: number; weight?: number; sourceId?: string; chainId?: string; addictive?: boolean },
): PoolBlock {
    const title = input.title.trim();
    const minutes = Number.isFinite(input.minutes) ? Math.min(1440, Math.max(1, Math.round(input.minutes))) : 25;
    const noteLink = cleanLink(input.noteLink);
    const id = uid('p');
    const quadrant = input.quadrant;
    const block: PoolBlock = {
        id,
        title: title || 'Untitled',
        quadrant,
        remainingSec: minutes * 60,
        doneSec: 0,
        ...(weightInQuadrantBand(input.weight, quadrant) ? { weight: Math.round(input.weight! * 100) / 100 } : {}),
        sourceId: input.sourceId ?? `task:${id}`,
        chainId: input.chainId ?? uid('ch'),
        ...(noteLink ? { noteLink } : {}),
        ...(input.presetSeries ? { presetSeries: input.presetSeries, seriesOrder: input.seriesOrder ?? 0 } : {}),
        ...(quadrant === 'q4' && input.addictive ? { addictive: true } : {}),
    };
    state.pool.push(block);
    return block;
}

export function updatePoolBlock(
    state: FtState,
    id: string,
    patch: { title?: string; minutes?: number; quadrant?: Quadrant; noteLink?: string; weight?: number; addictive?: boolean },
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
    if (patch.quadrant && QUADRANTS.includes(patch.quadrant) && patch.quadrant !== block.quadrant) {
        block.quadrant = patch.quadrant;
        if (block.weight !== undefined && !weightInQuadrantBand(block.weight, block.quadrant)) delete block.weight;
        if (block.quadrant !== 'q4') delete block.addictive;
    }
    if (weightInQuadrantBand(patch.weight, block.quadrant)) {
        const w = Math.round(patch.weight! * 100) / 100;
        block.sourceId = block.sourceId ?? `task:${block.id}`;
        propagateSourceWeight(state, block.sourceId, w);
        block.weight = w;
    }
    if ('noteLink' in patch) {
        const link = cleanLink(patch.noteLink);
        if (link) block.noteLink = link;
        else delete block.noteLink;
    }
    if ('addictive' in patch) {
        if (patch.addictive && block.quadrant === 'q4') block.addictive = true;
        else delete block.addictive;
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

function seriesProps(source: { presetSeries?: string; seriesOrder?: number; addictive?: boolean }): { presetSeries?: string; seriesOrder?: number; addictive?: boolean } {
    return {
        ...(source.presetSeries ? { presetSeries: source.presetSeries, seriesOrder: source.seriesOrder ?? 0 } : {}),
        ...(source.addictive ? { addictive: true } : {}),
    };
}

function nextSeriesOrder(state: FtState, series: string): number {
    let max = 0;
    for (const block of [...state.tower, ...state.pool]) {
        if ('mergedInto' in block && block.mergedInto) continue;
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
    // Repair legacy continuations/extra-time blocks created before series
    // fields were preserved: adopt their parent's presetSeries/seriesOrder so
    // they stay in the same numbered series instead of drifting into a
    // separate title group and colliding with an existing number.
    const live = [...state.tower, ...state.pool];
    const byChain = new Map<string, { series: string; order: number; id: string }>();
    const byTitle = new Map<string, { series: string; order: number }>();
    for (const block of live) {
        if (!block.presetSeries || typeof block.seriesOrder !== 'number') continue;
        if (block.chainId && !byChain.has(block.chainId)) {
            byChain.set(block.chainId, { series: block.presetSeries, order: block.seriesOrder, id: block.id });
        }
        if (!byTitle.has(block.title)) byTitle.set(block.title, { series: block.presetSeries, order: block.seriesOrder });
    }
    for (const block of live) {
        if (block.presetSeries || 'remainingMs' in block || ('kind' in block && block.kind !== 'focus')) continue;
        const chain = block.chainId ? byChain.get(block.chainId) : undefined;
        if (chain) {
            block.presetSeries = chain.series;
            block.seriesOrder = chain.order;
            if (!('continuationOf' in block && block.continuationOf) && chain.id !== block.id) {
                (block as TowerBlock).continuationOf = chain.id;
            }
            continue;
        }
        const title = byTitle.get(block.title);
        if (title) {
            block.presetSeries = title.series;
            block.seriesOrder = title.order;
        }
    }

    const groups = new Map<string, Array<{ item: PoolBlock | TowerBlock; order: number; pos: number }>>();
    [...state.tower, ...state.pool].forEach((block, pos) => {
        if ('mergedInto' in block && block.mergedInto) return;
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
        const titleByOrigin = new Map<string, string>();
        const orderByOrigin = new Map<string, number>();
        let primaryIndex = 0;
        for (const entry of entries) {
            const origin = 'continuationOf' in entry.item ? entry.item.continuationOf : undefined;
            if (!origin) {
                const title = series + toChineseNumeral(++primaryIndex);
                entry.item.title = title;
                entry.item.seriesOrder = primaryIndex;
                titleByOrigin.set(entry.item.id, title);
                orderByOrigin.set(entry.item.id, primaryIndex);
            }
        }
        for (const entry of entries) {
            const origin = 'continuationOf' in entry.item ? entry.item.continuationOf : undefined;
            if (origin && titleByOrigin.has(origin)) {
                entry.item.title = titleByOrigin.get(origin)!;
                entry.item.seriesOrder = orderByOrigin.get(origin)!;
            }
        }
    }

    // Never let unseriesed legacy blocks collide with titles owned by a
    // preset series (e.g. an old "错题三" left over before series migration).
    const seriesBases = new Set(groups.keys());
    const seriesTitles = new Set<string>();
    for (const entries of groups.values()) {
        for (const entry of entries) seriesTitles.add(entry.item.title);
    }

    // Any live tasks sharing a base title (manual tasks, plan-extra blocks,
    // watches) get the same continuous Chinese-numeral series. An unnumbered
    // predecessor becomes 一 before the newcomer takes 二; continuations keep
    // their parent's number; archived history is untouched.
    const stripNum = (title: string): string => title.replace(/[一二三四五六七八九十百零]+$/, '') || title;
    const generic = new Set(['Untitled', 'Urgent placeholder', 'Pending classification', 'Daily', 'Short break', 'Long break']);
    const dupGroups = new Map<string, Array<{ item: PoolBlock | TowerBlock | ParallelWatch; order: number; pos: number }>>();
    [...state.tower, ...state.pool, ...(state.parallel ?? [])].forEach((item, pos) => {
        if ('mergedInto' in item && item.mergedInto) return;
        if ('presetSeries' in item && item.presetSeries) return;
        if (!('remainingMs' in item) && 'kind' in item && item.kind !== 'focus') return;
        const base = stripNum(item.title);
        if (!base.trim() || generic.has(base) || seriesBases.has(base) || seriesTitles.has(item.title)) return;
        const order = 'seriesOrder' in item && typeof item.seriesOrder === 'number' && Number.isFinite(item.seriesOrder)
            ? item.seriesOrder : pos;
        const list = dupGroups.get(base) ?? [];
        list.push({ item, order, pos });
        dupGroups.set(base, list);
    });
    for (const [base, entries] of dupGroups) {
        if (entries.length < 2) continue;
        entries.sort((a, b) => a.order - b.order || a.pos - b.pos);
        const titleByOrigin = new Map<string, string>();
        let idx = 0;
        for (const entry of entries) {
            const origin = 'continuationOf' in entry.item ? entry.item.continuationOf : undefined;
            if (!origin) {
                const title = base + toChineseNumeral(++idx);
                entry.item.title = title;
                titleByOrigin.set(entry.item.id, title);
            }
        }
        for (const entry of entries) {
            const origin = 'continuationOf' in entry.item ? entry.item.continuationOf : undefined;
            if (origin && titleByOrigin.has(origin)) entry.item.title = titleByOrigin.get(origin)!;
        }
    }
}

/** Done fragments shorter than `minRecordMin` are merged into an adjacent full block. */
export function isMergedShortBlock(block: TowerBlock, settings: Settings): boolean {
    const minMin = settings.minRecordMin ?? 0;
    if (minMin <= 0 || block.status !== 'done') return false;
    const sec = block.startedAt !== undefined && block.endedAt !== undefined
        ? (block.endedAt - block.startedAt) / 1000
        : (block.actualSec ?? 0);
    return sec < minMin * 60;
}

const MERGE_TOL_MS = 120000;

/**
 * Host rule (tower bottom = earlier / 下, top = later / 上): a short fragment
 * only ever merges into one of the two immediately adjacent full-size blocks;
 * prefer the lower neighbour so a newly started upper task never gets stray
 * time prepended, falling back to the upper neighbour only when no lower task
 * is within 2 minutes. Hosts are never short fragments themselves.
 */
export function mergeHostForShortBlock(
    state: FtState,
    block: TowerBlock,
    settings: Settings,
): TowerBlock | null {
    const interval = block.startedAt !== undefined && block.endedAt !== undefined
        ? { start: block.startedAt, end: block.endedAt }
        : null;
    if (!interval) return null;
    const hosts = state.tower.filter(
        (item) => item.id !== block.id
            && !isMergedShortBlock(item, settings)
            && item.startedAt !== undefined
            && item.endedAt !== undefined,
    );
    let lower: TowerBlock | null = null;
    let lowerGap = Infinity;
    let upper: TowerBlock | null = null;
    let upperGap = Infinity;
    for (const item of hosts) {
        const s = item.startedAt!;
        const e = item.endedAt!;
        const downGap = interval.start - e;
        if (downGap >= -1000 && downGap < lowerGap) { lowerGap = downGap; lower = item; }
        const upGap = s - interval.end;
        if (upGap >= -1000 && upGap < upperGap) { upperGap = upGap; upper = item; }
    }
    return lower && lowerGap <= MERGE_TOL_MS ? lower : (upper && upperGap <= MERGE_TOL_MS ? upper : null);
}

/**
 * Mark short done fragments as merged into their host and give them the host's
 * name and series so they never occupy their own number. Call after
 * compactPresetSeries so the host's number is already final.
 */
export function normalizeMergedShortBlocks(state: FtState, settings: Settings): void {
    const hosts = new Map<string, TowerBlock | null>();
    for (const block of state.tower) {
        if (!isMergedShortBlock(block, settings)) {
            delete block.mergedInto;
            continue;
        }
        const host = mergeHostForShortBlock(state, block, settings);
        hosts.set(block.id, host);
        if (!host) {
            delete block.mergedInto;
            continue;
        }
        block.mergedInto = host.id;
        block.title = host.title;
        if (host.presetSeries) {
            block.presetSeries = host.presetSeries;
            block.seriesOrder = host.seriesOrder;
        } else {
            delete block.presetSeries;
            delete block.seriesOrder;
        }
    }
}

/** Add one preset instance to a quadrant pool with today's next number in that series. */
export function addPresetInstanceToPool(
    state: FtState,
    preset: { id?: string; title: string; minutes: number; quadrant: Quadrant; weight?: number; addictive?: boolean },
    targetQuadrant?: Quadrant,
): PoolBlock {
    const series = preset.title.trim() || 'Untitled';
    const quadrant = targetQuadrant ?? preset.quadrant;
    const block = addPoolBlock(state, {
        title: series,
        minutes: preset.minutes,
        quadrant,
        presetSeries: series,
        seriesOrder: nextSeriesOrder(state, series),
        ...(isTaskWeight(preset.weight) ? { weight: preset.weight } : {}),
        ...(preset.addictive && quadrant === 'q4' ? { addictive: true } : {}),
        ...(preset.id ? { sourceId: `preset:${preset.id}` } : {}),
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
function clampRecordedSec(wallElapsed: number, override?: number): number {
    if (typeof override === 'number' && Number.isFinite(override)) {
        return Math.max(0, Math.min(wallElapsed, override));
    }
    return Math.max(0, wallElapsed);
}

function pauseParts(
    current: TowerBlock,
    now: number,
    remainderId: string,
    actualSecOverride?: number,
    suppressRemainder = false,
): { doneBlock: TowerBlock | null; plannedRemainder: TowerBlock | null } {
    const wallElapsed = currentElapsedSec(current, now);
    const elapsedSec = clampRecordedSec(wallElapsed, actualSecOverride);
    const priorDone = Math.max(0, current.doneSec ?? 0);
    const startMs = now - wallElapsed * 1000;
    const chainId = current.chainId ?? uid('ch');
    const sourceId = current.sourceId ?? `task:${current.id}`;
    let doneBlock: TowerBlock | null = null;
    if (current.openEnded) {
        if (current.parallelWatchId) {
            const finished: TowerBlock = {
                ...current,
                status: 'done',
                actualSec: elapsedSec,
                startedAt: startMs,
                endedAt: startMs + elapsedSec * 1000,
                elapsedSec: undefined,
                runningSince: undefined,
                openEnded: undefined,
                parallelWatchId: current.parallelWatchId,
                parallel: true,
            };
            return { doneBlock: finished, plannedRemainder: null };
        }
        const pending: TowerBlock = {
            ...current,
            status: 'done',
            actualSec: elapsedSec,
            startedAt: startMs,
            endedAt: startMs + elapsedSec * 1000,
            elapsedSec: undefined,
            runningSince: undefined,
            openEnded: undefined,
            pendingClassify: true,
        };
        delete pending.quadrant;
        return { doneBlock: pending, plannedRemainder: null };
    }
    if (elapsedSec >= 1) {
        doneBlock = {
            ...current,
            status: 'done',
            actualSec: elapsedSec,
            startedAt: startMs,
            endedAt: startMs + elapsedSec * 1000,
            elapsedSec: undefined,
            runningSince: undefined,
            chainId,
            sourceId,
        };
    }
    let plannedRemainder: TowerBlock | null = null;
    if (!suppressRemainder && current.kind === 'focus' && !current.openEnded) {
        const remainingSec = current.plannedSec - elapsedSec;
        // Sub-minute leftovers are not worth a separate planned block.
        if (remainingSec >= 60) {
            plannedRemainder = {
                id: remainderId,
                title: current.title,
                kind: 'focus',
                quadrant: current.quadrant ?? 'q1',
                plannedSec: remainingSec,
                doneSec: priorDone + elapsedSec,
                status: 'planned',
                ...(isTaskWeight(current.weight) ? { weight: current.weight } : {}),
                sourceId,
                chainId,
                ...(current.noteLink ? { noteLink: current.noteLink } : {}),
                ...seriesProps(current),
                continuationOf: current.continuationOf ?? current.id,
            };
        }
    }
    return { doneBlock, plannedRemainder };
}

function pauseCurrentInternal(
    state: FtState,
    now: number,
    actualSecOverride?: number,
    suppressRemainder = false,
): PauseResult {
    const runningNow = state.tower.find((block) => block.status === 'current');
    if (runningNow?.openEnded && runningNow.parallelWatchId) {
        const doneBlock = finishParallelHandlingInternal(state, now, 'temporary', actualSecOverride);
        state.lastActiveAt = now;
        return { done: doneBlock, plannedRemainder: null, hadCurrent: true };
    }
    const { done, current, planned } = splitTower(state.tower);
    state.lastActiveAt = now;
    if (!current) return { done: null, plannedRemainder: null, hadCurrent: false };
    const { doneBlock, plannedRemainder } = pauseParts(current, now, uid('p'), actualSecOverride, suppressRemainder);
    if (doneBlock) done.push(doneBlock);
    if (plannedRemainder) planned.unshift(plannedRemainder);
    state.tower = joinTower(done, null, planned);
    return { done: doneBlock, plannedRemainder, hadCurrent: true };
}

export function pauseCurrent(
    state: FtState,
    now: number,
    actualSecOverride?: number,
    suppressRemainder = false,
): PauseResult {
    return pauseCurrentInternal(state, now, actualSecOverride, suppressRemainder);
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
export interface PlannedExtraResult {
    ended: TowerBlock;
    next: TowerBlock;
}

/**
 * End the running focus block now (locking elapsed time as a done segment) and
 * create a fresh block for the same task with the user-supplied minutes at the
 * TOP of the reserved queue (first planned block, ready to start next).
 */
export function planExtraBlock(
    state: FtState,
    now: number,
    minutes: number,
    recordedSecOverride?: number,
): PlannedExtraResult | null {
    const current = state.tower.find((block) => block.status === 'current');
    if (!current || current.kind !== 'focus' || current.openEnded) return null;
    if (!Number.isFinite(minutes) || minutes < 1 || minutes > 1440) return null;
    const mins = Math.round(minutes);
    if (mins < 1) return null;
    const ended = completeCurrent(state, now, recordedSecOverride);
    if (!ended) return null;
    const { done, current: nextCurrent, planned } = splitTower(state.tower);
    const sourceId = current.sourceId ?? `task:${current.id}`;
    if (ended) ended.sourceId = sourceId;
    const next: TowerBlock = {
        id: uid('p'),
        title: current.title,
        kind: 'focus',
        quadrant: current.quadrant ?? 'q1',
        plannedSec: mins * 60,
        doneSec: 0,
        status: 'planned',
        ...(isTaskWeight(current.weight) ? { weight: current.weight } : {}),
        sourceId,
        chainId: current.chainId ?? uid('ch'),
        ...(current.presetSeries
            ? {
                presetSeries: current.presetSeries,
                seriesOrder: current.seriesOrder,
                continuationOf: current.continuationOf ?? current.id,
            }
            : {}),
        ...(current.noteLink ? { noteLink: current.noteLink } : {}),
    };
    planned.unshift(next);
    state.tower = joinTower(done, nextCurrent, planned);
    compactPresetSeries(state);
    state.lastActiveAt = now;
    return { ended, next };
}

/**
 * Create a same-name planned block at the END of the reserved queue from a
 * done or running tower block, preserving quadrant, weight, preset series and
 * note link. Re-numbering (unnumbered → 一 / 二, or next number) is handled by
 * compactPresetSeries.
 */
export function createSameNamePlannedBlock(state: FtState, blockId: string): TowerBlock | null {
    const source = state.tower.find((b) => b.id === blockId);
    if (!source || (source.status !== 'done' && source.status !== 'current')) return null;
    if (source.kind !== 'focus' || source.openEnded) return null;
    const { done, current, planned } = splitTower(state.tower);
    const next: TowerBlock = {
        id: uid('p'),
        title: source.title,
        kind: 'focus',
        quadrant: source.quadrant ?? 'q1',
        plannedSec: Math.max(60, Math.round(source.plannedSec)),
        doneSec: 0,
        status: 'planned',
        ...(isTaskWeight(source.weight) ? { weight: source.weight } : {}),
        ...(source.sourceId ? { sourceId: source.sourceId } : {}),
        ...(source.presetSeries
            ? { presetSeries: source.presetSeries, seriesOrder: nextSeriesOrder(state, source.presetSeries) }
            : {}),
        ...(source.noteLink ? { noteLink: source.noteLink } : {}),
    };
    planned.push(next);
    state.tower = joinTower(done, current, planned);
    compactPresetSeries(state);
    return next;
}

/** Finish the running block now; optionally record a smaller actual duration (overtime edit). */
export function completeCurrent(state: FtState, now: number, actualSecOverride?: number): TowerBlock | null {
    const runningNow = state.tower.find((block) => block.status === 'current');
    if (runningNow?.openEnded && runningNow.parallelWatchId) {
        return finishParallelHandlingInternal(state, now, 'temporary', actualSecOverride);
    }
    const { done, current, planned } = splitTower(state.tower);
    if (!current) return null;
    const wallElapsed = Math.max(0, currentElapsedSec(current, now));
    const elapsedSec = clampRecordedSec(wallElapsed, actualSecOverride);
    const startMs = now - wallElapsed * 1000;
    const doneBlock: TowerBlock = {
        ...current,
        status: 'done',
        actualSec: elapsedSec,
        startedAt: startMs,
        endedAt: startMs + elapsedSec * 1000,
        doneSec: undefined,
        elapsedSec: undefined,
        runningSince: undefined,
        sourceId: current.sourceId ?? `task:${current.id}`,
        chainId: current.chainId ?? uid('ch'),
    };
    done.push(doneBlock);
    state.tower = joinTower(done, null, planned);
    state.lastActiveAt = now;
    return doneBlock;
}

/** Start the first reserved block automatically (used after explicit completion). */
export function startNextPlanned(state: FtState, now: number): TowerBlock | null {
    const { done, current, planned } = splitTower(state.tower);
    if (current || planned.length === 0) return null;
    const [next] = planned.splice(0, 1);
    const started: TowerBlock = {
        ...next,
        status: 'current',
        elapsedSec: 0,
        runningSince: now,
        actualSec: undefined,
        startedAt: undefined,
        endedAt: undefined,
        sourceId: next.sourceId ?? `task:${next.id}`,
        chainId: next.chainId ?? uid('ch'),
    };
    state.tower = joinTower(done, started, planned);
    state.lastActiveAt = now;
    return started;
}

export interface StartUrgentResult {
    started: TowerBlock | null;
    alreadyActive: boolean;
    pausedDone: TowerBlock | null;
    pausedRemainder: TowerBlock | null;
}

/** Start an open-ended urgent placeholder immediately, pausing any running block first. */
export function startUrgentPlaceholder(state: FtState, now: number): StartUrgentResult {
    const existing = state.tower.find((block) => block.status === 'current');
    if (existing?.openEnded && !existing.parallelWatchId) {
        return { started: null, alreadyActive: true, pausedDone: null, pausedRemainder: null };
    }
    const paused = existing ? pauseCurrentInternal(state, now) : { done: null, plannedRemainder: null, hadCurrent: false };
    const { done, planned } = splitTower(state.tower);
    const started: TowerBlock = {
        id: uid('p'),
        title: 'Urgent placeholder',
        kind: 'focus',
        plannedSec: 0,
        status: 'current',
        elapsedSec: 0,
        runningSince: now,
        openEnded: true,
    };
    state.tower = joinTower(done, started, planned);
    state.lastActiveAt = now;
    return {
        started,
        alreadyActive: false,
        pausedDone: paused.done,
        pausedRemainder: paused.plannedRemainder,
    };
}

/** Stop the open-ended urgent placeholder at `now`, leaving a done block waiting for classification. */
export function stopUrgentPlaceholder(state: FtState, now: number, actualSecOverride?: number): TowerBlock | null {
    const { done, current, planned } = splitTower(state.tower);
    if (!current || !current.openEnded || current.parallelWatchId) return null;
    const wallElapsed = Math.max(0, currentElapsedSec(current, now));
    const elapsedSec = clampRecordedSec(wallElapsed, actualSecOverride);
    const startMs = now - wallElapsed * 1000;
    const ended: TowerBlock = {
        ...current,
        status: 'done',
        actualSec: elapsedSec,
        startedAt: startMs,
        endedAt: startMs + elapsedSec * 1000,
        elapsedSec: undefined,
        runningSince: undefined,
        openEnded: undefined,
        doneSec: undefined,
        pendingClassify: true,
    };
    delete ended.quadrant;
    done.push(ended);
    state.tower = joinTower(done, null, planned);
    state.lastActiveAt = now;
    return ended;
}

/** Fill title / category (quadrant or fifth daily) for a stopped urgent placeholder. */
export function classifyUrgentBlock(
    state: FtState,
    id: string,
    input: { title: string; category: Quadrant | 'daily'; actualSec?: number },
): TowerBlock | null {
    const block = state.tower.find((item) => item.id === id && item.status === 'done' && item.pendingClassify);
    if (!block) return null;
    const title = input.title.trim();
    if (!title) return null;
    if (input.category !== 'daily' && !(QUADRANTS as string[]).includes(input.category)) return null;
    if (typeof input.actualSec === 'number' && Number.isFinite(input.actualSec) && input.actualSec > 0) {
        const start = block.startedAt ?? Date.now();
        const endedAt = block.endedAt ?? start + (block.actualSec ?? 0) * 1000;
        const maxSec = Math.max(1, (endedAt - start) / 1000);
        block.actualSec = Math.max(0.1, Math.min(maxSec, input.actualSec));
        block.endedAt = start + block.actualSec * 1000;
    }
    block.title = title.slice(0, 200);
    block.pendingClassify = undefined;
    if (input.category === 'daily') {
        block.daily = true;
        delete block.quadrant;
        delete block.weight;
    } else {
        block.quadrant = input.category;
        delete block.daily;
    }
    return block;
}

/** Pull a pending pool block straight into the current slot, pausing first. */
export function startPoolBlock(state: FtState, poolId: string, now: number): boolean {
    const poolIndex = state.pool.findIndex((block) => block.id === poolId);
    if (poolIndex < 0) return false;
    if (!canForceInterrupt(state, state.pool[poolIndex])) return false;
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
        ...(poolBlock.weight !== undefined ? { weight: poolBlock.weight } : {}),
        sourceId: poolBlock.sourceId ?? `task:${poolBlock.id}`,
        chainId: poolBlock.chainId ?? uid('ch'),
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
    if (!canForceInterrupt(state, target)) return false;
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
        sourceId: moved.sourceId ?? `task:${moved.id}`,
        chainId: moved.chainId ?? uid('ch'),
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

/**
 * Backfill an unrecorded time gap as a completed block, using a pool card's
 * identity and the given [startMs, endMs] window. Used when dropping a card
 * onto a blank region of the tower to record work after the fact.
 */
export function backfillDoneBlock(
    state: FtState,
    poolId: string,
    startMs: number,
    endMs: number,
): TowerBlock | null {
    const poolIndex = state.pool.findIndex((block) => block.id === poolId);
    if (poolIndex < 0) return null;
    const [poolBlock] = state.pool.splice(poolIndex, 1);
    const start = Math.min(startMs, endMs);
    const end = Math.max(startMs, endMs);
    const done: TowerBlock = {
        id: poolBlock.id,
        title: poolBlock.title,
        kind: 'focus',
        quadrant: poolBlock.quadrant,
        plannedSec: Math.max(1, poolBlock.remainingSec),
        doneSec: poolBlock.doneSec,
        status: 'done',
        actualSec: Math.max(0, (end - start) / 1000),
        startedAt: start,
        endedAt: end,
        ...(poolBlock.weight !== undefined ? { weight: poolBlock.weight } : {}),
        sourceId: poolBlock.sourceId ?? `task:${poolBlock.id}`,
        chainId: poolBlock.chainId ?? uid('ch'),
        ...(poolBlock.noteLink ? { noteLink: poolBlock.noteLink } : {}),
        ...seriesProps(poolBlock),
    };
    const { done: existingDone, current, planned } = splitTower(state.tower);
    existingDone.push(done);
    existingDone.sort((a, b) => (a.startedAt ?? 0) - (b.startedAt ?? 0));
    state.tower = joinTower(existingDone, current, planned);
    compactPresetSeries(state);
    return done;
}

/** Delete a completed block as if no work had been recorded. */
export function deleteDoneBlock(state: FtState, id: string): TowerBlock | null {
    const { done, current, planned } = splitTower(state.tower);
    const index = done.findIndex((block) => block.id === id);
    if (index < 0) return null;
    const removed = done.splice(index, 1)[0];
    state.tower = joinTower(done, current, planned);
    compactPresetSeries(state);
    return removed;
}

export function updatePlannedBlock(
    state: FtState,
    id: string,
    patch: { title?: string; minutes?: number; quadrant?: Quadrant; noteLink?: string; weight?: number },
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
    if (block.kind === 'focus' && patch.quadrant && QUADRANTS.includes(patch.quadrant) && patch.quadrant !== block.quadrant) {
        block.quadrant = patch.quadrant;
        if (block.weight !== undefined && !weightInQuadrantBand(block.weight, block.quadrant)) delete block.weight;
    }
    if (block.kind === 'focus' && weightInQuadrantBand(patch.weight, block.quadrant ?? 'q1')) {
        const w = Math.round(patch.weight! * 100) / 100;
        block.sourceId = block.sourceId ?? `task:${block.id}`;
        propagateSourceWeight(state, block.sourceId, w);
        block.weight = w;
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

/** Edit a completed focus block (title, actual minutes, quadrant/daily, note link). */
export function updateDoneBlock(
    state: FtState,
    id: string,
    patch: { title?: string; minutes?: number; category?: Quadrant | 'daily'; noteLink?: string; weight?: number },
): TowerBlock | null {
    const block = state.tower.find((item) => item.id === id && item.status === 'done' && item.kind === 'focus' && !item.pendingClassify);
    if (!block) return null;
    if (typeof patch.title === 'string' && patch.title.trim()) block.title = patch.title.trim().slice(0, 200);
    if (typeof patch.minutes === 'number' && Number.isFinite(patch.minutes)) {
        const nextActual = Math.max(6, Math.min(1440 * 60, Math.round(patch.minutes * 60)));
        const oldActual = block.actualSec ?? 0;
        const started = block.startedAt ?? (block.endedAt !== undefined ? block.endedAt - oldActual * 1000 : undefined);
        block.actualSec = nextActual;
        if (started !== undefined) {
            block.startedAt = started;
            block.endedAt = started + nextActual * 1000;
        }
    }
    if (patch.category === 'daily') {
        block.daily = true;
        delete block.quadrant;
        delete block.weight;
    } else if (patch.category && QUADRANTS.includes(patch.category)) {
        if (patch.category !== block.quadrant) {
            block.quadrant = patch.category;
            if (block.weight !== undefined && !weightInQuadrantBand(block.weight, block.quadrant)) delete block.weight;
        }
        delete block.daily;
        if (weightInQuadrantBand(patch.weight, block.quadrant)) {
            const w = Math.round(patch.weight! * 100) / 100;
            block.sourceId = block.sourceId ?? `task:${block.id}`;
            propagateSourceWeight(state, block.sourceId, w);
            block.weight = w;
        }
    } else if (weightInQuadrantBand(patch.weight, block.quadrant ?? 'q1')) {
        delete block.daily;
        const w = Math.round(patch.weight! * 100) / 100;
        block.sourceId = block.sourceId ?? `task:${block.id}`;
        propagateSourceWeight(state, block.sourceId, w);
        block.weight = w;
    }
    if ('noteLink' in patch) {
        const link = cleanLink(patch.noteLink);
        if (link) block.noteLink = link;
        else delete block.noteLink;
    }
    return block;
}

/** Edit the actual minutes of a completed break block. */
export function updateDoneBreakDuration(state: FtState, id: string, minutes: number): boolean {
    if (!Number.isFinite(minutes)) return false;
    const block = state.tower.find((item) => item.id === id && item.status === 'done' && item.kind !== 'focus');
    if (!block) return false;
    const nextActual = Math.max(6, Math.min(240 * 60, Math.round(minutes * 60)));
    const oldActual = block.actualSec ?? 0;
    const started = block.startedAt ?? (block.endedAt !== undefined ? block.endedAt - oldActual * 1000 : undefined);
    block.actualSec = nextActual;
    if (started !== undefined) block.startedAt = started;
    if (started !== undefined) block.endedAt = started + nextActual * 1000;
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

export interface BreakReminderState {
    workSinceBreakSec: number;
    shortBreaksSinceLong: number;
    due: 'short' | 'long' | null;
}

/**
 * Visual-only break suggestion computed from recorded focus work since the last
 * rest. Any recorded focus work counts (all quadrants, parallel handling,
 * backfills); pauses and idle time do not. An idle gap of at least
 * `shortBreakMin` counts as a short rest (advances the cycle), and one of at
 * least `longBreakMin` counts as a long rest (resets the cycle); shorter gaps
 * are just task switches and keep accumulating. Every `longBreakEvery` short
 * rests, the next suggestion becomes a long break.
 */
export function breakReminderState(state: FtState, settings: Settings, now: number): BreakReminderState {
    const thresholdSec = Math.max(1, Math.round(settings.breakReminderMin || 25)) * 60;
    const every = Math.min(8, Math.max(2, Math.round(settings.longBreakEvery || 3)));
    const shortBreakSec = Math.max(1, Math.round(settings.shortBreakMin || 5)) * 60;
    const longBreakSec = Math.max(1, Math.round(settings.longBreakMin || 15)) * 60;
    const shortRestMs = Math.min(shortBreakSec, longBreakSec) * 1000;
    const longRestMs = Math.max(shortBreakSec, longBreakSec) * 1000;
    const classifyGap = (gapMs: number): 'short' | 'long' | null =>
        gapMs >= longRestMs ? 'long' : gapMs >= shortRestMs ? 'short' : null;
    const applyIdleGap = (gapMs: number): void => {
        const rest = classifyGap(gapMs);
        if (!rest) return;
        workSec = 0;
        shortBreaksSinceLong = rest === 'long' ? 0 : shortBreaksSinceLong + 1;
    };

    const chronological = state.tower
        .filter((block) => block.status === 'done')
        .slice()
        .sort((a, b) => (a.startedAt ?? 0) - (b.startedAt ?? 0));
    const current = state.tower.find((block) => block.status === 'current');

    let shortBreaksSinceLong = 0;
    let workSec = 0;
    let lastEnd: number | null = null;
    for (const block of chronological) {
        const start = block.startedAt ?? 0;
        const end = block.endedAt ?? start;
        if (block.kind !== 'focus') {
            // Any idle time before a formal break belongs to that break; do not double-count.
            workSec = 0;
            lastEnd = lastEnd === null ? end : Math.max(lastEnd, end);
            shortBreaksSinceLong = block.kind === 'longBreak' ? 0 : shortBreaksSinceLong + 1;
            continue;
        }
        if (start > 0 && lastEnd !== null) applyIdleGap(start - lastEnd);
        workSec += Math.max(0, block.actualSec ?? 0);
        lastEnd = lastEnd === null ? end : Math.max(lastEnd, end);
    }

    if (current && current.kind !== 'focus') {
        return { workSinceBreakSec: 0, shortBreaksSinceLong, due: null };
    }
    if (current) {
        const start = current.runningSince ?? now;
        if (start > 0 && lastEnd !== null) applyIdleGap(start - lastEnd);
        workSec += Math.max(0, currentElapsedSec(current, now));
    } else if (lastEnd !== null) {
        applyIdleGap(now - lastEnd);
    }

    const due: 'short' | 'long' | null = !settings.breakReminderEnabled || workSec < thresholdSec
        ? null
        : shortBreaksSinceLong >= every - 1 ? 'long' : 'short';
    return { workSinceBreakSec: workSec, shortBreaksSinceLong, due };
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
    const summary = summarizeDoneBlocks(blocks, settings, 86400);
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
        ...(current.openEnded ? { pendingClassify: true } : {}),
        ...(current.noteLink ? { noteLink: current.noteLink } : {}),
        ...seriesProps(current),
    };
}

/**
 * On startup keep the same current block and continue counting from the work
 * already done before close/reload; time while the plugin was unloaded is not
 * counted, and the current block is not split into done + new segments.
 */
export function resumeCurrentAfterLoad(state: FtState, now: number): boolean {
    const current = state.tower.find((block) => block.status === 'current');
    const savedLastActive = state.lastActiveAt;
    state.lastActiveAt = now;
    if (!current) return false;
    const segmentEnd = savedLastActive !== undefined ? Math.min(now, savedLastActive) : now;
    const elapsedBefore = currentElapsedSec(current, segmentEnd);
    current.elapsedSec = Math.max(0, elapsedBefore);
    current.runningSince = now;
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
    // Never force-close the day at midnight while a task is still running or
    // a parallel watch is still unfinished.
    if (state.tower.some((block) => block.status === 'current')) return false;
    if ((state.parallel ?? []).length > 0) return false;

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

    const handlingAtBoundary = state.tower.find((block) => block.status === 'current');
    if (handlingAtBoundary?.openEnded && handlingAtBoundary.parallelWatchId) {
        finishParallelHandlingInternal(state, freezeAt, 'temporary');
    }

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
            ...(block.weight !== undefined ? { weight: block.weight } : {}),
            ...(block.sourceId ? { sourceId: block.sourceId } : {}),
            ...(block.noteLink ? { noteLink: block.noteLink } : {}),
            ...seriesProps(block),
        });
    }
    for (const watch of state.parallel ?? []) {
        items.push({
            id: uid('p'),
            title: watch.title,
            quadrant: watch.quadrant,
            remainingSec: Math.max(60, Math.round(watch.remainingSec > 0.5 ? watch.remainingSec : 60)),
            doneSec: Math.max(0, watch.handledSec),
            ...(watch.weight !== undefined ? { weight: watch.weight } : {}),
            ...(watch.sourceId ? { sourceId: watch.sourceId } : {}),
            ...(watch.noteLink ? { noteLink: watch.noteLink } : {}),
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
    upsertHistoryRecord(state, recordFromBlocks(state.dayKey, chronologicalDone, settings), settings);
    state.tower = [];
    state.pool = [];
    state.parallel = [];
    state.dayKey = today;
    state.lastActiveAt = now;
    return true;
}

/**
 * Midnight "refresh" when the user finishes a task with nothing running:
 * archive only the completed done blocks into yesterday's history and advance
 * the day key, while keeping every unfinished item (reserved / pool / parallel)
 * in place so an auto-started next task can pick up seamlessly in the new day.
 */
export function rolloverDoneOnly(state: FtState, settings: Settings, now: number): boolean {
    const today = dateKey(now);
    if (!state.dayKey || state.dayKey >= today) return false;
    // Wait until every parallel watch has been finished before advancing the day.
    if ((state.parallel ?? []).length > 0) return false;
    const { done, current, planned } = splitTower(state.tower);
    const chronologicalDone = done.slice().sort((a, b) => (a.startedAt ?? 0) - (b.startedAt ?? 0));
    if (chronologicalDone.length > 0) {
        upsertHistoryRecord(state, recordFromBlocks(state.dayKey, chronologicalDone, settings), settings);
    }
    state.tower = joinTower([], current, planned);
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
    if (current.openEnded && current.parallelWatchId) {
        finishParallelHandlingInternal(state, lastTickAt, 'temporary');
        state.lastActiveAt = now;
        return true;
    }
    const doneBlock = makeSegmentDone(current, lastTickAt);
    if (current.openEnded) {
        if (doneBlock) done.push(doneBlock);
        state.tower = joinTower(done, null, planned);
        state.lastActiveAt = now;
        return true;
    }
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
            ...(current.weight !== undefined ? { weight: current.weight } : {}),
            sourceId: current.sourceId ?? `task:${current.id}`,
            chainId: current.chainId ?? uid('ch'),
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
            ...(item.weight !== undefined ? { weight: item.weight } : {}),
            ...(item.sourceId ? { sourceId: item.sourceId } : {}),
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
    const todaySummary: DaySummary = summarizeDoneBlocks(state.tower, settings, elapsedDaySec(now));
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
        // Recompute from stored blocks (or aggregate fields) so scores/colors match current settings everywhere.
        const summary = record
            ? (!record.detailPruned && record.blocks.length > 0
                ? summarizeDoneBlocks(record.blocks, settings, 86400)
                : summarizeRecordTotals(record, settings))
            : null;
        bars.push({
            date: key,
            isToday: false,
            focusSec: summary ? summary.focusSec : 0,
            breakSec: summary ? summary.breakSec : 0,
            score: summary ? summary.score : 0,
            quadrantSec: summary ? summary.quadrantSec : { q1: 0, q2: 0, q3: 0, q4: 0 },
            mixedColor: summary ? summary.mixedColor : null,
        });
    }
    return bars;
}

export function addPreset(
    settings: Settings,
    title: string,
    minutes: number,
    quadrant: Quadrant = 'q1',
    weight?: number,
    addictive?: boolean,
): PresetBlock {
    const preset: PresetBlock = {
        id: uid('pre'),
        title: title.trim() || 'Untitled',
        minutes: Math.min(1440, Math.max(1, Math.round(Number.isFinite(minutes) ? minutes : 25))),
        quadrant,
    };
    if (addictive && quadrant === 'q4') preset.addictive = true;
    if (weightInQuadrantBand(weight, quadrant)) {
        preset.weight = Math.round(weight! * 100) / 100;
    }
    settings.presets.push(preset);
    return preset;
}

export function updatePreset(
    settings: Settings,
    id: string,
    patch: { title?: string; minutes?: number; quadrant?: Quadrant; weight?: number; addictive?: boolean },
): boolean {
    const preset = settings.presets.find((item) => item.id === id);
    if (!preset) return false;
    if (typeof patch.title === 'string' && patch.title.trim()) preset.title = patch.title.trim();
    if (typeof patch.minutes === 'number' && Number.isFinite(patch.minutes)) {
        preset.minutes = Math.min(1440, Math.max(1, Math.round(patch.minutes)));
    }
    if (patch.quadrant && QUADRANTS.includes(patch.quadrant) && patch.quadrant !== preset.quadrant) {
        preset.quadrant = patch.quadrant;
        if (preset.weight !== undefined && !weightInQuadrantBand(preset.weight, preset.quadrant)) delete preset.weight;
    }
    if (weightInQuadrantBand(patch.weight, preset.quadrant)) {
        preset.weight = Math.round(patch.weight! * 100) / 100;
    }
    if ('addictive' in patch) {
        if (patch.addictive && preset.quadrant === 'q4') preset.addictive = true;
        else delete preset.addictive;
    }
    return true;
}

export function removePreset(settings: Settings, id: string): boolean {
    const index = settings.presets.findIndex((item) => item.id === id);
    if (index < 0) return false;
    settings.presets.splice(index, 1);
    return true;
}

/** Reorder presets within one shelf/quadrant; beforeId=null appends after that quadrant's presets. */
export function reorderPresetInQuadrant(settings: Settings, id: string, beforeId: string | null): boolean {
    const list = settings.presets.slice();
    const fromIndex = list.findIndex((item) => item.id === id);
    if (fromIndex < 0) return false;
    const [moving] = list.splice(fromIndex, 1);
    const quadrant = moving.quadrant ?? 'q1';
    if (beforeId) {
        const targetIndex = list.findIndex((item) => item.id === beforeId && (item.quadrant ?? 'q1') === quadrant);
        if (targetIndex >= 0) {
            list.splice(targetIndex, 0, moving);
            settings.presets = list;
            return true;
        }
    }
    let lastIndex = -1;
    for (let i = 0; i < list.length; i++) {
        if ((list[i].quadrant ?? 'q1') === quadrant) lastIndex = i;
    }
    list.splice(lastIndex >= 0 ? lastIndex + 1 : fromIndex, 0, moving);
    settings.presets = list;
    return true;
}
