import { randomUUID } from 'crypto'
import { Client } from '@modelcontextprotocol/sdk/client/index.js'
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js'
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js'
import {
  McpClientAuditEntry,
  McpClientServerConfig,
  McpClientServerInput,
  McpClientServerState,
  McpClientServerView,
  McpClientTestResult,
  McpClientTransport
} from '@shared/types'
import {
  MCP_CLIENT_ARG_MAX,
  MCP_CLIENT_ARGS_MAX,
  MCP_CLIENT_COMMAND_MAX,
  MCP_CLIENT_CWD_MAX,
  MCP_CLIENT_MAX_SERVERS,
  MCP_CLIENT_NAME_MAX,
  MCP_CLIENT_RESULT_MAX_BYTES,
  MCP_CLIENT_SCHEMA_MAX_BYTES,
  MCP_CLIENT_SECRET_KEYS_MAX,
  MCP_CLIENT_SECRET_VALUE_MAX,
  MCP_CLIENT_TOOL_DESCRIPTION_MAX,
  MCP_CLIENT_TOOL_NAME_MAX,
  MCP_CLIENT_TOOLS_PER_SERVER_MAX,
  MCP_CLIENT_URL_MAX,
  isValidEnvKey,
  isValidHeaderKey,
  isValidMcpClientTransport,
  isValidMcpClientUrl,
  sanitizeAuditArgs,
  summarizeAuditText
} from '@shared/mcpClient'
import type { Settings } from '@shared/types'
import type { SettingsStore } from '../store/settingsStore'
import type { CredentialVault } from '../store/credentialVault'
import type { McpClientAuditStore } from '../store/mcpClientAuditStore'

export { sanitizeAuditArgs, summarizeAuditText }

/** 审计参数脱敏别名（与设计文档一致） */
export function sanitizeArgsForAudit(args: unknown): string {
  return sanitizeAuditArgs(args)
}

export const MCP_CLIENT_CONNECT_TIMEOUT_MS = 20_000
export const MCP_CLIENT_LIST_TIMEOUT_MS = 30_000
export const MCP_CLIENT_CALL_TIMEOUT_MS = 60_000
export const MCP_CLIENT_SECRET_KEY_PREFIX = 'mcp-client:'

export interface McpClientSecrets {
  env: Record<string, string>
  headers: Record<string, string>
}

export interface McpClientSessionTool {
  name: string
  description: string
  inputSchema: Record<string, unknown>
  readOnly: boolean
  destructive: boolean
}

export interface ExternalMcpTool {
  serverId: string
  serverName: string
  toolName: string
  description: string
  inputSchema: Record<string, unknown>
  readOnly: boolean
  destructive: boolean
}

export interface McpClientCallOutput {
  content: string
  isError: boolean
  truncated: boolean
}

export interface ExternalMcpCallResult extends McpClientCallOutput {
  durationMs: number
}

export interface McpClientSession {
  listTools(): Promise<McpClientSessionTool[]>
  callTool(toolName: string, args: Record<string, unknown>): Promise<McpClientCallOutput>
  close(): Promise<void>
  onClose?(cb: () => void): void
}

export type McpClientConnector = (
  config: McpClientServerConfig,
  secrets: McpClientSecrets,
  version: string
) => Promise<McpClientSession>

/** AgentService 使用的外部 MCP 能力接口 */
export interface McpClientToolProvider {
  listTools(): Promise<ExternalMcpTool[]>
  callTool(
    serverId: string,
    toolName: string,
    args: Record<string, unknown>
  ): Promise<ExternalMcpCallResult>
  recordAudit(entry: Omit<McpClientAuditEntry, 'id' | 'timestamp'>): Promise<void>
}

export interface McpClientManagerDeps {
  settings: Pick<SettingsStore, 'get' | 'update'>
  vault: Pick<CredentialVault, 'get' | 'set' | 'delete'>
  audit: Pick<McpClientAuditStore, 'append' | 'list' | 'clear'>
  version: string
  connector?: McpClientConnector
}

interface ServerRuntime {
  session: McpClientSession
  tools: ExternalMcpTool[]
  signature: string
}

interface ServerStatus {
  status: McpClientServerState
  toolCount: number
  error?: string
  signature: string
}

function errorMessage(err: unknown): string {
  if (err instanceof Error && err.message) return err.message
  if (typeof err === 'string' && err) return err
  return '未知错误'
}

