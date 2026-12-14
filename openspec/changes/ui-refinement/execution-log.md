# 执行日志（execution-log.md）

## 2026-12-14

- 创建 change `ui-refinement`（proposal / design / tasks / specs），`openspec validate --strict` 通过。
- 终端外观：
  - `Settings` 新增 `terminalFontFamily` / `terminalFontSize` / `terminalLineHeight` / `terminalCursorStyle` / `terminalCursorBlink` 与 `TerminalCursorStyle`。
  - `settingsStore` 全流程归一化（字号 10–24、行高 1.0–2.0 保留两位、光标枚举、字体族 trim 限长），新增 4 个单测（settingsStore.test.ts 共 14 例）。
  - `TerminalView` 按设置初始化 xterm，并 watch 五项即时套用 + `safeFit()`，无需重连。
  - `SettingsPanel` 新增「终端」区块：字体（可自定义）、字号、行高、光标样式（SettingsSegmented）、闪烁。
- 布局与导航：`ConnectionTree` 收藏/最近/常用子项增加在线圆点、`SSH` 徽章、收藏星；标签关闭按钮改为悬停/激活淡入。
- 连接管理：`ConnectionTable` 新增卡片视图（默认），`localStorage['terminalx.connectionView']` 记忆切换；卡片含 OS 图标、名称、地址、分组徽章、延迟三态徽章、收藏、连接/编辑/更多，保留勾选批删与双击连接，新增卡片排序下拉；TUX 图标路径提取为 `OS_ICON_PATH` 常量。
- 连接表单：移除占位侧导航，字段拆为基础信息 / 认证信息 / 高级设置三张分组卡片，字段与校验不变。
- 微交互：`main.css` 统一按钮/输入过渡节奏、ElMessage 面板质感、`.tx-empty` 空状态类；`App.vue` 为 AI / 隧道 / 监控面板增加 140ms 位移淡入过渡（不包裹终端与 SFTP）。
- 侧栏体验（用户预览反馈追加）：
  - 文件工作区关闭后左侧保留导轨按钮重新打开；右上「文件」按钮移除（i18n `app.files` 一并删除）。
  - 左侧两栏改 `v-show` 常驻：切视图保留连接树展开状态与 SFTP 当前目录。
  - 连接中心视图左栏固定显示连接树，并自动展开「最近」分组（`ConnectionTree` 新增 `autoExpandRecent`）。
- 验证：
  - `npm run typecheck` 通过（node + web）。
  - `npx vitest run`：48 文件 / 488 用例全部通过。
  - i18n 中英键数对齐；触碰文件 prettier --write。
- 用户预览确认通过（2026-12-14），提交 `6078ad9 feat(ui): A11 界面细节升级与文件工作区侧栏调整`。
