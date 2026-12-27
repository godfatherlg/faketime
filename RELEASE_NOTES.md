# 0.3.15

## 中文

- **目标条显示需权重与右端配色**：目标条改为「得分文字 + 色条 + 需权重文字」，文字全部移到色条外不被颜色遮挡；右端用「需权重」直接映射到全局积极度谱系着色（超过 1.0 饱和为最深红，表示今天已无法达标），左端保持当前混色；侧边栏太窄，只保留色条与右侧权重数字。
- **胶囊第一行居中与高度分层**：时间胶囊固定标准大小、移到塔块第一行居中，标题与时间范围依次排在下方并居中；高度 `<22px` 全隐藏、`22–36px` 只显示略缩的胶囊、`36–52px` 胶囊 + 标题、`≥52px` 全显示；宽度不足时只缩胶囊本身，平时不因侧边栏变窄而整体缩小。
- **日常块时长胶囊与 5 分钟刷新**：未记录的日常灰块显示时长胶囊，沿用 `<22px` 高度隐藏规则；按自动跟随节奏（默认 5 分钟）重算日常块高度与时长（补块时立即重算）；移除当前线下方重复的暂停胶囊。
- **侧边栏默认宽度与时钟图标切换**：设置中新增「侧边栏默认宽度（px）」与「以现在这个宽度为默认」，首次开启沿用该宽度；点击时间塔页签上的时钟图标在「当前宽度 ↔ 默认宽度」间切换，不影响切页签。
- **发布说明不再重复中文**：GitHub Actions 工作流直接用双语 `RELEASE_NOTES.md` 作为发布正文，不额外追加 `RELEASE_NOTES.zh-CN.md`。

## English

- **Required weight on the target bar**: score and required weight now sit outside the color bar so neither is obscured by bar colors. The right end takes the required weight's color directly from the global positivity spectrum (saturating to deepest red above 1.0, meaning today's target is unreachable), while the left end keeps the current mixed color. The narrow sidebar shows only the bar and the weight number.
- **Centered capsule-first tower blocks**: the time capsule keeps its standard size on the first row, centered, with title and clock range stacked below and centered. Height tiers: `<22px` hides all, `22–36px` shows a slightly scaled capsule only, `36–52px` capsule + title, `≥52px` all. Only the capsule shrinks when width is genuinely insufficient; normal text never shrinks just because the sidebar is narrower.
- **Daily brick duration capsules and 5-minute refresh**: unrecorded daily bricks show a duration capsule with the same `<22px` height rule, refreshed at the auto-follow cadence (5 minutes by default) and immediately when a block is inserted. The duplicate pause capsule below the now line is removed.
- **Sidebar default width and clock-icon toggle**: adds a "Sidebar default width (px)" setting plus a "Use current sidebar width as default" action; clicking the timer icon on the time tower tab toggles between the current width and the default without interfering with tab switching.
- **No duplicate Chinese release notes**: the release workflow uses the bilingual `RELEASE_NOTES.md` directly without appending `RELEASE_NOTES.zh-CN.md` again.