function secretKey(serverId: string): string {
  return `${MCP_CLIENT_SECRET_KEY_PREFIX}${serverId}`
}

function runtimeSignature(config: McpClientServerConfig): string {
  return JSON.stringify([
    config.name,
    config.transport,
    config.command,
    config.args,
    config.cwd,
    config.url,
    config.envKeys,
    config.headerKeys
  ])
}

function pickValidSecrets(
  value: unknown,
  validateKey: (key: string) => boolean
): Record<string, string> {
  const out: Record<string, string> = {}
  if (!value || typeof value !== 'object') return out
  let count = 0
  for (const [key, raw] of Object.entries(value as Record<string, unknown>)) {
    if (count >= MCP_CLIENT_SECRET_KEYS_MAX) break
    if (!validateKey(key) || typeof raw !== 'string' || raw === '') continue
    out[key] = raw.slice(0, MCP_CLIENT_SECRET_VALUE_MAX)
    count++
  }
  return out
}

function decodeHead(buf: Buffer, length: number): string {
  let slice = buf.subarray(0, length)
  // 去掉被截断的多字节序列尾部
  let i = slice.length - 1
  while (i >= 0 && (slice[i] & 0xc0) === 0x80) i--
  if (i >= 0) {
    const lead = slice[i]
    const need = lead >= 0xf0 ? 4 : lead >= 0xe0 ? 3 : lead >= 0xc0 ? 2 : 1
    if (slice.length - i < need) slice = slice.subarray(0, i)
  }
  return slice.toString('utf8')
}

function decodeTail(buf: Buffer, length: number): string {
  let slice = buf.subarray(buf.length - length)
  // 去掉被截断的多字节序列头部（孤立续字节）
  let i = 0
  while (i < slice.length && (slice[i] & 0xc0) === 0x80) i++
  if (i > 0) slice = slice.subarray(i)
  return slice.toString('utf8')
}

/** 工具输出截断：超过 maxBytes 保留首尾，中间标注被截断的字节数。 */
export function truncateToolOutput(
  text: string,
  maxBytes = MCP_CLIENT_RESULT_MAX_BYTES
): { text: string; truncated: boolean } {
  const buf = Buffer.from(text ?? '', 'utf8')
  if (buf.length <= maxBytes) return { text: text ?? '', truncated: false }
  const marker = `\n[输出过长，已截断：共 ${buf.length} 字节]\n`
  const budget = Math.max(0, maxBytes - Buffer.byteLength(marker, 'utf8'))
  const headBytes = Math.floor(budget / 2)
  const tailBytes = budget - headBytes
  const head = headBytes > 0 ? decodeHead(buf, headBytes) : ''
  const tail = tailBytes > 0 ? decodeTail(buf, tailBytes) : ''
  return { text: `${head}${marker}${tail}`, truncated: true }
}

/** 工具 schema 归一化：非法或超大 schema 退化为空对象 schema。 */
export function normalizeToolSchema(value: unknown): Record<string, unknown> {
  const fallback: Record<string, unknown> = { type: 'object', properties: {} }
  if (!value || typeof value !== 'object' || Array.isArray(value)) return fallback
  const schema = value as Record<string, unknown>
  if (schema.type !== 'object') return fallback
  let json: string
  try {
    json = JSON.stringify(schema)
  } catch {
    return fallback
  }
  if (!json || Buffer.byteLength(json, 'utf8') > MCP_CLIENT_SCHEMA_MAX_BYTES) return fallback
  return schema
}

/**
 * 归一化 MCP 工具列表：名称清洗/截断、描述截断、schema 归一化、
 * 按名称去重；上限 64 个。
 */
export function normalizeMcpSessionTools(rawTools: unknown): McpClientSessionTool[] {
  if (!Array.isArray(rawTools)) return []
  const out: McpClientSessionTool[] = []
  const seen = new Set<string>()
  for (const raw of rawTools) {
    if (out.length >= MCP_CLIENT_TOOLS_PER_SERVER_MAX) break
    if (!raw || typeof raw !== 'object') continue
    const item = raw as Record<string, unknown>
    const name =
      typeof item.name === 'string' ? item.name.trim().slice(0, MCP_CLIENT_TOOL_NAME_MAX) : ''
    if (!name || seen.has(name)) continue
    seen.add(name)
    const description =
      typeof item.description === 'string'
        ? item.description.trim().slice(0, MCP_CLIENT_TOOL_DESCRIPTION_MAX)
        : ''
    const annotations =
      item.annotations && typeof item.annotations === 'object'
        ? (item.annotations as Record<string, unknown>)
        : {}
    out.push({
      name,
      description,
      inputSchema: normalizeToolSchema(item.inputSchema),
      readOnly:
        typeof annotations.readOnlyHint === 'boolean'
          ? annotations.readOnlyHint
          : item.readOnly === true,
      destructive:
        typeof annotations.destructiveHint === 'boolean'
          ? annotations.destructiveHint
          : item.destructive === true
    })
  }
  return out
}

