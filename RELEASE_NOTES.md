# 0.3.19

## 中文

- **修复侧边栏点击预设后视图跳动**：移除 0.3.18 新增的活动页签变化强制重绘，并在重绘时保存/恢复窄侧边栏真正的滚动容器 `.ft-root` 位置；左键、右键点击预设都不再跳回主塔位置。
- **修复成瘾预设右键不能强行打断**：右键预设架上的成瘾预设（如「抽烟」）时也传入成瘾标记，菜单正确显示「立即开始（中断当前）」且隐藏并行项，可随时强行打断任何主任务，结束后自动接回原任务。

## English

- **Fix sidebar jumping when clicking presets**: removed the extra active-leaf-change refresh introduced in 0.3.18 and preserve/restore the real scroll container `.ft-root` across re-renders in the narrow sidebar; left- and right-clicking presets no longer snap back to the tower position.
- **Fix right-click on addictive presets**: shelf preset context menus now honor the preset's addictive flag, showing "Start now (interrupt current)" without a parallel option so addictive tasks can always interrupt any main task and auto-resume afterwards.
