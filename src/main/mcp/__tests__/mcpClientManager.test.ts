import { describe, it, expect, vi, beforeEach } from 'vitest'
import { promises as fs } from 'fs'
import { tmpdir } from 'os'
import { join } from 'path'
import { SettingsStore } from '../../store/settingsStore'
import { CredentialVault, KeyProtector } from '../../store/credentialVault'
import { McpClientAuditStore } from '../../store/mcpClientAuditStore'
import {
  formatMcpCallContent,
  MCP_CLIENT_SECRET_KEY_PREFIX,
  McpClientCallOutput,
  McpClientConnector,
  McpClientManager,
  McpClientSecrets,
  McpClientSession,
  McpClientSessionTool,
  normalizeMcpSessionTools,
  normalizeToolSchema,
  truncateToolOutput
} from '../mcpClientManager'
import { McpClientServerConfig } from '@shared/types'

const fakeProtector: KeyProtector = {
  encrypt: (data) => Buffer.from(data.toString('base64')),
  decrypt: (data) => Buffer.from(data.toString(), 'base64')
}

function makeTool(
  name: string,
  overrides: Partial<McpClientSessionTool> = {}
): McpClientSessionTool {
  return {
    name,
    description: `${name} tool`,
    inputSchema: { type: 'object', properties: {} },
    readOnly: false,
    destructive: false,
    ...overrides
  }
}

interface FakeSession extends McpClientSession {
  calls: { toolName: string; args: Record<string, unknown> }[]
  closed: boolean
  triggerClose: () => void
}

function createFakeSession(
  tools: McpClientSessionTool[],
  opts: {
    listError?: Error
    call?: (toolName: string, args: Record<string, unknown>) => McpClientCallOutput
    closeError?: Error
  } = {}
): FakeSession {
  let closeCb: (() => void) | undefined
  const session: FakeSession = {
    calls: [],
    closed: false,
    async listTools() {
      if (opts.listError) throw opts.listError
      return tools
    },
    async callTool(toolName, args) {
      session.calls.push({ toolName, args })
      if (opts.call) return opts.call(toolName, args)
      return { content: `ok:${toolName}`, isError: false, truncated: false }
    },
    async close() {
      session.closed = true
      if (opts.closeError) throw opts.closeError
    },
    onClose(cb) {
      closeCb = cb
    },
    triggerClose() {
      closeCb?.()
    }
  }
  return session
}

interface Harness {
  dir: string
  settings: SettingsStore
  vault: CredentialVault
  audit: McpClientAuditStore
  manager: McpClientManager
  connector: ReturnType<typeof vi.fn>
  secretsSeen: { config: McpClientServerConfig; secrets: McpClientSecrets }[]
  sessions: Record<string, FakeSession>
  setSessionFactory: (
    factory: (config: McpClientServerConfig, secrets: McpClientSecrets) => McpClientSession
  ) => void
}

async function createHarness(): Promise<Harness> {
  const dir = await fs.mkdtemp(join(tmpdir(), 'terminalx-mcp-client-'))
  const settings = new SettingsStore(join(dir, 'settings.json'))
  const vault = new CredentialVault(join(dir, 'credentials.enc'), fakeProtector)
  const audit = new McpClientAuditStore(join(dir, 'mcp-client-audit.json'))
  const harness = {
    dir,
    settings,
    vault,
    audit,
    secretsSeen: [] as Harness['secretsSeen'],
    sessions: {} as Record<string, FakeSession>
  } as Harness
  let factory = (config: McpClientServerConfig, _secrets: McpClientSecrets): McpClientSession =>
    createFakeSession([makeTool(`${config.name}-echo`)])
  const connector: McpClientConnector = vi.fn(async (config, secrets) => {
    harness.secretsSeen.push({ config, secrets })
    const session = factory(config, secrets)
    if (config.id) harness.sessions[config.id] = session as FakeSession
    return session
  })
  harness.connector = connector as unknown as ReturnType<typeof vi.fn>
  harness.setSessionFactory = (next) => {
    factory = next
  }
  harness.manager = new McpClientManager({
    settings,
    vault,
    audit,
    version: '1.5.0',
    connector
  })
  return harness
}

async function waitUntil(predicate: () => boolean, timeoutMs = 3000): Promise<void> {
  const started = Date.now()
  while (!predicate()) {
    if (Date.now() - started > timeoutMs) throw new Error('waitUntil timeout')
    await new Promise((r) => setTimeout(r, 5))
  }
}

