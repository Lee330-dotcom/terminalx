# 执行日志（execution-log.md）

## 2026-12-15

- 创建 change `mcp-client`（proposal / design / tasks / specs），`openspec validate --strict` 通过。
- 实现：
  - 共享层：新增 `src/shared/mcpClient.ts`（服务/参数/密钥键名/URL 校验与归一化、上限常量、审计参数脱敏 `sanitizeAuditArgs`、摘要 `summarizeAuditText`）；`src/shared/types.ts` 新增 `Settings.mcpClientServers`、外部 MCP 配置/输入/视图/测试/审计类型、`AiChatEvent`/`AiChatMessage` 的 MCP 字段及 6 个 IPC 通道与 `RendererApi` 方法。
  - 存储与凭据：`settingsStore.ts` 默认 `mcpClientServers: []`，读取/更新/恢复归一化并持久化；`credentialVault.ts` `SecretPayload.mcpClient` 承载 `env`/`headers`，密钥键 `mcp-client:<serverId>`；新增 `src/main/store/mcpClientAuditStore.ts`（上限 200、倒序、清空、损坏降级、写入串行化）。
  - 外部客户端：新增 `src/main/mcp/mcpClientManager.ts`——`defaultMcpClientConnector` 基于 `@modelcontextprotocol/sdk` 的 `Client` + `StdioClientTransport` / `StreamableHTTPClientTransport`（stdio 合并默认环境变量与密钥 env，HTTP 附带请求头）；`McpClientManager` 提供 `listServers/loadSecrets/ensureRuntime/connectRuntime/listTools/callTool/saveServer/deleteServer/testServer/reload/dispose/recordAudit/listAudit/clearAudit`：懒连接与运行时缓存、配置签名变化重连、同签名失败不反复重试、单服务失败隔离、`onClose` 断连标错、`callTool` 50KB 首尾截断、工具列表归一化（`[A-Za-z0-9_-]` 名称、schema 退化、64 上限）、表单测试不落盘且临时会话用后即关；修复了归一化工具二次处理丢失 `readOnly`/`destructive` 注解的问题。
  - 主进程装配：`appContext.ts` 构造 manager/audit store 并注入 `AgentService`；`ipc.ts` 新增外部 MCP 保存/删除/测试/列表/审计/清空通道，设置更新或导入后 reload；`index.ts` 退出时 dispose。
  - AI 助手：`agentService.ts` 每轮请求前拉取外部工具并按 `mcp__<serverId>__<sanitized>` 命名合并进 `body.tools`（清洗、64 字符截断、冲突 `_2/_3`、上限 64），外部调用一律 `requiresApproval: true`，按批准/拒绝/参数无效/调用失败/取消/步数上限分支回填历史并写脱敏审计；取消与审批期间断连即时结束；`prompts.ts` 增补外部工具使用与提示注入防护规则。
  - 渲染层：`aiChat.ts`/`aiChatHistory.ts` 记录并持久化 `toolKind`/`mcp`/`mcpResult`（跨 IPC 转普通对象）；`AiPanel.vue` 新增 MCP 工具卡片（徽标、服务 · 工具、参数、允许/拒绝、结果/错误/截断）；`SettingsPanel.vue` MCP 分区新增外部 MCP 服务配置组（列表/启停/测试/编辑/删除/内联表单、密钥键名管理与不回显）；`McpActivityPanel.vue` + `mcpActivity.ts` 新增始终可见的外部工具调用审计区与清空；`i18n.ts` 中英键对齐。
- 验证：
  - `npm run typecheck` 通过（node + web）。
  - `npx vitest run`：61 文件 / 676 用例全部通过（新增 `src/shared/__tests__/mcpClient.test.ts` 14 例、`src/main/store/__tests__/mcpClientAuditStore.test.ts` 5 例、`src/main/mcp/__tests__/mcpClientManager.test.ts` 27 例，扩展 `agentService.test.ts` 19 例、`settingsStore.test.ts` 3 例、`SettingsPanel.test.ts` 2 例、`aiChatHistory.test.ts` 2 例；覆盖 3 服务工具合并、密钥只入 vault 不回显、强制审批、拒绝、错误/截断、取消、步数上限、审计脱敏、失败隔离、重载与删除）。
  - `npx openspec validate mcp-client --strict` 通过；触碰文件 prettier 格式化完成。
- 用户预览确认通过（2026-12-15）。
