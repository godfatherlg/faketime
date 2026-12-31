import {
    App,
    Notice,
    PluginSettingTab,
    Setting,
    type SettingDefinitionItem,
} from 'obsidian';
import type FakeTimePlugin from '../main';
import { QUADRANTS } from './types';
import { DAILY_WEIGHT_BAND, DEFAULT_COLORS, DEFAULT_DAILY_SCORE, DEFAULT_SCORES, TASK_WEIGHT_BANDS } from './timing';
import { quadrantLabel, tt, ttf } from './i18n';
import { ImportDataModal } from './modals';

const NUMBER_LIMITS: Record<string, { min: number; max: number }> = {
    shortBreakMin: { min: 1, max: 120 },
    longBreakMin: { min: 1, max: 240 },
    breakCooldownMin: { min: 1, max: 720 },
    breakReminderMin: { min: 1, max: 240 },
    longBreakEvery: { min: 2, max: 8 },
    defaultFocusMin: { min: 1, max: 1440 },
    statsDays: { min: 1, max: 30 },
    autoFollowIntervalMin: { min: 1, max: 120 },
    notifyVolume: { min: 0, max: 100 },
    parallelIntervalMin: { min: 1, max: 240 },
    minRecordMin: { min: 0, max: 60 },
    sidebarDefaultWidth: { min: 180, max: 600 },
};

const BOOLEAN_KEYS = new Set([
    'breakCooldownEnabled',
    'breakReminderEnabled',
    'notifyOnFlash',
    'notifyOnSound',
    'autoFollowNow',
    'autoBreakAfterComplete',
    'sidebarView',
    'journalAutoSave',
    'autoStartNext',
    'parallelReminderSound',
]);

export class FakeTimeSettingTab extends PluginSettingTab {
    constructor(app: App, private readonly plugin: FakeTimePlugin) {
        super(app, plugin);
    }

    refreshTab(): void {
        this.update();
    }

