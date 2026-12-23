import { ItemView, WorkspaceLeaf, moment, setTooltip } from 'obsidian';
import type FakeTimePlugin from '../main';
import { achievementStats, lastNDays, type DayBar } from './engine';
import {
    BREAK_COLOR,
    computeSchedule,
    currentElapsedSec,
    formatClock,
    formatShortDuration,
    percentageBreakdown,
    standardTargetScore,
    summarizeDoneBlocks,
} from './timing';
import { QUADRANTS, type Quadrant, type TowerBlock } from './types';
import { isChinese, quadrantLabel, tt, ttf } from './i18n';

export const STATS_VIEW_TYPE = 'faketime-stats';

function dateLabel(dateKey: string, isToday: boolean): string {
    const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(dateKey);
    if (!match) return dateKey;
    const date = moment(`${dateKey}T12:00:00`);
    const text = date.isValid() ? date.format(isChinese() ? 'M月D日 ddd' : 'MMM D, ddd') : `${Number(match[2])}/${Number(match[3])}`;
    return isToday ? `${tt('Today')} · ${text}` : text;
}

function barTooltip(bar: DayBar, settings: FakeTimePlugin['settings']): string {
    const lines = [
        dateLabel(bar.date, bar.isToday),
        ttf('Score {score}', { score: bar.score.toFixed(1) }),
        `${tt('Focus total')}: ${formatShortDuration(bar.focusSec)}`,
        `${tt('Break total')}: ${formatShortDuration(bar.breakSec)}`,
    ];
    for (const quadrant of ['q1', 'q2', 'q3', 'q4'] as const) {
        if (bar.quadrantSec[quadrant] > 0) {
            lines.push(`${quadrantLabel(quadrant)}: ${formatShortDuration(bar.quadrantSec[quadrant])} (×${settings.scores[quadrant]})`);
        }
    }
    if (bar.score <= 0 && bar.focusSec <= 0 && bar.breakSec <= 0) lines.push(tt('No data yet'));
    return lines.join('\n');
}

/** Standalone statistics view: last few days of meaningful time. */
export class StatsView extends ItemView {
    private selectedDate: string | null = null;
    private reservedValueEl: HTMLElement | null = null;
    private detailHostEl: HTMLElement | null = null;
    private detailSignature = '';

    constructor(leaf: WorkspaceLeaf, private readonly plugin: FakeTimePlugin) {
        super(leaf);
    }

    getViewType(): string {
        return STATS_VIEW_TYPE;
    }

    getDisplayText(): string {
        return tt('Statistics');
    }

    getIcon(): string {
        return 'bar-chart-2';
    }

    async onOpen(): Promise<void> {
        this.selectedDate = null;
        this.render();
        const win = this.contentEl.ownerDocument.defaultView ?? window;
        this.registerInterval(win.setInterval(() => this.updateLiveNumbers(), 5000));
        this.registerInterval(win.setInterval(() => this.updateDetailIfToday(), 15000));
    }

    refresh(): void {
        this.render();
    }

    private updateLiveNumbers(): void {
        if (!this.contentEl.isConnected || !this.reservedValueEl) return;
        const now = Date.now();
        const schedule = computeSchedule(this.plugin.state.tower, now);
        this.reservedValueEl.setText(formatShortDuration(schedule.totalRemainingSec));
    }

    private updateDetailIfToday(): void {
        if (!this.selectedDate || !this.detailHostEl?.isConnected) return;
        if (this.selectedDate !== this.plugin.state.dayKey) return;
        // Only refresh when the text signature actually changes (no wasted DOM rebuilds).
        const now = Date.now();
        const schedule = computeSchedule(this.plugin.state.tower, now);
        const sig = this.detailTextSignature(this.plugin.state.tower, schedule);
        if (sig !== this.detailSignature) {
            this.detailSignature = sig;
            this.render();
        }
    }

    private detailTextSignature(blocks: TowerBlock[], schedule: ReturnType<typeof computeSchedule> | null): string {
        return blocks.map((block) => {
            const timing = schedule?.timings[block.id];
            return [
                block.id,
                block.status,
                Math.round(block.status === 'done' ? (block.actualSec ?? 0) : (timing ? timing.end - timing.start : block.plannedSec) / 15),
            ].join(':');
        }).join('|');
    }

