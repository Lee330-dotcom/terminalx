import { randomUUID } from 'crypto'
import { homedir } from 'os'
import { LocalShellConfig } from '@shared/types'
import { SessionEventSink } from '../ssh/sessionManager'
import { loadNodePtyFactory } from './ptyLoader'

/** spawn 一个本地 shell 所需的可执行文件、参数与环境。 */
export interface LocalPtySpawnOptions {
  file: string
  args: string[]
  env: Record<string, string | undefined>
  cwd: string
  cols: number
  rows: number
  name: string
}

/** PTY 句柄的最小抽象：单测可注入假实现，运行时由 node-pty 提供。 */
export interface LocalPty {
  readonly pid: number
  write(data: string): void
  resize(cols: number, rows: number): void
  kill(signal?: string): void
  onData(cb: (data: string) => void): void
  onExit(cb: (event: { exitCode: number; signal?: number }) => void): void
}

/** 创建 PTY 的工厂函数。 */
export type LocalPtyFactory = (opts: LocalPtySpawnOptions) => LocalPty

interface LocalSession {
  id: string
  pty: LocalPty
  shell: string
  cwd: string
  size: { cols: number; rows: number }
}

export interface LocalShellServiceOptions {
  /** PTY 工厂；不传时懒加载 node-pty（加载失败会给出可读错误） */
  factory?: LocalPtyFactory
  /** 平台判断，用于决定是否按进程组回收 */
  platform?: NodeJS.Platform
  /** 默认终端尺寸 */
  defaultSize?: { cols: number; rows: number }
}

const DEFAULT_SIZE = { cols: 80, rows: 24 }
const TERM_NAME = 'xterm-256color'

/**
 * 本地 shell 服务：在主进程持有 PTY，对外暴露与 SSH 会话同形状的接口。
 *
 * 关键约束：
 * - PTY 只存在于主进程，渲染进程只经 IPC 收发数据；
 * - shell 退出后不自动重启，只把状态推成 disconnected；
 * - 关闭会话时按进程组回收，避免留下后台 shell。
 */
export class LocalShellService {
  private sessions = new Map<string, LocalSession>()
  private readonly factory?: LocalPtyFactory
  private readonly platform: NodeJS.Platform
  private readonly defaultSize: { cols: number; rows: number }

  constructor(
    private readonly sink: SessionEventSink,
    options: LocalShellServiceOptions = {}
  ) {
    this.factory = options.factory
    this.platform = options.platform ?? process.platform
    this.defaultSize = options.defaultSize ?? DEFAULT_SIZE
  }

  has(sessionId: string): boolean {
    return this.sessions.has(sessionId)
  }

  /** 打开一个本地 shell 会话。 */
  async open(
    config: LocalShellConfig,
    size?: { cols: number; rows: number },
    shellResolver?: (config: LocalShellConfig) => string
  ): Promise<{ sessionId: string }> {
    const shell = shellResolver ? shellResolver(config) : config.shell.trim()
    if (!shell) throw new Error('未找到可用的 shell，请先在「设置 → 本地终端」中选择 shell 路径')
    const cwd = config.cwd.trim() || homedir()
    const cols = size?.cols ?? this.defaultSize.cols
    const rows = size?.rows ?? this.defaultSize.rows
    const sessionId = randomUUID()

    this.sink.emitStatus(sessionId, 'connecting')

    let pty: LocalPty
    try {
      const factory = this.factory ?? (await loadNodePtyFactory())
      pty = factory({
        file: shell,
        args: config.args,
        env: { ...process.env, ...config.env },
        cwd,
        cols,
        rows,
        name: TERM_NAME
      })
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err)
      this.sink.emitStatus(sessionId, 'error', message)
      throw err instanceof Error ? err : new Error(message)
    }

    const session: LocalSession = { id: sessionId, pty, shell, cwd, size: { cols, rows } }
    this.sessions.set(sessionId, session)

    pty.onData((data) => {
      if (!this.sessions.has(sessionId)) return
      this.sink.emitData(sessionId, new Uint8Array(Buffer.from(data, 'utf8')))
    })

    pty.onExit(() => {
      // 已被 close 移除的会话不再推状态（用户主动关闭不算「会话结束」）
      if (!this.sessions.has(sessionId)) return
      this.sessions.delete(sessionId)
      this.sink.emitStatus(sessionId, 'disconnected')
    })

    this.sink.emitStatus(sessionId, 'connected')
    return { sessionId }
  }

  /** 写入键盘输入。 */
  input(sessionId: string, data: Uint8Array): void {
    const session = this.sessions.get(sessionId)
    if (!session) return
    try {
      session.pty.write(Buffer.from(data).toString('utf8'))
    } catch (err) {
      this.sink.emitStatus(sessionId, 'error', err instanceof Error ? err.message : String(err))
    }
  }

  /** 同步终端尺寸（跟随窗格缩放）。 */
  resize(sessionId: string, cols: number, rows: number): void {
    const session = this.sessions.get(sessionId)
    if (!session) return
    session.size = { cols, rows }
    try {
      session.pty.resize(cols, rows)
    } catch {
      /* 尺寸同步失败不影响交互 */
    }
  }

  /** 关闭会话并回收 shell 进程。 */
  async close(sessionId: string): Promise<void> {
    const session = this.sessions.get(sessionId)
    if (!session) return
    this.sessions.delete(sessionId)
    this.killPty(session.pty)
  }

  /** 应用退出时回收全部本地 shell。 */
  disposeAll(): void {
    for (const session of [...this.sessions.values()]) {
      this.sessions.delete(session.id)
      this.killPty(session.pty)
    }
  }

  /**
   * 回收 shell 进程：
   * macOS/Linux 下 node-pty 的 forkpty 会为子进程新建会话，pid 即进程组号，
   * 因此按进程组 kill 才能连同 shell 拉起的子进程一起收掉；
   * 单进程 kill 只杀 shell 本身，会留下孤儿进程。
   */
  private killPty(pty: LocalPty): void {
    if (this.platform !== 'win32' && pty.pid > 1) {
      try {
        process.kill(-pty.pid, 'SIGHUP')
      } catch {
        /* 进程可能已经退出 */
      }
    }
    try {
      pty.kill()
    } catch {
      /* 同上 */
    }
  }
}
