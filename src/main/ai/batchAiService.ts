import {
  BatchAiEvent,
  BatchAiHostMeta,
  BatchAiHostResult,
  BatchAiPlanStep,
  BatchAiStartRequest,
  BatchAiStepResult,
  CommandAllowlistEntry,
  CommandApprovalMode,
  ExecCommandResult
} from '@shared/types'
import { ConnectionStore } from '../store/connectionStore'
import {
  DEFAULT_BATCH_AI_CONCURRENCY,
  normalizeBatchAiConcurrency,
  SettingsStore
} from '../store/settingsStore'
import { CredentialVault } from '../store/credentialVault'
import { AGENT_EXEC_TIMEOUT_MS, AgentSseParser, MODEL_TIMEOUT_MS } from './agentService'
import { evaluateCommand } from './commandPolicy'
import { ResolvedModelConfig, resolveModelConfig } from './modelConfig'
import { batchAiPlanPrompt } from './prompts'

export const BATCH_AI_MAX_STEPS = 6
export const BATCH_AI_MAX_COMMAND_LENGTH = 500
export const BATCH_AI_MAX_OUTPUT_CHARS = 4000

const MAX_ERROR_BODY = 500

export interface BatchAiDeps {
  settings: SettingsStore
  vault: CredentialVault
  connections: ConnectionStore
  exec(connectionId: string, command: string, timeoutMs: number): Promise<ExecCommandResult>
}

export interface BatchAiEventSink {
  emit(ev: BatchAiEvent): void
}

export interface BatchAiPlanStepInput {
  command: string
  purpose: string
}

export type BatchAiPlanParseResult =
  { ok: true; summary: string; steps: BatchAiPlanStepInput[] } | { ok: false; error: string }

/** 解析计划阶段输出：优先取 ```json 围栏块，容忍围栏外夹带说明文字。 */
export function parseBatchPlan(raw: string): BatchAiPlanParseResult {
  const trimmed = raw.trim()
  if (!trimmed) return { ok: false, error: '模型没有返回计划内容，请重试' }
  const fenced = trimmed.match(/```(?:json)?\s*([\s\S]*?)```/)
  let jsonText = fenced ? fenced[1].trim() : ''
  if (!jsonText) {
    const start = trimmed.indexOf('{')
    const end = trimmed.lastIndexOf('}')
    if (start === -1 || end <= start) {
      return { ok: false, error: '模型输出不含 JSON 计划，请重试或把任务描述得更具体' }
    }
    jsonText = trimmed.slice(start, end + 1)
  }
  let value: unknown
  try {
    value = JSON.parse(jsonText)
  } catch {
    return { ok: false, error: '计划 JSON 解析失败，请重试' }
  }
  if (!value || typeof value !== 'object' || Array.isArray(value)) {
    return { ok: false, error: '计划 JSON 格式不正确，请重试' }
  }
  const obj = value as Record<string, unknown>
  const summary = typeof obj.summary === 'string' ? obj.summary.trim() : ''
  if (!summary) return { ok: false, error: '计划缺少目标摘要，请重试' }
  if (!Array.isArray(obj.steps) || obj.steps.length === 0) {
    return { ok: false, error: '计划没有可执行的步骤，请重试' }
  }
  if (obj.steps.length > BATCH_AI_MAX_STEPS) {
    return { ok: false, error: `计划步骤超过 ${BATCH_AI_MAX_STEPS} 个上限，请换一种更精简的说法` }
  }
  const steps: BatchAiPlanStepInput[] = []
  for (const item of obj.steps) {
    if (!item || typeof item !== 'object' || Array.isArray(item)) {
      return { ok: false, error: '计划步骤格式不正确，请重试' }
    }
    const step = item as Record<string, unknown>
    const command = typeof step.command === 'string' ? step.command.trim() : ''
    if (!command) return { ok: false, error: '计划步骤缺少命令，请重试' }
    if (/[\r\n]/.test(command)) {
      return { ok: false, error: '计划中的命令必须为单行，请重试' }
    }
    if (command.length > BATCH_AI_MAX_COMMAND_LENGTH) {
      return { ok: false, error: `计划中的命令超过 ${BATCH_AI_MAX_COMMAND_LENGTH} 字符上限` }
    }
    steps.push({
      command,
      purpose: typeof step.purpose === 'string' ? step.purpose.trim() : ''
    })
  }
  return { ok: true, summary, steps }
}

