import {
    QUADRANTS,
    type DayRecord,
    type FtState,
    type PluginData,
    type PoolBlock,
    type PresetBlock,
    type Quadrant,
    type Settings,
    type TowerBlock,
} from './types';
import { DEFAULT_COLORS, DEFAULT_SCORES, dateKey, parseHexColor } from './timing';
import { createEmptyState, uid } from './engine';

export function createDefaultSettings(): Settings {
    return {
        shortBreakMin: 5,
        longBreakMin: 15,
        defaultFocusMin: 25,
        breakCooldownEnabled: false,
        breakCooldownMin: 25,
        colors: { ...DEFAULT_COLORS },
        scores: { ...DEFAULT_SCORES },
        statsDays: 7,
        standardHours: 8,
        notifyOnFlash: true,
        notifyOnSound: false,
        notifyVolume: 60,
        notifyTone: 'bright',
        autoFollowNow: true,
        autoFollowIntervalMin: 5,
        timelineScale: 'standard',
        autoBreakAfterComplete: false,
        sidebarView: false,
        lastSeenVersion: '',
        presets: [],
    };
}

function isRecord(value: unknown): value is Record<string, unknown> {
    return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function clampNumber(value: unknown, fallback: number, min: number, max: number): number {
    const num = typeof value === 'number' ? value : Number(value);
    if (!Number.isFinite(num)) return fallback;
    return Math.min(max, Math.max(min, num));
}

function normalizeColor(value: unknown, fallback: string): string {
    if (typeof value !== 'string') return fallback;
    const rgb = parseHexColor(value);
    if (!rgb) return fallback;
    return `#${rgb.map((part) => part.toString(16).padStart(2, '0')).join('')}`;
}

function normalizePreset(raw: unknown): PresetBlock | null {
    if (!isRecord(raw)) return null;
    const title = typeof raw.title === 'string' ? raw.title.trim() : '';
    if (!title) return null;
    return {
        id: typeof raw.id === 'string' && raw.id ? raw.id : uid('pre'),
        title,
        minutes: Math.round(clampNumber(raw.minutes, 25, 1, 1440)),
        quadrant: isQuadrant(raw.quadrant) ? raw.quadrant : 'q1',
    };
}

export function normalizeSettings(raw: unknown): Settings {
    const defaults = createDefaultSettings();
    if (!isRecord(raw)) return defaults;
    const colors = { ...defaults.colors };
    const scores = { ...defaults.scores };
    const rawColors = isRecord(raw.colors) ? raw.colors : {};
    const rawScores = isRecord(raw.scores) ? raw.scores : {};
    for (const quadrant of QUADRANTS) {
        colors[quadrant] = normalizeColor(rawColors[quadrant], defaults.colors[quadrant]);
        const score = clampNumber(rawScores[quadrant], defaults.scores[quadrant], 0, 5);
        scores[quadrant] = Math.round(score * 100) / 100;
    }
    const presets = Array.isArray(raw.presets)
        ? raw.presets.map(normalizePreset).filter((item): item is PresetBlock => item !== null)
        : [];
    return {
        shortBreakMin: Math.round(clampNumber(raw.shortBreakMin, defaults.shortBreakMin, 1, 120)),
        longBreakMin: Math.round(clampNumber(raw.longBreakMin, defaults.longBreakMin, 1, 240)),
        defaultFocusMin: Math.round(clampNumber(raw.defaultFocusMin, defaults.defaultFocusMin, 1, 1440)),
        breakCooldownEnabled: raw.breakCooldownEnabled === true,
        breakCooldownMin: Math.round(clampNumber(raw.breakCooldownMin, defaults.breakCooldownMin, 1, 720)),
        colors,
        scores,
        statsDays: Math.round(clampNumber(raw.statsDays, defaults.statsDays, 1, 30)),
        standardHours: Math.round(clampNumber(raw.standardHours, defaults.standardHours, 1, 24) * 10) / 10,
        notifyOnFlash: raw.notifyOnFlash !== false,
        notifyOnSound: raw.notifyOnSound === true,
        notifyVolume: Math.round(clampNumber(raw.notifyVolume, defaults.notifyVolume, 0, 100)),
        notifyTone: raw.notifyTone === 'soft' ? 'soft' : 'bright',
        autoFollowNow: raw.autoFollowNow !== false,
        autoFollowIntervalMin: Math.round(clampNumber(raw.autoFollowIntervalMin, defaults.autoFollowIntervalMin, 1, 120)),
        timelineScale: raw.timelineScale === 'compact' || raw.timelineScale === 'roomy'
            ? raw.timelineScale
            : 'standard',
        autoBreakAfterComplete: raw.autoBreakAfterComplete === true,
        sidebarView: raw.sidebarView === true,
        lastSeenVersion: typeof raw.lastSeenVersion === 'string' ? raw.lastSeenVersion : '',
        presets,
    };
}

function isQuadrant(value: unknown): value is Quadrant {
    return typeof value === 'string' && (QUADRANTS as string[]).includes(value);
}

function normalizePoolBlock(raw: unknown): PoolBlock | null {
    if (!isRecord(raw)) return null;
    const title = typeof raw.title === 'string' ? raw.title.trim() : '';
    if (!title) return null;
    return {
        id: typeof raw.id === 'string' && raw.id ? raw.id : uid('p'),
        title,
        quadrant: isQuadrant(raw.quadrant) ? raw.quadrant : 'q1',
        remainingSec: Math.max(30, clampNumber(raw.remainingSec, 25 * 60, 1, 1440 * 60)),
        doneSec: Math.max(0, clampNumber(raw.doneSec, 0, 0, 24 * 3600)),
    };
}

function normalizeTowerBlock(raw: unknown): TowerBlock | null {
    if (!isRecord(raw)) return null;
    const title = typeof raw.title === 'string' ? raw.title.trim() : '';
    if (!title) return null;
    const kind: TowerBlock['kind'] = raw.kind === 'shortBreak' || raw.kind === 'longBreak' ? raw.kind : 'focus';
    const status: TowerBlock['status'] = raw.status === 'done' || raw.status === 'current' ? raw.status : 'planned';
    const block: TowerBlock = {
        id: typeof raw.id === 'string' && raw.id ? raw.id : uid('b'),
        title,
        kind,
        plannedSec: Math.max(30, clampNumber(raw.plannedSec, 25 * 60, 1, 1440 * 60)),
        status,
    };
    if (kind === 'focus') {
        block.quadrant = isQuadrant(raw.quadrant) ? raw.quadrant : 'q1';
        block.doneSec = Math.max(0, clampNumber(raw.doneSec, 0, 0, 24 * 3600));
    }
    if (status === 'done') {
        block.actualSec = Math.max(0, clampNumber(raw.actualSec, 0, 0, 48 * 3600));
        block.startedAt = typeof raw.startedAt === 'number' && Number.isFinite(raw.startedAt) ? raw.startedAt : undefined;
        block.endedAt = typeof raw.endedAt === 'number' && Number.isFinite(raw.endedAt) ? raw.endedAt : undefined;
        if (raw.isBackfill === true) {
            block.isBackfill = true;
            if (typeof raw.scoreOverride === 'number' && Number.isFinite(raw.scoreOverride)) {
                block.scoreOverride = Math.round(clampNumber(raw.scoreOverride, 0, 0, 5) * 100) / 100;
            }
        }
    } else if (status === 'current') {
        block.elapsedSec = Math.max(0, clampNumber(raw.elapsedSec, 0, 0, 48 * 3600));
    }
    return block;
}

function normalizeHistoryRecord(raw: unknown): DayRecord | null {
    if (!isRecord(raw) || typeof raw.date !== 'string') return null;
    const blocks = Array.isArray(raw.blocks)
        ? raw.blocks.map(normalizeTowerBlock).filter((item): item is TowerBlock => item !== null)
        : [];
    const quadrantSec = { q1: 0, q2: 0, q3: 0, q4: 0 };
    if (isRecord(raw.quadrantSec)) {
        for (const quadrant of QUADRANTS) {
            quadrantSec[quadrant] = Math.max(0, clampNumber(raw.quadrantSec[quadrant], 0, 0, 48 * 3600));
        }
    }
    return {
        date: raw.date,
        blocks,
        focusSec: Math.max(0, clampNumber(raw.focusSec, 0, 0, 48 * 3600)),
        breakSec: Math.max(0, clampNumber(raw.breakSec, 0, 0, 48 * 3600)),
        score: Math.max(0, clampNumber(raw.score, 0, 0, 100000)),
        quadrantSec,
        mixedColor: typeof raw.mixedColor === 'string' && raw.mixedColor ? raw.mixedColor : null,
    };
}

export function normalizeState(raw: unknown, now: number): FtState {
    if (!isRecord(raw)) return createEmptyState(now);
    const dayKey = typeof raw.dayKey === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(raw.dayKey)
        ? raw.dayKey
        : dateKey(now);
    const rawTower = Array.isArray(raw.tower)
        ? raw.tower.map(normalizeTowerBlock).filter((item): item is TowerBlock => item !== null)
        : [];
    const done = rawTower.filter((block) => block.status === 'done');
    const current = rawTower.find((block) => block.status === 'current') ?? null;
    const planned = rawTower.filter((block) => block.status === 'planned');
    if (current) {
        // Do not count time while Obsidian was closed: resume from the banked
        // elapsed seconds as if the block had just been started again.
        current.runningSince = now;
    }
    const pool = Array.isArray(raw.pool)
        ? raw.pool.map(normalizePoolBlock).filter((item): item is PoolBlock => item !== null)
        : [];
    const history = Array.isArray(raw.history)
        ? raw.history.map(normalizeHistoryRecord).filter((item): item is DayRecord => item !== null)
        : [];
    return {
        dayKey,
        tower: current ? [...done, current, ...planned] : [...done, ...planned],
        pool,
        history,
    };
}

export function normalizePluginData(raw: unknown, now: number): PluginData {
    const data = isRecord(raw) ? raw : {};
    return {
        version: 1,
        settings: normalizeSettings(data.settings),
        state: normalizeState(data.state, now),
    };
}
