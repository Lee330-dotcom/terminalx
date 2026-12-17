// 主进程与渲染进程共享的类型定义。凭据字段只允许出现在 renderer -> main 的
// 输入参数中，任何 main -> renderer 的响应都不得包含凭据。

export type AuthType = 'password' | 'privateKey'

/** 界面外观模式：浅色 / 深色 / 跟随系统 */
export type ThemeMode = 'light' | 'dark' | 'system'
/** 界面风格：经典 / 纸墨（Winc 式纸感编辑风）/ 深空（Termius 式深蓝终端风）/ 信号实验室（技术杂志风）/
 * 磷光绿（复古终端）/ 静蓝工业（Linear 风）/ 苔纸（素简手册）/ 黑金（夜航仪表） */
export type UiSkin =
  'default' | 'winc' | 'termius' | 'signal' | 'phosphor' | 'linear' | 'moss' | 'noir'
/** 命令确认模式：auto=只读白名单自动、写命令确认；ask=每条命令都确认；full=全部直接执行 */
export type CommandApprovalMode = 'auto' | 'ask' | 'full'

/** 命令自动放行规则条目（由审批历史学习或手动添加） */
export interface CommandAllowlistEntry {
  id: string
  /** 规范化模式：`exe *` 或 `exe verb *` */
  pattern: string
  /** 最近一次被批准的命令示例 */
  sample: string
  /** 累计批准次数 */
  approvedCount: number
  source: 'learned' | 'manual'
  enabled: boolean
  createdAt: number
  updatedAt: number
}
/** 终端光标样式 */
export type TerminalCursorStyle = 'block' | 'bar' | 'underline'

export interface ConnectionMeta {
  id: string
  name: string
  groupId: string | null
  host: string
  port: number
  username: string
  authType: AuthType
  remark: string
  color: string
  favorite: boolean
  createdAt: number
  updatedAt: number
  /** 连接超时（毫秒），null 表示默认 15000 */
  timeoutMs: number | null
  /**
   * 跳板连接链（有序）：第一项是最外层入口，逐级中转到本连接。
   * 只存连接标识，凭据仍从凭据库按连接 ID 取。
   */
  jumpChain: string[]
  /** 是否对内置 MCP Server 开放（默认开放；关闭后 Agent 不可见/不可操作） */
  mcpAccess: boolean
}

export interface ConnectionInput {
  name: string
  groupId: string | null
  host: string
  port: number
  username: string
  authType: AuthType
  /** 仅密码认证，null 表示不修改已有凭据 */
  password?: string | null
  /** 仅私钥认证；keyFile 与 keyContent 二选一 */
  privateKeyFile?: string
  privateKeyContent?: string
  passphrase?: string
  remark?: string
  color?: string
  /** 连接超时（毫秒），null/缺省表示默认 15000 */
  timeoutMs?: number | null
  /** 跳板连接链（有序），缺省表示直连 */
  jumpChain?: string[]
  /** 是否对 MCP 开放，缺省沿用原值（新建默认开放） */
  mcpAccess?: boolean
}

export interface ConnectionGroup {
  id: string
  name: string
  order: number
}

export interface ConnectionWithStatus extends ConnectionMeta {
  online: boolean
}

export interface ProbeTarget {
  id: string
  host: string
  port: number
}

export interface ProbeResult {
  id: string
  latencyMs: number | null
}

export interface ConnectionTestResult {
  ok: boolean
  error?: string
  durationMs?: number
}

export interface Settings {
  mcpEnabled: boolean
  mcpPort: number
  mcpToken: string
  /** 被禁用的 MCP 工具名（不注册到 server） */
  mcpDisabledTools: string[]
  /** MCP 写命令执行确认的等待上限（毫秒），超时按拒绝处理 */
  mcpConfirmTimeoutMs: number
  /** 主题色（hex），应用到 Element Plus 主色与界面强调色 */
  themeColor: string
  /** 主背景色（hex） */
  backgroundColor: string
  /** 顶部导航栏背景色（hex） */
  navColor: string
  /** 外观模式：浅色 / 深色 / 跟随系统 */
  themeMode: ThemeMode
  /** 界面风格 */
  uiSkin: UiSkin
  /** 界面字体，空串表示系统默认 */
  uiFont: string
  /** 窗口不透明度（60-100） */
  windowOpacity: number
  /** 界面缩放百分比（80-140） */
  uiScale: number
  /** 终端字体族，空串表示内置默认等宽字体栈 */
  terminalFontFamily: string
  /** 终端字号（10-24） */
  terminalFontSize: number
  /** 终端行高倍数（1.0-2.0） */
  terminalLineHeight: number
  /** 终端光标样式 */
  terminalCursorStyle: TerminalCursorStyle
  /** 终端光标闪烁 */
  terminalCursorBlink: boolean
  /** 开机自启动 */
  autoLaunch: boolean
  /** 禁用硬件加速（重启后生效） */
  disableHardwareAcceleration: boolean
  /** 阻止系统休眠 */
  blockSystemSleep: boolean
  /** 关闭按钮行为：quit 退出程序 / hide 隐藏到 Dock 保留会话 */
  closeButtonAction: 'quit' | 'hide'
  /** 退出前弹确认框（仅关闭按钮行为为「退出程序」时生效） */
  confirmOnClose: boolean
  /** 界面语言 */
  language: 'zh-CN' | 'en-US'
  /** OpenAI 兼容服务地址，如 https://api.openai.com/v1 */
  aiBaseUrl: string
  /** 模型名，空串表示未配置 */
  aiModel: string
  /** MCP 与 AI 助手执行命令的确认模式 */
  commandApprovalMode: CommandApprovalMode
  /** 命令自动放行规则（学习沉淀或手动添加） */
  commandAllowlist: CommandAllowlistEntry[]
  /** 多主机批量 AI 运维的并发主机数（1-20） */
  batchAiConcurrency: number
  /** 外部 MCP 服务配置（仅非敏感字段，环境变量/请求头值只存凭据库） */
  mcpClientServers: McpClientServerConfig[]
  /** 单文件传输大小上限（MB），超过该大小的文件会被拒绝传输 */
  transferSizeLimitMB: number
  /** 传输队列并发数（1-4） */
  transferConcurrency: number
  /** 自动录制会话输出（AES-256-GCM 加密落盘） */
  sessionRecordingEnabled: boolean
  /** 同时写纯文本会话日志（明文，默认关闭） */
  sessionLogEnabled: boolean
  /** 本地终端（local shell）启动配置 */
  localShell: LocalShellConfig
}

/** 会话类型：SSH 远程会话 / 本地终端会话 */
export type SessionType = 'ssh' | 'local'

/** 本地终端启动配置（本轮只用一个默认配置，数据结构预留多 profile） */
export interface LocalShellConfig {
  /** shell 可执行文件路径，空串表示按平台自动选择 */
  shell: string
  /** 启动参数 */
  args: string[]
  /** 启动目录，空串表示用户 Home 目录 */
  cwd: string
  /** 附加环境变量（覆盖同名系统变量） */
  env: Record<string, string>
}

/** 探测到的可用 shell */
export interface LocalShellCandidate {
  /** 可执行文件路径 */
  path: string
  /** 展示名（路径末段） */
  label: string
  /** 探测来源 */
  source: 'env' | 'shells-file' | 'system' | 'windows'
}

