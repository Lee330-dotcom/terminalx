import { promises as fs } from 'fs'
import { isAbsolute, posix } from 'path'
import {
  CommandAllowlistEntry,
  CommandApprovalMode,
  CommandRiskLevel,
  ExecCommandResult,
  SftpAiEvent,
  SftpAiPlanStep,
  SftpAiStartRequest,
  SftpAiStepInfo,
  SftpAiToolName
} from '@shared/types'
import { ConnectionStore } from '../store/connectionStore'
import { CredentialVault } from '../store/credentialVault'
import { SettingsStore } from '../store/settingsStore'
import { truncateExecOutput } from '../mcp/mcpService'
import { formatBytes, SftpService } from '../ssh/sftpService'
import {
  AGENT_EXEC_TIMEOUT_MS,
  AgentMessage,
  AgentSseParser,
  AgentToolCall,
  AgentTurn,
  MODEL_TIMEOUT_MS
} from './agentService'
import { evaluateCommand, learnFromApproval, learnFromRejection } from './commandPolicy'
import { ResolvedModelConfig, resolveModelConfig } from './modelConfig'
import { sftpAiExecPrompt, sftpAiPlanPrompt } from './prompts'

export const SFTP_AI_MAX_STEPS = 6

const MAX_ERROR_BODY = 500
const MAX_LIST_ENTRIES_IN_CONTEXT = 200

/** 删除类命令：命中即强制人工确认，独立于全局审批档 */
export const DELETE_PATTERN = /(?:^|[;&|]\s*)(rm|unlink|rmdir|shred)\b|\s-delete\b/

const TOOL_NAMES: readonly SftpAiToolName[] = [
  'sftp_list',
  'sftp_upload',
  'sftp_download',
  'exec_command'
]

export interface SftpAgentDeps {
  settings: SettingsStore
  vault: CredentialVault
  connections: ConnectionStore
  sftp: SftpService
  exec(connectionId: string, command: string, timeoutMs: number): Promise<ExecCommandResult>
  /** 本地下载默认目录，供模型生成合法的本地绝对路径 */
  localDownloadDir(): string
}

export interface SftpAgentEventSink {
  emit(ev: SftpAiEvent): void
}

interface RunState {
  requestId: string
  connectionId: string
  cwd: string
  controller: AbortController
  abort: { kind: 'cancel' | 'replaced' | 'timeout'; message?: string } | null
  pending: Map<string, (approved: boolean) => void>
  doneEmitted: boolean
}

class SftpAgentAbortError extends Error {}

export type PlanParseResult =
  { ok: true; summary: string; steps: SftpAiPlanStep[] } | { ok: false; error: string }

/** 解析计划阶段输出：优先取 ```json 围栏块，容忍围栏外夹带说明文字。 */
export function parsePlan(raw: string): PlanParseResult {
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
  if (obj.steps.length > SFTP_AI_MAX_STEPS) {
    return { ok: false, error: `计划步骤超过 ${SFTP_AI_MAX_STEPS} 个上限，请换一种更精简的说法` }
  }
  const steps: SftpAiPlanStep[] = []
  for (const item of obj.steps) {
    if (!item || typeof item !== 'object') {
      return { ok: false, error: '计划步骤格式不正确，请重试' }
    }
    const step = item as Record<string, unknown>
    const tool = typeof step.tool === 'string' ? step.tool : ''
    if (!TOOL_NAMES.includes(tool as SftpAiToolName)) {
      return { ok: false, error: `计划包含不支持的工具：${tool || '未知'}，请重试` }
    }
    steps.push({
      tool: tool as SftpAiToolName,
      args: normalizeArgs(step.args),
      purpose: typeof step.purpose === 'string' ? step.purpose.trim() : ''
    })
  }
  return { ok: true, summary, steps }
}

export interface SftpExecGateDecision {
  /** reject 直接失败；confirm 需人工批准；auto 直接执行 */
  verdict: 'auto' | 'confirm' | 'reject'
  risk: CommandRiskLevel
  reason?: string
  /** 命中删除类模式（强制确认，不受审批档降级影响） */
  forced: boolean
  requiresApproval: boolean
}

