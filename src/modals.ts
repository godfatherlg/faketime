import { App, Modal, Notice, Setting } from 'obsidian';
import type FakeTimePlugin from '../main';
import { QUADRANTS, type Quadrant } from './types';
import { tt, ttf, quadrantLabel } from './i18n';

export type AddBlockMode = 'add' | 'edit-pool' | 'edit-planned';

export interface AddBlockModalOptions {
    mode: AddBlockMode;
    targetId?: string;
    quadrant?: Quadrant;
    /** When true, the primary CTA and Enter both Add & start now. */
    startNowDefault?: boolean;
}

function finePointer(el: HTMLElement): boolean {
    const view = el.ownerDocument.defaultView;
    return view ? view.matchMedia('(pointer: fine)').matches : true;
}

/** Add a new event to a quadrant, or edit an existing focus block. */
export class AddBlockModal extends Modal {
    private title = '';
    private minutes: number;
    private quadrant: Quadrant;
    private noteLink = '';
    private saveAsPreset = false;
    private minutesDirty = false;
    private submitting = false;
    private focusTimer: number | null = null;
    private titleInput!: HTMLInputElement;
    private minutesInput!: HTMLInputElement;
    private errorEl!: HTMLElement;

    constructor(
        app: App,
        private readonly plugin: FakeTimePlugin,
        private readonly options: AddBlockModalOptions = { mode: 'add' },
    ) {
        super(app);
        this.quadrant = options.quadrant ?? 'q2';
        this.minutes = plugin.settings.defaultFocusMin;
        if (options.mode !== 'add' && options.targetId) {
            const pool = plugin.state.pool.find((block) => block.id === options.targetId);
            const tower = plugin.state.tower.find((block) => block.id === options.targetId);
            if (pool) {
                this.title = pool.title;
                this.minutes = Number((pool.remainingSec / 60).toFixed(2));
                this.quadrant = pool.quadrant;
                this.noteLink = pool.noteLink ?? '';
            } else if (tower) {
                this.title = tower.title;
                this.minutes = Number((tower.plannedSec / 60).toFixed(2));
                if (tower.quadrant) this.quadrant = tower.quadrant;
                this.noteLink = tower.noteLink ?? '';
            }
        }
    }

