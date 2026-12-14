import { StringDecoder } from 'string_decoder'
import {
  RecordingAiEvent,
  RecordingAiStartRequest,
  RecordingData,
  RecordingEvent
} from '@shared/types'
import { stripAnsi } from '../recording/sessionRecorder'
import { ConnectionStore } from '../store/connectionStore'
import { CredentialVault } from '../store/credentialVault'
import { SettingsStore } from '../store/settingsStore'
import { AgentSseParser, MODEL_TIMEOUT_MS } from './agentService'
import { resolveModelConfig, ResolvedModelConfig } from './modelConfig'
import { recordingSummaryMessages } from './prompts'

export const RECORDING_CONTEXT_MAX_CHARS = 60_000
const MAX_ERROR_BODY = 500

export interface RecordingSummaryDeps {
  settings: SettingsStore
  vault: CredentialVault
  connections: ConnectionStore
  recordings: { read(id: string): Promise<RecordingData | null> }
}

export interface RecordingSummaryEventSink {
  emit(ev: RecordingAiEvent): void
}

export interface ExtractedRecording {
  text: string
  truncated: boolean
  totalChars: number
}

/** 录制事件流 → 纯文本：跨块解码、去 ANSI、\r 归一并压缩空行；超限保留首尾。 */
export function extractRecordingText(
  events: RecordingEvent[],
  maxChars = RECORDING_CONTEXT_MAX_CHARS
): ExtractedRecording {
  const decoder = new StringDecoder('utf8')
  let raw = ''
  for (const event of events) raw += decoder.write(Buffer.from(event.d, 'base64'))
  raw += decoder.end()
  const text = stripAnsi(raw)
    .replace(/\r\n?/g, '\n')
    .replace(/[ \t]+\n/g, '\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim()
  if (text.length <= maxChars) return { text, truncated: false, totalChars: text.length }
  const headLen = Math.floor(maxChars / 3)
  const head = text.slice(0, headLen)
  const tail = maxChars > headLen ? text.slice(-(maxChars - headLen)) : ''
  const omitted = text.length - head.length - tail.length
  return {
    text: `${head}\n\n… [中间约 ${omitted} 字符已省略] …\n\n${tail}`,
    truncated: true,
    totalChars: text.length
  }
}

type AbortKind = 'cancel' | 'replaced' | 'timeout'

interface RunState {
  requestId: string
  recordingId: string
  controller: AbortController
  abort: { kind: AbortKind; message?: string } | null
  doneEmitted: boolean
}

class SummaryAbortError extends Error {}

function errorMessage(err: unknown): string {
  return err instanceof Error ? err.message : String(err)
}

/**
 * 会话 AI 摘要（B4）：只读取本地解密录制，不重放会话、不下发命令。
 * 流式增量广播给渲染层；同一录制重复发起时取消旧任务。
 */
export class RecordingSummaryService {
  private runs = new Map<string, RunState>()

  constructor(
    private readonly deps: RecordingSummaryDeps,
    private readonly sink: RecordingSummaryEventSink
  ) {}

  async start(request: RecordingAiStartRequest): Promise<void> {
    const recordingId = request.recordingId?.trim()
    if (!recordingId) throw new Error('缺少录制文件标识')
    const data = await this.deps.recordings.read(recordingId)
    if (!data) throw new Error('录制文件不存在或已损坏')
    const extracted = extractRecordingText(data.events)
    if (!extracted.text) throw new Error('录制中没有任何输出，无法生成摘要')
    const config = await resolveModelConfig(this.deps)
    for (const run of this.runs.values()) {
      if (run.recordingId === recordingId) this.abortRun(run, { kind: 'replaced' })
    }
    const meta = (await this.deps.connections.listConnections()).find(
      (c) => c.id === data.meta.connectionId
    )
    const last = data.events[data.events.length - 1]
    const messages = recordingSummaryMessages({
      connectionName: meta?.name,
      host: meta?.host,
      username: meta?.username,
      startedAt: data.meta.startedAt,
      durationMs: last ? last.t : 0,
      totalChars: extracted.totalChars,
      truncated: extracted.truncated,
      content: extracted.text
    })
    const run: RunState = {
      requestId: request.requestId,
      recordingId,
      controller: new AbortController(),
      abort: null,
      doneEmitted: false
    }
    this.runs.set(request.requestId, run)
    void this.runLoop(run, config, messages)
  }

  cancel(requestId: string): void {
    const run = this.runs.get(requestId)
    if (run) this.abortRun(run, { kind: 'cancel' })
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

  private finish(run: RunState, ev: Extract<RecordingAiEvent, { type: 'done' }>): void {
    if (run.doneEmitted) return
    run.doneEmitted = true
    this.sink.emit(ev)
  }

  private async runLoop(
    run: RunState,
    config: ResolvedModelConfig,
    messages: ReturnType<typeof recordingSummaryMessages>
  ): Promise<void> {
    try {
      const content = await this.requestModel(run, config, messages)
      if (run.abort) throw new SummaryAbortError()
      if (!content.trim()) throw new Error('模型没有返回内容，请重试')
      this.finish(run, { type: 'done', requestId: run.requestId })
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
    messages: ReturnType<typeof recordingSummaryMessages>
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
      if (run.abort) throw new SummaryAbortError()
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
