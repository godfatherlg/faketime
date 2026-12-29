# 0.3.20

## 中文

- **空格语义明确化**：空格 =「收起当前块」——剩余 ≥ 1 分钟时为真暂停并把余量排回主塔第一位；剩余不足 1 分钟 / 到点 / 超时确认后等价于「完成」，走自动休息与自动开始下一项的相同后续，提示改为「当前块已完成」。
- **侧边栏固定状态块 + 分区滚动**：当前状态块钉在顶部不随滚轮移动；中间塔柱与底部象限/预设架各自独立滚动，比例 75% / 25%，主塔范围更大。
- **状态条权重含义修正**：左侧为「等效权重 = 已得积分 ÷ 已过时间」，右侧为「还需权重 = 剩余积分 ÷ 剩余时间」；悬停可看主塔排完后的预测权重。积分进度条不变。
- **打断与并行改为 Q1/Q2/Q3 互通**：紧急与重要任务可互相打断、互相并行；Q4 非成瘾块依旧受限，成瘾块仍可强行打断任何主任务。不紧急打断紧急、不重要在重要任务旁并行时给软提醒（照常执行，不拦截）。
- **同名块与并行提示音修正**：同名块续段与主块同步规范化 `seriesOrder`，避免历史数据编号冲突；并行处理开始与回到主任务时不再立即响铃，只在满一个提醒间隔时响一次。

## English

- **Clearer Space semantics**: Space now "puts away the current block" — with ≥ 1 min left it is a real pause with the remainder queued first; with less than 1 min left / overtime it completes the block with the same follow-up as Done (auto-break / auto-start next) and shows "Block completed".
- **Pinned sidebar status + split scrolling**: the current status card stays fixed at the top; the tower column (75%) and the bottom quadrant/shelf area (25%) each scroll independently, giving the tower more room.
- **Corrected weight numbers on the status bar**: left = earned weight (score ÷ elapsed time), right = required weight (remaining points ÷ remaining time), with the after-tower forecast in a tooltip. Score progress bar unchanged.
- **Interrupt and parallel open across Q1/Q2/Q3**: urgent and important tasks can mutually interrupt and parallel; non-addictive Q4 stays restricted and addictive blocks still force-interrupt. Soft notices warn (without blocking) when non-urgent work interrupts urgent work, or not-important work parallels important work.
- **Same-name numbering and parallel beep fixes**: normalize `seriesOrder` for both primary and continuation blocks to avoid legacy collisions; no immediate beep when starting parallel handling or returning to the main task — beep only once per reminder interval.
