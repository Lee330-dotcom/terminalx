import { randomUUID } from 'crypto'
import {
  AiChatEvent,
  AiChatStartRequest,
  AiChatToolResult,
  ExecCommandResult,
  McpToolResultInfo
} from '@shared/types'
import { ConnectionStore } from '../store/connectionStore'
import { CredentialVault } from '../store/credentialVault'
import { SettingsStore } from '../store/settingsStore'
import { SessionManager } from '../ssh/sessionManager'
import { truncateExecOutput } from '../mcp/mcpService'
import {
  ExternalMcpTool,
  McpClientToolProvider,
  sanitizeArgsForAudit,
  summarizeAuditText
} from '../mcp/mcpClientManager'
import { evaluateCommand, learnFromApproval, learnFromRejection } from './commandPolicy'
import { resolveModelConfig, ResolvedModelConfig } from './modelConfig'
import { agentSystemPrompt } from './prompts'

export const MAX_TOOL_STEPS = 8
export const AGENT_EXEC_TIMEOUT_MS = 60_000
export const MODEL_TIMEOUT_MS = 120_000
/** 单次请求合并的外部 MCP 工具上限 */
export const MAX_EXTERNAL_TOOLS = 64

const MAX_HISTORY_MESSAGES = 60
const MAX_ERROR_BODY = 500
const APPROVAL_POLL_MS = 1_500
const MCP_TOOL_NAME_MAX = 64
const MCP_ARGS_DISPLAY_MAX = 4000

export interface AgentToolCall {
  id: string
  type: 'function'
  function: { name: string; arguments: string }
}

export type AgentMessage =
  | { role: 'system' | 'user'; content: string }
  | { role: 'assistant'; content: string | null; tool_calls?: AgentToolCall[] }
  | { role: 'tool'; tool_call_id: string; content: string }

export interface AgentTurn {
  content: string
  toolCalls: AgentToolCall[]
  finishReason: string | null
}

export interface AgentServiceDeps {
  settings: SettingsStore
  vault: CredentialVault
  sessions: SessionManager
  connections: ConnectionStore
  exec(connectionId: string, command: string, timeoutMs: number): Promise<ExecCommandResult>
  /** 外部 MCP 工具提供方（C1）；缺省时仅提供内置 execute_command */
  mcpClients?: McpClientToolProvider
}

export interface AgentEventSink {
  emit(ev: AiChatEvent): void
}

type AbortKind = 'cancel' | 'replaced' | 'timeout' | 'disconnect'

interface RunState {
  requestId: string
  sessionId: string
  connectionId: string
  controller: AbortController
  abort: { kind: AbortKind; message?: string } | null
  pending: Map<string, (approved: boolean) => void>
  doneEmitted: boolean
}

class AgentAbortError extends Error {}

const DONE_MARKER = Symbol('sse-done')

interface ToolCallBuffer {
  id: string
  name: string
  args: string
}

/** 解析流式 Chat Completions：累积 content 增量与 tool_calls 分片。 */
export class AgentSseParser {
  private buffer = ''
  private finished = false
  private content = ''
  private finishReason: string | null = null
  private calls = new Map<number, ToolCallBuffer>()

  push(chunk: string): { deltas: string[]; done: boolean } {
    this.buffer += chunk
    const lines = this.buffer.split(/\r?\n/)
    this.buffer = lines.pop() ?? ''
    const deltas: string[] = []
    for (const line of lines) {
      const result = this.parseLine(line)
      if (result === DONE_MARKER) {
        this.finished = true
        break
      }
      deltas.push(...result)
    }
    return { deltas, done: this.finished }
  }

  flush(): string[] {
    if (this.finished || !this.buffer) return []
    const result = this.parseLine(this.buffer)
    this.buffer = ''
    if (result === DONE_MARKER) {
      this.finished = true
      return []
    }
    return result
  }

  result(): AgentTurn {
    const toolCalls = [...this.calls.entries()]
      .sort((a, b) => a[0] - b[0])
      .map(([index, call]) => ({
        id: call.id || `call_${index}_${randomUUID().slice(0, 8)}`,
        type: 'function' as const,
        function: { name: call.name, arguments: call.args }
      }))
      .filter((call) => call.function.name)
    return { content: this.content, toolCalls, finishReason: this.finishReason }
  }

