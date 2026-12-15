# 执行日志（execution-log.md）

## 2026-12-15

- 创建 change `input-broadcast`（proposal / design / tasks / specs），`openspec validate input-broadcast --strict` 通过。
- 实现：
  - 纯函数：新增 `src/renderer/src/workspace/broadcast.ts`（`BroadcastState`、`emptyBroadcastState`、`dispatchSessionInput`：广播时按目标逐会话去重发送，未参与时只发当前会话）。
  - 状态与生命周期：`stores/workspace.ts` 新增 `broadcast` 状态与 `connectedPanesInTab` / `startBroadcast`（仅同标签 ≥2 个已连接窗格）/ `stopBroadcast` / `isPaneBroadcasting` / `broadcastTargetsFor`（仅成员返回全部已连接成员会话 id，含源窗格）/ `pruneBroadcast`；在会话状态事件、`closePaneSession`、关闭窗格、关闭标签、`reconnectPane` 接入自动剔除与不足 2 个自动退出。
  - 输入路径：`TerminalView.vue` 新增 `broadcastTargets` 属性，键盘输入（普通键入与命令提示 Tab 补全）经 `dispatchSessionInput` 分发；ZMODEM 协议流与右键 Snippet 保持只发本会话。
  - 界面：`TerminalPane.vue` 广播成员显示标题栏「广播中」警示色角标、窗格警示色边框与标题栏底色高亮，并透传广播目标；`WorkspaceGrid.vue` 广播所属标签顶部显示提示条（数量 + 提示 + 退出广播按钮）；新增 `BroadcastControl.vue`（标签栏常驻入口、当前标签已连接会话多选面板默认勾选焦点窗格、开始广播/退出广播、点击外部与切换标签关闭面板）；`App.vue` 挂载入口并在广播所属标签显示「广播中」徽标；`i18n.ts` 新增 `broadcast.*` 中英键对齐。
- 验证：
  - `npm run typecheck` 通过（修复一处测试未使用变量）。
  - `npx vitest run`：62 文件 / 688 用例全部通过（新增 `workspace/__tests__/broadcast.test.ts` 4 例，扩展 `components/__tests__/workspace.test.ts` 8 例：启动校验/跨标签拒绝、目标解析、断连自动剔除、关闭会话/替换/重连/关闭标签收尾、入口禁用态、多选开启与退出、切标签关面板、窗格角标与目标透传、工作区提示条与退出）。
  - `npx openspec validate input-broadcast --strict` 通过；触碰文件 prettier 格式化完成。
- dev 预览已启动展示，用户确认「确认没问题 提交推送」。
