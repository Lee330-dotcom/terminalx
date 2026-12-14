import { describe, it, expect, vi, afterEach } from 'vitest'
import { ConnectionMeta, RecordingAiEvent, RecordingData } from '@shared/types'
import {
  extractRecordingText,
  RecordingSummaryService,
  RECORDING_CONTEXT_MAX_CHARS
} from '../recordingSummaryService'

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

function makeRecording(events: { t: number; d: string }[] = []): RecordingData {
  return {
    meta: {
      version: 1,
      sessionId: 's1',
      connectionId: 'c1',
      startedAt: 1700000000000,
      cols: 80,
      rows: 24
    },
    events:
      events.length > 0
        ? events
        : [
            { t: 0, d: b64('$ systemctl status nginx\r\n') },
            { t: 500, d: b64('active (running)\x1b[0m\n') },
            { t: 900, d: b64('$ echo done\ndone\n') }
          ]
  }
}

interface Harness {
  service: RecordingSummaryService
  events: RecordingAiEvent[]
  read: ReturnType<typeof vi.fn>
  fetchMock: ReturnType<typeof vi.fn>
}

function makeHarness(opts: { recording?: RecordingData | null } = {}): Harness {
  const events: RecordingAiEvent[] = []
  const recording = opts.recording === undefined ? makeRecording() : opts.recording
  const read = vi.fn(async () => recording)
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
  const service = new RecordingSummaryService(
    { settings, vault, connections, recordings: { read } } as never,
    { emit: (ev) => events.push(ev) }
  )
  return { service, events, read, fetchMock }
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

/** 手动可控的流：测试自行 enqueue/close */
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

function doneEvent(events: RecordingAiEvent[]): Extract<RecordingAiEvent, { type: 'done' }> {
  const done = events.find((e) => e.type === 'done')
  if (!done) throw new Error('done 事件未收到')
  return done as Extract<RecordingAiEvent, { type: 'done' }>
}

afterEach(() => {
  vi.unstubAllGlobals()
})

describe('extractRecordingText', () => {
  it('解码事件流、去 ANSI、归一 \\r 与压缩空行', () => {
    const result = extractRecordingText(makeRecording().events)
    expect(result.truncated).toBe(false)
    expect(result.text).toBe('$ systemctl status nginx\nactive (running)\n$ echo done\ndone')
    expect(result.text).not.toContain('\x1b')
    expect(result.text).not.toContain('\r')
  })

  it('跨事件的多字节 UTF-8 不被截断', () => {
    const bytes = Buffer.from('中文输出', 'utf8')
    const events = [
      { t: 0, d: bytes.subarray(0, 4).toString('base64') },
      { t: 1, d: bytes.subarray(4).toString('base64') }
    ]
    expect(extractRecordingText(events).text).toBe('中文输出')
  })

  it('空事件返回空文本', () => {
    expect(extractRecordingText([]).text).toBe('')
  })

  it('超限时保留首尾并标注省略', () => {
    const head = 'H'.repeat(30)
    const tail = 'T'.repeat(30)
    const text = `${head}${'M'.repeat(200)}${tail}`
    const result = extractRecordingText([{ t: 0, d: b64(text) }], 100)
    expect(result.truncated).toBe(true)
    expect(result.totalChars).toBe(260)
    expect(result.text.startsWith(head)).toBe(true)
    expect(result.text.endsWith(tail)).toBe(true)
    expect(result.text).toContain('字符已省略')
  })

  it('默认预算为 60,000 字符', () => {
    expect(RECORDING_CONTEXT_MAX_CHARS).toBe(60_000)
  })
})

describe('RecordingSummaryService', () => {
  it('录制不存在时拒绝且不发起模型请求', async () => {
    const { service, fetchMock } = makeHarness({ recording: null })
    await expect(service.start({ requestId: 'q1', recordingId: 'missing' })).rejects.toThrow(
      '录制文件不存在或已损坏'
    )
    expect(fetchMock).not.toHaveBeenCalled()
  })

  it('录制为空时拒绝', async () => {
    const { service, fetchMock } = makeHarness({ recording: makeRecording([]) })
    const empty = makeRecording()
    empty.events = []
    const harness = makeHarness({ recording: empty })
    await expect(harness.service.start({ requestId: 'q1', recordingId: 'r1' })).rejects.toThrow(
      '录制中没有任何输出'
    )
    expect(harness.fetchMock).not.toHaveBeenCalled()
    void service
    void fetchMock
  })

  it('流式增量广播并以 done 收尾；请求携带录制内容与模型配置', async () => {
    const harness = makeHarness()
    harness.fetchMock.mockResolvedValueOnce(
      sse([
        data({ choices: [{ delta: { content: '## 概览\n' } }] }),
        data({ choices: [{ delta: { content: '会话检查了 nginx。' }, finish_reason: 'stop' }] }),
        'data: [DONE]\n\n'
      ])
    )
    await harness.service.start({ requestId: 'q1', recordingId: 'r1' })
    await waitUntil(() => harness.events.some((e) => e.type === 'done'))
    const deltas = harness.events
      .filter((e): e is Extract<RecordingAiEvent, { type: 'delta' }> => e.type === 'delta')
      .map((e) => e.delta)
      .join('')
    expect(deltas).toBe('## 概览\n会话检查了 nginx。')
    expect(doneEvent(harness.events).error).toBeUndefined()
    expect(doneEvent(harness.events).cancelled).toBeUndefined()

    const [url, init] = harness.fetchMock.mock.calls[0] as [string, RequestInit]
    expect(url).toBe('http://ai.local/v1/chat/completions')
    const body = JSON.parse(String(init.body)) as {
      model: string
      stream: boolean
      messages: { role: string; content: string }[]
    }
    expect(body.model).toBe('test-model')
    expect(body.stream).toBe(true)
    expect(body.messages[0].content).toContain('## 概览')
    expect(body.messages[1].content).toContain('systemctl status nginx')
    expect(body.messages[1].content).toContain('连接：demo-server')
  })

  it('生成过程中取消：立即 done(cancelled)，已收到的增量保留', async () => {
    const harness = makeHarness()
    const gate = gatedStream()
    harness.fetchMock.mockResolvedValueOnce(gate.response)
    await harness.service.start({ requestId: 'q1', recordingId: 'r1' })
    await waitUntil(() => harness.fetchMock.mock.calls.length === 1)
    gate.push(data({ choices: [{ delta: { content: '部分内容' } }] }))
    await waitUntil(() => harness.events.some((e) => e.type === 'delta'))
    harness.service.cancel('q1')
    await waitUntil(() => harness.events.some((e) => e.type === 'done'))
    expect(doneEvent(harness.events).cancelled).toBe(true)
    const text = harness.events
      .filter((e): e is Extract<RecordingAiEvent, { type: 'delta' }> => e.type === 'delta')
      .map((e) => e.delta)
      .join('')
    expect(text).toBe('部分内容')
  })

  it('同一录制重复发起时取消上一次任务', async () => {
    const harness = makeHarness()
    const first = gatedStream()
    harness.fetchMock.mockResolvedValueOnce(first.response)
    await harness.service.start({ requestId: 'q1', recordingId: 'r1' })
    await waitUntil(() => harness.fetchMock.mock.calls.length === 1)
    harness.fetchMock.mockResolvedValueOnce(textTurn('第二次摘要'))
    await harness.service.start({ requestId: 'q2', recordingId: 'r1' })
    await waitUntil(() => harness.events.some((e) => e.type === 'done'))
    await waitUntil(() => harness.events.filter((e) => e.type === 'done').length === 2)
    const dones = harness.events.filter(
      (e): e is Extract<RecordingAiEvent, { type: 'done' }> => e.type === 'done'
    )
    expect(dones.find((d) => d.requestId === 'q1')?.cancelled).toBe(true)
    expect(dones.find((d) => d.requestId === 'q2')?.error).toBeUndefined()
  })

  it('模型服务报错时 done 携带错误信息', async () => {
    const harness = makeHarness()
    harness.fetchMock.mockResolvedValueOnce(new Response('boom', { status: 500 }))
    await harness.service.start({ requestId: 'q1', recordingId: 'r1' })
    await waitUntil(() => harness.events.some((e) => e.type === 'done'))
    expect(doneEvent(harness.events).error).toContain('500')
  })

  it('模型返回空内容时报错', async () => {
    const harness = makeHarness()
    harness.fetchMock.mockResolvedValueOnce(textTurn(''))
    await harness.service.start({ requestId: 'q1', recordingId: 'r1' })
    await waitUntil(() => harness.events.some((e) => e.type === 'done'))
    expect(doneEvent(harness.events).error).toContain('模型没有返回内容')
  })
})
