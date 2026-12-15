import { afterEach, describe, expect, it, vi } from 'vitest'
import {
  BatchAiEvent,
  BatchAiHostResult,
  CommandAllowlistEntry,
  CommandApprovalMode,
  ConnectionMeta,
  ExecCommandResult
} from '@shared/types'
import {
  BATCH_AI_MAX_STEPS,
  BatchAiService,
  buildBatchCsv,
  evaluateBatchPlan,
  parseBatchPlan
} from '../batchAiService'

function meta(id: string, name = `host-${id}`): ConnectionMeta {
  return {
    id,
    name,
    groupId: null,
    host: `10.0.0.${id}`,
    port: 22,
    username: 'ops',
    authType: 'password',
    remark: '',
    color: '',
    favorite: false,
    createdAt: 0,
    updatedAt: 0,
    timeoutMs: null,
    jumpChain: [],
    mcpAccess: true
  }
}

const META_A = meta('1')
const META_B = meta('2')
const META_C = meta('3')

const REQUEST = { requestId: 'r1', connectionIds: ['1', '2'], text: '检查磁盘使用率' }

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

function planText(summary: string, steps: { command: string; purpose?: string }[]): string {
  return (
    '```json\n' +
    JSON.stringify({
      summary,
      steps: steps.map((s) => ({ command: s.command, purpose: s.purpose ?? '' }))
    }) +
    '\n```'
  )
}

function planTurn(summary: string, steps: { command: string; purpose?: string }[]): Response {
  return textTurn(planText(summary, steps))
}

interface HarnessOptions {
  hosts?: ConnectionMeta[]
  mode?: CommandApprovalMode
  concurrency?: number
  allowlist?: CommandAllowlistEntry[]
  exec?: (connectionId: string, command: string) => Promise<ExecCommandResult>
}

interface Harness {
  service: BatchAiService
  events: BatchAiEvent[]
  exec: ReturnType<typeof vi.fn>
  fetchMock: ReturnType<typeof vi.fn>
}

function makeHarness(opts: HarnessOptions = {}): Harness {
  const events: BatchAiEvent[] = []
  const hosts = opts.hosts ?? [META_A, META_B]
  const settings = {
    get: async () => ({
      aiBaseUrl: 'http://ai.local/v1/',
      aiModel: 'test-model',
      commandApprovalMode: opts.mode ?? 'auto',
      commandAllowlist: opts.allowlist ?? [],
      batchAiConcurrency: opts.concurrency ?? 5
    }),
    update: async (patch: Record<string, unknown>) => patch
  }
  const vault = { get: async () => ({ apiKey: 'sk-test' }) }
  const connections = { listConnections: async () => hosts }
  const exec = vi.fn(async (connectionId: string, command: string) => {
    if (opts.exec) return opts.exec(connectionId, command)
    return {
      stdout: `${connectionId}:${command}`,
      stderr: '',
      exitCode: 0,
      truncated: false,
      durationMs: 5
    }
  })
  const fetchMock = vi.fn()
  vi.stubGlobal('fetch', fetchMock)
  const service = new BatchAiService({ settings, vault, connections, exec } as never, {
    emit: (ev) => events.push(ev)
  })
  return { service, events, exec, fetchMock }
}

async function waitUntil(predicate: () => boolean, timeoutMs = 3000): Promise<void> {
  const started = Date.now()
  while (!predicate()) {
    if (Date.now() - started > timeoutMs) throw new Error('waitUntil timeout')
    await new Promise((r) => setTimeout(r, 10))
  }
}

function planEvents(events: BatchAiEvent[]) {
  return events.filter((e): e is Extract<BatchAiEvent, { type: 'plan' }> => e.type === 'plan')
}

function doneEvents(events: BatchAiEvent[]) {
  return events.filter((e): e is Extract<BatchAiEvent, { type: 'done' }> => e.type === 'done')
}

function enabledRule(pattern: string): CommandAllowlistEntry {
  return {
    id: `id-${pattern}`,
    pattern,
    sample: '',
    approvedCount: 3,
    source: 'manual',
    enabled: true,
    createdAt: 0,
    updatedAt: 0
  }
}

