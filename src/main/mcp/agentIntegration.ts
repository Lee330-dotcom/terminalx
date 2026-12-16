import { dirname, join } from 'path'
import { McpAgentConflict, McpAgentToolId, McpAgentToolInfo } from '@shared/types'
import {
  AGENT_MCP_NAME,
  McpEndpoint,
  McpHttpEntry,
  McpHttpEntryWithoutType,
  buildFullConfigJson,
  buildHttpEntry,
  mcpUrl
} from '@shared/mcpAgent'

export { AGENT_MCP_NAME, buildFullConfigJson, buildHttpEntry, mcpUrl }
export type { McpEndpoint, McpHttpEntry, McpHttpEntryWithoutType }

export interface McpFileMergeResult {
  content: string
  snippet: string
  conflict: McpAgentConflict
}

export interface McpJsonMergeOptions {
  /** 是否包含 `"type": "http"`（Trae CN 文档示例省略该字段） */
  includeType?: boolean
}

function base64Json(value: unknown): string {
  return Buffer.from(JSON.stringify(value), 'utf8').toString('base64')
}

/** Qoder deeplink：解析器要求严格 2 个查询参数，且原始查询串不能出现 `+` */
export function buildQoderDeeplink(scheme: 'qoder-cn' | 'qoder', endpoint: McpEndpoint): string {
  const config = encodeURIComponent(base64Json(buildHttpEntry(endpoint)))
  return `${scheme}://aicoding.aicoding-deeplink/mcp/add?name=${AGENT_MCP_NAME}&config=${config}`
}

export function buildCursorDeeplink(endpoint: McpEndpoint): string {
  const entry: McpHttpEntryWithoutType = {
    url: mcpUrl(endpoint.port),
    headers: { Authorization: `Bearer ${endpoint.token}` }
  }
  const config = encodeURIComponent(base64Json(entry))
  return `cursor://anysphere.cursor-deeplink/mcp/install?name=${AGENT_MCP_NAME}&config=${config}`
}

export function buildVsCodeDeeplink(endpoint: McpEndpoint): string {
  const payload = { name: AGENT_MCP_NAME, ...buildHttpEntry(endpoint) }
  return `vscode:mcp/install?${encodeURIComponent(JSON.stringify(payload))}`
}

/** Gemini CLI：`mcpServers.<name>` 使用 `httpUrl` + `headers` */
export function buildGeminiEntry(endpoint: McpEndpoint): {
  httpUrl: string
  headers: { Authorization: string }
} {
  return {
    httpUrl: mcpUrl(endpoint.port),
    headers: { Authorization: `Bearer ${endpoint.token}` }
  }
}

/** Antigravity 与 Windsurf：`mcpServers.<name>` 使用 `serverUrl` + `headers` */
export function buildServerUrlEntry(endpoint: McpEndpoint): {
  serverUrl: string
  headers: { Authorization: string }
} {
  return {
    serverUrl: mcpUrl(endpoint.port),
    headers: { Authorization: `Bearer ${endpoint.token}` }
  }
}

function stableStringify(value: unknown): string {
  if (value === null || typeof value !== 'object') return JSON.stringify(value)
  if (Array.isArray(value)) return `[${value.map(stableStringify).join(',')}]`
  const obj = value as Record<string, unknown>
  const keys = Object.keys(obj).sort()
  return `{${keys.map((k) => `${JSON.stringify(k)}:${stableStringify(obj[k])}`).join(',')}}`
}