// ---- 端口转发 / 隧道 ----

/** 隧道类型：本地转发 / 远程转发 / SOCKS5 动态转发 */
export type TunnelType = 'local' | 'remote' | 'dynamic'

/** 隧道运行状态 */
export type TunnelStatus = 'stopped' | 'starting' | 'running' | 'error'

/** 隧道定义（持久化内容） */
export interface TunnelConfig {
  id: string
  name: string
  /** 绑定的连接 ID */
  connectionId: string
  type: TunnelType
  /** 监听地址：local/dynamic 为本机地址，remote 为远端地址 */
  listenHost: string
  /** 监听端口：0 表示由系统分配（实际端口回写到状态里） */
  listenPort: number
  /** 转发目标：local 为远端目标，remote 为本机目标，dynamic 由 SOCKS 客户端指定 */
  targetHost: string
  targetPort: number
  /** 连接断开后自动重建 */
  autoReconnect: boolean
  /** 应用启动时自动拉起 */
  autoStart: boolean
  createdAt: number
}

/** 隧道新建/编辑入参 */
export interface TunnelInput {
  id?: string
  name: string
  connectionId: string
  type: TunnelType
  listenHost: string
  listenPort: number
  targetHost: string
  targetPort: number
  autoReconnect: boolean
  autoStart: boolean
}

/** 隧道运行时状态 */
export interface TunnelState {
  config: TunnelConfig
  status: TunnelStatus
  /** 失败原因（端口占用、连接断开等） */
  errorMessage?: string
  /** 实际监听端口（listenPort 为 0 时是系统分配值） */
  boundPort?: number
  /** 上行字节数（本地 -> 远端） */
  bytesUp: number
  /** 下行字节数（远端 -> 本地） */
  bytesDown: number
  /** 当前活跃连接数 */
  activeConnections: number
  startedAt?: number
}

// ---- AI 只读分析 ----

export type AiAnalysisKind =
  'selection-explanation' | 'session-summary' | 'connection-diagnosis' | 'command-suggestion'

export interface AiAnalysisRequest {
  /** 渲染进程生成，用于关联流式事件 */
  requestId: string
  kind: AiAnalysisKind
  sessionId?: string
  /** 选段解释的选中文本 */
  selection?: string
  connectionId?: string
  errorMessage?: string
  /** 命令建议的自然语言指令 */
  instruction?: string
}

export interface AiStatus {
  /** Base URL、模型与 API Key 都已配置 */
  configured: boolean
  /** 已保存 API Key（不回传内容） */
  keySet: boolean
  baseUrl: string
  model: string
}

export interface AiChunkEvent {
  requestId: string
  delta: string
}

export interface AiDoneEvent {
  requestId: string
  error?: string
  cancelled?: boolean
}

export interface AiTestResult {
  ok: boolean
  error?: string
  durationMs?: number
}

/** 服务端 /models 目录里的一个模型条目 */
export interface AiModelInfo {
  id: string
  ownedBy?: string
  created?: number
}

export interface AiModelListResult {
  ok: boolean
  models: AiModelInfo[]
  error?: string
  durationMs: number
}

/** 单次诊断探针的执行结果 */
export interface AiDiagnoseProbe {
  /** 探针标识，界面据此取文案：identity-zh / identity-en */
  id: string
  ok: boolean
  /** 响应体里回显的模型名（服务端实际路由到的模型） */
  servedModel?: string
  /** 模型自述里识别出的模型名 */
  reportedModel?: string
  /** 模型原始回答（已截断） */
  answer?: string
  error?: string
  durationMs: number
}

export type AiDiagnoseVerdict = 'match' | 'partial' | 'mismatch' | 'unknown'
export type AiDiagnoseConfidence = 'high' | 'medium' | 'low'

export interface AiDiagnoseResult {
  /** 诊断流程本身是否跑通（配置缺失、请求失败时为 false） */
  ok: boolean
  error?: string
  /** 用户配置里填写的模型名 */
  configuredModel: string
  /** 接口响应回显的模型名 */
  servedModel?: string
  /** 模型自述的模型名 */
  reportedModel?: string
  catalogChecked: boolean
  /** 配置的模型是否出现在 /models 目录中 */
  catalogMatch?: boolean
  /** 目录中同族模型（最多 5 个），便于用户纠正配置 */
  catalogSimilar: string[]
  catalogSize: number
  verdict: AiDiagnoseVerdict
  confidence: AiDiagnoseConfidence
  /** 一致性得分：>=2 一致，>=0.5 存疑，其余不一致 */
  score: number
  probes: AiDiagnoseProbe[]
  durationMs: number
}

// ---- AI 助手（全自动） ----

export type CommandRiskLevel = 'low' | 'medium' | 'high' | 'unknown'

export interface AiChatStartRequest {
  requestId: string
  sessionId: string
  connectionId: string
  text: string
}

export interface AiChatToolResult {
  stdout: string
  stderr: string
  exitCode: number | null
  truncated: boolean
  durationMs: number
}

export type AiChatEvent =
  | { type: 'delta'; requestId: string; delta: string }
  | {
      type: 'tool-call'
      requestId: string
      callId: string
      command: string
      purpose: string
      risk: CommandRiskLevel
      requiresApproval: boolean
      reason?: string
      /** 仅外部 MCP 工具调用时出现；缺省为内置命令 */
      toolKind?: 'mcp'
      mcp?: McpToolCallInfo
    }
  | {
      type: 'tool-result'
      requestId: string
      callId: string
      ok: boolean
      rejected?: boolean
      error?: string
      result?: AiChatToolResult
      mcpResult?: McpToolResultInfo
    }
  | { type: 'step-limit'; requestId: string; limit: number }
  | { type: 'done'; requestId: string; error?: string; cancelled?: boolean }

export interface AppInfo {
  version: string
  platform: string
}

/** AI 助手对话消息：时间线项的持久化子集（只保留语义字段）。 */
export interface AiChatMessage {
  id: string
  role: 'user' | 'assistant' | 'notice' | 'tool'
  text?: string
  command?: string
  purpose?: string
  risk?: CommandRiskLevel
  status?: string
  error?: string
  result?: AiChatToolResult
  toolKind?: 'mcp'
  mcp?: McpToolCallInfo
  mcpResult?: McpToolResultInfo
}

/** 一段助手对话：可持久化、可回看。 */
export interface AiChatConversation {
  id: string
  title: string
  connectionName?: string
  createdAt: number
  updatedAt: number
  messages: AiChatMessage[]
}

export type SessionStatus = 'connecting' | 'connected' | 'disconnected' | 'error'

export interface SessionInfo {
  id: string
  connectionId: string
  title: string
  status: SessionStatus
  errorMessage?: string
}

export interface SessionOpenResult {
  sessionId: string
}

// ---- MCP 工具参数与结果类型 ----

/** MCP 写命令的执行确认请求（主进程 → 渲染层） */
export interface McpCommandConfirm {
  requestId: string
  command: string
  connectionId: string
  connectionName: string
  /** 判定原因，如"'rm' 不在只读白名单内" */
  reason: string
  risk: CommandRiskLevel
}

