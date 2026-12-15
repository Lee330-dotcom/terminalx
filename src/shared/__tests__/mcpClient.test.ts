import { describe, expect, it } from 'vitest'
import {
  MCP_CLIENT_ARG_MAX,
  MCP_CLIENT_ARGS_MAX,
  MCP_CLIENT_AUDIT_ARGS_MAX,
  MCP_CLIENT_AUDIT_SUMMARY_MAX,
  MCP_CLIENT_AUDIT_VALUE_MAX,
  MCP_CLIENT_MAX_SERVERS,
  MCP_CLIENT_NAME_MAX,
  isValidEnvKey,
  isValidHeaderKey,
  isValidMcpClientServerId,
  isValidMcpClientTransport,
  isValidMcpClientUrl,
  normalizeArgList,
  normalizeMcpClientServers,
  sanitizeAuditArgs,
  summarizeAuditText
} from '../mcpClient'

function validStdio(overrides: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    id: 'srv_1',
    name: '数据库查询',
    enabled: true,
    transport: 'stdio',
    command: 'npx',
    args: ['-y', '@example/mcp-db'],
    cwd: '/tmp',
    url: '',
    envKeys: ['DB_PASSWORD'],
    headerKeys: [],
    createdAt: 1000.4,
    updatedAt: 2000.6,
    ...overrides
  }
}

function validHttp(overrides: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    id: 'srv_2',
    name: '云端控制台',
    transport: 'http',
    command: '',
    args: [],
    cwd: '',
    url: 'https://mcp.example.com/mcp',
    envKeys: [],
    headerKeys: ['Authorization'],
    ...overrides
  }
}

describe('外部 MCP 配置校验辅助', () => {
  it('serverId / transport 校验', () => {
    expect(isValidMcpClientServerId('mcp_1a2b3c4d')).toBe(true)
    expect(isValidMcpClientServerId('bad id')).toBe(false)
    expect(isValidMcpClientServerId('')).toBe(false)
    expect(isValidMcpClientServerId('x'.repeat(41))).toBe(false)
    expect(isValidMcpClientTransport('stdio')).toBe(true)
    expect(isValidMcpClientTransport('http')).toBe(true)
    expect(isValidMcpClientTransport('sse')).toBe(false)
  })

  it('env / header 键名校验', () => {
    expect(isValidEnvKey('DB_PASSWORD')).toBe(true)
    expect(isValidEnvKey('1BAD')).toBe(false)
    expect(isValidEnvKey('BAD-KEY')).toBe(false)
    expect(isValidEnvKey('A'.repeat(129))).toBe(false)
    expect(isValidHeaderKey('Authorization')).toBe(true)
    expect(isValidHeaderKey('X-Api-Key')).toBe(true)
    expect(isValidHeaderKey('Bad Header')).toBe(false)
    expect(isValidHeaderKey('Bad:Header')).toBe(false)
  })

  it('URL 仅允许 http/https 且禁止内嵌凭据', () => {
    expect(isValidMcpClientUrl('http://127.0.0.1:3000/mcp')).toBe(true)
    expect(isValidMcpClientUrl('https://mcp.example.com/mcp')).toBe(true)
    expect(isValidMcpClientUrl('ftp://example.com')).toBe(false)
    expect(isValidMcpClientUrl('file:///tmp/mcp')).toBe(false)
    expect(isValidMcpClientUrl('https://user:pass@example.com/mcp')).toBe(false)
    expect(isValidMcpClientUrl('https://user@example.com/mcp')).toBe(false)
    expect(isValidMcpClientUrl('')).toBe(false)
    expect(isValidMcpClientUrl('not a url')).toBe(false)
  })

  it('normalizeArgList 去空白并限制条数与长度', () => {
    expect(normalizeArgList([' -y ', '', 1, null, ' foo '])).toEqual(['-y', 'foo'])
    expect(normalizeArgList('nope')).toEqual([])
    const long = normalizeArgList(Array.from({ length: 40 }, (_, i) => `arg-${i}`))
    expect(long).toHaveLength(MCP_CLIENT_ARGS_MAX)
    expect(normalizeArgList(['x'.repeat(MCP_CLIENT_ARG_MAX + 10)])[0]).toHaveLength(
      MCP_CLIENT_ARG_MAX
    )
  })
})

