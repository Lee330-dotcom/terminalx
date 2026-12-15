# 实施任务（tasks.md）

## 1. 广播状态与生命周期

- [x] 1.1 `src/renderer/src/workspace/broadcast.ts`：`BroadcastState` 移除 `tabId`
- [x] 1.2 `src/renderer/src/stores/workspace.ts`：`startBroadcast` 取消同标签限制、新增 `isTabBroadcasting`、`closeTab` 改为按成员收缩

## 2. 界面与文案

- [x] 2.1 `src/renderer/src/components/BroadcastControl.vue`：全标签候选统计、按标签分组面板、广播中仅显示成员
- [x] 2.2 `src/renderer/src/components/workspace/WorkspaceGrid.vue`：成员标签显示全局数量提示条，非成员标签不显示
- [x] 2.3 `src/renderer/src/App.vue`：所有含广播成员的标签显示「广播中」徽标
- [x] 2.4 `src/renderer/src/i18n.ts`：`broadcast.noSessions` 文案更新，中英对齐

## 3. 测试与验证

- [x] 3.1 更新 `src/renderer/src/components/__tests__/workspace.test.ts`：跨标签启动/目标/徽标/关闭标签收缩、面板分组与成员视图、提示条成员标签判定
- [x] 3.2 prettier 触碰文件；`npm run typecheck` 通过
- [x] 3.3 `npx vitest run` 全绿
- [x] 3.4 `npx openspec validate broadcast-cross-tab --strict` 通过
- [x] 3.5 `npm run dev` 用户预览确认
- [x] 3.6 勾选任务、记录 `execution-log.md`，提交并推送
