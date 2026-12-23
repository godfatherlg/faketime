import type { FtState, Quadrant, TowerBlock } from './types';

/**
 * Reserved export layer: turns today's tower into a Markdown to-do list.
 *
 * No button is wired to this yet (the plan is to add export UI later), but the
 * data model and this pure function are kept ready and tested, so exporting
 * never requires changing how blocks are stored.
 */
export interface ExportOptions {
    quadrantLabels?: Partial<Record<Quadrant, string>>;
    /** Include a `# YYYY-MM-DD` heading and a short summary line. */
    includeHeading?: boolean;
    includeBreaks?: boolean;
}

const DEFAULT_QUADRANT_LABELS: Record<Quadrant, string> = {
    q1: 'Important & urgent',
    q2: 'Important, not urgent',
    q3: 'Urgent, not important',
    q4: 'Neither',
};

function blockMinutes(block: TowerBlock): number {
    if (block.status === 'done') return Math.max(1, Math.round((block.actualSec ?? 0) / 60));
    return Math.max(1, Math.round(block.plannedSec / 60));
}

function lineForBlock(block: TowerBlock, options: ExportOptions): string | null {
    if (block.kind !== 'focus') {
        if (!options.includeBreaks) return null;
        const label = block.kind === 'shortBreak' ? 'Short break' : 'Long break';
        const mark = block.status === 'done' ? 'x' : ' ';
        return `- [${mark}] ${label} · ${blockMinutes(block)}m`;
    }
    const mark = block.status === 'done' ? 'x' : ' ';
    const labels = options.quadrantLabels ?? {};
    const quadrantLabel = labels[block.quadrant ?? 'q1'] ?? DEFAULT_QUADRANT_LABELS[block.quadrant ?? 'q1'];
    return `- [${mark}] ${block.title} · ${blockMinutes(block)}m · ${quadrantLabel}`;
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
    return body ? `${heading}\n\n${body}` : `${heading}\n`;
}
