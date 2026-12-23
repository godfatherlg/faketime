# 0.1.0

First release of faketime: a building-block day planner for Obsidian.

中文：

- 主塔从下往上记录今天真实做过的时间块，现在是真实时钟时间轴（整点刻度 + 现在线居中），顶部有上一块/下一块预留跳转与回到现在；矮块会自动切换紧凑样式避免文字重叠。
- 四个象限（重要且紧急 / 重要不紧急 / 紧急不重要 / 不重要不紧急）像树枝一样排在主塔两侧，待做块通过虚线连到主塔；预设块归属象限并显示在该象限右侧小积木架。
- 支持插入短休 / 长休（冷却未到时按钮变灰并提示还差多久）、暂停与切换到急事（无论点暂停还是开始新事件/预设，已做部分留在主塔，未做完部分默认放到主塔预留第一位并带整块阴影、保留原象限色，方便继续做完；可点「放回」或拖回象限）、拖动排序与插入指示线、完成后可选自动短休。
- 每个象限有颜色和分值；完成块按“分钟 × 分值”混合成当天颜色，并用作顶部得分与右下角状态标签背景；统计页用近 7 天柱状图展示每天的有意义时间，标准高度默认按 8 小时重要不紧急事项计算（可在设置改小时数），显示连续达标天数与达标参考线。
- 到点提醒可选快闪与响铃（音量、音色可调并支持试听）；超时后变红脉冲并提供「完成当前 / 再给 5 分钟 / 排到后面」快捷操作；新事件弹窗支持「添加并现在做」；自动居中默认最多每 5 分钟一次，可关闭或改间隔。
- 删除待做块/预设可撤销；触屏可点选块后在详情栏操作；时间轴密度可选紧凑/标准/宽松，每 2 小时加粗线、每 30 分钟小刻度；统计页含连续达标、四象限占比条，点击柱子可展开当天明细；设置里可导出/导入 JSON 数据备份；支持导出今日 Markdown 待办到剪贴板；右侧边栏可常驻同一视图并自适应宽度。

## English

- The main tower stacks the time blocks you actually did from bottom to top on a real clock timeline (hour marks, centred now line), with previous/next reserved-block jumps and a centre-on-now button; short blocks switch to compact styles so text never overlaps.
- Four quadrants (important+urgent, important+not urgent, urgent+not important, neither) sit on both sides of the tower like branches, with dashed lines linking to the trunk; presets belong to a quadrant and show as a small shelf of blocks on its right.
- Short/long break insertion (buttons grey out with a countdown hint while cooldown is not met), pause and jump to urgent work (whether via Pause or starting another event/preset, the unfinished remainder stays first in the tower queue with a full-background shadow and its original quadrant color; return it to a quadrant manually if desired), drag reordering with an insertion line, and an optional auto short break after completing a focus block.
- Each quadrant has a color and a score; finished blocks are blended by minutes × score into the day's color used for the score pill and status tag; the stats view charts the last 7 days of meaningful time with a configurable standard height based on 8 hours of important-not-urgent work, a standard reference line, and consecutive-day achievement stats.
- Optional flash and sound reminders (volume, tone and preview); overtime pulse with quick actions Complete / give 5 more minutes / move to later; Add & start now in the new-event dialog; auto re-centering at most every 5 minutes by default (configurable/off); Undo for deleted pending blocks/presets; pinned action buttons after tapping a block for touch; selectable timeline density with 2-hour major lines and half-hour ticks; achievement & quadrant-mix stats with clickable day detail; JSON export/import backup in settings; Export MD to clipboard; optional right-sidebar view of the same responsive view.