export type BatchPlanPolicyResult =
  { ok: true; steps: BatchAiPlanStep[]; highRisk: boolean } | { ok: false; error: string }

/** 对计划中每条命令执行本地策略判定；任一 reject 则整体不可执行。 */
export function evaluateBatchPlan(
  steps: BatchAiPlanStepInput[],
  mode: CommandApprovalMode,
  allowlist?: CommandAllowlistEntry[]
): BatchPlanPolicyResult {
  const out: BatchAiPlanStep[] = []
  let highRisk = false
  for (const step of steps) {
    const decision = evaluateCommand(step.command, mode, { allowlist })
    if (decision.verdict === 'reject') {
      return {
        ok: false,
        error: `计划包含被策略拒绝的命令（${step.command}）：${decision.reason}`
      }
    }
    if (decision.risk === 'high') highRisk = true
    out.push({
      command: step.command,
      purpose: step.purpose,
      verdict: decision.verdict,
      risk: decision.risk,
      reason: decision.reason,
      requiresApproval: decision.verdict === 'confirm'
    })
  }
  return { ok: true, steps: out, highRisk }
}

function csvCell(value: string): string {
  let text = value
  const hasFormulaPrefix = /^[=+\-@]/.test(text)
  if (hasFormulaPrefix) text = `'${text}`
  if (/[",\r\n]/.test(text)) {
    return `"${text.replace(/"/g, '""')}"`
  }
  return text
}

/** 生成结果对比 CSV：UTF-8 BOM + CRLF，转义引号/逗号/换行并防公式注入。 */
export function buildBatchCsv(hosts: BatchAiHostResult[], commands: string[]): string {
  const header = ['主机', '地址', '状态', '耗时(ms)', '错误']
  for (let i = 0; i < commands.length; i++) {
    const label = `步骤${i + 1}(${commands[i]})`
    header.push(`${label} 状态`, `${label} 退出码`, `${label} 输出`)
  }
  const lines: string[] = [header.map(csvCell).join(',')]
  for (const host of hosts) {
    const row: string[] = [
      host.name,
      host.address,
      host.status,
      String(host.durationMs),
      host.error ?? ''
    ]
    for (let i = 0; i < commands.length; i++) {
      const step = host.steps[i]
      if (!step) {
        row.push('', '', '')
        continue
      }
      row.push(step.status, step.exitCode === null ? '' : String(step.exitCode), step.output)
    }
    lines.push(row.map(csvCell).join(','))
  }
  return `\uFEFF${lines.join('\r\n')}\r\n`
}

function errorMessage(err: unknown): string {
  return err instanceof Error ? err.message : String(err)
}

function truncateOutput(text: string): string {
  if (text.length <= BATCH_AI_MAX_OUTPUT_CHARS) return text
  return `${text.slice(0, BATCH_AI_MAX_OUTPUT_CHARS)}\n…（输出已截断）`
}

function formatStepOutput(result: ExecCommandResult): string {
  const parts: string[] = []
  if (result.stdout.trim()) parts.push(result.stdout.trimEnd())
  if (result.stderr.trim()) parts.push(`[stderr]\n${result.stderr.trimEnd()}`)
  return truncateOutput(parts.join('\n'))
}

interface RunState {
  requestId: string
  text: string
  hosts: BatchAiHostMeta[]
  config: ResolvedModelConfig
  phase: 'planning' | 'plan' | 'running' | 'done'
  summary: string
  planSteps: BatchAiPlanStep[]
  highRisk: boolean
  concurrency: number
  controller: AbortController
  abort: { kind: 'cancel' | 'replaced' | 'timeout'; message?: string } | null
  pendingApprove: ((approved: boolean) => void) | null
  results: Map<string, BatchAiHostResult>
  doneEmitted: boolean
}

class BatchAiAbortError extends Error {}

export class BatchAiService {
  private runs = new Map<string, RunState>()

  constructor(
    private readonly deps: BatchAiDeps,
    private readonly sink: BatchAiEventSink
  ) {}

  async start(request: BatchAiStartRequest): Promise<void> {
    const text = request.text.trim()
    if (!text) throw new Error('请输入批量运维任务')
    const connectionIds = Array.from(
      new Set(
        (Array.isArray(request.connectionIds) ? request.connectionIds : []).filter(
          (id): id is string => typeof id === 'string' && id.trim() !== ''
        )
      )
    )
    if (connectionIds.length === 0) throw new Error('请至少选择一台主机')
    const config = await resolveModelConfig(this.deps)
    const all = await this.deps.connections.listConnections()
    const hosts: BatchAiHostMeta[] = []
    for (const id of connectionIds) {
      const meta = all.find((c) => c.id === id)
      if (!meta) throw new Error(`连接不存在（${id}），请刷新后重试`)
      hosts.push({
        connectionId: meta.id,
        name: meta.name,
        address: `${meta.username}@${meta.host}:${meta.port}`
      })
    }
    const settings = await this.deps.settings.get()
    const concurrency = normalizeBatchAiConcurrency(
      settings.batchAiConcurrency ?? DEFAULT_BATCH_AI_CONCURRENCY
    )
    this.cleanupDoneRuns(request.requestId)
    const run: RunState = {
      requestId: request.requestId,
      text,
      hosts,
      config,
      phase: 'planning',
      summary: '',
      planSteps: [],
      highRisk: false,
      concurrency,
      controller: new AbortController(),
      abort: null,
      pendingApprove: null,
      results: new Map(),
      doneEmitted: false
    }
    this.runs.set(request.requestId, run)
    void this.runPlan(run)
  }

  approve(
    requestId: string,
    approved: boolean,
    highRiskConfirmed = false
  ): { ok: boolean; error?: string } {
    const run = this.runs.get(requestId)
    if (!run || !run.pendingApprove) {
      return { ok: false, error: '当前没有待确认的计划' }
    }
    if (approved && run.highRisk && highRiskConfirmed !== true) {
      return { ok: false, error: '计划包含高风险命令，需要二次确认' }
    }
    const resolve = run.pendingApprove
    run.pendingApprove = null
    resolve(approved === true)
    return { ok: true }
  }

  cancel(requestId: string): void {
    const run = this.runs.get(requestId)
    if (!run || run.phase === 'done') return
    this.abortRun(run, { kind: 'cancel' })
  }

  async retry(requestId: string, connectionId: string): Promise<void> {
    const run = this.runs.get(requestId)
    if (!run || run.phase === 'planning' || !run.hosts.length) {
      throw new Error('任务不存在或尚未生成计划')
    }
    if (run.phase === 'plan' || run.phase === 'running') {
      throw new Error('任务正在执行中，请稍后再重试')
    }
    const host = run.hosts.find((h) => h.connectionId === connectionId)
    if (!host) throw new Error('该主机不在本次任务中')
    const current = run.results.get(connectionId)
    if (current && (current.status === 'ok' || current.status === 'running')) {
      return
    }
    if (!run.planSteps.length) throw new Error('任务计划为空，无法重试')
    run.phase = 'running'
    run.abort = null
    run.controller = new AbortController()
    run.doneEmitted = false
    run.results.delete(connectionId)
    this.emitHost(run, {
      connectionId: host.connectionId,
      name: host.name,
      address: host.address,
      status: 'pending',
      durationMs: 0,
      steps: []
    })
    await this.executeHosts(run, [host])
    run.phase = 'done'
    this.finish(run, {
      type: 'done',
      requestId: run.requestId,
      hosts: this.hostsSnapshot(run)
    })
  }

  /** 生成当前运行结果的 CSV 文本（用于导出）。 */
  buildCsv(requestId: string): string {
    const run = this.runs.get(requestId)
    if (!run || !run.planSteps.length) throw new Error('任务不存在或尚未生成计划')
    return buildBatchCsv(
      this.hostsSnapshot(run),
      run.planSteps.map((s) => s.command)
    )
  }

  private cleanupDoneRuns(keepId: string): void {
    for (const [id, run] of this.runs) {
      if (id === keepId) continue
      if (run.phase !== 'done') this.abortRun(run, { kind: 'replaced' })
      this.runs.delete(id)
    }
  }

  private abortRun(run: RunState, abort: { kind: 'cancel' | 'replaced' | 'timeout' }): void {
    if (run.abort) return
    run.abort = abort
    run.controller.abort()
    if (run.pendingApprove) {
      const resolve = run.pendingApprove
      run.pendingApprove = null
      resolve(false)
    }
    if (run.phase === 'planning' || run.phase === 'plan') {
      if (abort.kind === 'timeout') {
        this.finish(run, {
          type: 'done',
          requestId: run.requestId,
          hosts: [],
          error: '任务已中断'
        })
      } else {
        this.finish(run, {
          type: 'done',
          requestId: run.requestId,
          hosts: [],
          cancelled: true
        })
      }
      run.phase = 'done'
      return
    }
    if (run.phase === 'running') {
      run.phase = 'done'
      this.finish(run, {
        type: 'done',
        requestId: run.requestId,
        hosts: this.hostsSnapshot(run, 'cancelled'),
        cancelled: true
      })
    }
  }

  private finish(run: RunState, ev: Extract<BatchAiEvent, { type: 'done' }>): void {
    if (run.doneEmitted) return
    run.doneEmitted = true
    this.sink.emit(ev)
  }

  private emitHost(run: RunState, host: BatchAiHostResult): void {
    if (run.doneEmitted) return
    this.sink.emit({ type: 'host', requestId: run.requestId, host })
  }

  private hostsSnapshot(run: RunState, cancelUnfinished?: 'cancelled'): BatchAiHostResult[] {
    return run.hosts.map((h) => {
      const existing = run.results.get(h.connectionId)
      if (!existing) {
        return {
          connectionId: h.connectionId,
          name: h.name,
          address: h.address,
          status: cancelUnfinished ?? 'pending',
          durationMs: 0,
          steps: []
        }
      }
      if (
        cancelUnfinished &&
        existing.status !== 'ok' &&
        existing.status !== 'failed' &&
        existing.status !== 'cancelled'
      ) {
        return { ...existing, status: 'cancelled', error: '已取消' }
      }
      return existing
    })
  }

  private throwIfAborted(run: RunState): void {
    if (run.abort || run.doneEmitted) throw new BatchAiAbortError()
  }

  private async runPlan(run: RunState): Promise<void> {
    try {
      const messages = batchAiPlanPrompt({
        text: run.text,
        hostCount: run.hosts.length,
        maxSteps: BATCH_AI_MAX_STEPS
      })
      const content = await this.requestModel(run, messages)
      this.throwIfAborted(run)
      const parsed = parseBatchPlan(content)
      if (!parsed.ok) throw new Error(parsed.error)
      const settings = await this.deps.settings.get()
      const policy = evaluateBatchPlan(
        parsed.steps,
        settings.commandApprovalMode,
        settings.commandAllowlist
      )
      if (!policy.ok) throw new Error(policy.error)
      run.summary = parsed.summary
      run.planSteps = policy.steps
      run.highRisk = policy.highRisk
      run.phase = 'plan'
      this.sink.emit({
        type: 'plan',
        requestId: run.requestId,
        summary: run.summary,
        steps: run.planSteps,
        hosts: run.hosts,
        concurrency: run.concurrency,
        highRisk: run.highRisk
      })
      const approved = await new Promise<boolean>((resolve) => {
        run.pendingApprove = resolve
      })
      this.throwIfAborted(run)
      if (!approved) {
        run.phase = 'done'
        this.finish(run, {
          type: 'done',
          requestId: run.requestId,
          hosts: this.hostsSnapshot(run),
          cancelled: true
        })
        return
      }
      run.phase = 'running'
      for (const host of run.hosts) {
        run.results.set(host.connectionId, {
          connectionId: host.connectionId,
          name: host.name,
          address: host.address,
          status: 'pending',
          durationMs: 0,
          steps: []
        })
        this.emitHost(run, run.results.get(host.connectionId)!)
      }
      await this.executeHosts(run, run.hosts)
      this.throwIfAborted(run)
      run.phase = 'done'
      this.finish(run, {
        type: 'done',
        requestId: run.requestId,
        hosts: this.hostsSnapshot(run)
      })
    } catch (err) {
      if (run.abort) {
        if (run.abort.kind === 'timeout') {
          run.phase = 'done'
          this.finish(run, {
            type: 'done',
            requestId: run.requestId,
            hosts: this.hostsSnapshot(run),
            error: run.abort.message ?? '任务已中断'
          })
        }
        return
      }
      run.phase = 'done'
      this.finish(run, {
        type: 'done',
        requestId: run.requestId,
        hosts: [],
        error: errorMessage(err)
      })
    }
  }

  private async requestModel(
    run: RunState,
    messages: ReturnType<typeof batchAiPlanPrompt>
  ): Promise<string> {
    const timer = setTimeout(() => {
      this.abortRun(run, { kind: 'timeout' })
    }, MODEL_TIMEOUT_MS)
    try {
      const base = run.config.baseUrl.replace(/\/+$/, '')
      const res = await fetch(`${base}/chat/completions`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${run.config.apiKey}`
        },
        body: JSON.stringify({
          model: run.config.model,
          messages,
          stream: true,
          temperature: 0.2
        }),
        signal: run.controller.signal
      })
      if (!res.ok) {
        const text = await res.text().catch(() => '')
        throw new Error(
          `模型服务返回 ${res.status}${text ? `：${text.slice(0, MAX_ERROR_BODY)}` : ''}`
        )
      }
      if (!res.body) throw new Error('模型响应为空')
      const reader = res.body.getReader()
      const decoder = new TextDecoder()
      const parser = new AgentSseParser()
      let doneMarker = false
      try {
        while (true) {
          const { done, value } = await reader.read()
          if (done) break
          const parsed = parser.push(decoder.decode(value, { stream: true }))
          if (parsed.done) {
            doneMarker = true
            break
          }
        }
        if (!doneMarker) parser.flush()
        return parser.result().content
      } finally {
        if (run.abort || doneMarker) await reader.cancel().catch(() => {})
      }
    } catch (err) {
      if (run.abort) throw new BatchAiAbortError()
      throw err
    } finally {
      clearTimeout(timer)
    }
  }

  private async executeHosts(run: RunState, hosts: BatchAiHostMeta[]): Promise<void> {
    let next = 0
    const workerCount = Math.max(1, Math.min(run.concurrency, hosts.length))
    const worker = async (): Promise<void> => {
      while (true) {
        const index = next
        next += 1
        if (index >= hosts.length) return
        if (run.abort || run.doneEmitted) return
        await this.runHost(run, hosts[index])
      }
    }
    await Promise.all(Array.from({ length: workerCount }, () => worker()))
  }

  private async runHost(run: RunState, host: BatchAiHostMeta): Promise<void> {
    const startedAt = Date.now()
    const result: BatchAiHostResult = {
      connectionId: host.connectionId,
      name: host.name,
      address: host.address,
      status: 'running',
      durationMs: 0,
      steps: []
    }
    if (run.abort || run.doneEmitted) return
    run.results.set(host.connectionId, result)
    this.emitHost(run, { ...result, steps: [] })
    for (let i = 0; i < run.planSteps.length; i++) {
      if (run.abort || run.doneEmitted) return
      const planStep = run.planSteps[i]
      const stepStarted = Date.now()
      try {
        const execResult = await this.deps.exec(
          host.connectionId,
          planStep.command,
          AGENT_EXEC_TIMEOUT_MS
        )
        if (run.abort || run.doneEmitted) return
        const step: BatchAiStepResult = {
          command: planStep.command,
          purpose: planStep.purpose,
          status: execResult.exitCode === 0 ? 'ok' : 'failed',
          exitCode: execResult.exitCode,
          durationMs: execResult.durationMs ?? Date.now() - stepStarted,
          output: formatStepOutput(execResult)
        }
        result.steps.push(step)
        if (execResult.exitCode !== 0) {
          result.status = 'failed'
          result.error = `第 ${i + 1} 步失败（退出码 ${execResult.exitCode}）`
          break
        }
      } catch (err) {
        if (run.abort || run.doneEmitted) return
        result.steps.push({
          command: planStep.command,
          purpose: planStep.purpose,
          status: 'failed',
          exitCode: null,
          durationMs: Date.now() - stepStarted,
          output: '',
          error: errorMessage(err)
        })
        result.status = 'failed'
        result.error = errorMessage(err)
        break
      }
    }
    if (run.abort || run.doneEmitted) return
    if (result.status === 'running') result.status = 'ok'
    result.durationMs = Date.now() - startedAt
    run.results.set(host.connectionId, result)
    this.emitHost(run, result)
  }
}
