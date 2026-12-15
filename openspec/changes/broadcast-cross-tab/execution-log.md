# 执行日志（execution-log.md）

## 2026-12-15

- 创建 change `broadcast-cross-tab`（proposal / design / tasks / specs），`openspec validate broadcast-cross-tab --strict` 通过。
- 实现：
  - 状态：`workspace/broadcast.ts` 的 `BroadcastState` 移除 `tabId`，仅保留 `active` + `paneIds`（成员可跨标签）；`stores/workspace.ts` 的 `startBroadcast` 取消同标签限制（仍过滤已连接窗格、至少 2 个、去重），新增 `isTabBroadcasting(tabId)`，`closeTab` 改为关闭后 `pruneBroadcast()`（移除该标签成员，剩余不足 2 个自动退出）。
  - 面板：`BroadcastControl.vue` 候选改为全部标签 `connectedPanesInTab` 汇总；面板按标签分组列出已连接会话；广播中仅按标签分组展示当前成员（只读）与退出广播；切换标签仍关闭面板但不影响广播。
  - 标识：`App.vue` 标签栏用 `isTabBroadcasting` 让所有含广播成员的标签显示「广播中」徽标；`WorkspaceGrid.vue` 仅成员标签显示提示条，数量为全局已连接成员数；`i18n.ts` 将 `broadcast.noSessions` 改为「没有已连接的会话 / No connected sessions」。
  - 输入分发沿用 `dispatchSessionInput` 与 `broadcastTargetsFor`，跨标签成员会话同样通过 `window.api.sendInput` 同步，非成员与 ZMODEM/右键快捷命令保持原行为。
- 测试（`components/__tests__/workspace.test.ts` 更新/新增）：
  - store：跨标签启动广播、跨标签目标列表、`isTabBroadcasting` 多标签判定、关闭含部分成员标签后其余成员继续、全部关闭后退出。
  - `BroadcastControl`：面板按标签分组、跨标签多选开启广播、广播中面板仅显示成员且禁用勾选。
  - `WorkspaceGrid`：成员标签显示全局数量提示条并可退出，非成员标签不显示提示条。
- 验证：
  - `npm run typecheck` 通过。
  - `npx vitest run`：64 文件 / 710 用例全部通过（首次全量 ZMODEM 互通用例偶发超时，单跑与复跑全量均通过）。
  - `npx openspec validate broadcast-cross-tab --strict` 通过；触碰文件 prettier 格式化完成。
- dev 预览已启动展示，用户确认「好的 继续推进」。
