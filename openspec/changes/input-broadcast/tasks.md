# 实施任务（tasks.md）

## 1. 广播状态与输入分发

- [x] 1.1 新增 `src/renderer/src/workspace/broadcast.ts`：`BroadcastState`、`emptyBroadcastState`、`dispatchSessionInput`
- [x] 1.2 `stores/workspace.ts`：`broadcast` 状态、`connectedPanesInTab` / `startBroadcast` / `stopBroadcast` / `isPaneBroadcasting` / `broadcastTargetsFor` / `pruneBroadcast` 及生命周期收尾
- [x] 1.3 `TerminalView.vue`：`broadcastTargets` 属性，键盘输入（含 Tab 补全）经 `dispatchSessionInput` 分发

## 2. 界面与视觉标识

- [x] 2.1 `TerminalPane.vue`：广播目标计算与透传、标题栏「广播中」角标、窗格高亮边框与标题栏底色
- [x] 2.2 `WorkspaceGrid.vue`：广播提示条（数量、说明、退出广播按钮）
- [x] 2.3 新增 `BroadcastControl.vue`：标签栏常驻入口、当前标签会话多选面板、开始/退出广播、点击外部与切换标签关闭面板
- [x] 2.4 `App.vue`：挂载 `BroadcastControl`；广播所属标签显示徽标
- [x] 2.5 `i18n.ts`：`broadcast.*` 中英键对齐

## 3. 测试与验证

- [x] 3.1 新增 `src/renderer/src/workspace/__tests__/broadcast.test.ts`：普通/广播/去重/空目标分发
- [x] 3.2 扩展 `components/__tests__/workspace.test.ts`：store 广播校验、目标解析、退出与自动收尾；`BroadcastControl`、`TerminalPane`、`WorkspaceGrid` 广播 UI 行为
- [x] 3.3 `npm run typecheck` + `npx vitest run` 全绿；触碰文件 prettier
- [x] 3.4 `npx openspec validate input-broadcast --strict`
- [x] 3.5 `npm run dev` 用户预览确认
- [x] 3.6 提交并更新 `execution-log.md`
