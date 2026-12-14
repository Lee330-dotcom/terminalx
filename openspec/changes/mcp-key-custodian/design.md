# 设计：MCP 密钥托管（按连接授权 + 审计 + 活动网格）

## 1. 总体结构

```
外部 Agent ──HTTP+Bearer──► mcpService.ts ──► ConnectionManager.exec(…, onOutput)
                                 │                    │
                                 │ 授权校验            │ 增量输出回调
                                 │ (mcpAccess)         ▼
                                 ├──► mcpAuditStore.ts   节流合并 → ev:mcp:activity
                                 │      (mcp-audit.json)
                                 └──► ctx.settings / connections

渲染层
┌────────────────────────────┐
│ App.vue 标题栏「MCP 活动」徽标 │──► McpActivityPanel.vue（抽屉）
│ stores/mcpActivity.ts       │      进行中任务（实时输出）+ 审计记录
│ SettingsPanel「开放主机」     │──► connSetMcpAccess
└────────────────────────────┘
```

## 2. 关键决策

### 2.1 按连接授权：默认放行，逐连接关闭

`ConnectionMeta.mcpAccess: boolean`，旧数据在 `connectionStore.load()` 中归一化为 `true`（升级不改变现有 MCP 行为）；新连接表单不暴露该字段，统一在「设置 → MCP → 开放主机」管理。

理由：MCP 用户升级后工作流不被打断；安全诉求通过"主动把敏感主机关掉"满足。清单式管理比散落在连接表单里更容易整体审视。

校验点（全部在主进程 MCP 层，不依赖渲染层）：

| 工具 | 未授权时的行为 |
| --- | --- |
| `list_connections` | 直接从结果中过滤 |
| `list_sessions` | 按 session.connectionId 查连接，未开放则过滤（本地会话不经 MCP 列出，不受影响） |
| `exec_command` / `sftp_list` / `sftp_upload` / `sftp_download` | 返回结构化错误「该主机未对 MCP 开放」，不执行任何远端操作 |
| `read_terminal` | 按会话所属连接校验，未开放则拒绝 |

新增 IPC `connSetMcpAccess(id, enabled)`，走 `connectionStore.setMcpAccess`（仿 `toggleFavorite`），不复用 `updateConnection` 以免裹挟凭据语义。

### 2.2 审计：每次 exec_command 尝试一条，落盘上限 200

```ts
interface McpAuditEntry {
  id: string
  timestamp: number
  caller: string            // User-Agent 截断 80 字符，缺省 'unknown'
  connectionId: string
  connectionName: string
  host: string
  command: string
  decision: 'auto' | 'approved' | 'rejected' | 'denied'
  ok: boolean
  exitCode: number | null
  durationMs: number
  summary: string           // stdout 首行或错误信息，截断 200 字符
}
```

- `auto`：策略直接放行；`approved`：用户确认后执行；`rejected`：策略/用户/超时拒绝；`denied`：连接未对 MCP 开放或连接不存在。
- 拒绝路径同样记录——审计的价值在于"查得到没做成什么、为什么"。
- 存储 `mcp-audit.json`（userData），复用 `jsonFile.ts` 的 `readJson/writeJsonAtomic`，新增时裁剪最旧记录，列表按时间倒序。
- 调用方识别：MCP 无状态、单 token，无法区分具体客户端身份；记录 HTTP `User-Agent` 作为尽力而为的标识，文档与 UI 不承诺其可靠性。

### 2.3 活动网格：主进程内存态 + 事件推送

- `McpService` 维护 `active: Map<executionId, { connectionId, connectionName, command, caller, startedAt, outputTail }>`；`listMcpActivity()` 供面板打开时补齐已在进行中的任务。
- 事件 `ev:mcp:activity`（广播到所有窗口）：
  - `exec-start`：executionId、连接、命令、caller、startedAt
  - `exec-output`：增量文本（stdout/stderr 合并），主进程按 120ms 节流合并小 chunk，`outputTail` 保留最后 4KB
  - `exec-end`：ok、exitCode、durationMs
- `ConnectionManager.exec` 增加可选第四参 `onOutput(chunk, channel)`，仅在 `data` 回调里转发，不改变既有行为；AI/MCP 之外无调用方受影响。
- 渲染层 store 维护运行中列表与各自输出尾；面板关闭时不缓存大量输出（只保留最近任务摘要），打开时以 `listMcpActivity()` 补齐。

### 2.4 入口与面板形态

- 标题栏右侧新增「MCP 活动」按钮（`Cpu` 图标），徽标 = 当前进行中执行数（0 时隐藏徽标）。**常驻可见**——满足"功能入口要可见"，同时 MCP 关闭时点击面板会提示到设置开启。
- 面板用 `el-drawer`（右侧 560px）：上半「进行中」卡片（连接名、caller、命令、已运行时长、实时输出尾，滚动自动贴底）；下半「审计记录」列表（时间、caller、主机、命令、决议徽章、退出码/耗时），右上「清空」。
- 全部文案进 i18n（中英）。

### 2.5 错误语义

- 未授权连接：`execErrorResult('该主机未对 MCP 开放')` 等结构化返回，Agent 可读。
- 审计写入失败不阻塞命令执行（catch 后 console.error），审计是旁路。

## 3. 数据结构变更（摘要）

- `src/shared/types.ts`：`ConnectionMeta.mcpAccess`、`McpAuditEntry`、`McpActivityEvent`、`IpcChannels.{connSetMcpAccess, mcpAuditList, mcpAuditClear, mcpActivityList, evMcpActivity}`、`RendererApi.{setConnectionMcpAccess, listMcpAudit, clearMcpAudit, listMcpActivity, onMcpActivity}`
- `McpService` 构造签名：`new McpService(ctx, emitActivity)`（与 TunnelService / SftpService 的 sink 注入保持一致，便于测试）

## 4. 测试策略

- `mcpAuditStore.test.ts`：追加持久化、倒序、超过 200 条裁剪最旧、清空。
- `mcpService.test.ts` 扩展：mock ctx 增加 `mcpAudit` 与连接 `mcpAccess`；验证 `list_connections` 过滤、`exec_command` 对未授权连接返回错误且不执行、拒绝/批准/自动三种路径各落一条审计、活动事件按 start→output→end 顺序发出。
- `connectionStore`：归一化默认 `mcpAccess=true`、`setMcpAccess` 生效（并入既有测试文件）。