export function mergeMcpJsonEntry(existing: string | null, entry: object): McpFileMergeResult {
  const snippet = JSON.stringify({ [AGENT_MCP_NAME]: entry }, null, 2)
  const text = existing ?? ''
  if (!text.trim()) {
    return {
      content: `${JSON.stringify({ mcpServers: { [AGENT_MCP_NAME]: entry } }, null, 2)}\n`,
      snippet,
      conflict: 'none'
    }
  }
  let root: unknown
  try {
    root = JSON.parse(text)
  } catch {
    throw new Error('现有配置文件不是有效的 JSON，未写入')
  }
  if (!root || typeof root !== 'object' || Array.isArray(root)) {
    throw new Error('现有配置文件格式不受支持，未写入')
  }
  const record = root as Record<string, unknown>
  const serversRaw = record.mcpServers
  if (
    serversRaw !== undefined &&
    (!serversRaw || typeof serversRaw !== 'object' || Array.isArray(serversRaw))
  ) {
    throw new Error('现有配置的 mcpServers 字段不是对象，未写入')
  }
  const servers = (serversRaw as Record<string, unknown> | undefined) ?? {}
  const current = servers[AGENT_MCP_NAME]
  const conflict: McpAgentConflict =
    current === undefined
      ? 'none'
      : stableStringify(current) === stableStringify(entry)
        ? 'same'
        : 'different'
  if (conflict === 'same') {
    return { content: text, snippet, conflict }
  }
  const merged = { ...record, mcpServers: { ...servers, [AGENT_MCP_NAME]: entry } }
  return { content: `${JSON.stringify(merged, null, 2)}\n`, snippet, conflict }
}

export function mergeMcpJson(
  existing: string | null,
  endpoint: McpEndpoint,
  options: McpJsonMergeOptions = {}
): McpFileMergeResult {
  const full = buildHttpEntry(endpoint)
  const entry: McpHttpEntry | McpHttpEntryWithoutType =
    options.includeType === false ? { url: full.url, headers: full.headers } : full
  return mergeMcpJsonEntry(existing, entry)
}