let h: Harness

beforeEach(async () => {
  h = await createHarness()
})

describe('McpClientManager 配置与凭据', () => {
  it('新增 stdio 服务：密钥只进凭据库，配置与列表不含明文', async () => {
    const saved = await h.manager.saveServer({
      name: '数据库查询',
      transport: 'stdio',
      command: 'npx',
      args: ['-y', 'mcp-db'],
      cwd: '/srv/app',
      env: { DB_PASSWORD: 'SuperSecret123', DB_HOST: 'db.internal' }
    })
    expect(saved.id).toMatch(/^mcp_[a-z0-9]{8}$/)
    expect(saved.status).toBe('idle')
    expect(saved.toolCount).toBe(0)
    expect(saved.envKeys.sort()).toEqual(['DB_HOST', 'DB_PASSWORD'])
    expect(saved.command).toBe('npx')
    expect(saved.args).toEqual(['-y', 'mcp-db'])

    const vaultPayload = await h.vault.get(`${MCP_CLIENT_SECRET_KEY_PREFIX}${saved.id}`)
    expect(vaultPayload?.mcpClient?.env).toEqual({
      DB_PASSWORD: 'SuperSecret123',
      DB_HOST: 'db.internal'
    })
    // 设置文件与列表接口都不能出现明文密钥
    const settingsRaw = await fs.readFile(join(h.dir, 'settings.json'), 'utf8')
    expect(settingsRaw).not.toContain('SuperSecret123')
    expect(settingsRaw).not.toContain('db.internal')
    const vaultRaw = await fs.readFile(join(h.dir, 'credentials.enc'), 'utf8')
    expect(vaultRaw).not.toContain('SuperSecret123')
    const listed = JSON.stringify(await h.manager.listServers())
    expect(listed).not.toContain('SuperSecret123')
  })

  it('新增 http 服务保存请求头密钥', async () => {
    const saved = await h.manager.saveServer({
      name: '云端控制台',
      transport: 'http',
      url: 'https://mcp.example.com/mcp',
      headers: { Authorization: 'Bearer abc.def' }
    })
    expect(saved.transport).toBe('http')
    expect(saved.headerKeys).toEqual(['Authorization'])
    const payload = await h.vault.get(`${MCP_CLIENT_SECRET_KEY_PREFIX}${saved.id}`)
    expect(payload?.mcpClient?.headers).toEqual({ Authorization: 'Bearer abc.def' })
  })

  it('编辑服务：未提交的密钥保留，空值保留原值，remove 删除，新值覆盖', async () => {
    const saved = await h.manager.saveServer({
      name: 'db',
      transport: 'stdio',
      command: 'npx',
      env: { TOKEN: 'old-token', KEEP: 'keep-me', DROP: 'drop-me' }
    })
    await h.manager.saveServer({
      id: saved.id,
      name: 'db',
      transport: 'stdio',
      command: 'node',
      args: ['server.js'],
      env: { TOKEN: 'new-token', EMPTY: '' },
      removeEnvKeys: ['DROP']
    })
    const payload = await h.vault.get(`${MCP_CLIENT_SECRET_KEY_PREFIX}${saved.id}`)
    expect(payload?.mcpClient?.env).toEqual({ TOKEN: 'new-token', KEEP: 'keep-me' })
    const config = (await h.settings.get()).mcpClientServers[0]
    expect(config.command).toBe('node')
    expect(config.args).toEqual(['server.js'])
    expect(config.envKeys.sort()).toEqual(['KEEP', 'TOKEN'])
  })

  it('删除全部密钥后清理凭据库条目', async () => {
    const saved = await h.manager.saveServer({
      name: 'db',
      transport: 'stdio',
      command: 'npx',
      env: { TOKEN: 't' }
    })
    await h.manager.saveServer({
      id: saved.id,
      name: 'db',
      transport: 'stdio',
      command: 'npx',
      removeEnvKeys: ['TOKEN']
    })
    expect(await h.vault.get(`${MCP_CLIENT_SECRET_KEY_PREFIX}${saved.id}`)).toBeNull()
    expect((await h.settings.get()).mcpClientServers[0].envKeys).toEqual([])
  })

  it('校验非法输入并给出可读错误', async () => {
    await expect(
      h.manager.saveServer({ name: '  ', transport: 'stdio', command: 'npx' })
    ).rejects.toThrow('服务名称不能为空')
    await expect(
      h.manager.saveServer({ name: 'a', transport: 'stdio', command: '   ' })
    ).rejects.toThrow('stdio 服务需要填写启动命令')
    await expect(h.manager.saveServer({ name: 'a', transport: 'http', url: '' })).rejects.toThrow(
      'HTTP 服务需要填写 URL'
    )
    await expect(
      h.manager.saveServer({ name: 'a', transport: 'http', url: 'ftp://example.com' })
    ).rejects.toThrow('URL 无效')
    await expect(
      h.manager.saveServer({
        name: 'a',
        transport: 'http',
        url: 'https://user:pass@example.com/mcp'
      })
    ).rejects.toThrow('URL 无效')
    await expect(
      h.manager.saveServer({
        name: 'a',
        transport: 'stdio',
        command: 'npx',
        env: { 'BAD-KEY': 'v' }
      })
    ).rejects.toThrow('环境变量名「BAD-KEY」不合法')
    await expect(
      h.manager.saveServer({
        name: 'a',
        transport: 'http',
        url: 'https://x/mcp',
        headers: { 'Bad Header': 'v' }
      })
    ).rejects.toThrow('请求头名「Bad Header」不合法')

    await h.manager.saveServer({ name: '唯一', transport: 'stdio', command: 'npx' })
    await expect(
      h.manager.saveServer({ name: '唯一', transport: 'stdio', command: 'node' })
    ).rejects.toThrow('已存在同名服务')
    await expect(
      h.manager.saveServer({ id: 'mcp_missing', name: 'x', transport: 'stdio', command: 'npx' })
    ).rejects.toThrow('外部 MCP 服务不存在')
  })

  it(`最多配置 20 个服务`, async () => {
    for (let i = 0; i < 20; i++) {
      await h.manager.saveServer({ name: `svc-${i}`, transport: 'stdio', command: 'npx' })
    }
    await expect(
      h.manager.saveServer({ name: 'svc-21', transport: 'stdio', command: 'npx' })
    ).rejects.toThrow('最多只能配置 20 个外部 MCP 服务')
  })

  it('同一服务重复保存为覆盖更新，不产生重复配置', async () => {
    const saved = await h.manager.saveServer({
      name: 'db',
      transport: 'stdio',
      command: 'npx'
    })
    await h.manager.saveServer({ id: saved.id, name: 'db2', transport: 'stdio', command: 'node' })
    const list = await h.manager.listServers()
    expect(list).toHaveLength(1)
    expect(list[0]).toMatchObject({ id: saved.id, name: 'db2', command: 'node' })
    expect(list[0].createdAt).toBe(saved.createdAt)
  })
})

