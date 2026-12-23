import { App, Modal, Notice, Setting } from 'obsidian';
import type FakeTimePlugin from '../main';
import { QUADRANTS, type Quadrant } from './types';
import { tt, ttf, quadrantLabel } from './i18n';
import type { GapRating, TimeGap } from './engine';
import { formatClockRange, formatShortDuration } from './timing';

export type AddBlockMode = 'add' | 'edit-pool' | 'edit-planned';

export interface AddBlockModalOptions {
    mode: AddBlockMode;
    targetId?: string;
    quadrant?: Quadrant;
}

/** Add a new event to a quadrant, or edit an existing block. */
export class AddBlockModal extends Modal {
    private title = '';
    private minutes: number;
    private quadrant: Quadrant;
    private saveAsPreset = false;
    private titleInput!: HTMLInputElement;
    private minutesInput!: HTMLInputElement;
    private errorEl!: HTMLElement;

    constructor(
        app: App,
        private readonly plugin: FakeTimePlugin,
        private readonly options: AddBlockModalOptions = { mode: 'add' },
    ) {
        super(app);
        this.quadrant = options.quadrant ?? 'q1';
        this.minutes = plugin.settings.defaultFocusMin;
        if (options.mode !== 'add' && options.targetId) {
            const pool = plugin.state.pool.find((block) => block.id === options.targetId);
            const tower = plugin.state.tower.find((block) => block.id === options.targetId);
            if (pool) {
                this.title = pool.title;
                this.minutes = Math.max(1, Math.round(pool.remainingSec / 60));
                this.quadrant = pool.quadrant;
            } else if (tower) {
                this.title = tower.title;
                this.minutes = Math.max(1, Math.round(tower.plannedSec / 60));
                if (tower.quadrant) this.quadrant = tower.quadrant;
            }
        }
    }

    onOpen(): void {
        const { contentEl } = this;
        contentEl.empty();
        contentEl.addClass('faketime-modal');
        contentEl.createEl('h2', {
            text: this.options.mode === 'add' ? tt('New event') : tt('Edit block'),
        });

        if (this.options.mode === 'add' && this.plugin.settings.presets.length > 0) {
            const presetBox = contentEl.createDiv({ cls: 'faketime-preset-picker' });
            presetBox.createDiv({ cls: 'faketime-preset-hint', text: tt('Click a preset to fill the form') });
            const list = presetBox.createDiv({ cls: 'faketime-preset-chips' });
            for (const preset of this.plugin.settings.presets) {
                const chip = list.createEl('button', {
                    cls: 'faketime-preset-chip',
                    text: `${preset.title} · ${preset.minutes}m`,
                });
                chip.addEventListener('click', () => {
                    this.titleInput.value = preset.title;
                    this.title = preset.title;
                    this.minutesInput.value = String(preset.minutes);
                    this.minutes = preset.minutes;
                    this.quadrant = preset.quadrant;
                    const select = contentEl.querySelector<HTMLSelectElement>('.faketime-quadrant-select');
                    if (select) select.value = preset.quadrant;
                });
            }
        }

        new Setting(contentEl)
            .setName(tt('Title'))
            .addText((text) => {
                text.setPlaceholder(tt('Title'));
                text.setValue(this.title);
                text.inputEl.addClass('faketime-title-input');
                this.titleInput = text.inputEl;
                text.onChange((value) => { this.title = value; });
                text.inputEl.addEventListener('keydown', (event) => {
                    if (event.key === 'Enter') {
                        event.preventDefault();
                        void this.submit();
                    }
                });
            });

        new Setting(contentEl)
            .setName(tt('Minutes'))
            .addText((text) => {
                text.inputEl.type = 'number';
                text.inputEl.min = '1';
                text.inputEl.max = '1440';
                text.inputEl.step = '1';
                text.setValue(String(this.minutes));
                this.minutesInput = text.inputEl;
                text.onChange((value) => { this.minutes = Number(value); });
                text.inputEl.addEventListener('keydown', (event) => {
                    if (event.key === 'Enter') {
                        event.preventDefault();
                        void this.submit();
                    }
                });
            });

        new Setting(contentEl)
            .setName(tt('Quadrant'))
            .addDropdown((dropdown) => {
                for (const quadrant of QUADRANTS) {
                    dropdown.addOption(quadrant, quadrantLabel(quadrant));
                }
                dropdown.setValue(this.quadrant);
                dropdown.onChange((value) => { this.quadrant = value as Quadrant; });
                dropdown.selectEl.addClass('faketime-quadrant-select');
            });

        if (this.options.mode === 'add') {
            new Setting(contentEl)
                .setName(tt('Save as preset too'))
                .addToggle((toggle) => {
                    toggle.setValue(this.saveAsPreset);
                    toggle.onChange((value) => { this.saveAsPreset = value; });
                });
        }

        this.errorEl = contentEl.createDiv({ cls: 'faketime-modal-error' });

        const buttonRow = new Setting(contentEl);
        buttonRow.addButton((button) => button
            .setButtonText(tt('Cancel'))
            .onClick(() => this.close()));
        if (this.options.mode === 'add') {
            buttonRow.addButton((button) => button
                .setButtonText(tt('Add'))
                .onClick(() => { void this.submit(false); }));
            buttonRow.addButton((button) => button
                .setButtonText(tt('Add & start now'))
                .setCta()
                .onClick(() => { void this.submit(true); }));
        } else {
            buttonRow.addButton((button) => button
                .setButtonText(tt('Save'))
                .setCta()
                .onClick(() => { void this.submit(false); }));
        }

        window.setTimeout(() => {
            this.titleInput?.focus();
            this.titleInput?.select();
        }, 50);
    }

