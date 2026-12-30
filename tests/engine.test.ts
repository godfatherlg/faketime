import { describe, expect, it } from 'vitest';
import { weightTintColor } from '../src/timing';
import {
    achievementStats,
    addPoolBlock,
    addPreset,
    archiveIfNeeded,
    rolloverDoneOnly,
    breakEligibility,
    breakReminderState,
    completeCurrent,
    createEmptyState,
    planExtraBlock,
    extendCurrent,
    handleSuspendGap,
    insertBreak,
    lastNDays,
    movePlanned,
    movePoolItem,
    pauseCurrent,
    placePoolItem,
    pruneHistoryDetails,
    removePoolBlock,
    removePreset,
    resumeCurrentAfterLoad,
    snapshotCurrent,
    acceptCarryOver,
    updatePlannedBreakDuration,
    returnPlannedToPool,
    schedulePoolBlock,
    setPlannedOrder,
    startPoolBlock,
    startTowerBlock,
    startNextPlanned,
    startUrgentPlaceholder,
    stopUrgentPlaceholder,
    classifyUrgentBlock,
    reorderPresetInQuadrant,
    addPoolToParallelWatch,
    addPlannedToParallelWatch,
    removeParallelWatchToPool,
    updateParallelWatchInterval,
    startParallelHandling,
    finishParallelHandling,
    tickParallelWatches,
    parallelMainEligible,
    canAddParallelWatch,
    parallelWatchView,
    promoteParallelWatchToMain,
    updateDoneBlock,
    updateDoneBreakDuration,
    propagateSourceWeight,
    syncPresetSourceFields,
    startBreakNow,
    immediateBreakEligibility,
    addPresetInstanceToPool,
    compactPresetSeries,
    createSameNamePlannedBlock,
    normalizeMergedShortBlocks,
    canInterruptFocus,
    interruptAdvisory,
    parallelAdvisory,
    canForceInterrupt,
    toChineseNumeral,
    updatePoolBlock,
    updatePlannedBlock,
    updatePreset,
} from '../src/engine';
import { createDefaultSettings, isBackupData, normalizePluginData, normalizeSettings, normalizeState } from '../src/storage';
import type { DayBar } from '../src/engine';
import { DAY_MIX_STOPS, DEFAULT_COLORS, GLOBAL_POSITIVITY_STOPS, TASK_WEIGHT_BANDS, blockPositivity, computeSchedule, contrastTextColor, doneShadowRatio, effectiveBlockWeight, formatDayLabel, formatShortDuration, formatClock, isTaskWeight, mixDayColor, percentageBreakdown, requiredWeightColor, requiredWeightToTarget, sampleStopsOklab, standardTargetScore, summarizeDoneBlocks, weightInQuadrantBand, weightToQuadrant } from '../src/timing';
import { exportStateToMarkdown } from '../src/exportHook';
import { buildDayJournalSection, JOURNAL_END, JOURNAL_START, upsertManagedSection } from '../src/journal';
import type { DayRecord, Quadrant, TowerBlock } from '../src/types';

function at(hour: number, minute = 0, day = 23): number {
    return new Date(2026, 11, day, hour, minute, 0, 0).getTime();
}

describe('tower and pool flow', () => {
    it('schedules a pool block, starts it, and computes projected times', () => {
        const settings = createDefaultSettings();
        const state = createEmptyState(at(9));
        const pool = addPoolBlock(state, { title: '写周报', minutes: 25, quadrant: 'q2' });
        expect(pool.remainingSec).toBe(25 * 60);
        expect(state.pool).toHaveLength(1);

        const planned = schedulePoolBlock(state, pool.id);
        expect(planned?.status).toBe('planned');
        expect(state.pool).toHaveLength(0);
        expect(state.tower).toHaveLength(1);

        const now = at(9, 5);
        expect(startTowerBlock(state, pool.id, now)).toBe(true);
        const schedule = computeSchedule(state.tower, now);
        expect(schedule.current?.remainingSec).toBe(25 * 60);
        expect(formatClock(schedule.finishAt ?? 0)).toBe('09:30');

        const later = computeSchedule(state.tower, at(9, 15));
        expect(later.current?.elapsedSec).toBe(10 * 60);
        expect(later.current?.remainingSec).toBe(15 * 60);
        expect(formatClock(later.finishAt ?? 0)).toBe('09:30');
        expect(settings.scores.q2).toBe(0.7);
    });

    it('pause keeps the done part on the tower and puts the rest first on the tower with a shadow', () => {
        const settings = createDefaultSettings();
        const state = createEmptyState(at(9));
        const pool = addPoolBlock(state, { title: '背单词', minutes: 25, quadrant: 'q2' });
        startPoolBlock(state, pool.id, at(9));
        const result = pauseCurrent(state, at(9, 10));
        expect(result.done?.status).toBe('done');
        expect(result.done?.actualSec).toBe(600);
        expect(state.tower.map((block) => `${block.title}:${block.status}`)).toEqual([
            '背单词:done',
            '背单词:planned',
        ]);
        const remainder = result.plannedRemainder!;
        expect(remainder.status).toBe('planned');
        expect(remainder.quadrant).toBe('q2');
        expect(remainder.plannedSec).toBe(900);
        expect(remainder.doneSec).toBe(600);
        expect(doneShadowRatio(remainder.doneSec ?? 0, remainder.plannedSec)).toBeCloseTo(0.4);
        expect(state.pool).toHaveLength(0);

        // Resuming from the first planned slot continues the same task and keeps its quadrant.
        startTowerBlock(state, remainder.id, at(9, 20));
        completeCurrent(state, at(9, 35));
        expect(state.tower.map((block) => block.actualSec)).toEqual([600, 900]);
        const summary = summarizeDoneBlocks(state.tower, settings);
        expect(summary.focusSec).toBe(1500);
        expect(summary.score).toBeCloseTo(25 * 0.7);
        expect(summary.quadrantSec.q2).toBe(1500);
        expect(summary.quadrantSec.q1).toBe(0);
    });

    it('starting urgent work keeps the unfinished task first on the tower instead of the q1 pool', () => {
        const state = createEmptyState(at(9));
        const current = addPoolBlock(state, { title: '写方案', minutes: 30, quadrant: 'q2' });
        startPoolBlock(state, current.id, at(9));
        const urgent = addPoolBlock(state, { title: '回邮件', minutes: 10, quadrant: 'q1' });
        startPoolBlock(state, urgent.id, at(9, 5));

        expect(state.tower.map((block) => `${block.title}:${block.status}`)).toEqual([
            '写方案:done',
            '回邮件:current',
            '写方案:planned',
        ]);
        expect(state.pool).toHaveLength(0);
        const remainder = state.tower[2];
        expect(remainder.kind).toBe('focus');
        expect(remainder.quadrant).toBe('q2');
        expect(remainder.plannedSec).toBe(25 * 60);
        expect(remainder.doneSec).toBe(5 * 60);
        expect(state.tower[1].id).toBe(urgent.id);
    });

    it('resumes the auto-paused remainder from the first planned slot and keeps the queue in order', () => {
        const state = createEmptyState(at(9));
        const a = addPoolBlock(state, { title: 'A', minutes: 30, quadrant: 'q4' });
        startPoolBlock(state, a.id, at(9));
        const b = addPoolBlock(state, { title: 'B', minutes: 20, quadrant: 'q1' });
        startPoolBlock(state, b.id, at(9, 5));
        const aRemainder = state.tower.find((block) => block.title === 'A' && block.status === 'planned')!;
        // Non-addictive Q4 cannot interrupt the Q1 task currently running.
        expect(startTowerBlock(state, aRemainder.id, at(9, 15))).toBe(false);
        completeCurrent(state, at(9, 15));
        expect(startTowerBlock(state, aRemainder.id, at(9, 15))).toBe(true);
        expect(state.tower.map((block) => `${block.title}:${block.status}`)).toEqual([
            'A:done',
            'B:done',
            'A:current',
        ]);
        expect(state.pool).toHaveLength(0);
        expect(state.tower[2].doneSec).toBe(5 * 60);
    });

    it('extends an overtime block by 5 fresh minutes from now', () => {
        const state = createEmptyState(at(9));
        const task = addPoolBlock(state, { title: '延长测试', minutes: 10, quadrant: 'q2' });
        startPoolBlock(state, task.id, at(9));
        // 13 minutes elapsed on a 10 minute task -> 3 minutes overtime.
        expect(extendCurrent(state, 5 * 60, at(9, 13))).toBe(true);
        const current = state.tower.find((block) => block.status === 'current')!;
        expect(current.plannedSec).toBe(18 * 60);
        const schedule = computeSchedule(state.tower, at(9, 13));
        expect(schedule.current?.remainingSec).toBe(5 * 60);
        expect(schedule.current?.overtimeSec).toBe(0);
    });

    it('freezes the blended color and score until a block finishes or pauses', () => {
        const settings = createDefaultSettings();
        const state = createEmptyState(at(9));
        const q1 = addPoolBlock(state, { title: '急事', minutes: 10, quadrant: 'q1' });
        startPoolBlock(state, q1.id, at(9));
        // While still running, nothing is counted yet.
        expect(summarizeDoneBlocks(state.tower, settings).score).toBe(0);
        expect(summarizeDoneBlocks(state.tower, settings).mixedColor).toBeNull();

        completeCurrent(state, at(9, 10));
        const first = summarizeDoneBlocks(state.tower, settings);
        expect(first.score).toBeCloseTo(10 * 0.9);
        expect(first.mixedColor).not.toBeNull();
        expect(first.mixedColor).not.toBe(settings.colors.q1); // proportional, not pure Q1 endpoint

        const q2 = addPoolBlock(state, { title: '重要事', minutes: 30, quadrant: 'q2' });
        startPoolBlock(state, q2.id, at(9, 10));
        completeCurrent(state, at(9, 40));
        const second = summarizeDoneBlocks(state.tower, settings);
        // 10*0.9 + 30*0.7 = 30 weighted minutes.
        expect(second.score).toBeCloseTo(30);
        expect(second.mixedColor).not.toBe(settings.colors.q1);
        expect(second.mixedColor).not.toBe(settings.colors.q2);
        expect(second.breakSec).toBe(0);
    });

    it('appends a planned block after existing reservations and reorders them', () => {
        const state = createEmptyState(at(9));
        const a = schedulePoolBlock(state, addPoolBlock(state, { title: 'A', minutes: 10, quadrant: 'q1' }).id);
        const b = schedulePoolBlock(state, addPoolBlock(state, { title: 'B', minutes: 20, quadrant: 'q2' }).id);
        const c = schedulePoolBlock(state, addPoolBlock(state, { title: 'C', minutes: 30, quadrant: 'q3' }).id);
        expect(state.tower.map((block) => block.title)).toEqual(['A', 'B', 'C']);
        expect(movePlanned(state, b!.id, 1)).toBe(true);
        expect(state.tower.map((block) => block.title)).toEqual(['A', 'C', 'B']);
        setPlannedOrder(state, [c!.id, a!.id, b!.id]);
        expect(state.tower.map((block) => block.title)).toEqual(['C', 'A', 'B']);
        expect(returnPlannedToPool(state, a!.id, 'q4')).toBe(true);
        expect(state.pool[0].quadrant).toBe('q4');
        expect(state.tower.map((block) => block.title)).toEqual(['C', 'B']);
    });
});

describe('break blocks', () => {
    it('inserts short/long breaks at the requested spot and shifts the finish flag', () => {
        const settings = createDefaultSettings();
        const state = createEmptyState(at(9));
        const a = schedulePoolBlock(state, addPoolBlock(state, { title: 'A', minutes: 25, quadrant: 'q1' }).id);
        const b = schedulePoolBlock(state, addPoolBlock(state, { title: 'B', minutes: 40, quadrant: 'q2' }).id);
        const short = insertBreak(state, 'shortBreak', a!.id, settings);
        expect(short?.kind).toBe('shortBreak');
        expect(short?.plannedSec).toBe(5 * 60);
        expect(state.tower.map((block) => `${block.title}:${block.kind}`)).toEqual([
            'A:focus',
            'Short break:shortBreak',
            'B:focus',
        ]);
        const schedule = computeSchedule(state.tower, at(9));
        expect(formatClock(schedule.finishAt ?? 0)).toBe('10:10'); // 25 + 5 + 40
        expect(formatClock(schedule.timings[b!.id].start)).toBe('09:30');
        const long = insertBreak(state, 'longBreak', b!.id, settings);
        expect(long?.plannedSec).toBe(15 * 60);
        expect(formatClock(computeSchedule(state.tower, at(9)).finishAt ?? 0)).toBe('10:25');
    });

    it('respects the optional minimum-work cooldown between breaks', () => {
        const settings = createDefaultSettings();
        settings.breakCooldownEnabled = true;
        settings.breakCooldownMin = 25;
        const state = createEmptyState(at(9));
        schedulePoolBlock(state, addPoolBlock(state, { title: '深度工作', minutes: 30, quadrant: 'q2' }).id);
        const first = insertBreak(state, 'shortBreak', null, settings);
        expect(first).not.toBeNull();
        // A second break right after the first has no work in between.
        expect(insertBreak(state, 'shortBreak', null, settings)).toBeNull();
        // More than 25 minutes of work later another break is allowed.
        schedulePoolBlock(state, addPoolBlock(state, { title: '后续工作', minutes: 30, quadrant: 'q2' }).id);
        expect(insertBreak(state, 'shortBreak', null, settings)).not.toBeNull();
    });

    it('works with free insertion when cooldown is off', () => {
        const settings = createDefaultSettings();
        const state = createEmptyState(at(9));
        expect(insertBreak(state, 'shortBreak', null, settings)).not.toBeNull();
        expect(insertBreak(state, 'shortBreak', null, settings)).not.toBeNull();
    });

    it('reports break eligibility before mutating so the break buttons can grey out', () => {
        const settings = createDefaultSettings();
        settings.breakCooldownEnabled = true;
        settings.breakCooldownMin = 25;
        const state = createEmptyState(at(9));
        expect(breakEligibility(state, null, settings)).toMatchObject({ allowed: true, requiredSec: 1500 });
        schedulePoolBlock(state, addPoolBlock(state, { title: '深度工作', minutes: 30, quadrant: 'q2' }).id);
        insertBreak(state, 'shortBreak', null, settings);
        const blocked = breakEligibility(state, null, settings);
        expect(blocked.allowed).toBe(false);
        expect(blocked.blockedSide).toBe('lower');
        expect(blocked.neededSec).toBe(25 * 60);
        schedulePoolBlock(state, addPoolBlock(state, { title: '后续工作', minutes: 30, quadrant: 'q2' }).id);
        expect(breakEligibility(state, null, settings).allowed).toBe(true);
    });

    it('can insert a break right after the current boundary (auto break)', () => {
        const settings = createDefaultSettings();
        const state = createEmptyState(at(9));
        const task = addPoolBlock(state, { title: '专注', minutes: 25, quadrant: 'q1' });
        startPoolBlock(state, task.id, at(9));
        completeCurrent(state, at(9, 25));
        const br = insertBreak(state, 'shortBreak', null, settings, true);
        expect(br?.kind).toBe('shortBreak');
        expect(state.tower.map((block) => block.status)).toEqual(['done', 'planned']);
        expect(state.tower[1].kind).toBe('shortBreak');
    });

    it('pauses a break without returning anything to a quadrant', () => {
        const settings = createDefaultSettings();
        const state = createEmptyState(at(9));
        const br = insertBreak(state, 'shortBreak', null, settings)!;
        startTowerBlock(state, br.id, at(9));
        const paused = pauseCurrent(state, at(9, 2));
        expect(paused.done?.kind).toBe('shortBreak');
        expect(paused.plannedRemainder).toBeNull();
        expect(state.pool).toHaveLength(0);
        expect(state.tower[0].actualSec).toBe(120);
    });
});

