import { App, Modal, Notice, Setting } from 'obsidian';
import type FakeTimePlugin from '../main';
import { QUADRANTS, type Quadrant } from './types';
import { tt, ttf, quadrantLabel } from './i18n';
import { TASK_WEIGHT_BANDS, formatClock, formatShortDuration, isTaskWeight, overtimeDurationInfo, weightInQuadrantBand, type OvertimeDurationInfo } from './timing';
import { canForceInterrupt } from './engine';

export type AddBlockMode = 'add' | 'edit-pool' | 'edit-planned' | 'edit-done';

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
    private weight = 0.7;
    private weightInput: HTMLInputElement | null = null;
    private weightSetting: Setting | null = null;
    private quadrantSelectEl: HTMLSelectElement | null = null;
    private saveAsPreset = false;
    private addictive = false;
    private addictiveSetting: Setting | null = null;
    private minutesDirty = false;
    private submitting = false;
    private focusTimer: number | null = null;
    private titleInput!: HTMLInputElement;
    private minutesInput!: HTMLInputElement;
    private errorEl!: HTMLElement;
    private doneDaily = false;
    private confirmEl!: HTMLElement;
    private saveBtnEl: HTMLButtonElement | null = null;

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
                this.addictive = pool.addictive === true;
                if (weightInQuadrantBand(pool.weight, pool.quadrant)) this.weight = pool.weight!;
            } else if (tower) {
                this.title = tower.title;
                const isDoneEdit = options.mode === 'edit-done' && tower.status === 'done';
                this.minutes = isDoneEdit
                    ? Number(((tower.actualSec ?? 0) / 60).toFixed(2))
                    : Number((tower.plannedSec / 60).toFixed(2));
                if (isDoneEdit) this.doneDaily = tower.daily === true;
                if (tower.quadrant) this.quadrant = tower.quadrant;
                if (tower.quadrant && weightInQuadrantBand(tower.weight, tower.quadrant)) {
                    this.weight = tower.weight!;
                    this.doneDaily = false;
                }
                this.noteLink = tower.noteLink ?? '';
                this.addictive = tower.addictive === true;
            }
        }
        if (options.mode === 'add' || !this.quadrant) this.weight = plugin.settings.scores[this.quadrant] ?? 0.7;
        else if (!isTaskWeight(this.weight)) this.weight = plugin.settings.scores[this.quadrant] ?? 0.7;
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
                    this.addictive = preset.addictive === true;
                    this.addictiveSetting?.settingEl.style.setProperty('display', preset.quadrant === 'q4' ? '' : 'none');
                    this.weight = preset.weight ?? (this.plugin.settings.scores[preset.quadrant] ?? TASK_WEIGHT_BANDS[preset.quadrant].default);
                    const select = contentEl.querySelector<HTMLSelectElement>('.faketime-quadrant-select');
                    if (select) select.value = preset.quadrant;
                    this.syncWeightBand();
                });
            }
        }

        const onEnter = (event: KeyboardEvent): void => {
            if (event.key === 'Enter') {
                event.preventDefault();
                void this.submit(this.options.mode === 'add' && this.options.startNowDefault === true, false);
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
            .setName(tt(this.options.mode === 'edit-done' ? 'Actual minutes' : this.isPartialEdit() ? 'Remaining minutes' : 'Minutes'))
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
                if (this.options.mode === 'edit-done') {
                    dropdown.addOption('daily', tt('Daily'));
                }
                dropdown.setValue(this.options.mode === 'edit-done' && this.doneDaily ? 'daily' : this.quadrant);
                this.quadrantSelectEl = dropdown.selectEl;
                dropdown.onChange((value) => {
                    if (value === 'daily') {
                        this.doneDaily = true;
                        this.weightInput?.setAttribute('disabled', 'true');
                    } else {
                        this.doneDaily = false;
                        this.quadrant = value as Quadrant;
                        this.weight = this.plugin.settings.scores[this.quadrant] ?? TASK_WEIGHT_BANDS[this.quadrant].default;
                        if (this.weightInput) this.weightInput.removeAttribute('disabled');
                        this.addictiveSetting?.settingEl.style.setProperty('display', this.quadrant === 'q4' ? '' : 'none');
                        this.syncWeightBand();
                    }
                });
                dropdown.selectEl.addClass('faketime-quadrant-select');
            });

        this.weightSetting = new Setting(contentEl)
            .setName(tt('Weight (0–1)'))
            .addText((text) => {
                text.inputEl.type = 'number';
                text.inputEl.step = '0.01';
                text.setValue(String(this.weight));
                text.inputEl.addClass('faketime-weight-input');
                this.weightInput = text.inputEl;

                text.onChange((value) => {
                    this.weight = Number(value);
                    this.syncWeightBand();
                });
                text.inputEl.addEventListener('keydown', onEnter);
            });
        this.syncWeightBand();

        this.addictiveSetting = new Setting(contentEl)
            .setName(tt('Addictive block (Q4)'))
            .setDesc(tt('Forces an interruption of any running task, runs as a normal timed block, then automatically resumes the interrupted task. Never runs in parallel.'))
            .addToggle((toggle) => {
                toggle.setValue(this.addictive);
                toggle.onChange((value) => { this.addictive = value; });
            });
        this.addictiveSetting.settingEl.style.setProperty('display', this.quadrant === 'q4' ? '' : 'none');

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
        this.confirmEl = contentEl.createDiv({ cls: 'faketime-confirm-box is-hidden' });
        this.confirmEl.createDiv({ cls: 'faketime-confirm-text', text: tt('This block is already completed. Are you sure you want to modify it?') });
        const confirmActions = this.confirmEl.createDiv({ cls: 'faketime-confirm-actions' });
        confirmActions.createEl('button', { cls: 'ft-btn', text: tt('Cancel'), attr: { type: 'button' } })
            .addEventListener('click', () => { this.hideDoneConfirm(); });
        confirmActions.createEl('button', { cls: 'ft-btn mod-warning ft-btn-confirm-done', text: tt('Confirm changes'), attr: { type: 'button' } })
            .addEventListener('click', () => { void this.submit(false, true); });

        const buttonRow = new Setting(contentEl);
        buttonRow.addButton((button) => button
            .setButtonText(tt('Cancel'))
            .onClick(() => this.close()));
        if (this.options.mode === 'add') {
            const canStart = canForceInterrupt(this.plugin.state, { quadrant: this.quadrant, addictive: this.addictive });
            if (this.options.startNowDefault) {
                buttonRow.addButton((button) => button
                    .setButtonText(tt('Add & start now'))
                    .setCta()
                    .setDisabled(!canStart)
                    .onClick(() => { void this.submit(true); }));
                buttonRow.addButton((button) => button
                    .setButtonText(tt('Add'))
                    .onClick(() => { void this.submit(false); }));
            } else {
                // Plain Add is the CTA so pressing Enter never starts a timer unexpectedly.
                buttonRow.addButton((button) => button
                    .setButtonText(tt('Add & start now'))
                    .setDisabled(!canStart)
                    .onClick(() => { void this.submit(true); }));
                buttonRow.addButton((button) => button
                    .setButtonText(tt('Add'))
                    .setCta()
                    .onClick(() => { void this.submit(false); }));
            }
        } else {
            buttonRow.addButton((button) => {
                this.saveBtnEl = button.buttonEl;
                return button
                    .setButtonText(tt('Save'))
                    .setCta()
                    .onClick(() => { void this.submit(false, false); });
            });
            if (this.options.mode === 'edit-done' && this.options.targetId && !this.doneDaily) {
                const doneId = this.options.targetId;
                buttonRow.addButton((button) => button
                    .setButtonText(tt('Delete'))
                    .setDestructive()
                    .onClick(() => {
                        void this.plugin.deleteDoneBlock(doneId);
                        this.close();
                    }));
            }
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

    private showDoneConfirm(): void {
        this.errorEl.setText('');
        this.confirmEl.removeClass('is-hidden');
        if (this.saveBtnEl) this.saveBtnEl.disabled = true;
        const confirm = this.confirmEl.querySelector<HTMLButtonElement>('.ft-btn-confirm-done');
        confirm?.focus();
    }

    /** Quadrant is chosen first; weight input is bounded to that quadrant's band. */
    private syncWeightBand(): void {
        const band = TASK_WEIGHT_BANDS[this.quadrant];
        if (this.weightInput) {
            this.weightInput.min = String(band.min);
            this.weightInput.max = String(band.max);
            if (activeDocument.activeElement !== this.weightInput) this.weightInput.value = String(this.weight);
        }
        this.weightSetting?.setDesc(ttf(
            'Choose the quadrant first, then enter a weight in its range: Q1 0.80–1.00, Q2 0.60–0.80, Q3 0.40–0.60, Q4 0.00–0.20 (boundary values allowed). Current {quadrant}: {min}–{max}.',
            { quadrant: quadrantLabel(this.quadrant), min: band.min.toFixed(2), max: band.max.toFixed(2) },
        ));
    }

    private hideDoneConfirm(): void {
        this.confirmEl.addClass('is-hidden');
        if (this.saveBtnEl) this.saveBtnEl.disabled = false;
    }

    private async submit(startNow = false, confirmedDone = false): Promise<void> {
        if (this.submitting) return;
        const isDoneEdit = this.options.mode === 'edit-done' && !!this.options.targetId;
        const title = this.title.trim();
        if (!title) {
            this.errorEl.setText(tt('Title is required'));
            this.titleInput?.focus();
            return;
        }
        const includeMinutes = this.options.mode === 'add' || this.minutesDirty;
        const minutes = this.minutes;
        const minMinutes = isDoneEdit ? 0.1 : 1;
        if (includeMinutes && (!Number.isFinite(minutes) || minutes < minMinutes)) {
            this.errorEl.setText(isDoneEdit
                ? tt('Enter a valid number of minutes between 0.1 and 1440')
                : tt('Minutes must be at least 1'));
            this.minutesInput?.focus();
            return;
        }
        const usesDaily = isDoneEdit && this.doneDaily;
        const weight = Math.round(this.weight * 100) / 100;
        if (!usesDaily && !weightInQuadrantBand(this.weight, this.quadrant)) {
            const band = TASK_WEIGHT_BANDS[this.quadrant];
            this.errorEl.setText(ttf('Weight for {quadrant} must be between {min} and {max}',
                { quadrant: quadrantLabel(this.quadrant), min: band.min.toFixed(2), max: band.max.toFixed(2) }));
            this.weightInput?.focus();
            return;
        }
        const clamped = Math.min(1440, minutes);
        if (isDoneEdit && !confirmedDone) {
            this.showDoneConfirm();
            return;
        }
        this.submitting = true;
        try {
            if (this.options.mode === 'add') {
                const added = await this.plugin.addPoolBlock({
                    title,
                    minutes: clamped,
                    quadrant: this.quadrant,
                    weight,
                    addictive: this.quadrant === 'q4' && this.addictive,
                    ...(this.noteLink.trim() ? { noteLink: this.noteLink.trim() } : {}),
                });
                if (this.saveAsPreset) await this.plugin.addPreset(title, Math.round(clamped), this.quadrant, weight, this.quadrant === 'q4' && this.addictive);
                if (startNow) await this.plugin.startPoolBlock(added.id);
            } else if (this.options.mode === 'edit-pool' && this.options.targetId) {
                await this.plugin.updatePoolBlock(this.options.targetId, {
                    title,
                    ...(includeMinutes ? { minutes: clamped } : {}),
                    quadrant: this.quadrant,
                    weight,
                    addictive: this.quadrant === 'q4' && this.addictive,
                    noteLink: this.noteLink.trim(),
                });
            } else if (this.options.mode === 'edit-planned' && this.options.targetId) {
                await this.plugin.updatePlannedBlock(this.options.targetId, {
                    title,
                    ...(includeMinutes ? { minutes: clamped } : {}),
                    quadrant: this.quadrant,
                    weight,
                    noteLink: this.noteLink.trim(),
                });
            } else if (isDoneEdit && this.options.targetId) {
                const ok = await this.plugin.updateDoneBlock(this.options.targetId, {
                    title,
                    ...(includeMinutes ? { minutes: clamped } : {}),
                    category: this.doneDaily ? 'daily' : this.quadrant,
                    ...(!this.doneDaily ? { weight } : {}),
                    noteLink: this.noteLink.trim(),
                });
                if (!ok) {
                    this.errorEl.setText(tt('This block changed; nothing was updated'));
                    this.hideDoneConfirm();
                    this.submitting = false;
                    return;
                }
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

/** Edit the duration of one break (planned or already completed) without changing global settings. */
export class EditBreakModal extends Modal {
    private minutes: number;
    private submitting = false;
    private readonly isDone: boolean;
    private confirmEl: HTMLElement | null = null;
    private saveBtnEl: HTMLButtonElement | null = null;

    constructor(
        app: App,
        private readonly plugin: FakeTimePlugin,
        private readonly blockId: string,
    ) {
        super(app);
        const block = plugin.state.tower.find((item) => item.id === blockId);
        this.isDone = block?.status === 'done';
        this.minutes = block
            ? Number(((this.isDone ? (block.actualSec ?? 0) : block.plannedSec) / 60).toFixed(this.isDone ? 2 : 0))
            : 5;
    }

    private showDoneConfirm(errorEl: HTMLElement): void {
        errorEl.setText('');
        this.confirmEl?.removeClass('is-hidden');
        if (this.saveBtnEl) this.saveBtnEl.disabled = true;
        this.confirmEl?.querySelector<HTMLButtonElement>('.ft-btn-confirm-done')?.focus();
    }

    private hideDoneConfirm(): void {
        this.confirmEl?.addClass('is-hidden');
        if (this.saveBtnEl) this.saveBtnEl.disabled = false;
    }

    onOpen(): void {
        const { contentEl } = this;
        contentEl.empty();
        contentEl.addClass('faketime-modal');
        contentEl.createEl('h2', { text: tt('Break duration') });
        const errorEl = contentEl.createDiv({ cls: 'faketime-modal-error', attr: { role: 'alert' } });
        const submit = async (confirmedDone = false): Promise<void> => {
            if (this.submitting) return;
            const minMinutes = this.isDone ? 0.1 : 1;
            if (!Number.isFinite(this.minutes) || this.minutes < minMinutes) {
                errorEl.setText(this.isDone
                    ? tt('Enter a valid number of minutes between 0.1 and 1440')
                    : tt('Minutes must be at least 1'));
                return;
            }
            if (this.isDone && !confirmedDone) {
                this.showDoneConfirm(errorEl);
                return;
            }
            this.submitting = true;
            if (this.isDone) {
                const ok = await this.plugin.updateDoneBreakDuration(this.blockId, Math.min(240, this.minutes));
                if (!ok) {
                    errorEl.setText(tt('This block changed; nothing was updated'));
                    this.hideDoneConfirm();
                    this.submitting = false;
                    return;
                }
            } else {
                await this.plugin.updatePlannedBreakDuration(this.blockId, Math.min(240, this.minutes));
            }
            this.close();
        };
        new Setting(contentEl)
            .setName(tt(this.isDone ? 'Actual minutes' : 'Minutes'))
            .addText((text) => {
                text.inputEl.type = 'number';
                text.inputEl.min = this.isDone ? '0.1' : '1';
                text.inputEl.max = '240';
                text.inputEl.step = this.isDone ? 'any' : '1';
                text.setValue(String(this.minutes));
                text.onChange((value) => { this.minutes = Number(value); });
                text.inputEl.addEventListener('keydown', (event) => {
                    if (event.key === 'Enter') {
                        event.preventDefault();
                        void submit(false);
                    }
                });
            });
        this.confirmEl = contentEl.createDiv({ cls: 'faketime-confirm-box is-hidden' });
        this.confirmEl.createDiv({ cls: 'faketime-confirm-text', text: tt('This block is already completed. Are you sure you want to modify it?') });
        const confirmActions = this.confirmEl.createDiv({ cls: 'faketime-confirm-actions' });
        confirmActions.createEl('button', { cls: 'ft-btn', text: tt('Cancel'), attr: { type: 'button' } })
            .addEventListener('click', () => { this.hideDoneConfirm(); });
        confirmActions.createEl('button', { cls: 'ft-btn mod-warning ft-btn-confirm-done', text: tt('Confirm changes'), attr: { type: 'button' } })
            .addEventListener('click', () => { void submit(true); });
        new Setting(contentEl)
            .addButton((button) => button.setButtonText(tt('Cancel')).onClick(() => this.close()))
            .addButton((button) => {
                this.saveBtnEl = button.buttonEl;
                return button.setButtonText(tt('Save')).setCta().onClick(() => { void submit(false); });
            });
    }

    onClose(): void {
        this.contentEl.empty();
    }
}

/** Append quick-fill buttons for duration inputs. */
function addQuickFillButtons(container: HTMLElement, input: HTMLInputElement, options: Array<{ label: string; value: string }>): void {
    const row = container.createDiv({ cls: 'faketime-modal-quick' });
    for (const option of options) {
        const button = row.createEl('button', { cls: 'ft-btn ft-quick-fill', text: option.label, attr: { type: 'button' } });
        button.addEventListener('click', () => {
            input.value = option.value;
            input.focus();
        });
    }
}

/** End the overtime segment and create a same-task follow-up block with user-entered minutes. */
export class PlanExtraTimeModal extends Modal {
    private minutesInput: HTMLInputElement | null = null;
    private oldMinutesInput: HTMLInputElement | null = null;
    private overtimeInfo: OvertimeDurationInfo | null = null;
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
        if (block) this.overtimeInfo = overtimeDurationInfo(block, this.requestedAt);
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
            let oldRecorded: number | undefined;
            if (this.overtimeInfo) {
                const oldRaw = (this.oldMinutesInput?.value ?? '').trim();
                oldRecorded = Math.round(Number(oldRaw));
                if (!oldRaw || !Number.isFinite(oldRecorded) || oldRecorded < 1 || oldRecorded > this.overtimeInfo.maxMinutes) {
                    this.errorEl.setText(ttf('Enter the ended segment minutes between 1 and {max}', { max: this.overtimeInfo.maxMinutes }));
                    this.oldMinutesInput?.focus();
                    return;
                }
            }
            this.submitting = true;
            const result = await this.plugin.planExtraBlock(this.blockId, this.requestedAt, minutes, oldRecorded);
            this.submitting = false;
            if (!result.ok) {
                if (result.reason === 'invalid') {
                    this.errorEl.setText(this.overtimeInfo
                        ? ttf('Enter the ended segment minutes between 1 and {max}', { max: this.overtimeInfo.maxMinutes })
                        : tt('Enter a valid number of minutes between 1 and 1440'));
                    this.minutesInput?.focus();
                    return;
                }
                new Notice(tt('The running task changed; nothing was created'));
                this.close();
                return;
            }
            this.close();
        };
        if (this.overtimeInfo) {
            const plannedMin = Math.max(1, Math.round(this.overtimeInfo.plannedSec / 60));
            const elapsedMin = Math.max(1, Math.floor(this.overtimeInfo.elapsedSec / 60));
            new Setting(contentEl)
                .setName(tt('Record ended segment as minutes'))
                .setDesc(ttf('Planned {planned} min, ran {elapsed} min. Enter how many minutes to record for the ended segment (required).', {
                    planned: plannedMin,
                    elapsed: elapsedMin,
                }))
                .addText((text) => {
                    text.inputEl.type = 'number';
                    text.inputEl.min = '1';
                    text.inputEl.max = String(this.overtimeInfo?.maxMinutes ?? 1440);
                    text.inputEl.step = '1';
                    // Default to the block's planned minutes; the user can keep it
                    // or pick the actual elapsed time with the quick-fill buttons.
                    text.setValue(String(plannedMin));
                    text.inputEl.autocomplete = 'off';
                    this.oldMinutesInput = text.inputEl;
                });
            if (this.oldMinutesInput) {
                addQuickFillButtons(contentEl, this.oldMinutesInput, [
                    { label: ttf('Use planned {minutes} min', { minutes: plannedMin }), value: String(plannedMin) },
                    { label: ttf('Use elapsed {minutes} min', { minutes: elapsedMin }), value: String(elapsedMin) },
                ]);
            }
        }
        new Setting(contentEl)
            .setName(tt('Minutes planned next'))
            .addText((text) => {
                text.inputEl.type = 'number';
                text.inputEl.min = '1';
                text.inputEl.max = '1440';
                text.inputEl.step = '1';
                text.setValue(String(this.plugin.settings.defaultFocusMin));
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
            (this.oldMinutesInput ?? this.minutesInput)?.focus();
        }, 50);
    }

    onClose(): void {
        if (this.focusTimer !== null) window.clearTimeout(this.focusTimer);
        this.focusTimer = null;
        this.contentEl.empty();
    }
}

export interface OvertimeRecordOptions {
    action: 'complete' | 'pause' | 'parallel';
    blockId: string;
    clickedAt: number;
    forceStartNext?: boolean;
    watchId?: string;
}

/** Ask the user how many minutes to record when an overtime segment ends. */
export class OvertimeRecordModal extends Modal {
    private minutesInput: HTMLInputElement | null = null;
    private errorEl!: HTMLElement;
    private submitting = false;
    private focusTimer: number | null = null;
    private info: OvertimeDurationInfo | null = null;
    private finished = false;

    constructor(
        app: App,
        private readonly plugin: FakeTimePlugin,
        private readonly options: OvertimeRecordOptions,
    ) {
        super(app);
    }

    onOpen(): void {
        const { contentEl } = this;
        contentEl.empty();
        contentEl.addClass('faketime-modal');
        const current = this.plugin.state.tower.find((item) => item.id === this.options.blockId && item.status === 'current');
        if (!current) {
            this.close();
            return;
        }
        this.info = overtimeDurationInfo(current, this.options.clickedAt);
        if (!this.info) {
            this.close();
            return;
        }
        const info = this.info;
        const plannedMin = Math.max(1, Math.round(info.plannedSec / 60));
        const elapsedMin = Math.max(1, Math.floor(info.elapsedSec / 60));
        const action = this.options.action;
        contentEl.createEl('h2', {
            text: action === 'parallel'
                ? tt('Confirm recorded time before handling')
                : action === 'complete' ? tt('Confirm recorded time before completing') : tt('Confirm recorded time before pausing'),
        });
        contentEl.createDiv({
            cls: 'faketime-modal-hint',
            text: tt('This block ran past its plan (overtime is not automatically real work time). Enter the minutes to record for this segment; the trimmed time is not charged to this block and falls into the automatic daily bucket.'),
        });
        this.errorEl = contentEl.createDiv({ cls: 'faketime-modal-error', attr: { role: 'alert' } });
        new Setting(contentEl)
            .setName(tt('Record this segment as minutes'))
            .setDesc(ttf('Planned {planned} min, ran {elapsed} min (max {max} min). Required.', {
                planned: plannedMin,
                elapsed: elapsedMin,
                max: info.maxMinutes,
            }))
            .addText((text) => {
                text.inputEl.type = 'number';
                text.inputEl.min = '1';
                text.inputEl.max = String(info.maxMinutes);
                text.inputEl.step = '1';
                // Default to the block's planned minutes (e.g. 7 for a 7-min
                // preset); the user can switch to actual elapsed time if needed.
                text.setValue(String(plannedMin));
                text.inputEl.autocomplete = 'off';
                this.minutesInput = text.inputEl;
                text.inputEl.addEventListener('keydown', (event) => {
                    if (event.key === 'Enter') {
                        event.preventDefault();
                        event.stopPropagation();
                        void submit();
                    }
                });
            });
        if (this.minutesInput) {
            addQuickFillButtons(contentEl, this.minutesInput, [
                { label: ttf('Use planned {minutes} min', { minutes: plannedMin }), value: String(plannedMin) },
                { label: ttf('Use elapsed {minutes} min', { minutes: elapsedMin }), value: String(elapsedMin) },
            ]);
        }
        const submit = async (): Promise<void> => {
            if (this.submitting || !this.info) return;
            const raw = (this.minutesInput?.value ?? '').trim();
            const minutes = Math.round(Number(raw));
            if (!raw || !Number.isFinite(minutes) || minutes < 1 || minutes > this.info.maxMinutes) {
                this.errorEl.setText(ttf('Enter a valid number of minutes between 1 and {max}', { max: this.info.maxMinutes }));
                this.minutesInput?.focus();
                return;
            }
            this.submitting = true;
            const result = await this.plugin.finishOvertimeAction(
                this.options.action,
                this.options.blockId,
                this.options.clickedAt,
                minutes,
                this.options.forceStartNext === true,
                this.options.watchId,
            );
            this.submitting = false;
            if (!result.ok) {
                if (result.reason === 'invalid') {
                    this.errorEl.setText(ttf('Enter a valid number of minutes between 1 and {max}', { max: this.info.maxMinutes }));
                    this.minutesInput?.focus();
                    return;
                }
                new Notice(tt('The running task changed; nothing was created'));
                this.finished = true;
                this.close();
                return;
            }
            this.finished = true;
            this.close();
        };
        new Setting(contentEl)
            .addButton((button) => button.setButtonText(tt('Cancel')).onClick(() => this.close()))
            .addButton((button) => button
                .setButtonText(action === 'parallel'
                    ? tt('Record and handle')
                    : action === 'complete' ? tt('Record and complete') : tt('Record and pause'))
                .setCta()
                .onClick(() => { void submit(); }));
        this.focusTimer = window.setTimeout(() => {
            this.focusTimer = null;
            if (!this.contentEl.isConnected) return;
            this.minutesInput?.focus();
        }, 50);
    }

    onClose(): void {
        if (this.focusTimer !== null) window.clearTimeout(this.focusTimer);
        this.focusTimer = null;
        if (!this.finished) this.plugin.clearOvertimePrompt();
        this.contentEl.empty();
    }
}

/** Temporary duration for the next add of a preset block (auto-restores after 5 minutes or one use). */
export class PresetTempTimeModal extends Modal {
    private minutesInput: HTMLInputElement | null = null;
    private nameInput: HTMLInputElement | null = null;
    private presetMinutesInput: HTMLInputElement | null = null;
    private weightInput: HTMLInputElement | null = null;
    private weightSetting: Setting | null = null;
    private errorEl!: HTMLElement;
    private submitting = false;
    private focusTimer: number | null = null;

    constructor(
        app: App,
        private readonly plugin: FakeTimePlugin,
        private readonly presetId: string,
        private readonly onApply: (minutes: number) => void,
        private readonly onReset: () => void,
    ) {
        super(app);
    }

    onOpen(): void {
        const { contentEl } = this;
        contentEl.empty();
        contentEl.addClass('faketime-modal');
        const preset = this.plugin.settings.presets.find((item) => item.id === this.presetId);
        if (!preset) {
            this.close();
            return;
        }
        const presetTitle = preset.title === 'Untitled' ? tt('Untitled') : preset.title;
        contentEl.createEl('h2', { text: ttf('Preset "{title}"', { title: presetTitle }) });
        contentEl.createDiv({
            cls: 'faketime-modal-hint',
            text: ttf('Default {minutes} min. Enter a temporary duration for the next add only: left-click adds it to its quadrant, right-click sends it to the tower. It restores after one use or 5 minutes unused.', {
                minutes: preset.minutes,
            }),
        });
        this.errorEl = contentEl.createDiv({ cls: 'faketime-modal-error', attr: { role: 'alert' } });
        const submitTemp = (): void => {
            const raw = (this.minutesInput?.value ?? '').trim();
            const minutes = Math.round(Number(raw));
            if (!raw || !Number.isFinite(minutes) || minutes < 1 || minutes > 1440) {
                this.errorEl.setText(tt('Enter a valid number of minutes between 1 and 1440'));
                this.minutesInput?.focus();
                return;
            }
            this.onApply(minutes);
            this.close();
        };
        new Setting(contentEl)
            .setName(tt('Temporary minutes'))
            .addText((text) => {
                text.inputEl.type = 'number';
                text.inputEl.min = '1';
                text.inputEl.max = '1440';
                text.inputEl.step = '1';
                text.setValue(String(preset.minutes));
                text.inputEl.autocomplete = 'off';
                this.minutesInput = text.inputEl;
                text.inputEl.addEventListener('keydown', (event) => {
                    if (event.key === 'Enter') {
                        event.preventDefault();
                        submitTemp();
                    }
                });
            });
        new Setting(contentEl)
            .addButton((button) => button.setButtonText(tt('Reset to default')).onClick(() => {
                this.onReset();
                this.close();
            }))
            .addButton((button) => button.setButtonText(tt('Cancel')).onClick(() => this.close()))
            .addButton((button) => button.setButtonText(tt('Apply')).setCta().onClick(() => { submitTemp(); }));

        contentEl.createEl('h3', { cls: 'faketime-modal-section-title', text: tt('Preset default settings') });
        contentEl.createDiv({
            cls: 'faketime-modal-hint',
            text: tt('These edits also update today\'s cards generated from this preset (past days are unchanged).'),
        });

        new Setting(contentEl)
            .setName(tt('Preset name'))
            .addText((text) => {
                text.setValue(preset.title);
                this.nameInput = text.inputEl;
            });
        new Setting(contentEl)
            .setName(tt('Default minutes'))
            .addText((text) => {
                text.inputEl.type = 'number';
                text.inputEl.min = '1';
                text.inputEl.max = '1440';
                text.inputEl.step = '1';
                text.setValue(String(preset.minutes));
                this.presetMinutesInput = text.inputEl;
            });
        const band = TASK_WEIGHT_BANDS[preset.quadrant];
        const initialWeight = weightInQuadrantBand(preset.weight, preset.quadrant)
            ? preset.weight!
            : this.plugin.settings.scores[preset.quadrant] ?? band.default;
        this.weightSetting = new Setting(contentEl)
            .setName(tt('Weight (0–1)'))
            .setDesc(ttf('Weight for {quadrant} must be between {min} and {max} (boundaries allowed).', {
                quadrant: quadrantLabel(preset.quadrant), min: band.min.toFixed(2), max: band.max.toFixed(2),
            }))
            .addText((text) => {
                text.inputEl.type = 'number';
                text.inputEl.min = String(band.min);
                text.inputEl.max = String(band.max);
                text.inputEl.step = '0.01';
                text.setValue(String(initialWeight));
                this.weightInput = text.inputEl;
            });
        new Setting(contentEl)
            .addButton((button) => button.setButtonText(tt('Save preset settings')).onClick(() => { void (async () => {
                if (this.submitting) return;
                const name = (this.nameInput?.value ?? '').trim();
                if (!name) {
                    this.errorEl.setText(tt('Title is required'));
                    this.nameInput?.focus();
                    return;
                }
                const rawMinutes = Number(this.presetMinutesInput?.value ?? '');
                if (!Number.isFinite(rawMinutes) || rawMinutes < 1 || rawMinutes > 1440) {
                    this.errorEl.setText(tt('Enter a valid number of minutes between 1 and 1440'));
                    this.presetMinutesInput?.focus();
                    return;
                }
                const rawWeight = Number(this.weightInput?.value ?? '');
                if (!weightInQuadrantBand(rawWeight, preset.quadrant)) {
                    this.errorEl.setText(ttf('Weight for {quadrant} must be between {min} and {max}',
                        { quadrant: quadrantLabel(preset.quadrant), min: band.min.toFixed(2), max: band.max.toFixed(2) }));
                    this.weightInput?.focus();
                    return;
                }
                const weight = Math.round(rawWeight * 100) / 100;
                this.submitting = true;
                await this.plugin.updatePreset(this.presetId, {
                    title: name,
                    minutes: Math.round(rawMinutes),
                    quadrant: preset.quadrant,
                    weight,
                });
                this.submitting = false;
                this.close();
            })(); }));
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

/** Change the reminder interval for one parallel-watch item, or pick one before adding a new watch. */
export class ParallelIntervalModal extends Modal {
    private minutesInput: HTMLInputElement | null = null;
    private errorEl!: HTMLElement;
    private submitting = false;
    private focusTimer: number | null = null;

    constructor(
        app: App,
        private readonly plugin: FakeTimePlugin,
        private readonly watchId: string | null,
        private readonly onConfirm?: (minutes: number) => void | Promise<void>,
    ) {
        super(app);
    }

    onOpen(): void {
        const { contentEl } = this;
        contentEl.empty();
        contentEl.addClass('faketime-modal');
        const watch = this.watchId
            ? (this.plugin.state.parallel ?? []).find((item) => item.id === this.watchId)
            : null;
        if (this.watchId && !watch) {
            this.close();
            return;
        }
        const defaultMin = Math.min(240, Math.max(1, Math.round(Number.isFinite(this.plugin.settings.parallelIntervalMin) ? this.plugin.settings.parallelIntervalMin : 10)));
        const currentMin = watch
            ? Math.max(1, Math.min(240, Math.round(watch.intervalMs / 60000)))
            : defaultMin;
        contentEl.createEl('h2', {
            text: watch
                ? ttf('Reminder interval for "{title}"', { title: watch.title === 'Untitled' ? tt('Untitled') : watch.title })
                : tt('Reminder interval for new parallel task'),
        });
        contentEl.createDiv({
            cls: 'faketime-modal-hint',
            text: watch
                ? tt('Change the reminder interval for this watched task only (1–240 minutes). The default in Settings applies to newly added watched tasks.')
                : tt('Set the reminder interval for this parallel task (1–240 minutes). Confirm directly to use the default.'),
        });
        this.errorEl = contentEl.createDiv({ cls: 'faketime-modal-error', attr: { role: 'alert' } });
        const submit = async (): Promise<void> => {
            if (this.submitting) return;
            const raw = (this.minutesInput?.value ?? '').trim();
            const minutes = Math.round(Number(raw));
            if (!raw || !Number.isFinite(minutes) || minutes < 1 || minutes > 240) {
                this.errorEl.setText(tt('Enter a valid number of minutes between 1 and 240'));
                this.minutesInput?.focus();
                return;
            }
            this.submitting = true;
            if (this.watchId) {
                const ok = await this.plugin.updateParallelWatchInterval(this.watchId, minutes);
                this.submitting = false;
                if (!ok) {
                    this.errorEl.setText(tt('This watch item changed; nothing was updated'));
                    return;
                }
                this.close();
                return;
            }
            this.close();
            this.submitting = false;
            if (this.onConfirm) await this.onConfirm(minutes);
        };
        new Setting(contentEl)
            .setName(tt('Reminder interval (minutes)'))
            .setDesc(watch
                ? ttf('Current interval: {minutes} min', { minutes: currentMin })
                : ttf('Default: {minutes} min', { minutes: defaultMin }))
            .addText((text) => {
                text.inputEl.type = 'number';
                text.inputEl.min = '1';
                text.inputEl.max = '240';
                text.inputEl.step = '1';
                text.inputEl.autocomplete = 'off';
                text.setValue(String(currentMin));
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
            .addButton((button) => button.setButtonText(watch ? tt('Save') : tt('Add and start')).setCta().onClick(() => { void submit(); }));
        this.focusTimer = window.setTimeout(() => {
            this.focusTimer = null;
            if (!this.contentEl.isConnected) return;
            this.minutesInput?.focus();
            this.minutesInput?.select();
        }, 50);
    }

    onClose(): void {
        if (this.focusTimer !== null) window.clearTimeout(this.focusTimer);
        this.focusTimer = null;
        this.contentEl.empty();
    }
}

/** Fill what an open-ended urgent placeholder was and where it belongs; duration is precomputed. */
export class UrgentClassifyModal extends Modal {
    private titleInput: HTMLInputElement | null = null;
    private durationInput: HTMLInputElement | null = null;
    private errorEl!: HTMLElement;
    private submitting = false;
    private focusTimer: number | null = null;
    private shouldResume = false;

    constructor(
        app: App,
        private readonly plugin: FakeTimePlugin,
        private readonly blockId: string,
        private readonly resumeOnClose: boolean,
    ) {
        super(app);
    }

    onOpen(): void {
        const { contentEl } = this;
        contentEl.empty();
        contentEl.addClass('faketime-modal');
        const block = this.plugin.state.tower.find((item) => item.id === this.blockId && item.status === 'done' && item.pendingClassify);
        if (!block) {
            this.close();
            return;
        }
        this.shouldResume = this.resumeOnClose;
        const actualSec = Math.max(0.1, block.actualSec ?? 0);
        const maxMin = Math.max(0.1, ((block.endedAt ?? 0) - (block.startedAt ?? 0)) / 60000 || actualSec / 60);
        const autoMin = Math.max(0.1, Math.round(actualSec / 6) / 10);
        contentEl.createEl('h2', { text: tt('Classify urgent placeholder') });
        contentEl.createDiv({
            cls: 'faketime-modal-hint',
            text: ttf('Started {start}, ended {end}, used {duration}. Duration was calculated automatically; adjust only if needed (for example if you forgot to stop it).', {
                start: block.startedAt ? formatClock(block.startedAt) : '—',
                end: block.endedAt ? formatClock(block.endedAt) : '—',
                duration: formatShortDuration(actualSec),
            }),
        });
        this.errorEl = contentEl.createDiv({ cls: 'faketime-modal-error', attr: { role: 'alert' } });
        let category: Quadrant | 'daily' = 'q1';
        const submit = async (): Promise<void> => {
            if (this.submitting) return;
            const title = (this.titleInput?.value ?? '').trim();
            if (!title) {
                this.errorEl.setText(tt('Enter what you worked on'));
                this.titleInput?.focus();
                return;
            }
            const rawDuration = (this.durationInput?.value ?? '').trim();
            const minutes = Number(rawDuration);
            if (!rawDuration || !Number.isFinite(minutes) || minutes < 0.1 || minutes > maxMin + 0.05) {
                this.errorEl.setText(ttf('Enter a duration between 0.1 and {max} minutes', { max: maxMin.toFixed(1) }));
                this.durationInput?.focus();
                return;
            }
            this.submitting = true;
            const ok = await this.plugin.classifyUrgentBlock(this.blockId, {
                title,
                category,
                actualSec: Math.max(1, Math.round(minutes * 60)),
            });
            this.submitting = false;
            if (!ok) {
                this.errorEl.setText(tt('This block changed; nothing was updated'));
                return;
            }
            this.close();
        };
        new Setting(contentEl)
            .setName(tt('What did you work on?'))
            .addText((text) => {
                text.inputEl.placeholder = tt('Task title');
                text.inputEl.autocomplete = 'off';
                this.titleInput = text.inputEl;
                text.inputEl.addEventListener('keydown', (event) => {
                    if (event.key === 'Enter') {
                        event.preventDefault();
                        void submit();
                    }
                });
            });
        new Setting(contentEl)
            .setName(tt('Category'))
            .addDropdown((dropdown) => {
                dropdown.addOptions({
                    q1: quadrantLabel('q1'),
                    q2: quadrantLabel('q2'),
                    q3: quadrantLabel('q3'),
                    q4: quadrantLabel('q4'),
                    daily: tt('Daily'),
                });
                dropdown.setValue('q1');
                dropdown.onChange((value) => {
                    category = value === 'daily' || (QUADRANTS as string[]).includes(value) ? (value as Quadrant | 'daily') : 'q1';
                });
            });
        new Setting(contentEl)
            .setName(tt('Duration (minutes, auto-calculated)'))
            .addText((text) => {
                text.inputEl.type = 'number';
                text.inputEl.min = '0.1';
                text.inputEl.max = maxMin.toFixed(1);
                text.inputEl.step = '0.1';
                text.setValue(String(autoMin));
                this.durationInput = text.inputEl;
            });
        new Setting(contentEl)
            .addButton((button) => button.setButtonText(tt('Later')).onClick(() => this.close()))
            .addButton((button) => button.setButtonText(tt('Save classification')).setCta().onClick(() => { void submit(); }));
        this.focusTimer = window.setTimeout(() => {
            this.focusTimer = null;
            if (!this.contentEl.isConnected) return;
            this.titleInput?.focus();
        }, 50);
    }

    onClose(): void {
        if (this.focusTimer !== null) window.clearTimeout(this.focusTimer);
        this.focusTimer = null;
        this.contentEl.empty();
        if (this.shouldResume) {
            this.shouldResume = false;
            void this.plugin.resumeAfterUrgent();
        }
    }
}

/** Add, rename, retime and delete reusable preset blocks. */
export class PresetModal extends Modal {
    private listEl!: HTMLElement;
    private newTitleEl!: HTMLInputElement;
    private newMinutesEl!: HTMLInputElement;
    private newQuadrantEl!: HTMLSelectElement;
    private newWeightEl!: HTMLInputElement;
    private newAddictiveEl!: HTMLInputElement;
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
        this.newWeightEl = form.createEl('input', {
            cls: 'faketime-preset-new-weight',
            attr: { type: 'number', min: '0', max: '1', step: '0.01', value: String(this.plugin.settings.scores.q2 ?? 0.7), 'aria-label': tt('Weight (0–1)') },
        });
        const syncNewWeightBand = (): void => {
            const q = this.newQuadrantEl.value as Quadrant;
            const band = TASK_WEIGHT_BANDS[q];
            this.newWeightEl.min = String(band.min);
            this.newWeightEl.max = String(band.max);
        };
        const addictiveWrap = form.createSpan({ cls: 'faketime-preset-addictive-wrap' });
        this.newAddictiveEl = addictiveWrap.createEl('input', {
            cls: 'faketime-preset-new-addictive',
            attr: { type: 'checkbox', 'aria-label': tt('Addictive block (Q4)') },
        });
        addictiveWrap.createSpan({ cls: 'faketime-preset-addictive-label', text: tt('Addictive (Q4)') });
        const syncNewAddictive = (): void => {
            const visible = this.newQuadrantEl.value === 'q4';
            this.newAddictiveEl.toggleAttribute('disabled', !visible);
            addictiveWrap.toggleClass('is-hidden', !visible);
        };
        this.newQuadrantEl.addEventListener('change', () => {
            const q = this.newQuadrantEl.value as Quadrant;
            this.newWeightEl.value = String(this.plugin.settings.scores[q] ?? TASK_WEIGHT_BANDS[q].default);
            syncNewWeightBand();
            syncNewAddictive();
        });
        syncNewWeightBand();
        syncNewAddictive();
        const addButton = form.createEl('button', { cls: 'mod-cta', text: tt('Add preset') });
        addButton.addEventListener('click', () => { void this.addNew(); });
        for (const input of [this.newTitleEl, this.newMinutesEl, this.newWeightEl]) {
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
            const addictiveWrap = row.createSpan({ cls: 'faketime-preset-addictive-wrap' });
            const addictiveBox = addictiveWrap.createEl('input', {
                cls: 'faketime-preset-addictive',
                attr: { type: 'checkbox', 'aria-label': tt('Addictive block (Q4)') },
            });
            addictiveBox.checked = preset.addictive === true;
            addictiveWrap.createSpan({ cls: 'faketime-preset-addictive-label', text: tt('Addictive') });
            const syncRowAddictive = (): void => {
                const visible = quadrantSelect.value === 'q4';
                addictiveBox.disabled = !visible;
                addictiveWrap.toggleClass('is-hidden', !visible);
            };
            syncRowAddictive();
            const weightInput = row.createEl('input', {
                cls: 'faketime-preset-weight',
                attr: { type: 'number', min: '0', max: '1', step: '0.01', value: String(preset.weight ?? this.plugin.settings.scores[preset.quadrant] ?? 0.5), 'aria-label': tt('Weight (0–1)') },
            });
            weightInput.value = String(preset.weight ?? this.plugin.settings.scores[preset.quadrant] ?? 0.5);
            const saveChange = async (): Promise<void> => {
                const title = titleInput.value.trim();
                const minutes = Number(minutesInput.value);
                if (!title || !Number.isFinite(minutes) || minutes < 1) {
                    this.errorEl?.setText(tt('Preset needs a name and at least 1 minute'));
                    titleInput.value = preset.title;
                    minutesInput.value = String(preset.minutes);
                    return;
                }
                const rawWeight = Number(weightInput.value);
                const targetQuadrant = quadrantSelect.value as Quadrant;
                if (!weightInQuadrantBand(rawWeight, targetQuadrant)) {
                    const band = TASK_WEIGHT_BANDS[targetQuadrant];
                    this.errorEl?.setText(ttf('Weight for {quadrant} must be between {min} and {max}',
                        { quadrant: quadrantLabel(targetQuadrant), min: band.min.toFixed(2), max: band.max.toFixed(2) }));
                    weightInput.focus();
                    return;
                }
                const weight = Math.round(rawWeight * 100) / 100;
                this.errorEl?.setText('');
                await this.plugin.updatePreset(preset.id, {
                    title,
                    minutes: Math.min(1440, Math.round(minutes)),
                    quadrant: targetQuadrant,
                    weight,
                    addictive: targetQuadrant === 'q4' && addictiveBox.checked,
                });
            };
            titleInput.addEventListener('change', () => { void saveChange(); });
            minutesInput.addEventListener('change', () => { void saveChange(); });
            quadrantSelect.addEventListener('change', () => {
                const q = quadrantSelect.value as Quadrant;
                weightInput.value = String(this.plugin.settings.scores[q] ?? 0.5);
                syncRowAddictive();
                void saveChange();
            });
            weightInput.addEventListener('change', () => { void saveChange(); });
            addictiveBox.addEventListener('change', () => { void saveChange(); });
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
        const rawWeight = Number(this.newWeightEl.value);
        const quadrant = this.newQuadrantEl.value as Quadrant;
        if (!weightInQuadrantBand(rawWeight, quadrant)) {
            const band = TASK_WEIGHT_BANDS[quadrant];
            this.errorEl.setText(ttf('Weight for {quadrant} must be between {min} and {max}',
                { quadrant: quadrantLabel(quadrant), min: band.min.toFixed(2), max: band.max.toFixed(2) }));
            return;
        }
        const weight = Math.round(rawWeight * 100) / 100;
        this.adding = true;
        try {
            await this.plugin.addPreset(title, Math.min(1440, Math.round(minutes)), quadrant, weight, quadrant === 'q4' && this.newAddictiveEl.checked);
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