afterEach(() => {
  vi.unstubAllGlobals()
})

describe('parseBatchPlan', () => {
  it('解析 json 围栏块与夹带说明文字的输出', () => {
    const fenced = parseBatchPlan(
      planText('查看磁盘', [
        { command: 'df -h', purpose: '磁盘使用率' },
        { command: 'uptime', purpose: '负载' }
      ])
    )
    expect(fenced.ok).toBe(true)
    if (fenced.ok) {
      expect(fenced.summary).toBe('查看磁盘')
      expect(fenced.steps).toHaveLength(2)
      expect(fenced.steps[0]).toEqual({ command: 'df -h', purpose: '磁盘使用率' })
    }
    const loose = parseBatchPlan(
      '好的：{"summary":"查看内存","steps":[{"command":"free -m","purpose":"内存"}]}'
    )
    expect(loose.ok).toBe(true)
  })

  it('拒绝无法解析、空计划、超步数、多行与缺失命令', () => {
    expect(parseBatchPlan('我无法完成').ok).toBe(false)
    expect(parseBatchPlan('```json\n{broken\n```').ok).toBe(false)
    expect(parseBatchPlan(planText('', [{ command: 'df -h', purpose: 'x' }])).ok).toBe(false)
    expect(parseBatchPlan(planText('空计划', [])).ok).toBe(false)
    const tooMany = parseBatchPlan(
      planText(
        '太多步',
        Array.from({ length: BATCH_AI_MAX_STEPS + 1 }, () => ({ command: 'uptime', purpose: 'x' }))
      )
    )
    expect(tooMany.ok).toBe(false)
    expect(parseBatchPlan(planText('多行', [{ command: 'ls\nls', purpose: 'x' }])).ok).toBe(false)
    expect(parseBatchPlan(planText('缺命令', [{ command: '  ', purpose: 'x' }])).ok).toBe(false)
    expect(parseBatchPlan(planText('过长', [{ command: 'a'.repeat(501), purpose: 'x' }])).ok).toBe(
      false
    )
  })
})

describe('evaluateBatchPlan', () => {
  it('按策略判定每条命令并标记高危', () => {
    const ok = evaluateBatchPlan(
      [
        { command: 'df -h', purpose: '磁盘' },
        { command: 'systemctl restart nginx', purpose: '重启' }
      ],
      'auto'
    )
    expect(ok.ok).toBe(true)
    if (ok.ok) {
      expect(ok.highRisk).toBe(true)
      expect(ok.steps[0]).toMatchObject({ verdict: 'auto', risk: 'low', requiresApproval: false })
      expect(ok.steps[1]).toMatchObject({
        verdict: 'confirm',
        risk: 'high',
        requiresApproval: true
      })
      expect(ok.steps[1].reason).toBeTruthy()
    }
  })

  it('包含 reject 命令时整体不可执行', () => {
    const bad = evaluateBatchPlan([{ command: 'cat "unclosed', purpose: '坏命令' }], 'auto')
    expect(bad.ok).toBe(false)
    if (!bad.ok) expect(bad.error).toContain('策略拒绝')
  })

  it('传入 allowlist 时学习规则可放行并给出原因', () => {
    const result = evaluateBatchPlan([{ command: 'mkdir /tmp/x', purpose: '建目录' }], 'auto', [
      enabledRule('mkdir *')
    ])
    expect(result.ok).toBe(true)
    if (result.ok) {
      expect(result.highRisk).toBe(false)
      expect(result.steps[0]).toMatchObject({ verdict: 'auto', risk: 'medium' })
      expect(result.steps[0].reason).toContain('已手动放行')
    }
  })
})