/** MCP 执行审计条目：每次 exec_command 尝试一条。 */
export interface McpAuditEntry {
  id: string
  timestamp: number
  /** 调用方标识（HTTP User-Agent，缺省 'unknown'） */
  caller: string
  connectionId: string
  connectionName: string
  host: string
  command: string
  /** auto=策略自动放行；approved=用户批准；rejected=策略/用户/超时拒绝；denied=连接未授权或不存在 */
  decision: 'auto' | 'approved' | 'rejected' | 'denied'
  ok: boolean
  exitCode: number | null
  durationMs: number
  /** stdout 首行或错误信息摘要 */
  summary: string
}

/** MCP 实时活动事件（广播到所有窗口）。 */
export interface McpActivityEvent {
  type: 'exec-start' | 'exec-output' | 'exec-end'
  executionId: string
  connectionId: string
  connectionName: string
  command: string
  caller: string
  timestamp: number
  /** exec-output：增量输出文本 */
  output?: string
  /** exec-end：执行结果 */
  ok?: boolean
  exitCode?: number | null
  durationMs?: number
}

// ---- 外部 MCP 客户端（C1） ----

export type McpClientTransport = 'stdio' | 'http'

/** 外部 MCP 服务配置：仅保存非敏感字段，密钥值只存凭据库。 */
export interface McpClientServerConfig {
  id: string
  name: string
  enabled: boolean
  transport: McpClientTransport
  command: string
  args: string[]
  cwd: string
  url: string
  /** 已配置的敏感环境变量名（值仅存凭据库） */
  envKeys: string[]
  /** 已配置的敏感请求头名（值仅存凭据库） */
  headerKeys: string[]
  createdAt: number
  updatedAt: number
}

export interface McpClientServerInput {
  id?: string
  name: string
  enabled?: boolean
  transport: McpClientTransport
  command?: string
  args?: string[]
  cwd?: string
  url?: string
  /** 新增/覆盖的密钥值；缺省或未出现的键保留旧值 */
  env?: Record<string, string>
  removeEnvKeys?: string[]
  headers?: Record<string, string>
  removeHeaderKeys?: string[]
}

export type McpClientServerState = 'idle' | 'connecting' | 'connected' | 'error'

export interface McpClientServerView extends McpClientServerConfig {
  status: McpClientServerState
  toolCount: number
  error?: string
}

export interface McpClientToolInfo {
  name: string
  description: string
}

export interface McpClientTestResult {
  ok: boolean
  durationMs: number
  tools: McpClientToolInfo[]
  error?: string
}

export interface McpClientAuditEntry {
  id: string
  timestamp: number
  serverId: string
  serverName: string
  toolName: string
  /** 参数 JSON：敏感键脱敏、超长截断 */
  args: string
  decision: 'approved' | 'rejected'
  ok: boolean
  durationMs: number
  summary: string
}

/** 外部 MCP 工具调用信息（事件/消息/审计共用） */
export interface McpToolCallInfo {
  serverId: string
  serverName: string
  toolName: string
  /** 参数 JSON 字符串（限长） */
  arguments: string
}

/** 外部 MCP 工具调用结果（回填界面） */
export interface McpToolResultInfo {
  content: string
  isError: boolean
  truncated: boolean
  durationMs: number
}

/** 进行中的 MCP 执行（面板打开时补齐实时列表）。 */
export interface McpActiveExecution {
  executionId: string
  connectionId: string
  connectionName: string
  command: string
  caller: string
  startedAt: number
  /** 最近输出尾（最多 4KB） */
  outputTail: string
}

// ---- MCP 连接信息分享（Agent 工具集成）----

export type McpAgentToolId =
  | 'qoder'
  | 'cursor'
  | 'vscode'
  | 'trae'
  | 'claude-code'
  | 'codex'
  | 'workbuddy'
  | 'gemini'
  | 'antigravity'
  | 'windsurf'

export type McpAgentToolMethod = 'deeplink' | 'file'

export interface McpAgentToolInfo {
  id: McpAgentToolId
  name: string
  method: McpAgentToolMethod
}

export type McpAgentConflict = 'none' | 'same' | 'different'

export interface McpAgentPreview {
  toolId: McpAgentToolId
  name: string
  method: McpAgentToolMethod
  /** 文件类：目标配置文件路径 */
  targetPath?: string
  /** 文件类：将写入的配置片段 */
  snippet?: string
  /** 文件类：同名条目冲突状态；deeplink 类固定 none */
  conflict: McpAgentConflict
  /** 预览失败原因（如现有配置文件解析失败） */
  error?: string
}

export interface McpAgentApplyResult {
  ok: boolean
  error?: string
}

/** 一次服务器资源采样（A5 监控面板）。 */
export interface MetricsSample {
  connectionId: string
  timestamp: number
  /** 0-100 */
  cpuPercent: number
  memUsedBytes: number
  memTotalBytes: number
  diskUsedBytes: number
  diskTotalBytes: number
  /** bytes/s */
  netRxBps: number
  netTxBps: number
}

export type MetricsStatus = 'running' | 'stopped' | 'error'

/** 监控采集事件（广播到所有窗口）。 */
export type MetricsEvent =
  | { type: 'sample'; sample: MetricsSample }
  | { type: 'state'; connectionId: string; status: MetricsStatus; error?: string }

export interface ExecCommandResult {
  stdout: string
  stderr: string
  exitCode: number | null
  truncated: boolean
  durationMs: number
}

export interface SftpEntry {
  name: string
  path: string
  isDirectory: boolean
  size: number
  mode: number
  mtime: number
}

export interface SftpListResult {
  path: string
  entries: SftpEntry[]
}

/** 文件名搜索的事件：match 渐进推送命中项，done/error 收尾 */
export interface SftpSearchEvent {
  searchId: string
  connectionId: string
  type: 'match' | 'done' | 'error'
  /** type=match 时的命中条目 */
  entries?: SftpEntry[]
  /** 结果数达到上限被截断 */
  truncated?: boolean
  /** 用户主动取消 */
  stopped?: boolean
  /** 已扫描的条目数 */
  scanned?: number
  /** 命中总数 */
  total?: number
  /** type=error 时的错误信息 */
  message?: string
}

export interface ReadTerminalResult {
  sessionId: string
  lines: string[]
  totalLines: number
}

export interface TransferResult {
  ok: boolean
  message: string
  bytesTransferred: number
}

// ---- 本地文件浏览 ----

export interface LocalFsEntry {
  name: string
  path: string
  isDirectory: boolean
  size: number
  mtime: number
}

export interface LocalFsListResult {
  path: string
  /** 上级目录；根目录时为 null */
  parentPath: string | null
  entries: LocalFsEntry[]
}

// ---- 传输队列（A6） ----

export type TransferTaskStatus = 'queued' | 'running' | 'paused' | 'done' | 'failed' | 'canceled'

/** 主进程队列中的传输任务快照 */
export interface SftpTaskInfo {
  id: string
  connectionId: string
  direction: 'upload' | 'download'
  localPath: string
  remotePath: string
  transferred: number
  total: number
  status: TransferTaskStatus
  error?: string
  startedAt: number
}

/** 任务状态变化广播（排队 / 暂停 / 继续 / 失败等） */
export interface TransferUpdateEvent {
  transferId: string
  status: TransferTaskStatus
  transferred?: number
  total?: number
  error?: string
}

// ---- 远程文件编辑器 ----

