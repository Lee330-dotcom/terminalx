import { afterEach, describe, expect, it, vi } from 'vitest'
import { ConnectionMeta, RecordingData, RecordingSummary, RunbookEvent } from '@shared/types'
import {
  buildRunbookScript,
  parseRunbookResponse,
  RUNBOOK_CONTEXT_MAX_CHARS,
  RunbookService
} from '../runbookService'

const NOW = 1_700_000_000_000
const DAY = 86_400_000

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

function b64(text: string): string {
  return Buffer.from(text, 'utf8').toString('base64')
}

function makeSummary(id: string, startedAt: number, connectionId = 'c1'): RecordingSummary {
  return {
    id,
    connectionId,
    startedAt,
    durationMs: 1500,
    sizeBytes: 100,
    cols: 80,
    rows: 24
  }
}

function makeRecording(text: string): RecordingData {
  return {
    meta: {
      version: 1,
      sessionId: `s-${text.length}`,
      connectionId: 'c1',
      startedAt: NOW,
      cols: 80,
      rows: 24
    },
    events: text ? [{ t: 0, d: b64(text) }] : []
  }
}

const RUNBOOK_JSON = JSON.stringify({
  name: '重启并检查 nginx',
  description: '重复出现的服务重启流程',
  parameters: [{ name: 'service', description: '服务名', defaultValue: 'nginx' }],
  command: 'systemctl restart {service} && systemctl status {service}',
  script:
    '#!/usr/bin/env bash\nset -euo pipefail\nSERVICE="${1:-nginx}"\nsystemctl restart "$SERVICE"\n'
})

interface HarnessOptions {
  summaries?: RecordingSummary[]
  readings?: Record<string, RecordingData | null>
}

interface Harness {
  service: RunbookService
  events: RunbookEvent[]
  list: ReturnType<typeof vi.fn>
  read: ReturnType<typeof vi.fn>
  fetchMock: ReturnType<typeof vi.fn>
}

function makeHarness(opts: HarnessOptions = {}): Harness {
  const events: RunbookEvent[] = []
  const summaries = opts.summaries ?? [makeSummary('r1', NOW - DAY)]
  const readings = opts.readings ?? { r1: makeRecording('$ systemctl restart nginx\r\n') }
  const list = vi.fn(async () => summaries)
  const read = vi.fn(async (id: string) => readings[id] ?? null)
  const settings = {
    get: async () => ({
      aiBaseUrl: 'http://ai.local/v1/',
      aiModel: 'test-model',
      commandApprovalMode: 'auto'
    })
  }
  const vault = { get: async () => ({ apiKey: 'sk-test' }) }
  const connections = { listConnections: async () => [META] }
  const fetchMock = vi.fn()
  vi.stubGlobal('fetch', fetchMock)
  const service = new RunbookService(
    { settings, vault, connections, recordings: { list, read } } as never,
    { emit: (ev) => events.push(ev) },
    { now: () => NOW }
  )
  return { service, events, list, read, fetchMock }
}

