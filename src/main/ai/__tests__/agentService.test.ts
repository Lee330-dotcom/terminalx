import { describe, it, expect, vi, afterEach } from 'vitest'
import { AiChatEvent, ConnectionMeta, ExecCommandResult, McpClientAuditEntry } from '@shared/types'
import {
  AGENT_EXEC_TIMEOUT_MS,
  AgentService,
  AgentSseParser,
  MAX_EXTERNAL_TOOLS,
  MAX_TOOL_STEPS,
  buildExternalToolSet,
  parseToolArguments
} from '../agentService'
import {
  ExternalMcpCallResult,
  ExternalMcpTool,
  McpClientToolProvider
} from '../../mcp/mcpClientManager'

const META: ConnectionMeta = {
  id: 'c1',
  name: 'demo-server',
  groupId: null,
  host: '10.0.0.8',
  port: 22,
  username: 'ops',
  authType: 'password',
  remark: '',
  color: '#409eff',
  favorite: false,
  createdAt: 0,
  updatedAt: 0,
  timeoutMs: null,
  jumpChain: [],
  mcpAccess: true
}

const EXEC_OK: ExecCommandResult = {
  stdout: 'exec-out',
  stderr: '',
  exitCode: 0,
  truncated: false,
  durationMs: 5
}

interface Harness {
  ai: AgentService
  events: AiChatEvent[]
  exec: ReturnType<typeof vi.fn>
}

interface MakeOptions {
  autoExecute?: boolean
  approvalMode?: 'auto' | 'ask' | 'full'
  apiKey?: string | null
  sessionStatus?: string
  execError?: Error
  mcpClients?: McpClientToolProvider
}

function makeHarness(opts: MakeOptions = {}): Harness {
  const events: AiChatEvent[] = []
  const settings = {
    get: async () => ({
      aiBaseUrl: 'http://ai.local/v1/',
      aiModel: 'test-model',
      commandApprovalMode: opts.approvalMode ?? (opts.autoExecute === false ? 'ask' : 'auto'),
      commandAllowlist: []
    }),
    update: async (patch: Record<string, unknown>) => patch
  }
  const vault = {
    get: async () => (opts.apiKey === null ? null : { apiKey: 'sk-test' }),
    set: vi.fn(),
    delete: vi.fn()
  }
  const sessions = {
    list: () =>
      opts.sessionStatus === 'missing'
        ? []
        : [
            {
              id: 's1',
              connectionId: 'c1',
              title: 'demo-server',
              status: opts.sessionStatus ?? 'connected'
            }
          ]
  }
  const exec = vi.fn(async () => {
    if (opts.execError) throw opts.execError
    return EXEC_OK
  })
  const connections = { listConnections: async () => [META] }
  const deps: Record<string, unknown> = { settings, vault, sessions, connections, exec }
  if (opts.mcpClients) deps.mcpClients = opts.mcpClients
  const ai = new AgentService(deps as never, {
    emit: (ev) => events.push(ev)
  })
  return { ai, events, exec }
}

function sse(payloadLines: string[]): Response {
  const encoder = new TextEncoder()
  return new Response(
    new ReadableStream({
      start(controller) {
        for (const line of payloadLines) controller.enqueue(encoder.encode(line))
        controller.close()
      }
    }),
    { status: 200, headers: { 'Content-Type': 'text/event-stream' } }
  )
}

function data(value: unknown): string {
  return `data: ${JSON.stringify(value)}\n\n`
}

function textTurn(text: string): Response {
  return sse([
    data({ choices: [{ delta: { content: text }, finish_reason: 'stop' }] }),
    'data: [DONE]\n\n'
  ])
}

interface ToolTurnOptions {
  content?: string
  callId?: string
  splitAt?: number
}

function toolTurn(command: string, purpose: string, opts: ToolTurnOptions = {}): Response {
  const args = JSON.stringify({ command, purpose })
  const split = opts.splitAt ?? Math.floor(args.length / 2)
  return sse([
    data({ choices: [{ delta: { content: opts.content ?? '' } }] }),
    data({
      choices: [
        {
          delta: {
            tool_calls: [
              {
                index: 0,
                id: opts.callId ?? 'call_1',
                type: 'function',
                function: { name: 'execute_command', arguments: args.slice(0, split) }
              }
            ]
          }
        }
      ]
    }),
    data({
      choices: [
        {
          delta: {
            tool_calls: [{ index: 0, function: { arguments: args.slice(split) } }]
          },
          finish_reason: 'tool_calls'
        }
      ]
    }),
    'data: [DONE]\n\n'
  ])
}

function functionTurn(name: string, args: string, opts: { callId?: string } = {}): Response {
  return sse([
    data({
      choices: [
        {
          delta: {
            tool_calls: [
              {
                index: 0,
                id: opts.callId ?? 'call_1',
                type: 'function',
                function: { name, arguments: args }
              }
            ]
          }
        }
      ]
    }),
    data({ choices: [{ delta: {}, finish_reason: 'tool_calls' }] }),
    'data: [DONE]\n\n'
  ])
}

