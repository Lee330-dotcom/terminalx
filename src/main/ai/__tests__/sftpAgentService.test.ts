import { describe, it, expect, vi, afterEach } from 'vitest'
import { promises as fs } from 'fs'
import { tmpdir } from 'os'
import { join } from 'path'
import { ConnectionMeta, SftpAiEvent, SftpAiPlanStep } from '@shared/types'
import {
  decideExecGate,
  DELETE_PATTERN,
  parsePlan,
  SFTP_AI_MAX_STEPS,
  SftpAgentService
} from '../sftpAgentService'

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

const REQUEST = { requestId: 'r1', connectionId: 'c1', cwd: '/home/ops', text: '把日志下载下来' }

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

function planText(summary: string, steps: SftpAiPlanStep[]): string {
  return '```json\n' + JSON.stringify({ summary, steps }) + '\n```'
}

function planTurn(summary: string, steps: SftpAiPlanStep[]): Response {
  return textTurn(planText(summary, steps))
}

function toolTurn(tool: string, args: Record<string, string>, callId: string): Response {
  return sse([
    data({
      choices: [
        {
          delta: {
            tool_calls: [
              {
                index: 0,
                id: callId,
                type: 'function',
                function: { name: tool, arguments: JSON.stringify(args) }
              }
            ]
          },
          finish_reason: 'tool_calls'
        }
      ]
    }),
    'data: [DONE]\n\n'
  ])
}

interface Harness {
  service: SftpAgentService
  events: SftpAiEvent[]
  sftp: {
    list: ReturnType<typeof vi.fn>
    uploadAndWait: ReturnType<typeof vi.fn>
    downloadAndWait: ReturnType<typeof vi.fn>
  }
  exec: ReturnType<typeof vi.fn>
}

function makeHarness(mode: 'auto' | 'ask' | 'full' = 'auto', remoteNames: string[] = []): Harness {
  const events: SftpAiEvent[] = []
  const settings = {
    get: async () => ({
      aiBaseUrl: 'http://ai.local/v1/',
      aiModel: 'test-model',
      commandApprovalMode: mode,
      commandAllowlist: []
    }),
    update: async (patch: Record<string, unknown>) => patch
  }
  const vault = { get: async () => ({ apiKey: 'sk-test' }) }
  const connections = { listConnections: async () => [META] }
  const sftp = {
    list: vi.fn(async (_id: string, path: string) => ({
      path,
      entries: remoteNames.map((name) => ({
        name,
        path: `${path}/${name}`,
        isDirectory: false,
        size: 1,
        mode: 0o644,
        mtime: 0
      }))
    })),
    uploadAndWait: vi.fn(async () => ({ ok: true, message: '完成', bytesTransferred: 1024 })),
    downloadAndWait: vi.fn(async () => ({ ok: true, message: '完成', bytesTransferred: 2048 }))
  }
  const exec = vi.fn(async () => ({
    stdout: 'ok',
    stderr: '',
    exitCode: 0,
    truncated: false,
    durationMs: 5
  }))
  const service = new SftpAgentService(
    { settings, vault, connections, sftp, exec, localDownloadDir: () => '/tmp/downloads' } as never,
    { emit: (ev) => events.push(ev) }
  )
  return { service, events, sftp, exec }
}

async function waitUntil(predicate: () => boolean, timeoutMs = 3000): Promise<void> {
  const started = Date.now()
  while (!predicate()) {
    if (Date.now() - started > timeoutMs) throw new Error('waitUntil timeout')
    await new Promise((r) => setTimeout(r, 10))
  }
}

function stepsOf(events: SftpAiEvent[], callId?: string) {
  return events.filter(
    (e): e is Extract<SftpAiEvent, { type: 'step' }> =>
      e.type === 'step' && (callId === undefined || e.callId === callId)
  )
}

function planEvent(events: SftpAiEvent[]): Extract<SftpAiEvent, { type: 'plan' }> {
  const plan = events.find((e) => e.type === 'plan')
  if (!plan || plan.type !== 'plan') throw new Error('plan event not found')
  return plan
}

function doneEvent(events: SftpAiEvent[]): Extract<SftpAiEvent, { type: 'done' }> {
  const done = events.find((e) => e.type === 'done')
  if (!done || done.type !== 'done') throw new Error('done event not found')
  return done
}

