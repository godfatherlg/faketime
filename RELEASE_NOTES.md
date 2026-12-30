# 0.3.21

## 中文

- **任务条颜色严格按显示权重**：`weightTintColor` 去掉象限微调与自定义底色混合，同一权重数字在任何象限都显示同一颜色；悬浮提示中的得分贡献也统一改用 `effectiveBlockWeight`，与显示的权重数字一致。
- **同名/续段编号修复**：「再规划时间」续段继承原块的 `presetSeries` / `seriesOrder` / `continuationOf`，不再掉出系列导致撞名；`compactPresetSeries` 同步修正主块与续段的 `seriesOrder`，并自动修复历史遗留的无系列字段块。
- **分钟数弹窗默认填好**：超时「完成/暂停」确认框、「再规划时间」的已结束与接下来分钟数、预设「临时分钟数」都实际预填默认值（如抽烟 7 分钟），需要时用户自行改为实际时间。
- **侧边栏底部滚动保持**：左键点预设加入预备区时保持底部区域滚动位置不回顶；右键执行（或点「开始」）时再回到顶部。

## English

- **Block color strictly follows the displayed weight**: `weightTintColor` no longer adds a quadrant nudge or blends a custom quadrant hue, so the same weight number always maps to the same color; tooltip score contributions now use `effectiveBlockWeight` too, matching the displayed weight.
- **Same-name / continuation numbering fixes**: "Plan more time" continuations inherit `presetSeries` / `seriesOrder` / `continuationOf` instead of leaving their numbered series; `compactPresetSeries` normalizes `seriesOrder` for primaries and continuations and repairs legacy blocks missing series fields.
- **Prefilled minutes in modals**: overtime complete/pause confirmation, both minute fields in "Plan more time", and preset temporary minutes are now truly prefilled with their defaults (e.g. 7 min for a 7-min preset) and remain editable.
- **Sidebar bottom scroll preservation**: left-clicking a preset to add to the reserve area keeps the bottom section's scroll position; executing (right-click start / Start button) still returns it to the top.