/**
 * exec_command 的本地门控：命令策略判定之上叠加删除类强制确认。
 * full 档会把 confirm 降级为 auto，但删除类必须保持人工批准。
 */
export function decideExecGate(
  raw: string,
  mode: CommandApprovalMode,
  allowlist?: CommandAllowlistEntry[]
): SftpExecGateDecision {
  const decision = evaluateCommand(raw, mode, { allowlist })
  const forced = DELETE_PATTERN.test(raw)
  if (decision.verdict === 'reject') {
    return {
      verdict: 'reject',
      risk: decision.risk,
      reason: decision.reason,
      forced,
      requiresApproval: false
    }
  }
  if (forced) {
    return {
      verdict: 'confirm',
      risk: decision.risk,
      reason: '删除类命令需人工确认（独立于全局审批档）',
      forced,
      requiresApproval: true
    }
  }
  if (decision.verdict === 'confirm') {
    return {
      verdict: 'confirm',
      risk: decision.risk,
      reason: decision.reason,
      forced,
      requiresApproval: true
    }
  }
  return {
    verdict: 'auto',
    risk: decision.risk,
    reason: decision.learned ? decision.reason : undefined,
    forced,
    requiresApproval: false
  }
}

function normalizeArgs(input: unknown): Record<string, string> {
  const out: Record<string, string> = {}
  if (!input || typeof input !== 'object' || Array.isArray(input)) return out
  for (const [key, value] of Object.entries(input as Record<string, unknown>)) {
    if (typeof value === 'string') out[key] = value
    else if (typeof value === 'number' || typeof value === 'boolean') out[key] = String(value)
  }
  return out
}

function errorMessage(err: unknown): string {
  return err instanceof Error ? err.message : String(err)
}

function isRemoteAbsolute(path: string): boolean {
  return path.startsWith('/')
}

const SFTP_AI_TOOLS = [
  {
    type: 'function',
    function: {
      name: 'sftp_list',
      description: '列出远程目录内容。path 必须是远程绝对路径。',
      parameters: {
        type: 'object',
        properties: { path: { type: 'string', description: '远程绝对路径' } },
        required: ['path'],
        additionalProperties: false
      }
    }
  },
  {
    type: 'function',
    function: {
      name: 'sftp_upload',
      description: '把本地文件上传到远程。两个参数都必须是绝对路径；目标已存在时需人工确认覆盖。',
      parameters: {
        type: 'object',
        properties: {
          local_path: { type: 'string', description: '本地绝对路径' },
          remote_path: { type: 'string', description: '远程绝对路径' }
        },
        required: ['local_path', 'remote_path'],
        additionalProperties: false
      }
    }
  },
  {
    type: 'function',
    function: {
      name: 'sftp_download',
      description:
        '把远程文件下载到本地。两个参数都必须是绝对路径；本地目标已存在时需人工确认覆盖。',
      parameters: {
        type: 'object',
        properties: {
          remote_path: { type: 'string', description: '远程绝对路径' },
          local_path: { type: 'string', description: '本地绝对路径' }
        },
        required: ['remote_path', 'local_path'],
        additionalProperties: false
      }
    }
  },
  {
    type: 'function',
    function: {
      name: 'exec_command',
      description:
        '在连接的独立 exec 通道执行一条单行命令并返回输出。删除类命令与需要确认的命令会先请用户批准。',
      parameters: {
        type: 'object',
        properties: {
          command: { type: 'string', description: '要执行的单行 shell 命令' },
          purpose: { type: 'string', description: '一句话说明执行目的' }
        },
        required: ['command', 'purpose'],
        additionalProperties: false
      }
    }
  }
] as const

/**
 * SFTP 自然语言助理：计划先行（无工具）→ 用户确认 → 工具循环（≤6 步）→ 总结。
 * 不绑定终端会话；执行复用独立 SFTP 服务与 exec 通道，不向用户终端注入内容。
 */
export class SftpAgentService {
  private runs = new Map<string, RunState>()
  private connectionRuns = new Map<string, string>()

  constructor(
    private readonly deps: SftpAgentDeps,
    private readonly sink: SftpAgentEventSink
  ) {}

