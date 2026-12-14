## Why

`docs/feature-requirements.md` 的 B1（P0，核心卖点）要求把内置 MCP Server 做成**可被信任的托管方**：外部 AI Agent 经 MCP 操作主机时凭据零泄露（现状已满足）、**用户能选择哪些主机对 MCP 开放**、**每次执行都有审计留痕**、**应用内能实时看到 Agent 正在做什么**。

现状缺口（`src/main/mcp/mcpService.ts`）：

1. **没有按连接授权**。Bearer token 是唯一门槛，持有 token 的一方可以操作所有已保存连接，用户无法把敏感主机排除在外。`list_connections` 也会把所有主机（含内网核心机）暴露给 Agent。
2. **没有审计**。`exec_command` 只在主进程 console 打一行「已获批准/被拒绝」，不落盘、不可回看，无法回答「上周 Agent 在哪台机器上执行过什么」。
3. **没有活动可见性**。Agent 正在连接哪台主机、在执行什么命令、输出了什么，用户在应用内完全看不到——这正是 Termalin key custodian 的卖点形态。

## What Changes

- **按连接授权**：`ConnectionMeta` 新增 `mcpAccess`（默认 `true`，保持现有行为），设置面板 MCP 区块新增「开放主机」列表，逐连接开关。MCP 层强校验：未开放连接不出现在 `list_connections`，`exec_command` / `sftp_*` / `read_terminal`（按其会话所属连接）一律拒绝；`list_sessions` 过滤掉未开放连接上的会话。
- **执行审计**：每次 `exec_command` 尝试（含策略拒绝、用户拒绝、未授权拒绝、超时失败、正常完成）追加一条审计记录：时间、调用方（User-Agent）、主机、命令、决议、退出码、耗时、结果摘要。落盘 `mcp-audit.json`，上限 200 条（FIFO）。
- **Agent 活动网格**：MCP 执行中的命令实时推送 `exec-start` / `exec-output`（节流增量输出）/ `exec-end` 事件；标题栏新增「MCP 活动」入口（活动数徽标），打开面板可看到进行中任务的连接、命令、调用方与实时输出，以及审计记录列表（可清空）。
- **范围界定**：本变更**不**做多 token / 按调用方区分的授权（沿用单一 Bearer token，调用方仅记录 User-Agent）；**不**审计 `sftp_*` / `read_terminal`（B1 只要求 exec_command 审计）；**不**做审计导出（后续 B4/审计报表再扩）。

## Capabilities

### New Capabilities
- `mcp-key-custodian`: MCP 对主机的访问范围可由用户逐连接控制；每次命令执行可审计回放；Agent 的实时活动在应用内可见。

### Modified Capabilities
（无：现有 `openspec/specs/` 能力均未定义 MCP 行为。）

## Impact

- **主进程**
  - 新增 `src/main/store/mcpAuditStore.ts`：审计记录持久化（jsonFile 模式，上限 200 条）
  - 修改 `src/main/mcp/mcpService.ts`：连接授权校验、审计记录、活动事件与输出节流、调用方识别
  - 修改 `src/main/ssh/connectionManager.ts`：`exec` 增加可选 `onOutput` 回调（增量输出）
  - 修改 `src/main/store/connectionStore.ts`：`mcpAccess` 归一化与 `setMcpAccess`
  - 修改 `src/main/appContext.ts`、`src/main/ipc.ts`：装配审计 store、活动事件广播、新 IPC
- **共享类型**
  - `src/shared/types.ts`：`ConnectionMeta.mcpAccess`、`McpAuditEntry`、`McpActivityEvent`、新 IPC 通道与 `RendererApi` 方法
- **渲染层**
  - 新增 `src/renderer/src/stores/mcpActivity.ts`、`src/renderer/src/components/McpActivityPanel.vue`
  - 修改 `src/renderer/src/App.vue`：标题栏入口（徽标）+ 活动面板
  - 修改 `src/renderer/src/components/SettingsPanel.vue`：MCP 区块「开放主机」逐连接开关
  - 修改 `src/renderer/src/i18n.ts`：中英文案
- **测试**
  - 新增 `src/main/store/__tests__/mcpAuditStore.test.ts`（上限/排序/清空）
  - 扩展 `src/main/mcp/__tests__/mcpService.test.ts`（授权过滤与拒绝、审计落盘、活动事件）