function multiFunctionTurn(calls: { id: string; name: string; args: string }[]): Response {
  return sse([
    data({
      choices: [
        {
          delta: {
            tool_calls: calls.map((c, index) => ({
              index,
              id: c.id,
              type: 'function',
              function: { name: c.name, arguments: c.args }
            }))
          }
        }
      ]
    }),
    data({ choices: [{ delta: {}, finish_reason: 'tool_calls' }] }),
    'data: [DONE]\n\n'
  ])
}

function stubFetch(responses: Response[]): ReturnType<typeof vi.fn> {
  const mock = vi.fn<(url: string, init?: RequestInit) => Promise<Response>>(async () => {
    return responses.shift() ?? textTurn('完成')
  })
  vi.stubGlobal('fetch', mock)
  return mock
}

interface RequestBodyShape {
  messages: { role: string; content: string; tool_call_id?: string }[]
  tools?: {
    type: string
    function: { name: string; description: string; parameters: Record<string, unknown> }
  }[]
  tool_choice?: string
}

function requestBody(mock: ReturnType<typeof vi.fn>, index: number): RequestBodyShape {
  const init = mock.mock.calls[index][1] as RequestInit
  return JSON.parse(String(init.body)) as RequestBodyShape
}

interface McpProviderHarness {
  provider: McpClientToolProvider
  listTools: ReturnType<typeof vi.fn>
  callTool: ReturnType<typeof vi.fn>
  recordAudit: ReturnType<typeof vi.fn>
  audits: Omit<McpClientAuditEntry, 'id' | 'timestamp'>[]
}

function makeMcpProvider(
  opts: {
    tools?: ExternalMcpTool[]
    call?: (
      serverId: string,
      toolName: string,
      args: Record<string, unknown>
    ) => Partial<ExternalMcpCallResult> | Promise<Partial<ExternalMcpCallResult>>
    listError?: Error
    auditError?: Error
  } = {}
): McpProviderHarness {
  const audits: Omit<McpClientAuditEntry, 'id' | 'timestamp'>[] = []
  const listTools = vi.fn(async () => {
    if (opts.listError) throw opts.listError
    return opts.tools ?? []
  })
  const callTool = vi.fn(
    async (serverId: string, toolName: string, args: Record<string, unknown>) => {
      const partial = opts.call ? await opts.call(serverId, toolName, args) : {}
      return {
        content: 'query ok',
        isError: false,
        truncated: false,
        durationMs: 7,
        ...partial
      } as ExternalMcpCallResult
    }
  )
  const recordAudit = vi.fn(async (entry: Omit<McpClientAuditEntry, 'id' | 'timestamp'>) => {
    if (opts.auditError) throw opts.auditError
    audits.push(entry)
  })
  return {
    provider: { listTools, callTool, recordAudit },
    listTools,
    callTool,
    recordAudit,
    audits
  }
}

async function waitUntil(predicate: () => boolean, timeoutMs = 3000): Promise<void> {
  const started = Date.now()
  while (!predicate()) {
    if (Date.now() - started > timeoutMs) throw new Error('waitUntil timeout')
    await new Promise((r) => setTimeout(r, 10))
  }
}

function doneEvent(events: AiChatEvent[]): Extract<AiChatEvent, { type: 'done' }> {
  const done = events.find((e) => e.type === 'done')
  if (!done || done.type !== 'done') throw new Error('done event not found')
  return done
}

function toolCallEvent(events: AiChatEvent[]): Extract<AiChatEvent, { type: 'tool-call' }> {
  const call = events.find((e) => e.type === 'tool-call')
  if (!call || call.type !== 'tool-call') throw new Error('tool-call event not found')
  return call
}

function toolResultEvent(events: AiChatEvent[]): Extract<AiChatEvent, { type: 'tool-result' }> {
  const result = events.find((e) => e.type === 'tool-result')
  if (!result || result.type !== 'tool-result') throw new Error('tool-result event not found')
  return result
}

const REQUEST = { requestId: 'r1', sessionId: 's1', connectionId: 'c1', text: '检查磁盘' }

afterEach(() => {
  vi.unstubAllGlobals()
})

describe('AgentSseParser', () => {
  it('跨分片累积文本与工具调用参数', () => {
    const parser = new AgentSseParser()
    const args = JSON.stringify({ command: 'df -h', purpose: '查看磁盘' })
    const line1 = data({ choices: [{ delta: { content: '检查' } }] })
    const line2 = data({
      choices: [
        {
          delta: {
            tool_calls: [
              {
                index: 0,
                id: 'call_a',
                type: 'function',
                function: { name: 'execute_command', arguments: args.slice(0, 5) }
              }
            ]
          }
        }
      ]
    })
    const line3 = data({
      choices: [
        {
          delta: { tool_calls: [{ index: 0, function: { arguments: args.slice(5) } }] },
          finish_reason: 'tool_calls'
        }
      ]
    })
    const cut = line1.length + 18
    const all = line1 + line2 + line3 + 'data: [DONE]\n\n'
    const first = parser.push(all.slice(0, cut))
    expect(first.deltas).toEqual(['检查'])
    const second = parser.push(all.slice(cut))
    expect(second.done).toBe(true)
    const result = parser.result()
    expect(result.content).toBe('检查')
    expect(result.finishReason).toBe('tool_calls')
    expect(result.toolCalls).toHaveLength(1)
    expect(result.toolCalls[0].id).toBe('call_a')
    expect(result.toolCalls[0].function.name).toBe('execute_command')
    expect(result.toolCalls[0].function.arguments).toBe(args)
  })

  it('忽略非法 JSON 行', () => {
    const parser = new AgentSseParser()
    expect(parser.push(': ping\ndata: not-json\n').deltas).toEqual([])
  })
})