  async start(request: SftpAiStartRequest): Promise<void> {
    const text = request.text.trim()
    if (!text) throw new Error('请输入要处理的文件任务')
    const config = await resolveModelConfig(this.deps)
    const meta = (await this.deps.connections.listConnections()).find(
      (c) => c.id === request.connectionId
    )
    if (!meta) throw new Error('连接不存在，请刷新后重试')
    this.abortConnectionRun(request.connectionId, { kind: 'replaced' })
    const run: RunState = {
      requestId: request.requestId,
      connectionId: request.connectionId,
      cwd: request.cwd?.trim() || '/',
      controller: new AbortController(),
      abort: null,
      pending: new Map(),
      doneEmitted: false
    }
    this.runs.set(request.requestId, run)
    this.connectionRuns.set(request.connectionId, request.requestId)
    void this.runLoop(run, config, meta, text)
  }

  approve(requestId: string, callId: string, approved: boolean): void {
    this.runs.get(requestId)?.pending.get(callId)?.(approved === true)
  }

  cancel(requestId: string): void {
    const run = this.runs.get(requestId)
    if (run) this.abortRun(run, { kind: 'cancel' })
  }

  private abortConnectionRun(
    connectionId: string,
    abort: { kind: 'cancel' | 'replaced' | 'timeout'; message?: string }
  ): void {
    for (const run of this.runs.values()) {
      if (run.connectionId === connectionId) this.abortRun(run, abort)
    }
  }

  private abortRun(
    run: RunState,
    abort: { kind: 'cancel' | 'replaced' | 'timeout'; message?: string }
  ): void {
    if (run.abort) return
    run.abort = abort
    run.controller.abort()
    for (const [callId, resolve] of run.pending) {
      run.pending.delete(callId)
      resolve(false)
    }
    // 传输与 exec 无法中途打断，先立即结束界面上的任务，迟到结果会被忽略
    if (abort.kind === 'timeout') {
      this.finish(run, {
        type: 'done',
        requestId: run.requestId,
        error: abort.message ?? '任务已中断'
      })
    } else {
      this.finish(run, { type: 'done', requestId: run.requestId, cancelled: true })
    }
  }

  private finish(run: RunState, ev: Extract<SftpAiEvent, { type: 'done' }>): void {
    if (run.doneEmitted) return
    run.doneEmitted = true
    this.sink.emit(ev)
  }

  private throwIfAborted(run: RunState): void {
    if (run.abort) throw new SftpAgentAbortError()
  }