export interface SftpEditContent {
  path: string
  content: string
  /** 文件超过读取上限，内容已截断 */
  truncated: boolean
  /** 文件大小（字节） */
  size: number
  /** 超过上限时不可保存 */
  readOnly: boolean
}

export interface SftpEditSaveResult {
  /** 远端备份文件路径 */
  backupPath: string
  /** 写回字节数 */
  bytes: number
}

// ---- 目录大小统计 ----

export interface SftpDirSizeResult {
  path: string
  bytes: number
  files: number
  dirs: number
  /** 达到条目上限，结果为部分统计 */
  truncated: boolean
}

// ---- SFTP 自然语言助理（B3） ----

/** 助理可用的工具名 */
export type SftpAiToolName = 'sftp_list' | 'sftp_upload' | 'sftp_download' | 'exec_command'

/** 计划阶段模型产出的一个步骤（尚未执行） */
export interface SftpAiPlanStep {
  tool: SftpAiToolName
  args: Record<string, string>
  purpose: string
}

export type SftpAiStepStatus = 'pending' | 'running' | 'ok' | 'failed' | 'rejected'

/** 执行阶段单个步骤的实时状态 */
export interface SftpAiStepInfo {
  callId: string
  tool: string
  /** 给用户看的一行操作描述 */
  label: string
  purpose: string
  status: SftpAiStepStatus
  requiresApproval?: boolean
  reason?: string
  risk?: CommandRiskLevel
  /** 执行结果摘要（列表条数、传输字节、退出码） */
  detail?: string
  /** 截断后的 stdout/stderr（仅失败或有限长度时携带） */
  output?: string
}

export interface SftpAiStartRequest {
  /** 渲染进程生成，用于关联事件 */
  requestId: string
  connectionId: string
  /** 面板当前目录，作为任务上下文 */
  cwd: string
  text: string
}

export type SftpAiEvent =
  | { type: 'delta'; requestId: string; delta: string }
  | { type: 'plan'; requestId: string; summary: string; steps: SftpAiPlanStep[] }
  | ({ type: 'step'; requestId: string } & SftpAiStepInfo)
  | { type: 'done'; requestId: string; error?: string; cancelled?: boolean }

// ---- 多主机批量 AI 运维（B6）----

export interface BatchAiHostMeta {
  connectionId: string
  name: string
  address: string
}

/** 计划步骤：命令原文 + 用途 + 本地策略判定结果 */
export interface BatchAiPlanStep {
  command: string
  purpose: string
  verdict: 'auto' | 'confirm' | 'reject'
  risk: CommandRiskLevel
  reason: string
  requiresApproval: boolean
}

export interface BatchAiStartRequest {
  requestId: string
  connectionIds: string[]
  text: string
}

export type BatchAiStepStatus = 'ok' | 'failed' | 'skipped'

export interface BatchAiStepResult {
  command: string
  purpose: string
  status: BatchAiStepStatus
  exitCode: number | null
  durationMs: number
  output: string
  error?: string
}

export type BatchAiHostStatus = 'pending' | 'running' | 'ok' | 'failed' | 'cancelled'

export interface BatchAiHostResult {
  connectionId: string
  name: string
  address: string
  status: BatchAiHostStatus
  durationMs: number
  error?: string
  steps: BatchAiStepResult[]
}

export type BatchAiEvent =
  | {
      type: 'plan'
      requestId: string
      summary: string
      steps: BatchAiPlanStep[]
      hosts: BatchAiHostMeta[]
      concurrency: number
      highRisk: boolean
    }
  | { type: 'host'; requestId: string; host: BatchAiHostResult }
  | {
      type: 'done'
      requestId: string
      hosts: BatchAiHostResult[]
      error?: string
      cancelled?: boolean
    }

// ---- 导入 ----

export type ImportKind = 'bastion' | 'template'

export interface ImportPreviewRow {
  name: string
  host: string
  port: number
  username: string
  remark: string
}

export interface ImportPreview {
  ok: boolean
  error?: string
  kind: ImportKind
  /** 通过校验且不与已有连接重复的行 */
  rows: ImportPreviewRow[]
  /** 文件里的数据行总数（不含表头与空行） */
  total: number
  /** 与已有连接重复、将被跳过的行数 */
  duplicates: number
  /** 字段缺失或非法、无法导入的行数 */
  invalid: number
  /** 预览用的前几条连接名 */
  samples: string[]
}

export interface ImportResult {
  created: number
  skippedDuplicates: number
  skippedErrors: number
}

export interface ImportPreviewRequest {
  kind: ImportKind
  filePath: string
}

export interface ImportApplyRequest {
  kind: ImportKind
  filePath: string
  /** 堡垒机模式：所有连接共用此密码 */
  password?: string
  /** 堡垒机一键导入：所有连接共用此私钥文件（优先于 password） */
  privateKeyFile?: string
  /** 模板模式：按 host+port+username 匹配各行密码（可选，缺省走空密码） */
  passwordMap?: Record<string, string>
  groupId?: string | null
}

export type BastionImportKeyMode = 'existing' | 'generated'

export type BastionImportStage =
  | 'opening'
  | 'login-required'
  | 'logged-in'
  | 'exporting'
  | 'exported'
  | 'key-page'
  | 'key-select-file'
  | 'key-generating'
  | 'key-created'

export interface BastionImportProgress {
  stage: BastionImportStage
}

export interface BastionImportResult {
  ok: boolean
  cancelled?: boolean
  error?: string
  /** 自动导出的 CSV 文件路径 */
  filePath?: string
  /** 将应用到全部导入连接的私钥文件路径 */
  privateKeyPath?: string
  /** 复用已有密钥 / 新生成密钥并上传公钥 */
  keyMode?: BastionImportKeyMode
}

// ---- 本机密钥管理 ----

/** 私钥来源：已有文件 / 粘贴内容 / 当场生成 */
export type PrivateKeyMode = 'file' | 'content' | 'generate'

/** 生成密钥对的结果：只含公钥与元数据，绝不含私钥明文 */
export interface KeyPairResult {
  /** OpenSSH 公钥单行文本，用于展示与复制 */
  publicKey: string
  /** 私钥落盘的绝对路径（回填到 privateKeyFile） */
  privateKeyPath: string
  /** 'ssh-rsa' */
  keyType: string
  /** 位数，如 4096 */
  bits: number
  /** 'SHA256:...' 指纹 */
  fingerprint: string
}

/** 扫描到的一把本机私钥：只含元数据 */
export interface ScannedKey {
  path: string
  fileName: string
  /** 'ssh-rsa' | 'ssh-ed25519' | ... */
  keyType: string
  bits: number
  fingerprint: string
  /** 是否带口令（带口令的私钥无法在扫描期读出内容，仅标记） */
  encrypted: boolean
  /** 是否为堡垒机可接受的 RSA 类型 */
  compatible: boolean
}

// ---- 主机指纹 ----

/** 已信任的主机公钥指纹 */
export interface HostKeyRecord {
  host: string
  port: number
  /** `SHA256:` + base64(SHA256(公钥 blob)) */
  fingerprint: string
  /** ssh-ed25519 / ssh-rsa 等 */
  keyType: string
  addedAt: number
  lastSeenAt: number
}