describe('McpClientManager 连接与工具合并', () => {
  async function saveThreeServers(): Promise<void> {
    h.setSessionFactory((config) => {
      if (config.name === 'db') {
        return createFakeSession([
          makeTool('query', { description: '执行 SQL' }),
          makeTool('list_tables', { readOnly: true })
        ])
      }
      if (config.name === 'jira') {
        return createFakeSession([makeTool('search_issues')])
      }
      return createFakeSession([
        makeTool('list_instances'),
        makeTool('restart_instance', { destructive: true })
      ])
    })
    await h.manager.saveServer({
      name: 'db',
      transport: 'stdio',
      command: 'npx',
      env: { DB_PASSWORD: 'p' }
    })
    await h.manager.saveServer({
      name: 'jira',
      transport: 'http',
      url: 'https://jira.example.com/mcp'
    })
    await h.manager.saveServer({
      name: 'cloud',
      transport: 'stdio',
      command: 'cloud-mcp',
      args: ['--stdio']
    })
  }

  it('合并 3 个服务的工具并附带服务标识与密钥', async () => {
    await saveThreeServers()
    const tools = await h.manager.listTools()
    expect(tools).toHaveLength(5)
    expect(tools.map((t) => `${t.serverName}:${t.toolName}`)).toEqual([
      'db:query',
      'db:list_tables',
      'jira:search_issues',
      'cloud:list_instances',
      'cloud:restart_instance'
    ])
    expect(tools.find((t) => t.toolName === 'query')).toMatchObject({
      description: '执行 SQL',
      readOnly: false,
      destructive: false,
      inputSchema: { type: 'object', properties: {} }
    })
    expect(tools.find((t) => t.toolName === 'list_tables')?.readOnly).toBe(true)
    expect(tools.find((t) => t.toolName === 'restart_instance')?.destructive).toBe(true)
    const dbSecrets = h.secretsSeen.find((s) => s.config.name === 'db')?.secrets
    expect(dbSecrets?.env).toEqual({ DB_PASSWORD: 'p' })

    const servers = await h.manager.listServers()
    for (const server of servers) {
      expect(server.status).toBe('connected')
    }
    expect(servers.find((s) => s.name === 'db')?.toolCount).toBe(2)
    expect(servers.find((s) => s.name === 'cloud')?.toolCount).toBe(2)
    expect(h.connector).toHaveBeenCalledTimes(3)

    // 再次拉取复用已建立连接
    await h.manager.listTools()
    expect(h.connector).toHaveBeenCalledTimes(3)
  })

  it('禁用服务不连接且不返回工具；重新启用后连接', async () => {
    await saveThreeServers()
    await h.manager.listTools()
    const jira = (await h.manager.listServers()).find((s) => s.name === 'jira')!
    await h.manager.saveServer({
      id: jira.id,
      name: jira.name,
      transport: jira.transport,
      enabled: false
    })
    const tools = await h.manager.listTools()
    expect(tools.some((t) => t.serverName === 'jira')).toBe(false)
    const disabledView = (await h.manager.listServers()).find((s) => s.id === jira.id)!
    expect(disabledView.status).toBe('idle')
    expect(disabledView.toolCount).toBe(0)
    // 被禁用时已有连接会被关闭
    expect(h.sessions[jira.id]?.closed).toBe(true)

    await h.manager.saveServer({
      id: jira.id,
      name: jira.name,
      transport: jira.transport,
      enabled: true
    })
    const again = await h.manager.listTools()
    expect(again.some((t) => t.serverName === 'jira')).toBe(true)
  })

  it('单服务连接/列工具失败被隔离，其余服务照常返回工具', async () => {
    h.setSessionFactory((config) => {
      if (config.name === 'broken') {
        return createFakeSession([], { listError: new Error('tools/list 失败') })
      }
      return createFakeSession([makeTool('echo')])
    })
    await h.manager.saveServer({ name: 'ok', transport: 'stdio', command: 'ok-mcp' })
    await h.manager.saveServer({ name: 'broken', transport: 'stdio', command: 'broken-mcp' })
    const tools = await h.manager.listTools()
    expect(tools).toHaveLength(1)
    expect(tools[0].serverName).toBe('ok')

    const views = await h.manager.listServers()
    const broken = views.find((s) => s.name === 'broken')!
    expect(broken.status).toBe('error')
    expect(broken.toolCount).toBe(0)
    expect(broken.error).toContain('tools/list 失败')
    expect(views.find((s) => s.name === 'ok')?.status).toBe('connected')

    // 同签名失败不重复重试连接
    await h.manager.listTools()
    expect(h.connector.mock.calls.filter((c) => c[0].name === 'broken')).toHaveLength(1)

    // 配置变更后签名变化，允许重新连接
    await h.manager.saveServer({
      id: broken.id,
      name: 'broken',
      transport: 'stdio',
      command: 'broken-mcp',
      args: ['--retry']
    })
    await h.manager.listTools()
    expect(h.connector.mock.calls.filter((c) => c[0].name === 'broken')).toHaveLength(2)
  })

  it('连接器抛错同样被隔离并记录错误', async () => {
    h.setSessionFactory((config) => {
      if (config.name === 'bad') throw new Error('spawn bad ENOENT')
      return createFakeSession([makeTool('ok')])
    })
    await h.manager.saveServer({ name: 'good', transport: 'stdio', command: 'good-mcp' })
    await h.manager.saveServer({ name: 'bad', transport: 'stdio', command: 'bad-mcp' })
    const tools = await h.manager.listTools()
    expect(tools.map((t) => t.serverName)).toEqual(['good'])
    const bad = (await h.manager.listServers()).find((s) => s.name === 'bad')!
    expect(bad.status).toBe('error')
    expect(bad.error).toContain('ENOENT')
  })

  it('已被移除的服务运行时会在下次拉取时关闭', async () => {
    await h.manager.saveServer({ name: 'gone', transport: 'stdio', command: 'gone-mcp' })
    const [view] = await h.manager.listServers()
    await h.manager.listTools()
    expect(h.sessions[view.id]?.closed).toBe(false)
    // 直接从设置移除（模拟导入/外部更新）后拉取工具应断开运行时
    await h.settings.update({ mcpClientServers: [] })
    await h.manager.listTools()
    expect(h.sessions[view.id]?.closed).toBe(true)
  })

  it('callTool 返回内容与耗时，未知/禁用/未列出工具报错', async () => {
    let callHandler: ((name: string) => McpClientCallOutput) | null = null
    h.setSessionFactory(() =>
      createFakeSession([makeTool('query'), makeTool('read_file')], {
        call: (name) => callHandler?.(name) ?? { content: '', isError: false, truncated: false }
      })
    )
    const saved = await h.manager.saveServer({ name: 'db', transport: 'stdio', command: 'db-mcp' })
    await h.manager.listTools()
    callHandler = () => ({ content: 'rows: 3', isError: false, truncated: false })
    const result = await h.manager.callTool(saved.id, 'query', { sql: 'select 3' })
    expect(result.content).toBe('rows: 3')
    expect(result.isError).toBe(false)
    expect(result.truncated).toBe(false)
    expect(result.durationMs).toBeGreaterThanOrEqual(0)
    expect(h.sessions[saved.id].calls).toEqual([{ toolName: 'query', args: { sql: 'select 3' } }])

    callHandler = () => ({ content: 'permission denied', isError: true, truncated: false })
    const errored = await h.manager.callTool(saved.id, 'read_file', { path: '/etc/shadow' })
    expect(errored.isError).toBe(true)
    expect(errored.content).toBe('permission denied')

    await expect(h.manager.callTool('mcp_missing', 'query', {})).rejects.toThrow('不存在')
    await expect(h.manager.callTool(saved.id, 'drop_db', {})).rejects.toThrow('不在服务')
  })

  it('callTool 输出超过 50KB 时截断并标注', async () => {
    const huge = 'A'.repeat(60 * 1024)
    h.setSessionFactory(() =>
      createFakeSession([makeTool('dump')], {
        call: () => ({ content: huge, isError: false, truncated: false })
      })
    )
    const saved = await h.manager.saveServer({
      name: 'dump',
      transport: 'stdio',
      command: 'dump-mcp'
    })
    await h.manager.listTools()
    const result = await h.manager.callTool(saved.id, 'dump', {})
    expect(result.truncated).toBe(true)
    expect(result.content.length).toBeLessThan(huge.length)
    expect(result.content).toContain('输出过长')
  })

  it('连接断开回调把状态标记为 error 并移除运行时', async () => {
    h.setSessionFactory(() => createFakeSession([makeTool('echo')]))
    const saved = await h.manager.saveServer({ name: 'db', transport: 'stdio', command: 'db-mcp' })
    await h.manager.listTools()
    expect((await h.manager.listServers())[0].status).toBe('connected')
    h.sessions[saved.id].triggerClose()
    const view = (await h.manager.listServers())[0]
    expect(view.status).toBe('error')
    expect(view.error).toBe('连接已断开')
  })
})