  private async runLoop(
    run: RunState,
    config: ResolvedModelConfig,
    meta: { name: string; host: string; username: string },
    text: string
  ): Promise<void> {
    try {
      const promptInput = {
        connectionName: meta.name,
        host: meta.host,
        username: meta.username,
        cwd: run.cwd,
        downloadsDir: this.deps.localDownloadDir(),
        maxSteps: SFTP_AI_MAX_STEPS
      }
      // ---- 计划阶段：模型不持有工具 ----
      const planMessages: AgentMessage[] = [
        { role: 'system', content: sftpAiPlanPrompt(promptInput) },
        { role: 'user', content: text }
      ]
      const planTurn = await this.requestModel(run, config, planMessages, false)
      this.throwIfAborted(run)
      const parsed = parsePlan(planTurn.content)
      if (!parsed.ok) throw new Error(parsed.error)
      this.sink.emit({
        type: 'plan',
        requestId: run.requestId,
        summary: parsed.summary,
        steps: parsed.steps
      })
      const approved = await this.waitForApproval(run, 'plan')
      this.throwIfAborted(run)
      if (!approved) {
        this.finish(run, { type: 'done', requestId: run.requestId, cancelled: true })
        return
      }
      // ---- 执行阶段：工具循环 ----
      const history: AgentMessage[] = [
        { role: 'system', content: sftpAiExecPrompt(promptInput) },
        { role: 'user', content: text },
        { role: 'assistant', content: planTurn.content }
      ]
      let steps = 0
      let limitAnnounced = false
      while (true) {
        this.throwIfAborted(run)
        const toolsEnabled = steps < SFTP_AI_MAX_STEPS
        const turn = await this.requestModel(run, config, history, toolsEnabled)
        this.throwIfAborted(run)
        history.push({
          role: 'assistant',
          content: turn.content || null,
          ...(turn.toolCalls.length > 0 ? { tool_calls: turn.toolCalls } : {})
        })
        if (turn.toolCalls.length === 0) {
          if (!turn.content.trim()) {
            throw new Error(
              turn.finishReason === 'length' ? '模型输出被截断，请重试' : '模型没有返回总结内容'
            )
          }
          break
        }
        for (const call of turn.toolCalls) {
          this.throwIfAborted(run)
          if (!toolsEnabled || steps >= SFTP_AI_MAX_STEPS) {
            const reason = `已达到本次任务 ${SFTP_AI_MAX_STEPS} 次步骤上限，未执行`
            this.emitStep(run, call.id, {
              tool: call.function.name,
              label: this.labelForCall(call),
              purpose: '',
              status: 'failed',
              reason
            })
            history.push({ role: 'tool', tool_call_id: call.id, content: `${reason}。` })
            continue
          }
          steps++
          await this.handleToolCall(run, call, history)
        }
        if (!toolsEnabled) break
        if (steps >= SFTP_AI_MAX_STEPS && !limitAnnounced) {
          limitAnnounced = true
          history.push({
            role: 'user',
            content: `[系统] 已达到本次任务最多 ${SFTP_AI_MAX_STEPS} 次工具执行上限。不要再调用工具，请基于已有结果给出总结，并说明还需要用户处理的内容。`
          })
        }
      }
      this.finish(run, { type: 'done', requestId: run.requestId })
    } catch (err) {
      if (err instanceof SftpAgentAbortError) {
        const abort = run.abort
        if (abort?.kind === 'timeout') {
          this.finish(run, { type: 'done', requestId: run.requestId, error: abort.message })
        } else {
          this.finish(run, { type: 'done', requestId: run.requestId, cancelled: true })
        }
      } else {
        this.finish(run, { type: 'done', requestId: run.requestId, error: errorMessage(err) })
      }
    } finally {
      for (const resolve of run.pending.values()) resolve(false)
      run.pending.clear()
      this.runs.delete(run.requestId)
      if (this.connectionRuns.get(run.connectionId) === run.requestId) {
        this.connectionRuns.delete(run.connectionId)
      }
    }
  }

  private emitStep(run: RunState, callId: string, info: Omit<SftpAiStepInfo, 'callId'>): void {
    this.sink.emit({ type: 'step', requestId: run.requestId, callId, ...info })
  }

  private labelForCall(call: AgentToolCall): string {
    const args = normalizeArgs(safeJson(call.function.arguments))
    switch (call.function.name) {
      case 'sftp_list':
        return `列出 ${args.path ?? ''}`.trim()
      case 'sftp_upload':
        return `上传 ${args.local_path ?? ''} → ${args.remote_path ?? ''}`.trim()
      case 'sftp_download':
        return `下载 ${args.remote_path ?? ''} → ${args.local_path ?? ''}`.trim()
      case 'exec_command':
        return `执行命令 ${args.command ?? ''}`.trim()
      default:
        return call.function.name || '未知操作'
    }
  }

  private async handleToolCall(
    run: RunState,
    call: AgentToolCall,
    history: AgentMessage[]
  ): Promise<void> {
    const name = call.function.name
    const args = normalizeArgs(safeJson(call.function.arguments))
    const purpose = (args.purpose ?? '').trim() || '未说明目的'
    const label = this.labelForCall(call)
    if (!TOOL_NAMES.includes(name as SftpAiToolName)) {
      const reason = `不支持的工具：${name || '未知'}`
      this.emitStep(run, call.id, {
        tool: name || '未知',
        label,
        purpose,
        status: 'failed',
        reason
      })
      history.push({
        role: 'tool',
        tool_call_id: call.id,
        content: `未执行：${reason}。可用工具：sftp_list / sftp_upload / sftp_download / exec_command。`
      })
      return
    }
    switch (name) {
      case 'sftp_list':
        await this.runList(run, call, args, purpose, label, history)
        break
      case 'sftp_upload':
        await this.runUpload(run, call, args, purpose, label, history)
        break
      case 'sftp_download':
        await this.runDownload(run, call, args, purpose, label, history)
        break
      case 'exec_command':
        await this.runExec(run, call, args, purpose, label, history)
        break
    }
  }