    render(): void {
        const { contentEl } = this;
        const prevScrollTop = contentEl.scrollTop;
        const hadRendered = contentEl.hasClass('has-rendered');
        contentEl.empty();
        contentEl.addClass('faketime-stats-view');
        if (hadRendered) contentEl.addClass('has-rendered');
        const inner = contentEl.createDiv({ cls: 'ft-stats-inner' });
        const state = this.plugin.state;
        const settings = this.plugin.settings;
        const now = Date.now();
        const days = settings.statsDays;
        const bars = lastNDays(state, settings, now, days);
        const summary = summarizeDoneBlocks(state.tower, settings);
        if (this.selectedDate && !bars.some((bar) => bar.date === this.selectedDate)) {
            this.selectedDate = null;
        }
        const selectBar = (date: string): void => {
            this.selectedDate = this.selectedDate === date ? null : date;
            this.render();
        };

        const header = inner.createDiv({ cls: 'ft-stats-header' });
        const titleWrap = header.createDiv({ cls: 'ft-stats-title-wrap' });
        titleWrap.createEl('h2', { text: tt('Statistics') });
        titleWrap.createDiv({ cls: 'ft-stats-subtitle', text: ttf('Last {count} days', { count: days }) });
        const backButton = header.createEl('button', { cls: 'ft-btn', text: tt('Back to tower') });
        backButton.addEventListener('click', () => { void this.plugin.openMainView(); });

        const standardScore = standardTargetScore(settings);
        const allBars = lastNDays(state, settings, now, Math.max(400, state.history.length + 1, days));
        const achievement = achievementStats(allBars, standardScore);
        const visibleAchievement = achievementStats(bars, standardScore);
        const targetEnabled = standardScore > 0;
        const cards = inner.createDiv({ cls: 'ft-stats-cards' });
        this.statCard(cards, tt('Today score'), summary.score.toFixed(1), summary.mixedColor);
        this.statCard(cards, tt('Standard height'), targetEnabled ? `${Math.round(standardScore)}` : '—', null);
        this.statCard(
            cards,
            tt('Current standard streak'),
            targetEnabled ? ttf('{count} days', { count: achievement.streak }) : '—',
            null,
        );
        this.statCard(cards, tt('Today focus'), formatShortDuration(summary.focusSec), null);
        this.statCard(cards, tt('Today break'), formatShortDuration(summary.breakSec), null);
        const schedule = computeSchedule(state.tower, now);
        this.reservedValueEl = this.statCard(
            cards,
            tt('Reserved today'),
            formatShortDuration(schedule.totalRemainingSec),
            null,
        );

        const chartCard = inner.createDiv({ cls: 'ft-chart-card' });
        const chartTitle = chartCard.createDiv({ cls: 'ft-chart-title' });
        chartTitle.createSpan({ text: tt('Score (meaningful min)') });
        chartTitle.createSpan({ cls: 'ft-chart-note', text: tt('Meaningful minutes = actual minutes × quadrant score') });

        const highestScore = Math.max(...bars.map((bar) => bar.score));
        const maxScore = Math.max(1, highestScore, standardScore);
        const standardPct = targetEnabled ? Math.min(100, (standardScore / maxScore) * 100) : 0;
        const chart = chartCard.createDiv({ cls: 'ft-chart' });
        const axis = chart.createDiv({ cls: 'ft-chart-axis' });
        for (let i = 2; i >= 0; i--) {
            const value = (maxScore * i) / 2;
            axis.createDiv({ cls: 'ft-chart-axis-label', text: value >= 100 ? value.toFixed(0) : value.toFixed(value % 1 === 0 ? 0 : 1) });
        }
        const mainCol = chart.createDiv({ cls: 'ft-chart-main' });
        const plot = mainCol.createDiv({ cls: 'ft-chart-plot' });
        if (targetEnabled) {
            const standardLine = plot.createDiv({ cls: 'ft-standard-line' });
            standardLine.setCssStyles({ bottom: `${standardPct}%` });
            standardLine.createSpan({
                cls: 'ft-standard-label',
                text: ttf('Standard {score}', { score: Math.round(standardScore) }),
            });
        }
        const barsWrap = plot.createDiv({ cls: 'ft-bars' });
        const labels = mainCol.createDiv({ cls: 'ft-chart-labels' });
        for (const bar of bars) {
            const selected = bar.date === this.selectedDate;
            const col = barsWrap.createDiv({ cls: 'ft-bar-col' });
            if (bar.isToday) col.addClass('is-today');
            if (selected) col.addClass('is-selected');
            col.setAttr('tabindex', '0');
            col.setAttr('role', 'button');
            col.setAttr('aria-pressed', String(selected));
            const fill = col.createDiv({ cls: 'ft-bar-fill' });
            const pct = bar.score > 0 ? Math.max(2, (bar.score / maxScore) * 100) : 0;
            fill.setCssStyles({
                height: `${pct}%`,
                backgroundColor: bar.mixedColor ?? 'var(--background-modifier-border)',
            });
            if (bar.score <= 0) fill.addClass('is-empty');
            col.setAttr('title', barTooltip(bar, settings));
            col.addEventListener('click', () => selectBar(bar.date));
            col.addEventListener('keydown', (event) => {
                if (event.key === 'Enter' || event.key === ' ') {
                    event.preventDefault();
                    selectBar(bar.date);
                }
            });

            const label = labels.createDiv({ cls: 'ft-bar-label' });
            if (bar.isToday) label.addClass('is-today');
            if (selected) label.addClass('is-selected');
            const scoreText = bar.score > 0 ? bar.score.toFixed(bar.score >= 10 ? 0 : 1) : '0';
            label.createDiv({ cls: 'ft-bar-value', text: scoreText });
            label.createDiv({ cls: 'ft-bar-date', text: dateLabel(bar.date, bar.isToday) });
            label.addEventListener('click', () => selectBar(bar.date));
        }

        if (bars.every((bar) => bar.score <= 0 && bar.focusSec <= 0 && bar.breakSec <= 0)) {
            chartCard.createDiv({ cls: 'ft-empty-hint', text: tt('No data yet') });
        }

        const quadrantTotals: Record<Quadrant, number> = { q1: 0, q2: 0, q3: 0, q4: 0 };
        for (const bar of bars) {
            for (const quadrant of QUADRANTS) quadrantTotals[quadrant] += bar.quadrantSec[quadrant];
        }
        const totalQuadrantSec = QUADRANTS.reduce((sum, quadrant) => sum + quadrantTotals[quadrant], 0);
        if (totalQuadrantSec > 0) {
            const mix = chartCard.createDiv({ cls: 'ft-mix-block' });
            const mixHead = mix.createDiv({ cls: 'ft-mix-head' });
            mixHead.createSpan({ text: tt('Quadrant mix') });
            mixHead.createSpan({ cls: 'ft-chart-note', text: ttf('Last {count} days', { count: days }) });
            const mixBar = mix.createDiv({ cls: 'ft-mix-bar' });
            const legend = mix.createDiv({ cls: 'ft-mix-legend' });
            const percents = percentageBreakdown(QUADRANTS.map((quadrant) => quadrantTotals[quadrant]));
            QUADRANTS.forEach((quadrant, index) => {
                const sec = quadrantTotals[quadrant];
                if (sec <= 0) return;
                const seg = mixBar.createDiv({ cls: 'ft-mix-seg' });
                seg.setCssStyles({ flexGrow: String(sec), backgroundColor: settings.colors[quadrant] });
                const item = legend.createDiv({ cls: 'ft-mix-item' });
                const dot = item.createSpan({ cls: 'ft-dot' });
                dot.setCssStyles({ backgroundColor: settings.colors[quadrant] });
                item.createSpan({
                    text: `${quadrantLabel(quadrant)} ${formatShortDuration(sec)} · ${percents[index]}%`,
                });
            });
        }

        this.detailHostEl = chartCard.createDiv({ cls: 'ft-detail-host' });
        const selectedBar = bars.find((bar) => bar.date === this.selectedDate);
        if (selectedBar) {
            this.renderDayDetail(this.detailHostEl, selectedBar, settings);
            const currentBlocks = selectedBar.isToday
                ? state.tower
                : (state.history.find((record) => record.date === selectedBar.date)?.blocks ?? []);
            this.detailSignature = this.detailTextSignature(
                currentBlocks,
                selectedBar.isToday ? schedule : null,
            );
        } else {
            this.detailSignature = '';
        }

        const metText = ttf('Met in last {days} days: {count}', {
            days: visibleAchievement.days,
            count: visibleAchievement.metDays,
        });
        inner.createDiv({
            cls: 'ft-stats-footnote',
            text: `${metText} · ${tt('History is saved automatically at midnight')}`,
        });
        contentEl.scrollTop = prevScrollTop;
        if (!contentEl.hasClass('has-rendered')) contentEl.addClass('has-rendered');
    }