    private isPartialEdit(): boolean {
        if (this.options.mode === 'add' || !this.options.targetId) return false;
        const pool = this.plugin.state.pool.find((block) => block.id === this.options.targetId);
        if (pool) return pool.doneSec >= 1;
        return this.plugin.state.tower.some((block) => block.id === this.options.targetId && (block.doneSec ?? 0) >= 1);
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
                    this.minutesDirty = true;
                    this.quadrant = preset.quadrant;
                    const select = contentEl.querySelector<HTMLSelectElement>('.faketime-quadrant-select');
                    if (select) select.value = preset.quadrant;
                });
            }
        }

        const onEnter = (event: KeyboardEvent): void => {
            if (event.key === 'Enter') {
                event.preventDefault();
                void this.submit(this.options.mode === 'add' && this.options.startNowDefault === true);
            }
        };

        new Setting(contentEl)
            .setName(tt('Title'))
            .addText((text) => {
                text.setPlaceholder(tt('Example: Draft the outline'));
                text.setValue(this.title);
                text.inputEl.addClass('faketime-title-input');
                this.titleInput = text.inputEl;
                text.onChange((value) => { this.title = value; });
                text.inputEl.addEventListener('keydown', onEnter);
            });

        new Setting(contentEl)
            .setName(tt(this.isPartialEdit() ? 'Remaining minutes' : 'Minutes'))
            .addText((text) => {
                text.inputEl.type = 'number';
                text.inputEl.min = '0.1';
                text.inputEl.max = '1440';
                text.inputEl.step = 'any';
                text.setValue(String(this.minutes));
                this.minutesInput = text.inputEl;
                text.onChange((value) => {
                    this.minutes = Number(value);
                    this.minutesDirty = true;
                });
                text.inputEl.addEventListener('keydown', onEnter);
            });

        new Setting(contentEl)
            .setName(tt('Linked note (optional)'))
            .setDesc(tt('Vault path such as Projects/Plan.md (or [[Note]])'))
            .addText((text) => {
                text.setPlaceholder('Projects/Plan.md');
                text.setValue(this.noteLink);
                text.inputEl.addEventListener('keydown', onEnter);
                text.onChange((value) => { this.noteLink = value; });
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

        this.errorEl = contentEl.createDiv({
            cls: 'faketime-modal-error',
            attr: { role: 'alert', 'aria-live': 'polite' },
        });

        const buttonRow = new Setting(contentEl);
        buttonRow.addButton((button) => button
            .setButtonText(tt('Cancel'))
            .onClick(() => this.close()));
        if (this.options.mode === 'add') {
            if (this.options.startNowDefault) {
                buttonRow.addButton((button) => button
                    .setButtonText(tt('Add & start now'))
                    .setCta()
                    .onClick(() => { void this.submit(true); }));
                buttonRow.addButton((button) => button
                    .setButtonText(tt('Add'))
                    .onClick(() => { void this.submit(false); }));
            } else {
                // Plain Add is the CTA so pressing Enter never starts a timer unexpectedly.
                buttonRow.addButton((button) => button
                    .setButtonText(tt('Add & start now'))
                    .onClick(() => { void this.submit(true); }));
                buttonRow.addButton((button) => button
                    .setButtonText(tt('Add'))
                    .setCta()
                    .onClick(() => { void this.submit(false); }));
            }
        } else {
            buttonRow.addButton((button) => button
                .setButtonText(tt('Save'))
                .setCta()
                .onClick(() => { void this.submit(false); }));
        }

        this.focusTimer = window.setTimeout(() => {
            this.focusTimer = null;
            if (!this.contentEl.isConnected) return;
            if (finePointer(contentEl)) {
                this.titleInput?.focus();
                this.titleInput?.select();
            }
        }, 50);
    }

    private async submit(startNow = false): Promise<void> {
        if (this.submitting) return;
        const title = this.title.trim();
        if (!title) {
            this.errorEl.setText(tt('Title is required'));
            this.titleInput?.focus();
            return;
        }
        const includeMinutes = this.options.mode === 'add' || this.minutesDirty;
        const minutes = this.minutes;
        if (includeMinutes && (!Number.isFinite(minutes) || minutes < 1)) {
            this.errorEl.setText(tt('Minutes must be at least 1'));
            this.minutesInput?.focus();
            return;
        }
        const clamped = Math.min(1440, minutes);
        this.submitting = true;
        try {
            if (this.options.mode === 'add') {
                const added = await this.plugin.addPoolBlock({
                    title,
                    minutes: clamped,
                    quadrant: this.quadrant,
                    ...(this.noteLink.trim() ? { noteLink: this.noteLink.trim() } : {}),
                });
                if (this.saveAsPreset) await this.plugin.addPreset(title, Math.round(clamped), this.quadrant);
                if (startNow) await this.plugin.startPoolBlock(added.id);
            } else if (this.options.mode === 'edit-pool' && this.options.targetId) {
                await this.plugin.updatePoolBlock(this.options.targetId, {
                    title,
                    ...(includeMinutes ? { minutes: clamped } : {}),
                    quadrant: this.quadrant,
                    noteLink: this.noteLink.trim(),
                });
            } else if (this.options.mode === 'edit-planned' && this.options.targetId) {
                await this.plugin.updatePlannedBlock(this.options.targetId, {
                    title,
                    ...(includeMinutes ? { minutes: clamped } : {}),
                    quadrant: this.quadrant,
                    noteLink: this.noteLink.trim(),
                });
            }
            this.close();
        } catch {
            this.errorEl.setText(tt('Could not save changes; please try again'));
            this.submitting = false;
        }
    }

    onClose(): void {
        if (this.focusTimer !== null) window.clearTimeout(this.focusTimer);
        this.focusTimer = null;
        this.contentEl.empty();
    }
}