  private failStep(
    run: RunState,
    callId: string,
    base: { tool: string; label: string; purpose: string },
    reason: string,
    history: AgentMessage[],
    risk?: CommandRiskLevel
  ): void {
    this.emitStep(run, callId, { ...base, status: 'failed', reason, risk })
    history.push({ role: 'tool', tool_call_id: callId, content: `未执行：${reason}` })
  }

  /** 需要人工批准时挂起；拒绝则标记 rejected 并让模型继续总结。 */
  private async gateApproval(
    run: RunState,
    callId: string,
    base: { tool: string; label: string; purpose: string },
    requiresApproval: boolean,
    reason: string | undefined,
    risk: CommandRiskLevel | undefined,
    history: AgentMessage[]
  ): Promise<boolean> {
    this.emitStep(run, callId, {
      ...base,
      status: 'pending',
      requiresApproval,
      reason,
      risk
    })
    if (!requiresApproval) {
      this.emitStep(run, callId, { ...base, status: 'running', risk })
      return true
    }
    const approved = await this.waitForApproval(run, callId)
    this.throwIfAborted(run)
    if (!approved) {
      this.emitStep(run, callId, { ...base, status: 'rejected', reason, risk })
      history.push({
        role: 'tool',
        tool_call_id: callId,
        content: '用户拒绝执行该步骤。不要重复提交；请说明原因并基于已完成的部分给出总结。'
      })
      return false
    }
    this.emitStep(run, callId, { ...base, status: 'running', risk })
    return true
  }

  private async runList(
    run: RunState,
    call: AgentToolCall,
    args: Record<string, string>,
    purpose: string,
    label: string,
    history: AgentMessage[]
  ): Promise<void> {
    const base = { tool: 'sftp_list', label, purpose }
    const path = (args.path ?? '').trim()
    if (!isRemoteAbsolute(path)) {
      this.failStep(run, call.id, base, 'path 必须是远程绝对路径（以 / 开头）', history)
      return
    }
    if (!(await this.gateApproval(run, call.id, base, false, undefined, undefined, history))) return
    try {
      const result = await this.deps.sftp.list(run.connectionId, path)
      this.throwIfAborted(run)
      const entries = result.entries.slice(0, MAX_LIST_ENTRIES_IN_CONTEXT).map((e) => ({
        name: e.name,
        dir: e.isDirectory,
        size: e.size,
        mtime: e.mtime
      }))
      const detail = `${result.entries.length} 项`
      this.emitStep(run, call.id, { ...base, status: 'ok', detail })
      history.push({
        role: 'tool',
        tool_call_id: call.id,
        content:
          JSON.stringify({
            path: result.path,
            entries,
            truncated: result.entries.length > entries.length
          }) + (result.entries.length > entries.length ? '\n(条目过多，已截断)' : '')
      })
    } catch (err) {
      this.throwIfAborted(run)
      const message = errorMessage(err)
      this.emitStep(run, call.id, { ...base, status: 'failed', reason: message })
      history.push({ role: 'tool', tool_call_id: call.id, content: `列目录失败：${message}` })
    }
  }