describe('McpClientManager 测试连接与重载', () => {
  it('testServer 用临时会话测试表单配置，不落盘也不改状态', async () => {
    h.setSessionFactory(() =>
      createFakeSession([
        makeTool('query', { description: '执行 SQL' }),
        makeTool('schema', { description: '' })
      ])
    )
    const result = await h.manager.testServer({
      name: '临时测试',
      transport: 'stdio',
      command: 'npx',
      env: { DB_PASSWORD: 'secret' }
    })
    expect(result.ok).toBe(true)
    expect(result.error).toBeUndefined()
    expect(result.tools).toEqual([
      { name: 'query', description: '执行 SQL' },
      { name: 'schema', description: '' }
    ])
    expect(h.secretsSeen[0].secrets.env).toEqual({ DB_PASSWORD: 'secret' })
    expect((await h.settings.get()).mcpClientServers).toEqual([])
    expect(await h.manager.listServers()).toEqual([])
    // 临时会话用完即关
    expect(Object.values(h.sessions)[0].closed).toBe(true)
  })

  it('testServer 按 id 测试已保存服务，合并已存密钥', async () => {
    h.setSessionFactory(() => createFakeSession([makeTool('query')]))
    const saved = await h.manager.saveServer({
      name: 'db',
      transport: 'stdio',
      command: 'db-mcp',
      env: { TOKEN: 'stored-token' }
    })
    const result = await h.manager.testServer(saved.id)
    expect(result.ok).toBe(true)
    expect(result.tools).toEqual([{ name: 'query', description: 'query tool' }])
    expect(h.secretsSeen.at(-1)?.secrets.env).toEqual({ TOKEN: 'stored-token' })
    expect((await h.manager.listServers())[0].status).toBe('idle')
  })

  it('testServer 失败返回 ok=false 与错误信息', async () => {
    h.setSessionFactory(() => {
      throw new Error('spawn npx ENOENT')
    })
    const failed = await h.manager.testServer({
      name: 'x',
      transport: 'stdio',
      command: 'npx'
    })
    expect(failed.ok).toBe(false)
    expect(failed.error).toContain('ENOENT')
    expect(failed.tools).toEqual([])

    const invalid = await h.manager.testServer({
      name: 'x',
      transport: 'http',
      url: 'ftp://a'
    })
    expect(invalid.ok).toBe(false)
    expect(invalid.error).toContain('URL 无效')

    const missing = await h.manager.testServer('mcp_missing')
    expect(missing.ok).toBe(false)
    expect(missing.error).toContain('不存在')
  })

  it('reload 关闭已有连接并清空状态；迟到的连接自动关闭', async () => {
    h.setSessionFactory(() => createFakeSession([makeTool('echo')]))
    const saved = await h.manager.saveServer({ name: 'db', transport: 'stdio', command: 'db-mcp' })
    await h.manager.listTools()
    expect(h.sessions[saved.id].closed).toBe(false)
    await h.manager.reload()
    expect(h.sessions[saved.id].closed).toBe(true)
    expect((await h.manager.listServers())[0].status).toBe('idle')

    // 迟到连接：连接建立时 generation 已变化，应关闭会话并丢弃结果
    await h.manager.deleteServer(saved.id)
    await h.manager.saveServer({ name: 'slow', transport: 'stdio', command: 'slow-mcp' })
    let resolveConnect!: (session: McpClientSession) => void
    h.setSessionFactory(() => {
      throw new Error('unused')
    })
    const lateSession = createFakeSession([makeTool('late')])
    // 替换底层 connector 为一个可手动控制的异步连接
    const originalConnector = (h.manager as unknown as { connector: McpClientConnector }).connector
    ;(h.manager as unknown as { connector: McpClientConnector }).connector = () =>
      new Promise<McpClientSession>((resolve) => {
        resolveConnect = resolve
      })
    const listPromise = h.manager.listTools()
    await waitUntil(() => typeof resolveConnect === 'function')
    await h.manager.reload()
    resolveConnect(lateSession)
    const tools = await listPromise
    expect(tools).toEqual([])
    expect(lateSession.closed).toBe(true)
    expect((await h.manager.listServers())[0].status).toBe('idle')
    ;(h.manager as unknown as { connector: McpClientConnector }).connector = originalConnector
  })

  it('deleteServer 删除配置、凭据并关闭连接', async () => {
    h.setSessionFactory(() => createFakeSession([makeTool('echo')]))
    const saved = await h.manager.saveServer({
      name: 'db',
      transport: 'stdio',
      command: 'db-mcp',
      env: { TOKEN: 't' }
    })
    await h.manager.listTools()
    await h.manager.deleteServer(saved.id)
    expect(await h.manager.listServers()).toEqual([])
    expect(await h.vault.get(`${MCP_CLIENT_SECRET_KEY_PREFIX}${saved.id}`)).toBeNull()
    expect(h.sessions[saved.id].closed).toBe(true)
    // 幂等：重复删除不报错
    await expect(h.manager.deleteServer(saved.id)).resolves.toBeUndefined()
  })
})

