# 0.3.14

## 中文

- **全局积极度色带**：四象限不再各自从浅扫到深，改为一条全局有序的 ColorBrewer 积极度谱系（蓝 → 灰白 → 紫 → 橙 → 红），档位由 `权重 − 0.3 + 0.02 × 象限等级` 决定；象限内权重连续平滑，共用临界点（0.8 / 0.6 / 0.4 / 0.2）上上级象限的最低档始终比下级象限的最高档略积极一点，不再出现颜色倒挂。
- **连续段不误判打断**：同一条链里相隔很短的「已完成 + 正在运行」续段合并为一段再判断是否打断，不因自己前后衔接而画出左侧续做沟渠；被忽略的极短窄条也不计入段数或打断。
- **短碎片归属与日常空白对齐**：不足「最短记录分钟」的极短碎片优先并入**前面**的任务（只有前面 2 分钟内没有紧邻任务时才并入后面），新开任务开头不再凭多多一块时间；日常空白与链条渲染使用同一套占用区间，孤立短块不再挖出白色细带，被任务吸收的碎片也不会被日常灰盖住。

## English

- **Global positivity spectrum**: quadrants no longer each sweep light→dark independently; all blocks sample one ordered ColorBrewer spectrum (blue → gray-white → purple → orange → red) at `weight − 0.3 + 0.02 × quadrant rank`. Weight changes stay smooth inside a band, and at every shared boundary (0.8 / 0.6 / 0.4 / 0.2) the higher quadrant's lowest shade is strictly slightly more positive than the lower quadrant's highest shade — no inversions.
- **Continuous runs are not interruptions**: short-gap segments of the same chain (a done block followed by its running continuation) merge into one run before deciding whether the task is interrupted, so a continuing task no longer draws a left channel; ignored narrow fragments never count toward runs or interruptions either.
- **Fragment ownership and daily gaps**: sub-threshold fragments join the **earlier** adjacent task (falling back to the later one only when no earlier task is within 2 minutes), so a newly started task never appears to have extra time prepended. Daily bricks and task chains share one occupied-interval calculation, removing both white holes from isolated short blocks and gray overlap over absorbed fragments.