    /** Re-open helper not needed; everything happens in onOpen. */

    private async submit(startNow = false): Promise<void> {
        const title = this.title.trim();
        const minutes = Math.round(this.minutes);
        if (!title) {
            this.errorEl.setText(tt('Name is required'));
            this.titleInput?.focus();
            return;
        }
        if (!Number.isFinite(minutes) || minutes < 1) {
            this.errorEl.setText(tt('Minutes must be at least 1'));
            this.minutesInput?.focus();
            return;
        }
        const clamped = Math.min(1440, minutes);
        if (this.options.mode === 'add') {
            const added = await this.plugin.addPoolBlock({ title, minutes: clamped, quadrant: this.quadrant });
            if (this.saveAsPreset) await this.plugin.addPreset(title, clamped, this.quadrant);
            if (startNow) await this.plugin.startPoolBlock(added.id);
        } else if (this.options.mode === 'edit-pool' && this.options.targetId) {
            await this.plugin.updatePoolBlock(this.options.targetId, {
                title,
                minutes: clamped,
                quadrant: this.quadrant,
            });
        } else if (this.options.mode === 'edit-planned' && this.options.targetId) {
            await this.plugin.updatePlannedBlock(this.options.targetId, {
                title,
                minutes: clamped,
                quadrant: this.quadrant,
            });
        }
        this.close();
    }

    onClose(): void {
        this.contentEl.empty();
    }
}

/** Add, rename, retime and delete reusable preset blocks. */
export class PresetModal extends Modal {
    private listEl!: HTMLElement;
    private newTitleEl!: HTMLInputElement;
    private newMinutesEl!: HTMLInputElement;

    constructor(app: App, private readonly plugin: FakeTimePlugin) {
        super(app);
    }

    onOpen(): void {
        const { contentEl } = this;
        contentEl.empty();
        contentEl.addClass('faketime-modal');
        contentEl.createEl('h2', { text: tt('Manage presets') });
        contentEl.createDiv({
            cls: 'faketime-modal-hint',
            text: tt('Presets appear as small blocks on the right side of their quadrant.'),
        });
        this.listEl = contentEl.createDiv({ cls: 'faketime-preset-editor' });
        this.renderList();

        const form = contentEl.createDiv({ cls: 'faketime-preset-add' });
        this.newTitleEl = form.createEl('input', {
            cls: 'faketime-preset-new-title',
            attr: { type: 'text', placeholder: tt('Preset name') },
        });
        this.newMinutesEl = form.createEl('input', {
            cls: 'faketime-preset-new-minutes',
            attr: {
                type: 'number',
                min: '1',
                max: '1440',
                value: String(this.plugin.settings.defaultFocusMin),
            },
        });
        const newQuadrant = form.createEl('select', { cls: 'faketime-preset-new-quadrant' });
        for (const quadrant of QUADRANTS) {
            newQuadrant.createEl('option', { value: quadrant, text: quadrantLabel(quadrant) });
        }
        newQuadrant.value = 'q1';
        const addButton = form.createEl('button', { cls: 'mod-cta', text: tt('Add preset') });
        addButton.addEventListener('click', () => { void this.addNew(newQuadrant.value as Quadrant); });
        this.newTitleEl.addEventListener('keydown', (event) => {
            if (event.key === 'Enter') {
                event.preventDefault();
                void this.addNew(newQuadrant.value as Quadrant);
            }
        });

        new Setting(contentEl)
            .addButton((button) => button
                .setButtonText(tt('Close'))
                .onClick(() => this.close()));
    }

