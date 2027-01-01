# 0.3.23

## 中文

- **主塔视觉定格，不再抢注意力**：移除定时自动居中与「回到现在」按钮；视图打开时居中一次并把现在线/主塔几何定格，此后视觉完全静止，不再随时间微爬；倒计时、进度与到点/超时提醒仍按真实时间运行。
- **回到主塔才对齐**：键盘焦点进入主塔显示区，或左键点主塔空白处时，立即把滚动与现在线对齐到真实当下并重新定格；点任务块、按钮与右键紧急占位不受影响。
- **清理旧设置**：`autoFollowNow` / `autoFollowIntervalMin` 两项设置与旧 `data.json` 中的对应字段不再使用。

## English

- **Static tower view, zero attention hijack**: removed timed auto-centering and the "Back to now" button; the view centers once on open and freezes the now line and tower geometry, so nothing creeps while you work; countdowns, progress and due/overtime reminders still run on real time.
- **Re-center only when you return**: keyboard focus entering the tower container, or a left-click on empty tower space, immediately aligns scroll and the now line to the real current time and re-freezes; clicking blocks, buttons or right-click urgent placeholders is unaffected.
- **Removed legacy settings**: `autoFollowNow` / `autoFollowIntervalMin` are no longer used (old `data.json` fields are ignored).
