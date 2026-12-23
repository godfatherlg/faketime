import {
    App,
    Notice,
    PluginSettingTab,
    Setting,
    type SettingDefinitionItem,
} from 'obsidian';
import type FakeTimePlugin from '../main';
import { QUADRANTS } from './types';
import { DEFAULT_COLORS, DEFAULT_SCORES } from './timing';
import { quadrantLabel, tt, ttf } from './i18n';
import { ImportDataModal } from './modals';

const NUMBER_LIMITS: Record<string, { min: number; max: number }> = {
    shortBreakMin: { min: 1, max: 120 },
    longBreakMin: { min: 1, max: 240 },
    breakCooldownMin: { min: 1, max: 720 },
    defaultFocusMin: { min: 1, max: 1440 },
    statsDays: { min: 1, max: 30 },
    autoFollowIntervalMin: { min: 1, max: 120 },
    notifyVolume: { min: 0, max: 100 },
};

const BOOLEAN_KEYS = new Set([
    'breakCooldownEnabled',
    'notifyOnFlash',
    'notifyOnSound',
    'autoFollowNow',
    'autoBreakAfterComplete',
    'sidebarView',
    'journalAutoSave',
    'showPlannedTimes',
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
                items: QUADRANTS.map((quadrant) => ({
                    name: quadrantLabel(quadrant),
                    desc: quadrant === 'q2'
                        ? tt('Score is multiplied by actual focus minutes to get meaningful minutes and weights the blend. Setting Important, not urgent to 0 disables the standard-height target and streak.')
                        : tt('Score is multiplied by actual focus minutes to get meaningful minutes; it also weights the blended color of finished blocks.'),
                    render: (setting: Setting) => {
                        setting.addText((text) => {
                            text.inputEl.type = 'number';
                            text.inputEl.min = '0';
                            text.inputEl.max = '5';
                            text.inputEl.step = '0.05';
                            text.setValue(String(this.plugin.settings.scores[quadrant]));
                            text.inputEl.addEventListener('change', () => {
                                if (!text.inputEl.value.trim()) {
                                    text.inputEl.value = String(this.plugin.settings.scores[quadrant]);
                                    return;
                                }
                                const num = Number(text.inputEl.value);
                                if (!Number.isFinite(num) || num < 0 || num > 5) {
                                    new Notice(tt('Score must be a number between 0 and 5'));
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
                })),
            },
            {
                type: 'group',
                heading: tt('Reset'),
                items: [
                    {
                        name: tt('Default quadrant colors and scores'),
                        desc: tt('Restore the original quadrant palette and 1.0 / 0.9 / 0.4 / 0.1 scores.'),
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
                        desc: ttf('Standard height = this many hours of {quadrant} (its quadrant score × minutes).', { quadrant: quadrantLabel('q2') }),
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
                        name: tt('Show estimated times on reserved blocks'),
                        desc: tt('When enabled, every not-yet-done reserved block on the tower shows its estimated start–end clock times next to its title (with live updates while the clock runs). Off by default.'),
                        control: { type: 'toggle', key: 'showPlannedTimes' },
                    },
                    {
                        name: tt('Color of finished blocks'),
                        desc: tt('Choose whether finished tower blocks all take the daily blended color, or keep their quadrant color. The score pill and meter always show the daily blend.'),
                        control: {
                            type: 'dropdown',
                            key: 'doneColorMode',
                            options: {
                                blend: tt('Daily blend'),
                                quadrant: tt('By quadrant color'),
                            },
                        },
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
        if (key === 'breakCooldownEnabled' || key === 'autoFollowNow') this.refreshDomState();
    }

    private async restoreDefaults(): Promise<void> {
        await this.plugin.updateSettings({
            colors: { ...DEFAULT_COLORS },
            scores: { ...DEFAULT_SCORES },
        });
        new Notice(tt('Default colors and scores restored'));
        this.refreshTab();
    }
}