function sse(lines: string[]): Response {
  const encoder = new TextEncoder()
  return new Response(
    new ReadableStream({
      start(controller) {
        for (const line of lines) controller.enqueue(encoder.encode(line))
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

interface GatedStream {
  response: Response
  push: (line: string) => void
  close: () => void
}

function gatedStream(): GatedStream {
  let controllerRef: ReadableStreamDefaultController<Uint8Array> | null = null
  const encoder = new TextEncoder()
  const response = new Response(
    new ReadableStream({
      start(controller) {
        controllerRef = controller
      }
    }),
    { status: 200, headers: { 'Content-Type': 'text/event-stream' } }
  )
  return {
    response,
    push: (line) => controllerRef?.enqueue(encoder.encode(line)),
    close: () => controllerRef?.close()
  }
}

async function waitUntil(predicate: () => boolean, timeoutMs = 3000): Promise<void> {
  const started = Date.now()
  while (!predicate()) {
    if (Date.now() - started > timeoutMs) throw new Error('waitUntil timeout')
    await new Promise((r) => setTimeout(r, 10))
  }
}

function doneEvent(events: RunbookEvent[]): Extract<RunbookEvent, { type: 'done' }> {
  const done = events.find((e) => e.type === 'done')
  if (!done) throw new Error('done 事件未收到')
  return done as Extract<RunbookEvent, { type: 'done' }>
}

afterEach(() => {
  vi.unstubAllGlobals()
})

describe('parseRunbookResponse', () => {
  it('解析 json 围栏块，归一命令模板与参数', () => {
    const parsed = parseRunbookResponse(
      [
        '思考过程略。',
        '```json',
        JSON.stringify({
          name: '  重启服务  ',
          description: '检查服务状态',
          parameters: [
            { name: 'service', description: '服务名', defaultValue: 'nginx' },
            { name: 'service', description: '重复项被忽略' },
            { name: 'bad-name', description: '非法名被忽略' }
          ],
          command: 'systemctl restart ${service}\n systemctl status {service}',
          script: 'set -euo pipefail\nsystemctl restart "$1"\n'
        }),
        '```'
      ].join('\n')
    )
    expect(parsed.name).toBe('重启服务')
    expect(parsed.command).toBe('systemctl restart {service} && systemctl status {service}')
    expect(parsed.parameters).toEqual([
      { name: 'service', description: '服务名', defaultValue: 'nginx' }
    ])
    expect(parsed.script.startsWith('#!/usr/bin/env bash\n')).toBe(true)
    expect(parsed.script.endsWith('\n')).toBe(true)
  })

  it('补齐命令中未声明的占位符参数', () => {
    const parsed = parseRunbookResponse(
      '{"name":"检查","description":"","command":"df -h {path} && echo {service}","parameters":[{"name":"service","description":"服务"}]}'
    )
    expect(parsed.parameters.map((p) => p.name)).toEqual(['service', 'path'])
  })

  it('缺少脚本时按命令模板与默认值生成兜底脚本', () => {
    const parsed = parseRunbookResponse(
      JSON.stringify({
        name: '重启',
        description: '',
        parameters: [
          { name: 'service', description: '服务名', defaultValue: 'nginx' },
          { name: 'host', description: '目标主机' }
        ],
        command: 'ssh {host} systemctl restart {service}'
      })
    )
    expect(parsed.script).toBe(
      [
        '#!/usr/bin/env bash',
        'set -euo pipefail',
        'service="${1:-nginx}"',
        'host="${2:?missing parameter host}"',
        'ssh "${host}" systemctl restart "${service}"',
        ''
      ].join('\n')
    )
  })

  it('兜底脚本转义默认值中的特殊字符', () => {
    expect(
      buildRunbookScript('echo {msg}', [
        { name: 'msg', description: '', defaultValue: 'a"b$c`d\\e' }
      ])
    ).toContain('msg="${1:-a\\"b\\$c\\`d\\\\e}"')
  })

  it('非法 JSON 或缺少关键字段时抛出可读错误', () => {
    expect(() => parseRunbookResponse('不是 JSON')).toThrow('不是有效 JSON')
    expect(() => parseRunbookResponse('{"description":"x","command":"ls"}')).toThrow('缺少名称')
    expect(() => parseRunbookResponse('{"name":"x"}')).toThrow('缺少命令模板')
  })
})

describe('RunbookService', () => {
  it('所选范围内没有录制时拒绝且不调用模型', async () => {
    const harness = makeHarness({ summaries: [makeSummary('old', NOW - 30 * DAY)] })
    await expect(
      harness.service.start({ requestId: 'q1', instruction: '沉淀一下', sinceDays: 7 })
    ).rejects.toThrow('没有会话录制')
    expect(harness.fetchMock).not.toHaveBeenCalled()
  })

  it('录制为空或损坏时拒绝且不调用模型', async () => {
    const harness = makeHarness({
      summaries: [makeSummary('r1', NOW - DAY), makeSummary('r2', NOW - 2 * DAY)],
      readings: { r1: null, r2: makeRecording('') }
    })
    await expect(
      harness.service.start({ requestId: 'q1', instruction: '沉淀一下', sinceDays: 7 })
    ).rejects.toThrow('没有可用的输出内容')
    expect(harness.fetchMock).not.toHaveBeenCalled()
  })

  it('拒绝空需求描述', async () => {
    const harness = makeHarness()
    await expect(
      harness.service.start({ requestId: 'q1', instruction: '   ', sinceDays: 7 })
    ).rejects.toThrow('请输入要沉淀的操作描述')
    expect(harness.list).not.toHaveBeenCalled()
  })

  it('按时间范围筛选录制，提示词携带需求与录制内容，done 返回 Runbook', async () => {
    const recent = makeSummary('recent', NOW - 2 * DAY)
    const old = makeSummary('old', NOW - 10 * DAY)
    const harness = makeHarness({
      summaries: [recent, old],
      readings: {
        recent: makeRecording('$ systemctl restart nginx\n$ systemctl status nginx\n'),
        old: makeRecording('$ echo old-should-not-appear\n')
      }
    })
    harness.fetchMock.mockResolvedValueOnce(textTurn('```json\n' + RUNBOOK_JSON + '\n```'))
    const instruction = '这周我手动做了 3 遍的事帮我沉淀下来'
    await harness.service.start({ requestId: 'q1', instruction, sinceDays: 7 })
    await waitUntil(() => harness.events.some((e) => e.type === 'done'))

    const done = doneEvent(harness.events)
    expect(done.error).toBeUndefined()
    expect(done.cancelled).toBeUndefined()
    expect(done.runbook).toMatchObject({
      name: '重启并检查 nginx',
      description: '重复出现的服务重启流程',
      command: 'systemctl restart {service} && systemctl status {service}',
      recordingCount: 1,
      truncated: false
    })
    expect(done.runbook?.parameters[0]).toEqual({
      name: 'service',
      description: '服务名',
      defaultValue: 'nginx'
    })
    expect(done.runbook?.script).toContain('set -euo pipefail')
    expect(harness.read).toHaveBeenCalledTimes(1)
    expect(harness.read).toHaveBeenCalledWith('recent')

    const [url, init] = harness.fetchMock.mock.calls[0] as [string, RequestInit]
    expect(url).toBe('http://ai.local/v1/chat/completions')
    const body = JSON.parse(String(init.body)) as {
      model: string
      stream: boolean
      messages: { role: string; content: string }[]
    }
    expect(body.model).toBe('test-model')
    expect(body.stream).toBe(true)
    expect(body.messages[0].content).toContain('不得复述密码')
    expect(body.messages[0].content).toContain('```json')
    expect(body.messages[1].content).toContain(instruction)
    expect(body.messages[1].content).toContain('demo-server')
    expect(body.messages[1].content).toContain('ops@10.0.0.8')
    expect(body.messages[1].content).toContain('systemctl restart nginx')
    expect(body.messages[1].content).not.toContain('old-should-not-appear')
  })

  it('指定录制 id 时按时间倒序最多取 12 条', async () => {
    const summaries = Array.from({ length: 15 }, (_, i) => makeSummary(`r${i}`, NOW - i * 1000))
    const readings = Object.fromEntries(
      summaries.map((s) => [s.id, makeRecording(`$ echo ${s.id}\n`)])
    )
    const harness = makeHarness({ summaries, readings })
    harness.fetchMock.mockResolvedValueOnce(textTurn(RUNBOOK_JSON))
    await harness.service.start({
      requestId: 'q1',
      instruction: '沉淀重复操作',
      recordingIds: summaries.map((s) => s.id)
    })
    await waitUntil(() => harness.events.some((e) => e.type === 'done'))
    const done = doneEvent(harness.events)
    expect(done.error).toBeUndefined()
    expect(done.runbook?.recordingCount).toBe(12)
    expect(harness.read).toHaveBeenCalledTimes(12)
    expect(harness.read).not.toHaveBeenCalledWith('r14')
    expect(harness.read).not.toHaveBeenCalledWith('r13')
    expect(harness.read).not.toHaveBeenCalledWith('r12')
  })

  it('超长录制按预算截断并在结果中标记', async () => {
    const harness = makeHarness({
      summaries: [makeSummary('r1', NOW - DAY)],
      readings: { r1: makeRecording('L'.repeat(RUNBOOK_CONTEXT_MAX_CHARS + 5000)) }
    })
    harness.fetchMock.mockResolvedValueOnce(textTurn(RUNBOOK_JSON))
    await harness.service.start({ requestId: 'q1', instruction: '沉淀一下', sinceDays: 7 })
    await waitUntil(() => harness.events.some((e) => e.type === 'done'))
    const done = doneEvent(harness.events)
    expect(done.runbook?.truncated).toBe(true)
    expect(done.runbook?.totalChars).toBe(RUNBOOK_CONTEXT_MAX_CHARS + 5000)
    const [, init] = harness.fetchMock.mock.calls[0] as [string, RequestInit]
    const body = JSON.parse(String(init.body)) as { messages: { content: string }[] }
    expect(body.messages[1].content).toContain('字符已省略')
  })

  it('生成过程中取消：立即 done(cancelled)', async () => {
    const harness = makeHarness()
    const gate = gatedStream()
    harness.fetchMock.mockResolvedValueOnce(gate.response)
    await harness.service.start({ requestId: 'q1', instruction: '沉淀一下', sinceDays: 7 })
    await waitUntil(() => harness.fetchMock.mock.calls.length === 1)
    gate.push(data({ choices: [{ delta: { content: '{"name":"x"' } }] }))
    await waitUntil(() => harness.events.some((e) => e.type === 'delta'))
    harness.service.cancel('q1')
    await waitUntil(() => harness.events.some((e) => e.type === 'done'))
    expect(doneEvent(harness.events).cancelled).toBe(true)
    expect(doneEvent(harness.events).runbook).toBeUndefined()
    gate.close()
  })

  it('模型返回非法 JSON 或服务错误时 done 携带错误信息', async () => {
    const malformed = makeHarness()
    malformed.fetchMock.mockResolvedValueOnce(textTurn('不是 JSON'))
    await malformed.service.start({ requestId: 'q1', instruction: '沉淀一下', sinceDays: 7 })
    await waitUntil(() => malformed.events.some((e) => e.type === 'done'))
    expect(doneEvent(malformed.events).error).toContain('不是有效 JSON')
    expect(doneEvent(malformed.events).runbook).toBeUndefined()

    const failing = makeHarness()
    failing.fetchMock.mockResolvedValueOnce(new Response('boom', { status: 500 }))
    await failing.service.start({ requestId: 'q2', instruction: '沉淀一下', sinceDays: 7 })
    await waitUntil(() => failing.events.some((e) => e.type === 'done'))
    expect(doneEvent(failing.events).error).toContain('500')
  })
})
