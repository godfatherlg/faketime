import {
    QUADRANTS,
    type CarryOverOffer,
    type DayRecord,
    type FtState,
    type PluginData,
    type PoolBlock,
    type PresetBlock,
    type Quadrant,
    type Settings,
    type TowerBlock,
} from './types';
import { DEFAULT_COLORS, DEFAULT_SCORES, dateKey, parseHexColor, summarizeDoneBlocks } from './timing';
import { compactPresetSeries, createEmptyState, pruneHistoryDetails, uid } from './engine';

export const DEFAULT_STANDARD_HOURS = 8;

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
        standardHours: DEFAULT_STANDARD_HOURS,
        notifyOnFlash: true,
        notifyOnSound: false,
        notifyVolume: 60,
        notifyTone: 'bright',
        autoFollowNow: true,
        autoFollowIntervalMin: 5,
        timelineScale: 'standard',
        autoBreakAfterComplete: false,
        sidebarView: false,
        doneColorMode: 'blend',
        timelineWindow: 'active',
        showPlannedTimes: false,
        journalFolder: 'faketime',
        journalAutoSave: false,
        lastSeenVersion: '',
        presets: [],
    };
}

function isRecord(value: unknown): value is Record<string, unknown> {
    return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/** Strict shape check so `{}`/`[]` can never wipe a user's data. */
export function isBackupData(value: unknown): value is PluginData {
    if (!isRecord(value) || value.version !== 1) return false;
    if (!isRecord(value.settings) || !isRecord(value.state)) return false;
    const state = value.state;
    return isValidDayKey(state.dayKey)
        && Array.isArray(state.tower)
        && Array.isArray(state.pool)
        && Array.isArray(state.history);
}

export function isValidDayKey(value: unknown): value is string {
    if (typeof value !== 'string') return false;
    const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(value);
    if (!match) return false;
    const year = Number(match[1]);
    const month = Number(match[2]);
    const day = Number(match[3]);
    const date = new Date(year, month - 1, day, 12, 0, 0, 0);
    return dateKey(date) === value;
}

function clampNumber(value: unknown, fallback: number, min: number, max: number): number {
    const num = typeof value === 'number' ? value : Number(value);
    if (!Number.isFinite(num)) return fallback;
    return Math.min(max, Math.max(min, num));
}

function cleanNoteLink(value: unknown): string | undefined {
    if (typeof value !== 'string') return undefined;
    const trimmed = value.trim().replace(/^\[\[/, '').replace(/\]\]$/, '').trim();
    return trimmed ? trimmed.slice(0, 300) : undefined;
}

function normalizeColor(value: unknown, fallback: string): string {
    if (typeof value !== 'string') return fallback;
    const rgb = parseHexColor(value);
    if (!rgb) return fallback;
    return `#${rgb.map((part) => part.toString(16).padStart(2, '0')).join('')}`;
}

function uniqueId(rawId: unknown, prefix: string, used: Set<string>): string {
    let candidate = typeof rawId === 'string' && rawId.trim() ? rawId.trim() : uid(prefix);
    while (used.has(candidate)) candidate = uid(prefix);
    used.add(candidate);
    return candidate;
}

function normalizePreset(raw: unknown, usedIds: Set<string>): PresetBlock | null {
    if (!isRecord(raw)) return null;
    const title = typeof raw.title === 'string' ? raw.title.trim() : '';
    if (!title) return null;
    return {
        id: uniqueId(raw.id, 'pre', usedIds),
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
    const presetIds = new Set<string>();
    const presets = Array.isArray(raw.presets)
        ? raw.presets.map((item) => normalizePreset(item, presetIds)).filter((item): item is PresetBlock => item !== null)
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
        standardHours: Math.round(clampNumber(raw.standardHours, defaults.standardHours, 1, 24) * 2) / 2,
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
        doneColorMode: raw.doneColorMode === 'quadrant' ? 'quadrant' : 'blend',
        timelineWindow: raw.timelineWindow === 'full' ? 'full' : 'active',
        showPlannedTimes: raw.showPlannedTimes === true,
        journalFolder: typeof raw.journalFolder === 'string' ? raw.journalFolder.trim().replace(/^\/+|\/+$/g, '').slice(0, 200) : defaults.journalFolder,
        journalAutoSave: raw.journalAutoSave === true,
        lastSeenVersion: typeof raw.lastSeenVersion === 'string' ? raw.lastSeenVersion : '',
        presets,
    };
}

function isQuadrant(value: unknown): value is Quadrant {
    return typeof value === 'string' && (QUADRANTS as string[]).includes(value);
}

function normalizePoolBlock(raw: unknown, usedIds: Set<string>): PoolBlock | null {
    if (!isRecord(raw)) return null;
    const title = typeof raw.title === 'string' && raw.title.trim() ? raw.title.trim() : 'Untitled';
    const block: PoolBlock = {
        id: uniqueId(raw.id, 'p', usedIds),
        title,
        quadrant: isQuadrant(raw.quadrant) ? raw.quadrant : 'q1',
        remainingSec: clampNumber(raw.remainingSec, 25 * 60, 1, 1440 * 60),
        doneSec: Math.max(0, clampNumber(raw.doneSec, 0, 0, 24 * 3600)),
    };
    const noteLink = cleanNoteLink(raw.noteLink);
    if (noteLink) block.noteLink = noteLink;
    if (typeof raw.presetSeries === 'string' && raw.presetSeries.trim()) {
        block.presetSeries = raw.presetSeries.trim().slice(0, 100);
        block.seriesOrder = typeof raw.seriesOrder === 'number' && Number.isFinite(raw.seriesOrder) ? raw.seriesOrder : 0;
    }
    return block;
}

function normalizeTowerBlock(raw: unknown, usedIds: Set<string>, forceDone = false): TowerBlock | null {
    if (!isRecord(raw)) return null;
    const title = typeof raw.title === 'string' && raw.title.trim() ? raw.title.trim() : 'Untitled';
    const kind: TowerBlock['kind'] = raw.kind === 'shortBreak' || raw.kind === 'longBreak' ? raw.kind : 'focus';
    const status: TowerBlock['status'] = forceDone
        ? 'done'
        : raw.status === 'done' || raw.status === 'current'
            ? raw.status
            : 'planned';
    const block: TowerBlock = {
        id: uniqueId(raw.id, 'b', usedIds),
        title,
        kind,
        plannedSec: clampNumber(raw.plannedSec, 25 * 60, 1, 1440 * 60),
        status,
    };
    if (kind === 'focus') {
        block.quadrant = isQuadrant(raw.quadrant) ? raw.quadrant : 'q1';
        block.doneSec = Math.max(0, clampNumber(raw.doneSec, 0, 0, 24 * 3600));
    }
    const noteLink = cleanNoteLink(raw.noteLink);
    if (noteLink) block.noteLink = noteLink;
    if (typeof raw.presetSeries === 'string' && raw.presetSeries.trim()) {
        block.presetSeries = raw.presetSeries.trim().slice(0, 100);
        block.seriesOrder = typeof raw.seriesOrder === 'number' && Number.isFinite(raw.seriesOrder) ? raw.seriesOrder : 0;
    }
    if (status === 'done') {
        block.actualSec = Math.max(0, clampNumber(raw.actualSec, 0, 0, 48 * 3600));
        block.startedAt = typeof raw.startedAt === 'number' && Number.isFinite(raw.startedAt) ? raw.startedAt : undefined;
        block.endedAt = typeof raw.endedAt === 'number' && Number.isFinite(raw.endedAt) ? raw.endedAt : undefined;
    } else if (status === 'current') {
        block.elapsedSec = Math.max(0, clampNumber(raw.elapsedSec, 0, 0, 48 * 3600));
        block.runningSince = typeof raw.runningSince === 'number' && Number.isFinite(raw.runningSince)
            ? raw.runningSince
            : undefined;
    }
    return block;
}

function mergeHistoryRecords(a: DayRecord, b: DayRecord, settings: Settings): DayRecord {
    if (a.detailPruned || b.detailPruned) return b;
    const ids = new Set<string>();
    const blocks: TowerBlock[] = [];
    for (const block of [...a.blocks, ...b.blocks]) {
        if (ids.has(block.id)) continue;
        ids.add(block.id);
        blocks.push({ ...block });
    }
    const summary = summarizeDoneBlocks(blocks, settings);
    return {
        date: b.date,
        blocks,
        focusSec: summary.focusSec,
        breakSec: summary.breakSec,
        score: summary.score,
        quadrantSec: summary.quadrantSec,
        mixedColor: summary.mixedColor,
    };
}

function normalizeHistory(raw: unknown, settings: Settings): DayRecord[] {
    if (!Array.isArray(raw)) return [];
    const byDate = new Map<string, DayRecord>();
    for (const item of raw) {
        if (!isRecord(item) || !isValidDayKey(item.date)) continue;
        const usedIds = new Set<string>();
        const blocks = Array.isArray(item.blocks)
            ? item.blocks.map((block) => normalizeTowerBlock(block, usedIds, true)).filter((block): block is TowerBlock => block !== null)
            : [];
        const detailPruned = item.detailPruned === true && blocks.length === 0;
        const summary = summarizeDoneBlocks(blocks, settings);
        const quadrantSec = { q1: 0, q2: 0, q3: 0, q4: 0 };
        if (detailPruned && isRecord(item.quadrantSec)) {
            for (const quadrant of QUADRANTS) {
                quadrantSec[quadrant] = Math.max(0, clampNumber(item.quadrantSec[quadrant], 0, 0, 48 * 3600));
            }
        } else {
            Object.assign(quadrantSec, summary.quadrantSec);
        }
        const record: DayRecord = {
            date: item.date,
            blocks,
            focusSec: detailPruned ? Math.max(0, clampNumber(item.focusSec, 0, 0, 48 * 3600)) : summary.focusSec,
            breakSec: detailPruned ? Math.max(0, clampNumber(item.breakSec, 0, 0, 48 * 3600)) : summary.breakSec,
            score: detailPruned ? Math.max(0, clampNumber(item.score, 0, 0, 100000)) : summary.score,
            quadrantSec,
            mixedColor: detailPruned
                ? (typeof item.mixedColor === 'string' ? normalizeColor(item.mixedColor, '#8c9ba8') : null)
                : summary.mixedColor,
        };
        if (detailPruned) record.detailPruned = true;
        const existing = byDate.get(record.date);
        byDate.set(record.date, existing ? mergeHistoryRecords(existing, record, settings) : record);
    }
    const sorted = Array.from(byDate.values()).sort((a, b) => a.date.localeCompare(b.date));
    return pruneHistoryDetails(sorted);
}

function normalizeCarryOver(raw: unknown, usedIds: Set<string>): CarryOverOffer | undefined {
    if (!isRecord(raw) || !isValidDayKey(raw.date) || !Array.isArray(raw.items)) return undefined;
    const outItems: NonNullable<CarryOverOffer['items']> = [];
    for (const item of raw.items) {
        const poolBlock = normalizePoolBlock(item, usedIds);
        if (!poolBlock) continue;
        outItems.push({
            id: poolBlock.id,
            title: poolBlock.title,
            quadrant: poolBlock.quadrant,
            remainingSec: poolBlock.remainingSec,
            doneSec: poolBlock.doneSec,
            ...(poolBlock.noteLink ? { noteLink: poolBlock.noteLink } : {}),
            ...(poolBlock.presetSeries ? { presetSeries: poolBlock.presetSeries } : {}),
        });
    }
    return outItems.length > 0 ? { date: raw.date, items: outItems } : undefined;
}

export function normalizeState(raw: unknown, now: number, settings: Settings = createDefaultSettings()): FtState {
    if (!isRecord(raw)) {
        const empty = createEmptyState(now);
        empty.lastActiveAt = now;
        return empty;
    }
    const dayKey = isValidDayKey(raw.dayKey) ? raw.dayKey : dateKey(now);
    const usedIds = new Set<string>();
    const towerSource = Array.isArray(raw.tower) ? raw.tower : [];
    const towerItems = towerSource
        .map((block) => normalizeTowerBlock(block, usedIds))
        .filter((block): block is TowerBlock => block !== null);
    const done = towerItems.filter((block) => block.status === 'done');
    const currents = towerItems.filter((block) => block.status === 'current');
    const current = currents[0] ?? null;
    const planned = towerItems.filter((block) => block.status === 'planned');
    for (const extra of currents.slice(1)) {
        // Never drop an extra running task silently: turn it into a reservable remainder.
        const { runningSince, elapsedSec, ...rest } = extra;
        void runningSince;
        const remainingSec = Math.max(1, extra.plannedSec - (elapsedSec ?? 0));
        planned.push({
            ...rest,
            id: uniqueId(undefined, 'p', usedIds),
            status: 'planned',
            plannedSec: remainingSec,
            doneSec: (extra.doneSec ?? 0) + (elapsedSec ?? 0),
        });
    }
    const pool = Array.isArray(raw.pool)
        ? raw.pool.map((block) => normalizePoolBlock(block, usedIds)).filter((block): block is PoolBlock => block !== null)
        : [];
    const history = normalizeHistory(raw.history, settings);
    const state: FtState = {
        dayKey,
        tower: current ? [...done, current, ...planned] : [...done, ...planned],
        pool,
        history,
        lastActiveAt: typeof raw.lastActiveAt === 'number' && Number.isFinite(raw.lastActiveAt)
            ? Math.min(now, raw.lastActiveAt)
            : undefined,
        carryOver: normalizeCarryOver(raw.carryOver, usedIds),
    };
    compactPresetSeries(state);
    return state;
}

export function normalizePluginData(raw: unknown, now: number): PluginData {
    const data = isRecord(raw) ? raw : {};
    const settings = normalizeSettings(data.settings);
    return {
        version: 1,
        settings,
        state: normalizeState(data.state, now, settings),
    };
}
