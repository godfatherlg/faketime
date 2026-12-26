# 0.3.13

## 中文

- **ColorBrewer 象限色带**：Q1 `Reds`、Q2 `Oranges`、Q3 `Purples`、Q4 `Blues` 各一条 5 档顺序色带（裁掉近白/近黑极端色），块权重在所属象限区间内线性取色；任务块 75% 填充、空白/日常/休息改用 `Greys` 浅灰白 `#d9d9d9`，旧默认配色自动迁移，预设有权重的实例（含旧实例）颜色一致。
- **按比例混色**：`S = Σ 分钟 × (块权重 − 0.3)`，0.3 贡献 0、Q1/Q2/Q3 依次增强、Q4 直接反向抵消；`S_ref = 标准工作小时 × 60 × 0.6` 严格线性映射到 ColorBrewer `RdBu` 发散色带，0 点钉在浅灰白，去掉饱和曲线。
- **象限为主、权重为辅**：先选象限再填该象限范围内的权重（Q1 0.80–1.00、Q2 0.60–0.80、Q3 0.40–0.60、日常 0.20–0.40、Q4 0.00–0.20，临界值可归相邻任一档、以建卡象限为准）；越界不允许保存，存档异常值回退该档中值，缺失权重继承同来源预设权重。
- **左右各 6 个渠道宽**：左侧续做渠道与右侧并行渠道对称，按时间重叠贪心分道，连续嵌套 A→B→C→D→E 不再重叠；打断判断只比较象限（同档或更高档可切，低档不可顶高档），暂停后禁止插入低档任务（用于日常/休息/整理计划），休息不受权重限制。
- **并行只看紧急**：只有 Q1/Q3 紧急任务可挂并行关注，不合规入口灰置不弹提示；超时行只保留「再安排时间…」，移除重复的「完成并开始下一块」「再给 5 分钟」。
- **统一同名编号与细线归属**：当天存活的同名任务按创建顺序补汉字「一、二、三」，已有编号顺延、无编号先给前面补「一」；极短碎片只归入前后紧邻的两个任务并优先靠现在更近的一个，不再在远处主链上留下细线。

## English

- **ColorBrewer quadrant ramps**: Q1 `Reds`, Q2 `Oranges`, Q3 `Purples`, Q4 `Blues` each use a 5-stop sequential band (extreme near-white/near-black ends trimmed), sampled linearly in OKLab by the block's weight inside its quadrant band. Task blocks fill at 75%; daily/blank/break stay at 42% with `Greys` light gray-white `#d9d9d9`. Old default palettes migrate automatically, and preset instances (including older ones) inherit the preset weight so their colors stay consistent.
- **Proportional day-color mix**: `S = Σ minutes × (block weight − 0.3)` — 0.3 contributes zero, Q1/Q2/Q3 grow in order, Q4 subtracts directly. `S_ref = standardHours × 60 × 0.6` maps strictly linearly onto the ColorBrewer `RdBu` diverging ramp centered at gray-white, with no saturation curve.
- **Quadrant first, weight second**: pick the quadrant first, then enter a weight within its band (Q1 0.80–1.00, Q2 0.60–0.80, Q3 0.40–0.60, Daily 0.20–0.40, Q4 0.00–0.20; boundary values belong to either adjacent band and the chosen quadrant decides). Out-of-band input is refused; abnormal stored values fall back to the band midpoint; missing weights inherit the source preset's weight.
- **Six channel widths on both sides**: left continuation channels mirror the right parallel channels (6 widths each, allocated by time overlap), so nested interruptions A→B→C→D→E never collide. Focus switching compares quadrants only (same or higher), pausing blocks lower-band insertion (for daily/breaks/planning), and breaks are exempt from the quadrant gate.
- **Urgent-only parallel watches**: only Q1/Q3 urgent tasks can join parallel watches; disallowed actions are greyed out rather than prompting. The overtime row keeps only "Plan more time…", removing the duplicate "Complete and start next" and "Give 5 more min".
- **Unified numbering and fragment ownership**: duplicate live task titles get continuous Chinese numerals 一/二/三 (existing numbers extend, unnumbered predecessors become 一); tiny sub-minute fragments are absorbed only into the two immediately adjacent tasks, preferring the one closer to now, so no stray hairline appears on a distant chain.
