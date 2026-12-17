## Why

用户希望为应用新增一套「信号实验室·技术杂志」界面风格。现有经典 / 纸墨 Winc / 深空 Termius 三套皮肤之外，需要一套以纸白、墨黑与信号橙为主色，采用技术杂志编辑设计语言的独立视觉风格，同时保持既有功能与交互不变。

## What Changes

- 新增界面风格 `signal`（「信号实验室·技术杂志」），在设置 → 主题界面 → 界面风格中作为第四个选项提供；切换时按当前明暗自动套用对应预设（浅色纸白 / 深色墨黑）。
- 新增两套主题预设：`signal-paper`（纸白 `#f4f2ec` / 导航 `#faf8f2` / 信号橙 `#c8441d`，保证白字对比度）与 `signal-night`（墨黑 `#0f1115` / 导航 `#14171d` / 信号橙 `#ff6b3d`）。
- 新增 `skin-signal.css`：扁平极简、无渐变与毛玻璃；发丝分隔线与栏目线、2–4px 小圆角、系统无衬线标题（字号与字重沿用基础规格）、等宽眉标 / 表头 / 数据与状态、目录式编号（侧栏眉标、设置导航序号）、斜切索引标（品牌标记与选中卡片角标）。
- 扩展 `UiSkin` 类型与主进程设置归一化，兼容旧配置（非法值仍回落到经典）。
- 测试：设置存储接受 `signal` 并回落非法值；设置面板切换信号风格时按当前明暗写入对应预设。

## Non-goals

- 不修改任何业务逻辑、IPC 业务接口、终端输入与既有三套皮肤的表现。
- 不引入新字体文件或外部资源，标题使用系统无衬线字体栈，等宽使用现有 `--tx-font-mono`。

## Capabilities

### New Capabilities

- `signal-lab-skin`: 信号实验室·技术杂志界面风格（预设、切换、视觉系统与持久化）。

### Modified Capabilities

（无：既有皮肤、主题令牌派生与业务功能保持不变。）

## Impact

- 共享类型：`src/shared/types.ts`（`UiSkin` 新增 `'signal'`）
- 主进程：`src/main/store/settingsStore.ts`（`normalizeUiSkin` 接受 `signal`）
- 渲染层：`src/renderer/src/theme/index.ts`（预设与 `data-skin`）、`components/SettingsPanel.vue`（风格选项与预设切换）、`i18n.ts`（中英文案与预设名）、`assets/skin-signal.css`（新增）与 `assets/main.css`（引入）
- 测试：`src/main/store/__tests__/settingsStore.test.ts`、`src/renderer/src/components/__tests__/SettingsPanel.test.ts`