describe('visual break reminders from recorded work', () => {
    const doneFocus = (id: string, startMs: number, sec: number, quadrant: Quadrant = 'q2', parallel = false) => ({
        id,
        title: id,
        kind: 'focus' as const,
        quadrant,
        plannedSec: sec,
        actualSec: sec,
        status: 'done' as const,
        startedAt: startMs,
        endedAt: startMs + sec * 1000,
        ...(parallel ? { parallel: true } : {}),
    });
    const doneBreak = (id: string, kind: 'shortBreak' | 'longBreak', startMs: number, sec: number) => ({
        id,
        title: kind,
        kind,
        plannedSec: sec,
        actualSec: sec,
        status: 'done' as const,
        startedAt: startMs,
        endedAt: startMs + sec * 1000,
    });

    it('accumulates all recorded focus work across quadrants and parallel segments, ignoring breaks', () => {
        const settings = createDefaultSettings();
        const state = createEmptyState(at(9));
        state.tower = [
            doneFocus('f1', at(9, 0), 10 * 60, 'q1'),
            doneBreak('b1', 'shortBreak', at(9, 10), 5 * 60),
            doneFocus('f2', at(9, 15), 10 * 60, 'q3'),
            doneFocus('f3', at(9, 25), 5 * 60, 'q2', true),
        ];
        expect(breakReminderState(state, settings, at(9, 30)).workSinceBreakSec).toBe(15 * 60);
        expect(breakReminderState(state, settings, at(9, 30)).due).toBeNull();
        const current = {
            id: 'cur',
            title: 'cur',
            kind: 'focus' as const,
            quadrant: 'q4' as const,
            plannedSec: 3600,
            doneSec: 0,
            status: 'current' as const,
            runningSince: at(9, 30),
            elapsedSec: 0,
        };
        state.tower.push(current);
        expect(breakReminderState(state, settings, at(9, 40)).workSinceBreakSec).toBe(25 * 60);
        expect(breakReminderState(state, settings, at(9, 40)).due).toBe('short');
        expect(breakReminderState(state, settings, at(9, 44)).workSinceBreakSec).toBe(29 * 60);
        settings.breakReminderEnabled = false;
        expect(breakReminderState(state, settings, at(9, 44)).due).toBeNull();
    });

    it('turns the 3rd suggestion into a long break and resets the cycle on a long break', () => {
        const settings = createDefaultSettings();
        const state = createEmptyState(at(9));
        state.tower = [
            doneFocus('f1', at(9, 0), 25 * 60),
            doneBreak('s1', 'shortBreak', at(9, 25), 5 * 60),
            doneFocus('f2', at(9, 30), 25 * 60),
            doneBreak('s2', 'shortBreak', at(9, 55), 5 * 60),
            doneFocus('f3', at(10, 0), 25 * 60),
        ];
        expect(breakReminderState(state, settings, at(10, 25)).due).toBe('long');
        expect(breakReminderState(state, settings, at(10, 25)).shortBreaksSinceLong).toBe(2);
        state.tower.push(doneBreak('l1', 'longBreak', at(10, 25), 15 * 60));
        expect(breakReminderState(state, settings, at(10, 40)).shortBreaksSinceLong).toBe(0);
        state.tower.push(doneFocus('f4', at(10, 45), 25 * 60));
        expect(breakReminderState(state, settings, at(11, 10)).due).toBe('short');
        state.tower.push({
            id: 'cur', title: 'Long break', kind: 'longBreak', plannedSec: 15 * 60,
            status: 'current', runningSince: at(11, 10), elapsedSec: 0,
        });
        expect(breakReminderState(state, settings, at(11, 15)).due).toBeNull();
    });

    it('resets the streak after a 5-minute idle gap but keeps counting across quick task switches', () => {
        const settings = createDefaultSettings();
        const state = createEmptyState(at(9));
        // 15 min + 3 min pause (switch) + 10 min = 25 min of recorded work -> short due
        state.tower = [
            doneFocus('f1', at(9, 0), 15 * 60, 'q1'),
            doneFocus('f2', at(9, 18), 10 * 60, 'q2'),
        ];
        expect(breakReminderState(state, settings, at(9, 30)).workSinceBreakSec).toBe(25 * 60);
        expect(breakReminderState(state, settings, at(9, 30)).due).toBe('short');

        // A 6-minute gap counts as a rest: only the 10 min after it remains
        state.tower = [
            doneFocus('f1', at(9, 0), 15 * 60, 'q1'),
            doneFocus('f2', at(9, 21), 10 * 60, 'q2'),
        ];
        expect(breakReminderState(state, settings, at(9, 35)).workSinceBreakSec).toBe(10 * 60);
        expect(breakReminderState(state, settings, at(9, 35)).due).toBeNull();

        // Idle >= 5 min after the last recorded work also resets even with no current block
        expect(breakReminderState(state, settings, at(9, 45)).workSinceBreakSec).toBe(0);
        state.tower.push({
            id: 'cur', title: 'cur', kind: 'focus', quadrant: 'q1', plannedSec: 1800,
            doneSec: 0, status: 'current', runningSince: at(9, 45), elapsedSec: 0,
        });
        expect(breakReminderState(state, settings, at(9, 45)).workSinceBreakSec).toBe(0);
    });

    it('classifies idle rests as short (5–14 min) or long (>=15 min) for the long-break cycle', () => {
        const settings = createDefaultSettings();
        const state = createEmptyState(at(9));
        // Two short breaks already taken -> cycle at 2, next suggestion is long (every=3)
        state.tower = [
            doneFocus('f1', at(9, 0), 25 * 60),
            doneBreak('s1', 'shortBreak', at(9, 25), 5 * 60),
            doneFocus('f2', at(9, 30), 25 * 60),
            doneBreak('s2', 'shortBreak', at(9, 55), 5 * 60),
        ];
        expect(breakReminderState(state, settings, at(10, 0)).shortBreaksSinceLong).toBe(2);

        // A 10-minute idle rest counts as a short rest -> cycle reaches 3 -> next suggestion is long
        state.tower.push(doneFocus('f3', at(10, 10), 25 * 60));
        const shortRest = breakReminderState(state, settings, at(10, 35));
        expect(shortRest.shortBreaksSinceLong).toBe(3);
        expect(shortRest.due).toBe('long');

        // A 15-minute idle rest counts as a long rest -> cycle resets to 0 -> next suggestion is short
        state.tower = [
            doneFocus('g1', at(9, 0), 25 * 60),
            doneBreak('s1', 'shortBreak', at(9, 25), 5 * 60),
            doneFocus('g2', at(9, 30), 25 * 60),
            doneBreak('s2', 'shortBreak', at(9, 55), 5 * 60),
            doneFocus('g3', at(10, 0), 25 * 60),
            doneFocus('g4', at(10, 40), 25 * 60), // 15 min idle after g3
        ];
        const longRest = breakReminderState(state, settings, at(11, 5));
        expect(longRest.shortBreaksSinceLong).toBe(0);
        expect(longRest.due).toBe('short');
    });
});

describe('day history and stats', () => {
    it('midnight refresh archives only done blocks and keeps reserved/pool/parallel for auto-start', () => {
        const settings = createDefaultSettings();
        const state = createEmptyState(at(23, 40));
        const doneTask = addPoolBlock(state, { title: '已完成', minutes: 20, quadrant: 'q2' });
        startPoolBlock(state, doneTask.id, at(23, 40));
        completeCurrent(state, at(23, 55));
        const reserved = addPoolBlock(state, { title: '明日首任务', minutes: 30, quadrant: 'q1' });
        schedulePoolBlock(state, reserved.id);
        addPoolBlock(state, { title: '池中任务', minutes: 15, quadrant: 'q3' });
        const rolloverNow = at(0, 5, 24);
        expect(rolloverDoneOnly(state, settings, rolloverNow)).toBe(true);
        expect(state.dayKey).toBe('2026-12-24');
        expect(state.history).toHaveLength(1);
        expect(state.history[0].date).toBe('2026-12-23');
        // Done was archived, but reserved and pool items remain intact for auto-start.
        expect(state.tower.map((b) => b.title)).toEqual(['明日首任务']);
        expect(state.tower[0].status).toBe('planned');
        expect(state.pool.map((b) => b.title)).toEqual(['池中任务']);
        expect(state.carryOver).toBeUndefined();
        const started = startNextPlanned(state, rolloverNow)!;
        expect(started.title).toBe('明日首任务');
        expect(started.runningSince).toBe(rolloverNow);
    });

    it('archives done blocks on rollover, clears the board, and builds 7-day bars', () => {
        const settings = createDefaultSettings();
        const state = createEmptyState(at(23, 40));
        const doneTask = addPoolBlock(state, { title: '写周报', minutes: 20, quadrant: 'q2' });
        startPoolBlock(state, doneTask.id, at(23, 40));
        const plannedTask = addPoolBlock(state, { title: '明日计划', minutes: 30, quadrant: 'q2' });
        schedulePoolBlock(state, plannedTask.id);
        const leftover = addPoolBlock(state, { title: '整理笔记', minutes: 30, quadrant: 'q1' });
        startPoolBlock(state, leftover.id, at(23, 50));
        // Midnight no longer force-closes the day while 整理笔记 is still running.
        const rolloverNow = at(0, 5, 24);
        expect(archiveIfNeeded(state, settings, rolloverNow)).toBe(false);
        expect(state.dayKey).toBe('2026-12-23');
        // Once the user finishes with nothing running, the day rolls over.
        completeCurrent(state, rolloverNow);
        expect(archiveIfNeeded(state, settings, rolloverNow)).toBe(true);
        expect(state.dayKey).toBe('2026-12-24');
        expect(state.tower).toHaveLength(0);
        expect(state.history).toHaveLength(1);
        const record = state.history[0];
        expect(record.date).toBe('2026-12-23');
        expect(record.focusSec).toBe(25 * 60); // 10m 写周报 + 15m 整理笔记 (23:50 -> 00:05)
        expect(record.score).toBeCloseTo(10 * 0.7 + 15 * 0.9 + (24 * 60 - 25) * 0.3);
        expect(record.mixedColor).not.toBeNull();
        // Rollover clears the board, but offers unfinished work for explicit carry-over.
        expect(state.pool).toHaveLength(0);
        expect(state.tower).toHaveLength(0);
        // Includes 写周报's earlier paused remainder (20m planned - 10m done) plus the reservation.
        expect(state.carryOver?.items.map((item) => item.title).sort()).toEqual(['写周报', '明日计划'].sort());
        expect(acceptCarryOver(state)).toBe(2);
        expect(state.pool).toHaveLength(2);
        expect(state.carryOver).toBeUndefined();
        expect(state.history[0].blocks.every((block) => block.status === 'done')).toBe(true);

        // Today: finish another q1 block; the bar is computed live.
        const todayTask = addPoolBlock(state, { title: '收尾', minutes: 10, quadrant: 'q1' });
        startPoolBlock(state, todayTask.id, at(8));
        completeCurrent(state, at(8, 10));
        const bars = lastNDays(state, settings, at(8, 10, 24), 7);
        expect(bars).toHaveLength(7);
        expect(bars[5].date).toBe('2026-12-23');
        expect(bars[5].score).toBeCloseTo(record.score);
        expect(bars[6].date).toBe('2026-12-24');
        expect(bars[6].isToday).toBe(true);
        expect(bars[6].score).toBeCloseTo(10 * 0.9 + (8 * 60) * 0.3);
        expect(bars[6].mixedColor).not.toBeNull();
        // Daily baseline no longer dilutes the mixed color: only intentional task colors blend.
        expect(bars[6].mixedColor).not.toBeNull();
        expect(bars[0].score).toBe(0);
        expect(bars[0].mixedColor).toBeNull();
    });

    it('does not roll over within the same day', () => {
        const settings = createDefaultSettings();
        const state = createEmptyState(at(9));
        expect(archiveIfNeeded(state, settings, at(18))).toBe(false);
    });
});

describe('presets', () => {
    it('adds, edits and removes reusable preset blocks with their quadrant', () => {
        const settings = createDefaultSettings();
        const preset = addPreset(settings, '写周报', 40);
        expect(settings.presets).toHaveLength(1);
        expect(preset.minutes).toBe(40);
        expect(preset.quadrant).toBe('q1');
        expect(updatePreset(settings, preset.id, { minutes: 35, title: '周报', quadrant: 'q2' })).toBe(true);
        expect(settings.presets[0]).toMatchObject({ title: '周报', minutes: 35, quadrant: 'q2' });
        expect(removePreset(settings, preset.id)).toBe(true);
        expect(settings.presets).toHaveLength(0);
    });
});

