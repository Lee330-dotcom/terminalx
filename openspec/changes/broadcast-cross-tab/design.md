# 设计（design.md）

## D1 状态模型

```ts
export interface BroadcastState {
  active: boolean
  paneIds: string[]
}
```

广播不再绑定单个标签：成员窗格 `paneId` 可分布在不同标签；是否活跃只由 `active` 表达，成员有效性与数量由 store 校验。

Store 动作约定：

- `connectedPanesInTab(tabId)`：保持不变，按布局顺序返回标签内已连接窗格。
- `isTabBroadcasting(tabId)`：新增，`broadcast.active` 且 `paneIds` 中存在属于该标签的窗格。
- `startBroadcast(paneIds)`：去重后筛选存在、`sessionId` 非空且 `status === 'connected'` 的窗格，覆盖任意标签；不足 2 个返回 `false`，否则写入 `{ active: true, paneIds }`。
- `broadcastTargetsFor(paneId)`、`pruneBroadcast()`、`stopBroadcast()`：逻辑保持，天然支持跨标签成员。
- `closeTab(tabId)`：关闭并删除该标签窗格后调用 `pruneBroadcast()`；不再因标签属于广播直接退出，剩余成员 ≥2 时继续广播。

## D2 选择面板

`BroadcastControl.vue`：

- `candidates`：遍历 `workspace.tabs`，拼接各标签 `connectedPanesInTab(tab.id)`，用于入口可用判断（`broadcasting || candidates.length >= 2`）。
- `panelGroups`：按标签分组，过滤掉空组：
  - 非广播态：每组为该标签已连接窗格；
  - 广播态：每组为该标签内的广播成员（只读），面板不再展示未入选会话。
- 面板每组渲染标签名标题 + 会话选项（状态点、标题、本地徽标），跨标签成员一目了然。
- 打开面板默认勾选当前焦点窗格（若已连接）；切换标签仍关闭面板并清空勾选，但不影响广播状态。
- 广播入口高亮并显示成员总数；广播中再次点击面板可查看全部标签成员并退出。

## D3 视觉标识

- `TerminalPane.vue`：不变，成员窗格显示「广播中」角标与高亮。
- `App.vue`：标签栏用 `isTabBroadcasting(tab.id)` 决定是否显示「广播中」徽标，多个成员标签同时显示。
- `WorkspaceGrid.vue`：仅当当前标签含至少一个广播成员时显示提示条；提示条数量为全部标签已连接成员数（与入口计数一致）。非成员标签不显示提示条，避免暗示该标签的键入会广播。
- `i18n.ts`：`broadcast.noSessions` 改为中性文案「没有已连接的会话 / No connected sessions」。

## D4 输入与收尾边界

- 成员窗格键入仍经 `dispatchSessionInput` 按 `broadcastTargetsFor(paneId)` 发送到全部已连接成员会话（含跨标签、含源窗格），按会话 id 去重；非成员窗格只发自己。
- 隐藏标签内窗格保持挂载（`v-show`），主进程会话不因切换标签关闭，`sendInput` 可正常送达跨标签会话。
- 会话状态事件全局按 `sessionId` 找到窗格并 `pruneBroadcast()`，跨标签成员断连/关闭同样自动收缩。
- ZMODEM 与右键快捷命令保持只发当前窗格会话。

## D5 测试策略

- store：跨标签启动成功、目标列表含跨标签会话、`isTabBroadcasting` 仅对成员标签为真、关闭部分成员标签保留其余成员、不足 2 个自动退出。
- `BroadcastControl`：跨标签分组列出、跨标签多选启动、广播中仅展示成员且禁用、退出。
- `WorkspaceGrid`：成员标签显示提示条并退出，非成员标签不显示。
