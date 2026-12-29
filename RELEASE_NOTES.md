# 0.3.18

## 中文

- **打断与并行统一等级护栏、并行放开全象限**：同级或更高级的任务可以打断或加入并行（低级不能打断/并行于高级）；Q1/Q2/Q3/Q4 的备选块与预约块都提供「加入并行」入口，打断仍保留原任务的左渠道余量。
- **Q4 成瘾块**：Q4 新建任务与预设均可勾选「成瘾块」，带「成瘾」标签；成瘾块不看权重、强行打断任何主任务，像普通块一样计时，结束后自动接回原任务，绝不进入并行。
- **页签宽度切换改为双击时间塔图标**：单击页签图标恢复正常切换页签；双击才在默认宽度与当前宽度间切换侧边栏。
- **预设改动即时同步**：修改预设的象限、时长、成瘾标记时，立即同步同源备选块/预约块，并在侧边栏激活时刷新视图。
- **侧边栏胶囊与滚动修正**：窄侧边栏使用紧凑时间文本（如 `30m/50m`、`2h27m`），并按胶囊实际宽度自适应缩放，避免被窄主通道截断；修复点左键/右键预设后侧边栏滚动跳回主塔位置的问题。

## English

- **Unified level guard for interrupt and parallel, parallel open to all quadrants**: same-or-higher-level tasks can interrupt or join parallel watch (lower level cannot interrupt/parallel a higher one); every Q1/Q2/Q3/Q4 pool and planned block now offers a "Join parallel watch" action, while interrupts keep the paused task's left-channel remainder.
- **Q4 addictive blocks**: mark any new Q4 task or Q4 preset as "Addictive" (shown with an "Addictive" tag). It ignores the level guard, forces an interruption of any running main task, runs as a normal timed block, then automatically resumes the interrupted task — never parallel.
- **Sidebar width toggle on double-click**: single-clicking the time tower tab icon now activates the tab normally; double-clicking toggles the sidebar between current and default width.
- **Immediate preset sync**: editing a preset's quadrant, minutes, or addictive flag now syncs same-source pool/planned blocks immediately, and activating the sidebar refreshes the view.
- **Sidebar capsule and scroll fixes**: compact time text in the narrow sidebar (e.g. `30m/50m`, `2h27m`) with capsule-width-aware scaling so it never clips in the narrow main channel; fixed the sidebar jumping back to the tower scroll position after left/right-clicking a preset.

## Tests / Tooling

- UI test and community-check windows now launch on the secondary monitor from the first frame with no primary-screen flash, no repeated trust/settings prompts, and no repeated `setBounds` repaints; shared across faketime / fakelink / fakecard workspaces.
