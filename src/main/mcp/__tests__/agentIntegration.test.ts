import { describe, expect, it } from 'vitest'
import {
  AGENT_TOOL_NAMES,
  AgentDetectDeps,
  agentConfigPaths,
  agentToolMethod,
  buildCodexSection,
  buildCursorDeeplink,
  buildFullConfigJson,
  buildGeminiEntry,
  buildHttpEntry,
  buildQoderDeeplink,
  buildServerUrlEntry,
  buildVsCodeDeeplink,
  detectAgentTools,
  isMcpAgentToolId,
  mergeCodexToml,
  mergeMcpJson,
  mergeMcpJsonEntry,
  traeUserDir
} from '../agentIntegration'

const endpoint = { port: 8080, token: 'secret-token' }
const expectedEntry = {
  type: 'http',
  url: 'http://127.0.0.1:8080/mcp',
  headers: { Authorization: 'Bearer secret-token' }
}

function decodeBase64Json(value: string): unknown {
  const b64 = decodeURIComponent(value)
  return JSON.parse(Buffer.from(b64, 'base64').toString('utf8'))
}

describe('MCP 配置构造', () => {
  it('buildHttpEntry 生成标准 HTTP 条目', () => {
    expect(buildHttpEntry(endpoint)).toEqual(expectedEntry)
  })

  it('buildFullConfigJson 生成 mcpServers JSON', () => {
    expect(JSON.parse(buildFullConfigJson(endpoint))).toEqual({
      mcpServers: { terminalx: expectedEntry }
    })
  })

  it('buildGeminiEntry 使用 httpUrl + headers', () => {
    expect(buildGeminiEntry(endpoint)).toEqual({
      httpUrl: 'http://127.0.0.1:8080/mcp',
      headers: { Authorization: 'Bearer secret-token' }
    })
  })

  it('buildServerUrlEntry 使用 serverUrl + headers', () => {
    expect(buildServerUrlEntry(endpoint)).toEqual({
      serverUrl: 'http://127.0.0.1:8080/mcp',
      headers: { Authorization: 'Bearer secret-token' }
    })
  })
})

describe('Agent 工具 deeplink', () => {
  it('Qoder deeplink 严格 2 个参数且不含裸 +', () => {
    const url = buildQoderDeeplink('qoder-cn', endpoint)
    expect(url.startsWith('qoder-cn://aicoding.aicoding-deeplink/mcp/add?')).toBe(true)
    const query = url.slice(url.indexOf('?') + 1)
    expect(query).not.toContain('+')
    const parts = query.split('&')
    expect(parts).toHaveLength(2)
    const params = new Map(parts.map((p) => p.split('=') as [string, string]))
    expect(params.get('name')).toBe('terminalx')
    expect(decodeBase64Json(params.get('config') ?? '')).toEqual(expectedEntry)
  })

  it('Qoder 国际版 scheme 可切换', () => {
    expect(
      buildQoderDeeplink('qoder', endpoint).startsWith(
        'qoder://aicoding.aicoding-deeplink/mcp/add?'
      )
    ).toBe(true)
  })

  it('Cursor deeplink 携带 url 与 headers', () => {
    const url = buildCursorDeeplink(endpoint)
    expect(url.startsWith('cursor://anysphere.cursor-deeplink/mcp/install?')).toBe(true)
    const query = url.slice(url.indexOf('?') + 1)
    const parts = query.split('&')
    expect(parts).toHaveLength(2)
    const params = new Map(parts.map((p) => p.split('=') as [string, string]))
    expect(params.get('name')).toBe('terminalx')
    expect(decodeBase64Json(params.get('config') ?? '')).toEqual({
      url: expectedEntry.url,
      headers: expectedEntry.headers
    })
  })

  it('VS Code deeplink 为 encodeURIComponent(JSON)', () => {
    const url = buildVsCodeDeeplink(endpoint)
    expect(url.startsWith('vscode:mcp/install?')).toBe(true)
    const payload = url.slice('vscode:mcp/install?'.length)
    expect(payload).not.toContain('+')
    expect(JSON.parse(decodeURIComponent(payload))).toEqual({
      name: 'terminalx',
      ...expectedEntry
    })
  })
})

