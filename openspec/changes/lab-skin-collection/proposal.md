## Why

信号实验室风格之外，用户希望继续扩充界面风格库，在「磷光绿·复古终端」「静蓝工业·Linear」「苔纸·素简」「黑金·夜航」四个方向中一并加入，满足不同审美与使用场景（复古终端、现代高密度 SaaS、日式手册、克制夜航仪表），同时保持既有功能、交互与其他皮肤不变。

## What Changes

- 新增四套界面风格：`phosphor`（磷光绿·复古终端）、`linear`（静蓝工业·Linear）、`moss`（苔纸·素简）、`noir`（黑金·夜航），在设置 → 主题界面 → 界面风格中与经典 / 纸墨 / 深空 / 信号实验室并列提供，共 8 个选项；选项区自动换行。
- 新增 8 套主题预设（每套风格浅色 / 深色各一）：
  - `phosphor-day`（#127a3a / #eef5ee / #f6faf6）、`phosphor-night`（#39ff88 / #070b08 / #0d140f）
  - `linear-day`（#2f6fed / #f5f7fb / #ffffff）、`linear-night`（#5aa9ff / #0b0f17 / #131a26）
  - `moss-day`（#5e7a52 / #f0f1e9 / #f7f8f1）、`moss-night`（#9db68c / #141815 / #1a1f1b）
  - `noir-day`（#8a651a / #f7f3ea / #fbf8f1）、`noir-night`（#e8c37a / #0d0d0f / #141416）
  - 其中黑金浅色强调色由 `#9a7424` 压暗为 `#8a651a`，保证白字对比度 ≥ 4.5。
- 切换任一风格时按当前底色明暗自动套用对应预设（一次写入 `uiSkin`、主题三色与 `themeMode`），`applySkin` 改为预设映射表。
- 新增四个皮肤样式文件：`skin-phosphor.css`（等宽字体贯穿、直角、CRT 字符眉标与方块光标）、`skin-linear.css`（冷板岩、紧凑 50px 标题栏、6–8px 圆角、底边 2px 激活线）、`skin-moss.css`（苔绿发丝线、柔圆角、绿点眉标、留白）、`skin-noir.css`（墨黑 / 象牙底、古金细线与顶边金线、直角、衬线感缺失下的粗体无衬线标题与 NOIR EDITION 眉标）。
- 扩展 `UiSkin` 类型、主进程设置归一化与渲染层 `data-skin` 白名单，非法值仍回落 `default`。
- 中英文案与预设名对齐；测试覆盖新增风格的持久化、选项展示与深浅预设切换。

## Non-goals

- 不修改任何业务逻辑、IPC 接口、终端输入与既有四套皮肤的表现。
- 不引入新字体文件或外部资源；各皮肤均使用系统字体栈与现有 `--tx-font-mono`。
- 不改动主题令牌派生算法与全局阈值（仅在各皮肤 CSS 中按需覆盖 `--tx-on-accent`）。

## Capabilities

### New Capabilities

- `lab-skin-presets`: 四套新界面风格（磷光绿 / 静蓝工业 / 苔纸 / 黑金）的标识、预设、持久化与视觉系统。

### Modified Capabilities

（无：既有皮肤、主题令牌派生与业务功能保持不变。）

## Impact

- 共享类型：`src/shared/types.ts`（`UiSkin` 新增四个成员）
- 主进程：`src/main/store/settingsStore.ts`（`UI_SKINS` 接受新风格）
- 渲染层：`src/renderer/src/theme/index.ts`（8 个预设与 `data-skin` 白名单）、`components/SettingsPanel.vue`（风格选项与预设映射表、换行样式）、`i18n.ts`（中英文案与预设名）、`assets/skin-{phosphor,linear,moss,noir}.css`（新增）与 `assets/main.css`（引入）
- 测试：`src/main/store/__tests__/settingsStore.test.ts`、`src/renderer/src/components/__tests__/SettingsPanel.test.ts`
