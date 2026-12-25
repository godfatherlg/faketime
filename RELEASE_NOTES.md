# 0.3.10

## 中文

- **全新页面版式**：主塔从页面顶端开始，把页面一分为二；左侧「常用操作 + 重要且紧急 + 紧急不重要」，右侧「工具 + 重要不紧急 + 不重要不紧急」，左右顶块与象限严格对齐，主塔上方只保留当前进行框。
- **对称与留白**：主塔左右边距 92px 对称、刻度清晰；日常块只画在「现在」以下且与普通块同宽；「回到现在」把现在定在视口 90% 处，主要展示未来安排。
- **时间胶囊优先**：所有时间统一为大号胶囊（进行中：已用/总时长；已完成：实际用时；未做：预计时段）；空间够时显示块名，窄侧边栏中块名写在时间胶囊下方并左对齐，小块只留时间、极薄块不显示文字，块名可悬停查看。
- **侧边栏**：首次打开默认宽度 286.5px，单列全宽竖排（当前状态 → 大主塔 → 快捷操作 → 四个象限），主塔默认块按页面比例缩放；象限列表可滚动，底部预留空白，滚到底不会被 Obsidian 原生状态栏遮挡；不再累积重复侧边栏标签。
- **交互优化**：右上工具区含横向混色分条与预计全部完成牌子；紧急占位改为右侧圆角方按钮；撤销/上下选择/回到现在收在主塔右侧中部悬浮条；常用操作加入 +5m、去掉重复撤销。
- **短碎片与跨日**：短于 `minRecordMin` 的碎片并入时间上紧邻的任务（含并行任务），不再出现孤立窄条；并行关注未全部完成前不会跨零点刷新。

## English

- **New page layout**: the main tower starts at the very top and divides the page in two — Quick actions / Q1 / Q3 on the left, Tools / Q2 / Q4 on the right. Top panels and quadrants align across columns, and only the running-block box sits above the tower.
- **Symmetry and whitespace**: symmetric 92px tower gutters, clear hour labels, daily blocks only below "now" and the same width as task blocks; "Back to now" places now at 90% of the viewport so the future fills the view.
- **Time-first capsules**: all times use one large pill style (running: elapsed/total; done: actual duration; planned: estimated range). Titles show when space allows; in the narrow sidebar the title sits below the capsule, left-aligned. Small blocks keep only the time pill, thin slabs show no text, and full titles are available on hover.
- **Sidebar**: defaults to 286.5px on first open, single full-width column (current status → tall tower → quick actions → four quadrants in order), with proportionally scaled tower geometry. Quadrant lists scroll, and a real bottom spacer keeps the last card clear of Obsidian's native status bar when scrolled to the bottom; duplicate sidebar leaves are no longer created.
- **Interaction polish**: horizontal mixed-color bar and estimated-finish badge in the top-right Tools panel; square rounded Urgent button on the right of Quick actions; Undo / previous / next / Back to now in a floating rail at the middle-right of the tower; +5m added to Quick actions and duplicate Undo removed.
- **Fragments and midnight**: sub-`minRecordMin` fragments merge into the temporally adjacent task (including parallel tasks), eliminating isolated narrow slivers; midnight rollover now waits until all parallel watches are finished.