describe('mcp.json 合并', () => {
  it('文件不存在时新建', () => {
    const result = mergeMcpJson(null, endpoint)
    expect(result.conflict).toBe('none')
    expect(JSON.parse(result.content)).toEqual({ mcpServers: { terminalx: expectedEntry } })
    expect(result.content.endsWith('\n')).toBe(true)
  })

  it('保留根字段与其他 MCP 条目', () => {
    const existing = JSON.stringify(
      {
        firstStartTime: '2026-12-01T00:00:00.000Z',
        mcpServers: {
          other: { type: 'http', url: 'http://127.0.0.1:9999/mcp', headers: {} }
        }
      },
      null,
      2
    )
    const result = mergeMcpJson(existing, endpoint)
    expect(result.conflict).toBe('none')
    const parsed = JSON.parse(result.content) as Record<string, unknown>
    expect(parsed.firstStartTime).toBe('2026-12-01T00:00:00.000Z')
    expect(parsed.mcpServers).toEqual({
      other: { type: 'http', url: 'http://127.0.0.1:9999/mcp', headers: {} },
      terminalx: expectedEntry
    })
  })

  it('同名条目内容等价（键顺序不同）判定为 same 且不改写', () => {
    const existing = JSON.stringify(
      {
        mcpServers: {
          terminalx: {
            headers: { Authorization: 'Bearer secret-token' },
            url: 'http://127.0.0.1:8080/mcp',
            type: 'http'
          }
        }
      },
      null,
      2
    )
    const result = mergeMcpJson(existing, endpoint)
    expect(result.conflict).toBe('same')
    expect(result.content).toBe(existing)
  })

  it('同名条目内容不同判定为 different 并替换', () => {
    const existing = JSON.stringify(
      {
        mcpServers: {
          terminalx: { type: 'http', url: 'http://127.0.0.1:8080/mcp', headers: {} },
          keep: { command: 'node' }
        }
      },
      null,
      2
    )
    const result = mergeMcpJson(existing, { port: 9090, token: 'new-token' })
    expect(result.conflict).toBe('different')
    const parsed = JSON.parse(result.content) as { mcpServers: Record<string, unknown> }
    expect(parsed.mcpServers.terminalx).toEqual({
      type: 'http',
      url: 'http://127.0.0.1:9090/mcp',
      headers: { Authorization: 'Bearer new-token' }
    })
    expect(parsed.mcpServers.keep).toEqual({ command: 'node' })
  })

  it('includeType 为 false 时省略 type 字段', () => {
    const result = mergeMcpJson(null, endpoint, { includeType: false })
    const parsed = JSON.parse(result.content) as { mcpServers: Record<string, unknown> }
    expect(parsed.mcpServers.terminalx).toEqual({
      url: expectedEntry.url,
      headers: expectedEntry.headers
    })
  })

  it('非法 JSON 或 mcpServers 非对象时抛错', () => {
    expect(() => mergeMcpJson('{bad', endpoint)).toThrow()
    expect(() => mergeMcpJson('{"mcpServers":[]}', endpoint)).toThrow()
  })

  it('mergeMcpJsonEntry 合并 Gemini httpUrl 条目并保留已有 mcpServers', () => {
    const existing = JSON.stringify(
      {
        theme: 'dark',
        mcpServers: { other: { httpUrl: 'http://127.0.0.1:9999/mcp' } }
      },
      null,
      2
    )
    const entry = buildGeminiEntry(endpoint)
    const result = mergeMcpJsonEntry(existing, entry)
    expect(result.conflict).toBe('none')
    const parsed = JSON.parse(result.content) as {
      theme: string
      mcpServers: Record<string, unknown>
    }
    expect(parsed.theme).toBe('dark')
    expect(parsed.mcpServers).toEqual({
      other: { httpUrl: 'http://127.0.0.1:9999/mcp' },
      terminalx: entry
    })
    const again = mergeMcpJsonEntry(result.content, entry)
    expect(again.conflict).toBe('same')
  })

  it('mergeMcpJsonEntry 支持 serverUrl 条目冲突替换', () => {
    const existing = JSON.stringify({
      mcpServers: {
        terminalx: { serverUrl: 'http://127.0.0.1:1234/mcp', headers: {} },
        keep: { serverUrl: 'http://example.com/mcp' }
      }
    })
    const entry = buildServerUrlEntry({ port: 9090, token: 'new-token' })
    const result = mergeMcpJsonEntry(existing, entry)
    expect(result.conflict).toBe('different')
    const parsed = JSON.parse(result.content) as { mcpServers: Record<string, unknown> }
    expect(parsed.mcpServers.terminalx).toEqual(entry)
    expect(parsed.mcpServers.keep).toEqual({ serverUrl: 'http://example.com/mcp' })
  })
})