describe('standard height', () => {
    it('uses standardHours of q2 work plus the remaining day at the daily weight', () => {
        const settings = createDefaultSettings();
        // 8h * 60 * 0.7 + 16h * 60 * 0.3 = 336 + 288 = 624
        expect(settings.scores.q1).toBe(0.9);
        expect(settings.scores.q2).toBe(0.7);
        expect(settings.scores.q3).toBe(0.5);
        expect(settings.scores.q4).toBe(0.1);
        expect(settings.dailyScore).toBe(0.3);
        expect(settings.autoStartNext).toBe(true);
        expect(standardTargetScore(settings)).toBeCloseTo(624);
        settings.standardHours = 4;
        // 4h * 60 * 0.7 + 20h * 60 * 0.3 = 168 + 360 = 528
        expect(standardTargetScore(settings)).toBeCloseTo(528);
        settings.scores.q2 = 1;
        expect(standardTargetScore(settings)).toBeCloseTo(4 * 60 * 1 + 20 * 60 * 0.3);
        settings.scores.q1 = 0;
        expect(standardTargetScore(settings)).toBeCloseTo(4 * 60 * 1 + 20 * 60 * 0.3);
    });

    it('computes the required weight for one task filling all remaining time to midnight', () => {
        const target = standardTargetScore(createDefaultSettings()); // 624
        // At 21:00: 180 min left, 450 points earned → (624-450)/180 = 0.9667
        expect(requiredWeightToTarget(450, target, 21 * 3600)).toBeCloseTo((624 - 450) / 180);
        expect(requiredWeightToTarget(700, target, 21 * 3600)).toBe(0);
        expect(requiredWeightToTarget(0, target, 86400)).toBeNull();
        expect(requiredWeightToTarget(0, target, 23 * 3600 + 30 * 60)).toBeCloseTo(624 / 30);
    });

    it('maps the target bar right color directly from the required weight', () => {
        const settings = createDefaultSettings();
        const target = standardTargetScore(settings);
        const elapsed = 21 * 3600;
        const required = requiredWeightToTarget(450, target, elapsed)!;
        expect(requiredWeightColor(required, settings)).toMatch(/^#[0-9a-f]{6}$/i);
        // Impossible targets (> 1.0) saturate to the deepest red, not a pale shade.
        expect(requiredWeightColor(1.12, settings)).toBe('#a50f15');
        expect(requiredWeightColor(0.3, settings)).toBe('#d9d9d9');
        expect(requiredWeightColor(Number.NaN, settings)).toBeNull();
    });
});

describe('achievement stats', () => {
    const bar = (date: string, score: number, isToday = false) => ({
        date,
        isToday,
        focusSec: score * 60,
        breakSec: 0,
        score,
        quadrantSec: { q1: 0, q2: score * 60, q3: 0, q4: 0 },
        mixedColor: null,
    });

    it('counts consecutive days without letting an unfinished today break the streak', () => {
        const bars = [
            bar('2026-12-20', 100),
            bar('2026-12-21', 500),
            bar('2026-12-22', 450),
            bar('2026-12-23', 500),
            bar('2026-12-24', 100, true),
        ];
        expect(achievementStats(bars, 432)).toEqual({ streak: 3, metDays: 3, days: 5 });
        const todayMet = [...bars.slice(0, 4), bar('2026-12-24', 500, true)];
        expect(achievementStats(todayMet, 432)).toEqual({ streak: 4, metDays: 4, days: 5 });
    });

    it('handles non-positive standards safely', () => {
        expect(achievementStats([bar('2026-12-24', 0, true)], 0)).toEqual({ streak: 0, metDays: 0, days: 1 });
    });
});

describe('storage normalization', () => {
    it('migrates missing values, clamps bad numbers and preserves running timestamps', () => {
        const now = at(9);
        const data = normalizePluginData({
            settings: {
                shortBreakMin: 0,
                longBreakMin: 'oops',
                breakCooldownEnabled: true,
                breakCooldownMin: -5,
                colors: { q1: 'not-a-color', q2: '#ABC' },
                scores: { q1: 99, q2: 0.7 },
                statsDays: 100,
                presets: [{ title: '阅读', minutes: '30' }, { title: '' }],
            },
            state: {
                dayKey: '2026-12-23',
                tower: [{
                    id: 'cur',
                    title: '进行中',
                    kind: 'focus',
                    quadrant: 'q2',
                    plannedSec: 1500,
                    status: 'current',
                    elapsedSec: 120,
                    runningSince: 1,
                }],
                pool: [{ title: '待做', quadrant: 'weird', remainingSec: -10 }],
                history: [],
            },
        }, now);
        expect(data.settings.shortBreakMin).toBe(1);
        expect(data.settings.longBreakMin).toBe(15);
        expect(data.settings.breakCooldownMin).toBe(1);
        expect(data.settings.colors.q1).toBe('#a50f15');
        expect(data.settings.colors.q2).toBe('#aabbcc');
        expect(data.settings.scores.q1).toBe(1);
        expect(data.settings.scores.q2).toBe(0.7);
        expect(data.settings.statsDays).toBe(30);
        expect(data.settings.standardHours).toBe(8);
        expect(data.settings.notifyOnFlash).toBe(true);
        expect(data.settings.notifyOnSound).toBe(false);
        expect(data.settings.notifyVolume).toBe(60);
        expect(data.settings.notifyTone).toBe('bright');
        expect(data.settings.autoFollowNow).toBe(true);
        expect(data.settings.autoFollowIntervalMin).toBe(5);
        expect(data.settings.timelineScale).toBe('standard');
        expect(data.settings.autoBreakAfterComplete).toBe(false);
        expect(data.settings.sidebarView).toBe(false);
        expect(data.settings.presets).toHaveLength(1);
        expect(data.settings.presets[0].minutes).toBe(30);
        expect(data.settings.presets[0].quadrant).toBe('q1');
        const normalized = normalizePluginData({
            settings: {
                standardHours: 100,
                notifyOnFlash: false,
                notifyOnSound: true,
                notifyVolume: 150,
                notifyTone: 'soft',
                autoFollowNow: false,
                autoFollowIntervalMin: 500,
                timelineScale: 'roomy',
                autoBreakAfterComplete: true,
                sidebarView: true,
                presets: [{ title: '测试', minutes: 10, quadrant: 'q4' }],
            },
        }, now);
        expect(normalized.settings.standardHours).toBe(24);
        expect(normalized.settings.notifyOnFlash).toBe(false);
        expect(normalized.settings.notifyOnSound).toBe(true);
        expect(normalized.settings.notifyVolume).toBe(100);
        expect(normalized.settings.notifyTone).toBe('soft');
        expect(normalized.settings.autoFollowNow).toBe(false);
        expect(normalized.settings.autoFollowIntervalMin).toBe(120);
        expect(normalized.settings.timelineScale).toBe('roomy');
        expect(normalized.settings.autoBreakAfterComplete).toBe(true);
        expect(normalized.settings.sidebarView).toBe(true);
        expect(normalized.settings.presets[0].quadrant).toBe('q4');
        expect(data.state.tower[0].runningSince).toBe(1);
        expect(data.state.tower[0].elapsedSec).toBe(120);
        expect(data.state.pool[0].quadrant).toBe('q1');
        expect(data.state.pool[0].remainingSec).toBe(1);
    });

    it('returns sane defaults for an empty data file', () => {
        const data = normalizePluginData(null, at(9));
        expect(data.settings.defaultFocusMin).toBe(25);
        expect(data.settings.colors.q1).toBe('#a50f15');
        expect(data.state.dayKey).toBe('2026-12-23');
        expect(data.state.tower).toEqual([]);
    });
});

describe('export hook', () => {
    it('converts today\'s tower into a Markdown to-do list', () => {
        const state = createEmptyState(at(9));
        const done = addPoolBlock(state, { title: '写周报', minutes: 25, quadrant: 'q2' });
        startPoolBlock(state, done.id, at(9));
        completeCurrent(state, at(9, 25));
        const planned = addPoolBlock(state, { title: '整理笔记', minutes: 40, quadrant: 'q1' });
        schedulePoolBlock(state, planned.id);
        const breakBlock = addPoolBlock(state, { title: '休息', minutes: 5, quadrant: 'q1' });
        removePoolBlock(state, breakBlock.id);
        insertBreak(state, 'shortBreak', null, createDefaultSettings());
        const md = exportStateToMarkdown(state);
        expect(md).toContain('# 2026-12-23');
        expect(md).toContain('- [x] 写周报 · 25m · Important, not urgent');
        expect(md).toContain('- [ ] 整理笔记 · 40m · Important & urgent');
        expect(md).not.toContain('Short break');
        expect(breakBlock.title).toBe('休息');
    });
});


describe('time formatting helpers', () => {
    it('formats clocks and shadow ratios safely', () => {
        expect(formatClock(at(14, 5))).toBe('14:05');
        expect(doneShadowRatio(0, 0)).toBe(0);
        expect(doneShadowRatio(60, 0)).toBe(1);
    });
});

describe('time safety: sleep, restart and midnight', () => {
    it('cuts active work at last tick on a long sleep and resumes only remaining focus', () => {
        const state = createEmptyState(at(9));
        const task = addPoolBlock(state, { title: '方案', minutes: 25, quadrant: 'q2' });
        startPoolBlock(state, task.id, at(9));
        const sleepStart = at(9, 10);
        const wake = at(11, 10);
        expect(handleSuspendGap(state, wake, sleepStart, 120)).toBe(true);
        const done = state.tower.filter((block) => block.status === 'done');
        expect(done).toHaveLength(1);
        expect(done[0].startedAt).toBe(at(9));
        expect(done[0].endedAt).toBe(sleepStart);
        expect(done[0].actualSec).toBe(600);
        const current = state.tower.find((block) => block.status === 'current');
        expect(current?.runningSince).toBe(wake);
        expect(current?.plannedSec).toBe(15 * 60);
        // Two minutes after wake, only 2 minutes are counted (not the 2-hour sleep).
        expect(current ? currentElapsed(current, wake + 120 * 1000) : 0).toBe(120);
    });

    it('keeps the same current block and banks pre-close work on reload', () => {
        const settings = createDefaultSettings();
        const state = createEmptyState(at(9));
        const task = addPoolBlock(state, { title: '报告', minutes: 25, quadrant: 'q2', noteLink: 'Projects/Report.md' });
        startPoolBlock(state, task.id, at(9));
        snapshotCurrent(state, at(9, 20));
        const saved = JSON.parse(JSON.stringify({ version: 1, settings, state })) as Record<string, unknown>;
        const loaded = normalizePluginData(saved, at(12)).state;
        expect(resumeCurrentAfterLoad(loaded, at(12))).toBe(true);
        expect(loaded.tower.filter((block) => block.status === 'done')).toHaveLength(0);
        const current = loaded.tower.find((block) => block.status === 'current');
        expect(current?.id).toBe(task.id);
        expect(current?.runningSince).toBe(at(12));
        expect(current?.plannedSec).toBe(25 * 60);
        expect(current?.elapsedSec).toBe(1200);
        expect(current?.noteLink).toBe('Projects/Report.md');
        // Elapsed time continues from the inherited 20 minutes instead of resetting.
        expect(current ? currentElapsed(current, at(12, 5)) : 0).toBe(1500);
        completeCurrent(loaded, at(12, 5));
        const allDone = loaded.tower.filter((block) => block.status === 'done');
        expect(allDone).toHaveLength(1);
        expect(allDone[0].id).toBe(task.id);
        expect(allDone[0].actualSec).toBe(1500);
        expect(allDone[0].noteLink).toBe('Projects/Report.md');
        expect(summarizeDoneBlocks(loaded.tower, settings).focusSec).toBe(1500);
    });

    it('never wipes the board when the system clock moves backward', () => {
        const settings = createDefaultSettings();
        const state = createEmptyState(at(10, 0, 24));
        addPoolBlock(state, { title: '保留我', minutes: 20, quadrant: 'q2' });
        expect(archiveIfNeeded(state, settings, at(10, 0, 23))).toBe(false);
        expect(state.pool).toHaveLength(1);
        expect(state.dayKey).toBe('2026-12-24');
    });
});

function currentElapsed(block: TowerBlock, now: number): number {
    return (block.elapsedSec ?? 0) + ((now - (block.runningSince ?? now)) / 1000);
}

describe('persistence safety and normalization', () => {
    it('rejects non-backup shapes and impossible dates before import can wipe data', () => {
        expect(isBackupData({})).toBe(false);
        expect(isBackupData([])).toBe(false);
        expect(isBackupData({ version: 2, settings: {}, state: {} })).toBe(false);
        expect(isBackupData({ version: 1, settings: {}, state: { dayKey: '2026-02-30', tower: [], pool: [], history: [] } })).toBe(false);
        expect(isBackupData({ version: 1, settings: {}, state: { dayKey: '2026-12-23', tower: [], pool: [], history: [] } })).toBe(true);
    });

    it('normalizes losslessly: surplus current, duplicate IDs and untitled items are preserved', () => {
        const data = normalizePluginData({
            state: {
                dayKey: '2026-12-23',
                tower: [
                    { id: 'dup', title: '', kind: 'focus', plannedSec: 600, status: 'current', elapsedSec: 60, runningSince: at(8) },
                    { id: 'dup', title: '第二个运行块', kind: 'focus', plannedSec: 900, status: 'current', elapsedSec: 60 },
                    { id: 'dup', title: '预留', kind: 'focus', plannedSec: 600, status: 'planned' },
                ],
                pool: [{ id: 'dup', title: '池1', quadrant: 'q1', remainingSec: 20 }, { title: '', quadrant: 'q2', remainingSec: 600 }],
                history: [
                    { date: 'bad-date', score: 999 },
                    { date: '2026-12-20', blocks: [{ title: 'A', kind: 'focus', plannedSec: 60, status: 'current', actualSec: 120 }], score: 0 },
                    { date: '2026-12-20', blocks: [{ title: 'B', kind: 'focus', plannedSec: 60, status: 'planned', actualSec: 60 }], score: 0 },
                ],
            },
        }, at(9));
        const currents = data.state.tower.filter((block) => block.status === 'current');
        const planned = data.state.tower.filter((block) => block.status === 'planned');
        expect(currents).toHaveLength(1);
        expect(planned).toHaveLength(2); // extra current converted to planned instead of dropped
        expect(data.state.pool).toHaveLength(2);
        expect(data.state.pool[1].title).toBe('Untitled');
        const ids = [...data.state.tower.map((b) => b.id), ...data.state.pool.map((b) => b.id)];
        expect(new Set(ids).size).toBe(ids.length);
        expect(data.state.history).toHaveLength(1);
        expect(data.state.history[0].date).toBe('2026-12-20');
        expect(data.state.history[0].blocks.every((b) => b.status === 'done')).toBe(true);
    });

    it('keeps standardHours half-hour rounding consistent across save and reload', () => {
        const data = normalizePluginData({ settings: { standardHours: 8.25 } }, at(9));
        expect(data.settings.standardHours).toBe(8.5);
        expect(data.settings.standardHours).toBe(normalizePluginData({ settings: data.settings }, at(9)).settings.standardHours);
        expect(data.settings.doneColorMode).toBe('blend');
        expect(data.settings.timelineWindow).toBe('active');
        expect(data.settings.showPlannedTimes).toBe(false);
        expect(normalizeSettings({ showPlannedTimes: true }).showPlannedTimes).toBe(true);
        expect(normalizeSettings({ showPlannedTimes: 'true' }).showPlannedTimes).toBe(false);
        expect(normalizeSettings({ showPlannedTimes: 1 }).showPlannedTimes).toBe(false);
        expect(data.settings.journalFolder).toBe('faketime');
    });

    it('trims only block details older than 400 entries, keeping daily totals', () => {
        const records: DayRecord[] = [];
        for (let i = 0; i < 405; i++) {
            const d = new Date(2025, 0, 1 + i, 12, 0, 0, 0);
            const key = dateKeyLocal(d);
            records.push({
                date: key,
                blocks: [{ id: 'b' + i, title: 'T', kind: 'focus', quadrant: 'q2', plannedSec: 600, actualSec: 600, status: 'done' }],
                focusSec: 600,
                breakSec: 0,
                score: 9,
                quadrantSec: { q1: 0, q2: 600, q3: 0, q4: 0 },
                mixedColor: '#e09a3e',
            });
        }
        const pruned = pruneHistoryDetails(records);
        expect(pruned).toHaveLength(405);
        expect(pruned[0].blocks).toHaveLength(0);
        expect(pruned[0].detailPruned).toBe(true);
        expect(pruned[0].score).toBe(9);
        expect(pruned[404].blocks).toHaveLength(1);
    });
});

function dateKeyLocal(d: Date): string {
    const p = (n: number) => String(n).padStart(2, '0');
    return d.getFullYear() + '-' + p(d.getMonth() + 1) + '-' + p(d.getDate());
}

describe('pool reorder, defer and break edge cases', () => {
    it('reorders and moves pool cards across quadrants without losing any', () => {
        const state = createEmptyState(at(9));
        const a = addPoolBlock(state, { title: 'A', minutes: 10, quadrant: 'q1' });
        const b = addPoolBlock(state, { title: 'B', minutes: 10, quadrant: 'q1' });
        const c = addPoolBlock(state, { title: 'C', minutes: 10, quadrant: 'q2' });
        expect(movePoolItem(state, b.id, -1)).toBe(true);
        expect(state.pool.filter((x) => x.quadrant === 'q1').map((x) => x.title)).toEqual(['B', 'A']);
        expect(movePoolItem(state, b.id, -1)).toBe(false); // B is already first in q1
        expect(placePoolItem(state, c.id, 'q1', a.id)).toBe(true);
        expect(state.pool.filter((x) => x.quadrant === 'q1').map((x) => x.title)).toEqual(['B', 'C', 'A']);
        expect(state.pool).toHaveLength(3);
    });

    it('setPlannedOrder ignores duplicate/unknown ids and keeps every planned block once', () => {
        const state = createEmptyState(at(9));
        const a = schedulePoolBlock(state, addPoolBlock(state, { title: 'A', minutes: 10, quadrant: 'q1' }).id)!;
        const b = schedulePoolBlock(state, addPoolBlock(state, { title: 'B', minutes: 10, quadrant: 'q1' }).id)!;
        setPlannedOrder(state, [b.id, b.id, 'nope', a.id, a.id]);
        expect(state.tower.filter((x) => x.status === 'planned').map((x) => x.title)).toEqual(['B', 'A']);
    });

    it('pause of a sub-second break still reports hadCurrent and removes current', () => {
        const settings = createDefaultSettings();
        const state = createEmptyState(at(9));
        const br = insertBreak(state, 'shortBreak', null, settings)!;
        startTowerBlock(state, br.id, at(9));
        const result = pauseCurrent(state, at(9) + 200);
        expect(result.hadCurrent).toBe(true);
        expect(result.done).toBeNull();
        expect(result.plannedRemainder).toBeNull();
        expect(state.tower.some((block) => block.status === 'current')).toBe(false);
    });

    it('planExtraBlock ends the overtime segment and creates a same-task block with entered minutes at queue front', () => {
        const state = createEmptyState(at(9));
        const task = addPoolBlock(state, { title: '超时任务', minutes: 20, quadrant: 'q1', noteLink: 'Projects/Plan.md' });
        const queued = schedulePoolBlock(state, addPoolBlock(state, { title: '后排任务', minutes: 10, quadrant: 'q2' }).id)!;
        startPoolBlock(state, task.id, at(9));
        const result = planExtraBlock(state, at(9, 25), 12);
        expect(result).not.toBeNull();
        expect(result!.ended.status).toBe('done');
        expect(result!.ended.actualSec).toBe(25 * 60);
        expect(result!.ended.startedAt).toBe(at(9));
        expect(result!.ended.endedAt).toBe(at(9, 25));
        // Duplicate live titles get a continuous Chinese-numeral series.
        expect(result!.ended.title).toBe('超时任务一');
        expect(result!.next).toMatchObject({
            title: '超时任务二',
            kind: 'focus',
            quadrant: 'q1',
            plannedSec: 12 * 60,
            doneSec: 0,
            status: 'planned',
            noteLink: 'Projects/Plan.md',
        });
        expect(result!.next.id).not.toBe(task.id);
        const planned = state.tower.filter((block) => block.status === 'planned');
        expect(planned.map((block) => block.id)).toEqual([result!.next.id, queued.id]);
        expect(state.tower.some((block) => block.status === 'current')).toBe(false);
        expect(summarizeDoneBlocks(state.tower, createDefaultSettings()).focusSec).toBe(25 * 60);
    });

    it('planExtraBlock validates minutes and only works on a running focus block', () => {
        const settings = createDefaultSettings();
        const state = createEmptyState(at(9));
        expect(planExtraBlock(state, at(9), 10)).toBeNull();
        const breakBlock = insertBreak(state, 'shortBreak', null, settings)!;
        startTowerBlock(state, breakBlock.id, at(9));
        expect(planExtraBlock(state, at(9, 6), 10)).toBeNull();
        expect(state.tower.some((block) => block.status === 'current')).toBe(true);
        expect(state.tower.filter((block) => block.status === 'planned')).toHaveLength(0);

        const idle = createEmptyState(at(9));
        const task = addPoolBlock(idle, { title: '专注', minutes: 5, quadrant: 'q2' });
        startPoolBlock(idle, task.id, at(9));
        const snapshot = idle.tower.length;
        expect(planExtraBlock(idle, at(9, 6), 0)).toBeNull();
        expect(planExtraBlock(idle, at(9, 6), 1441)).toBeNull();
        expect(planExtraBlock(idle, at(9, 6), Number.NaN)).toBeNull();
        expect(idle.tower.length).toBe(snapshot);
        const ok = planExtraBlock(idle, at(9, 6), 10);
        expect(ok?.next.plannedSec).toBe(10 * 60);
        expect(ok?.next.presetSeries).toBeUndefined();
    });

    it('planExtraBlock keeps the exact preset-instance title for a same-task continuation', () => {
        const state = createEmptyState(at(9));
        const block = addPresetInstanceToPool(state, { title: '工作', minutes: 20, quadrant: 'q2' });
        startPoolBlock(state, block.id, at(9));
        const res = planExtraBlock(state, at(9, 25), 10);
        expect(res?.ended.title).toBe('工作一');
        expect(res?.next.title).toBe('工作一');
        expect(res?.next.presetSeries).toBe('工作');
        expect(res?.next.seriesOrder).toBe(1);
        // A distinct same-name block from the done original still gets the next number.
        const extra = createSameNamePlannedBlock(state, res!.ended.id);
        expect(extra?.title).toBe('工作二');
    });

    it('extendCurrent stacks repeated +5m clicks instead of resetting to 5m', () => {
        const state = createEmptyState(at(9));
        const task = addPoolBlock(state, { title: '专注', minutes: 25, quadrant: 'q2' });
        startPoolBlock(state, task.id, at(9));
        const t = at(9, 26); // already overtime by 1m
        extendCurrent(state, 300, t);
        extendCurrent(state, 300, t);
        expect(currentElapsed(state.tower.find((b) => b.status === 'current')!, t)).toBe(26 * 60);
        const current = state.tower.find((b) => b.status === 'current')!;
        expect(current.plannedSec - 26 * 60).toBe(10 * 60); // 10 minutes remaining after two clicks
    });

    it('retimes one planned break and refuses to drop breaks into quadrants', () => {
        const settings = createDefaultSettings();
        const state = createEmptyState(at(9));
        const br = insertBreak(state, 'shortBreak', null, settings)!;
        expect(updatePlannedBreakDuration(state, br.id, 12)).toBe(true);
        expect(br.plannedSec).toBe(12 * 60);
        expect(returnPlannedToPool(state, br.id, 'q1')).toBe(false);
        expect(state.tower.some((block) => block.id === br.id)).toBe(true);
    });

    it('reports both lower and upper deficits when both break-spacing sides fail', () => {
        const settings = createDefaultSettings();
        settings.breakCooldownEnabled = false;
        const state = createEmptyState(at(9));
        insertBreak(state, 'shortBreak', null, settings);
        const fA = schedulePoolBlock(state, addPoolBlock(state, { title: 'A', minutes: 5, quadrant: 'q2' }).id)!;
        const fB = schedulePoolBlock(state, addPoolBlock(state, { title: 'B', minutes: 10, quadrant: 'q2' }).id)!;
        insertBreak(state, 'shortBreak', fB.id, settings);
        settings.breakCooldownEnabled = true;
        settings.breakCooldownMin = 20;
        const check = breakEligibility(state, fA.id, settings);
        expect(check.allowed).toBe(false);
        expect(check.lowerNeededSec).toBe(15 * 60);
        expect(check.upperNeededSec).toBe(10 * 60);
    });
});

describe('history range, consistent settings and stats helpers', () => {
    it('supports streaks longer than 90 days without a 90-bar cap', () => {
        const settings = createDefaultSettings();
        const state = createEmptyState(at(12, 0, 24));
        for (let offset = 120; offset >= 1; offset--) {
            const d = new Date(2026, 11, 24, 12, 0, 0, 0);
            d.setDate(d.getDate() - offset);
            state.history.push({
                date: dateKeyLocal(d),
                blocks: [],
                detailPruned: true,
                focusSec: 500 * 60,
                breakSec: 0,
                score: 500,
                quadrantSec: { q1: 0, q2: 500 * 60, q3: 0, q4: 0 },
                mixedColor: '#e09a3e',
            });
        }
        const bars = lastNDays(state, settings, at(12, 0, 24), 125);
        expect(bars).toHaveLength(125);
        expect(achievementStats(bars, 432).streak).toBe(120);
        expect(lastNDays(state, settings, at(12, 0, 24), 0)).toHaveLength(1);
    });

    it('recomputes historical bars from blocks with current scores/colors so details match', () => {
        const settings = createDefaultSettings();
        const state = createEmptyState(at(10, 0, 23));
        const task = addPoolBlock(state, { title: 'Q2工作', minutes: 10, quadrant: 'q2' });
        startPoolBlock(state, task.id, at(9));
        completeCurrent(state, at(9, 10));
        archiveIfNeeded(state, settings, at(10, 0, 24));
        expect(state.history[0].score).toBeCloseTo(10 * 0.7 + (24 * 60 - 10) * 0.3);
        settings.scores.q2 = 0.75;
        settings.colors.q2 = '#123456';
        const bars = lastNDays(state, settings, at(10, 0, 24), 7);
        const yest = bars.find((bar) => bar.date === '2026-12-23')!;
        expect(yest.score).toBeCloseTo(10 * 0.75 + (24 * 60 - 10) * 0.3);
        // Recomputed proportionally from the RdBu diverging ramp, not from a custom quadrant color.
        expect(yest.mixedColor).not.toBeNull();
        expect(yest.mixedColor).not.toBe('#123456');
    });

    it('uses WCAG contrast and exact 100% rounded breakdowns', () => {
        expect(contrastTextColor('#7b7fd4')).toBe('#1f2328');
        expect(percentageBreakdown([1, 1, 1]).reduce((a, b) => a + b, 0)).toBe(100);
        expect(percentageBreakdown([0, 0])).toEqual([0, 0]);
        expect(formatShortDuration(59.6)).toBe('1m');
    });
});

describe('journal Markdown writer (pure)', () => {
    it('builds localized summary/timeline/backlog and updates only managed markers', () => {
        const settings = createDefaultSettings();
        const state = createEmptyState(at(9));
        const task = addPoolBlock(state, { title: '写\n方案', minutes: 20, quadrant: 'q2', noteLink: 'Projects/Plan.md' });
        startPoolBlock(state, task.id, at(9));
        completeCurrent(state, at(9, 20));
        addPoolBlock(state, { title: '剩余待办', minutes: 15, quadrant: 'q1' });
        const section = buildDayJournalSection('2026-12-23', state.tower, state.pool, settings, true, at(10));
        expect(section).toContain('今日得分');
        expect(section).toContain('Projects/Plan.md');
        expect(section).toContain('剩余待办');
        const initial = upsertManagedSection(null, '2026-12-23', section);
        expect(initial.startsWith('# 2026-12-23')).toBe(true);
        const userNote = '# 2026-12-23\n\n我的日记第一段。\n';
        const appended = upsertManagedSection(userNote, '2026-12-23', section);
        expect(appended).toContain('我的日记第一段。');
        const replaced = upsertManagedSection(appended, '2026-12-23', section + '\n\n新增一行');
        expect(replaced).toContain('新增一行');
        expect(replaced.split(JOURNAL_START)).toHaveLength(2);
        expect(replaced.split(JOURNAL_END)).toHaveLength(2);
    });
});

describe('immediate break start and pure day labels', () => {
    it('starts a break immediately from idle', () => {
        const settings = createDefaultSettings();
        const state = createEmptyState(at(9));
        const result = startBreakNow(state, 'shortBreak', settings, at(9));
        expect(result.started).not.toBeNull();
        expect(state.tower).toHaveLength(1);
        expect(state.tower[0]).toMatchObject({
            status: 'current',
            kind: 'shortBreak',
            plannedSec: settings.shortBreakMin * 60,
            runningSince: at(9),
        });
    });

    it('pauses running focus and keeps its remainder first for after the break', () => {
        const settings = createDefaultSettings();
        const state = createEmptyState(at(9));
        const task = addPoolBlock(state, { title: '方案', minutes: 25, quadrant: 'q2', noteLink: 'Projects/Plan.md' });
        startPoolBlock(state, task.id, at(9));
        const result = startBreakNow(state, 'longBreak', settings, at(9, 10));
        expect(result.started?.kind).toBe('longBreak');
        expect(state.tower.map((b) => b.status)).toEqual(['done', 'current', 'planned']);
        const [done, current, remainder] = state.tower;
        expect(done.actualSec).toBe(600);
        expect(done.startedAt).toBe(at(9));
        expect(done.endedAt).toBe(at(9, 10));
        expect(current.kind).toBe('longBreak');
        expect(current.plannedSec).toBe(settings.longBreakMin * 60);
        expect(current.runningSince).toBe(at(9, 10));
        expect(remainder).toMatchObject({
            kind: 'focus',
            title: '方案',
            plannedSec: 15 * 60,
            doneSec: 10 * 60,
            quadrant: 'q2',
            noteLink: 'Projects/Plan.md',
        });
        // Ending the break leaves the remainder ready to resume.
        pauseCurrent(state, at(9, 15));
        expect(state.tower.some((b) => b.status === 'current')).toBe(false);
        expect(startTowerBlock(state, remainder.id, at(9, 15))).toBe(true);
        expect(state.tower.find((b) => b.status === 'current')?.id).toBe(remainder.id);
    });

    it('switches from a running break to another break cleanly without phantom remainder', () => {
        const settings = createDefaultSettings();
        const state = createEmptyState(at(9));
        startBreakNow(state, 'shortBreak', settings, at(9));
        const second = startBreakNow(state, 'longBreak', settings, at(9, 5));
        expect(second.started?.kind).toBe('longBreak');
        expect(state.tower).toHaveLength(2);
        expect(state.tower[0].kind).toBe('shortBreak');
        expect(state.tower[0].status).toBe('done');
        expect(state.tower[0].actualSec).toBe(300);
        expect(state.tower[1].status).toBe('current');
        expect(state.pool).toHaveLength(0);
    });

    it('immediate break cooldown counts actual elapsed focus and does not mutate on preview', () => {
        const settings = createDefaultSettings();
        settings.breakCooldownEnabled = true;
        settings.breakCooldownMin = 20;
        const state = createEmptyState(at(8, 50));
        const firstBreak = insertBreak(state, 'shortBreak', null, settings)!;
        startTowerBlock(state, firstBreak.id, at(8, 50));
        pauseCurrent(state, at(8, 55));
        // Add planned focus after the first break: full planned duration counts for queued insertion,
        // but immediate break only counts what is actually worked by now.
        const task = addPoolBlock(state, { title: '专注', minutes: 30, quadrant: 'q2' });
        startPoolBlock(state, task.id, at(8, 55));
        const preview = immediateBreakEligibility(state, settings, at(9));
        expect(preview.allowed).toBe(false);
        expect(preview.lowerNeededSec).toBe(15 * 60); // only 5 actual minutes worked so far
        expect(state.tower.filter((b) => b.status === 'done')).toHaveLength(1); // preview did not settle current
        expect(immediateBreakEligibility(state, settings, at(9, 15)).allowed).toBe(true);
        const started = startBreakNow(state, 'shortBreak', settings, at(9, 15));
        expect(started.started).not.toBeNull();
        expect(state.tower.some((b) => b.status === 'done' && b.actualSec === 20 * 60)).toBe(true);
    });

    it('formats day labels in English and Chinese without moment and validates dates', () => {
        expect(formatDayLabel('2026-12-24', false)).toBe('Dec 24, Thu');
        expect(formatDayLabel('2026-12-24', true)).toBe('12月24日 周四');
        expect(formatDayLabel('2026-02-30', false)).toBe('2/30');
        expect(formatDayLabel('bad', true)).toBe('bad');
    });
});

describe('daily preset block numbering and compaction', () => {
    const workPreset = { title: '工作', minutes: 25, quadrant: 'q2' as const };

    it('numbers each preset addition per series for today using Chinese numerals', () => {
        const state = createEmptyState(at(9));
        const a1 = addPresetInstanceToPool(state, workPreset);
        const a2 = addPresetInstanceToPool(state, workPreset);
        const r1 = addPresetInstanceToPool(state, { title: '阅读', minutes: 15, quadrant: 'q3' });
        const a3 = addPresetInstanceToPool(state, workPreset);
        expect(a1.title).toBe('工作一');
        expect(a2.title).toBe('工作二');
        expect(a3.title).toBe('工作三');
        expect(r1.title).toBe('阅读一');
        expect(a1.presetSeries).toBe('工作');
        expect(state.pool.map((b) => b.title)).toEqual(['工作一', '工作二', '阅读一', '工作三']);
        expect(toChineseNumeral(1)).toBe('一');
        expect(toChineseNumeral(10)).toBe('十');
        expect(toChineseNumeral(11)).toBe('十一');
        expect(toChineseNumeral(20)).toBe('二十');
        expect(toChineseNumeral(105)).toBe('一百零五');
        // Manual non-preset blocks are not auto-numbered.
        const manual = addPoolBlock(state, { title: '手动事项', minutes: 20, quadrant: 'q1' });
        expect(manual.title).toBe('手动事项');
        expect(manual.presetSeries).toBeUndefined();
    });

    it('compacts numbers across pool and tower after deletions and on manual rename', () => {
        const state = createEmptyState(at(9));
        const w1 = addPresetInstanceToPool(state, workPreset);
        const w2 = addPresetInstanceToPool(state, workPreset);
        const w3 = addPresetInstanceToPool(state, workPreset);
        const w4 = addPresetInstanceToPool(state, workPreset);
        schedulePoolBlock(state, w3.id); // w3 moves to tower planned, keeps order rank 3
        removePoolBlock(state, w2.id); // delete #2 -> #3 and #4 shift down
        const seriesTitles = [...state.tower, ...state.pool]
            .filter((b) => b.presetSeries === '工作')
            .sort((a, b) => (a.seriesOrder ?? 0) - (b.seriesOrder ?? 0))
            .map((b) => b.title);
        expect(seriesTitles).toEqual(['工作一', '工作二', '工作三']);
        expect(state.tower.find((b) => b.id === w3.id)?.title).toBe('工作二');
        expect(state.pool.some((b) => b.id === w1.id)).toBe(true);
        expect(state.pool.some((b) => b.id === w4.id)).toBe(true);

        // Manual rename detaches the item from auto-numbering and compacts the rest.
        updatePoolBlock(state, w4.id, { title: '自定义名称' });
        expect(state.pool.find((b) => b.id === w4.id)?.presetSeries).toBeUndefined();
        const remaining = [...state.tower, ...state.pool]
            .filter((b) => b.presetSeries === '工作')
            .sort((a, b) => (a.seriesOrder ?? 0) - (b.seriesOrder ?? 0))
            .map((b) => b.title);
        expect(remaining).toEqual(['工作一', '工作二']);
        // Saving unchanged title does not detach a numbered item.
        const planned = state.tower.find((b) => b.id === w3.id)!;
        updatePlannedBlock(state, w3.id, { title: planned.title, quadrant: 'q1' });
        expect(planned.presetSeries).toBe('工作');
        expect(planned.quadrant).toBe('q1');
    });

    it('restores exact series positions on undo compaction and keeps fields through pause/resume', () => {
        const state = createEmptyState(at(9));
        const w1 = addPresetInstanceToPool(state, workPreset);
        const w2 = addPresetInstanceToPool(state, workPreset);
        const w3 = addPresetInstanceToPool(state, workPreset);
        const snapshot = { ...w2 };
        removePoolBlock(state, w2.id);
        expect(state.pool.map((b) => b.title)).toEqual(['工作一', '工作二']);
        state.pool.splice(1, 0, snapshot);
        compactPresetSeries(state);
        expect(state.pool.map((b) => b.title)).toEqual(['工作一', '工作二', '工作三']);

        startPoolBlock(state, w2.id, at(9)); // start w2 -> becomes current with presetSeries
        pauseCurrent(state, at(9, 5)); // pause -> planned remainder keeps presetSeries
        const rem = state.tower.find((b) => b.status === 'planned' && b.presetSeries === '工作');
        expect(rem?.presetSeries).toBe('工作');
        expect(rem?.title).toBe('工作二');
        expect(w1.title).toBe('工作一');
        expect(w3.title).toBe('工作三');
    });

    it('keeps pause/resume continuations under one preset number through parallel handling', () => {
        const settings = createDefaultSettings();
        const state = createEmptyState(at(9));
        const urgentPreset = { title: '错题', minutes: 30, quadrant: 'q1' as const };
        const first = addPresetInstanceToPool(state, urgentPreset);
        startPoolBlock(state, first.id, at(9));
        const q2 = addPoolBlock(state, { title: '插曲', minutes: 20, quadrant: 'q1' });
        const watch = addPoolToParallelWatch(state, q2.id, settings)!;
        pauseCurrent(state, at(9, 5));
        startParallelHandling(state, watch.id, at(9, 5));
        finishParallelHandling(state, at(9, 7), 'temporary');
        const remainder = state.tower.find((b) => b.status === 'planned' && b.presetSeries === '错题')!;
        expect(remainder.title).toBe('错题一');
        expect(remainder.continuationOf).toBe(first.id);
        startTowerBlock(state, remainder.id, at(9, 8));
        pauseCurrent(state, at(9, 10));
        compactPresetSeries(state);
        const titles = [...state.tower, ...state.pool]
            .filter((b) => b.presetSeries === '错题')
            .map((b) => b.title);
        expect(titles).toEqual(['错题一', '错题一', '错题一']);
        expect(addPresetInstanceToPool(state, urgentPreset).title).toBe('错题二');
    });

    it('resets numbering on a new day and brings carry-over items without number collisions', () => {
        const settings = createDefaultSettings();
        const state = createEmptyState(at(23, 50));
        addPresetInstanceToPool(state, workPreset);
        addPresetInstanceToPool(state, workPreset);
        expect(archiveIfNeeded(state, settings, at(0, 5, 24))).toBe(true);
        expect(state.carryOver?.items).toHaveLength(2);
        expect(acceptCarryOver(state)).toBe(2);
        // Today's fresh preset click starts after existing carried series without duplicates;
        // with an empty board on a new day it starts from 工作一.
        const freshDay = createEmptyState(at(8, 24));
        addPresetInstanceToPool(freshDay, workPreset);
        expect(freshDay.pool[0].title).toBe('工作一');

        // Adding carry-over items onto a day that already has 工作一 appends without collision.
        state.pool = [addPresetInstanceToPool(state, workPreset)];
        expect(acceptCarryOver(state)).toBe(0); // carryOver was already cleared above
        state.carryOver = { date: '2026-12-23', items: [{ id: 'c1', title: '工作二', quadrant: 'q2', remainingSec: 600, doneSec: 0, presetSeries: '工作' }] };
        acceptCarryOver(state);
        const titles = state.pool.map((b) => b.title);
        expect(new Set(titles).size).toBe(titles.length);
        expect(titles.sort()).toEqual(['工作一', '工作二'].sort());
    });

    it('creates a same-name block at the end of the reserved queue with continuous numbering', () => {
        const state = createEmptyState(Date.parse('2026-12-24T00:00:00'));
        state.tower = [
            { id: 'd1', title: '错题', kind: 'focus', quadrant: 'q1', plannedSec: 600, actualSec: 600, status: 'done', startedAt: 1000, endedAt: 1600 },
            { id: 'p1', title: '休息', kind: 'shortBreak', quadrant: 'q1', plannedSec: 300, status: 'planned' },
        ];
        const created = createSameNamePlannedBlock(state, 'd1');
        expect(created?.status).toBe('planned');
        expect(state.tower.map((b) => b.title)).toEqual(['错题一', '休息', '错题二']);
        expect(state.tower[2].plannedSec).toBe(600);

        // Running block: numbering continues and the running block is untouched.
        state.tower = [
            { id: 'd2', title: '错题一', kind: 'focus', quadrant: 'q1', plannedSec: 600, actualSec: 600, status: 'done', startedAt: 2000, endedAt: 2600 },
            { id: 'c1', title: '错题二', kind: 'focus', quadrant: 'q1', plannedSec: 600, status: 'current', startedAt: 3000 },
        ];
        const second = createSameNamePlannedBlock(state, 'c1');
        expect(second?.title).toBe('错题三');
        expect(second?.status).toBe('planned');
        expect(state.tower.find((b) => b.id === 'c1')?.status).toBe('current');
        expect(createSameNamePlannedBlock(state, 'missing')).toBeNull();

        // Legacy duplicate seriesOrder values are compacted so the next
        // same-name block always gets a distinct number.
        state.tower = [
            { id: 'l1', title: '错题一', kind: 'focus', quadrant: 'q1', plannedSec: 600, actualSec: 600, status: 'done', startedAt: 1000, endedAt: 1600, presetSeries: '错题', seriesOrder: 1 },
            { id: 'l2', title: '错题一', kind: 'focus', quadrant: 'q1', plannedSec: 600, actualSec: 600, status: 'done', startedAt: 1700, endedAt: 2300, presetSeries: '错题', seriesOrder: 1, continuationOf: 'l1' },
            { id: 'l3', title: '错题一', kind: 'focus', quadrant: 'q1', plannedSec: 600, actualSec: 600, status: 'done', startedAt: 2400, endedAt: 3000, presetSeries: '错题', seriesOrder: 1 },
        ];
        const third = createSameNamePlannedBlock(state, 'l2');
        expect(third?.title).toBe('错题三');
        expect(state.tower.filter(b => b.presetSeries === '错题').map(b => [b.title, b.seriesOrder])).toEqual([
            ['错题一', 1], ['错题一', 1], ['错题二', 2], ['错题三', 3],
        ]);

        // Legacy extra-time block with no series fields but the same chainId
        // is repaired into the same numbered series instead of becoming 错题一.
        state.tower = [
            { id: 's1', title: '错题一', kind: 'focus', quadrant: 'q1', plannedSec: 600, actualSec: 600, status: 'done', startedAt: 1000, endedAt: 1600, presetSeries: '错题', seriesOrder: 1, chainId: 'ch1' },
            { id: 's2', title: '错题二', kind: 'focus', quadrant: 'q1', plannedSec: 600, actualSec: 600, status: 'done', startedAt: 1700, endedAt: 2300, presetSeries: '错题', seriesOrder: 2, chainId: 'ch2' },
            { id: 's3', title: '错题三', kind: 'focus', quadrant: 'q1', plannedSec: 600, actualSec: 600, status: 'done', startedAt: 2400, endedAt: 3000, presetSeries: '错题', seriesOrder: 3, chainId: 'ch3' },
            { id: 'legacy', title: '错题三', kind: 'focus', quadrant: 'q1', plannedSec: 600, status: 'current', startedAt: 3100, chainId: 'ch3' },
        ];
        const fourth = createSameNamePlannedBlock(state, 's3');
        expect(state.tower.find(b => b.id === 'legacy')?.title).toBe('错题三');
        expect(state.tower.find(b => b.id === 'legacy')?.seriesOrder).toBe(3);
        expect(fourth?.title).toBe('错题四');
    });

    it('merges short done fragments into the lower neighbour and excludes them from numbering', () => {
        const settings = createDefaultSettings();
        settings.minRecordMin = 2;
        const state = createEmptyState(Date.parse('2026-12-24T00:00:00'));
        const base = Date.parse('2026-12-24T10:00:00');
        state.tower = [
            { id: 'a', title: '错题一', kind: 'focus', quadrant: 'q1', plannedSec: 1800, actualSec: 1800, status: 'done', startedAt: base, endedAt: base + 1800000, presetSeries: '错题', seriesOrder: 1 },
            { id: 'tiny', title: '错题二', kind: 'focus', quadrant: 'q1', plannedSec: 1800, actualSec: 104, status: 'done', startedAt: base + 1900000, endedAt: base + 2004000, presetSeries: '错题', seriesOrder: 2 },
            { id: 'b', title: '错题三', kind: 'focus', quadrant: 'q1', plannedSec: 1800, status: 'current', startedAt: base + 2100000, presetSeries: '错题', seriesOrder: 3 },
        ];
        compactPresetSeries(state);
        normalizeMergedShortBlocks(state, settings);
        compactPresetSeries(state);
        expect(state.tower[1].mergedInto).toBe('a');
        expect(state.tower[1].title).toBe('错题一');
        expect(state.tower[2].title).toBe('错题二'); // number closed the gap
        expect(createSameNamePlannedBlock(state, 'b')?.title).toBe('错题三');
        compactPresetSeries(state);
        normalizeMergedShortBlocks(state, settings);
        expect(state.tower.filter((b) => b.id !== 'tiny' && b.presetSeries === '错题').map((b) => b.title)).toEqual(['错题一', '错题二', '错题三']);
    });

    it('normalizes imported preset series to contiguous numbers without touching archived history', () => {
        const historyTitle = '工作二';
        const data = normalizePluginData({
            state: {
                dayKey: '2026-12-24',
                tower: [{ id: 't1', title: '工作三', kind: 'focus', quadrant: 'q2', plannedSec: 600, status: 'planned', presetSeries: '工作', seriesOrder: 3 }],
                pool: [{ id: 'p1', title: '工作一', quadrant: 'q2', remainingSec: 600, doneSec: 0, presetSeries: '工作', seriesOrder: 1 }],
                history: [{ date: '2026-12-23', blocks: [{ id: 'h1', title: historyTitle, kind: 'focus', quadrant: 'q2', plannedSec: 600, actualSec: 600, status: 'done', presetSeries: '工作' }], focusSec: 600, breakSec: 0, score: 9, quadrantSec: { q1: 0, q2: 600, q3: 0, q4: 0 }, mixedColor: null }],
            },
        }, at(9, 0, 24));
        const titles = [...data.state.tower, ...data.state.pool].map((b) => b.title);
        expect(titles.sort()).toEqual(['工作一', '工作二'].sort());
        expect(data.state.history[0].blocks[0].title).toBe('工作二');
    });
});

describe('urgent placeholder, daily bucket and auto-next (0.3.4)', () => {
    it('starts an open-ended urgent placeholder, pauses current focus, and classifies at finish', () => {
        const settings = createDefaultSettings();
        const state = createEmptyState(at(9));
        const task = addPoolBlock(state, { title: '方案', minutes: 25, quadrant: 'q2' });
        startPoolBlock(state, task.id, at(9));
        const urgent = startUrgentPlaceholder(state, at(9, 10));
        expect(urgent.started?.openEnded).toBe(true);
        expect(urgent.started?.plannedSec).toBe(0);
        expect(urgent.pausedDone?.actualSec).toBe(600);
        expect(urgent.pausedRemainder?.plannedSec).toBe(15 * 60);
        expect(state.tower.some((b) => b.status === 'current' && b.openEnded)).toBe(true);
        expect(computeSchedule(state.tower, at(9, 10)).current?.overtimeSec).toBe(0);
        // Cannot start a second urgent placeholder while one is active.
        expect(startUrgentPlaceholder(state, at(9, 11)).alreadyActive).toBe(true);
        const pending = stopUrgentPlaceholder(state, at(9, 12));
        expect(pending?.pendingClassify).toBe(true);
        expect(pending?.actualSec).toBe(120);
        expect(pending?.quadrant).toBeUndefined();
        // Pending blocks are skipped from task scoring while daily residual still covers elapsed time.
        const pendingSummary = summarizeDoneBlocks(state.tower, settings, 12 * 60);
        expect(pendingSummary.focusSec).toBe(600); // paused done focus only
        expect(pendingSummary.dailySec).toBe(12 * 60 - 600);
        expect(classifyUrgentBlock(state, pending!.id, { title: '', category: 'q1' })).toBeNull();
        const classified = classifyUrgentBlock(state, pending!.id, { title: '处理突发', category: 'q1', actualSec: 90 });
        expect(classified?.pendingClassify).toBeUndefined();
        expect(classified?.quadrant).toBe('q1');
        expect(classified?.title).toBe('处理突发');
        expect(classified?.actualSec).toBe(90);
        const summary = summarizeDoneBlocks(state.tower, settings, 12 * 60);
        expect(summary.focusSec).toBe(600 + 90);
        expect(summary.quadrantSec.q1).toBe(90);
    });

    it('can classify an urgent block as fifth daily and suspend stops it as pending', () => {
        const settings = createDefaultSettings();
        const state = createEmptyState(at(9));
        const urgent = startUrgentPlaceholder(state, at(9)).started!;
        const pending = stopUrgentPlaceholder(state, at(9, 5))!;
        const daily = classifyUrgentBlock(state, pending.id, { title: '小睡', category: 'daily' });
        expect(daily?.daily).toBe(true);
        expect(daily?.quadrant).toBeUndefined();
        expect(summarizeDoneBlocks(state.tower, settings, 30 * 60).focusSec).toBe(0);
        expect(summarizeDoneBlocks(state.tower, settings, 30 * 60).dailySec).toBe(30 * 60);
        // Suspended open-ended placeholder becomes pending done at last heartbeat.
        const s2 = createEmptyState(at(9));
        startUrgentPlaceholder(s2, at(9));
        expect(handleSuspendGap(s2, at(9, 20), at(9, 5), 120, true)).toBe(true);
        expect(s2.tower.some((b) => b.status === 'current')).toBe(false);
        expect(s2.tower[0].pendingClassify).toBe(true);
        expect(s2.tower[0].actualSec).toBe(5 * 60);
        void urgent;
    });

    it('supports overtime recorded duration for complete, pause and plan-extra', () => {
        const state = createEmptyState(at(9));
        const task = addPoolBlock(state, { title: '超时', minutes: 20, quadrant: 'q2' });
        startPoolBlock(state, task.id, at(9));
        const done = completeCurrent(state, at(9, 40), 25 * 60)!;
        expect(done.actualSec).toBe(25 * 60);
        expect(done.startedAt).toBe(at(9));
        expect(done.endedAt).toBe(at(9, 25));
        expect(summarizeDoneBlocks(state.tower, createDefaultSettings(), 40 * 60).dailySec).toBe(15 * 60);

        const s2 = createEmptyState(at(9));
        const t2 = addPoolBlock(s2, { title: '超时暂停', minutes: 30, quadrant: 'q2' });
        startPoolBlock(s2, t2.id, at(9));
        const paused = pauseCurrent(s2, at(9, 40), 25 * 60);
        expect(paused.done?.actualSec).toBe(25 * 60);
        expect(paused.plannedRemainder?.plannedSec).toBe(5 * 60);
        expect(paused.plannedRemainder?.doneSec).toBe(25 * 60);

        // Overtime confirmation records only the chosen minutes; even when that
        // is below plannedSec it must not spawn a future reserved remainder.
        const s4 = createEmptyState(at(9));
        const t4 = addPoolBlock(s4, { title: '超时确认暂停', minutes: 10, quadrant: 'q2' });
        startPoolBlock(s4, t4.id, at(9));
        const overtimePaused = pauseCurrent(s4, at(9, 30), 5 * 60, true);
        expect(overtimePaused.done?.actualSec).toBe(5 * 60);
        expect(overtimePaused.plannedRemainder).toBeNull();
        expect(s4.tower.some((b) => b.status === 'planned')).toBe(false);

        const s3 = createEmptyState(at(9));
        const t3 = addPoolBlock(s3, { title: '再安排', minutes: 20, quadrant: 'q2' });
        const other = schedulePoolBlock(s3, addPoolBlock(s3, { title: '后面的', minutes: 10, quadrant: 'q1' }).id)!;
        startPoolBlock(s3, t3.id, at(9));
        const result = planExtraBlock(s3, at(9, 40), 12, 25 * 60)!;
        expect(result.ended.actualSec).toBe(25 * 60);
        expect(result.ended.endedAt).toBe(at(9, 25));
        expect(result.next.plannedSec).toBe(12 * 60);
        expect(s3.tower.filter((b) => b.status === 'planned').map((b) => b.id)).toEqual([result.next.id, other.id]);
    });

    it('auto-starts the first reserved block and daily bucket uses the new weight ladder', () => {
        const settings = createDefaultSettings();
        const state = createEmptyState(at(9));
        const first = addPoolBlock(state, { title: 'A', minutes: 10, quadrant: 'q2' });
        const second = schedulePoolBlock(state, addPoolBlock(state, { title: 'B', minutes: 15, quadrant: 'q1' }).id)!;
        startPoolBlock(state, first.id, at(9));
        completeCurrent(state, at(9, 10));
        const started = startNextPlanned(state, at(9, 10))!;
        expect(started.id).toBe(second.id);
        expect(started.status).toBe('current');
        expect(started.runningSince).toBe(at(9, 10));
        // 8h elapsed: daily baseline 8h*0.3 plus 10m q2 task.
        const summary = summarizeDoneBlocks(state.tower, settings, 8 * 60 * 60);
        expect(summary.focusSec).toBe(10 * 60);
        expect(summary.dailySec).toBe(8 * 60 * 60 - 10 * 60);
        expect(summary.score).toBeCloseTo(10 * 0.7 + (8 * 60 - 10) * 0.3);
        expect(settings.dailyScore).toBeGreaterThan(settings.scores.q4);
    });

    it('reorders presets within their quadrant shelf only and migrates old default scores', () => {
        const settings = createDefaultSettings();
        const a = addPreset(settings, '工作', 25, 'q2');
        const b = addPreset(settings, '学习', 30, 'q2');
        const c = addPreset(settings, '杂事', 15, 'q1');
        expect(reorderPresetInQuadrant(settings, b.id, a.id)).toBe(true);
        expect(settings.presets.map((p) => p.id)).toEqual([b.id, a.id, c.id]);
        expect(reorderPresetInQuadrant(settings, a.id, null)).toBe(true);
        expect(settings.presets.map((p) => p.id)).toEqual([b.id, a.id, c.id]);
        expect(reorderPresetInQuadrant(settings, c.id, a.id)).toBe(true);
        expect(settings.presets.filter((p) => p.quadrant === 'q2').map((p) => p.id)).toEqual([b.id, a.id]);
        expect(settings.presets.filter((p) => p.quadrant === 'q1').map((p) => p.id)).toEqual([c.id]);

        const migrated = normalizeSettings({
            scores: { q1: 1.0, q2: 0.9, q3: 0.4, q4: 0.1 },
        });
        expect(migrated.scores).toEqual({ q1: 0.9, q2: 0.7, q3: 0.5, q4: 0.1 });
        expect(migrated.dailyScore).toBe(0.3);
        expect(migrated.autoStartNext).toBe(true);
        expect(normalizeSettings({ autoStartNext: false, dailyScore: 0.25 }).autoStartNext).toBe(false);
        expect(normalizeSettings({ autoStartNext: false, dailyScore: 0.25 }).dailyScore).toBe(0.25);
        const custom = normalizeSettings({ scores: { q1: 1, q2: 0.7, q3: 0.4, q4: 0.1 }, autoStartNext: false });
        expect(custom.scores.q2).toBe(0.7);
        expect(custom.autoStartNext).toBe(false);
    });
});

describe('parallel watch (Q2/Q3 hung on eligible Q1/Q3 main) and completed edits', () => {
    const setupMain = (quadrant: Quadrant, title = '主任务') => {
        const state = createEmptyState(at(9));
        const main = addPoolBlock(state, { title, minutes: 60, quadrant });
        startPoolBlock(state, main.id, at(9));
        return state;
    };

    it('Q1/Q2/Q3 can all parallel mutually; non-addictive Q4 stays blocked', () => {
        const settings = createDefaultSettings();
        expect(settings.parallelIntervalMin).toBe(10);
        expect(settings.parallelReminderSound).toBe(true);
        for (const q of ['q1', 'q2', 'q3', 'q4'] as const) {
            const s = setupMain(q);
            expect(parallelMainEligible(s.tower.find((b) => b.status === 'current'))).toEqual(['q1', 'q2', 'q3', 'q4']);
        }
        for (const main of ['q1', 'q2', 'q3'] as const) {
            const s = setupMain(main);
            for (const incoming of ['q1', 'q2', 'q3'] as const) {
                expect(canAddParallelWatch(s, incoming)).toBe(true);
            }
            expect(canAddParallelWatch(s, 'q4')).toBe(false);
        }
        const idle = createEmptyState(at(9));
        expect(canAddParallelWatch(idle, 'q1')).toBe(true);
        expect(canAddParallelWatch(idle, 'q2')).toBe(true);
        expect(canAddParallelWatch(idle, 'q3')).toBe(true);
        expect(canAddParallelWatch(idle, 'q4')).toBe(true);
        void settings;
    });

    it('moves Q2/Q3 blocks from pool or planned queue into independent watched items and back', () => {
        const settings = createDefaultSettings();
        const state = setupMain('q4');
        const q2 = addPoolBlock(state, { title: '市场调研', minutes: 30, quadrant: 'q3', noteLink: 'Notes/Plan.md' });
        const q3 = addPoolBlock(state, { title: '回消息', minutes: 15, quadrant: 'q3' });
        const q2Planned = schedulePoolBlock(state, addPoolBlock(state, { title: '写报告', minutes: 25, quadrant: 'q3' }).id)!;
        expect(addPoolToParallelWatch(state, 'missing-id', settings)).toBeNull();
        const watchedQ2 = addPoolToParallelWatch(state, q2.id, settings)!;
        const watchedQ3 = addPoolToParallelWatch(state, q3.id, settings)!;
        const watchedPlanned = addPlannedToParallelWatch(state, q2Planned.id, settings)!;
        expect(state.pool.map((b) => b.title)).not.toContain('市场调研');
        expect(state.tower.some((b) => b.id === q2Planned.id)).toBe(false);
        expect(watchedQ2.intervalMs).toBe(10 * 60000);
        expect(watchedQ2.remainingSec).toBe(30 * 60);
        expect(watchedQ2.noteLink).toBe('Notes/Plan.md');
        expect(watchedQ3.quadrant).toBe('q3');
        expect(watchedPlanned.remainingSec).toBe(25 * 60);
        expect(state.parallel).toHaveLength(3);
        const back = removeParallelWatchToPool(state, watchedQ2.id)!;
        expect(back.quadrant).toBe('q3');
        expect(back.remainingSec).toBe(30 * 60);
        expect(state.pool.some((b) => b.id === back.id)).toBe(true);
        expect(state.parallel).toHaveLength(2);
    });

    it('accepts a custom reminder interval when adding a parallel watch', () => {
        const settings = createDefaultSettings();
        const state = setupMain('q4');
        const q2 = addPoolBlock(state, { title: '自定义间隔', minutes: 30, quadrant: 'q3' });
        const watch = addPoolToParallelWatch(state, q2.id, settings, 7)!;
        expect(watch.intervalMs).toBe(7 * 60000);
        expect(watch.remainingMs).toBe(7 * 60000);
        const q3 = addPoolBlock(state, { title: '默认间隔', minutes: 20, quadrant: 'q3' });
        const watchDefault = addPoolToParallelWatch(state, q3.id, settings)!;
        expect(watchDefault.intervalMs).toBe(settings.parallelIntervalMin * 60000);
        expect(watchDefault.remainingMs).toBe(watchDefault.intervalMs);
    });

    it('ticks only while the hang relation is active, pauses on ineligible mains, and keeps per-watch cadence', () => {
        const settings = createDefaultSettings();
        const state = setupMain('q4');
        const q2 = addPoolBlock(state, { title: '挂二', minutes: 30, quadrant: 'q3' });
        const q3 = addPoolBlock(state, { title: '挂三', minutes: 30, quadrant: 'q3' });
        const w2 = addPoolToParallelWatch(state, q2.id, settings)!;
        const w3 = addPoolToParallelWatch(state, q3.id, settings)!;
        expect(updateParallelWatchInterval(state, w2.id, 5)?.intervalMs).toBe(5 * 60000);
        expect(w2.remainingMs).toBe(5 * 60000);
        expect(w3.intervalMs).toBe(10 * 60000);
        let t = at(9, 0) + 1000;
        let ev = tickParallelWatches(state, t, t - 1000, settings);
        expect(ev.dueEvents).toHaveLength(0);
        expect(w2.remainingMs).toBe(5 * 60000 - 1000);
        expect(w3.remainingMs).toBe(10 * 60000 - 1000);
        // Changing the global default does not overwrite existing per-watch intervals.
        const changed = { ...settings, parallelIntervalMin: 20 };
        t += 1000;
        tickParallelWatches(state, t, t - 1000, changed);
        expect(w2.intervalMs).toBe(5 * 60000);
        expect(w3.intervalMs).toBe(10 * 60000);
        // A new focus main of any quadrant keeps urgent watches active.
        const q3Task = addPoolBlock(state, { title: '新Q3', minutes: 20, quadrant: 'q3' });
        startPoolBlock(state, q3Task.id, at(9, 10));
        expect(parallelWatchView(state, w2).eligible).toBe(true);
        expect(parallelWatchView(state, w3).eligible).toBe(true);
        const w3Before = w3.remainingMs;
        const w2Before = w2.remainingMs;
        t += 1000;
        tickParallelWatches(state, t, t - 1000, settings);
        expect(w2.remainingMs).toBe(w2Before - 1000);
        expect(w3.remainingMs).toBe(w3Before - 1000);
        // A break pauses both watches.
        const br = insertBreak(state, 'shortBreak', null, settings)!;
        startTowerBlock(state, br.id, at(9, 20));
        expect(parallelWatchView(state, w2).eligible).toBe(false);
        expect(parallelWatchView(state, w3).eligible).toBe(false);
        // Due + repeat pulse cadence while active on Q1.
        const s2 = setupMain('q4');
        const simpleQ2 = addPoolBlock(s2, { title: '循环', minutes: 30, quadrant: 'q3' });
        const watch = addPoolToParallelWatch(s2, simpleQ2.id, settings)!;
        updateParallelWatchInterval(s2, watch.id, 1);
        watch.remainingMs = 1000;
        const dueAt = at(9, 1);
        const due = tickParallelWatches(s2, dueAt, dueAt - 1000, settings);
        expect(due.dueEvents).toHaveLength(1);
        expect(watch.due).toBe(true);
        expect(watch.pulseRemainingMs).toBe(60000);
        watch.pulseRemainingMs = 1000;
        const pulse = tickParallelWatches(s2, dueAt + 1000, dueAt, settings);
        expect(pulse.pulseEvents).toHaveLength(1);
        expect(watch.pulseRemainingMs).toBe(60000);
        // Becoming eligible again after handling starts a fresh interval without an immediate beep.
        watch.eligible = false;
        const reeligible = tickParallelWatches(s2, dueAt + 2000, dueAt + 1000, settings);
        expect(reeligible.pulseEvents).toHaveLength(0);
        expect(watch.pulseRemainingMs).toBe(60000);
        // Long gaps (sleep) do not advance timers.
        const beforeGap = watch.pulseRemainingMs;
        tickParallelWatches(s2, dueAt + 10 * 60000, dueAt + 1000, settings);
        expect(watch.pulseRemainingMs).toBe(beforeGap);
    });

    it('handles a watched task as an open-ended segment, returns to paused urgent task, and resets or removes the watch', () => {
        const settings = createDefaultSettings();
        const state = setupMain('q4', '紧急主任务');
        const q2 = addPoolBlock(state, { title: '市场调研', minutes: 30, quadrant: 'q3' });
        const watch = addPoolToParallelWatch(state, q2.id, settings)!;
        // Switch to handling: pause main (plugin does this), start open-ended parallel segment.
        pauseCurrent(state, at(9, 10));
        const started = startParallelHandling(state, watch.id, at(9, 10))!;
        expect(started.openEnded).toBe(true);
        expect(started.parallelWatchId).toBe(watch.id);
        expect(started.quadrant).toBe('q3');
        expect(parallelWatchView(state, watch).phase).toBe('handling');
        const ended = finishParallelHandling(state, at(9, 13), 'temporary')!;
        expect(ended.status).toBe('done');
        expect(ended.parallel).toBe(true);
        expect(ended.actualSec).toBe(180);
        expect(ended.quadrant).toBe('q3');
        expect(watch.handledCount).toBe(1);
        expect(watch.handledSec).toBe(180);
        expect(watch.remainingSec).toBe(30 * 60 - 180);
        expect(watch.due).toBe(false);
        expect(watch.remainingMs).toBe(watch.intervalMs);
        const resumed = startNextPlanned(state, at(9, 13))!;
        expect(resumed.title).toBe('紧急主任务');
        const summary = summarizeDoneBlocks(state.tower, settings, 20 * 60);
        expect(summary.quadrantSec.q3).toBe(180);
        expect(summary.quadrantSec.q4).toBe(600);
        // Final handling removes the watch and records the segment.
        pauseCurrent(state, at(9, 20));
        startParallelHandling(state, watch.id, at(9, 20));
        const finalSegment = finishParallelHandling(state, at(9, 22), 'final')!;
        expect(finalSegment.actualSec).toBe(120);
        expect(state.parallel).toHaveLength(0);

        // Reloading the plugin mid-handling resets runningSince to "now"; the
        // open-ended segment must still start at its real time and settle there.
        const r = setupMain('q4', '主任务');
        const rw = addPoolToParallelWatch(r, addPoolBlock(r, { title: '并行段', minutes: 30, quadrant: 'q3' }).id, settings)!;
        pauseCurrent(r, at(9, 10));
        startParallelHandling(r, rw.id, at(9, 10));
        r.lastActiveAt = at(9, 13);
        resumeCurrentAfterLoad(r, at(9, 13)); // 3 min elapsed before reload, runningSince -> at(9,13)
        const sched = computeSchedule(r.tower, at(9, 13));
        expect(Math.round(sched.timings[r.tower.find((b) => b.status === 'current')!.id].start)).toBe(at(9, 10));
        const settled = finishParallelHandling(r, at(9, 13), 'temporary')!;
        expect(settled.startedAt).toBe(at(9, 10));
        expect(settled.endedAt).toBe(at(9, 13));
        // Generic pause during handling records a temporary segment instead of pending classification.
        const s2 = setupMain('q4');
        const watcher = addPoolToParallelWatch(s2, addPoolBlock(s2, { title: '通用打断', minutes: 10, quadrant: 'q3' }).id, settings)!;
        pauseCurrent(s2, at(9, 5));
        startParallelHandling(s2, watcher.id, at(9, 5));
        const done = pauseCurrent(s2, at(9, 7)).done!;
        expect(done.parallel).toBe(true);
        expect(done.pendingClassify).toBeUndefined();
        expect(done.actualSec).toBe(120);
        expect(watcher.handledCount).toBe(1);
    });

    it('normalizes per-watch interval and settings while preserving overrides', () => {
        const settings = normalizeSettings({ parallelIntervalMin: 7, parallelReminderSound: false, autoStartNext: true });
        expect(settings.parallelIntervalMin).toBe(7);
        expect(settings.parallelReminderSound).toBe(false);
        expect(normalizeSettings({ parallelIntervalMin: 999 }).parallelIntervalMin).toBe(240);
        expect(normalizeSettings({ parallelReminderSound: 'no' }).parallelReminderSound).toBe(true);
        expect(normalizeSettings({}).parallelIntervalMin).toBe(10);
        const state = setupMain('q4');
        const watch = addPoolToParallelWatch(state, addPoolBlock(state, { title: '间隔', minutes: 20, quadrant: 'q3' }).id, settings)!;
        updateParallelWatchInterval(state, watch.id, 3);
        const normalized = normalizeState(state, at(9, 5), settings);
        expect(normalized.parallel[0].intervalMs).toBe(3 * 60000);
        expect(normalized.parallel[0].remainingMs).toBe(3 * 60000);
        const legacy = normalizeState({ dayKey: '2026-12-24', tower: [], pool: [], history: [] }, at(9), createDefaultSettings());
        expect(legacy.parallel).toEqual([]);
    });

    it('edits completed focus/break blocks and moves/creates carry-over for watched tasks at midnight', () => {
        const settings = createDefaultSettings();
        const state = createEmptyState(at(9));
        const task = addPoolBlock(state, { title: '完成任务', minutes: 10, quadrant: 'q3' });
        startPoolBlock(state, task.id, at(9));
        const done = completeCurrent(state, at(9, 10))!;
        expect(updateDoneBlock(state, done.id, { title: '改过的任务', minutes: 15, category: 'q1', noteLink: 'Notes/A.md' })).not.toBeNull();
        expect(done.title).toBe('改过的任务');
        expect(done.actualSec).toBe(15 * 60);
        expect(done.startedAt).toBe(at(9));
        expect(done.endedAt).toBe(at(9, 15));
        expect(done.quadrant).toBe('q1');
        expect(done.noteLink).toBe('Notes/A.md');
        expect(summarizeDoneBlocks(state.tower, settings, 30 * 60).quadrantSec.q1).toBe(15 * 60);
        expect(updateDoneBlock(state, done.id, { title: '改成日常', category: 'daily' })?.daily).toBe(true);
        expect(done.quadrant).toBeUndefined();
        expect(done.title).toBe('改成日常');

        const bstate = createEmptyState(at(9));
        const br = insertBreak(bstate, 'shortBreak', null, settings)!;
        startTowerBlock(bstate, br.id, at(9));
        const bdone = completeCurrent(bstate, at(9, 5))!;
        expect(updateDoneBreakDuration(bstate, bdone.id, 8)).toBe(true);
        expect(bdone.actualSec).toBe(8 * 60);
        expect(bdone.endedAt).toBe(at(9, 8));
        expect(summarizeDoneBlocks(bstate.tower, settings, 10 * 60).breakSec).toBe(8 * 60);

        // Midnight: watched task goes into carry-over, parallel cleared, handled segment archived.
        const mstate = createEmptyState(at(23, 50));
        const main = addPoolBlock(mstate, { title: '夜间Q4', minutes: 30, quadrant: 'q4' });
        startPoolBlock(mstate, main.id, at(23, 50));
        const wq = addPoolBlock(mstate, { title: '夜间Q2', minutes: 40, quadrant: 'q3' });
        const watch = addPoolToParallelWatch(mstate, wq.id, settings)!;
        // Midnight does not archive while 夜间Q1 is still running.
        expect(archiveIfNeeded(mstate, settings, at(0, 10, 24))).toBe(false);
        pauseCurrent(mstate, at(0, 10, 24));
        // Neither does it archive while a parallel watch is still unfinished.
        const dayBefore = mstate.dayKey;
        expect(archiveIfNeeded(mstate, settings, at(0, 10, 24))).toBe(false);
        expect(mstate.dayKey).toBe(dayBefore);
        removeParallelWatchToPool(mstate, watch.id);
        expect(archiveIfNeeded(mstate, settings, at(0, 10, 24))).toBe(true);
        expect(mstate.parallel).toEqual([]);
        expect(mstate.carryOver?.items.some((item) => item.title === '夜间Q2' && item.quadrant === 'q3')).toBe(true);
        expect(mstate.carryOver?.items.some((item) => item.title.startsWith('夜间Q4'))).toBe(true);
        expect(mstate.history).toHaveLength(1);
        expect(watch.handledCount).toBe(0);
    });
});

describe('five-band weights, daily color exclusion and same-source sync', () => {
    it('maps task weights into five equal 0.20 bands with midpoint defaults', () => {
        const settings = createDefaultSettings();
        expect(settings.scores).toEqual({ q1: 0.9, q2: 0.7, q3: 0.5, q4: 0.1 });
        expect(settings.dailyScore).toBe(0.3);
        expect(standardTargetScore(settings)).toBeCloseTo(624);
        // Boundary values belong to both adjacent bands; the quadrant chosen
        // on the card is authoritative. weightToQuadrant is only a legacy fallback.
        expect(weightToQuadrant(1)).toBe('q1');
        expect(weightToQuadrant(0.8)).toBe('q1');
        expect(weightToQuadrant(0.61)).toBe('q2');
        expect(weightToQuadrant(0.6)).toBe('q2');
        expect(weightToQuadrant(0.41)).toBe('q3');
        expect(weightToQuadrant(0.4)).toBe('q3');
        expect(weightToQuadrant(0.21)).toBe('q4');
        expect(weightToQuadrant(0.2)).toBe('q4');
        expect(weightToQuadrant(0)).toBe('q4');
        expect(isTaskWeight(0.25)).toBe(true);
        expect(isTaskWeight(1.5)).toBe(false);
        expect(isTaskWeight(0.99)).toBe(true);

        const state = createEmptyState(at(9));
        const task = addPoolBlock(state, { title: '自定义权重', minutes: 10, quadrant: 'q2', weight: 0.65 });
        expect(task.quadrant).toBe('q2');
        expect(task.weight).toBe(0.65);
        startPoolBlock(state, task.id, at(9));
        completeCurrent(state, at(9, 10));
        const summary = summarizeDoneBlocks(state.tower, settings, 600);
        expect(summary.score).toBeCloseTo(10 * 0.65);
        // Quadrant is authoritative: out-of-band weights are refused; changing
        // quadrant clears a weight that no longer fits the new band.
        const card = addPoolBlock(state, { title: '区间', minutes: 10, quadrant: 'q3' });
        expect(updatePoolBlock(state, card.id, { weight: 0.95 })?.weight).toBeUndefined();
        expect(updatePoolBlock(state, card.id, { weight: 0.55 })?.weight).toBe(0.55);
        expect(updatePoolBlock(state, card.id, { quadrant: 'q2' })?.weight).toBeUndefined();
        expect(card.quadrant).toBe('q2');
    });

    it('inherits the source preset weight when an instance has no explicit weight', () => {
        const settings = createDefaultSettings();
        const preset = addPreset(settings, '错题', 30, 'q1', 1);
        const state = createEmptyState(at(9));
        const instance = addPresetInstanceToPool(state, preset, 'q1');
        expect(instance.weight).toBe(1);
        delete instance.weight; // legacy instance created before preset had a weight
        expect(effectiveBlockWeight(instance, settings)).toBe(1);
        expect(weightTintColor(DEFAULT_COLORS.q1, effectiveBlockWeight(instance, settings), 'q1'))
            .toBe(sampleStopsOklab(GLOBAL_POSITIVITY_STOPS, 1 - 0.3));
        // Explicit custom weights on a single instance still win.
        instance.weight = 0.85;
        expect(effectiveBlockWeight(instance, settings)).toBe(0.85);
    });

    it('falls back to the quadrant midpoint when stored weights are out of band', () => {
        expect(weightInQuadrantBand(0.8, 'q1')).toBe(true);
        expect(weightInQuadrantBand(0.8, 'q2')).toBe(true);
        expect(weightInQuadrantBand(0.2, 'q4')).toBe(true);
        expect(weightInQuadrantBand(0.2, 'q2')).toBe(false);
        const settings = createDefaultSettings();
        expect(normalizeSettings({ scores: { q1: 0.5, q2: 0.9, q3: 0.2, q4: 0.7 }, dailyScore: 0.9 }).scores)
            .toEqual({ q1: 0.9, q2: 0.7, q3: 0.5, q4: 0.1 });
        expect(normalizeSettings({ dailyScore: 0.9 }).dailyScore).toBe(0.3);
        const state = createEmptyState(at(9));
        const bad = addPoolBlock(state, { title: '异常', minutes: 10, quadrant: 'q2' });
        bad.weight = 0.95;
        expect(effectiveBlockWeight(bad, settings)).toBe(0.7);
        const normalized = normalizeState(state, at(9), settings);
        expect(normalized.pool[0].weight).toBe(0.7);
        expect(normalized.pool[0].quadrant).toBe('q2');
    });

    it('promotes a parallel watch to main when no current task is running', () => {
        const settings = createDefaultSettings();
        const state = createEmptyState(at(9));
        const main = addPoolBlock(state, { title: '主任务', minutes: 30, quadrant: 'q4' });
        startPoolBlock(state, main.id, at(9));
        const q2 = addPoolBlock(state, { title: '并行', minutes: 25, quadrant: 'q3' });
        const watch = addPoolToParallelWatch(state, q2.id, settings)!;
        pauseCurrent(state, at(9, 5));
        expect(parallelWatchView(state, watch).canHandle).toBe(true);
        const started = promoteParallelWatchToMain(state, watch.id, at(9, 5))!;
        expect(started.status).toBe('current');
        expect(started.parallelWatchId).toBeUndefined();
        expect(started.openEnded).toBeUndefined();
        expect(started.plannedSec).toBe(25 * 60);
        expect(state.parallel).toHaveLength(0);
    });

    it('caps parallel watches at 6 and drops sub-minute pause remainders', () => {
        const settings = createDefaultSettings();
        const state = createEmptyState(at(9));
        const main = addPoolBlock(state, { title: '主任务', minutes: 30, quadrant: 'q4' });
        startPoolBlock(state, main.id, at(9));
        const watches = [];
        for (let i = 0; i < 7; i++) {
            const pool = addPoolBlock(state, { title: '并行' + (i + 1), minutes: 25, quadrant: 'q3' });
            const watch = addPoolToParallelWatch(state, pool.id, settings);
            if (watch) watches.push(watch);
        }
        expect(watches).toHaveLength(6);
        expect(state.parallel).toHaveLength(6);
        // Sub-minute leftover must not create a tiny planned block.
        const current = state.tower.find((b) => b.status === 'current')!;
        current.plannedSec = 30;
        const paused = pauseCurrent(state, at(9, 1));
        expect(paused.plannedRemainder).toBeNull();
    });

    it('colors are determined strictly by the displayed weight, independent of quadrant or custom base color', () => {
        const colorAt = (q: Quadrant, w: number, base = DEFAULT_COLORS[q]) => weightTintColor(base, w, q);
        const expected = (w: number) => sampleStopsOklab(GLOBAL_POSITIVITY_STOPS, w - 0.3);
        for (const [w, q1, q2] of [
            [0.6, 'q2', 'q3'],
            [0.8, 'q1', 'q2'],
        ] as const) {
            expect(colorAt(q1, w)).toBe(expected(w));
            expect(colorAt(q2, w)).toBe(expected(w));
            expect(colorAt(q1, w, '#123456')).toBe(expected(w));
        }
        for (const [q, w] of [['q1', 1], ['q2', 0.7], ['q3', 0.5], ['q4', 0.1]] as const) {
            expect(colorAt(q, w)).toBe(expected(w));
        }
        expect(expected(0.2)).toBe('#9ecae1');
        expect(expected(-0.3)).toBe('#08519c');
    });

    it('Q1/Q2/Q3 can all mutually interrupt while non-addictive Q4 stays blocked', () => {
        const state = createEmptyState(at(9));
        const q1 = addPoolBlock(state, { title: '重要紧急', minutes: 30, quadrant: 'q1', weight: 0.81 });
        startPoolBlock(state, q1.id, at(9));
        const q1Higher = addPoolBlock(state, { title: '同级更高权重', minutes: 10, quadrant: 'q1', weight: 1 });
        const q2 = addPoolBlock(state, { title: '重要不紧急', minutes: 10, quadrant: 'q2' });
        const q3 = addPoolBlock(state, { title: '紧急不重要', minutes: 10, quadrant: 'q3' });
        const q4 = addPoolBlock(state, { title: '不重要不紧急', minutes: 10, quadrant: 'q4' });
        expect(canInterruptFocus(state, 'q1')).toBe(true);
        expect(canInterruptFocus(state, 'q2')).toBe(true);
        expect(canInterruptFocus(state, 'q3')).toBe(true);
        expect(canInterruptFocus(state, 'q4')).toBe(false);
        expect(startPoolBlock(state, q2.id, at(9, 2))).toBe(true);
        expect(startPoolBlock(state, q3.id, at(9, 4))).toBe(true);
        expect(startPoolBlock(state, q1Higher.id, at(9, 6))).toBe(true);
        expect(startPoolBlock(state, q4.id, at(9, 8))).toBe(false);
        expect(state.pool.map((b) => b.id)).toContain(q4.id);
        // Breaks are exempt from the quadrant gate.
        const settings = createDefaultSettings();
        expect(insertBreak(state, 'shortBreak', null, settings)).not.toBeNull();
    });

    it('soft advisories flag non-urgent interrupting urgent and not-important paralleling important', () => {
        const q1Main = createEmptyState(at(9));
        addPoolBlock(q1Main, { title: '重要紧急', minutes: 60, quadrant: 'q1' });
        startPoolBlock(q1Main, q1Main.pool[0].id, at(9));
        expect(interruptAdvisory(q1Main, 'q2')).toBe(true);
        expect(interruptAdvisory(q1Main, 'q1')).toBe(false);
        expect(interruptAdvisory(q1Main, 'q3')).toBe(false);
        expect(parallelAdvisory(q1Main, 'q3')).toBe(true);
        expect(parallelAdvisory(q1Main, 'q2')).toBe(false);

        const q2Main = createEmptyState(at(9));
        addPoolBlock(q2Main, { title: '重要不紧急', minutes: 60, quadrant: 'q2' });
        startPoolBlock(q2Main, q2Main.pool[0].id, at(9));
        expect(interruptAdvisory(q2Main, 'q2')).toBe(false);
        expect(parallelAdvisory(q2Main, 'q3')).toBe(true);

        const q3Main = createEmptyState(at(9));
        addPoolBlock(q3Main, { title: '紧急不重要', minutes: 60, quadrant: 'q3' });
        startPoolBlock(q3Main, q3Main.pool[0].id, at(9));
        expect(interruptAdvisory(q3Main, 'q2')).toBe(true);
        expect(parallelAdvisory(q3Main, 'q3')).toBe(false);
    });

    it('numbers duplicate live titles continuously, starting with the unnumbered predecessor', () => {
        const state = createEmptyState(at(9));
        const first = addPoolBlock(state, { title: '自定', minutes: 20, quadrant: 'q2' });
        const second = addPoolBlock(state, { title: '自定', minutes: 20, quadrant: 'q2' });
        compactPresetSeries(state);
        expect(state.pool.map((b) => b.title)).toEqual(['自定一', '自定二']);
        startPoolBlock(state, first.id, at(9));
        planExtraBlock(state, at(9, 25), 10);
        // Plan-extra block is queued before the still-unstarted pool block, so
        // it takes 二 and the pool card shifts to 三; no duplicate titles remain.
        expect(state.tower.map((b) => b.title)).toEqual(['自定一', '自定二']);
        expect(second.title).toBe('自定三');
    });

    it('mixes day color monotonically along the vivid → dull ladder', () => {
        const settings = createDefaultSettings();
        // Proportional RdBu diverging ramp: 0.3 contributes zero, Q4 reverses.
        const redness = (hex: string) => {
            const [r, , b] = [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16));
            return r - b;
        };
        const q1 = mixDayColor({ q1: 120 * 0.9, q2: 0, q3: 0, q4: 0 }, settings, { q1: 120 * 60, q2: 0, q3: 0, q4: 0 })!;
        const q2 = mixDayColor({ q1: 0, q2: 120 * 0.7, q3: 0, q4: 0 }, settings, { q1: 0, q2: 120 * 60, q3: 0, q4: 0 })!;
        const q3 = mixDayColor({ q1: 0, q2: 0, q3: 120 * 0.5, q4: 0 }, settings, { q1: 0, q2: 0, q3: 120 * 60, q4: 0 })!;
        const q4 = mixDayColor({ q1: 0, q2: 0, q3: 0, q4: 120 * 0.1 }, settings, { q1: 0, q2: 0, q3: 0, q4: 120 * 60 })!;
        expect(redness(q1)).toBeGreaterThan(redness(q2));
        expect(redness(q2)).toBeGreaterThan(redness(q3));
        expect(redness(q3)).toBeGreaterThan(redness(DAY_MIX_STOPS[3].hex));
        expect(redness(DAY_MIX_STOPS[3].hex)).toBeGreaterThan(redness(q4));
        // 1 min Q1 (+0.6) cancels 3 min Q4 (−0.6) exactly to the neutral stop.
        expect(mixDayColor(
            { q1: 0.9, q2: 0, q3: 0, q4: 0.3 },
            settings,
            { q1: 60, q2: 0, q3: 0, q4: 180 },
        )).toBe(DAY_MIX_STOPS[3].hex);
        // Strictly proportional: 4h pure Q1 is halfway on the positive half.
        const half = mixDayColor({ q1: 240 * 0.9, q2: 0, q3: 0, q4: 0 }, settings, { q1: 240 * 60, q2: 0, q3: 0, q4: 0 })!;
        expect(half).toBe(sampleStopsOklab(DAY_MIX_STOPS, 0.75));
        const full = mixDayColor({ q1: 480 * 0.9, q2: 0, q3: 0, q4: 0 }, settings, { q1: 480 * 60, q2: 0, q3: 0, q4: 0 })!;
        expect(full).toBe(DAY_MIX_STOPS[6].hex);
        // Legacy default palettes migrate automatically on load.
        for (const old of [
            { q1: '#d64545', q2: '#e09a3e', q3: '#3f9d6b', q4: '#8c9ba8' },
            { q1: '#16a34a', q2: '#22a6a0', q3: '#e0a33e', q4: '#b25b6b' },
            { q1: '#f5a623', q2: '#e09145', q3: '#c47a5a', q4: '#3f4d63' },
            { q1: '#ffc233', q2: '#e07a5f', q3: '#8a7a90', q4: '#233b63' },
        ]) {
            expect(normalizeSettings({ colors: old }).colors).toEqual(settings.colors);
        }
    });

    it('keeps Daily and unrecorded time out of mixedColor while keeping score and standard unchanged', () => {
        const settings = createDefaultSettings();
        const state = createEmptyState(at(9));
        const task = addPoolBlock(state, { title: '重要任务', minutes: 10, quadrant: 'q2' });
        startPoolBlock(state, task.id, at(9));
        completeCurrent(state, at(9, 10));
        const done = state.tower.find((b) => b.status === 'done')!;
        const taskSummary = summarizeDoneBlocks(state.tower, settings, 3600);
        expect(taskSummary.mixedColor).not.toBeNull();
        expect(taskSummary.mixedColor).not.toBe(DAY_MIX_STOPS[3].hex);
        expect(taskSummary.score).toBeCloseTo(10 * 0.7 + 50 * 0.3);
        // Changing the completed block to Daily removes its color and scores it as Daily residual.
        expect(updateDoneBlock(state, done.id, { category: 'daily' })?.daily).toBe(true);
        const dailySummary = summarizeDoneBlocks(state.tower, settings, 3600);
        expect(dailySummary.mixedColor).toBeNull();
        expect(dailySummary.score).toBeCloseTo(60 * 0.3);
        // Unrecorded gap + recorded Daily give the same score.
        const empty = createEmptyState(at(9));
        expect(summarizeDoneBlocks(empty.tower, settings, 3600).score).toBeCloseTo(60 * 0.3);
    });

    it('syncs weight changes across same-source preset cards and plan-more continuations in today only', () => {
        const settings = createDefaultSettings();
        const state = createEmptyState(at(9));
        const preset = addPreset(settings, '模板', 20, 'q2', 0.7);
        const a = addPresetInstanceToPool(state, preset, 'q2');
        const b = addPresetInstanceToPool(state, preset, 'q2');
        const other = addPoolBlock(state, { title: '独立任务', minutes: 10, quadrant: 'q2' });
        expect(a.sourceId).toBe(`preset:${preset.id}`);
        expect(b.sourceId).toBe(`preset:${preset.id}`);
        updatePoolBlock(state, a.id, { weight: 0.75 });
        expect(a.weight).toBe(0.75);
        expect(a.quadrant).toBe('q2');
        expect(b.weight).toBe(0.75);
        expect(b.quadrant).toBe('q2');
        expect(other.quadrant).toBe('q2');
        expect(other.weight).toBeUndefined();
        // Out-of-band propagation is ignored; quadrant never moves by weight.
        propagateSourceWeight(state, `preset:${preset.id}`, 0.45);
        expect(a.quadrant).toBe('q2');
        expect(b.quadrant).toBe('q2');
        expect(a.weight).toBe(0.75);
        expect(b.weight).toBe(0.75);
        syncPresetSourceFields(state, `preset:${preset.id}`, '模板', '新模板', 35);
        expect(a.title).toBe('新模板一');
        expect(b.title).toBe('新模板二');
        expect(a.remainingSec).toBe(35 * 60);
        expect(b.remainingSec).toBe(35 * 60);
        expect(a.presetSeries).toBe('新模板');

        // Same-source continuation from "Plan more time": both pieces inherit source and share weight updates.
        const s2 = createEmptyState(at(9));
        const source = addPoolBlock(s2, { title: '连续任务', minutes: 20, quadrant: 'q2' });
        startPoolBlock(s2, source.id, at(9));
        const result = planExtraBlock(s2, at(9, 25), 15)!;
        expect(result.next.sourceId).toBe(result.ended.sourceId);
        expect(result.next.sourceId).toBe(source.sourceId);
        expect(result.next.weight).toBe(source.weight ?? undefined);
        propagateSourceWeight(s2, result.next.sourceId!, 0.75);
        expect(result.ended.quadrant).toBe('q2');
        expect(result.next.quadrant).toBe('q2');
        expect(result.ended.weight).toBe(0.75);
        expect(result.next.weight).toBe(0.75);
    });

    it('chains pause segments for waterway display and assigns parent chain to parallel teeth', () => {
        const settings = createDefaultSettings();
        const state = createEmptyState(at(9));
        const main = addPoolBlock(state, { title: '主任务', minutes: 30, quadrant: 'q4' });
        const wq = addPoolBlock(state, { title: '并行任务', minutes: 20, quadrant: 'q3', weight: 0.5 });
        startPoolBlock(state, main.id, at(9));
        const watch = addPoolToParallelWatch(state, wq.id, settings)!;
        const paused = pauseCurrent(state, at(9, 10));
        expect(paused.done?.chainId).toBeTruthy();
        expect(paused.done?.chainId).toBe(paused.plannedRemainder?.chainId);
        startParallelHandling(state, watch.id, at(9, 10), paused.done?.chainId);
        const handling = state.tower.find((b) => b.status === 'current')!;
        expect(handling.parentChainId).toBe(paused.done?.chainId);
        const done = finishParallelHandling(state, at(9, 12), 'temporary')!;
        expect(done.parallel).toBe(true);
        expect(done.parentChainId).toBe(paused.done?.chainId);
        expect(done.weight).toBe(watch.weight);
        const resumed = startNextPlanned(state, at(9, 12))!;
        expect(resumed.chainId).toBe(paused.done?.chainId);
        // Archived history keeps its old score/colors when a source weight changes later.
        const archiveState = createEmptyState(at(23, 50));
        const old = addPoolBlock(archiveState, { title: '旧任务', minutes: 10, quadrant: 'q2' });
        startPoolBlock(archiveState, old.id, at(23, 50));
        completeCurrent(archiveState, at(0, 0, 24));
        archiveIfNeeded(archiveState, settings, at(0, 10, 24));
        const before = archiveState.history[0].score;
        const live = addPoolBlock(archiveState, { title: '今日任务', minutes: 10, quadrant: 'q2' });
        propagateSourceWeight(archiveState, live.sourceId!, 0.9);
        expect(archiveState.history[0].score).toBe(before);
    });

    it('Q4 addictive blocks force interruption of any main task, never parallel, and leave a left-channel remainder', () => {
        const settings = createDefaultSettings();
        const state = createEmptyState(at(9));
        const main = addPoolBlock(state, { title: '重要', minutes: 30, quadrant: 'q1' });
        startPoolBlock(state, main.id, at(9));
        const smoke = addPoolBlock(state, { title: '抽烟', minutes: 6, quadrant: 'q4', addictive: true });
        expect(canInterruptFocus(state, 'q4')).toBe(false);
        expect(canForceInterrupt(state, smoke)).toBe(true);
        expect(canAddParallelWatch(state, 'q4')).toBe(false);
        expect(addPoolToParallelWatch(state, smoke.id, settings)).toBeNull();
        expect(startPoolBlock(state, smoke.id, at(9, 5))).toBe(true);
        const current = state.tower.find((b) => b.status === 'current')!;
        expect(current.title).toBe('抽烟');
        expect(current.addictive).toBe(true);
        const remainder = state.tower.find((b) => b.status === 'planned' && b.continuationOf === main.id);
        expect(remainder?.title).toBe('重要');
    });

    it('preset quadrant and addictive changes sync existing same-source pool cards immediately', () => {
        const settings = createDefaultSettings();
        const state = createEmptyState(at(9));
        const preset = addPreset(settings, '抽烟', 5, 'q4', undefined, true);
        const card = addPresetInstanceToPool(state, preset);
        expect(card.addictive).toBe(true);
        updatePreset(settings, preset.id, { minutes: 6, quadrant: 'q2' });
        syncPresetSourceFields(state, `preset:${preset.id}`, '抽烟', '抽烟', 6, 'q2', false);
        expect(state.pool[0].quadrant).toBe('q2');
        expect(state.pool[0].remainingSec).toBe(360);
        expect(state.pool[0].addictive).toBeUndefined();
    });
});