/** Edit the duration of one planned break without changing global settings. */
export class EditBreakModal extends Modal {
    private minutes: number;
    private submitting = false;

    constructor(
        app: App,
        private readonly plugin: FakeTimePlugin,
        private readonly blockId: string,
    ) {
        super(app);
        const block = plugin.state.tower.find((item) => item.id === blockId);
        this.minutes = block ? Math.max(1, Math.round(block.plannedSec / 60)) : 5;
    }

    onOpen(): void {
        const { contentEl } = this;
        contentEl.empty();
        contentEl.addClass('faketime-modal');
        contentEl.createEl('h2', { text: tt('Break duration') });
        const errorEl = contentEl.createDiv({ cls: 'faketime-modal-error', attr: { role: 'alert' } });
        const submit = async (): Promise<void> => {
            if (this.submitting) return;
            if (!Number.isFinite(this.minutes) || this.minutes < 1) {
                errorEl.setText(tt('Minutes must be at least 1'));
                return;
            }
            this.submitting = true;
            await this.plugin.updatePlannedBreakDuration(this.blockId, Math.min(240, this.minutes));
            this.close();
        };
        new Setting(contentEl)
            .setName(tt('Minutes'))
            .addText((text) => {
                text.inputEl.type = 'number';
                text.inputEl.min = '1';
                text.inputEl.max = '240';
                text.setValue(String(this.minutes));
                text.onChange((value) => { this.minutes = Number(value); });
                text.inputEl.addEventListener('keydown', (event) => {
                    if (event.key === 'Enter') {
                        event.preventDefault();
                        void submit();
                    }
                });
            });
        new Setting(contentEl)
            .addButton((button) => button.setButtonText(tt('Cancel')).onClick(() => this.close()))
            .addButton((button) => button.setButtonText(tt('Save')).setCta().onClick(() => { void submit(); }));
    }

    onClose(): void {
        this.contentEl.empty();
    }
}

/** End the overtime segment and create a same-task follow-up block with user-entered minutes. */
export class PlanExtraTimeModal extends Modal {
    private minutesInput: HTMLInputElement | null = null;
    private errorEl!: HTMLElement;
    private submitting = false;
    private focusTimer: number | null = null;

    constructor(
        app: App,
        private readonly plugin: FakeTimePlugin,
        private readonly blockId: string,
        private readonly requestedAt: number,
    ) {
        super(app);
    }

    onOpen(): void {
        const { contentEl } = this;
        contentEl.empty();
        contentEl.addClass('faketime-modal');
        const block = this.plugin.state.tower.find((item) => item.id === this.blockId);
        const title = block ? (block.title === 'Untitled' ? tt('Untitled') : block.title) : '';
        contentEl.createEl('h2', { text: ttf('Plan more time for "{title}"', { title }) });
        contentEl.createDiv({
            cls: 'faketime-modal-hint',
            text: tt('This segment ends at the moment you clicked "Plan more time" and is saved as done. Enter the minutes you plan to spend next; a new block for the same task is created at the top of the reserved queue. Cancel keeps the timer running.'),
        });
        this.errorEl = contentEl.createDiv({ cls: 'faketime-modal-error', attr: { role: 'alert' } });
        const submit = async (): Promise<void> => {
            if (this.submitting) return;
            const raw = (this.minutesInput?.value ?? '').trim();
            const minutes = Math.round(Number(raw));
            if (!raw || !Number.isFinite(minutes) || minutes < 1 || minutes > 1440) {
                this.errorEl.setText(tt('Enter a valid number of minutes between 1 and 1440'));
                this.minutesInput?.focus();
                return;
            }
            this.submitting = true;
            const result = await this.plugin.planExtraBlock(this.blockId, this.requestedAt, minutes);
            this.submitting = false;
            if (!result.ok) {
                if (result.reason === 'invalid') {
                    this.errorEl.setText(tt('Enter a valid number of minutes between 1 and 1440'));
                    this.minutesInput?.focus();
                    return;
                }
                new Notice(tt('The running task changed; nothing was created'));
                this.close();
                return;
            }
            this.close();
        };
        new Setting(contentEl)
            .setName(tt('Minutes planned next'))
            .addText((text) => {
                text.inputEl.type = 'number';
                text.inputEl.min = '1';
                text.inputEl.max = '1440';
                text.inputEl.step = '1';
                text.inputEl.placeholder = String(this.plugin.settings.defaultFocusMin);
                text.inputEl.autocomplete = 'off';
                this.minutesInput = text.inputEl;
                text.inputEl.addEventListener('keydown', (event) => {
                    if (event.key === 'Enter') {
                        event.preventDefault();
                        void submit();
                    }
                });
            });
        new Setting(contentEl)
            .addButton((button) => button.setButtonText(tt('Cancel')).onClick(() => this.close()))
            .addButton((button) => button.setButtonText(tt('Create follow-up block')).setCta().onClick(() => { void submit(); }));
        this.focusTimer = window.setTimeout(() => {
            this.focusTimer = null;
            if (!this.contentEl.isConnected) return;
            this.minutesInput?.focus();
        }, 50);
    }

