# 实施任务（tasks.md）

## 1. 终端外观设置

- [x] 1.1 `src/shared/types.ts`：`Settings` 新增 `terminalFontFamily` / `terminalFontSize` / `terminalLineHeight` / `terminalCursorStyle` / `terminalCursorBlink` 与 `TerminalCursorStyle` 类型
- [x] 1.2 `src/main/store/settingsStore.ts`：默认值 + 归一化（字号 10–24、行高 1.0–2.0、光标样式枚举、字体族 trim）
- [x] 1.3 `src/main/store/__tests__/settingsStore.test.ts`：默认值 / 旧配置补默认 / 归一化用例
- [x] 1.4 `src/renderer/src/components/TerminalView.vue`：读取设置初始化 xterm；watch 五项设置即时套用并 `safeFit()`
- [x] 1.5 `src/renderer/src/components/SettingsPanel.vue`：新增「终端」区块（字体 / 字号 / 行高 / 光标样式 / 闪烁）

## 2. 布局与导航

- [x] 2.1 `ConnectionTree.vue`：收藏 / 最近 / 常用项显示在线圆点、`SSH` 徽章、收藏星
- [x] 2.2 `App.vue`：标签关闭按钮 hover / 激活才显示（透明度过渡）

## 3. 连接管理观感

- [x] 3.1 `ConnectionTable.vue`：新增卡片视图（工具栏切换 + localStorage 记忆，默认卡片），保留勾选批删、延迟徽章、双击连接、排序下拉
- [x] 3.2 `ConnectionFormDialog.vue`：移除空侧导航，表单拆为基础信息 / 认证 / 高级三张分组卡片

## 4. 微交互与细节

- [x] 4.1 `assets/main.css`：按钮 / 输入 / 卡片 hover 过渡、ElMessage 统一样式、统一空状态类
- [x] 4.2 `App.vue`：Ai / Tunnel / Metrics 面板 140ms 进出场过渡（不包裹终端与 SFTP 内容）

## 5. 文案与验证

- [x] 5.1 `i18n.ts`：终端设置区块与卡片视图相关中英键（含视图切换、排序、终端外观字段）
- [x] 5.2 `npm run typecheck` + `npx vitest run` 全绿；prettier 触碰文件；i18n 键数对齐
- [x] 5.3 `npx openspec validate ui-refinement --strict`
- [x] 5.4 `npm run dev` 用户预览（暗色/亮色走查：卡片视图、切换记忆、表单分组、终端外观即时生效、面板过渡）
- [x] 5.5 提交并更新 `execution-log.md`