/** 拼接 MCP callTool 返回的 content 块；结构化内容兜底。 */
export function formatMcpCallContent(raw: unknown): string {
  const result = (raw ?? {}) as { content?: unknown; structuredContent?: unknown }
  const blocks = Array.isArray(result.content) ? result.content : []
  const parts: string[] = []
  for (const block of blocks) {
    if (!block || typeof block !== 'object') continue
    const b = block as Record<string, unknown>
    if (b.type === 'text' && typeof b.text === 'string') {
      parts.push(b.text)
    } else if (b.type === 'image') {
      parts.push(`[图片: ${typeof b.mimeType === 'string' ? b.mimeType : 'image'}]`)
    } else if (b.type === 'audio') {
      parts.push(`[音频: ${typeof b.mimeType === 'string' ? b.mimeType : 'audio'}]`)
    } else if (b.type === 'resource') {
      const resource =
        b.resource && typeof b.resource === 'object' ? (b.resource as Record<string, unknown>) : {}
      if (typeof resource.text === 'string') parts.push(resource.text)
      else if (typeof resource.uri === 'string') parts.push(`[资源: ${resource.uri}]`)
      else parts.push('[资源]')
    } else if (b.type === 'resource_link') {
      const label =
        typeof b.title === 'string'
          ? b.title
          : typeof b.name === 'string'
            ? b.name
            : typeof b.uri === 'string'
              ? b.uri
              : ''
      parts.push(`[资源链接${label ? `: ${label}` : ''}]`)
    } else {
      parts.push(`[${typeof b.type === 'string' ? b.type : '未知'} 内容]`)
    }
  }
  let text = parts.join('\n')
  if (!text && result.structuredContent !== undefined) {
    try {
      text = JSON.stringify(result.structuredContent, null, 2) ?? ''
    } catch {
      text = ''
    }
  }
  return text
}

/** 默认连接器：基于官方 SDK 的 stdio / Streamable HTTP 客户端。 */
export async function defaultMcpClientConnector(
  config: McpClientServerConfig,
  secrets: McpClientSecrets,
  version: string
): Promise<McpClientSession> {
  const hasHeaders = Object.keys(secrets.headers).length > 0
  const transport =
    config.transport === 'http'
      ? new StreamableHTTPClientTransport(new URL(config.url), {
          requestInit: hasHeaders ? { headers: secrets.headers } : undefined
        })
      : new StdioClientTransport({
          command: config.command,
          args: config.args,
          cwd: config.cwd || undefined,
          env: secrets.env,
          stderr: 'ignore'
        })
  const client = new Client({ name: 'terminalX', version })
  try {
    await client.connect(transport, { timeout: MCP_CLIENT_CONNECT_TIMEOUT_MS })
  } catch (err) {
    await client.close().catch(() => {})
    throw err
  }
  let closedByManager = false
  return {
    async listTools() {
      const res = await client.listTools(undefined, { timeout: MCP_CLIENT_LIST_TIMEOUT_MS })
      return normalizeMcpSessionTools(res.tools)
    },
    async callTool(toolName, args) {
      const res = await client.callTool({ name: toolName, arguments: args }, undefined, {
        timeout: MCP_CLIENT_CALL_TIMEOUT_MS
      })
      return {
        content: formatMcpCallContent(res),
        isError: res.isError === true,
        truncated: false
      }
    },
    async close() {
      closedByManager = true
      await client.close().catch(() => {})
    },
    onClose(cb) {
      client.onclose = () => {
        if (!closedByManager) cb()
      }
    }
  }
}

interface ResolvedInput {
  id: string
  existing?: McpClientServerConfig
  name: string
  enabled: boolean
  transport: McpClientTransport
  command: string
  args: string[]
  cwd: string
  url: string
  env: Record<string, string>
  headers: Record<string, string>
}