    onClose(): void {
        if (this.focusTimer !== null) window.clearTimeout(this.focusTimer);
        this.focusTimer = null;
        this.contentEl.empty();
    }
}

/** Add, rename, retime and delete reusable preset blocks. */
export class PresetModal extends Modal {
    private listEl!: HTMLElement;
    private newTitleEl!: HTMLInputElement;
    private newMinutesEl!: HTMLInputElement;
    private newQuadrantEl!: HTMLSelectElement;
    private errorEl!: HTMLElement;
    private adding = false;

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

        this.errorEl = contentEl.createDiv({ cls: 'faketime-modal-error', attr: { role: 'alert' } });
        const form = contentEl.createDiv({ cls: 'faketime-preset-add' });
        this.newTitleEl = form.createEl('input', {
            cls: 'faketime-preset-new-title',
            attr: { type: 'text', placeholder: tt('Preset name'), 'aria-label': tt('Preset name') },
        });
        this.newMinutesEl = form.createEl('input', {
            cls: 'faketime-preset-new-minutes',
            attr: {
                type: 'number',
                min: '1',
                max: '1440',
                value: String(this.plugin.settings.defaultFocusMin),
                'aria-label': tt('Minutes'),
            },
        });
        this.newQuadrantEl = form.createEl('select', {
            cls: 'faketime-preset-new-quadrant',
            attr: { 'aria-label': tt('Quadrant') },
        });
        for (const quadrant of QUADRANTS) {
            this.newQuadrantEl.createEl('option', { value: quadrant, text: quadrantLabel(quadrant) });
        }
        this.newQuadrantEl.value = 'q2';
        const addButton = form.createEl('button', { cls: 'mod-cta', text: tt('Add preset') });
        addButton.addEventListener('click', () => { void this.addNew(); });
        for (const input of [this.newTitleEl, this.newMinutesEl]) {
            input.addEventListener('keydown', (event) => {
                if (event.key === 'Enter') {
                    event.preventDefault();
                    void this.addNew();
                }
            });
        }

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
                attr: { type: 'text', value: preset.title, placeholder: tt('Preset name'), 'aria-label': tt('Preset name') },
            });
            titleInput.value = preset.title;
            const minutesWrap = row.createSpan({ cls: 'faketime-preset-mins-wrap' });
            const minutesInput = minutesWrap.createEl('input', {
                cls: 'faketime-preset-minutes',
                attr: { type: 'number', min: '1', max: '1440', value: String(preset.minutes), 'aria-label': tt('Minutes') },
            });
            minutesInput.value = String(preset.minutes);
            minutesWrap.createSpan({ cls: 'faketime-preset-unit', text: tt('min') });
            const quadrantSelect = row.createEl('select', {
                cls: 'faketime-preset-quadrant',
                attr: { 'aria-label': tt('Quadrant') },
            });
            for (const quadrant of QUADRANTS) {
                quadrantSelect.createEl('option', { value: quadrant, text: quadrantLabel(quadrant) });
            }
            quadrantSelect.value = preset.quadrant;
            const saveChange = async (): Promise<void> => {
                const title = titleInput.value.trim();
                const minutes = Number(minutesInput.value);
                if (!title || !Number.isFinite(minutes) || minutes < 1) {
                    this.errorEl?.setText(tt('Preset needs a name and at least 1 minute'));
                    titleInput.value = preset.title;
                    minutesInput.value = String(preset.minutes);
                    return;
                }
                this.errorEl?.setText('');
                await this.plugin.updatePreset(preset.id, {
                    title,
                    minutes: Math.min(1440, Math.round(minutes)),
                    quadrant: quadrantSelect.value as Quadrant,
                });
            };
            titleInput.addEventListener('change', () => { void saveChange(); });
            minutesInput.addEventListener('change', () => { void saveChange(); });
            quadrantSelect.addEventListener('change', () => { void saveChange(); });
            const deleteButton = row.createEl('button', {
                cls: 'faketime-preset-delete',
                text: tt('Delete'),
                attr: { 'aria-label': `${tt('Delete')} ${preset.title}` },
            });
            deleteButton.addEventListener('click', () => {
                void (async () => {
                    await this.plugin.removePreset(preset.id, () => {
                        if (this.contentEl.isConnected) this.renderList();
                    });
                    if (this.contentEl.isConnected) this.renderList();
                })();
            });
        }
    }

    private async addNew(): Promise<void> {
        if (this.adding) return;
        const title = this.newTitleEl.value.trim();
        const minutes = Number(this.newMinutesEl.value);
        if (!title || !Number.isFinite(minutes) || minutes < 1) {
            this.errorEl.setText(tt('Preset needs a name and at least 1 minute'));
            return;
        }
        this.adding = true;
        try {
            await this.plugin.addPreset(title, Math.min(1440, Math.round(minutes)), this.newQuadrantEl.value as Quadrant);
            this.newTitleEl.value = '';
            this.errorEl.setText('');
            this.renderList();
            if (finePointer(this.contentEl)) this.newTitleEl.focus();
        } finally {
            this.adding = false;
        }
    }

    onClose(): void {
        this.contentEl.empty();
    }
}