    private renderList(): void {
        this.listEl.empty();
        const presets = this.plugin.settings.presets;
        if (presets.length === 0) {
            this.listEl.createDiv({ cls: 'faketime-empty-hint', text: tt('No presets yet') });
            return;
        }
        for (const preset of presets) {
            const row = this.listEl.createDiv({ cls: 'faketime-preset-row' });
            const titleInput = row.createEl('input', {
                cls: 'faketime-preset-title',
                attr: { type: 'text', value: preset.title },
            });
            titleInput.value = preset.title;
            const minutesInput = row.createEl('input', {
                cls: 'faketime-preset-minutes',
                attr: { type: 'number', min: '1', max: '1440', value: String(preset.minutes) },
            });
            minutesInput.value = String(preset.minutes);
            const quadrantSelect = row.createEl('select', { cls: 'faketime-preset-quadrant' });
            for (const quadrant of QUADRANTS) {
                quadrantSelect.createEl('option', { value: quadrant, text: quadrantLabel(quadrant) });
            }
            quadrantSelect.value = preset.quadrant;
            const saveChange = async (): Promise<void> => {
                const title = titleInput.value.trim();
                const minutes = Math.round(Number(minutesInput.value));
                if (!title || !Number.isFinite(minutes) || minutes < 1) {
                    titleInput.value = preset.title;
                    minutesInput.value = String(preset.minutes);
                    return;
                }
                await this.plugin.updatePreset(preset.id, {
                    title,
                    minutes: Math.min(1440, minutes),
                    quadrant: quadrantSelect.value as Quadrant,
                });
            };
            titleInput.addEventListener('change', () => { void saveChange(); });
            minutesInput.addEventListener('change', () => { void saveChange(); });
            quadrantSelect.addEventListener('change', () => { void saveChange(); });
            const deleteButton = row.createEl('button', {
                cls: 'faketime-preset-delete',
                text: tt('Delete'),
            });
            deleteButton.addEventListener('click', () => {
                void (async () => {
                    await this.plugin.removePreset(preset.id);
                    this.renderList();
                })();
            });
        }
    }

    private async addNew(quadrant: Quadrant): Promise<void> {
        const title = this.newTitleEl.value.trim();
        const minutes = Math.round(Number(this.newMinutesEl.value));
        if (!title || !Number.isFinite(minutes) || minutes < 1) return;
        await this.plugin.addPreset(title, Math.min(1440, minutes), quadrant);
        this.newTitleEl.value = '';
        this.renderList();
        this.newTitleEl.focus();
    }

    onClose(): void {
        this.contentEl.empty();
    }
}

interface GapRow {
    gap: TimeGap;
    quadrant: Quadrant;
    score: string;
}

/** Rate every unrecorded gap in today's elapsed timeline, then fill them. */
export class GapScoreModal extends Modal {
    private readonly rows: GapRow[];
    private errorEl!: HTMLElement;

    constructor(
        app: App,
        private readonly plugin: FakeTimePlugin,
        gaps: TimeGap[],
    ) {
        super(app);
        const defaultQuadrant: Quadrant = 'q2';
        const defaultScore = plugin.settings.scores[defaultQuadrant] ?? 0.9;
        this.rows = gaps.map((gap) => ({
            gap,
            quadrant: defaultQuadrant,
            score: String(defaultScore),
        }));
    }

