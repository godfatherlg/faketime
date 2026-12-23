import { describe, expect, it } from 'vitest';
import {
    achievementStats,
    addPoolBlock,
    addPreset,
    archiveIfNeeded,
    breakEligibility,
    completeCurrent,
    createEmptyState,
    extendCurrent,
    fillTimeGaps,
    findTodayGaps,
    insertBreak,
    lastNDays,
    movePlanned,
    pauseCurrent,
    removePreset,
    returnPlannedToPool,
    schedulePoolBlock,
    setPlannedOrder,
    startPoolBlock,
    startTowerBlock,
    updatePoolBlock,
    updatePreset,
} from '../src/engine';
import { createDefaultSettings, normalizePluginData } from '../src/storage';
import type { DayBar } from '../src/engine';
import { blockScore, computeSchedule, doneShadowRatio, formatClock, standardTargetScore, summarizeDoneBlocks } from '../src/timing';
import { exportStateToMarkdown } from '../src/exportHook';

const MIN = 60 * 1000;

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
        expect(settings.scores.q2).toBe(0.9);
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
        expect(summary.score).toBeCloseTo(25 * 0.9);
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
        const a = addPoolBlock(state, { title: 'A', minutes: 30, quadrant: 'q2' });
        startPoolBlock(state, a.id, at(9));
        const b = addPoolBlock(state, { title: 'B', minutes: 20, quadrant: 'q1' });
        startPoolBlock(state, b.id, at(9, 5));
        const aRemainder = state.tower.find((block) => block.title === 'A' && block.status === 'planned')!;
        expect(startTowerBlock(state, aRemainder.id, at(9, 15))).toBe(true);
        expect(state.tower.map((block) => `${block.title}:${block.status}`)).toEqual([
            'A:done',
            'B:done',
            'A:current',
            'B:planned',
        ]);
        expect(state.pool).toHaveLength(0);
        const bRemainder = state.tower[3];
        expect(bRemainder.plannedSec).toBe(10 * 60);
        expect(bRemainder.doneSec).toBe(10 * 60);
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
        expect(first.score).toBeCloseTo(10);
        expect(first.mixedColor).toBe(settings.colors.q1);

        const q2 = addPoolBlock(state, { title: '重要事', minutes: 30, quadrant: 'q2' });
        startPoolBlock(state, q2.id, at(9, 10));
        completeCurrent(state, at(9, 40));
        const second = summarizeDoneBlocks(state.tower, settings);
        // 10*1.0 + 30*0.9 = 37 weighted minutes.
        expect(second.score).toBeCloseTo(37);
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