/**
 * 外部 MCP 客户端管理器：负责服务配置、凭据库存取、懒连接与工具调用。
 *
 * 配置（非敏感）落在 SettingsStore，env/headers 密钥只写 CredentialVault；
 * 任一服务连接失败只标记自身 error，不影响其他服务。
 */
export class McpClientManager implements McpClientToolProvider {
  private readonly settings: McpClientManagerDeps['settings']
  private readonly vault: McpClientManagerDeps['vault']
  private readonly audit: McpClientManagerDeps['audit']
  private readonly version: string
  private readonly connector: McpClientConnector
  private runtimes = new Map<string, ServerRuntime>()
  private pending = new Map<string, Promise<ServerRuntime>>()
  private statuses = new Map<string, ServerStatus>()
  private generation = 0

  constructor(deps: McpClientManagerDeps) {
    this.settings = deps.settings
    this.vault = deps.vault
    this.audit = deps.audit
    this.version = deps.version
    this.connector = deps.connector ?? defaultMcpClientConnector
  }

  /** 列出全部外部 MCP 服务配置与运行状态（不含任何密钥值）。 */
  async listServers(): Promise<McpClientServerView[]> {
    const settings = await this.settings.get()
    return settings.mcpClientServers.map((config) => {
      const status = config.enabled ? this.statuses.get(config.id) : undefined
      const view: McpClientServerView = {
        ...config,
        status: status?.status ?? 'idle',
        toolCount: status?.toolCount ?? 0
      }
      if (status?.error) view.error = status.error
      return view
    })
  }

  private async loadSecrets(serverId: string): Promise<McpClientSecrets> {
    const payload = await this.vault.get(secretKey(serverId))
    return {
      env: pickValidSecrets(payload?.mcpClient?.env, isValidEnvKey),
      headers: pickValidSecrets(payload?.mcpClient?.headers, isValidHeaderKey)
    }
  }

  private dropRuntime(serverId: string): void {
    const runtime = this.runtimes.get(serverId)
    if (!runtime) return
    this.runtimes.delete(serverId)
    void runtime.session.close().catch(() => {})
    if (this.statuses.get(serverId)?.status === 'connected') this.statuses.delete(serverId)
  }

  private async ensureRuntime(config: McpClientServerConfig): Promise<ServerRuntime> {
    if (!config.enabled) throw new Error(`外部 MCP 服务「${config.name}」未启用`)
    const signature = runtimeSignature(config)
    const existing = this.runtimes.get(config.id)
    if (existing && existing.signature === signature) return existing
    if (existing) this.dropRuntime(config.id)
    const pending = this.pending.get(config.id)
    if (pending) return pending
    const prevStatus = this.statuses.get(config.id)
    if (prevStatus?.status === 'error' && prevStatus.signature === signature) {
      throw new Error(prevStatus.error || `外部 MCP 服务「${config.name}」连接失败`)
    }
    const generation = this.generation
    this.statuses.set(config.id, { status: 'connecting', toolCount: 0, signature })
    let promise!: Promise<ServerRuntime>
    promise = this.connectRuntime(config, generation, signature).finally(() => {
      if (this.pending.get(config.id) === promise) this.pending.delete(config.id)
    })
    this.pending.set(config.id, promise)
    return promise
  }

  private async connectRuntime(
    config: McpClientServerConfig,
    generation: number,
    signature: string
  ): Promise<ServerRuntime> {
    try {
      const secrets = await this.loadSecrets(config.id)
      const session = await this.connector(config, secrets, this.version)
      if (generation !== this.generation) {
        await session.close().catch(() => {})
        throw new Error('连接已失效')
      }
      let sessionTools: McpClientSessionTool[]
      try {
        sessionTools = await session.listTools()
      } catch (err) {
        await session.close().catch(() => {})
        throw err
      }
      if (generation !== this.generation) {
        await session.close().catch(() => {})
        throw new Error('连接已失效')
      }
      const tools: ExternalMcpTool[] = normalizeMcpSessionTools(sessionTools).map((tool) => ({
        serverId: config.id,
        serverName: config.name,
        toolName: tool.name,
        description: tool.description,
        inputSchema: tool.inputSchema,
        readOnly: tool.readOnly,
        destructive: tool.destructive
      }))
      const runtime: ServerRuntime = { session, tools, signature }
      this.runtimes.set(config.id, runtime)
      this.statuses.set(config.id, { status: 'connected', toolCount: tools.length, signature })
      session.onClose?.(() => {
        if (this.runtimes.get(config.id)?.session === session) {
          this.runtimes.delete(config.id)
          if (generation === this.generation) {
            this.statuses.set(config.id, {
              status: 'error',
              toolCount: 0,
              error: '连接已断开',
              signature
            })
          }
        }
      })
      return runtime
    } catch (err) {
      const message = errorMessage(err)
      if (generation === this.generation) {
        this.statuses.set(config.id, {
          status: 'error',
          toolCount: 0,
          error: message,
          signature
        })
      }
      throw new Error(message)
    }
  }

