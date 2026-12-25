# 0.3.11

## 中文

- **按权重排布的积极度配色**：Q1 翠绿 `#16a34a`、Q2 青绿 `#22a6a0`、Q3 暖琥珀 `#e0a33e`、日常中性灰蓝 `#8c9ba8`、Q4 暗玫瑰 `#b25b6b`；旧默认色自动迁移，设置中新增「恢复默认象限配色」（只恢复配色、保留权重）。
- **积极度混色**：混色不再把互补色做 RGB 平均（红+绿发灰），改为按 `(score − dailyScore)` 的加权积极度在「Q4 负性 → 中性 → Q1 积极」色阶上取色，越积极越鲜明。
- **工具栏归位**：「新事件 / 复制 MD / 统计 / 预设块」全部移到左上「常用操作」栏靠左排列；右上「工具」标题行显示「⚑ 预计 XX:XX 全部做完」，下方为并行关注区与混色得分条。
- **并行关注**：同一模板重复添加的并行关注视为不同任务，用汉字「一、二、三」编号，标签与主塔并行块同步显示「刚一一 / 刚一二」；页面版 3 列 × 2 行（最多 6 个），侧边栏改为单列竖排不重叠。
- **固定点阵与通道**：主塔视口右上角固定点阵只显示当前并行关注数，颜色与并行任务一致；主塔并行通道压窄一半、扩容到 6 条，不再互相覆盖；移除左侧点阵。
- **无主任务时升格并行关注**：当前没有正在跑的主任务时，点并行关注圆点或「去处理」会直接把该并行关注转为普通主任务（按剩余时长计时），不再被「需要合格主任务」拦住。
- **其他修复**：未来预留续块不再拉跨时段脊线，避免主塔上不同任务的未来块视觉重叠；暂停剩余不足 1 分钟不再生成几秒的残留预留块。

## English

- **Weight-ordered positivity palette**: Q1 emerald `#16a34a`, Q2 teal `#22a6a0`, Q3 amber `#e0a33e`, daily neutral slate `#8c9ba8`, Q4 muted rose `#b25b6b`. Old default colors migrate automatically; Settings gains "Default quadrant colors" (palette only, keeps your weights).
- **Positivity-based day color**: instead of RGB-averaging complementary colors (red + green → gray), the mixed color maps the score-weighted deviation `(score − dailyScore)` onto a diverging Q4-negative → neutral → Q1-positive scale.
- **Toolbar consolidation**: New event / Copy MD / Statistics / Presets move to the top-left Quick actions panel, left-aligned; the top-right Tools header shows the estimated-finish badge, with parallel watches and the mixed-color score bar below.
- **Parallel watches**: repeatedly adding the same template creates distinct tasks numbered with Chinese numerals 一/二/三 (also shown on the tower blocks, e.g. 刚一一 / 刚一二); 3-column × 2-row grid (max 6) on the page, single vertical column in the narrow sidebar.
- **Fixed dot rail & lanes**: fixed dots at the top-right of the tower show only currently active parallel watches in the parallel task color; half-width parallel lanes expand to 6 so bands never overlap; left dot rail removed.
- **Promote a watch when idle**: with no running main task, clicking a parallel dot or "Handle now" promotes that watch into a normal main task with its remaining time instead of being blocked by the eligible-main requirement.
- **Fixes**: future planned continuations no longer draw long connecting spines (removing visual overlap between future blocks); pause remainders under one minute no longer create tiny planned blocks.
