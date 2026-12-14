import { randomUUID } from 'crypto'
import { createReadStream, createWriteStream, statSync } from 'fs'
import { promises as fsp } from 'fs'
import { SFTPWrapper } from 'ssh2'
import {
  SftpTaskInfo,
  TransferDoneEvent,
  TransferProgressEvent,
  TransferResult,
  TransferStartEvent,
  TransferTaskStatus,
  TransferUpdateEvent
} from '@shared/types'

const PROGRESS_INTERVAL_MS = 100
/** 保留的已完成任务上限（供界面回看与重试，超出丢弃最旧的） */
const MAX_FINISHED_TASKS = 100
const DEFAULT_CONCURRENCY = 2
/** 并发数允许范围，与设置面板保持一致 */
export const TRANSFER_CONCURRENCY_LIMIT = { min: 1, max: 4 } as const

/** 把字节数格式化成便于阅读的体积文本。 */
export function formatBytes(bytes: number): string {
  const units = ['B', 'KB', 'MB', 'GB', 'TB']
  let value = bytes
  let unit = 0
  while (value >= 1024 && unit < units.length - 1) {
    value /= 1024
    unit += 1
  }
  const rounded = unit === 0 ? Math.round(value) : Math.round(value * 100) / 100
  return `${rounded} ${units[unit]}`
}

/** 超过上限时的失败原因：同时给出文件实际大小与当前上限，用户能直接判断怎么改。 */
export function describeSizeLimitError(total: number, limit: number): string {
  return `文件 ${formatBytes(total)} 超过传输上限 ${formatBytes(limit)}，可在「设置 → 文件传输」中调整上限`
}

export interface TransferQueueEvents {
  emitStart(ev: TransferStartEvent): void
  emitProgress(ev: TransferProgressEvent): void
  emitDone(ev: TransferDoneEvent): void
  emitUpdate(ev: TransferUpdateEvent): void
}

export interface TransferQueueDeps {
  /** 打开一条独立的 SFTP 通道；任务结束必须调用 release */
  openSftp(connectionId: string): Promise<{ sftp: SFTPWrapper; release: () => void }>
  /** 单文件传输上限（字节） */
  resolveLimit(): Promise<number>
  /** 当前生效的并发数（1–4） */
  resolveConcurrency(): Promise<number>
  events: TransferQueueEvents
}

export interface EnqueueInput {
  connectionId: string
  direction: 'upload' | 'download'
  localPath: string
  remotePath: string
}

interface TransferTask {
  id: string
  connectionId: string
  direction: 'upload' | 'download'
  localPath: string
  remotePath: string
  status: TransferTaskStatus
  transferred: number
  total: number
  error?: string
  startedAt: number
  /** 当前运行的流（暂停 / 取消时销毁） */
  streams: { destroy(): void }[]
  /** 运行中收到的人工中止意图 */
  abort: 'pause' | 'cancel' | null
  /** 上次进度广播时间（节流用） */
  lastProgressAt: number
  waiter?: (r: TransferResult) => void
}

/** 运行中被人工中止时抛出；真实原因看 task.abort。 */
class AbortedError extends Error {
  constructor() {
    super('传输已中止')
  }
}

/**
 * 主进程传输队列：并发调度上传 / 下载任务。
 *
 * - 状态机：queued → running → done | failed | paused，取消则直接移除
 * - 断点续传：下载写 `<dest>.part`、上传写 `<remote>.part`，重试 / 继续时
 *   以 `.part` 现有大小为偏移续传，完成后原子改名到目标路径
 * - 暂停保留 `.part`，取消删除 `.part`
 */
export class TransferQueue {
  private tasks = new Map<string, TransferTask>()
  private queue: string[] = []
  private runningCount = 0
  private finishedOrder: string[] = []
  private pumping = false

  constructor(private readonly deps: TransferQueueDeps) {}

  enqueue(input: EnqueueInput): string {
    const task: TransferTask = {
      id: randomUUID(),
      connectionId: input.connectionId,
      direction: input.direction,
      localPath: input.localPath,
      remotePath: input.remotePath,
      status: 'queued',
      transferred: 0,
      total: 0,
      startedAt: Date.now(),
      streams: [],
      abort: null,
      lastProgressAt: 0
    }
    this.tasks.set(task.id, task)
    this.queue.push(task.id)
    // 先广播 start，再开始跑：保证渲染进程先建好条目再收到进度 / 完成事件
    this.deps.events.emitStart({
      transferId: task.id,
      direction: task.direction,
      remotePath: task.remotePath,
      localPath: task.localPath,
      startedAt: task.startedAt
    })
    this.deps.events.emitUpdate({ transferId: task.id, status: 'queued' })
    void this.pump()
    return task.id
  }

