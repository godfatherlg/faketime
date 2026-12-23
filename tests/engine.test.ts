import { describe, expect, it } from 'vitest';
import {
    achievementStats,
    addPoolBlock,
    addPreset,
    archiveIfNeeded,
    breakEligibility,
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
    startBreakNow,
    immediateBreakEligibility,
    addPresetInstanceToPool,
    compactPresetSeries,
    toChineseNumeral,
    updatePoolBlock,
    updatePlannedBlock,
    updatePreset,
} from '../src/engine';
import { createDefaultSettings, isBackupData, normalizePluginData, normalizeSettings } from '../src/storage';
import type { DayBar } from '../src/engine';
import { computeSchedule, contrastTextColor, doneShadowRatio, formatDayLabel, formatShortDuration, formatClock, percentageBreakdown, standardTargetScore, summarizeDoneBlocks } from '../src/timing';
import { exportStateToMarkdown } from '../src/exportHook';
import { buildDayJournalSection, JOURNAL_END, JOURNAL_START, upsertManagedSection } from '../src/journal';
import type { DayRecord, TowerBlock } from '../src/types';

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
        // 00:05 next day: freeze 整理笔记 at midnight 00:00 -> only 10m belongs to Dec 23.
        const rolloverNow = at(0, 5, 24);
        expect(archiveIfNeeded(state, settings, rolloverNow)).toBe(true);
        expect(state.dayKey).toBe('2026-12-24');
        expect(state.tower).toHaveLength(0);
        expect(state.history).toHaveLength(1);
        const record = state.history[0];
        expect(record.date).toBe('2026-12-23');
        expect(record.focusSec).toBe(20 * 60); // 10m 写周报 + 10m 整理笔记 before midnight
        expect(record.score).toBeCloseTo(10 * 0.9 + 10 * 1.0);
        expect(record.mixedColor).not.toBeNull();
        // Midnight clears the board, but offers unfinished work for explicit carry-over.
        expect(state.pool).toHaveLength(0);
        expect(state.tower).toHaveLength(0);
        // Includes 写周报's earlier paused remainder (20m planned - 10m done), plus current remainder and reservation.
        expect(state.carryOver?.items.map((item) => item.title).sort()).toEqual(['写周报', '明日计划', '整理笔记'].sort());
        expect(acceptCarryOver(state)).toBe(3);
        expect(state.pool).toHaveLength(3);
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
        expect(data.state.tower[0].runningSince).toBe(1);
        expect(data.state.tower[0].elapsedSec).toBe(120);
        expect(data.state.pool[0].quadrant).toBe('q1');
        expect(data.state.pool[0].remainingSec).toBe(1);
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

    it('banks pre-close work at real timestamps on reload and resumes remaining time at now', () => {
        const settings = createDefaultSettings();
        const state = createEmptyState(at(9));
        const task = addPoolBlock(state, { title: '报告', minutes: 25, quadrant: 'q2', noteLink: 'Projects/Report.md' });
        startPoolBlock(state, task.id, at(9));
        snapshotCurrent(state, at(9, 20));
        const saved = JSON.parse(JSON.stringify({ version: 1, settings, state })) as Record<string, unknown>;
        const loaded = normalizePluginData(saved, at(12)).state;
        expect(resumeCurrentAfterLoad(loaded, at(12))).toBe(true);
        const done = loaded.tower.filter((block) => block.status === 'done');
        expect(done).toHaveLength(1);
        expect(done[0].startedAt).toBe(at(9));
        expect(done[0].endedAt).toBe(at(9, 20));
        expect(done[0].actualSec).toBe(1200);
        expect(done[0].noteLink).toBe('Projects/Report.md');
        const current = loaded.tower.find((block) => block.status === 'current');
        expect(current?.runningSince).toBe(at(12));
        expect(current?.plannedSec).toBe(5 * 60);
        // Finishing at 12:05 records 12:00–12:05, not a compressed false range.
        completeCurrent(loaded, at(12, 5));
        const allDone = loaded.tower.filter((block) => block.status === 'done');
        expect(allDone[1].startedAt).toBe(at(12));
        expect(allDone[1].endedAt).toBe(at(12, 5));
        expect(summarizeDoneBlocks(loaded.tower, settings).focusSec).toBe(25 * 60);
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
        expect(result!.next).toMatchObject({
            title: '超时任务',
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
        expect(res?.next.presetSeries).toBeUndefined();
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
        expect(state.history[0].score).toBeCloseTo(9);
        settings.scores.q2 = 2;
        settings.colors.q2 = '#123456';
        const bars = lastNDays(state, settings, at(10, 0, 24), 7);
        const yest = bars.find((bar) => bar.date === '2026-12-23')!;
        expect(yest.score).toBeCloseTo(20);
        expect(yest.mixedColor).toBe('#123456');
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