  private async runUpload(
    run: RunState,
    call: AgentToolCall,
    args: Record<string, string>,
    purpose: string,
    label: string,
    history: AgentMessage[]
  ): Promise<void> {
    const base = { tool: 'sftp_upload', label, purpose }
    const localPath = (args.local_path ?? '').trim()
    const remotePath = (args.remote_path ?? '').trim()
    if (!isAbsolute(localPath)) {
      this.failStep(run, call.id, base, 'local_path 必须是本地绝对路径', history)
      return
    }
    if (!isRemoteAbsolute(remotePath)) {
      this.failStep(run, call.id, base, 'remote_path 必须是远程绝对路径（以 / 开头）', history)
      return
    }
    const overwrite = await this.remoteExists(run.connectionId, remotePath)
    const requiresApproval = overwrite
    const reason = overwrite ? '远程目标已存在，执行将覆盖该文件' : undefined
    if (
      !(await this.gateApproval(run, call.id, base, requiresApproval, reason, undefined, history))
    )
      return
    try {
      const result = await this.deps.sftp.uploadAndWait(run.connectionId, localPath, remotePath)
      this.throwIfAborted(run)
      if (result.ok) {
        this.emitStep(run, call.id, {
          ...base,
          status: 'ok',
          detail: `已上传 ${formatBytes(result.bytesTransferred)}`
        })
        history.push({
          role: 'tool',
          tool_call_id: call.id,
          content: JSON.stringify({
            ok: true,
            message: result.message,
            bytes: result.bytesTransferred
          })
        })
      } else {
        this.emitStep(run, call.id, { ...base, status: 'failed', reason: result.message })
        history.push({
          role: 'tool',
          tool_call_id: call.id,
          content: `上传失败：${result.message}`
        })
      }
    } catch (err) {
      this.throwIfAborted(run)
      const message = errorMessage(err)
      this.emitStep(run, call.id, { ...base, status: 'failed', reason: message })
      history.push({ role: 'tool', tool_call_id: call.id, content: `上传失败：${message}` })
    }
  }

  private async runDownload(
    run: RunState,
    call: AgentToolCall,
    args: Record<string, string>,
    purpose: string,
    label: string,
    history: AgentMessage[]
  ): Promise<void> {
    const base = { tool: 'sftp_download', label, purpose }
    const remotePath = (args.remote_path ?? '').trim()
    const localPath = (args.local_path ?? '').trim()
    if (!isRemoteAbsolute(remotePath)) {
      this.failStep(run, call.id, base, 'remote_path 必须是远程绝对路径（以 / 开头）', history)
      return
    }
    if (!isAbsolute(localPath)) {
      this.failStep(run, call.id, base, 'local_path 必须是本地绝对路径', history)
      return
    }
    const overwrite = await this.localExists(localPath)
    const requiresApproval = overwrite
    const reason = overwrite ? '本地目标已存在，执行将覆盖该文件' : undefined
    if (
      !(await this.gateApproval(run, call.id, base, requiresApproval, reason, undefined, history))
    )
      return
    try {
      const result = await this.deps.sftp.downloadAndWait(run.connectionId, remotePath, localPath)
      this.throwIfAborted(run)
      if (result.ok) {
        this.emitStep(run, call.id, {
          ...base,
          status: 'ok',
          detail: `已下载 ${formatBytes(result.bytesTransferred)}`
        })
        history.push({
          role: 'tool',
          tool_call_id: call.id,
          content: JSON.stringify({
            ok: true,
            message: result.message,
            bytes: result.bytesTransferred,
            local_path: localPath
          })
        })
      } else {
        this.emitStep(run, call.id, { ...base, status: 'failed', reason: result.message })
        history.push({
          role: 'tool',
          tool_call_id: call.id,
          content: `下载失败：${result.message}`
        })
      }
    } catch (err) {
      this.throwIfAborted(run)
      const message = errorMessage(err)
      this.emitStep(run, call.id, { ...base, status: 'failed', reason: message })
      history.push({ role: 'tool', tool_call_id: call.id, content: `下载失败：${message}` })
    }
  }

