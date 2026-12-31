# 0.3.22

## 中文

- **移除「成瘾」整套机制**：删除成瘾开关、标签、强行打断与并行豁免，旧数据里的 `addictive` 字段加载时静默剥离（保留块与历史）；Q4 不再有打断 Q1/Q2/Q3 的通道。设置面板顶部新增「为什么不记录负性事件」的说明。
- **新增「待办清单」**：在「回到现在」下方加同宽按钮，点开覆盖主塔区域，随手记录临时想法与规划；每条前面是方框，勾选只加删除线不删除、可再次取消；未完成按写入先后排在上面、带删除线的已完成排在下面；新增行无按钮、整行输入；与主塔一起每日清空。
- **侧边栏分区互不干扰**：左键加预设只刷新底部预备区，主塔 DOM 完全不动；底部区域滚动离开顶部 5 分钟后自动回位（并行任务显示在最上面），再次滚动重新计时。
- **设置说明**：强调不建议记录负性事件，应以「条件相仿的人做到了 / 自己曾经做到过」强化积极行动，避免的事则转移注意力到另一件积极的事。

## English

- **Removed the entire "addictive" mechanism**: no more addictive toggle, badge, force-interrupt or parallel exemption; legacy `addictive` fields are silently stripped on load (blocks and history preserved), and Q4 no longer interrupts Q1/Q2/Q3. Added a "Why negative events are not recorded" note at the top of settings.
- **New To-do list overlay**: a same-width button below "Back to now" opens an overlay covering the tower area for temporary notes and planning; each item has a checkbox that toggles a strikethrough instead of deleting; unfinished items appear above in written order and completed (struck-through) items below; the new-entry row is a plain full-width input with no extra button, and the list resets daily with the tower.
- **Independent sidebar sections**: left-clicking a preset refreshes only the bottom reserve area so the tower DOM never moves; after 5 minutes of scrolled idle time the bottom section returns to the top (where parallel tasks are shown), with user scrolling restarting the timer.
- **Guidance note**: recording negative events is discouraged — reinforce positive action by showing that someone in similar circumstances or your past self has done it, and redirect attention to another positive activity instead of tracking what to avoid.
