# 执行日志（execution-log.md）

## 2026-12-17

- 实现：
  - 共享类型与持久化：`src/shared/types.ts` 的 `UiSkin` 新增 `signal`；`src/main/store/settingsStore.ts` 的 `UI_SKINS` / `normalizeUiSkin` 接受 `signal`，非法值回落 `default`。
  - 主题：`src/renderer/src/theme/index.ts` 新增 `signal-paper`（#c8441d / #f4f2ec / #faf8f2）与 `signal-night`（#ff6b3d / #0f1115 / #14171d）预设，`SKIN_VALUES` 与 `render()` 写入 `data-skin="signal"`。
  - 设置面板：`SettingsPanel.vue` 界面风格新增「信号实验室·技术杂志」选项，`applySkin` 按当前底色明暗套用对应预设并一次保存 `uiSkin`、三色与 `themeMode`；`i18n.ts` 中英新增皮肤名与预设名。
  - 样式：新建 `src/renderer/src/assets/skin-signal.css`，并在 `assets/main.css` 引入；覆盖令牌、标题栏、侧栏、连接中心 / 连接表 / 卡片、标签栏与终端窗格、右侧面板、设置窗口与 Element Plus 控件，保留橙线、`INDEX` 眉标、目录编号、斜切索引标与等宽眉标 / 表头 / 数据。
- 预览期修复：
  - 按反馈「信号实验室与深空设置界面一大一小」实测确认两者字号基准一致，差异来自信号皮肤刻意加重排版的页头 20px/800、侧栏 19px/800、标签 500、激活项 700 等；用户选择「统一到基础规格」后，将信号皮肤排版收齐到基础规格：设置页头 / 侧栏标题 18px/700、分组标题 13px/600、设置标签默认 400、分段控件 12px（激活 600）、导航激活 600、预设激活 400；主界面品牌 15px/650、侧栏标题 14px/600、工作区标题 21px/650、卡片名 13px/600、标签页 13px（激活 500）、子标签 12px、窗格与 AI / 监控 / 隧道标题及弹窗标题恢复基础字号字重。同步更新 `design.md`、`proposal.md` 与 `spec.md` 中「粗体标题」表述为「字号与字重沿用基础规格」。
- 测试：
  - `src/main/store/__tests__/settingsStore.test.ts`：`signal` 持久化与重载恢复，非法值回落 `default`。
  - `src/renderer/src/components/__tests__/SettingsPanel.test.ts`：选项展示，深色底写入 `signal-night`、浅色底写入 `signal-paper`，`data-skin` 为 `signal`。
- 验证：
  - prettier 检查通过；`npm run typecheck` 通过；`npx openspec validate signal-lab-skin --strict` 通过。
  - `npx vitest run` 全量 792/793 通过，唯一失败为 `zmodem.interop.test.ts` 的已知全量并行假超时，单跑 2/2 通过。
  - CDP 对比信号实验室与深空设置界面核心计算样式（字号 / 字重）一致并截图核对；`npm run dev` 用户预览确认后提交推送。