/** 主机指纹确认请求（主进程 → 渲染进程） */
export interface HostKeyPrompt {
  requestId: string
  host: string
  port: number
  fingerprint: string
  keyType: string
  /** 指纹库中已记录的指纹（status 为 changed 时有值） */
  storedFingerprint?: string
  /** new：首次见到的主机；changed：指纹与记录不一致 */
  status: 'new' | 'changed'
}

/** known_hosts 导入结果 */
export interface HostKeyImportResult {
  imported: number
  updated: number
  skipped: number
}

// ---- 快捷命令（Snippet） ----

/** 快捷命令分组 */
export interface SnippetGroup {
  id: string
  name: string
  /** 展示顺序，小的在前 */
  order: number
  createdAt: number
}

/** 一条快捷命令 */
export interface Snippet {
  id: string
  /** 名称，命令面板与右键菜单里展示 */
  name: string
  /** 命令正文，可含 `{name}` 占位符 */
  command: string
  /** 说明，可空 */
  description: string
  /** 所属分组；null 表示未分组 */
  groupId: string | null
  /** 下发后是否自动回车，默认 false（只写入输入区，由用户按 Enter 执行） */
  autoEnter: boolean
  createdAt: number
  updatedAt: number
}

/** 快捷命令库快照 */
export interface SnippetLibrary {
  groups: SnippetGroup[]
  snippets: Snippet[]
}

/** 新建/编辑快捷命令的入参（id 为空表示新建） */
export interface SnippetInput {
  id?: string
  name: string
  command: string
  description?: string
  groupId?: string | null
  autoEnter?: boolean
}

// ---- IPC 通道 ----

export const IpcChannels = {
  ping: 'ping',
  connList: 'conn:list',
  connCreate: 'conn:create',
  connUpdate: 'conn:update',
  connDelete: 'conn:delete',
  connToggleFavorite: 'conn:toggle-favorite',
  connProbe: 'conn:probe',
  connTest: 'conn:test',
  connClone: 'conn:clone',
  keyGenerate: 'key:generate',
  keyScanSshDir: 'key:scan-ssh-dir',
  groupList: 'group:list',
  groupCreate: 'group:create',
  groupUpdate: 'group:update',
  groupDelete: 'group:delete',
  settingsGet: 'settings:get',
  settingsUpdate: 'settings:update',
  settingsRegenerateToken: 'settings:regenerate-token',
  settingsExport: 'settings:export',
  settingsImport: 'settings:import',
  appInfo: 'app:info',
  shellOpenExternal: 'shell:open-external',
  updateCheck: 'update:check',
  updateDownload: 'update:download',
  updateInstall: 'update:install',
  sessionOpen: 'session:open',
  sessionClose: 'session:close',
  sessionInput: 'session:input',
  sessionResize: 'session:resize',
  sessionReconnect: 'session:reconnect',
  sessionList: 'session:list',
  sessionStatus: 'session:status',
  localOpen: 'local:open',
  localListShells: 'local:list-shells',
  sftpOpen: 'sftp:open',
  sftpClose: 'sftp:close',
  sftpList: 'sftp:list',
  sftpMkdir: 'sftp:mkdir',
  sftpDelete: 'sftp:delete',
  sftpRename: 'sftp:rename',
  sftpReadText: 'sftp:read-text',
  sftpUpload: 'sftp:upload',
  sftpDownload: 'sftp:download',
  sftpCancel: 'sftp:cancel',
  sftpQueueList: 'sftp:queue-list',
  sftpTaskPause: 'sftp:task-pause',
  sftpTaskResume: 'sftp:task-resume',
  sftpTaskCancel: 'sftp:task-cancel',
  sftpTaskRetry: 'sftp:task-retry',
  sftpEditRead: 'sftp:edit-read',
  sftpEditSave: 'sftp:edit-save',
  sftpDirSize: 'sftp:dir-size',
  localFsList: 'local:fs-list',
  zmodemChooseDir: 'zmodem:choose-dir',
  zmodemSaveFile: 'zmodem:save-file',
  sftpSearch: 'sftp:search',
  sftpSearchCancel: 'sftp:search-cancel',
  transferRecordsList: 'transfer:records-list',
  transferRecordsRemove: 'transfer:records-remove',
  transferRecordsClear: 'transfer:records-clear',
  transferReveal: 'transfer:reveal',
  aiStatus: 'ai:status',
  aiAnalyze: 'ai:analyze',
  aiCancel: 'ai:cancel',
  aiSetKey: 'ai:set-key',
  aiTest: 'ai:test',
  aiListModels: 'ai:list-models',
  aiDiagnose: 'ai:diagnose',
  aiChatStart: 'ai:chat-start',
  aiChatApprove: 'ai:chat-approve',
  aiChatCancel: 'ai:chat-cancel',
  aiChatReset: 'ai:chat-reset',
  aiChatHistoryList: 'ai:chat-history-list',
  aiChatHistorySave: 'ai:chat-history-save',
  aiChatHistoryDelete: 'ai:chat-history-delete',
  aiChatHistoryClear: 'ai:chat-history-clear',
  importPreview: 'import:preview',
  importApply: 'import:apply',
  importDownloadTemplate: 'import:download-template',
  bastionImportStart: 'bastion-import:start',
  hostKeyList: 'host-key:list',
  hostKeyForget: 'host-key:forget',
  hostKeyImport: 'host-key:import',
  hostKeyRespond: 'host-key:respond',
  mcpConfirmRespond: 'mcp:confirm-respond',
  connSetMcpAccess: 'conn:set-mcp-access',
  mcpAuditList: 'mcp:audit-list',
  mcpAuditClear: 'mcp:audit-clear',
  mcpActivityList: 'mcp:activity-list',
  snippetList: 'snippet:list',
  snippetUpsert: 'snippet:upsert',
  snippetDelete: 'snippet:delete',
  snippetGroupCreate: 'snippet:group-create',
  snippetGroupRename: 'snippet:group-rename',
  snippetGroupDelete: 'snippet:group-delete',
  tunnelList: 'tunnel:list',
  tunnelCreate: 'tunnel:create',
  tunnelUpdate: 'tunnel:update',
  tunnelDelete: 'tunnel:delete',
  tunnelStart: 'tunnel:start',
  tunnelStop: 'tunnel:stop',
  metricsStart: 'metrics:start',
  metricsStop: 'metrics:stop',
  sftpAiStart: 'sftp-ai:start',
  sftpAiApprove: 'sftp-ai:approve',
  sftpAiCancel: 'sftp-ai:cancel',
  recordingList: 'recording:list',
  recordingRead: 'recording:read',
  recordingDelete: 'recording:delete',
  recordingExport: 'recording:export',
  recordingAiStart: 'recording-ai:start',
  recordingAiCancel: 'recording-ai:cancel',
  recordingSummaryExport: 'recording-summary:export',
  runbookStart: 'runbook:start',
  runbookCancel: 'runbook:cancel',
  runbookExportScript: 'runbook:export-script',
  batchAiStart: 'batch-ai:start',
  batchAiApprove: 'batch-ai:approve',
  batchAiCancel: 'batch-ai:cancel',
  batchAiRetry: 'batch-ai:retry',
  batchAiExportCsv: 'batch-ai:export-csv',
  mcpClientList: 'mcp-client:list',
  mcpClientSave: 'mcp-client:save',
  mcpClientDelete: 'mcp-client:delete',
  mcpClientTest: 'mcp-client:test',
  mcpClientAuditList: 'mcp-client:audit-list',
  mcpClientAuditClear: 'mcp-client:audit-clear',
  mcpAgentTools: 'mcp-agent:tools',
  mcpAgentPreview: 'mcp-agent:preview',
  mcpAgentApply: 'mcp-agent:apply',
  // 主进程 -> 渲染进程事件
  evAiChunk: 'ev:ai:chunk',
  evAiDone: 'ev:ai:done',
  evAiChat: 'ev:ai:chat',
  evSessionData: 'ev:session:data',
  evSessionStatus: 'ev:session:status',
  evTransferProgress: 'ev:transfer:progress',
  evTransferDone: 'ev:transfer:done',
  evTransferStart: 'ev:transfer:start',
  evTransferUpdate: 'ev:transfer:update',
  evHostKeyPrompt: 'ev:host-key:prompt',
  evMcpConfirm: 'ev:mcp:confirm',
  evMcpActivity: 'ev:mcp:activity',
  evSftpSearch: 'ev:sftp:search',
  evTunnelState: 'ev:tunnel:state',
  evMetrics: 'ev:metrics',
  evSftpAi: 'ev:sftp-ai',
  evUpdateProgress: 'ev:update:progress',
  evBastionImportProgress: 'ev:bastion-import:progress',
  evRecordingState: 'ev:recording:state',
  evRecordingAi: 'ev:recording-ai',
  evRunbook: 'ev:runbook',
  evBatchAi: 'ev:batch-ai'
} as const