describe('Codex TOML 合并', () => {
  const section = buildCodexSection(endpoint)

  it('空配置直接写入段', () => {
    const result = mergeCodexToml(null, endpoint)
    expect(result.conflict).toBe('none')
    expect(result.content).toBe(`${section}\n`)
    expect(result.content).toContain('[mcp_servers.terminalx]')
    expect(result.content).toContain('url = "http://127.0.0.1:8080/mcp"')
    expect(result.content).toContain('http_headers = { Authorization = "Bearer secret-token" }')
  })

  it('保留其他段落并追加到末尾', () => {
    const existing = [
      '[mcp_servers]',
      '',
      '[mcp_servers.node_repl]',
      'command = "node"',
      '',
      '[projects."/tmp/x"]',
      'trust_level = "trusted"'
    ].join('\n')
    const result = mergeCodexToml(existing, endpoint)
    expect(result.conflict).toBe('none')
    expect(result.content.startsWith(`${existing}\n\n${section}\n`)).toBe(true)
  })

  it('已有相同段判定为 same 且不改写', () => {
    const existing = `[mcp_servers.other]\nurl = "http://x"\n\n${section}\n`
    const result = mergeCodexToml(existing, endpoint)
    expect(result.conflict).toBe('same')
    expect(result.content).toBe(existing)
  })

  it('已有不同段与子表时替换并清理', () => {
    const existing = [
      '[mcp_servers]',
      '',
      '[mcp_servers.terminalx]',
      'url = "http://127.0.0.1:1234/mcp"',
      '',
      '[mcp_servers.terminalx.http_headers]',
      'Authorization = "Bearer old"',
      '',
      '[mcp_servers.binance]',
      'url = "https://example.com"'
    ].join('\n')
    const result = mergeCodexToml(existing, endpoint)
    expect(result.conflict).toBe('different')
    expect(result.content).not.toContain('127.0.0.1:1234')
    expect(result.content).not.toContain('terminalx.http_headers')
    expect(result.content).not.toContain('Bearer old')
    expect(result.content).toContain('[mcp_servers]')
    expect(result.content).toContain('[mcp_servers.binance]\nurl = "https://example.com"')
    expect(result.content.endsWith(`${section}\n`)).toBe(true)
  })

  it('仅有子表也视为冲突并替换', () => {
    const existing = '[mcp_servers.terminalx.http_headers]\nAuthorization = "Bearer old"'
    const result = mergeCodexToml(existing, endpoint)
    expect(result.conflict).toBe('different')
    expect(result.content).toBe(`${section}\n`)
  })
})