describe('McpClientManager 审计', () => {
  it('recordAudit 落盘，listAudit 读取，clearAudit 清空', async () => {
    await h.manager.recordAudit({
      serverId: 'mcp_1',
      serverName: 'db',
      toolName: 'query',
      args: '{"sql":"select 1"}',
      decision: 'approved',
      ok: true,
      durationMs: 12,
      summary: '1 row'
    })
    const list = await h.manager.listAudit()
    expect(list).toHaveLength(1)
    expect(list[0]).toMatchObject({ toolName: 'query', decision: 'approved', ok: true })
    expect(list[0].id).toBeTruthy()
    await h.manager.clearAudit()
    expect(await h.manager.listAudit()).toEqual([])
  })

  it('审计写入失败不影响调用流程', async () => {
    const manager = new McpClientManager({
      settings: h.settings,
      vault: h.vault,
      audit: {
        append: async () => {
          throw new Error('disk full')
        },
        list: async () => [],
        clear: async () => undefined
      },
      version: '1.5.0',
      connector: async () => createFakeSession([])
    })
    await expect(
      manager.recordAudit({
        serverId: 'mcp_1',
        serverName: 'db',
        toolName: 'query',
        args: '{}',
        decision: 'rejected',
        ok: false,
        durationMs: 0,
        summary: '用户拒绝调用'
      })
    ).resolves.toBeUndefined()
  })
})

