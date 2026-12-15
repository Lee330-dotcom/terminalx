# 提案（proposal.md）

## 背景

A10 输入广播当前仅支持「当前标签内」多选已连接窗格，跨标签的会话无法参与，用户在两个标签各开一个已连接会话时「广播」入口仍为禁用态，与「多选会话后开启广播」的直觉不符。本次将广播改为跨标签同步。

## 变更范围

1. **广播状态（`workspace/broadcast.ts`、`stores/workspace.ts`）**
   - `BroadcastState` 移除单一 `tabId`，仅保留 `active` 与 `paneIds`（成员可来自不同标签）。
   - `startBroadcast(paneIds)` 接受任意标签内至少 2 个已连接窗格（去重、仍要求 `sessionId` 存在且 `status === 'connected'`）。
   - 新增 `isTabBroadcasting(tabId)`：判断标签是否含广播成员。
   - `closeTab` 不再因关闭广播标签直接退出，而是按成员收缩：移除该标签内成员，剩余成员不足 2 个才自动退出。
2. **广播入口与选择面板（`BroadcastControl.vue`）**
   - 入口可用条件改为「全部标签已连接会话总数 ≥ 2」。
   - 面板按标签分组列出所有标签的已连接会话；默认勾选当前焦点窗格（若其已连接）。
   - 广播进行中面板仅按标签分组显示当前成员（只读勾选）与「退出广播」。
3. **视觉标识与提示条（`WorkspaceGrid.vue`、`App.vue`、`i18n.ts`）**
   - 标签栏中所有包含广播成员的标签都显示「广播中」徽标。
   - 含至少一个广播成员的标签在窗格网格顶部显示提示条（全局已连接成员数 + 提示 + 退出广播按钮）；不含成员的标签不显示提示条，避免误以为该标签输入会广播。
   - `broadcast.noSessions` 文案由「当前标签没有已连接的会话」改为「没有已连接的会话」，中英同步。
4. **测试（`components/__tests__/workspace.test.ts`）**
   - 更新 store 广播校验：跨标签可开启、目标解析、跨标签成员标签徽标判定、关闭含部分成员标签后的收缩/退出。
   - 更新 `BroadcastControl` 测试：面板按标签分组列出跨标签会话、跨标签开始广播、广播中仅显示成员。
   - 补充 `WorkspaceGrid` 测试：成员标签显示提示条、非成员标签不显示。

## 安全边界

- 广播仍只复用现有键盘输入通道 `window.api.sendInput`，仅转发用户实际键入的按键字节，不自动注入或回车。
- 只有显式勾选且已连接的会话成为成员，至少 2 个；会话断连、替换、重连中、窗格/标签关闭时自动移出，不足 2 个自动退出。
- 非成员窗格输入仍只发往自身会话；ZMODEM 与右键快捷命令保持只发本窗格会话。

## 影响

- 渲染层：`src/renderer/src/workspace/broadcast.ts`、`stores/workspace.ts`、`components/BroadcastControl.vue`、`components/workspace/WorkspaceGrid.vue`、`App.vue`、`i18n.ts`。
- 测试：`src/renderer/src/components/__tests__/workspace.test.ts`。
