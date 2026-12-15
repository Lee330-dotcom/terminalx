# 实施任务（tasks.md）

## 1. 共享层与设置

- [x] 1.1 新增 `src/shared/mcpClient.ts`：归一化、校验与常量（服务/参数/密钥键名/URL/上限）
- [x] 1.2 `src/shared/types.ts`：`Settings.mcpClientServers`、外部 MCP 配置/视图/测试/审计类型、`AiChatEvent`/`AiChatMessage` MCP 字段、IPC 通道与 `RendererApi`
- [x] 1.3 `settingsStore.ts`：默认 `[]`，读取/更新/恢复归一化；`credentialVault.ts` `SecretPayload.mcpClient`
- [x] 1.4 `preload/index.ts` 暴露外部 MCP 管理与审计方法

## 2. 主进程外部 MCP 客户端

- [x] 2.1 新增 `src/main/store/mcpClientAuditStore.ts`（上限 200、倒序、清空、容错）
- [x] 2.2 新增 `src/main/mcp/mcpClientManager.ts`：SDK stdio/HTTP 连接、懒连接与工具缓存、失败隔离、callTool 格式化/截断、save/delete/test/reload/dispose、凭据 vault 存取、审计代理与参数脱敏
- [x] 2.3 `appContext.ts` 装配 manager 与审计 store，注入 `AgentService`；`ipc.ts` 新增通道并在设置更新/导入变更时 reload；`index.ts` 退出时 dispose

## 3. AI 助手工具合并、审批与审计

- [x] 3.1 `agentService.ts`：外部工具动态拉取与命名空间（清洗/截断/冲突）、每次请求合并 `body.tools`
- [x] 3.2 外部工具调用一律审批，拒绝/批准/失败回填与审计记录，取消与步数上限兼容
- [x] 3.3 `prompts.ts` 增补外部工具使用与提示注入防护规则

## 4. 渲染层

- [x] 4.1 `aiChat.ts` / `aiChatHistory.ts`：MCP 工具调用与结果状态、持久化/回放字段
- [x] 4.2 `AiPanel.vue`：MCP 工具卡片（徽标、服务·工具、参数、允许/拒绝、结果/错误/截断、状态）
- [x] 4.3 `SettingsPanel.vue` MCP 分区新增外部 MCP 服务配置组（列表/启停/测试/编辑/删除/新增表单与密钥键名管理）
- [x] 4.4 `McpActivityPanel.vue` + `mcpActivity.ts`：外部工具调用审计区与清空
- [x] 4.5 `i18n.ts` 中英键对齐

## 5. 测试与验证

- [x] 5.1 `mcpClient.test.ts`：归一化/校验/上限/脱敏（如需）
- [x] 5.2 `mcpClientAuditStore.test.ts`：追加/倒序/上限/清空/损坏容错
- [x] 5.3 `mcpClientManager.test.ts`：3 服务配置与工具合并、密钥入 vault 不回显、失败隔离、调用/截断/错误、测试、重载、删除
- [x] 5.4 `agentService.test.ts` 扩展：动态合并、强制审批、拒绝、结果/错误回填、审计、取消、名称冲突
- [x] 5.5 `settingsStore.test.ts` 与 `SettingsPanel.test.ts` fixture/mock 同步
- [x] 5.6 `npm run typecheck` + `npx vitest run` 全绿；触碰文件 prettier
- [x] 5.7 `npx openspec validate mcp-client --strict`
- [x] 5.8 `npm run dev` 用户预览确认
- [x] 5.9 提交并更新 `execution-log.md`
