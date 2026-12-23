import type { FtState, Quadrant, TowerBlock } from './types';

/** Pure Markdown checklist exporter used by the Copy MD action. */
export interface ExportOptions {
    quadrantLabels?: Partial<Record<Quadrant, string>>;
    /** Optional `# YYYY-MM-DD` heading and summary line. */
    includeHeading?: boolean;
    summaryText?: string;
    includeBreaks?: boolean;
    breakLabels?: { short: string; long: string };
    /** Localized word for minutes (`min` / `分钟`); compact `m` by default. */
    minuteUnit?: string;
}

const DEFAULT_QUADRANT_LABELS: Record<Quadrant, string> = {
    q1: 'Important & urgent',
    q2: 'Important, not urgent',
    q3: 'Urgent, not important',
    q4: 'Not important & not urgent',
};

export function safeInlineText(text: string): string {
    return text.replace(/[\r\n]+/g, ' ').trim();
}

function blockMinutes(block: TowerBlock): number {
    if (block.status === 'done') return Math.max(1, Math.round((block.actualSec ?? 0) / 60));
    return Math.max(1, Math.round(block.plannedSec / 60));
}

function lineForBlock(block: TowerBlock, options: ExportOptions): string | null {
    const unit = options.minuteUnit ?? 'm';
    const link = block.noteLink ? ` [[${safeInlineText(block.noteLink)}]]` : '';
    if (block.kind !== 'focus') {
        if (!options.includeBreaks) return null;
        const label = block.kind === 'shortBreak'
            ? (options.breakLabels?.short ?? 'Short break')
            : (options.breakLabels?.long ?? 'Long break');
        const mark = block.status === 'done' ? 'x' : ' ';
        return `- [${mark}] ${label} · ${blockMinutes(block)}${unit}`;
    }
    const mark = block.status === 'done' ? 'x' : ' ';
    const labels = options.quadrantLabels ?? {};
    const quadrantLabel = labels[block.quadrant ?? 'q1'] ?? DEFAULT_QUADRANT_LABELS[block.quadrant ?? 'q1'];
    return `- [${mark}] ${safeInlineText(block.title)}${link} · ${blockMinutes(block)}${unit} · ${quadrantLabel}`;
}

export function exportBlocksToMarkdown(blocks: TowerBlock[], options: ExportOptions = {}): string {
    const lines: string[] = [];
    for (const block of blocks) {
        const line = lineForBlock(block, options);
        if (line) lines.push(line);
    }
    return lines.join('\n');
}

export function exportStateToMarkdown(state: FtState, options: ExportOptions = {}): string {
    const body = exportBlocksToMarkdown(state.tower, options);
    if (options.includeHeading === false) return body;
    const heading = `# ${state.dayKey}`;
    const summary = options.summaryText ? `\n\n${safeInlineText(options.summaryText)}` : '';
    if (!body) return `${heading}${summary}\n`;
    return `${heading}${summary}\n\n${body}`;
}