describe('normalizeMcpClientServers', () => {
  it('非数组返回空列表', () => {
    expect(normalizeMcpClientServers(null)).toEqual([])
    expect(normalizeMcpClientServers({})).toEqual([])
    expect(normalizeMcpClientServers('x')).toEqual([])
  })

  it('保留合法 stdio / http 配置并归一化字段', () => {
    const list = normalizeMcpClientServers([
      validStdio({ args: [' -y ', '', 3, 'mcp-db'] }),
      validHttp()
    ])
    expect(list).toHaveLength(2)
    expect(list[0]).toMatchObject({
      id: 'srv_1',
      name: '数据库查询',
      enabled: true,
      transport: 'stdio',
      command: 'npx',
      args: ['-y', 'mcp-db'],
      cwd: '/tmp',
      envKeys: ['DB_PASSWORD'],
      createdAt: 1000,
      updatedAt: 2001
    })
    expect(list[1]).toMatchObject({
      id: 'srv_2',
      enabled: true,
      transport: 'http',
      url: 'https://mcp.example.com/mcp',
      headerKeys: ['Authorization']
    })
  })

  it('过滤非法、重复 id / 名称与缺失必填项的配置', () => {
    const list = normalizeMcpClientServers([
      validStdio({ id: 'dup', name: 'A' }),
      validStdio({ id: 'dup', name: 'B' }),
      validStdio({ id: 'name-dup', name: 'A' }),
      validStdio({ id: 'bad id', name: 'C' }),
      validStdio({ id: 'no-cmd', name: 'D', command: '   ' }),
      validHttp({ id: 'bad-url', name: 'E', url: 'ftp://x' }),
      validHttp({ id: 'cred-url', name: 'F', url: 'https://u:p@x/mcp' }),
      validStdio({ id: 'bad-transport', name: 'G', transport: 'sse' }),
      validStdio({ id: 'bad-type', name: 'H', transport: 'stdio', command: 'x', url: 5 })
    ])
    expect(list.map((s) => s.id)).toEqual(['dup', 'bad-type'])
    expect(list.find((s) => s.id === 'bad-type')?.url).toBe('')
  })

  it('enabled 缺省为 true，显式 false 保留', () => {
    const list = normalizeMcpClientServers([
      validStdio({ id: 'a', name: 'a', enabled: undefined }),
      validStdio({ id: 'b', name: 'b', enabled: false })
    ])
    expect(list.map((s) => s.enabled)).toEqual([true, false])
  })

  it('过滤非法密钥键名、去重并截断名称与命令', () => {
    const list = normalizeMcpClientServers([
      validStdio({
        id: 'k',
        name: 'N'.repeat(MCP_CLIENT_NAME_MAX + 10),
        command: 'c'.repeat(600),
        envKeys: ['OK_1', 'BAD-KEY', 'OK_1', 42, 'OK_2'],
        headerKeys: ['Authorization', 'Bad Header', 'Authorization', 'X-Trace']
      })
    ])
    expect(list).toHaveLength(1)
    expect(list[0].name).toHaveLength(MCP_CLIENT_NAME_MAX)
    expect(list[0].command).toHaveLength(500)
    expect(list[0].envKeys).toEqual(['OK_1', 'OK_2'])
    expect(list[0].headerKeys).toEqual(['Authorization', 'X-Trace'])
  })

  it(`最多保留 ${MCP_CLIENT_MAX_SERVERS} 个服务`, () => {
    const raw = Array.from({ length: MCP_CLIENT_MAX_SERVERS + 5 }, (_, i) =>
      validStdio({ id: `s${i}`, name: `n${i}` })
    )
    expect(normalizeMcpClientServers(raw)).toHaveLength(MCP_CLIENT_MAX_SERVERS)
  })
})

describe('sanitizeAuditArgs', () => {
  it('敏感键脱敏为 ***，普通键保留', () => {
    const out = sanitizeAuditArgs({
      sql: 'select 1',
      password: 'p@ss',
      apiKey: 'sk-123',
      token: 't',
      Authorization: 'Bearer x',
      cookie: 'a=b',
      nested: { secretValue: 'shh', ok: 1 }
    })
    expect(JSON.parse(out)).toEqual({
      sql: 'select 1',
      password: '***',
      apiKey: '***',
      token: '***',
      Authorization: '***',
      cookie: '***',
      nested: { secretValue: '***', ok: 1 }
    })
    expect(out).not.toContain('p@ss')
    expect(out).not.toContain('sk-123')
    expect(out).not.toContain('shh')
  })

  it('长字符串值与数组截断，总长受限', () => {
    const longValue = 'v'.repeat(MCP_CLIENT_AUDIT_VALUE_MAX + 50)
    const parsed = JSON.parse(sanitizeAuditArgs({ value: longValue })) as { value: string }
    expect(parsed.value).toHaveLength(MCP_CLIENT_AUDIT_VALUE_MAX + 1)
    expect(parsed.value.endsWith('…')).toBe(true)

    const arr = sanitizeAuditArgs({ items: Array.from({ length: 30 }, (_, i) => i) })
    expect((JSON.parse(arr) as { items: number[] }).items).toHaveLength(20)

    const manyKeys = Object.fromEntries(
      Array.from({ length: 8 }, (_, i) => [`k${i}`, 'y'.repeat(MCP_CLIENT_AUDIT_VALUE_MAX)])
    )
    const huge = sanitizeAuditArgs(manyKeys)
    expect(huge.length).toBeLessThanOrEqual(MCP_CLIENT_AUDIT_ARGS_MAX + 1)
    expect(huge.endsWith('…')).toBe(true)
  })

  it('深度超过 3 层的值折叠为省略号', () => {
    const out = sanitizeAuditArgs({ a: { b: { c: { d: 1 } } } })
    expect(JSON.parse(out)).toEqual({ a: { b: { c: '…' } } })
  })
})

describe('summarizeAuditText', () => {
  it('取首个非空行并截断到上限', () => {
    expect(summarizeAuditText('\n  \n  第一行  \n第二行')).toBe('第一行')
    expect(summarizeAuditText('')).toBe('')
    const long = summarizeAuditText('x'.repeat(MCP_CLIENT_AUDIT_SUMMARY_MAX + 10))
    expect(long).toHaveLength(MCP_CLIENT_AUDIT_SUMMARY_MAX + 1)
    expect(long.endsWith('…')).toBe(true)
  })
})
