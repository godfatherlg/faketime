import { App, Modal, Setting } from 'obsidian';
import { isChinese, tt, ttf } from './i18n';

/**
 * What changed in the release the user just updated to.
 *
 * The notes live inside the plugin so the dialog works offline and the app
 * never needs network access. Only the current release is listed; the dialog
 * shows once after an update. Keep WHATS_NEW_VERSION and WHATS_NEW in sync
 * with manifest.json and RELEASE_NOTES.md whenever a release is cut.
 */
export const WHATS_NEW_VERSION = '0.1.1';

interface WhatsNewEntry {
    en: string;
    zh: string;
}

const WHATS_NEW: WhatsNewEntry[] = [
    {
        en: 'Plugin description updated for the community directory (removed the redundant product name). No feature changes.',
        zh: '为社区目录审核更新了插件描述（移除多余的产品名称），功能无变化。',
    },
    {
        en: 'The main view shows today as a building-block tower: completed blocks stack from the bottom, the running block grows above them, and reserved future blocks float on top with a finish flag that updates live.',
        zh: '主界面把今天画成一座积木塔：已完成块从下往上摞，当前块在其上生长，预留的未来块浮在上方，顶部小旗实时显示预计全部做完的时间。',
    },
    {
        en: 'The main tower is now a real clock timeline from bottom to top, with selectable density (compact / standard / roomy), stronger 2-hour lines and half-hour ticks. A running block gets a soft progress glow; when overtime it pulses red and offers quick actions: Complete, give 5 more minutes, or move to later. The new-event dialog also has an Add & start now button.',
        zh: '主塔是从下往上的真实时钟时间轴，可选时间密度（紧凑/标准/宽松），每 2 小时加粗线、每 30 分钟小刻度；运行块进度带柔光，超时后变红脉冲并出现「完成当前 / 再给 5 分钟 / 排到后面」快捷按钮；新事件弹窗新增「添加并现在做」。',
    },
    {
        en: 'Presets belong to a quadrant and show as a small block shelf on the right side inside that quadrant: click to add one, or drag it onto the tower to reserve it. Short and long breaks stay as mini blocks in the header palette.',
        zh: '预设块现在归属到象限，并显示在对应象限右侧的小积木架上：点一下直接加入该象限，或拖到主塔预留。短休与长休继续放在顶部托盘的小块里。',
    },
    {
        en: 'Pausing keeps the time already spent on the tower and returns the remainder to "Important & urgent" with a full-background shade showing how much is already done.',
        zh: '暂停时，已经做过的时间留在主塔上，剩余块用整块背景阴影表示已经做过的比例，并回到「重要且紧急」象限。',
    },
    {
        en: 'Completed blocks blend into one daily color weighted by minutes × quadrant score; that color fills the header score pill and the bottom-right status tag. Midnight archives the day and clears the whole board. The optional right-sidebar view has its own setting, and "back to tower" always opens the full main page.',
        zh: '已完成块按「分钟 × 象限分值」混合成当天的统一颜色，并用作顶部得分标签与右下角状态标签的背景；过零点自动归档并清空当天整块面板。侧边栏常驻视图有独立设置，「回到主塔」始终打开完整主页面。',
    },
    {
        en: 'Reminders: when a block reaches its planned time you can get a flashing notice and an optional sound; focus blocks can optionally auto-insert a short break when completed. When the break cooldown is on and not yet met, the break buttons grey out and the tooltip/notice says how many work minutes are still needed.',
        zh: '到点提醒：块到达预计时长时可选择快闪提示与可选提示音；完成专注块后可选自动插入短休。开启休息间隔且未达标时，短休/长休按钮会变灰，悬停或点击会提示还差多少分钟工作。',
    },
    {
        en: 'The height meter and statistics reference line use your own standard hours of important-not-urgent work (default 8h × q2 score = 432). Clicking a day bar opens its block detail; statistics also show consecutive days meeting the standard, met days in the last N days and a quadrant-mix stacked bar. Settings → Data can export a JSON backup to the clipboard or import one back; the header keeps Export MD for today\'s to-do list.',
        zh: '高度计与统计标准线按你设置的「重要不紧急」小时数计算（默认 8 小时 × 重要不紧急分值 = 432 分）。统计页点击某天柱子或日期可展开当天明细，并显示连续达标、近 N 天达标与四象限占比条；设置 → 数据可导出/导入 JSON 备份；顶部保留「导出 MD」复制今日待办。',
    },
    {
        en: 'Automatic re-centering now happens at most once every 5 minutes by default (configurable in Behavior) while start/pause still centres immediately. Reminder sound has volume, tone and a preview action; deleting a pending block or preset offers Undo; tapping a reserved block pins its action buttons below the title for touch devices; overnight hour labels show +1 / -1.',
        zh: '自动回中默认改为最多每 5 分钟一次（设置 → 行为可改间隔），开始/暂停仍立即居中。提示音支持音量、音色与试听；删除待做块或预设的提示条带「撤销」；点选预留块后详情栏固定显示操作按钮，触屏也能用；跨天小时刻度标注 +1 / -1。',
    },
    {
        en: 'Pausing and switching tasks respect focus: whether you press Pause or start another event/preset/reserved block, the unfinished remainder now stays first in the tower queue (with the done-time shadow and its original quadrant color) instead of being dropped back to the Important & urgent quadrant. Use the reserved block\'s Return button or drag it to a quadrant if you want it back there.',
        zh: '暂停与切换更护专注：无论点「暂停」还是开始新事件/预设/预留块，未做完的部分默认留在主塔预留第一位（带已做比例阴影、保留原象限色），不再丢回「重要且紧急」框；确实想放回象限时，可点预留块的「↩ 放回」或拖回任意象限。',
    },
];

export class WhatsNewModal extends Modal {
    constructor(app: App, private readonly version: string) {
        super(app);
    }

    onOpen(): void {
        const { contentEl } = this;
        contentEl.empty();
        contentEl.addClass('faketime-whats-new');
        contentEl.createEl('h2', { text: ttf('What\'s new in {version}', { version: this.version }) });

        const chinese = isChinese();
        const list = contentEl.createEl('ul');
        list.addClass('faketime-whats-new-list');
        for (const entry of WHATS_NEW) {
            list.createEl('li', { text: chinese ? entry.zh : entry.en });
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
