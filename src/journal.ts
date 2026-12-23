import type { PoolBlock, Quadrant, Settings, TowerBlock } from './types';
import {
    formatClockRange,
    formatShortDuration,
    standardTargetScore,
    summarizeDoneBlocks,
} from './timing';
import { safeInlineText } from './exportHook';

export const JOURNAL_START = '<!-- faketime:begin -->';
export const JOURNAL_END = '<!-- faketime:end -->';

const EN_Q: Record<Quadrant, string> = {
    q1: 'Important & urgent',
    q2: 'Important, not urgent',
    q3: 'Urgent, not important',
    q4: 'Neither',
};

const ZH_Q: Record<Quadrant, string> = {
    q1: '重要且紧急',
    q2: '重要不紧急',
    q3: '紧急不重要',
    q4: '不重要不紧急',
};

function taskTitle(title: string, noteLink: string | undefined): string {
    const clean = safeInlineText(title);
    if (!noteLink) return clean;
    const safeLink = noteLink.replace(/[\r\n\]|]+/g, ' ').trim();
    return `[[${safeLink}|${clean.replace(/\|/g, ' ')}]]`;
}

/** Build the inner Markdown block for a day's tower summary, timeline and backlog. */
export function buildDayJournalSection(
    date: string,
    blocks: TowerBlock[],
    pool: PoolBlock[],
    settings: Settings,
    chinese: boolean,
    now: number = Date.now(),
): string {
    const summary = summarizeDoneBlocks(blocks, settings);
    const target = standardTargetScore(settings);
    const labels = chinese ? ZH_Q : EN_Q;
    const doneCount = blocks.filter((block) => block.status === 'done' && block.kind === 'focus').length;
    const lines: string[] = [`## faketime · ${date}`, ''];
    const targetText = target > 0 ? `${Math.round(target * 10) / 10}` : (chinese ? '未启用' : 'off');
    lines.push(chinese
        ? `> 今日得分 **${summary.score.toFixed(1)}**（标准 ${targetText}）｜专注 ${formatShortDuration(summary.focusSec)}｜休息 ${formatShortDuration(summary.breakSec)}｜混色 ${summary.mixedColor ?? '—'}｜完成专注块 ${doneCount}`
        : `> Score **${summary.score.toFixed(1)}** (target ${targetText}) | Focus ${formatShortDuration(summary.focusSec)} | Break ${formatShortDuration(summary.breakSec)} | Blend ${summary.mixedColor ?? '—'} | ${doneCount} focus block(s) done`);
    lines.push('');
    lines.push(chinese ? '### 时间塔明细' : '### Timeline');
    lines.push('');

    const ordered = blocks
        .slice()
        .sort((a, b) => (a.startedAt ?? a.endedAt ?? 0) - (b.startedAt ?? b.endedAt ?? 0));
    for (const block of ordered) {
        const mark = block.status === 'done' ? 'x' : ' ';
        if (block.kind !== 'focus') {
            const label = block.kind === 'shortBreak' ? (chinese ? '短休' : 'Short break') : (chinese ? '长休' : 'Long break');
            const duration = formatShortDuration(block.status === 'done' ? (block.actualSec ?? 0) : block.plannedSec);
            const range = block.startedAt !== undefined && block.endedAt !== undefined
                ? ` · ${formatClockRange(block.startedAt, block.endedAt)}`
                : '';
            lines.push(`- [${mark}] ${label} · ${duration}${range}`);
            continue;
        }
        const quadrant = labels[block.quadrant ?? 'q1'];
        const startMs = block.status === 'current' ? (block.runningSince ?? block.startedAt) : block.startedAt;
        const endMs = block.status === 'done' ? block.endedAt : block.status === 'current' ? now : undefined;
        const actual = block.status === 'done'
            ? (block.actualSec ?? 0)
            : block.status === 'current'
                ? Math.max(0, (now - (startMs ?? now)) / 1000)
                : block.plannedSec;
        const duration = formatShortDuration(actual);
        const range = startMs !== undefined && endMs !== undefined
            ? ` · ${formatClockRange(startMs, endMs)}`
            : '';
        const status = block.status === 'current' ? (chinese ? '（进行中）' : ' (in progress)') : block.status === 'planned' ? (chinese ? '（预留）' : ' (reserved)') : '';
        const contributionLabel = block.status === 'done' ? '+' : (chinese ? '预计 +' : 'est. +');
        const pts = Math.round(((actual / 60) * (settings.scores[block.quadrant ?? 'q1'] ?? 0)) * 10) / 10;
        lines.push(`- [${mark}] ${taskTitle(block.title, block.noteLink)}${status} · ${quadrant} · ${duration}${range} · ${contributionLabel}${pts}`);
    }
    if (ordered.length === 0) lines.push(chinese ? '- 暂无记录' : '- Nothing recorded');

    lines.push('');
    lines.push(chinese ? '### 象限待办' : '### Quadrant backlog');
    lines.push('');
    for (const item of pool) {
        const rem = formatShortDuration(item.remainingSec);
        lines.push(`- [ ] ${taskTitle(item.title, item.noteLink)} · ${labels[item.quadrant]} · ${rem}`);
    }
    if (pool.length === 0) lines.push(chinese ? '- 空' : '- None');
    return lines.join('\n');
}

/** Insert or replace only faketime's managed section, preserving user-written text. */
export function upsertManagedSection(existing: string | null, date: string, innerSection: string): string {
    const managed = `${JOURNAL_START}\n${innerSection.trim()}\n${JOURNAL_END}`;
    if (!existing || !existing.trim()) return `# ${date}\n\n${managed}\n`;
    const start = existing.indexOf(JOURNAL_START);
    const end = existing.indexOf(JOURNAL_END);
    if (start >= 0 && end >= start) {
        const afterEnd = end + JOURNAL_END.length;
        return `${existing.slice(0, start)}${managed}${existing.slice(afterEnd)}`;
    }
    return `${existing.replace(/\s+$/, '')}\n\n${managed}\n`;
}