describe('parseToolArguments', () => {
  it('解析合法参数并容忍非法输入', () => {
    expect(parseToolArguments('{"command":"ls","purpose":"列目录"}')).toEqual({
      command: 'ls',
      purpose: '列目录'
    })
    expect(parseToolArguments('')).toEqual({})
    expect(parseToolArguments('not-json')).toEqual({})
    expect(parseToolArguments('{"command":1}')).toEqual({ command: undefined, purpose: undefined })
  })
})

describe('AgentService', () => {
  it('只读白名单命令自动执行并回填结果', async () => {
    const harness = makeHarness()
    const fetchMock = stubFetch([
      toolTurn('df -h', '查看磁盘', { content: '先看磁盘' }),
      textTurn('结论：磁盘正常')
    ])
    await harness.ai.start(REQUEST)
    await waitUntil(() => harness.events.some((e) => e.type === 'done'))
    expect(harness.exec).toHaveBeenCalledTimes(1)
    expect(harness.exec).toHaveBeenCalledWith('c1', 'df -h', AGENT_EXEC_TIMEOUT_MS)
    const call = toolCallEvent(harness.events)
    expect(call.requiresApproval).toBe(false)
    expect(call.risk).toBe('low')
    const result = toolResultEvent(harness.events)
    expect(result.ok).toBe(true)
    expect(result.result?.stdout).toBe('exec-out')
    expect(
      harness.events
        .filter((e) => e.type === 'delta')
        .map((e) => (e.type === 'delta' ? e.delta : ''))
        .join('')
    ).toBe('先看磁盘结论：磁盘正常')
    expect(doneEvent(harness.events)).toEqual({ type: 'done', requestId: 'r1' })
    expect(fetchMock).toHaveBeenCalledTimes(2)
    const second = requestBody(fetchMock, 1)
    expect(second.messages.at(-1)?.role).toBe('tool')
    expect(second.messages.at(-1)?.content).toContain('exec-out')
    expect(JSON.stringify(harness.events)).not.toContain('sk-test')
  })

  it('关闭自动执行时只读命令也需审批，批准后执行', async () => {
    const harness = makeHarness({ autoExecute: false })
    stubFetch([toolTurn('ls -la', '查看目录'), textTurn('完成')])
    await harness.ai.start(REQUEST)
    await waitUntil(() => harness.events.some((e) => e.type === 'tool-call'))
    const call = toolCallEvent(harness.events)
    expect(call.requiresApproval).toBe(true)
    expect(call.reason).toContain('询问模式')
    expect(harness.exec).not.toHaveBeenCalled()
    harness.ai.approve('r1', call.callId, true)
    await waitUntil(() => harness.events.some((e) => e.type === 'done'))
    expect(harness.exec).toHaveBeenCalledTimes(1)
    expect(toolResultEvent(harness.events).ok).toBe(true)
  })

  it('用户拒绝后不执行，并把拒绝结果回填给模型', async () => {
    const harness = makeHarness({ autoExecute: false })
    const fetchMock = stubFetch([
      toolTurn('rm -rf /tmp/x', '清理临时文件'),
      textTurn('已改为只读方案')
    ])
    await harness.ai.start({ ...REQUEST, text: '清理一下' })
    await waitUntil(() => harness.events.some((e) => e.type === 'tool-call'))
    const call = toolCallEvent(harness.events)
    expect(call.requiresApproval).toBe(true)
    harness.ai.approve('r1', call.callId, false)
    await waitUntil(() => harness.events.some((e) => e.type === 'done'))
    expect(harness.exec).not.toHaveBeenCalled()
    const result = toolResultEvent(harness.events)
    expect(result.rejected).toBe(true)
    expect(result.ok).toBe(false)
    const second = requestBody(fetchMock, 1)
    expect(second.messages.at(-1)?.role).toBe('tool')
    expect(second.messages.at(-1)?.content).toContain('用户拒绝执行')
  })

  it('策略拒绝多行命令且不触发审批', async () => {
    const harness = makeHarness()
    const fetchMock = stubFetch([
      toolTurn('ls\ncat /etc/hosts', '组合命令'),
      textTurn('已改用单行命令')
    ])
    await harness.ai.start(REQUEST)
    await waitUntil(() => harness.events.some((e) => e.type === 'done'))
    expect(harness.exec).not.toHaveBeenCalled()
    const call = toolCallEvent(harness.events)
    expect(call.requiresApproval).toBe(false)
    const result = toolResultEvent(harness.events)
    expect(result.ok).toBe(false)
    expect(result.error).toContain('多行')
    const second = requestBody(fetchMock, 1)
    expect(second.messages.at(-1)?.content).toContain('本地策略拒绝执行')
  })

  it(`达到 ${MAX_TOOL_STEPS} 步后禁用工具并要求总结`, async () => {
    const harness = makeHarness()
    const responses: Response[] = []
    for (let i = 1; i <= MAX_TOOL_STEPS; i++) {
      responses.push(toolTurn('ls', `第 ${i} 步`, { callId: `call_${i}` }))
    }
    responses.push(textTurn('总结：已收集完毕'))
    const fetchMock = stubFetch(responses)
    await harness.ai.start(REQUEST)
    await waitUntil(() => harness.events.some((e) => e.type === 'done'), 5000)
    expect(harness.exec).toHaveBeenCalledTimes(MAX_TOOL_STEPS)
    expect(harness.events.some((e) => e.type === 'step-limit')).toBe(true)
    expect(fetchMock).toHaveBeenCalledTimes(MAX_TOOL_STEPS + 1)
    const last = requestBody(fetchMock, MAX_TOOL_STEPS)
    expect(last.tools).toBeUndefined()
    expect(last.messages.at(-1)?.content).toContain('上限')
    expect(doneEvent(harness.events).error).toBeUndefined()
  })

  it('审批期间取消立即结束且忽略迟到的批准', async () => {
    const harness = makeHarness({ autoExecute: false })
    stubFetch([toolTurn('ls', '查看目录'), textTurn('不会执行')])
    await harness.ai.start(REQUEST)
    await waitUntil(() => harness.events.some((e) => e.type === 'tool-call'))
    const call = toolCallEvent(harness.events)
    harness.ai.cancel('r1')
    await waitUntil(() => harness.events.some((e) => e.type === 'done'))
    expect(doneEvent(harness.events).cancelled).toBe(true)
    harness.ai.approve('r1', call.callId, true)
    await new Promise((r) => setTimeout(r, 50))
    expect(harness.exec).not.toHaveBeenCalled()
    expect(harness.events.filter((e) => e.type === 'done')).toHaveLength(1)
  })

  it('执行失败作为工具错误回填，不中断对话', async () => {
    const harness = makeHarness({ execError: new Error('命令执行超时（60000ms）') })
    const fetchMock = stubFetch([toolTurn('df -h', '查看磁盘'), textTurn('执行失败，请稍后再试')])
    await harness.ai.start(REQUEST)
    await waitUntil(() => harness.events.some((e) => e.type === 'done'))
    const result = toolResultEvent(harness.events)
    expect(result.ok).toBe(false)
    expect(result.error).toContain('超时')
    const second = requestBody(fetchMock, 1)
    expect(second.messages.at(-1)?.content).toContain('命令执行失败')
    expect(doneEvent(harness.events).error).toBeUndefined()
  })

  it('模型 HTTP 错误通过 done 事件返回', async () => {
    const harness = makeHarness()
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => new Response('boom', { status: 500 }))
    )
    await harness.ai.start(REQUEST)
    await waitUntil(() => harness.events.some((e) => e.type === 'done'))
    expect(doneEvent(harness.events).error).toContain('500')
    expect(harness.exec).not.toHaveBeenCalled()
  })

  it('缺少密钥或会话不可用时直接拒绝启动', async () => {
    const fetchMock = vi.fn()
    vi.stubGlobal('fetch', fetchMock)
    await expect(makeHarness({ apiKey: null }).ai.start(REQUEST)).rejects.toThrow('缺少：API Key')
    await expect(makeHarness({ sessionStatus: 'missing' }).ai.start(REQUEST)).rejects.toThrow(
      '会话不可用'
    )
    await expect(makeHarness({ sessionStatus: 'disconnected' }).ai.start(REQUEST)).rejects.toThrow(
      '会话不可用'
    )
    expect(fetchMock).not.toHaveBeenCalled()
  })
})

