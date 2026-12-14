import Zmodem, { ZmodemDetection, ZmodemOffer, ZmodemSession } from 'zmodem.js'

export type ZmodemPhase =
  'pending-send' | 'pending-receive' | 'sending' | 'receiving' | 'done' | 'canceled' | 'error'

export interface ZmodemProgress {
  fileName: string
  index: number
  count: number
  bytes: number
  total: number
}

export interface ZmodemState {
  phase: ZmodemPhase
  progress?: ZmodemProgress
  message?: string
}

export interface ZmodemHooks {
  /** 非 ZMODEM 数据原样回写 xterm */
  writeTerminal(bytes: Uint8Array): void
  /** ZMODEM 协议帧写入远端会话 */
  writeRemote(bytes: Uint8Array): void
  /** 远端 rz：选择要发送的本地文件 */
  pickFiles(): Promise<File[]>
  /** 远端 sz：选择接收文件的保存目录 */
  pickSaveDir(): Promise<string | null>
  /** 接收到的分块落盘，返回最终路径 */
  saveFile(dir: string, name: string, chunks: Uint8Array[]): Promise<string>
  onState(state: ZmodemState | null): void
}

interface SentryHandle {
  consume(input: Uint8Array | number[]): void
  get_confirmed_session?(): { abort?(): void } | null
}

type SentryFactory = (options: ConstructorParameters<typeof Zmodem.Sentry>[0]) => SentryHandle

interface SubpacketFlags {
  ack_expected(): boolean
  frame_end(): boolean
}

type HeaderHandler = (header: unknown) => void

interface SessionInternals {
  _consume_ZDATA_data?(subpacket: SubpacketFlags): void
  _consume_ZDATA?(header: unknown): void
  _send_header?(name: string, ...args: unknown[]): void
  _file_offset?: number
  _next_subpacket_handler?: ((subpacket: SubpacketFlags) => void) | null
  _next_header_handler?: Record<string, HeaderHandler | undefined>
}

function packU32Le(value: number): number[] {
  const lib = (Zmodem as unknown as { ENCODELIB: { pack_u32_le(n: number): number[] } }).ENCODELIB
  return lib.pack_u32_le(value)
}

/**
 * zmodem.js 0.1.10 接收端对 lrzsz 的多窗口传输有缺陷：sz 用 ZCRCW
 * （帧结束且要求 ACK）结束每个窗口，库只在「要求 ACK 且非帧结束」时
 * 补 ZACK，且帧结束子包后只接受 ZEOF——实际对端收到 ZACK 后继续发
 * 下一个 ZDATA 头，双方会在首个窗口后死锁。这里补 ZACK 并恢复
 * ZDATA 头处理链，ZEOF 仍走库的收尾逻辑。
 */
function patchFrameEndZack(session: ZmodemSession): void {
  const internals = session as unknown as SessionInternals
  const consume = internals._consume_ZDATA_data
  const sendHeader = internals._send_header
  if (typeof consume !== 'function' || typeof sendHeader !== 'function') return
  let recovery: Record<string, HeaderHandler> | null = null
  internals._consume_ZDATA_data = function (this: SessionInternals, subpacket) {
    consume.call(this, subpacket)
    if (!subpacket.ack_expected() || !subpacket.frame_end()) return
    sendHeader.call(this, 'ZACK', packU32Le(this._file_offset ?? 0))
    if (!recovery) {
      const zeof = this._next_header_handler?.ZEOF
      recovery = {
        ZDATA: (header) => {
          this._consume_ZDATA?.(header)
          this._next_subpacket_handler = this._consume_ZDATA_data
          this._next_header_handler = recovery ?? undefined
        },
        ZEOF: (header) => zeof?.call(this, header)
      }
    }
    this._next_header_handler = recovery
  }
}

const SEND_CHUNK = 64 * 1024
const BUSY_PHASES: ZmodemPhase[] = ['pending-send', 'pending-receive', 'sending', 'receiving']
const PROGRESS_THROTTLE_MS = 100

