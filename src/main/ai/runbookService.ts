import {
  ConnectionMeta,
  RUNBOOK_MAX_RECORDINGS,
  RecordingData,
  RecordingSummary,
  RunbookDraft,
  RunbookEvent,
  RunbookParameter,
  RunbookStartRequest
} from '@shared/types'
import { parseSnippetPlaceholders } from '@shared/snippets'
import { ConnectionStore } from '../store/connectionStore'
import { CredentialVault } from '../store/credentialVault'
import { SettingsStore } from '../store/settingsStore'
import { AgentSseParser, MODEL_TIMEOUT_MS } from './agentService'
import { resolveModelConfig, ResolvedModelConfig } from './modelConfig'
import { runbookMessages, RunbookPromptInput, RunbookRecordingPromptInput } from './prompts'
import { extractRecordingText } from './recordingSummaryService'

export const RUNBOOK_CONTEXT_MAX_CHARS = 60_000
const RUNBOOK_MIN_PER_RECORDING_CHARS = 2_000
const RUNBOOK_INSTRUCTION_MAX_CHARS = 2_000
const RUNBOOK_COMMAND_MAX_CHARS = 20_000
const RUNBOOK_SCRIPT_MAX_CHARS = 50_000
const RUNBOOK_MAX_PARAMETERS = 20
const MAX_ERROR_BODY = 500
const PARAM_NAME = /^[A-Za-z_][A-Za-z0-9_]*$/

export interface RunbookDeps {
  settings: SettingsStore
  vault: CredentialVault
  connections: ConnectionStore
  recordings: {
    list(): Promise<RecordingSummary[]>
    read(id: string): Promise<RecordingData | null>
  }
}

export interface RunbookEventSink {
  emit(ev: RunbookEvent): void
}

export interface RunbookServiceOptions {
  now?: () => number
}

export interface ParsedRunbook {
  name: string
  description: string
  command: string
  script: string
  parameters: RunbookParameter[]
}

function errorMessage(err: unknown): string {
  return err instanceof Error ? err.message : String(err)
}

function asTrimmedString(value: unknown): string {
  return typeof value === 'string' ? value.trim() : ''
}

function extractJsonText(raw: string): string {
  const jsonFence = raw.match(/```json\s*([\s\S]*?)```/i)
  if (jsonFence && jsonFence[1].trim()) return jsonFence[1].trim()
  const fence = raw.match(/```(?:\w+)?\s*([\s\S]*?)```/)
  if (fence && fence[1].trim().startsWith('{')) return fence[1].trim()
  const start = raw.indexOf('{')
  const end = raw.lastIndexOf('}')
  if (start !== -1 && end > start) return raw.slice(start, end + 1)
  return raw.trim()
}

function normalizeCommand(raw: unknown): string {
  return asTrimmedString(raw)
    .replace(/\$\{([A-Za-z_][A-Za-z0-9_]*)\}/g, '{$1}')
    .replace(/\\\r?\n\s*/g, ' ')
    .replace(/\r?\n+/g, ' && ')
    .replace(/\s+/g, ' ')
    .trim()
}