function tomlString(value: string): string {
  const escaped = value
    .replace(/\\/g, '\\\\')
    .replace(/"/g, '\\"')
    .replace(/\t/g, '\\t')
    .replace(/\n/g, '\\n')
    .replace(/\r/g, '\\r')
  return `"${escaped}"`
}

export function buildCodexSection(endpoint: McpEndpoint): string {
  return [
    `[mcp_servers.${AGENT_MCP_NAME}]`,
    `url = ${tomlString(mcpUrl(endpoint.port))}`,
    `http_headers = { Authorization = ${tomlString(`Bearer ${endpoint.token}`)} }`
  ].join('\n')
}

const TOML_HEADER = /^\s*\[([^\]]+)\]\s*(?:#.*)?$/

function tomlTableName(raw: string): string {
  return raw
    .split('.')
    .map((part) => part.trim().replace(/^["']|["']$/g, ''))
    .join('.')
}

function isTerminalxTable(table: string): boolean {
  const base = `mcp_servers.${AGENT_MCP_NAME}`
  return table === base || table.startsWith(`${base}.`)
}

export function mergeCodexToml(existing: string | null, endpoint: McpEndpoint): McpFileMergeResult {
  const snippet = buildCodexSection(endpoint)
  const text = existing ?? ''
  const lines = text.split(/\r?\n/)
  const headers: { index: number; table: string }[] = []
  for (let i = 0; i < lines.length; i++) {
    const m = TOML_HEADER.exec(lines[i])
    if (m) headers.push({ index: i, table: tomlTableName(m[1]) })
  }
  const sections = headers.map((h, i) => ({
    start: h.index,
    end: i + 1 < headers.length ? headers[i + 1].index : lines.length,
    table: h.table
  }))
  const targetSections = sections.filter((s) => isTerminalxTable(s.table))
  if (targetSections.length > 0) {
    const existingTarget = targetSections
      .map((s) => lines.slice(s.start, s.end).join('\n').trim())
      .filter(Boolean)
      .join('\n')
    if (existingTarget === snippet.trim()) {
      return { content: text, snippet, conflict: 'same' }
    }
  }
  const remove = new Set<number>()
  for (const s of targetSections) {
    for (let i = s.start; i < s.end; i++) remove.add(i)
  }
  const kept = lines.filter((_, i) => !remove.has(i))
  const body = kept.join('\n').replace(/\s+$/, '')
  const content = body ? `${body}\n\n${snippet}\n` : `${snippet}\n`
  return {
    content,
    snippet,
    conflict: targetSections.length > 0 ? 'different' : 'none'
  }
}

export interface AgentDetectDeps {
  protocolApp: (scheme: string) => string
  exists: (path: string) => boolean
  home: string
  platform: NodeJS.Platform
  env: NodeJS.ProcessEnv
}

export interface AgentConfigPaths {
  claudeCode: string
  codex: string
  workbuddy: string
  trae: string
  cursor: string
  vscode: string
  gemini: string
  antigravity: string
  windsurf: string
}

export const AGENT_TOOL_NAMES: Record<McpAgentToolId, string> = {
  qoder: 'Qoder',
  cursor: 'Cursor',
  vscode: 'VS Code',
  trae: 'Trae CN',
  'claude-code': 'Claude Code',
  codex: 'Codex',
  workbuddy: 'WorkBuddy',
  gemini: 'Gemini CLI',
  antigravity: 'Antigravity',
  windsurf: 'Windsurf'
}

const DEEPLINK_TOOLS: readonly McpAgentToolId[] = ['qoder', 'cursor', 'vscode']

export function isMcpAgentToolId(value: unknown): value is McpAgentToolId {
  return typeof value === 'string' && value in AGENT_TOOL_NAMES
}

export function agentToolMethod(id: McpAgentToolId): 'deeplink' | 'file' {
  return DEEPLINK_TOOLS.includes(id) ? 'deeplink' : 'file'
}

export function traeUserDir(
  home: string,
  platform: NodeJS.Platform,
  env: NodeJS.ProcessEnv
): string {
  if (platform === 'darwin') {
    return join(home, 'Library', 'Application Support', 'Trae CN', 'User')
  }
  if (platform === 'win32') {
    const appData = env.APPDATA || join(home, 'AppData', 'Roaming')
    return join(appData, 'Trae CN', 'User')
  }
  const configHome = env.XDG_CONFIG_HOME || join(home, '.config')
  return join(configHome, 'Trae CN', 'User')
}

export function agentConfigPaths(
  home: string,
  platform: NodeJS.Platform,
  env: NodeJS.ProcessEnv
): AgentConfigPaths {
  return {
    claudeCode: join(home, '.claude.json'),
    codex: join(home, '.codex', 'config.toml'),
    workbuddy: join(home, '.workbuddy', 'mcp.json'),
    trae: join(traeUserDir(home, platform, env), 'mcp.json'),
    cursor: join(home, '.cursor', 'mcp.json'),
    vscode: join(home, '.vscode', 'mcp.json'),
    gemini: join(home, '.gemini', 'settings.json'),
    antigravity: join(home, '.gemini', 'config', 'mcp_config.json'),
    windsurf: join(home, '.codeium', 'windsurf', 'mcp_config.json')
  }
}

export function detectAgentTools(deps: AgentDetectDeps): McpAgentToolInfo[] {
  const paths = agentConfigPaths(deps.home, deps.platform, deps.env)
  const traeDir = traeUserDir(deps.home, deps.platform, deps.env)
  const has = (scheme: string): boolean => deps.protocolApp(scheme) !== ''
  const candidates: { id: McpAgentToolId; installed: boolean }[] = [
    { id: 'qoder', installed: has('qoder-cn://') || has('qoder://') },
    { id: 'cursor', installed: has('cursor://') || deps.exists(dirname(paths.cursor)) },
    { id: 'vscode', installed: has('vscode://') || deps.exists(dirname(paths.vscode)) },
    { id: 'trae', installed: has('trae-cn://') || deps.exists(traeDir) },
    {
      id: 'claude-code',
      installed: deps.exists(paths.claudeCode) || deps.exists(join(deps.home, '.claude'))
    },
    {
      id: 'codex',
      installed: deps.exists(paths.codex) || deps.exists(join(deps.home, '.codex'))
    },
    {
      id: 'workbuddy',
      installed: has('workbuddy://') || deps.exists(join(deps.home, '.workbuddy'))
    },
    { id: 'gemini', installed: deps.exists(paths.gemini) },
    {
      id: 'antigravity',
      installed:
        deps.exists(paths.antigravity) || deps.exists(join(deps.home, '.gemini', 'antigravity'))
    },
    { id: 'windsurf', installed: has('windsurf://') || deps.exists(dirname(paths.windsurf)) }
  ]
  return candidates
    .filter((c) => c.installed)
    .map((c) => ({ id: c.id, name: AGENT_TOOL_NAMES[c.id], method: agentToolMethod(c.id) }))
}
