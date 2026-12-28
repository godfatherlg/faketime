# 0.3.16

## 中文

- **侧边栏宽度与当前卡片**：出厂默认侧边栏宽度改为 270 px；侧边栏最上方当前任务卡片把「已用 / 总时长」移到块名右边同一行，不再在默认宽度下换行。
- **主塔右键建立同名块**：已完成块和正在运行块右键新增「建立同名块」，按现有规则连续编号；新块追加到预留队列最后，运行中块的「完成 / 加时」按钮不受影响。
- **悬停详情显示权重**：主塔积木块悬停详情在「贡献」行上方增加当前实际权重（两位小数）。
- **备选区排序与权重试算**：象限内备选块改为保留手动顺序并新增「置顶」（原有上移/下移不再被权重重排覆盖）；目标条下方显示备选取时长及「全做完后的需权重」。
- **极短块并入**：已完成且短于 `minRecordMin` 的极短块并入紧邻的大块（优先下侧 2 分钟内，否则上侧 2 分钟内），名字与宿主一致、不占编号、新增同名块时也不计入；显示上的 `<22px` 隐藏规则不变。
- **预约块排版与权重斜杠**：预约块的「预留时长」移到块名下方，第一行时钟胶囊保持居中；目标条右端显示「当前需权重 / 主塔预约全完成后需权重」，备选行从主塔全部完成后继续试算。
- **空格生效范围**：空格暂停/开始与 Ctrl/Cmd+Z 撤销改为插件级单一监听，主页或侧边栏激活时任意位置（包括按钮附近）均生效，仅排除输入框与弹窗。
- **日常灰块与当前线对齐**：最上方日常灰块每秒贴齐当前时间线，5 分钟重算时长胶囊；遇到新块开始即停住，不再出现几分钟的缺口或遮盖当前块。

## English

- **Sidebar width and current card**: factory default sidebar width is now 270 px; the top current-task card in the sidebar puts "elapsed / total" on the same line to the right of the title so it no longer wraps at the default width.
- **Right-click same-name block**: done and running tower blocks gain a "Create same-name block" menu item with continuous numbering; the new block is appended to the end of the reserved queue and never interferes with the running block's Complete / +5m buttons.
- **Weight in hover details**: tower block hover details now show the effective weight (two decimals) right above the score contribution line.
- **Pool ordering and weight forecast**: quadrant pool cards preserve manual order with a new "Pin to top" action (the existing up/down buttons are no longer overridden by weight sorting); a forecast line below the target bar shows the pool duration and the required weight after completing all pool items.
- **Short fragments merge into neighbours**: done fragments shorter than `minRecordMin` merge into the adjacent full-size block (prefer the lower neighbour within 2 minutes, otherwise the upper one), share its name and series, and no longer consume a number; the `<22px` visual hiding rule is unchanged.
- **Reserved block layout and weight slash**: reserved blocks move "Planned {duration}" below the title so the clock capsule stays centered on row 1; the target bar shows "current required weight / required weight after all tower reservations", and the pool forecast continues from that tower-complete value.
- **Space key scope**: Space (pause/resume) and Ctrl/Cmd+Z (undo) now use one plugin-level listener that works anywhere in an active main or sidebar time-tower view, including near buttons, while still excluding text inputs and open modals.
- **Daily brick alignment**: the topmost daily brick follows the now line every second while its duration pill refreshes every 5 minutes, stopping at any newly started block so no gap or overlap appears.