describe('工具检测与路径', () => {
  function deps(overrides: Partial<AgentDetectDeps>): AgentDetectDeps {
    return {
      protocolApp: () => '',
      exists: () => false,
      home: '/home/u',
      platform: 'darwin',
      env: {},
      ...overrides
    }
  }

  it('协议注册检测 deeplink 工具', () => {
    const schemes: Record<string, string> = {
      'qoder-cn://': 'Qoder CN',
      'cursor://': 'Cursor',
      'vscode://': 'Visual Studio Code'
    }
    const tools = detectAgentTools(deps({ protocolApp: (s) => schemes[s] ?? '' }))
    expect(tools).toEqual([
      { id: 'qoder', name: 'Qoder', method: 'deeplink' },
      { id: 'cursor', name: 'Cursor', method: 'deeplink' },
      { id: 'vscode', name: 'VS Code', method: 'deeplink' }
    ])
  })

  it('Qoder 国际版 scheme 也能检测', () => {
    const tools = detectAgentTools(deps({ protocolApp: (s) => (s === 'qoder://' ? 'Qoder' : '') }))
    expect(tools.map((t) => t.id)).toEqual(['qoder'])
  })

  it('配置文件 / 目录检测文件类工具', () => {
    const present = new Set([
      '/home/u/.claude.json',
      '/home/u/.codex',
      '/home/u/.workbuddy',
      '/home/u/Library/Application Support/Trae CN/User'
    ])
    const tools = detectAgentTools(deps({ exists: (p) => present.has(p) }))
    expect(tools.map((t) => t.id)).toEqual(['trae', 'claude-code', 'codex', 'workbuddy'])
    expect(tools.every((t) => t.method === 'file')).toBe(true)
  })

  it('未安装的 Cursor 不出现在列表中', () => {
    const tools = detectAgentTools(deps({}))
    expect(tools).toEqual([])
  })

  it('检测 Gemini CLI、Antigravity 与 Windsurf', () => {
    const present = new Set(['/home/u/.gemini/settings.json', '/home/u/.codeium/windsurf'])
    const tools = detectAgentTools(deps({ exists: (p) => present.has(p) }))
    expect(tools.map((t) => t.id)).toEqual(['gemini', 'windsurf'])
    expect(tools.map((t) => t.name)).toEqual(['Gemini CLI', 'Windsurf'])

    const ag = detectAgentTools(
      deps({ exists: (p) => p === '/home/u/.gemini/config/mcp_config.json' })
    )
    expect(ag.map((t) => t.id)).toEqual(['antigravity'])
    const agDir = detectAgentTools(deps({ exists: (p) => p === '/home/u/.gemini/antigravity' }))
    expect(agDir.map((t) => t.id)).toEqual(['antigravity'])
    const wsProto = detectAgentTools(
      deps({ protocolApp: (s) => (s === 'windsurf://' ? 'Windsurf' : '') })
    )
    expect(wsProto.map((t) => t.id)).toEqual(['windsurf'])
  })

  it('Trae 用户目录跨平台解析', () => {
    expect(traeUserDir('/Users/u', 'darwin', {})).toBe(
      '/Users/u/Library/Application Support/Trae CN/User'
    )
    const winDir = traeUserDir('C:\\Users\\u', 'win32', {
      APPDATA: 'C:\\Users\\u\\AppData\\Roaming'
    })
    expect(winDir).toContain('C:\\Users\\u\\AppData\\Roaming')
    expect(winDir).toContain('Trae CN')
    expect(traeUserDir('/home/u', 'linux', {})).toBe('/home/u/.config/Trae CN/User')
    expect(traeUserDir('/home/u', 'linux', { XDG_CONFIG_HOME: '/cfg' })).toBe('/cfg/Trae CN/User')
  })

  it('agentConfigPaths 返回固定白名单路径', () => {
    const paths = agentConfigPaths('/Users/u', 'darwin', {})
    expect(paths.claudeCode).toBe('/Users/u/.claude.json')
    expect(paths.codex).toBe('/Users/u/.codex/config.toml')
    expect(paths.workbuddy).toBe('/Users/u/.workbuddy/mcp.json')
    expect(paths.trae).toBe('/Users/u/Library/Application Support/Trae CN/User/mcp.json')
    expect(paths.gemini).toBe('/Users/u/.gemini/settings.json')
    expect(paths.antigravity).toBe('/Users/u/.gemini/config/mcp_config.json')
    expect(paths.windsurf).toBe('/Users/u/.codeium/windsurf/mcp_config.json')
  })

  it('工具 id 与方式映射', () => {
    expect(isMcpAgentToolId('qoder')).toBe(true)
    expect(isMcpAgentToolId('unknown')).toBe(false)
    expect(agentToolMethod('vscode')).toBe('deeplink')
    expect(agentToolMethod('codex')).toBe('file')
    expect(agentToolMethod('gemini')).toBe('file')
    expect(Object.keys(AGENT_TOOL_NAMES)).toHaveLength(10)
  })
})
