# 0.3.17

- **修复 Obsidian 1.11.4 CSS 兼容性警告**：移除侧边栏当前卡片中不被旧版 Obsidian 完整支持的 `display: contents`，改为宽屏 `grid` + 窄侧边栏 `flex` 布局，保持「块名 + 已用/总时长」同行与进度条下移的视觉效果，消除社区检查的 CSS lint 警告。