  /** 拉取全部已启用服务的工具（懒连接，单服务失败隔离）。 */
  async listTools(): Promise<ExternalMcpTool[]> {
    const settings = await this.settings.get()
    const enabled = settings.mcpClientServers.filter((server) => server.enabled)
    const enabledIds = new Set(enabled.map((server) => server.id))
    for (const id of [...this.runtimes.keys()]) {
      if (!enabledIds.has(id)) this.dropRuntime(id)
    }
    const runtimes = await Promise.all(
      enabled.map(async (config) => {
        try {
          return await this.ensureRuntime(config)
        } catch {
          return null
        }
      })
    )
    const tools: ExternalMcpTool[] = []
    for (const runtime of runtimes) {
      if (runtime) tools.push(...runtime.tools)
    }
    return tools
  }

  /** 调用外部服务工具；输出按 50KB 预算截断。 */
  async callTool(
    serverId: string,
    toolName: string,
    args: Record<string, unknown>
  ): Promise<ExternalMcpCallResult> {
    const settings = await this.settings.get()
    const config = settings.mcpClientServers.find((server) => server.id === serverId)
    if (!config) throw new Error('外部 MCP 服务不存在')
    if (!config.enabled) throw new Error(`外部 MCP 服务「${config.name}」未启用`)
    const runtime = await this.ensureRuntime(config)
    if (!runtime.tools.some((tool) => tool.toolName === toolName)) {
      throw new Error(`工具 ${toolName} 不在服务「${config.name}」的工具列表中`)
    }
    const start = Date.now()
    const raw = await runtime.session.callTool(toolName, args)
    const cut = truncateToolOutput(raw.content ?? '')
    return {
      content: cut.text,
      isError: raw.isError === true,
      truncated: raw.truncated === true || cut.truncated,
      durationMs: Date.now() - start
    }
  }

  private mergeSecrets(
    target: Record<string, string>,
    patch: unknown,
    removeKeys: unknown,
    validateKey: (key: string) => boolean,
    keyLabel: string,
    listLabel: string
  ): void {
    if (Array.isArray(removeKeys)) {
      for (const rawKey of removeKeys) {
        if (typeof rawKey === 'string' && validateKey(rawKey)) delete target[rawKey]
      }
    }
    if (patch !== undefined && patch !== null) {
      if (typeof patch !== 'object' || Array.isArray(patch)) {
        throw new Error(`${listLabel}格式无效`)
      }
      for (const [key, rawValue] of Object.entries(patch as Record<string, unknown>)) {
        if (!validateKey(key)) throw new Error(`${keyLabel}「${key}」不合法`)
        if (typeof rawValue !== 'string') {
          throw new Error(`${keyLabel}「${key}」的值格式无效`)
        }
        if (rawValue === '') continue
        if (rawValue.length > MCP_CLIENT_SECRET_VALUE_MAX) {
          throw new Error(`${keyLabel}「${key}」的值不能超过 ${MCP_CLIENT_SECRET_VALUE_MAX} 个字符`)
        }
        target[key] = rawValue
      }
    }
    if (Object.keys(target).length > MCP_CLIENT_SECRET_KEYS_MAX) {
      throw new Error(`${listLabel}不能超过 ${MCP_CLIENT_SECRET_KEYS_MAX} 项`)
    }
  }

