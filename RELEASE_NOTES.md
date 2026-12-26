# 0.3.12

## 中文

- **全新积极度配色**：Q1 亮玫红 `#ff3d81`、Q2 珊瑚橙 `#f08a5d`、Q3 灰紫 `#a584a0`、日常中性灰蓝 `#798796`、Q4 深海蓝 `#1d3557`；不再使用绿色或太阳金，旧默认色自动迁移，设置中可一键恢复默认象限配色。
- **权重决定颜色深浅**：颜色从暗灰蓝 `#3a4454` 向象限原色混合，并按象限权重带宽归一化——同象限内自定义权重改变也会明显改变深浅；塔块、预设小块、拖块、并行关注块与固定点阵的左边条全部统一。
- **混色严格反映状态**：在 OKLab 感知均匀空间沿「Q4 → 日常 → Q3 → Q2 → Q1」色阶插值，越积极越鲜明；Q4 负向拉力放大 9 倍，做 Q4 会显著把 Q1 的鲜艳度压暗，互补色不再发灰或串出没做过的色相。休息与空白同为 0.3 权重、同为 42% 浓度。
- **工具栏归位**：「新事件 / 复制 MD / 统计 / 预设块」全部移到左上「常用操作」靠左排列；右上「工具」标题行显示「⚑ 预计 XX:XX 全部做完」，下方为并行关注区与混色得分条。
- **并行关注**：同一模板重复添加视为不同任务，用汉字「一、二、三」编号并同步到主塔块（如「刚一一 / 刚一二」）；页面版 3 列 × 2 行（最多 6 个），侧边栏单列竖排不重叠；主塔右侧并行通道压窄一半、扩容到 6 条；固定点阵只显示当前并行关注，颜色与并行任务一致。
- **无主任务时升格并行关注**：没有正在跑的主任务时，点并行关注圆点或「去处理」直接把该关注升格为普通主任务（按剩余时长计时）。
- **暂停续做沟渠**：带 planned 续块的暂停任务保留一条左侧连续沟渠，穿过中间任务连到上方剩余块，一眼看出「还要继续完成」；普通未来预留块仍为独立齿块不互相重叠。
- **细节修复**：侧边栏日常砖宽度与主塔任务块实时同步；链条颜色按块状态计算，不读旧 DOM 样式；暂停剩余不足 1 分钟不再生成几秒的残留预留块。

## English

- **New positivity palette**: Q1 vivid rose `#ff3d81`, Q2 coral `#f08a5d`, Q3 muted plum `#a584a0`, daily neutral slate `#798796`, Q4 deep navy `#1d3557` — no green or sun gold; old default palettes migrate automatically, and Settings offers a one-click reset.
- **Weight-driven color depth**: every block color mixes from dark muted slate `#3a4454` toward its quadrant color, normalized within that quadrant's weight band so custom weight edits visibly change the shade. Tower blocks, preset pills, pool cards, watch chips and fixed dots share the same left-accent rule.
- **Monotonic day-color mixing**: computed in OKLab along the score-ordered stops (Q4 → daily → Q3 → Q2 → Q1), so more positive work always looks more vivid; Q4's negative pull is amplified 9× to visibly dim Q1, and no spurious hues appear from complementary mixes. Breaks and daily time share the same 0.3 weight and 42% fill strength.
- **Toolbar consolidation**: New event / Copy MD / Statistics / Presets move to the top-left Quick actions panel; the Tools header shows the estimated-finish badge, with parallel watches and the mixed-color score bar below.
- **Parallel watches**: repeated templates are distinct tasks numbered 一/二/三 (also on tower blocks); 3×2 grid (max 6) on the page, single vertical column in the narrow sidebar; half-width parallel lanes expand to 6; fixed dot rail shows only active watches in their task color.
- **Promote a watch when idle**: with no running main task, clicking a parallel dot or "Handle now" promotes the watch into a normal main task with its remaining time.
- **Continuation channel**: paused tasks with a planned remainder keep a continuous left channel across intervening tasks up to their remaining block, while unrelated future planned blocks stay standalone.
- **Fixes**: sidebar daily bricks stay width-synced with task blocks; chain colors derive from block state instead of stale DOM styles; sub-minute pause remainders no longer create tiny planned blocks.