    getSettingDefinitions(): SettingDefinitionItem[] {
        return [
            {
                name: tt('Why negative events are not recorded'),
                desc: tt('It is not recommended to record negative events. To encourage a positive action, show that someone in similar circumstances has done it — or that you yourself have done it before — and let what is already accomplished build momentum. To stop an unwanted action, redirect attention to another positive activity instead of tracking the unwanted one. Recording negative events only reinforces attention on them, so this plugin does not provide a separate negative-event tracker.'),
            },
            {
                type: 'group',
                heading: tt('Breaks'),
                items: [
                    {
                        name: tt('Short break minutes'),
                        control: { type: 'number', key: 'shortBreakMin', min: 1, max: 120, step: 1 },
                    },
                    {
                        name: tt('Long break minutes'),
                        control: { type: 'number', key: 'longBreakMin', min: 1, max: 240, step: 1 },
                    },
                    {
                        name: tt('Minimum work between breaks'),
                        desc: tt('Queue-spacing rule (not a live countdown): refuse a break when it would leave less than this many focus minutes on either side of an existing break in the tower sequence.'),
                        control: { type: 'toggle', key: 'breakCooldownEnabled' },
                    },
                    {
                        name: tt('Minimum focus minutes between breaks'),
                        desc: tt('Focus minutes required between two adjacent breaks in the queue.'),
                        control: {
                            type: 'number',
                            key: 'breakCooldownMin',
                            min: 1,
                            max: 720,
                            step: 1,
                            disabled: () => !this.plugin.settings.breakCooldownEnabled,
                        },
                    },
                    {
                        name: tt('Suggest breaks based on recorded work'),
                        desc: tt('All recorded focus work counts, regardless of quadrant or task. No sound or pop-up: the Short break / Long break button turns red when a break is due.'),
                        control: { type: 'toggle', key: 'breakReminderEnabled' },
                    },
                    {
                        name: tt('Minutes of work between break suggestions'),
                        desc: tt('Idle gaps of at least the short/long break minutes count as a short/long rest; shorter pauses are just task switches and keep accumulating.'),
                        control: {
                            type: 'number',
                            key: 'breakReminderMin',
                            min: 1,
                            max: 240,
                            step: 1,
                            disabled: () => !this.plugin.settings.breakReminderEnabled,
                        },
                    },
                    {
                        name: tt('Suggest a long break every N breaks'),
                        desc: tt('Every Nth break suggestion becomes a long-break suggestion (the others suggest a short break). Taking a long break restarts the cycle.'),
                        control: {
                            type: 'number',
                            key: 'longBreakEvery',
                            min: 2,
                            max: 8,
                            step: 1,
                            disabled: () => !this.plugin.settings.breakReminderEnabled,
                        },
                    },
                ],
            },
            {
                type: 'group',
                heading: tt('Focus blocks'),
                items: [
                    {
                        name: tt('Default new block minutes'),
                        control: { type: 'number', key: 'defaultFocusMin', min: 1, max: 1440, step: 1 },
                    },
                    {
                        name: tt('Auto-start the next reserved block after completing'),
                        desc: tt('On by default. Applies when you explicitly complete a block (including overtime completion): the first reserved block starts immediately. Pausing never auto-starts; reaching the time limit never auto-completes.'),
                        control: { type: 'toggle', key: 'autoStartNext' },
                    },
                ],
            },
            {
                type: 'group',
                heading: tt('Parallel watch'),
                items: [
                    {
                        name: tt('Parallel watch reminder interval (minutes)'),
                        desc: tt('Default interval for newly added watched tasks (default 10 minutes; each watched task can be changed later by double-clicking its chip or using its clock button). Q2 can hang on Q1 or Q3; Q3 can hang on Q1 only.'),
                        control: { type: 'number', key: 'parallelIntervalMin', min: 1, max: 240, step: 1 },
                    },
                    {
                        name: tt('Parallel watch reminder sound'),
                        desc: tt('Play one reminder sound at each due/repeat point using the volume and tone below. Off = flash/red reminder only.'),
                        control: { type: 'toggle', key: 'parallelReminderSound' },
                    },
                ],
            },
            {
                type: 'group',
                heading: tt('Quadrant colors'),
                items: QUADRANTS.map((quadrant) => ({
                    name: quadrantLabel(quadrant),
                    desc: tt('Choose the color for blocks in this quadrant.'),
                    render: (setting: Setting) => {
                        setting.addColorPicker((picker) => {
                            picker.setValue(this.plugin.settings.colors[quadrant]);
                            picker.onChange((value) => {
                                void this.plugin.updateSettings({
                                    colors: { ...this.plugin.settings.colors, [quadrant]: value },
                                });
                            });
                        });
                    },
                })),
            },
            {
                type: 'group',
                heading: tt('Quadrant scores'),
                items: [
                    ...QUADRANTS.map((quadrant) => {
                        const band = TASK_WEIGHT_BANDS[quadrant];
                        return {
                            name: quadrantLabel(quadrant),
                            desc: ttf('Default weight {weight} (allowed range {min}–{max}). Used as the default for new cards in this quadrant; each card may override its weight within this range.', {
                                weight: band.default.toFixed(2),
                                min: band.min.toFixed(2),
                                max: band.max.toFixed(2),
                            }),
                            render: (setting: Setting) => {
                                setting.addText((text) => {
                                    text.inputEl.type = 'number';
                                    text.inputEl.min = String(band.min);
                                    text.inputEl.max = String(band.max);
                                    text.inputEl.step = '0.01';
                                    text.setValue(String(this.plugin.settings.scores[quadrant]));
                                    text.inputEl.addEventListener('change', () => {
                                        if (!text.inputEl.value.trim()) {
                                            text.inputEl.value = String(this.plugin.settings.scores[quadrant]);
                                            return;
                                        }
                                        const num = Number(text.inputEl.value);
                                        if (!Number.isFinite(num) || num < band.min - 1e-9 || num > band.max + 1e-9) {
                                            new Notice(ttf('Weight for {quadrant} must be between {min} and {max}', {
                                                quadrant: quadrantLabel(quadrant),
                                                min: band.min.toFixed(2),
                                                max: band.max.toFixed(2),
                                            }));
                                            text.inputEl.value = String(this.plugin.settings.scores[quadrant]);
                                            return;
                                        }
                                        const next = Math.round(num * 100) / 100;
                                        text.inputEl.value = String(next);
                                        void this.plugin.updateSettings({
                                            scores: { ...this.plugin.settings.scores, [quadrant]: next },
                                        });
                                    });
                                });
                            },
                        };
                    }),
                    {
                        name: tt('Daily (fifth) weight'),
                        desc: tt('Default 0.30 in the reserved band 0.20–0.40. Used only for the daily score and standard target; Daily never enters the task color blend.'),
                        control: { type: 'number', key: 'dailyScore', min: 0.2, max: 0.4, step: 0.01 },
                    },
                ],
            },
            {
                type: 'group',
                heading: tt('Reset'),
                items: [
                    {
                        name: tt('Default quadrant colors'),
                        desc: tt('Restore only the default quadrant palette, keeping your weights.'),
                        action: () => { void this.restoreDefaultColors(); },
                    },
                    {
                        name: tt('Default quadrant colors and scores'),
                        desc: tt('Restore the default quadrant palette and 0.90 / 0.70 / 0.50 / 0.10 scores plus daily 0.30.'),
                        action: () => { void this.restoreDefaults(); },
                    },
                ],
            },
            {
                type: 'group',
                heading: tt('Statistics'),
                items: [
                    {
                        name: tt('Days shown in statistics'),
                        control: { type: 'number', key: 'statsDays', min: 1, max: 30, step: 1 },
                    },
                    {
                        name: tt('Standard height hours'),
                        desc: ttf('24h standard score = this many hours of {quadrant} at its default weight + the remaining hours of the day at the daily weight (defaults: 8h × 0.7 + 16h × 0.3 = 624 points / 10.4 equivalent hours).', { quadrant: quadrantLabel('q2') }),
                        control: { type: 'number', key: 'standardHours', min: 1, max: 24, step: 0.5 },
                    },
                ],
            },
            {
                type: 'group',
                heading: tt('Reminders'),
                items: [
                    {
                        name: tt('Show a pop-up notice and highlight the block when time is up'),
                        control: { type: 'toggle', key: 'notifyOnFlash' },
                    },
                    {
                        name: tt('Play a sound when a block reaches its planned time'),
                        control: { type: 'toggle', key: 'notifyOnSound' },
                    },
                    {
                        name: tt('Reminder sound volume'),
                        desc: tt('Applies to both reminders and the test sound.'),
                        control: {
                            type: 'slider',
                            key: 'notifyVolume',
                            min: 0,
                            max: 100,
                            step: 5,
                            displayFormat: (value) => `${Math.round(value)}%`,
                        },
                    },
                    {
                        name: tt('Reminder sound tone'),
                        control: {
                            type: 'dropdown',
                            key: 'notifyTone',
                            options: { bright: tt('Bright'), soft: tt('Soft') },
                        },
                    },
                    {
                        name: tt('Test reminder sound'),
                        desc: tt('Play the current reminder sound once.'),
                        action: () => { this.plugin.previewSound(); },
                    },
                ],
            },
            {
                type: 'group',
                heading: tt('Behavior'),
                items: [
                    {
                        name: tt('Keep the now line centered automatically'),
                        desc: tt('When off, routine changes never move your scroll position. When on, manual scrolling pauses auto-centering for one interval.'),
                        control: { type: 'toggle', key: 'autoFollowNow' },
                    },
                    {
                        name: tt('Auto-center interval (minutes)'),
                        desc: tt('Automatically re-center the now line after this many minutes without manual scrolling; use the center button to jump back immediately.'),
                        control: {
                            type: 'number',
                            key: 'autoFollowIntervalMin',
                            min: 1,
                            max: 120,
                            step: 1,
                            disabled: () => !this.plugin.settings.autoFollowNow,
                        },
                    },
                    {
                        name: tt('Timeline density'),
                        desc: tt('Vertical scale of the clock timeline (compact = 2 px/min, standard = 4, roomy = 6).'),
                        control: {
                            type: 'dropdown',
                            key: 'timelineScale',
                            options: {
                                compact: tt('Compact'),
                                standard: tt('Standard'),
                                roomy: tt('Roomy'),
                            },
                        },
                    },
                    {
                        name: tt('Timeline range'),
                        desc: tt('Around activity zooms into today\'s blocks and the next few hours; Full 24 hours shows midnight to next midnight.'),
                        control: {
                            type: 'dropdown',
                            key: 'timelineWindow',
                            options: {
                                active: tt('Around activity (recommended)'),
                                full: tt('Full 24 hours'),
                            },
                        },
                    },
                    {
                        name: tt('Ignore very short completed segments'),
                        desc: tt('Completed segments shorter than this many minutes are treated as no record and not drawn on the tower (0 = draw all).'),
                        control: { type: 'number', key: 'minRecordMin', min: 0, max: 60, step: 1 },
                    },
                    {
                        name: tt('Insert a short break automatically after completing a focus block'),
                        control: { type: 'toggle', key: 'autoBreakAfterComplete' },
                    },
                ],
            },
            {
                type: 'group',
                heading: tt('Sidebar'),
                items: [
                    {
                        name: tt('Show time tower in the right sidebar'),
                        desc: tt('Keeps a time tower view in the right sidebar. Turning it off closes only right-sidebar copies (popouts and other panes stay untouched).'),
                        control: { type: 'toggle', key: 'sidebarView' },
                    },
                    {
                        name: tt('Sidebar default width (px)'),
                        desc: tt('Click the timer icon on the time tower tab to toggle the right sidebar between this width and the previous width.'),
                        control: { type: 'number', key: 'sidebarDefaultWidth', min: 180, max: 600, step: 1 },
                    },
                    {
                        name: tt('Use current sidebar width as default'),
                        desc: tt('Set the default width to the current right sidebar width.'),
                        action: () => { void this.plugin.setSidebarWidthAsDefault(); },
                    },
                ],
            },
            {
                type: 'group',
                heading: tt('Daily note journal'),
                items: [
                    {
                        name: tt('Journal folder'),
                        desc: tt('Vault folder where daily tower notes named YYYY-MM-DD.md are saved. Leave empty for the vault root. Existing notes are never overwritten outside faketime\'s managed section.'),
                        control: { type: 'text', key: 'journalFolder', placeholder: 'faketime' },
                    },
                    {
                        name: tt('Write today\'s tower to a note'),
                        desc: tt('Create or update today\'s Markdown summary with timeline, score and quadrant backlog.'),
                        action: () => { void this.plugin.writeTodayToJournal(); },
                    },
                    {
                        name: tt('Save tower note automatically before midnight'),
                        desc: tt('Before midnight rollover clears the board, write that day\'s tower note into the journal folder.'),
                        control: { type: 'toggle', key: 'journalAutoSave' },
                    },
                ],
            },
            {
                type: 'group',
                heading: tt('Data'),
                items: [
                    {
                        name: tt('Storage and history retention'),
                        desc: tt('Everything is stored in data.json. Daily totals are kept indefinitely; block-by-block detail for entries older than the newest 400 days is trimmed to keep files small.'),
                    },
                    {
                        name: tt('Export data (copy JSON)'),
                        desc: tt('Copy a backup of settings, today\'s board and daily history to the clipboard.'),
                        action: () => {
                            void (async () => {
                                try {
                                    await navigator.clipboard.writeText(this.plugin.exportDataJson());
                                    new Notice(tt('Copied data JSON to the clipboard'));
                                } catch {
                                    new Notice(tt('Could not copy to the clipboard'));
                                }
                            })();
                        },
                    },
                    {
                        name: tt('Import data (paste JSON or choose a file)'),
                        desc: tt('Restore settings, today\'s board and daily history from a JSON backup, with Undo and a safety file.'),
                        action: () => {
                            new ImportDataModal(this.app, this.plugin).open();
                        },
                    },
                ],
            },
        ];
    }