describe('buildBatchCsv', () => {
  const hosts: BatchAiHostResult[] = [
    {
      connectionId: '1',
      name: 'web-01, "主"',
      address: 'ops@10.0.0.1:22',
      status: 'ok',
      durationMs: 120,
      steps: [
        {
          command: 'df -h',
          purpose: '磁盘',
          status: 'ok',
          exitCode: 0,
          durationMs: 100,
          output: '行1\n行2, "引号"'
        }
      ]
    },
    {
      connectionId: '2',
      name: '=cmd|call',
      address: 'ops@10.0.0.2:22',
      status: 'failed',
      durationMs: 0,
      error: '连接失败',
      steps: []
    }
  ]

  it('包含 BOM、表头、按主机顺序输出并转义特殊字符', () => {
    const csv = buildBatchCsv(hosts, ['df -h', 'uptime'])
    expect(csv.startsWith('\uFEFF')).toBe(true)
    expect(csv).toContain('主机,地址,状态,耗时(ms),错误')
    expect(csv).toContain('步骤1(df -h) 状态')
    expect(csv).toContain('步骤2(uptime) 输出')
    expect(csv).toContain('"web-01, ""主"""')
    expect(csv).toContain('"行1\n行2, ""引号"""')
    expect(csv).toContain("'=cmd|call")
    expect(csv.split('\r\n')[0]).toContain('主机')
  })

  it('缺失步骤输出空列', () => {
    const csv = buildBatchCsv(hosts, ['df -h', 'uptime'])
    const row = csv.split('\r\n').find((line) => line.includes("'=cmd|call")) ?? ''
    expect(row.endsWith(',,') || row.endsWith(',')).toBe(true)
  })
})