    private renderDayDetail(container: HTMLElement, bar: DayBar, settings: FakeTimePlugin['settings']): void {
        const state = this.plugin.state;
        const now = Date.now();
        const isTodayBar = bar.isToday && state.dayKey === bar.date;
        const schedule = isTodayBar ? computeSchedule(state.tower, now) : null;
        const record = bar.isToday ? undefined : state.history.find((item) => item.date === bar.date);
        const blocks: TowerBlock[] = isTodayBar ? state.tower : (record?.blocks ?? []);
        const detail = container.createDiv({ cls: 'ft-day-detail' });
        const head = detail.createDiv({ cls: 'ft-day-detail-head' });
        head.createSpan({ text: ttf('Day detail: {date}', { date: dateLabel(bar.date, bar.isToday) }) });
        head.createSpan({
            cls: 'ft-day-detail-summary',
            text: ttf('Score {score}', { score: bar.score.toFixed(1) }),
        });
        const closeBtn = head.createEl('button', {
            cls: 'ft-icon-btn ft-day-detail-close',
            text: '✕',
            attr: { 'aria-label': tt('Close'), 'title': tt('Close') },
        });
        setTooltip(closeBtn, tt('Close'), { delay: 300 });
        closeBtn.addEventListener('click', () => {
            this.selectedDate = null;
            this.render();
        });

        if (record?.detailPruned && blocks.length === 0) {
            detail.createDiv({
                cls: 'ft-day-row-empty',
                text: tt('Detailed blocks for days older than the newest 400 are trimmed; daily totals are kept.'),
            });
            return;
        }
        if (blocks.length === 0) {
            detail.createDiv({ cls: 'ft-day-row-empty', text: tt('No blocks for this day') });
            return;
        }
        const list = detail.createDiv({ cls: 'ft-day-list' });
        for (const block of blocks) {
            const isBreak = block.kind !== 'focus';
            const quadrant: Quadrant = block.quadrant ?? 'q1';
            const color = isBreak ? BREAK_COLOR : (settings.colors[quadrant] ?? BREAK_COLOR);
            const row = list.createDiv({ cls: 'ft-day-row' });
            const dot = row.createSpan({ cls: 'ft-dot' });
            dot.setCssStyles({ backgroundColor: color });
            const title = isBreak
                ? tt(block.kind === 'shortBreak' ? 'Short break' : 'Long break')
                : block.title;
            row.createSpan({ cls: 'ft-day-row-title', text: title });
            const statusText = block.status === 'done'
                ? tt('Done')
                : block.status === 'current'
                    ? tt('In progress')
                    : tt('Reserved');
            row.createSpan({ cls: 'ft-day-row-status', text: statusText });

            const seconds = block.status === 'done'
                ? (block.actualSec ?? 0)
                : block.status === 'current'
                    ? currentElapsedSec(block, now)
                    : block.plannedSec;
            let rangeText = '';
            if (block.status === 'done' && block.startedAt !== undefined && block.endedAt !== undefined) {
                rangeText = `${formatClock(block.startedAt)}–${formatClock(block.endedAt)}`;
            } else if (schedule) {
                const timing = schedule.timings[block.id];
                if (timing) rangeText = `${formatClock(timing.start)}–${formatClock(timing.end)}`;
            }
            const parts: string[] = [];
            if (!isBreak) parts.push(quadrantLabel(quadrant));
            parts.push(formatShortDuration(seconds));
            if (rangeText) parts.push(rangeText);
            if (!isBreak) {
                const score = ((block.status === 'done' ? (block.actualSec ?? 0) : block.plannedSec) / 60) * (settings.scores[quadrant] ?? 0);
                parts.push(block.status === 'done'
                    ? ttf('Score contribution +{score}', { score: score.toFixed(1) })
                    : ttf('Potential score +{score}', { score: score.toFixed(1) }));
            }
            row.createSpan({ cls: 'ft-day-row-meta', text: parts.join(' · ') });
        }
    }

    private statCard(container: HTMLElement, label: string, value: string, color: string | null): HTMLElement {
        const card = container.createDiv({ cls: 'ft-stats-card' });
        const labelRow = card.createDiv({ cls: 'ft-stats-card-label' });
        if (color) {
            const dot = labelRow.createSpan({ cls: 'ft-dot' });
            dot.setCssStyles({ backgroundColor: color });
        }
        labelRow.createSpan({ text: label });
        return card.createDiv({ cls: 'ft-stats-card-value', text: value });
    }
}
