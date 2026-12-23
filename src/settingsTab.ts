import {
    App,
    Notice,
    PluginSettingTab,
    type SettingDefinitionItem,
} from 'obsidian';
import type FakeTimePlugin from '../main';
import { QUADRANTS } from './types';
import { DEFAULT_COLORS, DEFAULT_SCORES } from './timing';
import { quadrantLabel, tt } from './i18n';
import { ImportDataModal } from './modals';

const NUMBER_LIMITS: Record<string, { min: number; max: number; decimals: number }> = {
    shortBreakMin: { min: 1, max: 120, decimals: 0 },
    longBreakMin: { min: 1, max: 240, decimals: 0 },
    breakCooldownMin: { min: 1, max: 720, decimals: 0 },
    defaultFocusMin: { min: 1, max: 1440, decimals: 0 },
    statsDays: { min: 1, max: 30, decimals: 0 },
    standardHours: { min: 1, max: 24, decimals: 2 },
    score: { min: 0, max: 5, decimals: 2 },
    autoFollowIntervalMin: { min: 1, max: 120, decimals: 0 },
    notifyVolume: { min: 0, max: 100, decimals: 0 },
};

const BOOLEAN_KEYS = new Set([
    'breakCooldownEnabled',
    'notifyOnFlash',
    'notifyOnSound',
    'autoFollowNow',
    'autoBreakAfterComplete',
    'sidebarView',
]);

export class FakeTimeSettingTab extends PluginSettingTab {
    constructor(app: App, private readonly plugin: FakeTimePlugin) {
        super(app, plugin);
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
                        desc: tt('When on, inserting a break is refused if it leaves less than this much work between two breaks. Off by default so breaks can be inserted freely.'),
                        control: { type: 'toggle', key: 'breakCooldownEnabled' },
                    },
                    {
                        name: tt('Minimum gap minutes between breaks'),
                        desc: tt('Minutes of work required between two breaks.'),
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
                    desc: tt('Score is multiplied by actual focus minutes to get meaningful minutes; it also weights the blended color of finished blocks.'),
                    render: (setting: { addColorPicker: (cb: (picker: { setValue: (value: string) => unknown; onChange: (cb: (value: string) => void) => unknown }) => unknown) => unknown }) => {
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
                    desc: tt('Score is multiplied by actual focus minutes to get meaningful minutes; it also weights the blended color of finished blocks.'),
                    render: (setting: { addText: (cb: (text: { inputEl: HTMLInputElement; setValue: (value: string) => unknown; onChange: (cb: (value: string) => void) => unknown }) => unknown) => unknown }) => {
                        setting.addText((text) => {
                            text.inputEl.type = 'number';
                            text.inputEl.min = '0';
                            text.inputEl.max = '5';
                            text.inputEl.step = '0.05';
                            text.setValue(String(this.plugin.settings.scores[quadrant]));
                            text.onChange((value) => {
                                const num = Number(value);
                                if (!Number.isFinite(num)) return;
                                const next = Math.round(Math.min(5, Math.max(0, num)) * 100) / 100;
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
                        name: tt('Restore default colors and scores'),
                        render: (setting: { addButton: (cb: (button: { setButtonText: (text: string) => { onClick: (cb: () => void) => unknown } }) => unknown) => unknown }) => {
                            setting.addButton((button) => {
                                button.setButtonText(tt('Restore'))
                                    .onClick(() => {
                                        void this.restoreDefaults();
                                    });
                            });
                        },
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
                        desc: tt('Standard height = this many hours of important-not-urgent work (its quadrant score × minutes).'),
                        control: { type: 'number', key: 'standardHours', min: 1, max: 24, step: 0.5 },
                    },
                ],
            },
            {
                type: 'group',
                heading: tt('Reminders'),
                items: [
                    {
                        name: tt('Flash a notice when a block reaches its planned time'),
                        control: { type: 'toggle', key: 'notifyOnFlash' },
                    },
                    {
                        name: tt('Play a sound when a block reaches its planned time'),
                        control: { type: 'toggle', key: 'notifyOnSound' },
                    },
                    {
                        name: tt('Reminder sound volume'),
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
                        name: tt('Keep the now line centred automatically'),
                        desc: tt('When off, the tower stays where you scrolled; use the centre-on-now button to jump back.'),
                        control: { type: 'toggle', key: 'autoFollowNow' },
                    },
                    {
                        name: tt('Auto-centre interval (minutes)'),
                        desc: tt('Automatically re-centre the now line at most once every this many minutes; starting/stopping a block still centres immediately.'),
                        control: { type: 'number', key: 'autoFollowIntervalMin', min: 1, max: 120, step: 1 },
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
                        desc: tt('Keeps a time tower view in the right sidebar. Turning it off closes the sidebar copy; the main tab still opens normally.'),
                        control: { type: 'toggle', key: 'sidebarView' },
                    },
                ],
            },
            {
                type: 'group',
                heading: tt('Data'),
                items: [
                    {
                        name: tt('Data'),
                        desc: tt('Everything is stored in this plugin\'s own data.json inside your vault. Daily history is kept automatically.'),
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
                        name: tt('Import data (paste JSON)'),
                        desc: tt('Restore settings, today\'s board and daily history from a JSON backup.'),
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
        } else if (key === 'score') {
            const num = Number(value);
            if (!Number.isFinite(num)) return;
            const limit = NUMBER_LIMITS.score;
            next = Math.round(Math.min(limit.max, Math.max(limit.min, num)) * 100) / 100;
        } else if (key === 'standardHours') {
            const num = Number(value);
            if (!Number.isFinite(num)) return;
            const limit = NUMBER_LIMITS.standardHours;
            next = Math.round(Math.min(limit.max, Math.max(limit.min, num)) * 100) / 100;
        } else {
            const limit = NUMBER_LIMITS[key];
            if (!limit) return;
            const num = Number(value);
            if (!Number.isFinite(num)) return;
            next = Math.round(Math.min(limit.max, Math.max(limit.min, num)));
        }
        if (settings[key] === next) return;
        settings[key] = next;
        await this.plugin.updateSettings({ [key]: next });
        if (key === 'breakCooldownEnabled') this.update();
    }

    private async restoreDefaults(): Promise<void> {
        await this.plugin.updateSettings({
            colors: { ...DEFAULT_COLORS },
            scores: { ...DEFAULT_SCORES },
        });
        new Notice(tt('Default colors and scores restored'));
        this.update();
    }
}