describe('BatchAiService', () => {
  it('计划确认前不执行，批准后并发执行并按主机汇总结果', async () => {
    const { service, events, exec, fetchMock } = makeHarness({ hosts: [META_A, META_B] })
    fetchMock.mockResolvedValueOnce(
      planTurn('检查磁盘', [
        { command: 'df -h', purpose: '查看磁盘' },
        { command: 'uptime', purpose: '查看负载' }
      ])
    )
    await service.start(REQUEST)
    await waitUntil(() => planEvents(events).length === 1)
    expect(exec).not.toHaveBeenCalled()
    const fetchBody = JSON.parse(String(fetchMock.mock.calls[0][1]?.body)) as {
      tools?: unknown
      messages: { role: string; content: string }[]
    }
    expect(fetchBody.tools).toBeUndefined()
    expect(fetchBody.messages[0].content).toContain('批量运维')
    expect(fetchBody.messages[1].content).toContain('检查磁盘使用率')

    const plan = planEvents(events)[0]
    expect(plan.summary).toBe('检查磁盘')
    expect(plan.hosts).toHaveLength(2)
    expect(plan.concurrency).toBe(5)
    expect(plan.highRisk).toBe(false)
    expect(plan.steps[0]).toMatchObject({
      command: 'df -h',
      purpose: '查看磁盘',
      verdict: 'auto',
      risk: 'low',
      requiresApproval: false
    })

    expect(service.approve('r1', true)).toEqual({ ok: true })
    await waitUntil(() => doneEvents(events).length === 1)
    expect(exec).toHaveBeenCalledTimes(4)
    const done = doneEvents(events)[0]
    expect(done.error).toBeUndefined()
    expect(done.hosts).toHaveLength(2)
    for (const host of done.hosts) {
      expect(host.status).toBe('ok')
      expect(host.steps.map((s) => s.status)).toEqual(['ok', 'ok'])
      expect(host.steps[0].output).toContain(host.connectionId)
    }
    const hostEvents = events.filter((e) => e.type === 'host')
    expect(hostEvents.length).toBeGreaterThan(0)
  })

  it('高危计划必须二次确认，未确认时主进程拒绝放行', async () => {
    const { service, events, exec, fetchMock } = makeHarness()
    fetchMock.mockResolvedValueOnce(
      planTurn('清理临时文件', [{ command: 'rm -rf /tmp/x', purpose: '清理' }])
    )
    await service.start(REQUEST)
    await waitUntil(() => planEvents(events).length === 1)
    expect(planEvents(events)[0].highRisk).toBe(true)
    expect(planEvents(events)[0].steps[0]).toMatchObject({ verdict: 'confirm', risk: 'high' })

    const denied = service.approve('r1', true, false)
    expect(denied.ok).toBe(false)
    expect(denied.error).toContain('二次确认')
    expect(exec).not.toHaveBeenCalled()

    expect(service.approve('r1', true, true)).toEqual({ ok: true })
    await waitUntil(() => doneEvents(events).length === 1)
    expect(exec).toHaveBeenCalledTimes(2)
    expect(doneEvents(events)[0].hosts.every((h) => h.status === 'ok')).toBe(true)
  })

  it('策略 reject 的命令阻止计划进入确认与执行', async () => {
    const { service, events, exec, fetchMock } = makeHarness()
    fetchMock.mockResolvedValueOnce(
      planTurn('坏计划', [{ command: 'cat "unclosed', purpose: '不完整引号' }])
    )
    await service.start(REQUEST)
    await waitUntil(() => doneEvents(events).length === 1)
    expect(planEvents(events)).toHaveLength(0)
    expect(doneEvents(events)[0].error).toContain('策略拒绝')
    expect(exec).not.toHaveBeenCalled()
  })

  it('放弃计划后不执行任何命令', async () => {
    const { service, events, exec, fetchMock } = makeHarness()
    fetchMock.mockResolvedValueOnce(planTurn('查看负载', [{ command: 'uptime', purpose: '负载' }]))
    await service.start(REQUEST)
    await waitUntil(() => planEvents(events).length === 1)
    expect(service.approve('r1', false, false)).toEqual({ ok: true })
    await waitUntil(() => doneEvents(events).length === 1)
    expect(doneEvents(events)[0].cancelled).toBe(true)
    expect(exec).not.toHaveBeenCalled()
  })

  it('并发数受限，10 台以上主机全部完成', async () => {
    const hosts = Array.from({ length: 12 }, (_, i) => meta(String(i + 1)))
    let running = 0
    let maxRunning = 0
    const { service, events, exec, fetchMock } = makeHarness({
      hosts,
      concurrency: 3,
      exec: async (id) => {
        running += 1
        maxRunning = Math.max(maxRunning, running)
        await new Promise((r) => setTimeout(r, 15))
        running -= 1
        return {
          stdout: `ok-${id}`,
          stderr: '',
          exitCode: 0,
          truncated: false,
          durationMs: 15
        }
      }
    })
    fetchMock.mockResolvedValueOnce(planTurn('查看负载', [{ command: 'uptime', purpose: '负载' }]))
    await service.start({
      requestId: 'r1',
      connectionIds: hosts.map((h) => h.id),
      text: '检查全部主机'
    })
    await waitUntil(() => planEvents(events).length === 1)
    expect(planEvents(events)[0].concurrency).toBe(3)
    service.approve('r1', true)
    await waitUntil(() => doneEvents(events).length === 1, 5000)
    expect(exec).toHaveBeenCalledTimes(12)
    expect(maxRunning).toBeLessThanOrEqual(3)
    expect(maxRunning).toBeGreaterThanOrEqual(2)
    const done = doneEvents(events)[0]
    expect(done.hosts).toHaveLength(12)
    expect(done.hosts.map((h) => h.connectionId)).toEqual(hosts.map((h) => h.id))
    expect(done.hosts.every((h) => h.status === 'ok')).toBe(true)
  })

  it('单台主机失败或抛错不阻塞其他主机', async () => {
    const hosts = [META_A, META_B, META_C]
    const execImpl = async (id: string, command: string): Promise<ExecCommandResult> => {
      if (id === '2' && command === 'uptime') {
        return {
          stdout: '',
          stderr: 'boom',
          exitCode: 1,
          truncated: false,
          durationMs: 4
        }
      }
      if (id === '3') throw new Error('连接已断开')
      return {
        stdout: `${id}:${command}`,
        stderr: '',
        exitCode: 0,
        truncated: false,
        durationMs: 3
      }
    }
    const { service, events, fetchMock } = makeHarness({ hosts, exec: execImpl })
    fetchMock.mockResolvedValueOnce(
      planTurn('检查健康', [
        { command: 'df -h', purpose: '磁盘' },
        { command: 'uptime', purpose: '负载' }
      ])
    )
    await service.start({
      requestId: 'r1',
      connectionIds: ['1', '2', '3'],
      text: '健康检查'
    })
    await waitUntil(() => planEvents(events).length === 1)
    service.approve('r1', true)
    await waitUntil(() => doneEvents(events).length === 1)
    const done = doneEvents(events)[0]
    const [a, b, c] = done.hosts
    expect(a.status).toBe('ok')
    expect(a.steps).toHaveLength(2)
    expect(b.status).toBe('failed')
    expect(b.error).toContain('第 2 步失败')
    expect(b.steps).toHaveLength(2)
    expect(b.steps[1]).toMatchObject({ status: 'failed', exitCode: 1 })
    expect(b.steps[1].output).toContain('boom')
    expect(c.status).toBe('failed')
    expect(c.error).toContain('连接已断开')
    expect(c.steps).toHaveLength(1)
    expect(c.steps[0]).toMatchObject({ status: 'failed', exitCode: null })
  })

  it('执行中取消立即以 cancelled 汇总，迟到的执行结果被忽略', async () => {
    let release: (() => void) | null = null
    const gate = new Promise<void>((resolve) => {
      release = resolve
    })
    const { service, events, fetchMock } = makeHarness({
      hosts: [META_A, META_B],
      concurrency: 1,
      exec: async (id) => {
        if (id === '1') await gate
        return {
          stdout: id,
          stderr: '',
          exitCode: 0,
          truncated: false,
          durationMs: 1
        }
      }
    })
    fetchMock.mockResolvedValueOnce(planTurn('查看负载', [{ command: 'uptime', purpose: '负载' }]))
    await service.start(REQUEST)
    await waitUntil(() => planEvents(events).length === 1)
    service.approve('r1', true)
    await waitUntil(() =>
      events.some(
        (e) => e.type === 'host' && e.host.status === 'running' && e.host.connectionId === '1'
      )
    )
    service.cancel('r1')
    await waitUntil(() => doneEvents(events).length === 1)
    const done = doneEvents(events)[0]
    expect(done.cancelled).toBe(true)
    expect(done.hosts.every((h) => h.status === 'cancelled')).toBe(true)
    release!()
    await new Promise((r) => setTimeout(r, 30))
    expect(doneEvents(events)).toHaveLength(1)
    expect(
      events.some((e) => e.type === 'host' && e.host.connectionId === '1' && e.host.status === 'ok')
    ).toBe(false)
  })

  it('计划阶段取消立即结束且忽略迟到批准', async () => {
    const { service, events, exec, fetchMock } = makeHarness()
    fetchMock.mockResolvedValueOnce(planTurn('查看负载', [{ command: 'uptime', purpose: '负载' }]))
    await service.start(REQUEST)
    await waitUntil(() => planEvents(events).length === 1)
    service.cancel('r1')
    await waitUntil(() => doneEvents(events).length === 1)
    expect(doneEvents(events)[0].cancelled).toBe(true)
    expect(service.approve('r1', true).ok).toBe(false)
    await new Promise((r) => setTimeout(r, 20))
    expect(exec).not.toHaveBeenCalled()
    expect(doneEvents(events)).toHaveLength(1)
  })

  it('失败主机可单独重试，成功主机不重复执行', async () => {
    let failHost2 = true
    const execImpl = async (id: string): Promise<ExecCommandResult> => {
      if (id === '2' && failHost2) {
        return { stdout: '', stderr: 'bind failed', exitCode: 2, truncated: false, durationMs: 2 }
      }
      return { stdout: `ok-${id}`, stderr: '', exitCode: 0, truncated: false, durationMs: 2 }
    }
    const { service, events, exec, fetchMock } = makeHarness({
      hosts: [META_A, META_B],
      exec: execImpl
    })
    fetchMock.mockResolvedValueOnce(planTurn('查看负载', [{ command: 'uptime', purpose: '负载' }]))
    await service.start(REQUEST)
    await waitUntil(() => planEvents(events).length === 1)
    service.approve('r1', true)
    await waitUntil(() => doneEvents(events).length === 1)
    expect(doneEvents(events)[0].hosts.map((h) => h.status)).toEqual(['ok', 'failed'])
    expect(exec).toHaveBeenCalledTimes(2)

    failHost2 = false
    await service.retry('r1', '2')
    await waitUntil(() => doneEvents(events).length === 2)
    const retried = doneEvents(events)[1]
    expect(retried.cancelled).toBeUndefined()
    expect(retried.hosts.map((h) => h.status)).toEqual(['ok', 'ok'])
    expect(exec).toHaveBeenCalledTimes(3)
    expect(exec.mock.calls.filter((c) => c[0] === '1')).toHaveLength(1)
    await expect(service.retry('r1', 'missing')).rejects.toThrow('不在本次任务中')
  })

  it('buildCsv 返回包含所有主机结果的 CSV', async () => {
    const { service, events, fetchMock } = makeHarness()
    fetchMock.mockResolvedValueOnce(planTurn('查看负载', [{ command: 'uptime', purpose: '负载' }]))
    await service.start(REQUEST)
    await waitUntil(() => planEvents(events).length === 1)
    service.approve('r1', true)
    await waitUntil(() => doneEvents(events).length === 1)
    const csv = service.buildCsv('r1')
    expect(csv.startsWith('\uFEFF')).toBe(true)
    expect(csv).toContain('host-1')
    expect(csv).toContain('host-2')
    expect(csv).toContain('步骤1(uptime)')
    expect(() => service.buildCsv('missing')).toThrow()
  })

  it('学习规则上下文在计划判定阶段生效', async () => {
    const { service, events, fetchMock } = makeHarness({
      allowlist: [enabledRule('mkdir *')]
    })
    fetchMock.mockResolvedValueOnce(
      planTurn('建目录', [{ command: 'mkdir /tmp/x', purpose: '建目录' }])
    )
    await service.start(REQUEST)
    await waitUntil(() => planEvents(events).length === 1)
    const plan = planEvents(events)[0]
    expect(plan.highRisk).toBe(false)
    expect(plan.steps[0]).toMatchObject({ verdict: 'auto', risk: 'medium' })
    expect(plan.steps[0].reason).toContain('放行')
    service.approve('r1', false)
    await waitUntil(() => doneEvents(events).length === 1)
  })

  it('输入校验与模型配置缺失直接拒绝启动', async () => {
    const events: BatchAiEvent[] = []
    const settings = {
      get: async () => ({
        aiBaseUrl: 'http://ai.local/v1/',
        aiModel: 'test-model',
        commandApprovalMode: 'auto',
        commandAllowlist: [],
        batchAiConcurrency: 5
      })
    }
    const service = new BatchAiService(
      {
        settings,
        vault: { get: async () => null },
        connections: { listConnections: async () => [META_A] },
        exec: vi.fn()
      } as never,
      { emit: (ev) => events.push(ev) }
    )
    const fetchMock = vi.fn()
    vi.stubGlobal('fetch', fetchMock)
    await expect(
      service.start({ requestId: 'r1', connectionIds: ['1'], text: '   ' })
    ).rejects.toThrow('请输入批量运维任务')
    await expect(
      service.start({ requestId: 'r1', connectionIds: [], text: '检查' })
    ).rejects.toThrow('至少选择一台主机')
    await expect(
      service.start({ requestId: 'r1', connectionIds: ['1'], text: '检查' })
    ).rejects.toThrow('缺少：API Key')

    const okService = makeHarness()
    await expect(
      okService.service.start({ requestId: 'r1', connectionIds: ['missing'], text: '检查' })
    ).rejects.toThrow('连接不存在')
    expect(fetchMock).not.toHaveBeenCalled()
    expect(events).toHaveLength(0)
  })

  it('模型 HTTP 错误通过 done 事件返回', async () => {
    const { service, events, exec, fetchMock } = makeHarness()
    fetchMock.mockResolvedValueOnce(new Response('boom', { status: 500 }))
    await service.start(REQUEST)
    await waitUntil(() => doneEvents(events).length === 1)
    expect(doneEvents(events)[0].error).toContain('500')
    expect(planEvents(events)).toHaveLength(0)
    expect(exec).not.toHaveBeenCalled()
  })
})