/** 会话录制元数据（加密文件首条事件） */
export interface RecordingMeta {
  version: 1
  sessionId: string
  connectionId: string
  startedAt: number
  cols: number
  rows: number
}

/** 录制事件：相对开始时刻的毫秒数与输出块（base64） */
export interface RecordingEvent {
  t: number
  d: string
}

export interface RecordingSummary {
  id: string
  connectionId: string
  startedAt: number
  durationMs: number
  sizeBytes: number
  cols: number
  rows: number
}

export interface RecordingData {
  meta: RecordingMeta
  events: RecordingEvent[]
}

export interface RecordingStateEvent {
  sessionId: string
  active: boolean
}

/** 录制 AI 摘要（B4）：请求与流式事件 */
export interface RecordingAiStartRequest {
  requestId: string
  recordingId: string
}

export type RecordingAiEvent =
  | { type: 'delta'; requestId: string; delta: string }
  | { type: 'done'; requestId: string; error?: string; cancelled?: boolean }

/** Runbook 自动生成（C3）单次最多纳入的录制条数 */
export const RUNBOOK_MAX_RECORDINGS = 12

export interface RunbookStartRequest {
  requestId: string
  /** 自然语言沉淀需求 */
  instruction: string
  /** 指定录制 id；为空时按 sinceDays 从录制列表筛选 */
  recordingIds?: string[]
  /** 自动筛选最近天数；0 表示全部，缺省 7 */
  sinceDays?: number
}

export interface RunbookParameter {
  name: string
  description: string
  defaultValue?: string
}

export interface RunbookDraft {
  name: string
  description: string
  /** A2 快捷命令参数模板，使用 {name} 占位符 */
  command: string
  /** 可独立运行的 bash 脚本 */
  script: string
  parameters: RunbookParameter[]
  recordingCount: number
  truncated: boolean
  totalChars: number
}

export type RunbookEvent =
  | { type: 'delta'; requestId: string; delta: string }
  | {
      type: 'done'
      requestId: string
      runbook?: RunbookDraft
      error?: string
      cancelled?: boolean
    }

export interface SessionDataEvent {
  sessionId: string
  data: Uint8Array
}

export interface SessionStatusEvent {
  sessionId: string
  status: SessionStatus
  errorMessage?: string
}

export interface TransferProgressEvent {
  transferId: string
  direction: 'upload' | 'download'
  remotePath: string
  localPath: string
  transferred: number
  total: number
}

export interface TransferDoneEvent {
  transferId: string
  ok: boolean
  error?: string
}

/** 传输入队时广播：保证渲染进程在收到进度/完成事件前条目已存在。 */
export interface TransferStartEvent {
  transferId: string
  direction: 'upload' | 'download'
  remotePath: string
  localPath: string
  startedAt: number
}

/** 传输记录：落盘留痕，可跨会话回看。 */
export interface TransferRecord {
  id: string
  direction: 'upload' | 'download'
  name: string
  remotePath: string
  localPath: string
  transferred: number
  total: number
  status: 'running' | 'done' | 'error' | 'canceled'
  error?: string
  startedAt: number
  finishedAt?: number
}

// ---- 软件更新 ----

/** 更新包资产（主进程已按当前平台/架构筛选） */
export interface UpdateAssetInfo {
  name: string
  size: number
  url: string
  /** GitHub API 提供的 sha256 摘要，缺失时不做校验 */
  sha256?: string
}

/** 检查更新结果 */
export interface UpdateCheckResult {
  currentVersion: string
  /** 去掉前缀 v 的版本号 */
  latestVersion: string
  hasUpdate: boolean
  releasedAt?: string
  releaseNotes?: string
  asset?: UpdateAssetInfo
}

/** 更新包下载进度 */
export interface UpdateProgressEvent {
  transferred: number
  total: number
  /** 0-100 */
  percent: number
}

/** 安装更新结果：安装成功会退出应用，通常不回传 */
export interface UpdateInstallResult {
  ok: boolean
  error?: string
  /** 无法自动替换（如从 dmg 运行），已代打开安装包供手动覆盖 */
  manualOpened?: boolean
}

// ---- preload 暴露给渲染进程的 API 面 ----

