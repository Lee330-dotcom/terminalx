import { McpCommandConfirm } from '@shared/types'

/** 确认请求的下发方式：把请求送到渲染层，等待用户应答。 */
export type CommandConfirmEmitter = (prompt: McpCommandConfirm) => void

interface PendingConfirm {
  promise: Promise<boolean>
  resolve: (approved: boolean) => void
  timer: NodeJS.Timeout
}

const DEFAULT_TIMEOUT_MS = 120_000

/**
 * MCP 写命令的执行确认闸门。
 *
 * MCP 请求可能来自外部客户端，因此每次写命令都要让用户显式批准：
 * 请求挂起 → 推送到渲染层 → 用户应答 → 决议。超时按拒绝处理，
 * 避免 MCP 的 HTTP 请求永久挂起。
 *
 * 与主机指纹闸门不同：这里不按命令去重，同一条命令的并发请求各自确认。
 */
export class CommandApprovalGate {
  private readonly pending = new Map<string, PendingConfirm>()

  constructor(
    private readonly emit: CommandConfirmEmitter,
    private readonly defaultTimeoutMs = DEFAULT_TIMEOUT_MS
  ) {}

  /** 发起一次确认，返回用户是否批准。 */
  request(prompt: McpCommandConfirm, timeoutMs?: number): Promise<boolean> {
    const limit = timeoutMs && timeoutMs > 0 ? timeoutMs : this.defaultTimeoutMs
    let resolveFn: (approved: boolean) => void = () => {}
    const promise = new Promise<boolean>((resolve) => {
      resolveFn = resolve
    })
    const timer = setTimeout(() => this.settle(prompt.requestId, false), limit)
    this.pending.set(prompt.requestId, { promise, resolve: resolveFn, timer })
    this.emit(prompt)
    return promise
  }

  /** 用户应答一次确认；未知 requestId 视为已失效，直接忽略。 */
  respond(requestId: string, approved: boolean): void {
    this.settle(requestId, approved)
  }

  private settle(requestId: string, approved: boolean): void {
    const pending = this.pending.get(requestId)
    if (!pending) return
    this.pending.delete(requestId)
    clearTimeout(pending.timer)
    pending.resolve(approved)
  }

  /** 当前待应答的确认数（供测试与诊断）。 */
  get pendingCount(): number {
    return this.pending.size
  }
}