  private parseLine(line: string): string[] | typeof DONE_MARKER {
    if (!line.startsWith('data:')) return []
    const payload = line.slice(5).trim()
    if (!payload) return []
    if (payload === '[DONE]') return DONE_MARKER
    try {
      const parsed = JSON.parse(payload) as {
        choices?: {
          delta?: {
            content?: string | null
            tool_calls?: {
              index?: number
              id?: string
              function?: { name?: string; arguments?: string }
            }[]
          }
          finish_reason?: string | null
        }[]
      }
      const choice = parsed.choices?.[0]
      const delta = choice?.delta
      if (choice?.finish_reason) this.finishReason = choice.finish_reason
      const out: string[] = []
      if (typeof delta?.content === 'string' && delta.content) {
        this.content += delta.content
        out.push(delta.content)
      }
      for (const part of delta?.tool_calls ?? []) {
        const index = part.index ?? this.calls.size
        const call = this.calls.get(index) ?? { id: '', name: '', args: '' }
        if (part.id) call.id = part.id
        if (part.function?.name) call.name += part.function.name
        if (part.function?.arguments) call.args += part.function.arguments
        this.calls.set(index, call)
      }
      return out
    } catch {
      // 部分网关会插入非 JSON 的调试行，忽略即可
      return []
    }
  }
}

export function parseToolArguments(raw: string): { command?: string; purpose?: string } {
  try {
    const value = JSON.parse(raw || '{}') as unknown
    if (!value || typeof value !== 'object') return {}
    const obj = value as Record<string, unknown>
    return {
      command: typeof obj.command === 'string' ? obj.command : undefined,
      purpose: typeof obj.purpose === 'string' ? obj.purpose : undefined
    }
  } catch {
    return {}
  }
}