    onOpen(): void {
        const { contentEl } = this;
        contentEl.empty();
        contentEl.addClass('faketime-modal');
        contentEl.createEl('h2', { text: tt('Gap score') });
        contentEl.createDiv({
            cls: 'faketime-modal-hint',
            text: tt('Rate every unrecorded gap in today\'s elapsed timeline. The chosen quadrant gives its color; the score (0–5 per minute) gives its weight. Each rated gap is filled as a completed block and blends into today\'s color and score.'),
        });

        const settings = this.plugin.settings;
        const list = contentEl.createDiv({ cls: 'faketime-gap-list' });
        for (const row of this.rows) {
            const item = list.createDiv({ cls: 'faketime-gap-row' });
            const dot = item.createSpan({ cls: 'ft-dot' });
            dot.style.backgroundColor = settings.colors[row.quadrant] ?? 'var(--interactive-accent)';
            const info = item.createDiv({ cls: 'faketime-gap-info' });
            info.createSpan({ cls: 'faketime-gap-range', text: formatClockRange(row.gap.start, row.gap.end) });
            info.createSpan({
                cls: 'faketime-gap-duration',
                text: formatShortDuration(row.gap.durationSec),
            });

            const controls = item.createDiv({ cls: 'faketime-gap-controls' });
            const quadrantField = controls.createEl('label', { cls: 'faketime-gap-field' });
            quadrantField.createSpan({ text: tt('Quadrant') });
            const select = quadrantField.createEl('select', { cls: 'faketime-gap-quadrant' });
            for (const quadrant of QUADRANTS) {
                select.createEl('option', {
                    text: `${quadrantLabel(quadrant)} · ${settings.scores[quadrant] ?? 0} ${tt('points')}`,
                    attr: { value: quadrant },
                });
            }
            select.value = row.quadrant;

            const scoreField = controls.createEl('label', { cls: 'faketime-gap-field' });
            scoreField.createSpan({ text: `${tt('Score')} (0–5)` });
            const scoreInput = scoreField.createEl('input', {
                cls: 'faketime-gap-score',
                attr: { type: 'number', min: '0', max: '5', step: '0.1', value: row.score },
            });
            select.addEventListener('change', () => {
                row.quadrant = select.value as Quadrant;
                row.score = String(settings.scores[row.quadrant] ?? 0);
                scoreInput.value = row.score;
                dot.style.backgroundColor = settings.colors[row.quadrant] ?? 'var(--interactive-accent)';
            });
            scoreInput.addEventListener('input', () => { row.score = scoreInput.value; });
        }

        this.errorEl = contentEl.createDiv({ cls: 'faketime-modal-error' });
        new Setting(contentEl)
            .addButton((button) => button
                .setButtonText(tt('Cancel'))
                .onClick(() => this.close()))
            .addButton((button) => button
                .setButtonText(ttf('Fill {count} gap(s)', { count: this.rows.length }))
                .setCta()
                .onClick(() => { void this.submit(); }));
    }

    private async submit(): Promise<void> {
        const ratings: GapRating[] = [];
        for (const row of this.rows) {
            const score = Number(row.score);
            if (!Number.isFinite(score) || score < 0 || score > 5) {
                this.errorEl.setText(tt('Score must be between 0 and 5'));
                return;
            }
            ratings.push({
                start: row.gap.start,
                end: row.gap.end,
                quadrant: row.quadrant,
                score,
            });
        }
        const filled = await this.plugin.fillTimeGaps(ratings);
        if (filled === 0) {
            this.errorEl.setText(tt('No unrecorded gaps today'));
            return;
        }
        this.close();
    }

    onClose(): void {
        this.contentEl.empty();
    }
}

/** Paste a JSON backup to restore settings, today's board and history. */
export class ImportDataModal extends Modal {
    private inputEl!: HTMLTextAreaElement;
    private errorEl!: HTMLElement;

    constructor(app: App, private readonly plugin: FakeTimePlugin) {
        super(app);
    }

    onOpen(): void {
        const { contentEl } = this;
        contentEl.empty();
        contentEl.addClass('faketime-modal');
        contentEl.createEl('h2', { text: tt('Import data from JSON') });
        contentEl.createDiv({
            cls: 'faketime-modal-hint',
            text: tt('This replaces current settings, today\'s board and daily history.'),
        });
        this.inputEl = contentEl.createEl('textarea', {
            cls: 'faketime-import-text',
            attr: { placeholder: tt('Paste the exported JSON here') },
        });
        this.errorEl = contentEl.createDiv({ cls: 'faketime-modal-error' });
        new Setting(contentEl)
            .addButton((button) => button
                .setButtonText(tt('Cancel'))
                .onClick(() => this.close()))
            .addButton((button) => button
                .setButtonText(tt('Import'))
                .setCta()
                .onClick(() => { void this.submit(); }));
    }

    private async submit(): Promise<void> {
        const text = this.inputEl.value.trim();
        if (!text) {
            this.errorEl.setText(tt('Invalid data JSON'));
            return;
        }
        const ok = await this.plugin.importDataJson(text);
        if (!ok) {
            this.errorEl.setText(tt('Invalid data JSON'));
            return;
        }
        new Notice(tt('Data imported'));
        this.close();
    }

    onClose(): void {
        this.contentEl.empty();
    }
}

export function minutesLabel(sec: number): string {
    return ttf('{minutes} min', { minutes: Math.max(1, Math.round(sec / 60)) });
}
