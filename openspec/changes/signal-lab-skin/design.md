# 设计（design.md）

## D1 风格标识与预设

- `UiSkin` 新增 `'signal'`；`normalizeUiSkin` 仅接受 `default | winc | termius | signal`，其他值回落 `default`。
- `render()` 将 `root.dataset.skin` 写为 `signal`（其余非法值回落 `default`），皮肤样式全部限定在 `html[data-skin='signal']` 下。
- `THEME_PRESETS` 新增：
  - `signal-paper`: `themeColor #c8441d`、`backgroundColor #f4f2ec`、`navColor #faf8f2`（浅色纸白；强调色压暗至 `#c8441d`，白字对比度约 4.9）。
  - `signal-night`: `themeColor #ff6b3d`、`backgroundColor #0f1115`、`navColor #14171d`（墨黑底 + 信号橙）。
- `SettingsPanel.applySkin` 在选中 `signal` 时按当前底色深浅选择 `signal-night` / `signal-paper`，一次保存 `uiSkin`、三色与 `themeMode`；切回经典保持现有行为。i18n 新增 `theme.skinSignal` 与 `preset.signal-paper` / `preset.signal-night`，中英键对齐。

## D2 视觉系统（skin-signal.css）

- **色彩**：浅色纸白底 + 石墨墨文字 + 信号橙；深色墨黑底 + 暖白文字 + 信号橙。通过 `html[data-skin='signal']` 与 `.dark` 限定覆盖关键令牌：圆角（2–4px）、暖白 / 墨色文字、边框与 `--tx-on-accent`（深色下橙色底用墨色字，避免白字低对比）。
- **去玻璃与去渐变**：`.app-shell` 纯色底（无径向渐变），标题栏 / 侧栏 / 连接表去掉 `backdrop-filter` 与彩色描边，改用纯色面板 + 发丝边。
- **版式**：标题使用系统无衬线字体栈（不引入衬线，中文不回退宋体），字号与字重沿用基础规格（页头 / 侧栏标题 18px、导航激活 600、正文与控件同基准，字重不高于基础）；眉标、表头、地址 / 延迟数据、说明性状态使用 `--tx-font-mono`；小圆角 / 直角控件取代胶囊。
- **杂志元素**：
  - 目录编号：侧栏眉标 `01 / CONNECTIONS`、工作区眉标 `02 / CONNECTION CENTER`；设置侧栏导航使用 CSS counter 自动编号 `01…`，标题上方 `INDEX` 索引眉标。
  - 斜切索引标：品牌标记右下斜切角；已选连接卡片右上角橙色斜切三角。
  - 栏目线：标题栏顶部 2px 信号橙信号线、侧栏头 / 工作区工具栏底部发丝线 + 短橙色栏目线、设置分组标题橙色方点。
- **覆盖范围**：标题栏、品牌、视图切换、搜索框、连接树、连接中心工具栏、连接表（表头 / 行悬停 / 操作列）、卡片网格、标签栏与终端窗格头、右侧 AI / 隧道 / 监控面板头与卡片、设置窗口（遮罩、侧栏、搜索、分组面板、预设网格、分段控件）、Element Plus 按钮 / 输入 / 弹窗 / 消息 / 标签 / 滚动条。

## D3 兼容性与测试

- 皮肤纯 CSS 覆盖，不改组件结构与业务逻辑；不选 `signal` 时零影响。
- 单测：
  - `settingsStore.test.ts`：`update({ uiSkin: 'signal' })` 保留 `signal` 并持久化；非法值回落 `default`。
  - `SettingsPanel.test.ts`：外观分区展示「信号实验室·技术杂志」选项；当前深色时点击写入 `signal-night` 预设并设置 `data-skin="signal"`，浅色时写入 `signal-paper`。
- 验证门槛：prettier → `npm run typecheck` → `npm test` 全绿 → dev 预览确认。