  /** 队列快照（排队 / 运行 / 暂停 / 失败 / 完成）。 */
  list(): SftpTaskInfo[] {
    return [...this.tasks.values()].map((t) => ({
      id: t.id,
      connectionId: t.connectionId,
      direction: t.direction,
      localPath: t.localPath,
      remotePath: t.remotePath,
      transferred: t.transferred,
      total: t.total,
      status: t.status,
      error: t.error,
      startedAt: t.startedAt
    }))
  }

  /** 等待任务到达终态（MCP 等同步调用方使用）。 */
  waitFor(id: string): Promise<TransferResult> {
    return new Promise((resolvePromise) => {
      const task = this.tasks.get(id)
      if (!task) {
        resolvePromise({ ok: false, message: '任务不存在', bytesTransferred: 0 })
        return
      }
      task.waiter = resolvePromise
    })
  }

  /** 暂停：运行中中断流保留 `.part`，排队中直接移出队列。 */
  pause(id: string): boolean {
    const task = this.tasks.get(id)
    if (!task) return false
    if (task.status === 'running') {
      task.abort = 'pause'
      for (const s of task.streams) s.destroy()
      return true
    }
    if (task.status === 'queued') {
      this.queue = this.queue.filter((x) => x !== id)
      task.status = 'paused'
      this.deps.events.emitUpdate({
        transferId: id,
        status: 'paused',
        transferred: task.transferred,
        total: task.total
      })
      return true
    }
    return false
  }

  /** 继续已暂停的任务（从断点续传）。 */
  resume(id: string): boolean {
    return this.requeue(id, 'paused')
  }

  /** 重试失败的任务（从断点续传）。 */
  retry(id: string): boolean {
    return this.requeue(id, 'failed')
  }

  private requeue(id: string, from: 'paused' | 'failed'): boolean {
    const task = this.tasks.get(id)
    if (!task || task.status !== from) return false
    task.status = 'queued'
    task.error = undefined
    task.abort = null
    this.queue.push(id)
    this.deps.events.emitUpdate({ transferId: id, status: 'queued' })
    void this.pump()
    return true
  }

  /** 取消：运行中中断并清理 `.part`；未开始的直接移除。 */
  cancel(id: string): void {
    const task = this.tasks.get(id)
    if (!task) return
    if (task.status === 'running') {
      task.abort = 'cancel'
      for (const s of task.streams) s.destroy()
      return
    }
    if (task.status === 'queued') this.queue = this.queue.filter((x) => x !== id)
    if (task.status === 'done' || task.status === 'canceled') return
    void this.removePart(task)
    this.completeCanceled(task)
  }

  private async resolveConcurrency(): Promise<number> {
    try {
      const n = await this.deps.resolveConcurrency()
      if (!Number.isFinite(n)) return DEFAULT_CONCURRENCY
      return Math.min(
        TRANSFER_CONCURRENCY_LIMIT.max,
        Math.max(TRANSFER_CONCURRENCY_LIMIT.min, Math.round(n))
      )
    } catch {
      return DEFAULT_CONCURRENCY
    }
  }

  private async pump(): Promise<void> {
    if (this.pumping) return
    this.pumping = true
    try {
      for (;;) {
        const concurrency = await this.resolveConcurrency()
        if (this.runningCount >= concurrency) return
        const nextId = this.queue.shift()
        if (!nextId) return
        const task = this.tasks.get(nextId)
        if (!task || task.status !== 'queued') continue
        task.status = 'running'
        this.runningCount += 1
        this.deps.events.emitUpdate({ transferId: task.id, status: 'running' })
        void this.execute(task)
      }
    } finally {
      this.pumping = false
    }
  }