  private async resolveInput(
    input: McpClientServerInput,
    settings: Settings
  ): Promise<ResolvedInput> {
    if (!input || typeof input !== 'object') throw new Error('配置格式无效')
    const existing = input.id
      ? settings.mcpClientServers.find((server) => server.id === input.id)
      : undefined
    if (input.id && !existing) throw new Error('外部 MCP 服务不存在')
    const name = typeof input.name === 'string' ? input.name.trim() : ''
    if (!name) throw new Error('服务名称不能为空')
    if (name.length > MCP_CLIENT_NAME_MAX) {
      throw new Error(`服务名称不能超过 ${MCP_CLIENT_NAME_MAX} 个字符`)
    }
    if (
      settings.mcpClientServers.some((server) => server.id !== existing?.id && server.name === name)
    ) {
      throw new Error(`已存在同名服务「${name}」`)
    }
    const transport = input.transport ?? existing?.transport
    if (!isValidMcpClientTransport(transport)) throw new Error('传输方式无效')
    const enabled = typeof input.enabled === 'boolean' ? input.enabled : (existing?.enabled ?? true)
    const command =
      typeof input.command === 'string' ? input.command.trim() : (existing?.command ?? '')
    if (command.length > MCP_CLIENT_COMMAND_MAX) {
      throw new Error(`启动命令不能超过 ${MCP_CLIENT_COMMAND_MAX} 个字符`)
    }
    const rawArgs: unknown = input.args ?? existing?.args ?? []
    if (!Array.isArray(rawArgs)) throw new Error('启动参数格式无效')
    if (rawArgs.length > MCP_CLIENT_ARGS_MAX) {
      throw new Error(`启动参数不能超过 ${MCP_CLIENT_ARGS_MAX} 个`)
    }
    const args: string[] = []
    for (const rawArg of rawArgs) {
      if (typeof rawArg !== 'string') throw new Error('启动参数格式无效')
      const trimmed = rawArg.trim()
      if (!trimmed) continue
      if (trimmed.length > MCP_CLIENT_ARG_MAX) {
        throw new Error(`单个启动参数不能超过 ${MCP_CLIENT_ARG_MAX} 个字符`)
      }
      args.push(trimmed)
    }
    const cwd = typeof input.cwd === 'string' ? input.cwd.trim() : (existing?.cwd ?? '')
    if (cwd.length > MCP_CLIENT_CWD_MAX) {
      throw new Error(`工作目录不能超过 ${MCP_CLIENT_CWD_MAX} 个字符`)
    }
    const url = typeof input.url === 'string' ? input.url.trim() : (existing?.url ?? '')
    if (url.length > MCP_CLIENT_URL_MAX) {
      throw new Error(`URL 不能超过 ${MCP_CLIENT_URL_MAX} 个字符`)
    }
    if (transport === 'stdio') {
      if (!command) throw new Error('stdio 服务需要填写启动命令')
    } else if (!url) {
      throw new Error('HTTP 服务需要填写 URL')
    } else if (!isValidMcpClientUrl(url)) {
      throw new Error('URL 无效：仅支持 http/https 地址，且不能包含用户名密码')
    }
    const prevSecrets = existing ? await this.loadSecrets(existing.id) : { env: {}, headers: {} }
    const env: Record<string, string> = { ...prevSecrets.env }
    const headers: Record<string, string> = { ...prevSecrets.headers }
    try {
      this.mergeSecrets(
        env,
        input.env,
        input.removeEnvKeys,
        isValidEnvKey,
        '环境变量名',
        '环境变量'
      )
      this.mergeSecrets(
        headers,
        input.headers,
        input.removeHeaderKeys,
        isValidHeaderKey,
        '请求头名',
        '请求头'
      )
    } catch (err) {
      throw new Error(errorMessage(err))
    }
    return {
      id: existing?.id ?? '',
      existing,
      name,
      enabled,
      transport,
      command,
      args,
      cwd,
      url,
      env,
      headers
    }
  }