function escapeDoubleQuoted(value: string): string {
  return value.replace(/[\\"`$]/g, (ch) => `\\${ch}`)
}

/** 模型未给出脚本时，按命令模板与参数顺序生成可运行的 bash 兜底脚本。 */
export function buildRunbookScript(command: string, parameters: RunbookParameter[]): string {
  const lines = ['#!/usr/bin/env bash', 'set -euo pipefail']
  parameters.forEach((param, index) => {
    const pos = index + 1
    const fallback = param.defaultValue ? escapeDoubleQuoted(param.defaultValue) : null
    const ref =
      fallback !== null
        ? '"${' + pos + ':-' + fallback + '}"'
        : '"${' + pos + ':?missing parameter ' + param.name + '}"'
    lines.push(`${param.name}=${ref}`)
  })
  let body = command
  for (const param of parameters) {
    body = body.split('{' + param.name + '}').join('"${' + param.name + '}"')
  }
  lines.push(body)
  return `${lines.join('\n')}\n`
}

/** 解析并校验模型返回的 Runbook JSON；非法内容抛出可读错误。 */
export function parseRunbookResponse(raw: string): ParsedRunbook {
  let parsed: unknown
  try {
    parsed = JSON.parse(extractJsonText(raw))
  } catch {
    throw new Error('模型返回的 Runbook 不是有效 JSON')
  }
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
    throw new Error('模型返回的 Runbook 格式不正确')
  }
  const data = parsed as Record<string, unknown>
  const name = asTrimmedString(data.name).slice(0, 120)
  if (!name) throw new Error('模型返回的 Runbook 缺少名称')
  const description = asTrimmedString(data.description).slice(0, 1000)
  const command = normalizeCommand(data.command)
  if (!command) throw new Error('模型返回的 Runbook 缺少命令模板')
  if (command.length > RUNBOOK_COMMAND_MAX_CHARS) throw new Error('模型返回的命令模板过长')

  const parameters: RunbookParameter[] = []
  const seen = new Set<string>()
  const rawParams = Array.isArray(data.parameters) ? data.parameters : []
  for (const item of rawParams) {
    if (parameters.length >= RUNBOOK_MAX_PARAMETERS) break
    if (typeof item === 'string') {
      const pname = item.trim()
      if (!PARAM_NAME.test(pname) || seen.has(pname)) continue
      seen.add(pname)
      parameters.push({ name: pname, description: '' })
      continue
    }
    if (!item || typeof item !== 'object') continue
    const rec = item as Record<string, unknown>
    const pname = asTrimmedString(rec.name)
    if (!PARAM_NAME.test(pname) || seen.has(pname)) continue
    seen.add(pname)
    const paramDescription = asTrimmedString(rec.description).slice(0, 200)
    const defaultValue = asTrimmedString(rec.defaultValue).slice(0, 200)
    parameters.push(
      defaultValue
        ? { name: pname, description: paramDescription, defaultValue }
        : { name: pname, description: paramDescription }
    )
  }
  for (const placeholder of parseSnippetPlaceholders(command)) {
    if (!PARAM_NAME.test(placeholder) || seen.has(placeholder)) continue
    if (parameters.length >= RUNBOOK_MAX_PARAMETERS) break
    seen.add(placeholder)
    parameters.push({ name: placeholder, description: '' })
  }

  let script = asTrimmedString(data.script)
  if (!script) script = buildRunbookScript(command, parameters)
  if (!script.startsWith('#!')) script = `#!/usr/bin/env bash\n${script}`
  script = `${script.trimEnd()}\n`
  if (script.length > RUNBOOK_SCRIPT_MAX_CHARS) throw new Error('模型返回的脚本过长')

  return { name, description, command, script, parameters }
}

type AbortKind = 'cancel' | 'replaced' | 'timeout'

interface RunState {
  requestId: string
  controller: AbortController
  abort: { kind: AbortKind; message?: string } | null
  doneEmitted: boolean
}

interface RunbookMeta {
  recordingCount: number
  truncated: boolean
  totalChars: number
}

class RunbookAbortError extends Error {}

/**
 * Runbook 自动生成（C3）：读取多条本地录制，由模型提炼重复操作序列，
 * 输出带参数模板的命令与 shell 脚本。不重放会话、不执行任何命令。
 */
export class RunbookService {
  private runs = new Map<string, RunState>()
  private readonly now: () => number

  constructor(
    private readonly deps: RunbookDeps,
    private readonly sink: RunbookEventSink,
    options: RunbookServiceOptions = {}
  ) {
    this.now = options.now ?? (() => Date.now())
  }

  async start(request: RunbookStartRequest): Promise<void> {
    const requestId = request.requestId?.trim()
    if (!requestId) throw new Error('缺少请求标识')
    const instruction = request.instruction?.trim() ?? ''
    if (!instruction) throw new Error('请输入要沉淀的操作描述')
    if (instruction.length > RUNBOOK_INSTRUCTION_MAX_CHARS) throw new Error('操作描述过长')

    const selected = await this.selectRecordings(request)
    if (selected.length === 0) throw new Error('所选范围内没有会话录制')
    const config = await resolveModelConfig(this.deps)
    const prepared = await this.prepareContext(selected, instruction, request)
    if (!prepared) throw new Error('所选录制中没有可用的输出内容')

    const previous = this.runs.get(requestId)
    if (previous) this.abortRun(previous, { kind: 'replaced' })
    const run: RunState = {
      requestId,
      controller: new AbortController(),
      abort: null,
      doneEmitted: false
    }
    this.runs.set(requestId, run)
    void this.runLoop(run, config, runbookMessages(prepared.prompt), {
      recordingCount: prepared.prompt.recordingCount,
      truncated: prepared.prompt.truncated,
      totalChars: prepared.prompt.totalChars
    })
  }

  cancel(requestId: string): void {
    const run = this.runs.get(requestId)
    if (run) this.abortRun(run, { kind: 'cancel' })
  }

  private resolveSinceDays(request: RunbookStartRequest): number {
    const raw =
      typeof request.sinceDays === 'number' && Number.isFinite(request.sinceDays)
        ? request.sinceDays
        : 7
    return Math.min(365, Math.max(0, Math.floor(raw)))
  }

  private async selectRecordings(request: RunbookStartRequest): Promise<RecordingSummary[]> {
    const summaries = await this.deps.recordings.list()
    let selected: RecordingSummary[]
    if (Array.isArray(request.recordingIds) && request.recordingIds.length > 0) {
      const ids = new Set(request.recordingIds)
      selected = summaries.filter((summary) => ids.has(summary.id))
    } else {
      const days = this.resolveSinceDays(request)
      const cutoff = days > 0 ? this.now() - days * 86_400_000 : null
      selected =
        cutoff === null ? summaries : summaries.filter((summary) => summary.startedAt >= cutoff)
    }
    return selected.sort((a, b) => b.startedAt - a.startedAt).slice(0, RUNBOOK_MAX_RECORDINGS)
  }

  private async prepareContext(
    selected: RecordingSummary[],
    instruction: string,
    request: RunbookStartRequest
  ): Promise<{ prompt: RunbookPromptInput } | null> {
    const chronological = [...selected].sort((a, b) => a.startedAt - b.startedAt)
    let connectionMap = new Map<string, ConnectionMeta>()
    try {
      const connections = await this.deps.connections.listConnections()
      connectionMap = new Map(connections.map((c) => [c.id, c]))
    } catch {
      // 连接元数据仅用于提示词说明，读取失败不阻断生成
    }

    const hasExplicitIds = Array.isArray(request.recordingIds) && request.recordingIds.length > 0
    const days = this.resolveSinceDays(request)
    const scopeLabel = hasExplicitIds ? '指定录制' : days > 0 ? `最近 ${days} 天` : '全部录制'
    const perBudget = Math.max(
      RUNBOOK_MIN_PER_RECORDING_CHARS,
      Math.floor(RUNBOOK_CONTEXT_MAX_CHARS / Math.max(1, chronological.length))
    )

    const recordings: RunbookRecordingPromptInput[] = []
    let totalChars = 0
    let truncated = false
    for (const summary of chronological) {
      const data = await this.deps.recordings.read(summary.id)
      if (!data) continue
      const extracted = extractRecordingText(data.events, perBudget)
      if (!extracted.text) continue
      const meta = connectionMap.get(summary.connectionId)
      const target = meta ? [meta.username, meta.host].filter(Boolean).join('@') : ''
      const label = [meta?.name ?? summary.connectionId, target ? `(${target})` : '']
        .filter(Boolean)
        .join(' ')
      recordings.push({
        label,
        startedAt: summary.startedAt,
        durationMs: summary.durationMs,
        totalChars: extracted.totalChars,
        truncated: extracted.truncated,
        content: extracted.text
      })
      totalChars += extracted.totalChars
      if (extracted.truncated) truncated = true
    }
    if (recordings.length === 0) return null
    return {
      prompt: {
        instruction,
        scopeLabel,
        recordingCount: recordings.length,
        totalChars,
        truncated,
        recordings
      }
    }
  }

  private abortRun(run: RunState, abort: { kind: AbortKind; message?: string }): void {
    if (run.abort) return
    run.abort = abort
    run.controller.abort()
    if (abort.kind === 'cancel' || abort.kind === 'replaced') {
      this.finish(run, { type: 'done', requestId: run.requestId, cancelled: true })
    } else {
      this.finish(run, {
        type: 'done',
        requestId: run.requestId,
        error: abort.message ?? '任务已中断'
      })
    }
  }

  private finish(run: RunState, ev: Extract<RunbookEvent, { type: 'done' }>): void {
    if (run.doneEmitted) return
    run.doneEmitted = true
    this.sink.emit(ev)
  }

  private async runLoop(
    run: RunState,
    config: ResolvedModelConfig,
    messages: ReturnType<typeof runbookMessages>,
    meta: RunbookMeta
  ): Promise<void> {
    try {
      const content = await this.requestModel(run, config, messages)
      if (run.abort) throw new RunbookAbortError()
      if (!content.trim()) throw new Error('模型没有返回内容，请重试')
      let parsed: ParsedRunbook
      try {
        parsed = parseRunbookResponse(content)
      } catch (err) {
        throw new Error(`Runbook 解析失败：${errorMessage(err)}`)
      }
      const runbook: RunbookDraft = { ...parsed, ...meta }
      this.finish(run, { type: 'done', requestId: run.requestId, runbook })
    } catch (err) {
      if (run.abort) {
        if (run.abort.kind === 'cancel' || run.abort.kind === 'replaced') {
          this.finish(run, { type: 'done', requestId: run.requestId, cancelled: true })
        } else {
          this.finish(run, { type: 'done', requestId: run.requestId, error: run.abort.message })
        }
      } else {
        this.finish(run, { type: 'done', requestId: run.requestId, error: errorMessage(err) })
      }
    } finally {
      this.runs.delete(run.requestId)
    }
  }

  private async requestModel(
    run: RunState,
    config: ResolvedModelConfig,
    messages: ReturnType<typeof runbookMessages>
  ): Promise<string> {
    const timer = setTimeout(() => {
      this.abortRun(run, {
        kind: 'timeout',
        message: `模型响应超时（${MODEL_TIMEOUT_MS / 1000} 秒）`
      })
    }, MODEL_TIMEOUT_MS)
    try {
      const base = config.baseUrl.replace(/\/+$/, '')
      const res = await fetch(`${base}/chat/completions`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${config.apiKey}`
        },
        body: JSON.stringify({
          model: config.model,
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
      return await this.consume(res, run)
    } catch (err) {
      if (run.abort) throw new RunbookAbortError()
      throw err
    } finally {
      clearTimeout(timer)
    }
  }

  private async consume(res: Response, run: RunState): Promise<string> {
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
        for (const delta of parsed.deltas) {
          this.sink.emit({ type: 'delta', requestId: run.requestId, delta })
        }
        if (parsed.done) {
          doneMarker = true
          break
        }
      }
      if (!doneMarker) {
        for (const delta of parser.flush()) {
          this.sink.emit({ type: 'delta', requestId: run.requestId, delta })
        }
      }
      return parser.result().content
    } finally {
      if (run.abort || doneMarker) await reader.cancel().catch(() => {})
    }
  }
}