export interface RendererApi {
  ping(): Promise<string>
  listConnections(): Promise<ConnectionWithStatus[]>
  createConnection(input: ConnectionInput): Promise<ConnectionMeta>
  updateConnection(id: string, input: ConnectionInput): Promise<ConnectionMeta>
  deleteConnection(id: string): Promise<void>
  toggleFavorite(id: string): Promise<ConnectionMeta>
  probeConnections(targets: ProbeTarget[]): Promise<ProbeResult[]>
  /** 用表单值做一次性连接测试；编辑时传 existingId 可复用已保存凭据 */
  testConnection(input: ConnectionInput, existingId?: string): Promise<ConnectionTestResult>
  /**
   * 复制连接：主进程创建元数据并从凭据库克隆源连接凭据。
   * 返回的新连接元数据不含任何凭据。
   */
  cloneConnection(sourceId: string, input: ConnectionInput): Promise<ConnectionMeta>
  /** 生成 RSA 密钥对：私钥落盘，只返回公钥与元数据 */
  generateKeyPair(opts: { hostHint?: string; bits?: number }): Promise<KeyPairResult>
  /** 扫描 ~/.ssh/ 下的私钥，只返回类型与指纹等元数据 */
  scanSshKeys(): Promise<ScannedKey[]>
  listGroups(): Promise<ConnectionGroup[]>
  createGroup(name: string): Promise<ConnectionGroup>
  updateGroup(id: string, name: string): Promise<ConnectionGroup>
  deleteGroup(id: string): Promise<void>
  getSettings(): Promise<Settings>
  updateSettings(patch: Partial<Omit<Settings, 'mcpToken'>>): Promise<Settings>
  regenerateToken(): Promise<string>
  exportSettings(): Promise<string | null>
  importSettings(): Promise<{ ok: boolean; error?: string }>
  getAppInfo(): Promise<AppInfo>
  /** 检查更新：优先走配置的镜像源，失败回退 GitHub Releases */
  checkForUpdates(): Promise<UpdateCheckResult>
  /** 下载上次检查到的新版本安装包，进度通过 ev:update:progress 推送 */
  downloadUpdate(): Promise<{ filePath: string }>
  /** 安装更新（会退出应用）；filePath 用于手动选择本地安装包 */
  installUpdate(filePath?: string): Promise<UpdateInstallResult>
  onUpdateProgress(cb: (ev: UpdateProgressEvent) => void): () => void
  openSession(connectionId: string): Promise<SessionOpenResult>
  closeSession(sessionId: string): Promise<void>
  reconnectSession(sessionId: string): Promise<void>
  sendInput(sessionId: string, data: Uint8Array): void
  resizeSession(sessionId: string, cols: number, rows: number): void
  listSessions(): Promise<SessionInfo[]>
  /** 打开一个本地终端会话（使用设置里的本地 shell 配置） */
  openLocalSession(size?: { cols: number; rows: number }): Promise<SessionOpenResult>
  /** 列出本机可用的 shell */
  listLocalShells(): Promise<LocalShellCandidate[]>
  onSessionData(cb: (ev: SessionDataEvent) => void): () => void
  onSessionStatus(cb: (ev: SessionStatusEvent) => void): () => void
  /** 会话录制（A8）：加密录制文件列表与读取 */
  listRecordings(): Promise<RecordingSummary[]>
  readRecording(id: string): Promise<RecordingData | null>
  deleteRecording(id: string): Promise<void>
  /** 导出 asciinema v2；返回保存路径，取消时为 null */
  exportRecording(id: string, title?: string): Promise<{ path: string } | null>
  /** 会话 AI 摘要（B4）：基于本地录制流式生成 */
  recordingAiStart(request: RecordingAiStartRequest): Promise<void>
  recordingAiCancel(requestId: string): void
  onRecordingAiEvent(cb: (ev: RecordingAiEvent) => void): () => void
  /** 导出 AI 摘要为 Markdown 文件；取消时为 null */
  exportRecordingSummary(content: string): Promise<{ path: string } | null>
  onRecordingState(cb: (ev: RecordingStateEvent) => void): () => void
  /** Runbook 自动生成（C3）：从多条本地录制流式提炼可复用 Runbook */
  runbookStart(request: RunbookStartRequest): Promise<void>
  runbookCancel(requestId: string): void
  onRunbookEvent(cb: (ev: RunbookEvent) => void): () => void
  /** 导出 Runbook 的 Shell 脚本文件；取消时为 null */
  exportRunbookScript(name: string, script: string): Promise<{ path: string } | null>
  aiStatus(): Promise<AiStatus>
  /** 发起只读分析，请求在后台流式推送；调用方需先自行生成 requestId */
  aiAnalyze(request: AiAnalysisRequest): Promise<void>
  cancelAi(requestId: string): void
  setAiKey(apiKey: string | null): Promise<AiStatus>
  testAi(): Promise<AiTestResult>
  /** 拉取服务端模型目录（仅查询 /models，不消耗生成额度） */
  listAiModels(): Promise<AiModelListResult>
  /** 诊断配置的模型与服务端实际返回的模型是否一致 */
  diagnoseAi(): Promise<AiDiagnoseResult>
  onAiChunk(cb: (ev: AiChunkEvent) => void): () => void
  onAiDone(cb: (ev: AiDoneEvent) => void): () => void
  aiChatStart(request: AiChatStartRequest): Promise<void>
  aiChatApprove(requestId: string, callId: string, approved: boolean): void
  aiChatCancel(requestId: string): void
  aiChatReset(sessionId: string): void
  onAiChatEvent(cb: (ev: AiChatEvent) => void): () => void
  /** 助手对话历史 */
  listAiChats(): Promise<AiChatConversation[]>
  /** 保存（覆盖）一段助手对话 */
  saveAiChat(conversation: AiChatConversation): Promise<void>
  /** 删除一段助手对话 */
  deleteAiChat(id: string): Promise<void>
  /** 清空助手对话历史 */
  clearAiChats(): Promise<void>
  sftpList(connectionId: string, path: string): Promise<SftpListResult>
  sftpMkdir(connectionId: string, path: string): Promise<void>
  sftpDelete(connectionId: string, path: string): Promise<void>
  sftpRename(connectionId: string, from: string, to: string): Promise<void>
  sftpReadText(connectionId: string, path: string): Promise<string>
  sftpUpload(connectionId: string, localPath: string, remotePath: string): Promise<string>
  sftpDownload(connectionId: string, remotePath: string, localPath: string): Promise<string>
  sftpCancel(transferId: string): Promise<void>
  /** 传输队列快照（含排队 / 暂停 / 失败任务，供界面按需对账） */
  sftpQueueList(): Promise<SftpTaskInfo[]>
  /** 暂停运行中或排队中的任务，保留已传数据 */
  sftpTaskPause(transferId: string): Promise<void>
  /** 继续已暂停的任务，从断点续传 */
  sftpTaskResume(transferId: string): Promise<void>
  /** 取消任务并清理 `.part` 临时文件 */
  sftpTaskCancel(transferId: string): Promise<void>
  /** 重试失败的任务，从已传偏移续传 */
  sftpTaskRetry(transferId: string): Promise<void>
  /** 订阅任务状态变化（排队 / 暂停 / 继续等） */
  onTransferUpdate(cb: (ev: TransferUpdateEvent) => void): () => void
  /** 读取远程文本文件用于内置编辑（上限 5MB） */
  sftpEditRead(connectionId: string, path: string): Promise<SftpEditContent>
  /** 备份原文件后以临时文件 + rename 原子回写 */
  sftpEditSave(connectionId: string, path: string, content: string): Promise<SftpEditSaveResult>
  /** 递归统计远程目录总大小与文件/目录数量 */
  sftpDirSize(connectionId: string, path: string): Promise<SftpDirSizeResult>
  /** 浏览本机目录（只读）；缺省为 Home 目录 */
  localFsList(dir?: string): Promise<LocalFsListResult>
  /** ZMODEM 接收前选择保存目录（缺省为系统下载目录），取消返回 null */
  chooseZmodemDir(defaultDir?: string): Promise<string | null>
  /** 把 ZMODEM 接收的分块写入所选目录，返回最终落盘路径 */
  saveZmodemFile(dir: string, name: string, chunks: Uint8Array[]): Promise<{ path: string }>
  /** 按名称递归搜索远程目录树，返回 searchId；结果通过 onSftpSearch 推送 */
  sftpSearch(connectionId: string, root: string, keyword: string): Promise<string>
  sftpSearchCancel(searchId: string): Promise<void>
  onSftpSearch(cb: (ev: SftpSearchEvent) => void): () => void
  onTransferStart(cb: (ev: TransferStartEvent) => void): () => void
  onTransferProgress(cb: (ev: TransferProgressEvent) => void): () => void
  onTransferDone(cb: (ev: TransferDoneEvent) => void): () => void
  /** 历史传输记录（下载/上传留痕） */
  listTransferRecords(): Promise<TransferRecord[]>
  /** 删除一条传输记录 */
  removeTransferRecord(id: string): Promise<void>
  /** 清空全部传输记录 */
  clearTransferRecords(): Promise<void>
  /** 在系统文件管理器中定位本地文件；文件不存在时返回 false */
  revealTransferFile(localPath: string): Promise<boolean>
  /** 拖拽文件的真实磁盘路径（webUtils.getPathForFile）。 */
  getPathForFile(file: unknown): string
  openFileDialog(): Promise<string | null>
  openDirectoryDialog(): Promise<string | null>
  /** 用系统默认浏览器打开外部链接 */
  openExternal(url: string): Promise<void>
  importPreview(request: ImportPreviewRequest): Promise<ImportPreview>
  importApply(request: ImportApplyRequest): Promise<ImportResult>
  /** 保存模板导入的 CSV 模板，取消返回 null */
  downloadImportTemplate(): Promise<string | null>
  /** 堡垒机一键导入：打开登录页、导出透传访问配置并配置密钥 */
  startBastionImport(): Promise<BastionImportResult>
  /** 订阅堡垒机一键导入阶段变化 */
  onBastionImportProgress(cb: (ev: BastionImportProgress) => void): () => void
  /** 已信任的主机指纹列表 */
  listHostKeys(): Promise<HostKeyRecord[]>
  /** 忘记某台主机的指纹 */
  forgetHostKey(host: string, port: number): Promise<boolean>
  /** 导入 OpenSSH known_hosts；不传路径时弹出文件选择框 */
  importKnownHosts(filePath?: string): Promise<HostKeyImportResult | null>
  /** 应答一次主机指纹确认 */
  respondHostKey(requestId: string, accept: boolean): Promise<boolean>
  /** 订阅主机指纹确认请求 */
  onHostKeyPrompt(cb: (prompt: HostKeyPrompt) => void): () => void
  /** 应答一次 MCP 写命令执行确认 */
  respondMcpConfirm(requestId: string, approved: boolean): void
  /** 订阅 MCP 写命令执行确认请求 */
  onMcpConfirm(cb: (prompt: McpCommandConfirm) => void): () => void
  /** 设置某连接是否对 MCP 开放 */
  setConnectionMcpAccess(id: string, enabled: boolean): Promise<ConnectionMeta>
  /** MCP 执行审计记录（倒序） */
  listMcpAudit(): Promise<McpAuditEntry[]>
  /** 清空 MCP 执行审计 */
  clearMcpAudit(): Promise<void>
  /** 当前进行中的 MCP 执行 */
  listMcpActivity(): Promise<McpActiveExecution[]>
  /** 订阅 MCP 实时活动事件 */
  onMcpActivity(cb: (ev: McpActivityEvent) => void): () => void
  /** 读取快捷命令库（分组 + 快捷命令） */
  listSnippets(): Promise<SnippetLibrary>
  /** 新建或更新一条快捷命令 */
  upsertSnippet(input: SnippetInput): Promise<Snippet>
  /** 删除一条快捷命令 */
  deleteSnippet(id: string): Promise<void>
  /** 新建分组 */
  createSnippetGroup(name: string): Promise<SnippetGroup>
  /** 重命名分组 */
  renameSnippetGroup(id: string, name: string): Promise<SnippetGroup>
  /** 删除分组（其下快捷命令回落为未分组，不删除） */
  deleteSnippetGroup(id: string): Promise<void>
  /** 读取隧道列表（含运行状态） */
  listTunnels(): Promise<TunnelState[]>
  /** 新建隧道 */
  createTunnel(input: TunnelInput): Promise<TunnelState>
  /** 修改隧道定义（运行中的隧道会被停止，由用户重新启动） */
  updateTunnel(id: string, input: TunnelInput): Promise<TunnelState>
  /** 删除隧道并释放其监听 */
  deleteTunnel(id: string): Promise<void>
  /** 启动隧道 */
  startTunnel(id: string): Promise<TunnelState>
  /** 停止隧道 */
  stopTunnel(id: string): Promise<TunnelState>
  /** 订阅隧道状态变化 */
  onTunnelState(cb: (state: TunnelState) => void): () => void
  /** 开始采集某连接的资源指标（默认 5s，钳制 2s–60s） */
  metricsStart(connectionId: string, intervalMs?: number): Promise<void>
  /** 停止采集某连接的资源指标 */
  metricsStop(connectionId: string): Promise<void>
  /** 订阅资源采集事件（采样 / 状态） */
  onMetrics(cb: (ev: MetricsEvent) => void): () => void
  /** 发起 SFTP 自然语言任务：先生成计划，确认后才执行 */
  sftpAiStart(request: SftpAiStartRequest): Promise<void>
  /** 应答计划或步骤的批准请求（callId='plan' 时为计划确认） */
  sftpAiApprove(requestId: string, callId: string, approved: boolean): void
  /** 取消在途任务 */
  sftpAiCancel(requestId: string): void
  /** 订阅 SFTP 助理事件（delta / plan / step / done） */
  onSftpAiEvent(cb: (ev: SftpAiEvent) => void): () => void
  /** 发起多主机批量 AI 运维：生成计划并等待批准 */
  batchAiStart(request: BatchAiStartRequest): Promise<void>
  /** 应答计划审批；高危计划需 highRiskConfirmed 为 true 才会放行 */
  batchAiApprove(
    requestId: string,
    approved: boolean,
    highRiskConfirmed: boolean
  ): Promise<{ ok: boolean; error?: string }>
  /** 取消在途批量任务 */
  batchAiCancel(requestId: string): void
  /** 单独重试某台失败主机 */
  batchAiRetry(requestId: string, connectionId: string): Promise<void>
  /** 导出结果对比 CSV，取消返回 null */
  batchAiExportCsv(requestId: string): Promise<{ path: string } | null>
  /** 订阅批量运维事件（plan / host / done） */
  onBatchAiEvent(cb: (ev: BatchAiEvent) => void): () => void
  /** 列出外部 MCP 服务（含连接状态与工具数，不含密钥值） */
  listMcpClientServers(): Promise<McpClientServerView[]>
  /** 新增或更新外部 MCP 服务；密钥值写入凭据库 */
  saveMcpClientServer(input: McpClientServerInput): Promise<McpClientServerView>
  /** 删除外部 MCP 服务及其凭据 */
  deleteMcpClientServer(id: string): Promise<void>
  /** 测试外部 MCP 服务连接（已保存服务 id 或表单配置） */
  testMcpClientServer(input: McpClientServerInput | string): Promise<McpClientTestResult>
  /** 外部工具调用审计记录（倒序） */
  listMcpClientAudit(): Promise<McpClientAuditEntry[]>
  /** 清空外部工具调用审计 */
  clearMcpClientAudit(): Promise<void>
  /** 列出本机已安装且支持一键添加的 Agent 工具 */
  listMcpAgentTools(): Promise<McpAgentToolInfo[]>
  /** 预览文件类工具的目标路径、将写入片段与同名冲突 */
  previewMcpAgentTool(toolId: McpAgentToolId): Promise<McpAgentPreview>
  /** 执行添加：deeplink 类唤起应用，文件类合并写入配置 */
  applyMcpAgentTool(toolId: McpAgentToolId): Promise<McpAgentApplyResult>
}