  /** 新增或更新外部 MCP 服务；密钥写入凭据库，配置写入设置。 */
  async saveServer(input: McpClientServerInput): Promise<McpClientServerView> {
    const settings = await this.settings.get()
    const existing = input?.id
      ? settings.mcpClientServers.find((server) => server.id === input.id)
      : undefined
    if (input?.id && !existing) throw new Error('外部 MCP 服务不存在')
    if (!existing && settings.mcpClientServers.length >= MCP_CLIENT_MAX_SERVERS) {
      throw new Error(`最多只能配置 ${MCP_CLIENT_MAX_SERVERS} 个外部 MCP 服务`)
    }
    const resolved = await this.resolveInput(input, settings)
    let id = resolved.id
    if (!id) {
      do {
        id = `mcp_${randomUUID().replace(/-/g, '').slice(0, 8)}`
      } while (settings.mcpClientServers.some((server) => server.id === id))
    }
    const now = Date.now()
    const envKeys = Object.keys(resolved.env)
    const headerKeys = Object.keys(resolved.headers)
    const nextConfig: McpClientServerConfig = {
      id,
      name: resolved.name,
      enabled: resolved.enabled,
      transport: resolved.transport,
      command: resolved.command,
      args: resolved.args,
      cwd: resolved.cwd,
      url: resolved.url,
      envKeys,
      headerKeys,
      createdAt: existing?.createdAt || now,
      updatedAt: now
    }
    if (envKeys.length === 0 && headerKeys.length === 0) {
      await this.vault.delete(secretKey(id))
    } else {
      await this.vault.set(secretKey(id), {
        mcpClient: { env: resolved.env, headers: resolved.headers }
      })
    }
    const nextList = existing
      ? settings.mcpClientServers.map((server) => (server.id === existing.id ? nextConfig : server))
      : [...settings.mcpClientServers, nextConfig]
    await this.settings.update({ mcpClientServers: nextList })
    await this.reload()
    return { ...nextConfig, status: 'idle', toolCount: 0 }
  }

  /** 删除外部 MCP 服务配置与凭据，并关闭对应连接。 */
  async deleteServer(id: string): Promise<void> {
    const settings = await this.settings.get()
    const nextList = settings.mcpClientServers.filter((server) => server.id !== id)
    if (nextList.length !== settings.mcpClientServers.length) {
      await this.settings.update({ mcpClientServers: nextList })
    }
    await this.vault.delete(secretKey(id))
    await this.reload()
  }

  /** 测试连接：临时建立会话调用 tools/list 后立即关闭，不修改配置或状态。 */
  async testServer(input: McpClientServerInput | string): Promise<McpClientTestResult> {
    const start = Date.now()
    let session: McpClientSession | null = null
    try {
      const settings = await this.settings.get()
      let config: McpClientServerConfig
      let secrets: McpClientSecrets
      if (typeof input === 'string') {
        const found = settings.mcpClientServers.find((server) => server.id === input)
        if (!found) throw new Error('外部 MCP 服务不存在')
        config = found
        secrets = await this.loadSecrets(found.id)
      } else {
        const resolved = await this.resolveInput(input, settings)
        const now = Date.now()
        config = {
          id: resolved.id || 'test',
          name: resolved.name,
          enabled: true,
          transport: resolved.transport,
          command: resolved.command,
          args: resolved.args,
          cwd: resolved.cwd,
          url: resolved.url,
          envKeys: Object.keys(resolved.env),
          headerKeys: Object.keys(resolved.headers),
          createdAt: now,
          updatedAt: now
        }
        secrets = { env: resolved.env, headers: resolved.headers }
      }
      session = await this.connector(config, secrets, this.version)
      const rawTools = await session.listTools()
      const tools = normalizeMcpSessionTools(rawTools).map((tool) => ({
        name: tool.name,
        description: tool.description
      }))
      return { ok: true, durationMs: Date.now() - start, tools }
    } catch (err) {
      return { ok: false, durationMs: Date.now() - start, tools: [], error: errorMessage(err) }
    } finally {
      if (session) await session.close().catch(() => {})
    }
  }

  /** 关闭全部运行时连接并清空状态；迟到连接发现 generation 变化后自动关闭。 */
  async reload(): Promise<void> {
    this.generation++
    const sessions: McpClientSession[] = []
    for (const runtime of this.runtimes.values()) sessions.push(runtime.session)
    this.runtimes = new Map()
    this.pending = new Map()
    this.statuses = new Map()
    await Promise.all(sessions.map((session) => session.close().catch(() => {})))
  }

  async dispose(): Promise<void> {
    await this.reload()
  }

  /** 写入一条审计记录；落盘失败不影响调用流程。 */
  async recordAudit(entry: Omit<McpClientAuditEntry, 'id' | 'timestamp'>): Promise<void> {
    try {
      await this.audit.append(entry)
    } catch {
      // 审计落盘异常不影响工具调用
    }
  }

  async listAudit(): Promise<McpClientAuditEntry[]> {
    return this.audit.list()
  }

  async clearAudit(): Promise<void> {
    await this.audit.clear()
  }
}