describe('day history and stats', () => {
    it('archives done blocks on rollover, clears the board, and builds 7-day bars', () => {
        const settings = createDefaultSettings();
        const state = createEmptyState(at(23, 40));
        const doneTask = addPoolBlock(state, { title: '写周报', minutes: 20, quadrant: 'q2' });
        startPoolBlock(state, doneTask.id, at(23, 40));
        const plannedTask = addPoolBlock(state, { title: '明日计划', minutes: 30, quadrant: 'q2' });
        schedulePoolBlock(state, plannedTask.id);
        const leftover = addPoolBlock(state, { title: '整理笔记', minutes: 30, quadrant: 'q1' });
        startPoolBlock(state, leftover.id, at(23, 50));
        // 00:05 next day: 写周报 did 10m, 整理笔记 did 15m (15m left in q1).
        const rolloverNow = at(0, 5, 24);
        expect(archiveIfNeeded(state, settings, rolloverNow)).toBe(true);
        expect(state.dayKey).toBe('2026-12-24');
        expect(state.tower).toHaveLength(0);
        expect(state.history).toHaveLength(1);
        const record = state.history[0];
        expect(record.date).toBe('2026-12-23');
        expect(record.focusSec).toBe(25 * 60); // 10m 写周报 + 15m 整理笔记
        expect(record.score).toBeCloseTo(10 * 0.9 + 15 * 1.0);
        expect(record.mixedColor).not.toBeNull();
        // Midnight clears the whole board: reserved blocks and paused
        // remainders are pulled away with the finished day.
        expect(state.pool).toHaveLength(0);
        expect(state.tower).toHaveLength(0);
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
        expect(bars[6].score).toBeCloseTo(10);
        expect(bars[6].mixedColor).toBe(settings.colors.q1);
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
    it('uses standardHours of important-not-urgent work (q2) only', () => {
        const settings = createDefaultSettings();
        // 8h * 60 * q2 (0.9) = 432
        expect(standardTargetScore(settings)).toBeCloseTo(432);
        settings.standardHours = 4;
        expect(standardTargetScore(settings)).toBeCloseTo(216);
        settings.scores.q2 = 1;
        expect(standardTargetScore(settings)).toBeCloseTo(240);
        settings.scores.q1 = 0;
        expect(standardTargetScore(settings)).toBeCloseTo(240);
    });
});

describe('gap scoring and backfill', () => {
    it('detects unrecorded gaps from local midnight to now, ignoring planned future blocks', () => {
        const state = createEmptyState(at(9));
        const task = addPoolBlock(state, { title: 'A', minutes: 10, quadrant: 'q2' });
        startPoolBlock(state, task.id, at(9));
        completeCurrent(state, at(9, 10));
        const future = addPoolBlock(state, { title: 'Future', minutes: 20, quadrant: 'q1' });
        schedulePoolBlock(state, future.id);
        const gaps = findTodayGaps(state, at(9, 30));
        expect(gaps.map((gap) => [formatClock(gap.start), formatClock(gap.end), Math.round(gap.durationSec / 60)])).toEqual([
            ['00:00', '09:00', 540],
            ['09:10', '09:30', 20],
        ]);
        expect(findTodayGaps(createEmptyState(at(9)), at(0) + 30 * 1000)).toEqual([]);
        const morning = findTodayGaps(createEmptyState(at(9, 30)), at(9, 30));
        expect(morning).toHaveLength(1);
        expect(morning[0].durationSec).toBe(9.5 * 3600);
    });

    it('fills scored gaps as done blocks, blends their custom scores, and detects later gaps', () => {
        const settings = createDefaultSettings();
        const state = createEmptyState(at(9));
        const task = addPoolBlock(state, { title: 'A', minutes: 10, quadrant: 'q2' });
        startPoolBlock(state, task.id, at(9));
        completeCurrent(state, at(9, 10));
        const gaps = findTodayGaps(state, at(9, 30));
        expect(gaps).toHaveLength(2);
        const filled = fillTimeGaps(state, [
            { start: gaps[0].start, end: gaps[0].end, quadrant: 'q4', score: 0.2 },
            { start: gaps[1].start, end: gaps[1].end, quadrant: 'q2', score: 0.5 },
        ], 'Backfilled gap');
        expect(filled).toHaveLength(2);
        expect(filled.every((block) => block.status === 'done' && block.isBackfill === true)).toBe(true);
        expect(state.tower.filter((block) => block.status === 'done')).toHaveLength(3);
        // Filled exactly up to now: no gaps remain at the same moment.
        expect(findTodayGaps(state, at(9, 30))).toEqual([]);
        // Two minutes later a new trailing gap appears for the next press.
        const laterGaps = findTodayGaps(state, at(9, 32));
        expect(laterGaps).toHaveLength(1);
        expect(laterGaps[0].durationSec).toBe(120);

        // Score override weights the blend instead of the default q4/q2 scores.
        const summary = summarizeDoneBlocks(state.tower, settings);
        expect(summary.focusSec).toBe(600 + 540 * 60 + 20 * 60);
        expect(summary.score).toBeCloseTo(10 * 0.9 + 540 * 0.2 + 20 * 0.5);
        expect(summary.quadrantWeight.q4).toBeCloseTo(540 * 0.2);
        expect(summary.quadrantWeight.q2).toBeCloseTo(10 * 0.9 + 20 * 0.5);
        expect(blockScore(filled[0], settings)).toBe(0.2);
        expect(blockScore(filled[1], settings)).toBe(0.5);
    });

    it('persists backfill markers and custom scores across normalization', () => {
        const raw = {
            state: {
                dayKey: '2026-12-23',
                tower: [{
                    id: 'gap-1',
                    title: 'Backfilled gap',
                    kind: 'focus',
                    quadrant: 'q3',
                    plannedSec: 600,
                    actualSec: 600,
                    status: 'done',
                    startedAt: at(9),
                    endedAt: at(9, 10),
                    isBackfill: true,
                    scoreOverride: 2.5,
                }],
                pool: [],
                history: [],
            },
        };
        const data = normalizePluginData(raw, at(10));
        const block = data.state.tower[0];
        expect(block.isBackfill).toBe(true);
        expect(block.scoreOverride).toBe(2.5);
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
        blockCount: 1,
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
    it('migrates missing values, clamps bad numbers and freezes current running time', () => {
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
        expect(data.settings.colors.q1).toBe('#d64545');
        expect(data.settings.colors.q2).toBe('#aabbcc');
        expect(data.settings.scores.q1).toBe(5);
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
        expect(data.state.tower[0].runningSince).toBe(now);
        expect(data.state.tower[0].elapsedSec).toBe(120);
        expect(data.state.pool[0].quadrant).toBe('q1');
        expect(data.state.pool[0].remainingSec).toBe(30);
    });

    it('returns sane defaults for an empty data file', () => {
        const data = normalizePluginData(null, at(9));
        expect(data.settings.defaultFocusMin).toBe(25);
        expect(data.settings.colors.q1).toBe('#d64545');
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
        removePoolBlockAndInsertBreak(state);
        const md = exportStateToMarkdown(state);
        expect(md).toContain('# 2026-12-23');
        expect(md).toContain('- [x] 写周报 · 25m · Important, not urgent');
        expect(md).toContain('- [ ] 整理笔记 · 40m · Important & urgent');
        expect(md).not.toContain('Short break');
        expect(breakBlock.title).toBe('休息');
    });
});

/** Helper kept at the bottom to make the export test intent obvious. */
function removePoolBlockAndInsertBreak(state: ReturnType<typeof createEmptyState>): void {
    state.pool = state.pool.filter((block) => block.title !== '休息');
    const settings = createDefaultSettings();
    insertBreak(state, 'shortBreak', null, settings);
}

describe('time formatting helpers', () => {
    it('formats clocks and shadow ratios safely', () => {
        expect(formatClock(at(14, 5))).toBe('14:05');
        expect(doneShadowRatio(0, 0)).toBe(0);
        expect(doneShadowRatio(60, 0)).toBe(1);
    });
});