const EXEC_TOOL = {
  type: 'function',
  function: {
    name: 'execute_command',
    description:
      '在用户当前 SSH 连接上执行一条单行命令并返回输出。只读命令可直接执行；写入或变更类命令会先请用户确认。该通道独立于用户终端。',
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
} as const

function errorMessage(err: unknown): string {
  return err instanceof Error ? err.message : String(err)
}

interface ExternalToolBinding {
  functionName: string
  tool: ExternalMcpTool
}

interface ExternalToolSet {
  bindings: ExternalToolBinding[]
  byFunctionName: Map<string, ExternalToolBinding>
}

interface FunctionToolDef {
  type: 'function'
  function: {
    name: string
    description: string
    parameters: Record<string, unknown>
  }
}

function truncateText(text: string, max: number): string {
  return text.length > max ? `${text.slice(0, max)}…` : text
}

/** 审计用参数：合法 JSON 对象脱敏后落盘，非法内容按原文截断。 */
function auditArgsFromRaw(raw: string): unknown {
  const text = raw?.trim() ?? ''
  if (!text) return {}
  try {
    const parsed = JSON.parse(text) as unknown
    if (parsed && typeof parsed === 'object') return parsed
  } catch {
    // 非法 JSON：按原始文本截断
  }
  return truncateText(text, 1000)
}

function parseExternalArguments(raw: string): {
  args: Record<string, unknown> | null
  error?: string
} {
  const text = raw?.trim() ?? ''
  if (!text) return { args: {} }
  try {
    const value = JSON.parse(text) as unknown
    if (!value || typeof value !== 'object' || Array.isArray(value)) {
      return { args: null, error: '工具参数必须是 JSON 对象' }
    }
    return { args: value as Record<string, unknown> }
  } catch {
    return { args: null, error: '工具参数不是合法 JSON' }
  }
}

/** 外部工具函数名清洗：仅保留 [A-Za-z0-9_-]，限 64 字符，冲突加 _2/_3 后缀。 */
export function buildExternalToolSet(tools: ExternalMcpTool[]): ExternalToolSet {
  const bindings: ExternalToolBinding[] = []
  const used = new Set<string>(['execute_command'])
  for (const tool of tools) {
    if (bindings.length >= MAX_EXTERNAL_TOOLS) break
    const sanitized = tool.toolName.replace(/[^A-Za-z0-9_-]/g, '_')
    const base = `mcp__${tool.serverId}__${sanitized}`.slice(0, MCP_TOOL_NAME_MAX)
    if (!base) continue
    let functionName = base
    if (used.has(functionName)) {
      let n = 2
      while (true) {
        const suffix = `_${n}`
        functionName = `${base.slice(0, MCP_TOOL_NAME_MAX - suffix.length)}${suffix}`
        if (!used.has(functionName)) break
        n++
      }
    }
    used.add(functionName)
    bindings.push({ functionName, tool })
  }
  return {
    bindings,
    byFunctionName: new Map(bindings.map((binding) => [binding.functionName, binding]))
  }
}

function formatToolResult(result: AiChatToolResult): string {
  return JSON.stringify(
    {
      stdout: result.stdout,
      stderr: result.stderr,
      exit_code: result.exitCode,
      truncated: result.truncated,
      duration_ms: result.durationMs
    },
    null,
    2
  )
}

/**
 * 全自动助手：模型通过 execute_command 工具收集信息，主进程负责
 * 白名单判定、审批挂起、步数上限与取消。执行复用独立 exec 通道，
 * 不向用户终端写入任何内容。
 */
export class AgentService {
  private histories = new Map<string, AgentMessage[]>()
  private runs = new Map<string, RunState>()
  private sessionRuns = new Map<string, string>()

  constructor(
    private readonly deps: AgentServiceDeps,
    private readonly sink: AgentEventSink
  ) {}

  async start(request: AiChatStartRequest): Promise<void> {
    const text = request.text.trim()
    if (!text) throw new Error('请输入要处理的问题或指令')
    const config = await resolveModelConfig(this.deps)
    const session = this.deps.sessions.list().find((s) => s.id === request.sessionId)
    if (!session || session.status !== 'connected') {
      throw new Error('会话不可用，请先连接后再使用助手')
    }
    if (request.connectionId && request.connectionId !== session.connectionId) {
      throw new Error('会话与连接不匹配，请刷新后重试')
    }
    this.abortSessionRun(request.sessionId, { kind: 'replaced' })
    const meta = (await this.deps.connections.listConnections()).find(
      (c) => c.id === session.connectionId
    )
    let history = this.histories.get(request.sessionId)
    if (!history) {
      history = [
        {
          role: 'system',
          content: agentSystemPrompt({
            connectionName: meta?.name,
            host: meta?.host,
            port: meta?.port,
            username: meta?.username,
            maxSteps: MAX_TOOL_STEPS
          })
        }
      ]
      this.histories.set(request.sessionId, history)
    }
    history.push({ role: 'user', content: text })
    const run: RunState = {
      requestId: request.requestId,
      sessionId: request.sessionId,
      connectionId: session.connectionId,
      controller: new AbortController(),
      abort: null,
      pending: new Map(),
      doneEmitted: false
    }
    this.runs.set(request.requestId, run)
    this.sessionRuns.set(request.sessionId, request.requestId)
    void this.runLoop(run, config, history)
  }

  approve(requestId: string, callId: string, approved: boolean): void {
    this.runs.get(requestId)?.pending.get(callId)?.(approved)
  }

  cancel(requestId: string): void {
    const run = this.runs.get(requestId)
    if (run) this.abortRun(run, { kind: 'cancel' })
  }

  reset(sessionId: string): void {
    this.abortSessionRun(sessionId, { kind: 'cancel' })
    this.histories.delete(sessionId)
  }

  private abortSessionRun(sessionId: string, abort: { kind: AbortKind; message?: string }): void {
    for (const run of this.runs.values()) {
      if (run.sessionId === sessionId) this.abortRun(run, abort)
    }
  }

  private abortRun(run: RunState, abort: { kind: AbortKind; message?: string }): void {
    if (run.abort) return
    run.abort = abort
    run.controller.abort()
    for (const [callId, resolve] of run.pending) {
      run.pending.delete(callId)
      resolve(false)
    }
    // 执行中的 exec 无法中断，先立即结束界面上的任务，迟到结果会被忽略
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

  private finish(run: RunState, ev: Extract<AiChatEvent, { type: 'done' }>): void {
    if (run.doneEmitted) return
    run.doneEmitted = true
    this.sink.emit(ev)
  }

  private throwIfAborted(run: RunState): void {
    if (run.abort) throw new AgentAbortError()
  }

  private async runLoop(
    run: RunState,
    config: ResolvedModelConfig,
    history: AgentMessage[]
  ): Promise<void> {
    try {
      let steps = 0
      let limitAnnounced = false
      while (true) {
        this.throwIfAborted(run)
        this.assertSessionConnected(run)
        const toolsEnabled = steps < MAX_TOOL_STEPS
        const externalSet: ExternalToolSet = toolsEnabled
          ? buildExternalToolSet(await this.loadExternalTools())
          : { bindings: [], byFunctionName: new Map() }
        this.throwIfAborted(run)
        const turn = await this.requestModel(
          run,
          config,
          history,
          toolsEnabled,
          externalSet.bindings
        )
        this.throwIfAborted(run)
        history.push({
          role: 'assistant',
          content: turn.content || null,
          ...(turn.toolCalls.length > 0 ? { tool_calls: turn.toolCalls } : {})
        })
        if (turn.toolCalls.length === 0) {
          if (!turn.content.trim()) {
            throw new Error(
              turn.finishReason === 'length' ? '模型输出被截断，请重试' : '模型没有返回内容'
            )
          }
          break
        }
        for (const call of turn.toolCalls) {
          this.throwIfAborted(run)
          const binding = externalSet.byFunctionName.get(call.function.name)
          if (!toolsEnabled || steps >= MAX_TOOL_STEPS) {
            const reason = `已达到本次任务 ${MAX_TOOL_STEPS} 次命令上限，未执行`
            if (binding) {
              this.emitMcpToolCall(run, call.id, binding, call.function.arguments, false, reason)
              await this.recordMcpAudit(
                binding,
                auditArgsFromRaw(call.function.arguments),
                'rejected',
                false,
                0,
                reason
              )
            } else {
              const args = parseToolArguments(call.function.arguments)
              this.sink.emit({
                type: 'tool-call',
                requestId: run.requestId,
                callId: call.id,
                command: args.command ?? '',
                purpose: args.purpose ?? '',
                risk: 'unknown',
                requiresApproval: false,
                reason
              })
            }
            this.sink.emit({
              type: 'tool-result',
              requestId: run.requestId,
              callId: call.id,
              ok: false,
              error: reason
            })
            history.push({ role: 'tool', tool_call_id: call.id, content: `${reason}。` })
            continue
          }
          steps++
          if (binding) {
            await this.handleMcpToolCall(run, call, binding, history)
          } else {
            await this.handleToolCall(run, call, history)
          }
        }
        if (!toolsEnabled) break
        if (steps >= MAX_TOOL_STEPS && !limitAnnounced) {
          limitAnnounced = true
          this.sink.emit({
            type: 'step-limit',
            requestId: run.requestId,
            limit: MAX_TOOL_STEPS
          })
          history.push({
            role: 'user',
            content: `[系统] 已达到本次任务最多 ${MAX_TOOL_STEPS} 次命令执行上限。不要再调用工具，请基于已有结果给出总结，并说明还需要用户确认的内容。`
          })
        }
        this.trimHistory(history)
      }
      this.trimHistory(history)
      this.finish(run, { type: 'done', requestId: run.requestId })
    } catch (err) {
      if (err instanceof AgentAbortError) {
        const abort = run.abort
        if (abort?.kind === 'cancel' || abort?.kind === 'replaced' || !abort) {
          this.finish(run, { type: 'done', requestId: run.requestId, cancelled: true })
        } else {
          this.finish(run, { type: 'done', requestId: run.requestId, error: abort.message })
        }
      } else {
        this.finish(run, { type: 'done', requestId: run.requestId, error: errorMessage(err) })
      }
    } finally {
      for (const resolve of run.pending.values()) resolve(false)
      run.pending.clear()
      this.runs.delete(run.requestId)
      if (this.sessionRuns.get(run.sessionId) === run.requestId) {
        this.sessionRuns.delete(run.sessionId)
      }
    }
  }

  private async handleToolCall(
    run: RunState,
    call: AgentToolCall,
    history: AgentMessage[]
  ): Promise<void> {
    const args = parseToolArguments(call.function.arguments)
    const command = args.command?.trim() ?? ''
    const purpose = args.purpose?.trim() || '未说明目的'
    if (call.function.name !== 'execute_command') {
      await this.rejectToolCall(
        run,
        call.id,
        command,
        purpose,
        history,
        [`不支持的工具：${call.function.name || '未知'}。`, '请只使用 execute_command。'].join('')
      )
      return
    }
    if (!command) {
      await this.rejectToolCall(run, call.id, command, purpose, history, '工具参数缺少 command。')
      return
    }
    const settings = await this.deps.settings.get()
    const decision = evaluateCommand(command, settings.commandApprovalMode, {
      allowlist: settings.commandAllowlist
    })
    if (decision.verdict === 'reject') {
      this.sink.emit({
        type: 'tool-call',
        requestId: run.requestId,
        callId: call.id,
        command,
        purpose,
        risk: decision.risk,
        requiresApproval: false,
        reason: decision.reason
      })
      this.emitToolFailure(run, call.id, decision.reason)
      history.push({
        role: 'tool',
        tool_call_id: call.id,
        content: `本地策略拒绝执行：${decision.reason}。请不要重试该命令。`
      })
      return
    }
    const requiresApproval = decision.verdict === 'confirm'
    const reason = decision.verdict === 'confirm' || decision.learned ? decision.reason : undefined
    this.sink.emit({
      type: 'tool-call',
      requestId: run.requestId,
      callId: call.id,
      command,
      purpose,
      risk: decision.risk,
      requiresApproval,
      reason
    })
    if (requiresApproval) {
      const approved = await this.waitForApproval(run, call.id)
      this.throwIfAborted(run)
      if (!approved) {
        await learnFromRejection(this.deps.settings, command)
        this.sink.emit({
          type: 'tool-result',
          requestId: run.requestId,
          callId: call.id,
          ok: false,
          rejected: true
        })
        history.push({
          role: 'tool',
          tool_call_id: call.id,
          content: '用户拒绝执行该命令。不要重复提交同一条命令；请说明原因或改用只读方式。'
        })
        return
      }
      await learnFromApproval(this.deps.settings, command)
    }
    await this.executeTool(run, call.id, command, history)
  }

  private async loadExternalTools(): Promise<ExternalMcpTool[]> {
    const provider = this.deps.mcpClients
    if (!provider) return []
    try {
      const tools = await provider.listTools()
      return Array.isArray(tools) ? tools.slice(0, MAX_EXTERNAL_TOOLS) : []
    } catch {
      return []
    }
  }

  private externalToolDef(binding: ExternalToolBinding): FunctionToolDef {
    return {
      type: 'function',
      function: {
        name: binding.functionName,
        description:
          binding.tool.description ||
          `外部 MCP 工具 ${binding.tool.toolName}（服务：${binding.tool.serverName}）`,
        parameters: binding.tool.inputSchema
      }
    }
  }

  private emitMcpToolCall(
    run: RunState,
    callId: string,
    binding: ExternalToolBinding,
    rawArgs: string,
    requiresApproval: boolean,
    reason?: string
  ): void {
    this.sink.emit({
      type: 'tool-call',
      requestId: run.requestId,
      callId,
      command: '',
      purpose: '',
      risk: 'unknown',
      requiresApproval,
      reason,
      toolKind: 'mcp',
      mcp: {
        serverId: binding.tool.serverId,
        serverName: binding.tool.serverName,
        toolName: binding.tool.toolName,
        arguments: truncateText(rawArgs?.trim() || '{}', MCP_ARGS_DISPLAY_MAX)
      }
    })
  }

  private async recordMcpAudit(
    binding: ExternalToolBinding,
    args: unknown,
    decision: 'approved' | 'rejected',
    ok: boolean,
    durationMs: number,
    summary: string
  ): Promise<void> {
    const provider = this.deps.mcpClients
    if (!provider) return
    try {
      await provider.recordAudit({
        serverId: binding.tool.serverId,
        serverName: binding.tool.serverName,
        toolName: binding.tool.toolName,
        args: typeof args === 'string' ? truncateText(args, 1000) : sanitizeArgsForAudit(args),
        decision,
        ok,
        durationMs,
        summary: summarizeAuditText(summary)
      })
    } catch {
      // 审计写入失败不影响调用流程
    }
  }

  private async handleMcpToolCall(
    run: RunState,
    call: AgentToolCall,
    binding: ExternalToolBinding,
    history: AgentMessage[]
  ): Promise<void> {
    const rawArgs = call.function.arguments ?? ''
    const parsed = parseExternalArguments(rawArgs)
    if (!parsed.args || parsed.error) {
      const reason = parsed.error ?? '工具参数无效'
      this.emitMcpToolCall(run, call.id, binding, rawArgs, false, `${reason}，未调用外部工具`)
      await this.recordMcpAudit(
        binding,
        auditArgsFromRaw(rawArgs),
        'rejected',
        false,
        0,
        `参数无效：${reason}`
      )
      this.emitToolFailure(run, call.id, reason)
      history.push({
        role: 'tool',
        tool_call_id: call.id,
        content: `未执行：外部工具参数无效（${reason}）。`
      })
      return
    }
    const args = parsed.args
    const reason = binding.tool.destructive
      ? '外部 MCP 工具可能产生破坏性变更，需用户确认后调用'
      : '外部 MCP 工具调用需用户确认后执行'
    // 外部 MCP 工具调用一律需要用户确认，不受 commandApprovalMode 影响
    this.emitMcpToolCall(run, call.id, binding, rawArgs, true, reason)
    const approved = await this.waitForApproval(run, call.id)
    if (run.abort) {
      await this.recordMcpAudit(binding, args, 'rejected', false, 0, '用户取消，未调用')
      this.throwIfAborted(run)
    }
    if (!approved) {
      await this.recordMcpAudit(binding, args, 'rejected', false, 0, '用户拒绝调用')
      this.sink.emit({
        type: 'tool-result',
        requestId: run.requestId,
        callId: call.id,
        ok: false,
        rejected: true
      })
      history.push({
        role: 'tool',
        tool_call_id: call.id,
        content: `用户拒绝调用外部工具「${binding.tool.serverName} · ${binding.tool.toolName}」。不要重复提交该调用；请说明原因或询问用户下一步。`
      })
      return
    }
    const provider = this.deps.mcpClients
    if (!provider) {
      const message = '外部 MCP 客户端不可用'
      await this.recordMcpAudit(binding, args, 'approved', false, 0, message)
      this.emitToolFailure(run, call.id, message)
      history.push({
        role: 'tool',
        tool_call_id: call.id,
        content: `外部工具调用失败：${message}。`
      })
      return
    }
    const startedAt = Date.now()
    try {
      const result = await provider.callTool(binding.tool.serverId, binding.tool.toolName, args)
      const durationMs = result.durationMs ?? Date.now() - startedAt
      const mcpResult: McpToolResultInfo = {
        content: result.content,
        isError: result.isError,
        truncated: result.truncated,
        durationMs
      }
      const summaryText = result.isError
        ? `工具返回错误：${result.content || '(空输出)'}`
        : result.content || '(空输出)'
      await this.recordMcpAudit(binding, args, 'approved', !result.isError, durationMs, summaryText)
      this.throwIfAborted(run)
      this.sink.emit({
        type: 'tool-result',
        requestId: run.requestId,
        callId: call.id,
        ok: true,
        mcpResult
      })
      const body = result.content.trim() ? result.content : '(空输出)'
      const text = result.isError ? `工具返回错误：${body}` : body
      history.push({
        role: 'tool',
        tool_call_id: call.id,
        content: `${text}${result.truncated ? '\n[输出已截断]' : ''}`
      })
    } catch (err) {
      if (err instanceof AgentAbortError) throw err
      const message = errorMessage(err)
      const durationMs = Date.now() - startedAt
      await this.recordMcpAudit(
        binding,
        args,
        'approved',
        false,
        durationMs,
        `调用失败：${message}`
      )
      this.throwIfAborted(run)
      this.emitToolFailure(run, call.id, message)
      history.push({
        role: 'tool',
        tool_call_id: call.id,
        content: `外部工具调用失败：${message}。`
      })
    }
  }

  private async rejectToolCall(
    run: RunState,
    callId: string,
    command: string,
    purpose: string,
    history: AgentMessage[],
    reason: string
  ): Promise<void> {
    this.sink.emit({
      type: 'tool-call',
      requestId: run.requestId,
      callId,
      command,
      purpose,
      risk: 'unknown',
      requiresApproval: false,
      reason
    })
    this.emitToolFailure(run, callId, reason)
    history.push({ role: 'tool', tool_call_id: callId, content: `未执行：${reason}` })
  }

  private emitToolFailure(run: RunState, callId: string, reason: string): void {
    this.sink.emit({
      type: 'tool-result',
      requestId: run.requestId,
      callId,
      ok: false,
      error: reason
    })
  }

  private waitForApproval(run: RunState, callId: string): Promise<boolean> {
    if (run.abort) return Promise.resolve(false)
    return new Promise((resolve) => {
      const finish = (approved: boolean): void => {
        clearInterval(timer)
        run.pending.delete(callId)
        resolve(approved)
      }
      const timer = setInterval(() => {
        if (run.abort) {
          finish(false)
          return
        }
        if (!this.isSessionConnected(run.sessionId)) {
          this.abortRun(run, { kind: 'disconnect', message: '连接已断开，请重新连接后再试' })
        }
      }, APPROVAL_POLL_MS)
      run.pending.set(callId, finish)
      // abort 可能发生在首次检查与注册 resolver 之间，补一次检查
      if (run.abort) finish(false)
    })
  }

  private async executeTool(
    run: RunState,
    callId: string,
    command: string,
    history: AgentMessage[]
  ): Promise<void> {
    try {
      const raw = await this.deps.exec(run.connectionId, command, AGENT_EXEC_TIMEOUT_MS)
      this.throwIfAborted(run)
      const cut = truncateExecOutput(raw.stdout, raw.stderr)
      const result: AiChatToolResult = {
        stdout: cut.stdout,
        stderr: cut.stderr,
        exitCode: raw.exitCode,
        truncated: cut.truncated,
        durationMs: raw.durationMs
      }
      this.sink.emit({
        type: 'tool-result',
        requestId: run.requestId,
        callId,
        ok: true,
        result
      })
      history.push({ role: 'tool', tool_call_id: callId, content: formatToolResult(result) })
    } catch (err) {
      this.throwIfAborted(run)
      const message = errorMessage(err)
      this.sink.emit({
        type: 'tool-result',
        requestId: run.requestId,
        callId,
        ok: false,
        error: message
      })
      history.push({ role: 'tool', tool_call_id: callId, content: `命令执行失败：${message}` })
    }
  }

  private async requestModel(
    run: RunState,
    config: ResolvedModelConfig,
    messages: AgentMessage[],
    toolsEnabled: boolean,
    externalBindings: ExternalToolBinding[] = []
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
        body.tools = [
          EXEC_TOOL,
          ...externalBindings.map((binding) => this.externalToolDef(binding))
        ]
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
      if (run.abort) throw new AgentAbortError()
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
      if (run.abort) throw new AgentAbortError()
      throw err
    } finally {
      if (run.abort || doneMarker) await reader.cancel().catch(() => {})
    }
  }

  private isSessionConnected(sessionId: string): boolean {
    return this.deps.sessions
      .list()
      .some((session) => session.id === sessionId && session.status === 'connected')
  }

  private assertSessionConnected(run: RunState): void {
    if (!this.isSessionConnected(run.sessionId)) {
      throw new Error('会话已断开，请重新连接后再试')
    }
  }

  private trimHistory(history: AgentMessage[]): void {
    if (history.length <= MAX_HISTORY_MESSAGES) return
    let start = history.length - MAX_HISTORY_MESSAGES
    while (start < history.length && history[start].role !== 'user') start++
    if (start < history.length) history.splice(1, start - 1)
  }
}