  private async execute(task: TransferTask): Promise<void> {
    let result: TransferResult
    try {
      result = await this.runTransfer(task)
    } catch (err) {
      result = {
        ok: false,
        message: err instanceof Error ? err.message : String(err),
        bytesTransferred: task.transferred
      }
    } finally {
      task.streams = []
      this.runningCount -= 1
    }

    if (task.abort === 'cancel') {
      await this.removePart(task)
      this.completeCanceled(task)
      void this.pump()
      return
    }
    if (task.abort === 'pause') {
      task.abort = null
      task.status = 'paused'
      this.deps.events.emitProgress(this.progressEvent(task))
      this.deps.events.emitUpdate({
        transferId: task.id,
        status: 'paused',
        transferred: task.transferred,
        total: task.total
      })
      this.resolveWaiter(task, { ok: false, message: '已暂停', bytesTransferred: task.transferred })
      void this.pump()
      return
    }

    if (result.ok) {
      task.status = 'done'
      task.transferred = result.bytesTransferred > 0 ? result.bytesTransferred : task.total
      this.deps.events.emitDone({ transferId: task.id, ok: true })
      this.resolveWaiter(task, result)
      this.noteFinished(task.id)
    } else {
      task.status = 'failed'
      task.error = result.message
      this.deps.events.emitDone({ transferId: task.id, ok: false, error: result.message })
      this.resolveWaiter(task, result)
      this.noteFinished(task.id)
    }
    void this.pump()
  }

  private completeCanceled(task: TransferTask): void {
    task.status = 'canceled'
    this.deps.events.emitDone({ transferId: task.id, ok: false, error: '已取消' })
    this.resolveWaiter(task, { ok: false, message: '已取消', bytesTransferred: 0 })
    this.tasks.delete(task.id)
  }

  private resolveWaiter(task: TransferTask, result: TransferResult): void {
    const waiter = task.waiter
    task.waiter = undefined
    waiter?.(result)
  }

  /** 记录完成顺序，超出上限时丢弃最旧的已完成任务。 */
  private noteFinished(id: string): void {
    this.finishedOrder.push(id)
    while (this.finishedOrder.length > MAX_FINISHED_TASKS) {
      const oldest = this.finishedOrder.shift()
      if (oldest) this.tasks.delete(oldest)
    }
  }

  private progressEvent(task: TransferTask): TransferProgressEvent {
    return {
      transferId: task.id,
      direction: task.direction,
      remotePath: task.remotePath,
      localPath: task.localPath,
      transferred: task.transferred,
      total: task.total
    }
  }

  private emitProgress(task: TransferTask, force = false): void {
    const now = Date.now()
    if (force || now - task.lastProgressAt >= PROGRESS_INTERVAL_MS) {
      task.lastProgressAt = now
      this.deps.events.emitProgress(this.progressEvent(task))
    }
  }

  private throwIfAborted(task: TransferTask): void {
    if (task.abort) throw new AbortedError()
  }

  /** 删除任务对应的 `.part` 临时文件（尽力而为）。 */
  private async removePart(task: TransferTask): Promise<void> {
    if (task.direction === 'download') {
      await fsp.rm(task.localPath + '.part', { force: true }).catch(() => undefined)
      return
    }
    let sftp: SFTPWrapper | null = null
    let release: (() => void) | null = null
    try {
      const opened = await this.deps.openSftp(task.connectionId)
      sftp = opened.sftp
      release = opened.release
      await new Promise<void>((resolvePromise) => {
        sftp?.unlink(task.remotePath + '.part', () => resolvePromise())
      })
    } catch {
      // 连接已断开：远端残留由下次续传时覆盖
    } finally {
      release?.()
    }
  }

  private static remotePartPath(task: TransferTask): string {
    return task.remotePath + '.part'
  }

  private async runTransfer(task: TransferTask): Promise<TransferResult> {
    const { sftp, release } = await this.deps.openSftp(task.connectionId)
    try {
      const limit = await this.deps.resolveLimit()
      this.throwIfAborted(task)
      if (task.direction === 'upload') {
        return await this.runUpload(sftp, task, limit)
      }
      return await this.runDownload(sftp, task, limit)
    } finally {
      release()
    }
  }