/**
 * 每个终端窗格一个实例：把会话输出喂给 Sentry 做 ZMODEM 嗅探，
 * 普通数据原样透传；检测到 lrzsz 起始帧后由浮层驱动收发。
 * 确认会话要先于本地文件对话框，Sentry 的发送端 keepalive 会
 * 持续保活远端 rz/sz，避免用户挑选文件时对端超时退出。
 */
export class ZmodemClient {
  private sentry: SentryHandle
  private detection: ZmodemDetection | null = null
  private session: ZmodemSession | null = null
  private state: ZmodemState | null = null
  private canceled = false
  private lastProgressAt = 0
  private receiveCount = 0
  private savedPaths: string[] = []

  constructor(
    private hooks: ZmodemHooks,
    sentryFactory: SentryFactory = (options) => new Zmodem.Sentry(options)
  ) {
    this.sentry = sentryFactory({
      to_terminal: (octets) => this.hooks.writeTerminal(Uint8Array.from(octets)),
      sender: (octets) => this.hooks.writeRemote(Uint8Array.from(octets)),
      on_detect: (detection) => this.handleDetect(detection),
      on_retract: () => this.handleRetract()
    })
  }

  get busy(): boolean {
    return this.state !== null && BUSY_PHASES.includes(this.state.phase)
  }

  get currentState(): ZmodemState | null {
    return this.state
  }

  /** 会话输出统一入口：内部决定落屏还是进协议 */
  feed(data: Uint8Array): void {
    try {
      this.sentry.consume(data)
    } catch (err) {
      this.fail(err)
    }
  }

  /** 浮层主按钮：确认会话后弹本地对话框；发送端 keepalive 保活对端 */
  async accept(): Promise<void> {
    const detection = this.detection
    if (!detection || this.session) return
    let session: ZmodemSession
    try {
      session = detection.confirm()
    } catch {
      this.reset()
      return
    }
    this.detection = null
    this.session = session
    this.canceled = false
    if (session.type === 'receive') patchFrameEndZack(session)
    if (session.type === 'send') {
      await this.runSend(session)
    } else {
      this.receiveInto(session, this.hooks.pickSaveDir())
    }
  }

  /** 取消：未确认的检测发中止序列；已确认的会话直接 abort */
  cancel(): void {
    if (this.session) {
      this.abortSession()
      return
    }
    const detection = this.detection
    this.detection = null
    this.canceled = true
    try {
      detection?.deny()
    } catch {
      // 检测已失效
    }
    this.reset()
  }

  /** 浮层自动收起后调用，回到空闲态 */
  clear(): void {
    if (this.busy) return
    this.reset()
  }

  dispose(): void {
    this.canceled = true
    if (this.session) {
      try {
        if (!this.session.aborted()) this.session.abort()
      } catch {
        // 忽略已结束会话
      }
    }
    this.session = null
    this.detection = null
    this.state = null
  }

  private handleDetect(detection: ZmodemDetection): void {
    this.canceled = false
    this.detection = detection
    const role = detection.get_session_role()
    this.setState({ phase: role === 'send' ? 'pending-send' : 'pending-receive' })
  }

  private handleRetract(): void {
    if (this.session) return
    this.detection = null
    this.reset()
  }

  private abortSession(): void {
    this.canceled = true
    const session = this.session
    this.session = null
    try {
      if (session && !session.aborted()) session.abort()
    } catch {
      // 会话已结束
    }
    this.setState({ phase: 'canceled' })
  }

