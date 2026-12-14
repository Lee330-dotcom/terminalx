# 执行日志（execution-log.md）

## 2026-12-14

- 创建 change `mcp-key-custodian`（proposal / design / tasks / specs），`openspec validate --strict` 通过。
- 实现：
  - 共享类型：`ConnectionMeta.mcpAccess`、`McpAuditEntry`、`McpActivityEvent`、`McpActiveExecution`、新 IPC 通道与 `RendererApi` 方法。
  - 主进程：新增 `McpAuditStore`（200 条上限、FIFO、倒序、损坏降级为空）；`ConnectionStore` 归一化 `mcpAccess` 与 `setMcpAccess`；`ConnectionManager.exec` 增加 `onOutput` 增量输出回调。
  - `McpService`：构造签名 `(ctx, emitActivity)`；按连接授权（list_connections / list_sessions / exec / sftp / read_terminal 全链路校验）；exec_command 全路径审计（auto/approved/rejected/denied）；活动事件 exec-start / 120ms 节流 exec-output / exec-end（异常也发 end）。
  - 装配：`appContext` 注册审计 store 与活动广播；`ipc.ts` 新增 4 个通道；`preload` 暴露 4 方法 + 事件订阅。
  - 渲染层：`stores/mcpActivity.ts`、`McpActivityPanel.vue`（实时输出贴底、审计列表、清空）；`App.vue` 标题栏「MCP」入口带进行中徽标；`SettingsPanel.vue`「开放主机」逐连接开关；i18n 中英各 +24 键。
- 验证：
  - `npm run typecheck` 通过（node + web）。
  - `npx vitest run`：47 文件 / 472 用例全部通过（新增 mcpAuditStore 5 例、mcpService 授权/审计/活动 3 例、connectionStore mcpAccess 3 例）。
  - i18n 双语键数 773/773 对齐。
- 待办：`npm run dev` 用户预览（关闭授权后 Agent 不可见、审计与活动面板实时刷新）。
