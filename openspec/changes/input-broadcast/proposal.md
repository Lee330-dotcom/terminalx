# 提案（proposal.md）

## 背景

A10「输入广播」要求：多选会话后开启广播模式，键盘输入同步下发到所有选中会话（对标 iTerm2 broadcast input），广播时终端角标醒目提示。

验收：

- 可随时退出；
- 广播会话有视觉标识防止误操作。

## 变更范围

1. **广播状态与路由（渲染层）**
   - 新增纯函数模块 `src/renderer/src/workspace/broadcast.ts`：广播状态结构、空状态、输入分发 `dispatchSessionInput`（按目标会话逐个发送，去重；未参与广播时只发当前会话）。
   - `stores/workspace.ts`：新增 `broadcast` 状态（`active` / `paneIds` / `tabId`）与动作：`connectedPanesInTab`、`startBroadcast`、`stopBroadcast`、`isPaneBroadcasting`、`broadcastTargetsFor`、`pruneBroadcast`。
   - 广播仅限同一标签内 2 个及以上已连接会话（SSH / 本地终端皆可）；会话关闭、替换、断连、重连、窗格/标签关闭时自动剔除成员，成员不足 2 个自动退出广播。
2. **终端输入路径**
   - `TerminalView.vue` 新增 `broadcastTargets` 属性；键盘输入（含命令提示 Tab 补全）经 `dispatchSessionInput` 发往所有目标会话；ZMODEM 协议流与右键 Snippet 不受影响。
   - `TerminalPane.vue` 计算所属窗格的广播目标并传给 `TerminalView`，在标题栏显示醒目「广播中」角标，并为广播窗格加高亮边框与标题栏底色。
3. **广播入口、选择面板与提示条**
   - 新增 `components/BroadcastControl.vue`：标签栏右侧常驻「广播」入口；弹出面板列出当前标签已连接会话供多选（至少 2 个才可开始）；广播进行中面板提供退出；点击外部或切换标签关闭面板。
   - `WorkspaceGrid.vue`：广播进行中在窗格网格顶部显示提示条（目标数量 + 提示文案 + 退出广播按钮）。
   - `App.vue`：标签栏挂载 `BroadcastControl`；广播所属标签显示「广播中」小徽标。
   - `i18n.ts`：中英键对齐。
4. **测试**
   - `src/renderer/src/workspace/__tests__/broadcast.test.ts`：`dispatchSessionInput` 普通/广播/去重/空目标。
   - `store` 测试（`components/__tests__/workspace.test.ts` 扩展）：启动校验（不足 2 / 未连接 / 跨标签）、目标解析、退出、断连剔除、关闭窗格/关闭会话/替换会话/关闭标签自动收尾。
   - 组件测试：`BroadcastControl` 多选开启/退出/禁用态；`TerminalPane` 广播角标与目标透传；`WorkspaceGrid` 提示条与退出。

## 安全边界

- 广播只复用现有键盘输入通道 `window.api.sendInput`，不新增命令注入面；不自动注入或回车，仅转发用户实际键入的按键字节。
- 仅广播当前标签内已连接且被显式勾选的会话，至少 2 个；状态变化自动收缩/退出，避免误发到已断连或未选中的会话。
- 切换标签不会把其他标签的会话纳入广播；广播成员与退出入口始终可见。

## 影响

- 渲染层：`src/renderer/src/workspace/broadcast.ts`（新增）、`stores/workspace.ts`、`components/TerminalView.vue`、`components/workspace/{TerminalPane,WorkspaceGrid}.vue`、`components/BroadcastControl.vue`（新增）、`App.vue`、`i18n.ts`。
- 测试：新增 `workspace/__tests__/broadcast.test.ts`，扩展 `components/__tests__/workspace.test.ts`。