    getControlValue(key: string): unknown {
        return (this.plugin.settings as unknown as Record<string, unknown>)[key];
    }

    async setControlValue(key: string, value: unknown): Promise<void> {
        const settings = this.plugin.settings as unknown as Record<string, unknown>;
        let next: unknown = value;
        if (BOOLEAN_KEYS.has(key)) {
            next = value === true;
        } else if (key === 'notifyTone') {
            next = value === 'soft' ? 'soft' : 'bright';
        } else if (key === 'timelineScale') {
            next = value === 'compact' || value === 'roomy' ? value : 'standard';
        } else if (key === 'doneColorMode') {
            next = value === 'quadrant' ? 'quadrant' : 'blend';
        } else if (key === 'timelineWindow') {
            next = value === 'full' ? 'full' : 'active';
        } else if (key === 'journalFolder') {
            next = typeof value === 'string' ? value.trim() : '';
        } else if (key === 'dailyScore') {
            if (value === '' || value === null || (typeof value === 'string' && !value.trim())) return;
            const num = Number(value);
            if (!Number.isFinite(num) || num < DAILY_WEIGHT_BAND.min || num > DAILY_WEIGHT_BAND.max) return;
            next = Math.round(num * 100) / 100;
        } else if (key === 'standardHours') {
            if (value === '' || value === null || (typeof value === 'string' && !value.trim())) return;
            const num = Number(value);
            // Obsidian converts cleared text to 0 before calling us; reject out-of-range rather than clamping 0 -> 1.
            if (!Number.isFinite(num) || num < 1 || num > 24) return;
            next = Math.round(num * 2) / 2;
        } else {
            const limit = NUMBER_LIMITS[key];
            if (!limit) return;
            if (value === '' || value === null || (typeof value === 'string' && !value.trim())) return;
            const num = Number(value);
            if (!Number.isFinite(num) || num < limit.min || num > limit.max) return;
            next = Math.round(num);
        }
        if (settings[key] === next) return;
        await this.plugin.updateSettings({ [key]: next });
        if (key === 'breakCooldownEnabled' || key === 'breakReminderEnabled' || key === 'autoFollowNow') this.refreshDomState();
    }

    private async restoreDefaultColors(): Promise<void> {
        await this.plugin.updateSettings({ colors: { ...DEFAULT_COLORS } });
        new Notice(tt('Default colors restored'));
        this.refreshTab();
    }

    private async restoreDefaults(): Promise<void> {
        await this.plugin.updateSettings({
            colors: { ...DEFAULT_COLORS },
            scores: { ...DEFAULT_SCORES },
            dailyScore: DEFAULT_DAILY_SCORE,
        });
        new Notice(tt('Default colors and scores restored'));
        this.refreshTab();
    }
}
