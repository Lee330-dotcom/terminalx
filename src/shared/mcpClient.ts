import type { McpClientServerConfig, McpClientTransport } from './types'

/** 外部 MCP 服务配置上限与校验常量（主进程与渲染层共用） */
export const MCP_CLIENT_MAX_SERVERS = 20
export const MCP_CLIENT_NAME_MAX = 80
export const MCP_CLIENT_COMMAND_MAX = 500
export const MCP_CLIENT_ARGS_MAX = 32
export const MCP_CLIENT_ARG_MAX = 500
export const MCP_CLIENT_CWD_MAX = 500
export const MCP_CLIENT_URL_MAX = 1000
export const MCP_CLIENT_SECRET_KEYS_MAX = 32
export const MCP_CLIENT_SECRET_VALUE_MAX = 8192
export const MCP_CLIENT_TOOL_NAME_MAX = 128
export const MCP_CLIENT_TOOL_DESCRIPTION_MAX = 1000
export const MCP_CLIENT_TOOLS_PER_SERVER_MAX = 64
export const MCP_CLIENT_SCHEMA_MAX_BYTES = 32 * 1024
export const MCP_CLIENT_RESULT_MAX_BYTES = 50 * 1024
export const MCP_CLIENT_AUDIT_ARGS_MAX = 1000
export const MCP_CLIENT_AUDIT_SUMMARY_MAX = 200
export const MCP_CLIENT_AUDIT_VALUE_MAX = 200