afterEach(() => {
  vi.unstubAllGlobals()
})

describe('parsePlan', () => {
  it('解析 json 围栏块', () => {
    const result = parsePlan(
      planText('打包并下载日志', [
        { tool: 'sftp_list', args: { path: '/var/log' }, purpose: '确认文件' },
        {
          tool: 'exec_command',
          args: { command: 'tar -czf /tmp/logs.tgz /var/log' },
          purpose: '打包'
        }
      ])
    )
    expect(result.ok).toBe(true)
    if (result.ok) {
      expect(result.summary).toBe('打包并下载日志')
      expect(result.steps).toHaveLength(2)
      expect(result.steps[1].tool).toBe('exec_command')
    }
  })

  it('容忍围栏外夹带说明文字', () => {
    const result = parsePlan(
      '好的，计划如下：{"summary":"查看目录","steps":[{"tool":"sftp_list","args":{"path":"/tmp"},"purpose":"列目录"}]}'
    )
    expect(result.ok).toBe(true)
  })

  it('无 JSON 或 JSON 非法时给出可操作错误', () => {
    expect(parsePlan('我无法完成这个任务').ok).toBe(false)
    expect(parsePlan('```json\n{broken\n```').ok).toBe(false)
    const empty = parsePlan('```json\n{"summary":"","steps":[]}\n```')
    expect(empty.ok).toBe(false)
  })

  it('拒绝不支持的工具与超过步数上限的计划', () => {
    const unsupported = parsePlan(
      planText('x', [{ tool: 'sftp_delete' as never, args: {}, purpose: '删除' }])
    )
    expect(unsupported.ok).toBe(false)
    const tooMany = parsePlan(
      planText(
        'x',
        Array.from({ length: SFTP_AI_MAX_STEPS + 1 }, () => ({
          tool: 'sftp_list' as const,
          args: { path: '/tmp' },
          purpose: '列目录'
        }))
      )
    )
    expect(tooMany.ok).toBe(false)
  })
})

describe('decideExecGate', () => {
  it('full 审批档下删除类命令仍强制确认', () => {
    const gate = decideExecGate('rm -f /tmp/app.log', 'full')
    expect(gate.verdict).toBe('confirm')
    expect(gate.forced).toBe(true)
    expect(gate.requiresApproval).toBe(true)
    expect(gate.risk).toBe('high')
  })

  it('识别 unlink/rmdir/shred/find -delete', () => {
    for (const command of [
      'unlink /tmp/a',
      'rmdir /tmp/dir',
      'shred -u /tmp/a',
      "find /tmp -name '*.log' -delete"
    ]) {
      expect(DELETE_PATTERN.test(command)).toBe(true)
      expect(decideExecGate(command, 'full').requiresApproval).toBe(true)
    }
  })

  it('非删除命令在 full 档直接执行', () => {
    const gate = decideExecGate('ls -la /tmp', 'full')
    expect(gate.verdict).toBe('auto')
    expect(gate.requiresApproval).toBe(false)
  })

  it('策略拒绝不受审批档影响', () => {
    expect(decideExecGate('echo "unclosed', 'full').verdict).toBe('reject')
    expect(decideExecGate('a\nb', 'full').verdict).toBe('reject')
  })
})

