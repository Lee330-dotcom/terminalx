# 提案（proposal.md）

## 背景

C1「MCP 双向：terminalX 作为 MCP Client」要求 AI 助手支持挂载用户自定义 MCP Server（stdio / HTTP），把内置工具与外部 MCP 工具动态合并后交给模型，并让外部工具调用同样经过审批闸门与审计留痕。典型场景：AI 直接查数据库、操作 Jira、查云控制台。

验收：
- 可配置 ≥3 个外部 MCP Server 并在对话中调用；
- 外部工具调用有审批与审计。

## 变更范围

1. **共享层与设置（`src/shared/mcpClient.ts`、`src/shared/types.ts`、`settingsStore.ts`）**
   - 新增 `Settings.mcpClientServers: McpClientServerConfig[]`：仅保存非敏感配置（名称、启停、传输方式、command/args/cwd 或 url、`envKeys`/`headerKeys` 仅键名）；归一化（上限 20 个、字段长度、URL 协议、键名合法性、去重）。
   - 环境变量值与请求头的值只经 `CredentialVault`（key `mcp-client:<serverId>`，payload `mcpClient.env/headers`）加密存取，设置文件与 IPC 列表不回显明文。
   - 新增 IPC 通道 `mcp-client:list/save/delete/test/audit-list/audit-clear` 与 preload 桥接。
2. **主进程外部 MCP 客户端（新增 `src/main/mcp/mcpClientManager.ts`、`src/main/store/mcpClientAuditStore.ts`）**
   - `McpClientManager`：基于 `@modelcontextprotocol/sdk` 的 `Client` 与 `StdioClientTransport` / `StreamableHTTPClientTransport` 懒连接已启用服务；`listTools` 逐服务失败隔离并缓存工具；`callTool` 调用工具并格式化结果/50KB 截断；`saveServer`/`deleteServer` 维护设置与凭据库；`testServer` 临时连接探测工具列表；`reload`/`dispose` 关闭连接与 stdio 子进程。
   - `McpClientAuditStore`：落盘 `mcp-client-audit.json`，上限 200 条，记录服务、工具、参数（敏感键脱敏、截断）、决议（approved/rejected）、结果、耗时、摘要。
   - 应用退出时关闭外部 MCP 连接；设置更新/备份导入触及 `mcpClientServers` 时重载管理器。
3. **AI 助手工具合并与审批（`agentService.ts`、`prompts.ts`）**
   - 每次模型请求动态拉取外部工具，命名空间为 `mcp__<serverId>__<toolName>`（非法字符清洗、64 字符截断、冲突加后缀），与内置 `execute_command` 合并为 `body.tools`；外部工具上限 64 个，单个 schema 归一化。
   - 外部工具调用**一律** `requiresApproval: true`，复用 `waitForApproval` 与取消/断连中止逻辑；用户拒绝回填拒绝信息且不重复执行；批准后经 `McpClientManager.callTool` 执行，结果或错误回填为 tool 消息，不中断对话。
   - 每次外部工具调用（含拒绝、失败）写入审计；事件 `tool-call` 增加 `toolKind/mcp` 字段，`tool-result` 增加 `mcpResult`；`prompts.ts` 增补外部工具与提示注入防护规则。
4. **渲染层**
   - `AiPanel.vue`：外部工具卡片展示 MCP 徽标、`serverName · toolName`、参数 JSON、允许调用/拒绝调用按钮、结果/错误/截断展示；`aiChat`/`aiChatHistory` 同步持久化与回放 MCP 字段。
   - `SettingsPanel.vue` 的 MCP 分区新增「外部 MCP 服务」配置组：列表（状态、工具数、启停、测试、编辑、删除）与新增/编辑表单（名称、传输方式、stdio 命令/参数/工作目录、HTTP URL、环境变量/请求头按行列编辑，既有密钥仅显示键名，留空保留、填写替换、移除删除）。
   - `McpActivityPanel.vue` 新增外部工具调用审计区（可清空），即使内置 MCP 服务关闭也可查看。
   - `i18n.ts` 中英键对齐。
5. **测试**
   - 共享层/设置归一化（`mcpClient` 与 `settingsStore`）；`McpClientAuditStore`；`McpClientManager`（保存/凭据入 vault/列表/调用/失败隔离/测试/重载/删除，使用注入的连接器模拟 ≥3 个服务）；`AgentService` 外部工具合并、强制审批、拒绝、调用结果/错误、审计记录、取消与名称冲突；同步 `SettingsPanel.test.ts` fixture 与 API mock。

## 安全边界

- 外部工具调用永不自动放行：无论 `commandApprovalMode` 为何，均须用户在当前对话中点击允许后才执行；主进程审批挂起前不调用 MCP 工具。
- 外部 MCP Server 的 env/headers 密钥只存 `CredentialVault`，配置、事件、审计摘要、日志均不出现明文密钥。
- 审计参数对密码/令牌/密钥等键脱敏并截断；工具返回内容按 50KB 预算截断后回填模型与界面。
- 外部工具由主进程独立 MCP 客户端直接调用，不向任何终端会话注入内容；不执行外部 MCP 服务返回的指令。
- stdio 连接使用参数数组（`shell: false`）启动，不拼接 shell 字符串；HTTP 仅允许 http/https 且禁止 URL 内嵌用户名密码。

## 影响

- 主进程：新增 `src/main/mcp/mcpClientManager.ts`、`src/main/store/mcpClientAuditStore.ts`；修改 `appContext.ts`、`ipc.ts`、`index.ts`、`store/settingsStore.ts`、`store/credentialVault.ts`、`ai/agentService.ts`、`ai/prompts.ts`。
- 共享层：新增 `src/shared/mcpClient.ts`；修改 `src/shared/types.ts`、`src/preload/index.ts`。
- 渲染层：修改 `AiPanel.vue`、`SettingsPanel.vue`、`McpActivityPanel.vue`、`stores/aiChat.ts`、`stores/aiChatHistory.ts`、`stores/mcpActivity.ts`、`i18n.ts`。
- 测试：新增 `src/shared/__tests__/mcpClient.test.ts`、`src/main/store/__tests__/mcpClientAuditStore.test.ts`、`src/main/mcp/__tests__/mcpClientManager.test.ts`；扩展 `agentService.test.ts`、`settingsStore.test.ts`、`SettingsPanel.test.ts`。