const SERVER_ID_PATTERN = /^[A-Za-z0-9_-]{1,40}$/
const ENV_KEY_PATTERN = /^[A-Za-z_][A-Za-z0-9_]*$/
/** HTTP header 名：RFC 7230 token，天然不含 CR/LF */
const HEADER_KEY_PATTERN = /^[A-Za-z0-9!#$%&'*+.^_`|~-]{1,100}$/
const SENSITIVE_KEY_PATTERN = /pass(word|wd)?|secret|token|key|authorization|cookie|credential/i

export function isValidMcpClientServerId(value: unknown): value is string {
  return typeof value === 'string' && SERVER_ID_PATTERN.test(value)
}

export function isValidEnvKey(key: string): boolean {
  return key.length <= 128 && ENV_KEY_PATTERN.test(key)
}

export function isValidHeaderKey(key: string): boolean {
  return HEADER_KEY_PATTERN.test(key)
}

export function isValidMcpClientTransport(value: unknown): value is McpClientTransport {
  return value === 'stdio' || value === 'http'
}

/** HTTP 传输仅允许 http/https，且禁止 URL 内嵌用户名密码。 */
export function isValidMcpClientUrl(value: string): boolean {
  if (typeof value !== 'string' || value.length === 0 || value.length > MCP_CLIENT_URL_MAX) {
    return false
  }
  try {
    const url = new URL(value)
    if (url.protocol !== 'http:' && url.protocol !== 'https:') return false
    if (url.username || url.password) return false
    return true
  } catch {
    return false
  }
}

/** 参数列表归一化：去空白、去空行、限制条数与单条长度。 */
export function normalizeArgList(value: unknown): string[] {
  if (!Array.isArray(value)) return []
  const out: string[] = []
  for (const raw of value) {
    if (typeof raw !== 'string') continue
    const trimmed = raw.trim()
    if (!trimmed) continue
    out.push(trimmed.slice(0, MCP_CLIENT_ARG_MAX))
    if (out.length >= MCP_CLIENT_ARGS_MAX) break
  }
  return out
}

function normalizeKeyList(value: unknown, validate: (key: string) => boolean): string[] {
  if (!Array.isArray(value)) return []
  const out: string[] = []
  const seen = new Set<string>()
  for (const raw of value) {
    if (typeof raw !== 'string') continue
    const key = raw.trim()
    if (!key || !validate(key) || seen.has(key)) continue
    seen.add(key)
    out.push(key)
    if (out.length >= MCP_CLIENT_SECRET_KEYS_MAX) break
  }
  return out
}

function normalizeTimestamp(value: unknown): number {
  return typeof value === 'number' && Number.isFinite(value) && value > 0 ? Math.round(value) : 0
}

/** 归一化 settings 中的外部 MCP 服务列表：过滤非法项、限制上限、去重。 */
export function normalizeMcpClientServers(value: unknown): McpClientServerConfig[] {
  if (!Array.isArray(value)) return []
  const out: McpClientServerConfig[] = []
  const ids = new Set<string>()
  const names = new Set<string>()
  for (const item of value) {
    if (out.length >= MCP_CLIENT_MAX_SERVERS) break
    if (typeof item !== 'object' || item === null) continue
    const raw = item as Record<string, unknown>
    const id = typeof raw.id === 'string' ? raw.id.trim() : ''
    if (!isValidMcpClientServerId(id) || ids.has(id)) continue
    const name = typeof raw.name === 'string' ? raw.name.trim().slice(0, MCP_CLIENT_NAME_MAX) : ''
    if (!name || names.has(name)) continue
    const transport = isValidMcpClientTransport(raw.transport) ? raw.transport : null
    if (!transport) continue
    const command =
      typeof raw.command === 'string' ? raw.command.trim().slice(0, MCP_CLIENT_COMMAND_MAX) : ''
    const args = normalizeArgList(raw.args)
    const cwd = typeof raw.cwd === 'string' ? raw.cwd.trim().slice(0, MCP_CLIENT_CWD_MAX) : ''
    const url = typeof raw.url === 'string' ? raw.url.trim().slice(0, MCP_CLIENT_URL_MAX) : ''
    if (transport === 'stdio' ? !command : !isValidMcpClientUrl(url)) continue
    ids.add(id)
    names.add(name)
    out.push({
      id,
      name,
      enabled: raw.enabled !== false,
      transport,
      command,
      args,
      cwd,
      url,
      envKeys: normalizeKeyList(raw.envKeys, isValidEnvKey),
      headerKeys: normalizeKeyList(raw.headerKeys, isValidHeaderKey),
      createdAt: normalizeTimestamp(raw.createdAt),
      updatedAt: normalizeTimestamp(raw.updatedAt)
    })
  }
  return out
}

function sanitizeAuditValue(value: unknown, depth: number): unknown {
  if (value === null) return null
  if (typeof value === 'string') {
    return value.length > MCP_CLIENT_AUDIT_VALUE_MAX
      ? `${value.slice(0, MCP_CLIENT_AUDIT_VALUE_MAX)}…`
      : value
  }
  if (typeof value === 'number' || typeof value === 'boolean') return value
  if (depth >= 3) return '…'
  if (Array.isArray(value)) {
    return value.slice(0, 20).map((item) => sanitizeAuditValue(item, depth + 1))
  }
  if (typeof value === 'object') {
    const out: Record<string, unknown> = {}
    for (const [key, val] of Object.entries(value as Record<string, unknown>)) {
      out[key] = SENSITIVE_KEY_PATTERN.test(key) ? '***' : sanitizeAuditValue(val, depth + 1)
    }
    return out
  }
  return String(value)
}

/** 审计参数脱敏：敏感键值替换为 ***，长值/总长截断，输出 JSON 字符串。 */
export function sanitizeAuditArgs(value: unknown): string {
  let text: string
  try {
    text = JSON.stringify(sanitizeAuditValue(value, 0)) ?? ''
  } catch {
    text = String(value)
  }
  if (text.length > MCP_CLIENT_AUDIT_ARGS_MAX) {
    text = `${text.slice(0, MCP_CLIENT_AUDIT_ARGS_MAX)}…`
  }
  return text
}

/** 审计摘要截断：取首行并限制长度。 */
export function summarizeAuditText(text: string): string {
  const firstLine =
    text
      .split(/\r?\n/)
      .find((line) => line.trim() !== '')
      ?.trim() ?? ''
  return firstLine.length > MCP_CLIENT_AUDIT_SUMMARY_MAX
    ? `${firstLine.slice(0, MCP_CLIENT_AUDIT_SUMMARY_MAX)}…`
    : firstLine
}
