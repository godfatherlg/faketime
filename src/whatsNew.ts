import { App, Modal, Setting } from 'obsidian';
import { isChinese, tt, ttf } from './i18n';
import { WHATS_NEW_EN } from './whatsNew.en';
import { WHATS_NEW_ZH_CN } from './whatsNew.zh-CN';

/**
 * What changed in the release the user just updated to.
 *
 * The notes live inside the plugin so the dialog works offline and the app
 * never needs network access. English and Chinese entries are kept in their
 * own files (whatsNew.en.ts / whatsNew.zh-CN.ts) and selected by the current
 * Obsidian language. Keep WHATS_NEW_VERSION in sync with manifest.json and
 * RELEASE_NOTES(.zh-CN).md whenever a release is cut.
 */
export const WHATS_NEW_VERSION = '0.3.11';

export class WhatsNewModal extends Modal {
    constructor(app: App, private readonly version: string) {
        super(app);
    }

    onOpen(): void {
        const { contentEl } = this;
        contentEl.empty();
        contentEl.addClass('faketime-whats-new');
        contentEl.createEl('h2', { text: ttf('What\'s new in {version}', { version: this.version }) });

        const entries = isChinese() ? WHATS_NEW_ZH_CN : WHATS_NEW_EN;
        const list = contentEl.createEl('ul');
        list.addClass('faketime-whats-new-list');
        for (const entry of entries) {
            list.createEl('li', { text: entry });
        }

        new Setting(contentEl)
            .addButton((button) => button
                .setButtonText(tt('See the release notes'))
                .onClick(() => {
                    window.open(
                        `https://github.com/godfatherlg/faketime/releases/tag/${this.version}`,
                        '_blank',
                    );
                }))
            .addButton((button) => button
                .setButtonText(tt('Close'))
                .setCta()
                .onClick(() => this.close()));
    }

    onClose(): void {
        this.contentEl.empty();
    }
}