describe('外部 MCP 工具归一化辅助', () => {
  it('normalizeMcpSessionTools 去重、限长并解析 annotations', () => {
    const tools = normalizeMcpSessionTools([
      {
        name: ' query ',
        description: 'd'.repeat(1200),
        inputSchema: { type: 'object', properties: {} },
        annotations: { readOnlyHint: true }
      },
      { name: 'query', description: 'dup' },
      { name: '' },
      null,
      { name: 'kill', annotations: { destructiveHint: true } },
      { name: 'bad-schema', inputSchema: { type: 'string' } }
    ])
    expect(tools.map((t) => t.name)).toEqual(['query', 'kill', 'bad-schema'])
    expect(tools[0].description).toHaveLength(1000)
    expect(tools[0].readOnly).toBe(true)
    expect(tools[0].destructive).toBe(false)
    expect(tools[1].destructive).toBe(true)
    expect(tools[2].inputSchema).toEqual({ type: 'object', properties: {} })
  })

  it('normalizeMcpSessionTools 最多保留 64 个工具', () => {
    const raw = Array.from({ length: 70 }, (_, i) => ({ name: `tool_${i}` }))
    expect(normalizeMcpSessionTools(raw)).toHaveLength(64)
    expect(normalizeMcpSessionTools('oops')).toEqual([])
  })

  it('normalizeToolSchema 超大或非法 schema 退化为空对象 schema', () => {
    const fallback = { type: 'object', properties: {} }
    expect(normalizeToolSchema(null)).toEqual(fallback)
    expect(normalizeToolSchema([])).toEqual(fallback)
    expect(normalizeToolSchema({ type: 'array' })).toEqual(fallback)
    const huge = {
      type: 'object',
      properties: { x: { description: 'x'.repeat(40 * 1024) } }
    }
    expect(normalizeToolSchema(huge)).toEqual(fallback)
    const valid = { type: 'object', properties: { sql: { type: 'string' } }, required: ['sql'] }
    expect(normalizeToolSchema(valid)).toEqual(valid)
  })

  it('formatMcpCallContent 拼接文本块、占位非文本内容并兜底结构化内容', () => {
    expect(
      formatMcpCallContent({
        content: [
          { type: 'text', text: '第一行' },
          { type: 'image', mimeType: 'image/png' },
          { type: 'resource', resource: { text: '资源文本' } },
          { type: 'resource_link', title: '文档' },
          { type: 'audio' },
          { type: 'weird' }
        ]
      })
    ).toBe('第一行\n[图片: image/png]\n资源文本\n[资源链接: 文档]\n[音频: audio]\n[weird 内容]')
    expect(formatMcpCallContent({ content: [], structuredContent: { ok: true } })).toBe(
      '{\n  "ok": true\n}'
    )
    expect(formatMcpCallContent(null)).toBe('')
  })

  it('truncateToolOutput 短文本不变，长文本保留首尾且不破坏多字节字符', () => {
    expect(truncateToolOutput('short')).toEqual({ text: 'short', truncated: false })
    const long = '开始-' + '汉'.repeat(20000) + '-结尾'
    const cut = truncateToolOutput(long, 4096)
    expect(cut.truncated).toBe(true)
    expect(Buffer.byteLength(cut.text, 'utf8')).toBeLessThanOrEqual(4096)
    expect(cut.text.startsWith('开始-')).toBe(true)
    expect(cut.text.endsWith('-结尾')).toBe(true)
    expect(cut.text).toContain('输出过长')
    // 截断后的字符串不能出现 U+FFFD 替换字符
    expect(cut.text).not.toContain('\uFFFD')
  })
})