const DB_TOOL: ExternalMcpTool = {
  serverId: 'srv_db',
  serverName: '数据库',
  toolName: 'query',
  description: '执行 SQL',
  inputSchema: { type: 'object', properties: { sql: { type: 'string' } } },
  readOnly: true,
  destructive: false
}

function makeTool(overrides: Partial<ExternalMcpTool> = {}): ExternalMcpTool {
  return {
    serverId: 'srv_db',
    serverName: '数据库',
    toolName: 'query',
    description: '执行 SQL',
    inputSchema: { type: 'object' },
    readOnly: true,
    destructive: false,
    ...overrides
  }
}

function toolCallEvents(events: AiChatEvent[]): Extract<AiChatEvent, { type: 'tool-call' }>[] {
  return events.filter(
    (e): e is Extract<AiChatEvent, { type: 'tool-call' }> => e.type === 'tool-call'
  )
}

describe('buildExternalToolSet', () => {
  it('清洗非法字符并截断函数名到 64 字符', () => {
    const set = buildExternalToolSet([
      makeTool({ toolName: 'jira.search/issues' }),
      makeTool({ serverId: 's1', toolName: 't'.repeat(100) })
    ])
    expect(set.bindings.map((b) => b.functionName)).toEqual([
      'mcp__srv_db__jira_search_issues',
      `mcp__s1__${'t'.repeat(64 - 'mcp__s1__'.length)}`
    ])
  })

  it('同名冲突追加 _2/_3 后缀且仍满足长度限制', () => {
    const long = 'x'.repeat(60)
    const set = buildExternalToolSet([
      makeTool({ toolName: 'a.b' }),
      makeTool({ toolName: 'a/b' }),
      makeTool({ toolName: 'a:b' }),
      makeTool({ serverId: 's1', toolName: `${long}.a` }),
      makeTool({ serverId: 's1', toolName: `${long}.b` })
    ])
    const names = set.bindings.map((b) => b.functionName)
    expect(names[0]).toBe('mcp__srv_db__a_b')
    expect(names[1]).toBe('mcp__srv_db__a_b_2')
    expect(names[2]).toBe('mcp__srv_db__a_b_3')
    expect(names[3]).toBe(`mcp__s1__${long}_a`.slice(0, 64))
    expect(names[4]).toBe(`${names[3].slice(0, 62)}_2`)
    expect(names[4].endsWith('_2')).toBe(true)
    expect(names[4].length).toBeLessThanOrEqual(64)
    expect(new Set(names).size).toBe(5)
    expect(set.byFunctionName.get('mcp__srv_db__a_b_2')?.tool.toolName).toBe('a/b')
  })

  it(`最多保留 ${MAX_EXTERNAL_TOOLS} 个工具`, () => {
    const many = Array.from({ length: MAX_EXTERNAL_TOOLS + 10 }, (_, i) =>
      makeTool({ toolName: `t${i}` })
    )
    expect(buildExternalToolSet(many).bindings).toHaveLength(MAX_EXTERNAL_TOOLS)
  })
})