/** Paste a JSON backup to restore settings, today's board and history. */
export class ImportDataModal extends Modal {
    private inputEl!: HTMLTextAreaElement;
    private errorEl!: HTMLElement;
    private submitting = false;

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
            text: tt('This replaces current settings, today\'s board and daily history. A pre-import safety copy and an Undo button are created.'),
        });
        const fileInput = contentEl.createEl('input', {
            attr: { type: 'file', accept: '.json,application/json' },
        });
        fileInput.addClass('faketime-file-input');
        new Setting(contentEl)
            .setName(tt('Choose a backup JSON file'))
            .addButton((button) => button
                .setButtonText(tt('Choose file'))
                .onClick(() => fileInput.click()));
        fileInput.addEventListener('change', () => {
            const file = fileInput.files?.[0];
            if (!file) return;
            void file.text().then((text) => {
                this.inputEl.value = text;
                this.errorEl.setText('');
            }).catch(() => this.errorEl.setText(tt('Could not read the selected file')));
        });

        this.inputEl = contentEl.createEl('textarea', {
            cls: 'faketime-import-text',
            attr: { placeholder: tt('Paste the exported JSON here') },
        });
        this.errorEl = contentEl.createDiv({ cls: 'faketime-modal-error', attr: { role: 'alert' } });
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
        if (this.submitting) return;
        const text = this.inputEl.value.trim();
        if (!text) {
            this.errorEl.setText(tt('Invalid or unsupported backup JSON'));
            return;
        }
        this.submitting = true;
        const ok = await this.plugin.importDataJson(text);
        if (!ok) {
            this.errorEl.setText(this.plugin.getLastImportError() === 'save'
                ? tt('Could not save imported data; current data was kept unchanged')
                : tt('Invalid or unsupported backup JSON'));
            this.submitting = false;
            return;
        }
        this.close();
    }

    onClose(): void {
        this.contentEl.empty();
    }
}