  private async runUpload(
    sftp: SFTPWrapper,
    task: TransferTask,
    limit: number
  ): Promise<TransferResult> {
    task.total = statSync(task.localPath).size
    if (task.total > limit) {
      return {
        ok: false,
        message: describeSizeLimitError(task.total, limit),
        bytesTransferred: 0
      }
    }
    const partPath = TransferQueue.remotePartPath(task)
    const offset = await this.remotePartSize(sftp, partPath, task.total)
    this.throwIfAborted(task)
    if (offset < task.total || task.total === 0) {
      await new Promise<void>((resolvePromise, reject) => {
        const rs = createReadStream(task.localPath, { start: offset })
        const ws = sftp.createWriteStream(
          partPath,
          offset > 0 ? { flags: 'r+', start: offset } : { flags: 'w' }
        )
        task.streams = [rs, ws]
        let settled = false
        const fail = (err: Error): void => {
          if (settled) return
          settled = true
          reject(err)
        }
        task.transferred = offset
        rs.on('data', (chunk: Buffer | string) => {
          task.transferred += Buffer.byteLength(chunk)
          this.emitProgress(task)
        })
        rs.on('error', fail)
        ws.on('error', fail)
        ws.on('close', () => {
          if (settled) return
          settled = true
          resolvePromise()
        })
        rs.pipe(ws)
      })
      this.throwIfAborted(task)
      await renameRemote(sftp, partPath, task.remotePath)
    }
    task.transferred = task.total
    this.emitProgress(task, true)
    return { ok: true, message: '上传完成', bytesTransferred: task.total }
  }

  private async runDownload(
    sftp: SFTPWrapper,
    task: TransferTask,
    limit: number
  ): Promise<TransferResult> {
    const attrs = await statRemote(sftp, task.remotePath)
    task.total = attrs.size
    if (task.total > limit) {
      return {
        ok: false,
        message: describeSizeLimitError(task.total, limit),
        bytesTransferred: 0
      }
    }
    const partPath = task.localPath + '.part'
    const offset = await this.localPartSize(partPath, task.total)
    this.throwIfAborted(task)
    if (offset < task.total || task.total === 0) {
      await new Promise<void>((resolvePromise, reject) => {
        const rs = sftp.createReadStream(task.remotePath, { start: offset })
        const ws = createWriteStream(
          partPath,
          offset > 0 ? { flags: 'r+', start: offset } : { flags: 'w' }
        )
        task.streams = [rs, ws]
        let settled = false
        const fail = (err: Error): void => {
          if (settled) return
          settled = true
          reject(err)
        }
        task.transferred = offset
        rs.on('data', (chunk: Buffer | string) => {
          task.transferred += Buffer.byteLength(chunk)
          this.emitProgress(task)
        })
        rs.on('error', fail)
        ws.on('error', fail)
        ws.on('close', () => {
          if (settled) return
          settled = true
          resolvePromise()
        })
        rs.pipe(ws)
      })
      this.throwIfAborted(task)
      // 目标文件已存在时先删除：Windows 上 rename 不允许覆盖
      await fsp.rm(task.localPath, { force: true })
      await fsp.rename(partPath, task.localPath)
    }
    task.transferred = task.total
    this.emitProgress(task, true)
    return { ok: true, message: '下载完成', bytesTransferred: task.total }
  }

  /** 远端 `.part` 的现有大小；不存在或大于目标时从 0 开始。 */
  private remotePartSize(
    sftp: SFTPWrapper,
    partPath: string,
    total: number
  ): Promise<number> {
    return new Promise((resolvePromise) => {
      sftp.stat(partPath, (err, attrs) => {
        if (err || !attrs) {
          resolvePromise(0)
          return
        }
        resolvePromise(attrs.size <= total ? attrs.size : 0)
      })
    })
  }

  /** 本地 `.part` 的现有大小；不存在或大于目标时从 0 开始。 */
  private async localPartSize(partPath: string, total: number): Promise<number> {
    try {
      const st = await fsp.stat(partPath)
      return st.size <= total ? st.size : 0
    } catch {
      return 0
    }
  }
}

/** 远端 stat；失败时抛错。 */
function statRemote(sftp: SFTPWrapper, path: string): Promise<{ size: number }> {
  return new Promise((resolvePromise, reject) => {
    sftp.stat(path, (err, attrs) => {
      if (err) {
        reject(err)
        return
      }
      resolvePromise({ size: attrs.size })
    })
  })
}

/** 删除目标（若存在）后改名；部分服务端 rename 不允许覆盖已有文件。 */
function renameRemote(sftp: SFTPWrapper, from: string, to: string): Promise<void> {
  return new Promise((resolvePromise, reject) => {
    const doRename = (): void => {
      sftp.rename(from, to, (err) => (err ? reject(err) : resolvePromise()))
    }
    sftp.unlink(to, () => {
      // unlink 失败说明目标大概率不存在，直接改名
      doRename()
    })
  })
}