describe('AgentService 外部 MCP 工具', () => {
  it('动态合并多个外部 MCP 服务工具进请求并补齐缺失描述', async () => {
    const mcp = makeMcpProvider({
      tools: [
        DB_TOOL,
        makeTool({ toolName: 'list_tables', description: '', inputSchema: { type: 'object' } }),
        makeTool({
          serverId: 'srv_jira',
          serverName: 'Jira',
          toolName: 'search_issues',
          description: '搜索工单'
        }),
        makeTool({
          serverId: 'srv_cloud',
          serverName: '云控制台',
          toolName: 'restart_instance',
          readOnly: false,
          destructive: true
        })
      ]
    })
    const harness = makeHarness({ mcpClients: mcp.provider })
    const fetchMock = stubFetch([textTurn('暂无需要调用')])
    await harness.ai.start(REQUEST)
    await waitUntil(() => harness.events.some((e) => e.type === 'done'))
    const body = requestBody(fetchMock, 0)
    expect(body.tool_choice).toBe('auto')
    expect(body.tools?.map((t) => t.function.name)).toEqual([
      'execute_command',
      'mcp__srv_db__query',
      'mcp__srv_db__list_tables',
      'mcp__srv_jira__search_issues',
      'mcp__srv_cloud__restart_instance'
    ])
    expect(body.tools?.[1].function.description).toBe('执行 SQL')
    expect(body.tools?.[1].function.parameters).toEqual({
      type: 'object',
      properties: { sql: { type: 'string' } }
    })
    expect(body.tools?.[2].function.description).toBe('外部 MCP 工具 list_tables（服务：数据库）')
    expect(mcp.listTools).toHaveBeenCalledTimes(1)
  })

  it('未注入外部 MCP 提供方时仅发送内置工具', async () => {
    const harness = makeHarness()
    const fetchMock = stubFetch([textTurn('完成')])
    await harness.ai.start(REQUEST)
    await waitUntil(() => harness.events.some((e) => e.type === 'done'))
    expect(requestBody(fetchMock, 0).tools?.map((t) => t.function.name)).toEqual([
      'execute_command'
    ])
  })

  it('外部工具列表加载失败时降级为仅内置工具', async () => {
    const mcp = makeMcpProvider({ listError: new Error('MCP 未连接') })
    const harness = makeHarness({ mcpClients: mcp.provider })
    const fetchMock = stubFetch([textTurn('完成')])
    await harness.ai.start(REQUEST)
    await waitUntil(() => harness.events.some((e) => e.type === 'done'))
    expect(requestBody(fetchMock, 0).tools?.map((t) => t.function.name)).toEqual([
      'execute_command'
    ])
    expect(doneEvent(harness.events).error).toBeUndefined()
  })

  it('外部工具在 auto / full 审批模式下仍强制确认，批准后执行并写审计', async () => {
    for (const mode of ['auto', 'full'] as const) {
      const mcp = makeMcpProvider({ tools: [DB_TOOL] })
      const harness = makeHarness({ approvalMode: mode, mcpClients: mcp.provider })
      const args = JSON.stringify({ sql: 'select 1' })
      const fetchMock = stubFetch([
        functionTurn('mcp__srv_db__query', args, { callId: 'call_mcp' }),
        textTurn('查询完成')
      ])
      await harness.ai.start(REQUEST)
      await waitUntil(() => harness.events.some((e) => e.type === 'tool-call'))
      const call = toolCallEvent(harness.events)
      expect(call.requiresApproval).toBe(true)
      expect(call.reason).toContain('需用户确认')
      expect(call.toolKind).toBe('mcp')
      expect(call.risk).toBe('unknown')
      expect(call.mcp).toEqual({
        serverId: 'srv_db',
        serverName: '数据库',
        toolName: 'query',
        arguments: args
      })
      expect(mcp.callTool).not.toHaveBeenCalled()
      harness.ai.approve('r1', 'call_mcp', true)
      await waitUntil(() => harness.events.some((e) => e.type === 'done'))
      expect(mcp.callTool).toHaveBeenCalledWith('srv_db', 'query', { sql: 'select 1' })
      const result = toolResultEvent(harness.events)
      expect(result.ok).toBe(true)
      expect(result.mcpResult).toEqual({
        content: 'query ok',
        isError: false,
        truncated: false,
        durationMs: 7
      })
      expect(mcp.audits).toHaveLength(1)
      expect(mcp.audits[0]).toMatchObject({
        serverId: 'srv_db',
        serverName: '数据库',
        toolName: 'query',
        decision: 'approved',
        ok: true,
        durationMs: 7,
        summary: 'query ok'
      })
      expect(JSON.parse(mcp.audits[0].args)).toEqual({ sql: 'select 1' })
      const second = requestBody(fetchMock, 1)
      expect(second.messages.at(-1)).toMatchObject({
        role: 'tool',
        tool_call_id: 'call_mcp',
        content: 'query ok'
      })
      expect(harness.exec).not.toHaveBeenCalled()
    }
  })

  it('破坏性外部工具给出破坏性提示', async () => {
    const mcp = makeMcpProvider({
      tools: [
        makeTool({
          serverId: 'srv_cloud',
          serverName: '云控制台',
          toolName: 'restart_instance',
          readOnly: false,
          destructive: true
        })
      ]
    })
    const harness = makeHarness({ mcpClients: mcp.provider })
    stubFetch([
      functionTurn('mcp__srv_cloud__restart_instance', '{"id":"i-1"}', { callId: 'call_mcp' }),
      textTurn('已取消')
    ])
    await harness.ai.start(REQUEST)
    await waitUntil(() => harness.events.some((e) => e.type === 'tool-call'))
    const call = toolCallEvent(harness.events)
    expect(call.requiresApproval).toBe(true)
    expect(call.reason).toContain('破坏性')
    harness.ai.cancel('r1')
    await waitUntil(() => harness.events.some((e) => e.type === 'done'))
  })

  it('用户拒绝外部工具后不调用并写拒绝审计', async () => {
    const mcp = makeMcpProvider({ tools: [DB_TOOL] })
    const harness = makeHarness({ mcpClients: mcp.provider })
    const fetchMock = stubFetch([
      functionTurn('mcp__srv_db__query', '{"sql":"drop table x"}', { callId: 'call_mcp' }),
      textTurn('已改为只读方案')
    ])
    await harness.ai.start(REQUEST)
    await waitUntil(() => harness.events.some((e) => e.type === 'tool-call'))
    harness.ai.approve('r1', 'call_mcp', false)
    await waitUntil(() => harness.events.some((e) => e.type === 'done'))
    expect(mcp.callTool).not.toHaveBeenCalled()
    const result = toolResultEvent(harness.events)
    expect(result.rejected).toBe(true)
    expect(result.ok).toBe(false)
    expect(mcp.audits).toHaveLength(1)
    expect(mcp.audits[0]).toMatchObject({
      decision: 'rejected',
      ok: false,
      summary: '用户拒绝调用'
    })
    const second = requestBody(fetchMock, 1)
    expect(second.messages.at(-1)?.content).toContain('用户拒绝调用外部工具「数据库 · query」')
  })

  it('外部工具返回错误时标注 mcpResult 并记录失败审计，对话继续', async () => {
    const mcp = makeMcpProvider({
      tools: [DB_TOOL],
      call: async () => ({
        content: 'syntax error',
        isError: true,
        truncated: true,
        durationMs: 11
      })
    })
    const harness = makeHarness({ mcpClients: mcp.provider })
    const fetchMock = stubFetch([
      functionTurn('mcp__srv_db__query', '{"sql":"bad"}', { callId: 'call_mcp' }),
      textTurn('SQL 写错了')
    ])
    await harness.ai.start(REQUEST)
    await waitUntil(() => harness.events.some((e) => e.type === 'tool-call'))
    harness.ai.approve('r1', 'call_mcp', true)
    await waitUntil(() => harness.events.some((e) => e.type === 'done'))
    const result = toolResultEvent(harness.events)
    expect(result.ok).toBe(true)
    expect(result.mcpResult).toEqual({
      content: 'syntax error',
      isError: true,
      truncated: true,
      durationMs: 11
    })
    expect(mcp.audits[0]).toMatchObject({
      decision: 'approved',
      ok: false,
      durationMs: 11,
      summary: '工具返回错误：syntax error'
    })
    const last = requestBody(fetchMock, 1).messages.at(-1)
    expect(last?.content).toContain('工具返回错误：syntax error')
    expect(last?.content).toContain('[输出已截断]')
    expect(doneEvent(harness.events).error).toBeUndefined()
  })

  it('外部工具返回空内容时回填 (空输出)', async () => {
    const mcp = makeMcpProvider({
      tools: [DB_TOOL],
      call: async () => ({ content: '', isError: false, truncated: false, durationMs: 3 })
    })
    const harness = makeHarness({ mcpClients: mcp.provider })
    const fetchMock = stubFetch([
      functionTurn('mcp__srv_db__query', '{}', { callId: 'call_mcp' }),
      textTurn('完成')
    ])
    await harness.ai.start(REQUEST)
    await waitUntil(() => harness.events.some((e) => e.type === 'tool-call'))
    harness.ai.approve('r1', 'call_mcp', true)
    await waitUntil(() => harness.events.some((e) => e.type === 'done'))
    expect(mcp.audits[0].summary).toBe('(空输出)')
    expect(requestBody(fetchMock, 1).messages.at(-1)?.content).toBe('(空输出)')
  })

  it('外部工具调用异常不中断对话并记录失败审计', async () => {
    const mcp = makeMcpProvider({
      tools: [DB_TOOL],
      call: async () => {
        throw new Error('连接超时')
      }
    })
    const harness = makeHarness({ mcpClients: mcp.provider })
    const fetchMock = stubFetch([
      functionTurn('mcp__srv_db__query', '{}', { callId: 'call_mcp' }),
      textTurn('调用失败，稍后再试')
    ])
    await harness.ai.start(REQUEST)
    await waitUntil(() => harness.events.some((e) => e.type === 'tool-call'))
    harness.ai.approve('r1', 'call_mcp', true)
    await waitUntil(() => harness.events.some((e) => e.type === 'done'))
    const result = toolResultEvent(harness.events)
    expect(result.ok).toBe(false)
    expect(result.error).toBe('连接超时')
    expect(mcp.audits).toHaveLength(1)
    expect(mcp.audits[0]).toMatchObject({
      decision: 'approved',
      ok: false,
      summary: '调用失败：连接超时'
    })
    expect(requestBody(fetchMock, 1).messages.at(-1)?.content).toContain(
      '外部工具调用失败：连接超时'
    )
    expect(doneEvent(harness.events).error).toBeUndefined()
  })

  it('外部工具参数非法时不请求审批并记录拒绝审计', async () => {
    const mcp = makeMcpProvider({ tools: [DB_TOOL] })
    const harness = makeHarness({ mcpClients: mcp.provider })
    const fetchMock = stubFetch([
      functionTurn('mcp__srv_db__query', 'not-json', { callId: 'call_mcp' }),
      textTurn('参数有误')
    ])
    await harness.ai.start(REQUEST)
    await waitUntil(() => harness.events.some((e) => e.type === 'done'))
    expect(mcp.callTool).not.toHaveBeenCalled()
    const call = toolCallEvent(harness.events)
    expect(call.requiresApproval).toBe(false)
    expect(call.toolKind).toBe('mcp')
    expect(call.reason).toContain('未调用外部工具')
    const result = toolResultEvent(harness.events)
    expect(result.ok).toBe(false)
    expect(result.error).toBe('工具参数不是合法 JSON')
    expect(mcp.audits).toHaveLength(1)
    expect(mcp.audits[0]).toMatchObject({
      decision: 'rejected',
      ok: false,
      summary: '参数无效：工具参数不是合法 JSON'
    })
    expect(requestBody(fetchMock, 1).messages.at(-1)?.content).toContain('未执行：外部工具参数无效')
  })

  it('外部工具参数为数组时同样拒绝', async () => {
    const mcp = makeMcpProvider({ tools: [DB_TOOL] })
    const harness = makeHarness({ mcpClients: mcp.provider })
    const fetchMock = stubFetch([
      functionTurn('mcp__srv_db__query', '[]', { callId: 'call_mcp' }),
      textTurn('参数有误')
    ])
    await harness.ai.start(REQUEST)
    await waitUntil(() => harness.events.some((e) => e.type === 'done'))
    expect(toolResultEvent(harness.events).error).toBe('工具参数必须是 JSON 对象')
    expect(requestBody(fetchMock, 1).messages.at(-1)?.content).toContain('工具参数必须是 JSON 对象')
  })

  it('审批期间取消外部工具调用并记录取消审计', async () => {
    const mcp = makeMcpProvider({ tools: [DB_TOOL] })
    const harness = makeHarness({ mcpClients: mcp.provider })
    stubFetch([
      functionTurn('mcp__srv_db__query', '{}', { callId: 'call_mcp' }),
      textTurn('不会执行')
    ])
    await harness.ai.start(REQUEST)
    await waitUntil(() => harness.events.some((e) => e.type === 'tool-call'))
    harness.ai.cancel('r1')
    await waitUntil(() => harness.events.some((e) => e.type === 'done'))
    expect(doneEvent(harness.events).cancelled).toBe(true)
    await waitUntil(() => mcp.audits.length === 1)
    expect(mcp.audits[0]).toMatchObject({
      decision: 'rejected',
      ok: false,
      summary: '用户取消，未调用'
    })
    expect(mcp.callTool).not.toHaveBeenCalled()
  })

  it(`内置与外部工具共享 ${MAX_TOOL_STEPS} 步上限，超限的外部调用不执行`, async () => {
    const mcp = makeMcpProvider({ tools: [DB_TOOL] })
    const harness = makeHarness({ mcpClients: mcp.provider })
    const responses: Response[] = []
    for (let i = 1; i <= MAX_TOOL_STEPS - 1; i++) {
      responses.push(functionTurn('mcp__srv_db__query', '{}', { callId: `call_${i}` }))
    }
    responses.push(
      multiFunctionTurn([
        { id: `call_${MAX_TOOL_STEPS}`, name: 'mcp__srv_db__query', args: '{}' },
        { id: `call_${MAX_TOOL_STEPS + 1}`, name: 'mcp__srv_db__query', args: '{}' }
      ]),
      textTurn('总结：已达上限')
    )
    const fetchMock = stubFetch(responses)
    await harness.ai.start(REQUEST)
    for (let i = 0; i < MAX_TOOL_STEPS; i++) {
      await waitUntil(() => toolCallEvents(harness.events).length >= i + 1)
      const call = toolCallEvents(harness.events)[i]
      expect(call.requiresApproval).toBe(true)
      harness.ai.approve('r1', call.callId, true)
    }
    await waitUntil(() => harness.events.some((e) => e.type === 'done'), 5000)
    expect(mcp.callTool).toHaveBeenCalledTimes(MAX_TOOL_STEPS)
    const calls = toolCallEvents(harness.events)
    expect(calls).toHaveLength(MAX_TOOL_STEPS + 1)
    const lastCall = calls[MAX_TOOL_STEPS]
    expect(lastCall.requiresApproval).toBe(false)
    expect(lastCall.reason).toContain('上限')
    expect(lastCall.toolKind).toBe('mcp')
    expect(harness.events.some((e) => e.type === 'step-limit')).toBe(true)
    const lastBody = requestBody(fetchMock, MAX_TOOL_STEPS)
    expect(lastBody.tools).toBeUndefined()
    expect(lastBody.messages.at(-1)?.content).toContain('上限')
    expect(mcp.audits).toHaveLength(MAX_TOOL_STEPS + 1)
    expect(mcp.audits.at(-1)).toMatchObject({ decision: 'rejected', ok: false })
    expect(mcp.audits.at(-1)?.summary).toContain('上限')
    const results = harness.events.filter(
      (e): e is Extract<AiChatEvent, { type: 'tool-result' }> => e.type === 'tool-result'
    )
    expect(results.at(-1)?.ok).toBe(false)
    expect(results.at(-1)?.error).toContain('上限')
    expect(doneEvent(harness.events).error).toBeUndefined()
  })

  it('审计参数脱敏敏感字段且不落明文', async () => {
    const mcp = makeMcpProvider({ tools: [DB_TOOL] })
    const harness = makeHarness({ mcpClients: mcp.provider })
    const argsObj = {
      sql: 'select 1',
      password: 'p@ss',
      apiKey: 'sk-secret',
      nested: { token: 'topsecret' }
    }
    const fetchMock = stubFetch([
      functionTurn('mcp__srv_db__query', JSON.stringify(argsObj), { callId: 'call_mcp' }),
      textTurn('完成')
    ])
    await harness.ai.start(REQUEST)
    await waitUntil(() => harness.events.some((e) => e.type === 'tool-call'))
    harness.ai.approve('r1', 'call_mcp', true)
    await waitUntil(() => harness.events.some((e) => e.type === 'done'))
    expect(mcp.callTool).toHaveBeenCalledWith('srv_db', 'query', argsObj)
    const audit = mcp.audits[0]
    expect(JSON.parse(audit.args)).toEqual({
      sql: 'select 1',
      password: '***',
      apiKey: '***',
      nested: { token: '***' }
    })
    const raw = JSON.stringify(audit)
    expect(raw).not.toContain('p@ss')
    expect(raw).not.toContain('sk-secret')
    expect(raw).not.toContain('topsecret')
    expect(fetchMock).toHaveBeenCalledTimes(2)
  })

  it('审计写入失败不影响外部工具调用与对话', async () => {
    const mcp = makeMcpProvider({ tools: [DB_TOOL], auditError: new Error('磁盘已满') })
    const harness = makeHarness({ mcpClients: mcp.provider })
    stubFetch([functionTurn('mcp__srv_db__query', '{}', { callId: 'call_mcp' }), textTurn('完成')])
    await harness.ai.start(REQUEST)
    await waitUntil(() => harness.events.some((e) => e.type === 'tool-call'))
    harness.ai.approve('r1', 'call_mcp', true)
    await waitUntil(() => harness.events.some((e) => e.type === 'done'))
    expect(mcp.callTool).toHaveBeenCalledTimes(1)
    expect(toolResultEvent(harness.events).ok).toBe(true)
    expect(doneEvent(harness.events).error).toBeUndefined()
  })

  it('工具调用事件中的参数展示超长时截断', async () => {
    const mcp = makeMcpProvider({ tools: [DB_TOOL] })
    const harness = makeHarness({ mcpClients: mcp.provider })
    const rawArgs = JSON.stringify({ sql: 'x'.repeat(5000) })
    stubFetch([
      functionTurn('mcp__srv_db__query', rawArgs, { callId: 'call_mcp' }),
      textTurn('完成')
    ])
    await harness.ai.start(REQUEST)
    await waitUntil(() => harness.events.some((e) => e.type === 'tool-call'))
    const call = toolCallEvent(harness.events)
    expect(call.mcp?.arguments.length).toBe(4001)
    expect(call.mcp?.arguments.endsWith('…')).toBe(true)
    harness.ai.cancel('r1')
    await waitUntil(() => harness.events.some((e) => e.type === 'done'))
  })
})
