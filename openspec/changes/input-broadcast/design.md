# 设计（design.md）

## D1 广播状态模型

```ts
export interface BroadcastState {
  active: boolean
  paneIds: string[]
  tabId: string | null
}
```

状态放在 `useWorkspaceStore`，不持久化（重启后不恢复，避免应用启动即处于广播态）。

动作约定：

- `connectedPanesInTab(tabId)`：布局顺序返回 `sessionId != null && status === 'connected'` 的窗格。
- `startBroadcast(paneIds)`：去重后过滤出已连接且同标签的窗格；不足 2 个返回 `false`，否则写入 `{ active: true, paneIds, tabId }` 返回 `true`。
- `stopBroadcast()`：复位为空状态。
- `isPaneBroadcasting(paneId)`：当前广播是否包含该窗格。
- `broadcastTargetsFor(paneId)`：非广播成员返回 `[]`；成员返回全部当前已连接成员的 `sessionId`（包含源窗格自身）。
- `pruneBroadcast()`：从成员中剔除已不存在、无会话或非 `connected` 的窗格；剩余不足 2 个直接退出广播。

生命周期接入点：

- 会话状态事件更新后、`reconnectPane` 置 `connecting` 后调用 `pruneBroadcast()`；
- `closePaneSession` 清空 `sessionId` 后调用 `pruneBroadcast()`（覆盖窗格关闭、替换会话、本地终端退出后重开）；
- 关闭标签后若 `broadcast.tabId === tabId` 直接 `stopBroadcast()`。

## D2 输入分发

`workspace/broadcast.ts`：

```ts
export function dispatchSessionInput(
  send: (sessionId: string, data: Uint8Array) => void,
  sessionId: string,
  data: Uint8Array,
  broadcastTargets?: readonly string[]
): void
```

- `broadcastTargets` 非空时逐个发送（`Set` 去重）；为空/缺失时只发 `sessionId`。
- `TerminalView.vue` 新增 `broadcastTargets?: string[]` 属性；`term.onData` 中的普通键入与 Tab 补全均走 `sendInputBytes`，内部调用 `dispatchSessionInput`。
- ZMODEM 的 `writeRemote` 与右键 Snippet 执行仍直接发往本窗格会话，不参与广播。
- `TerminalPane.vue` 通过 `workspace.broadcastTargetsFor(paneId)` 把目标列表传给 `TerminalView`，因此只有广播成员窗格的键入会扩散；非成员窗格正常只发自己。

## D3 界面与视觉标识

1. **入口**：`BroadcastControl.vue` 挂在 `App.vue` 的 `.tab-actions` 最前，样式复用 `.sub-tab`：
   - 当前标签已连接会话不足 2 个且未在广播时禁用，tooltip 提示「至少需要 2 个已连接会话」；
   - 点击弹出面板，列出当前标签已连接会话（状态点 + 标题 + 本地徽标），多选后点「开始广播」（勾选不足 2 个禁用）；
   - 广播进行中入口高亮，再次点击面板显示当前成员（只读勾选）与「退出广播」；
   - 删除文档级 `mousedown` 监听关闭面板，切换标签时关闭面板。
2. **终端角标与高亮**：广播成员窗格标题栏显示实心警示色「广播中」角标（`--tx-warning-soft` 底 + `--tx-warning` 字与描边），窗格边框与标题栏底色叠加警示色。
3. **横幅提示条**：`WorkspaceGrid.vue` 在广播所属标签的网格顶部渲染 `.broadcast-bar`：提示「正在向 N 个会话广播键盘输入」+ 说明「输入将同步发送到这些会话」+「退出广播」按钮；横幅始终可见，避免误操作。
4. **标签徽标**：`App.vue` 标签栏中广播所属标签显示「广播中」小徽标，切换到其他标签时也能看出广播停在哪个标签。
5. **文案**：`i18n.ts` 新增 `broadcast.*` 中英键，简短无示例后缀。

## D4 交互边界

- 仅当前标签内多选，不跨标签广播；切换标签不改变广播成员，其他标签键入只发往该标签自身会话。
- 广播状态不持久化。
- 广播成员断开/关闭/替换即自动移出，剩余不足 2 个立即退出，横幅与角标同步消失。
- 不劫持 Esc 等终端按键，退出通过横幅按钮与广播面板按钮完成。

## D5 测试策略

- 纯函数：`dispatchSessionInput` 普通/广播/重复目标去重/空目标与多目标字节一致。
- store：`startBroadcast` 校验、`broadcastTargetsFor` 仅成员返回、`stopBroadcast`、状态变更/关闭会话/替换会话/关闭窗格/关闭标签自动收尾。
- 组件（jsdom，stub 掉 `TerminalView`）：
  - `BroadcastControl`：不足 2 个禁用；勾选 2 个后开始广播写入 store 并关闭面板；广播中显示退出并点击后退出；切换标签关闭面板。
  - `TerminalPane`：广播成员显示角标、非成员不显示；透传 `broadcastTargets` 属性。
  - `WorkspaceGrid`：广播中显示横幅与数量，点击「退出广播」后消失。