  private async runSend(session: ZmodemSession): Promise<void> {
    this.setState({ phase: 'sending' })
    let files: File[] = []
    try {
      files = await this.hooks.pickFiles()
    } catch {
      files = []
    }
    if (this.canceled) return
    if (!files.length) {
      try {
        await session.close()
      } catch {
        // 对端可能已退出，静默收尾
      }
      this.session = null
      this.reset()
      return
    }
    const totalBytes = files.reduce((sum, f) => sum + f.size, 0)
    let bytesRemaining = totalBytes
    try {
      for (let i = 0; i < files.length; i++) {
        const file = files[i]
        const xfer = await session.send_offer({
          name: file.name,
          size: file.size,
          mtime: new Date(file.lastModified),
          files_remaining: files.length - i,
          bytes_remaining: bytesRemaining
        })
        bytesRemaining -= file.size
        if (!xfer) continue
        let offset = 0
        do {
          const end = Math.min(offset + SEND_CHUNK, file.size)
          const chunk = new Uint8Array(await file.slice(offset, end).arrayBuffer())
          if (end >= file.size) {
            await xfer.end(chunk)
          } else {
            xfer.send(chunk)
          }
          offset = end
          this.emitProgress({
            fileName: file.name,
            index: i + 1,
            count: files.length,
            bytes: offset,
            total: file.size
          })
          if (this.canceled) return
        } while (offset < file.size)
      }
      await session.close()
      this.session = null
      this.setState({ phase: 'done' })
    } catch (err) {
      if (this.canceled) return
      this.fail(err)
    }
  }

  private receiveInto(session: ZmodemSession, dirPromise: Promise<string | null>): void {
    this.setState({ phase: 'receiving' })
    this.receiveCount = 0
    this.savedPaths = []
    session.on('offer', (offer) => {
      void this.acceptOffer(offer, dirPromise)
    })
    session.on('session_end', () => {
      this.session = null
      if (this.canceled) {
        this.setState({ phase: 'canceled' })
      } else {
        this.setState({
          phase: 'done',
          message: this.savedPaths.length ? this.savedPaths[this.savedPaths.length - 1] : undefined
        })
      }
    })
    void session.start().catch((err) => {
      if (!this.canceled) this.fail(err)
    })
  }

  private async acceptOffer(offer: ZmodemOffer, dirPromise: Promise<string | null>): Promise<void> {
    const details = offer.get_details()
    const remaining = details.files_remaining ?? 1
    if (remaining > this.receiveCount) this.receiveCount = remaining
    const count = this.receiveCount || 1
    const index = Math.max(1, count - remaining + 1)
    const total = details.size ?? 0
    let received = 0
    offer.on('input', (octets) => {
      received += octets?.length ?? 0
      this.emitProgress({ fileName: details.name, index, count, bytes: received, total })
    })
    try {
      // 立即接收（内存 spool），目录选择对话框与数据流并行等待
      const chunks = await offer.accept()
      if (this.canceled) return
      const dir = await dirPromise
      if (this.canceled) return
      if (!dir) {
        this.abortSession()
        return
      }
      const path = await this.hooks.saveFile(dir, details.name, chunks)
      this.savedPaths.push(path)
      this.emitProgress(
        {
          fileName: details.name,
          index,
          count,
          bytes: total || received,
          total: total || received
        },
        true
      )
    } catch (err) {
      if (!this.canceled) this.fail(err)
    }
  }

  private emitProgress(progress: ZmodemProgress, force = false): void {
    if (!force && Date.now() - this.lastProgressAt < PROGRESS_THROTTLE_MS) return
    this.lastProgressAt = Date.now()
    const phase = this.state?.phase === 'sending' ? 'sending' : 'receiving'
    this.setState({ phase, progress })
  }

  private fail(err: unknown): void {
    if (this.state?.phase === 'error') return
    const message = err instanceof Error ? err.message : String(err)
    if (this.session) {
      this.canceled = true
      try {
        if (!this.session.aborted()) this.session.abort()
      } catch {
        // 忽略
      }
      this.session = null
    }
    this.setState({ phase: 'error', message })
  }

  private setState(state: ZmodemState): void {
    this.state = state
    this.hooks.onState(state)
  }

  private reset(): void {
    this.state = null
    this.hooks.onState(null)
  }
}