  private async runExec(
    run: RunState,
    call: AgentToolCall,
    args: Record<string, string>,
    purpose: string,
    label: string,
    history: AgentMessage[]
  ): Promise<void> {
    const base = { tool: 'exec_command', label, purpose }
    const command = (args.command ?? '').trim()
    if (!command) {
      this.failStep(run, call.id, base, '工具参数缺少 command', history)
      return
    }
    if (/[\r\n]/.test(command)) {
      this.failStep(run, call.id, base, '只支持单行命令', history)
      return
    }
    const settings = await this.deps.settings.get()
    const gate = decideExecGate(command, settings.commandApprovalMode, settings.commandAllowlist)
    if (gate.verdict === 'reject') {
      this.failStep(run, call.id, base, gate.reason ?? '本地策略拒绝执行', history, gate.risk)
      return
    }
    const approved = await this.gateApproval(
      run,
      call.id,
      base,
      gate.requiresApproval,
      gate.reason,
      gate.risk,
      history
    )
    if (!approved) {
      if (gate.requiresApproval) await learnFromRejection(this.deps.settings, command)
      return
    }
    if (gate.requiresApproval) await learnFromApproval(this.deps.settings, command)
    try {
      const raw = await this.deps.exec(run.connectionId, command, AGENT_EXEC_TIMEOUT_MS)
      this.throwIfAborted(run)
      const cut = truncateExecOutput(raw.stdout, raw.stderr)
      const ok = raw.exitCode === 0
      const combined = [cut.stdout, cut.stderr].filter((t) => t.length > 0).join('\n')
      this.emitStep(run, call.id, {
        ...base,
        status: ok ? 'ok' : 'failed',
        detail: `退出码 ${raw.exitCode ?? '-'}`,
        output: combined.length > 0 ? combined : undefined,
        reason: ok ? undefined : `命令退出码 ${raw.exitCode ?? '-'}`
      })
      history.push({
        role: 'tool',
        tool_call_id: call.id,
        content: JSON.stringify(
          {
            stdout: cut.stdout,
            stderr: cut.stderr,
            exit_code: raw.exitCode,
            truncated: cut.truncated,
            duration_ms: raw.durationMs
          },
          null,
          2
        )
      })
    } catch (err) {
      this.throwIfAborted(run)
      const message = errorMessage(err)
      this.emitStep(run, call.id, { ...base, status: 'failed', reason: message })
      history.push({ role: 'tool', tool_call_id: call.id, content: `命令执行失败：${message}` })
    }
  }

  private async remoteExists(connectionId: string, remotePath: string): Promise<boolean> {
    const parent = posix.dirname(remotePath)
    const name = posix.basename(remotePath)
    try {
      const result = await this.deps.sftp.list(connectionId, parent)
      return result.entries.some((entry) => entry.name === name)
    } catch {
      // 父目录不可读时不做覆盖判断，让真正的传输报错
      return false
    }
  }

  private async localExists(localPath: string): Promise<boolean> {
    try {
      await fs.access(localPath)
      return true
    } catch {
      return false
    }
  }

  private waitForApproval(run: RunState, callId: string): Promise<boolean> {
    if (run.abort) return Promise.resolve(false)
    return new Promise((resolve) => {
      const finish = (approved: boolean): void => {
        run.pending.delete(callId)
        resolve(approved)
      }
      run.pending.set(callId, finish)
      // abort 可能发生在首次检查与注册 resolver 之间，补一次检查
      if (run.abort) finish(false)
    })
  }

  private async requestModel(
    run: RunState,
    config: ResolvedModelConfig,
    messages: AgentMessage[],
    toolsEnabled: boolean
  ): Promise<AgentTurn> {
    const timer = setTimeout(() => {
      this.abortRun(run, {
        kind: 'timeout',
        message: `模型响应超时（${MODEL_TIMEOUT_MS / 1000} 秒）`
      })
    }, MODEL_TIMEOUT_MS)
    try {
      const base = config.baseUrl.replace(/\/+$/, '')
      const body: Record<string, unknown> = {
        model: config.model,
        messages,
        stream: true,
        temperature: 0.2
      }
      if (toolsEnabled) {
        body.tools = SFTP_AI_TOOLS
        body.tool_choice = 'auto'
      }
      const res = await fetch(`${base}/chat/completions`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${config.apiKey}`
        },
        body: JSON.stringify(body),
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
      if (run.abort) throw new SftpAgentAbortError()
      throw err
    } finally {
      clearTimeout(timer)
    }
  }

  private async consume(res: Response, run: RunState): Promise<AgentTurn> {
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
      return parser.result()
    } catch (err) {
      if (run.abort) throw new SftpAgentAbortError()
      throw err
    } finally {
      if (run.abort || doneMarker) await reader.cancel().catch(() => {})
    }
  }
}

function safeJson(raw: string): unknown {
  try {
    return JSON.parse(raw || '{}')
  } catch {
    return {}
  }
}