describe('SftpAgentService', () => {
  it('计划确认后才执行，覆盖下载需额外批准', async () => {
    const localFile = join(tmpdir(), `tx-sftp-ai-${Date.now()}-dl.log`)
    await fs.writeFile(localFile, 'old-content')
    const fetchMock = vi.fn<(url: string, init?: RequestInit) => Promise<Response>>(async () =>
      textTurn('不应被调用')
    )
    fetchMock
      .mockResolvedValueOnce(
        planTurn('下载应用日志', [
          {
            tool: 'sftp_download',
            args: { remote_path: '/srv/app.log', local_path: localFile },
            purpose: '下载日志'
          }
        ])
      )
      .mockResolvedValueOnce(
        toolTurn('sftp_download', { remote_path: '/srv/app.log', local_path: localFile }, 'call_dl')
      )
      .mockResolvedValueOnce(textTurn('已下载完成。'))
    vi.stubGlobal('fetch', fetchMock)
    try {
      const { service, events, sftp } = makeHarness()
      await service.start(REQUEST)
      await waitUntil(() => events.some((e) => e.type === 'plan'))
      // 计划阶段不持有工具
      const planBody = JSON.parse(String(fetchMock.mock.calls[0][1]?.body)) as { tools?: unknown }
      expect(planBody.tools).toBeUndefined()
      expect(sftp.downloadAndWait).not.toHaveBeenCalled()
      service.approve('r1', 'plan', true)
      await waitUntil(() => stepsOf(events, 'call_dl').some((e) => e.status === 'pending'))
      const pending = stepsOf(events, 'call_dl').find((e) => e.status === 'pending')
      expect(pending?.requiresApproval).toBe(true)
      expect(pending?.reason).toContain('覆盖')
      service.approve('r1', 'call_dl', true)
      await waitUntil(() => events.some((e) => e.type === 'done'))
      const statuses = stepsOf(events, 'call_dl').map((e) => e.status)
      expect(statuses).toEqual(['pending', 'running', 'ok'])
      expect(sftp.downloadAndWait).toHaveBeenCalledWith('c1', '/srv/app.log', localFile)
      expect(doneEvent(events).error).toBeUndefined()
    } finally {
      await fs.unlink(localFile).catch(() => {})
    }
  })

  it('full 档下删除命令挂起等待批准，拒绝后不执行并继续总结', async () => {
    const fetchMock = vi
      .fn<(url: string, init?: RequestInit) => Promise<Response>>()
      .mockResolvedValueOnce(
        planTurn('清理旧日志', [
          {
            tool: 'exec_command',
            args: { command: 'rm -f /srv/app.log' },
            purpose: '删除旧日志'
          }
        ])
      )
      .mockResolvedValueOnce(
        toolTurn(
          'exec_command',
          { command: 'rm -f /srv/app.log', purpose: '删除旧日志' },
          'call_rm'
        )
      )
      .mockResolvedValueOnce(textTurn('已取消删除。'))
    vi.stubGlobal('fetch', fetchMock)
    const { service, events, exec } = makeHarness('full')
    await service.start(REQUEST)
    await waitUntil(() => events.some((e) => e.type === 'plan'))
    service.approve('r1', 'plan', true)
    await waitUntil(() => stepsOf(events, 'call_rm').some((e) => e.status === 'pending'))
    const pending = stepsOf(events, 'call_rm').find((e) => e.status === 'pending')
    expect(pending?.requiresApproval).toBe(true)
    expect(pending?.risk).toBe('high')
    service.approve('r1', 'call_rm', false)
    await waitUntil(() => events.some((e) => e.type === 'done'))
    expect(exec).not.toHaveBeenCalled()
    expect(stepsOf(events, 'call_rm').map((e) => e.status)).toEqual(['pending', 'rejected'])
    expect(doneEvent(events).error).toBeUndefined()
  })

  it('批准后执行删除命令', async () => {
    const fetchMock = vi
      .fn<(url: string, init?: RequestInit) => Promise<Response>>()
      .mockResolvedValueOnce(
        planTurn('清理旧日志', [
          { tool: 'exec_command', args: { command: 'rm -f /srv/app.log' }, purpose: '删除旧日志' }
        ])
      )
      .mockResolvedValueOnce(
        toolTurn(
          'exec_command',
          { command: 'rm -f /srv/app.log', purpose: '删除旧日志' },
          'call_rm'
        )
      )
      .mockResolvedValueOnce(textTurn('已删除。'))
    vi.stubGlobal('fetch', fetchMock)
    const { service, events, exec } = makeHarness('full')
    await service.start(REQUEST)
    await waitUntil(() => events.some((e) => e.type === 'plan'))
    service.approve('r1', 'plan', true)
    await waitUntil(() => stepsOf(events, 'call_rm').some((e) => e.status === 'pending'))
    service.approve('r1', 'call_rm', true)
    await waitUntil(() => events.some((e) => e.type === 'done'))
    expect(exec).toHaveBeenCalledTimes(1)
    expect(stepsOf(events, 'call_rm').map((e) => e.status)).toEqual(['pending', 'running', 'ok'])
  })

  it('达到步数上限后停止调用工具并总结', async () => {
    let sawPlan = false
    const fetchMock = vi.fn(async (_url: string, init?: RequestInit) => {
      const body = JSON.parse(String(init?.body)) as {
        tools?: unknown
        messages: { role: string }[]
      }
      if (!Array.isArray(body.tools)) {
        if (!sawPlan) {
          sawPlan = true
          return planTurn('反复列目录', [
            { tool: 'sftp_list', args: { path: '/tmp' }, purpose: '列目录' }
          ])
        }
        return textTurn('已到达上限，给出总结。')
      }
      return toolTurn('sftp_list', { path: '/tmp' }, `call_${fetchMock.mock.calls.length}`)
    })
    vi.stubGlobal('fetch', fetchMock)
    const { service, events, sftp } = makeHarness()
    await service.start(REQUEST)
    await waitUntil(() => events.some((e) => e.type === 'plan'))
    service.approve('r1', 'plan', true)
    await waitUntil(() => events.some((e) => e.type === 'done'))
    expect(sftp.list).toHaveBeenCalledTimes(SFTP_AI_MAX_STEPS)
    expect(stepsOf(events).filter((e) => e.status === 'ok')).toHaveLength(SFTP_AI_MAX_STEPS)
    expect(doneEvent(events).error).toBeUndefined()
  })

  it('计划无法解析时报错且不执行任何操作', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => textTurn('我先想一想，不准备给计划。'))
    )
    const { service, events, sftp, exec } = makeHarness()
    await service.start(REQUEST)
    await waitUntil(() => events.some((e) => e.type === 'done'))
    const done = doneEvent(events)
    expect(done.error).toContain('JSON')
    expect(events.some((e) => e.type === 'plan')).toBe(false)
    expect(sftp.list).not.toHaveBeenCalled()
    expect(exec).not.toHaveBeenCalled()
  })

  it('取消计划确认时任务立即结束', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async () =>
        planTurn('查看目录', [{ tool: 'sftp_list', args: { path: '/tmp' }, purpose: '列目录' }])
      )
    )
    const { service, events, sftp } = makeHarness()
    await service.start(REQUEST)
    await waitUntil(() => events.some((e) => e.type === 'plan'))
    service.cancel('r1')
    await waitUntil(() => events.some((e) => e.type === 'done'))
    expect(doneEvent(events).cancelled).toBe(true)
    expect(sftp.list).not.toHaveBeenCalled()
  })

  it('计划被拒绝时不做任何执行', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async () =>
        planTurn('查看目录', [{ tool: 'sftp_list', args: { path: '/tmp' }, purpose: '列目录' }])
      )
    )
    const { service, events, sftp } = makeHarness()
    await service.start(REQUEST)
    await waitUntil(() => events.some((e) => e.type === 'plan'))
    expect(planEvent(events).steps).toHaveLength(1)
    service.approve('r1', 'plan', false)
    await waitUntil(() => events.some((e) => e.type === 'done'))
    expect(doneEvent(events).cancelled).toBe(true)
    expect(sftp.list).not.toHaveBeenCalled()
    expect(stepsOf(events)).toHaveLength(0)
  })

  it('不支持的工具标记失败并让模型继续', async () => {
    const fetchMock = vi
      .fn<(url: string, init?: RequestInit) => Promise<Response>>()
      .mockResolvedValueOnce(
        planTurn('查看目录', [{ tool: 'sftp_list', args: { path: '/tmp' }, purpose: '列目录' }])
      )
      .mockResolvedValueOnce(toolTurn('sftp_delete', { path: '/tmp/a' }, 'call_bad'))
      .mockResolvedValueOnce(textTurn('该工具不可用。'))
    vi.stubGlobal('fetch', fetchMock)
    const { service, events } = makeHarness()
    await service.start(REQUEST)
    await waitUntil(() => events.some((e) => e.type === 'plan'))
    service.approve('r1', 'plan', true)
    await waitUntil(() => events.some((e) => e.type === 'done'))
    const bad = stepsOf(events, 'call_bad')
    expect(bad).toHaveLength(1)
    expect(bad[0].status).toBe('failed')
    expect(bad[0].reason).toContain('不支持的工具')
    expect(doneEvent(events).error).toBeUndefined()
  })
})
