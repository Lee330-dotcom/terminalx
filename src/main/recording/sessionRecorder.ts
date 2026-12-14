import { promises as fs } from 'fs'
import { FileHandle } from 'fs/promises'
import { join } from 'path'
import { StringDecoder } from 'string_decoder'
import { RecordingData, RecordingEvent, RecordingMeta, RecordingSummary } from '@shared/types'
import { createEncryptedWriter, EncryptedWriter, readEncryptedFile } from './recordingCipher'

export interface RecordingFlags {
  recordingEnabled: boolean
  logEnabled: boolean
}

export interface SessionRecorderOptions {
  dir: string
  /** 32B 录制主密钥；可传 Promise（safeStorage 托管密钥的异步加载） */
  key: Buffer | Promise<Buffer>
  /** 每次写入时读取，支持会话中途切换开关 */
  flags(): RecordingFlags
  /** 加密录制文件打开/关闭（纯文本日志不计入） */
  onStateChange?(sessionId: string, active: boolean): void
  now?(): number
  log?(message: string): void
}

interface SessionMeta {
  connectionId: string
  cols: number
  rows: number
}

interface ActiveFile {
  id: string
  meta: RecordingMeta
  writer: EncryptedWriter | null
  logHandle: FileHandle | null
  logDecoder: StringDecoder
  recordingOn: boolean
  logOn: boolean
}

const ANSI_OSC = /\x1b\][^\x07\x1b]*(?:\x07|\x1b\\)/g
const ANSI_CSI = /\x1b\[[0-?]*[ -/]*[@-~]/g
const ANSI_ESC = /\x1b[\x40-\x5a\x5c-\x5f]/g
const CONTROL = /[\x00-\x08\x0b\x0c\x0e-\x1f\x7f]/g

/** 纯文本日志用：去掉 CSI/OSC/单字符转义与不可打印控制符 */
export function stripAnsi(input: string): string {
  return input
    .replace(ANSI_OSC, '')
    .replace(ANSI_CSI, '')
    .replace(ANSI_ESC, '')
    .replace(CONTROL, '')
}

const SAFE_ID = /^[0-9A-Za-z-]+$/

function formatStamp(ts: number): string {
  const d = new Date(ts)
  const pad = (n: number): string => String(n).padStart(2, '0')
  return (
    `${d.getFullYear()}${pad(d.getMonth() + 1)}${pad(d.getDate())}` +
    `-${pad(d.getHours())}${pad(d.getMinutes())}${pad(d.getSeconds())}`
  )
}

/**
 * 会话录制：SessionManager 在每个会话的输出合并点调用 output()，
 * 事件带相对时间戳；开关每次写入时读取，中途切换会收尾当前文件；
 * 写盘全部串行化，任何失败只停用当前文件，不影响终端主流程。
 */
export class SessionRecorder {
  private sessions = new Map<string, SessionMeta>()
  private active = new Map<string, ActiveFile>()
  private chain: Promise<void> = Promise.resolve()
  private readonly now: () => number
  private readonly log: (message: string) => void
  private readonly keyPromise: Promise<Buffer>

  constructor(private readonly options: SessionRecorderOptions) {
    this.now = options.now ?? (() => Date.now())
    this.log = options.log ?? ((message) => console.error(`[recording] ${message}`))
    this.keyPromise = Promise.resolve(options.key)
  }

  start(
    sessionId: string,
    connectionId: string,
    size: { cols: number; rows: number } = { cols: 80, rows: 24 }
  ): void {
    this.sessions.set(sessionId, {
      connectionId,
      cols: size.cols,
      rows: size.rows
    })
  }

  /** 终端尺寸在首个输出前上报时更新元数据（文件已打开则忽略） */
  size(sessionId: string, cols: number, rows: number): void {
    const session = this.sessions.get(sessionId)
    if (!session) return
    session.cols = cols
    session.rows = rows
  }

  output(sessionId: string, chunk: Buffer): void {
    if (!this.sessions.has(sessionId)) return
    this.enqueue(() => this.handleOutput(sessionId, chunk))
  }

  stop(sessionId: string): void {
    if (!this.sessions.has(sessionId)) return
    this.enqueue(async () => {
      await this.finish(sessionId)
      this.sessions.delete(sessionId)
    })
  }

  /** 应用退出前调用，确保所有打开的文件收尾 */
  async closeAll(): Promise<void> {
    await this.enqueue(async () => {
      for (const sessionId of [...this.active.keys()]) await this.finish(sessionId)
      this.sessions.clear()
    })
  }

  async list(): Promise<RecordingSummary[]> {
    await this.chain
    let names: string[]
    try {
      names = await fs.readdir(this.options.dir)
    } catch {
      return []
    }
    const summaries: RecordingSummary[] = []
    for (const name of names) {
      if (!name.endsWith('.txrec')) continue
      const file = join(this.options.dir, name)
      const parsed = await this.readFile(file)
      if (!parsed) continue
      let sizeBytes = 0
      try {
        sizeBytes = (await fs.stat(file)).size
      } catch {
        // 文件刚被外部删除，跳过大小
      }
      const last = parsed.events[parsed.events.length - 1]
      summaries.push({
        id: name.slice(0, -'.txrec'.length),
        connectionId: parsed.meta.connectionId,
        startedAt: parsed.meta.startedAt,
        durationMs: last ? last.t : 0,
        sizeBytes,
        cols: parsed.meta.cols,
        rows: parsed.meta.rows
      })
    }
    return summaries.sort((a, b) => b.startedAt - a.startedAt)
  }

  async read(id: string): Promise<RecordingData | null> {
    await this.chain
    if (!SAFE_ID.test(id)) return null
    const parsed = await this.readFile(join(this.options.dir, `${id}.txrec`))
    return parsed ? { meta: parsed.meta, events: parsed.events } : null
  }

  async delete(id: string): Promise<void> {
    await this.chain
    if (!SAFE_ID.test(id)) return
    await fs.rm(join(this.options.dir, `${id}.txrec`), { force: true })
    await fs.rm(join(this.options.dir, `${id}.log`), { force: true })
  }

  /** asciinema v2：首行头，后续每行 [相对秒, "o", 文本]；跨事件用 StringDecoder 防多字节截断 */
  async buildAsciinema(id: string, title?: string): Promise<string | null> {
    const data = await this.read(id)
    if (!data) return null
    const header = {
      version: 2,
      width: data.meta.cols,
      height: data.meta.rows,
      timestamp: Math.floor(data.meta.startedAt / 1000),
      title: title || `session ${data.meta.sessionId.slice(0, 8)}`
    }
    const lines: string[] = [JSON.stringify(header)]
    const decoder = new StringDecoder('utf8')
    let lastT = 0
    for (const event of data.events) {
      lastT = event.t
      const text = decoder.write(Buffer.from(event.d, 'base64'))
      if (text) lines.push(JSON.stringify([event.t / 1000, 'o', text]))
    }
    const tail = decoder.end()
    if (tail) lines.push(JSON.stringify([lastT / 1000, 'o', tail]))
    return `${lines.join('\n')}\n`
  }

  private enqueue(task: () => Promise<void>): void {
    this.chain = this.chain.then(task).catch((err) => {
      this.log(`写入失败: ${err instanceof Error ? err.message : String(err)}`)
    })
  }

  private async handleOutput(sessionId: string, chunk: Buffer): Promise<void> {
    const flags = this.options.flags()
    const current = this.active.get(sessionId)
    if (
      current &&
      (current.recordingOn !== flags.recordingEnabled || current.logOn !== flags.logEnabled)
    ) {
      await this.finish(sessionId)
    }
    if (!flags.recordingEnabled && !flags.logEnabled) return
    const file = this.active.get(sessionId) ?? (await this.open(sessionId, flags))
    if (!file) return
    const t = Math.max(0, this.now() - file.meta.startedAt)
    if (file.writer) {
      file.writer.write(
        Buffer.from(JSON.stringify({ t, d: chunk.toString('base64') }) + '\n', 'utf8')
      )
    }
    if (file.logHandle) {
      const text = stripAnsi(file.logDecoder.write(chunk))
      if (text) await file.logHandle.write(text, null, 'utf8')
    }
  }

  private async open(sessionId: string, flags: RecordingFlags): Promise<ActiveFile | null> {
    const session = this.sessions.get(sessionId)
    if (!session) return null
    const startedAt = this.now()
    const id = `${formatStamp(startedAt)}-${sessionId.slice(0, 8)}`
    const meta: RecordingMeta = {
      version: 1,
      sessionId,
      connectionId: session.connectionId,
      startedAt,
      cols: session.cols,
      rows: session.rows
    }
    let writer: EncryptedWriter | null = null
    let logHandle: FileHandle | null = null
    try {
      if (flags.recordingEnabled) {
        writer = await createEncryptedWriter(
          join(this.options.dir, `${id}.txrec`),
          await this.keyPromise
        )
      }
      if (flags.logEnabled) {
        await fs.mkdir(this.options.dir, { recursive: true })
        logHandle = await fs.open(join(this.options.dir, `${id}.log`), 'a')
      }
    } catch (err) {
      this.log(`无法创建录制文件: ${err instanceof Error ? err.message : String(err)}`)
      void writer?.finalize().catch(() => undefined)
      void logHandle?.close().catch(() => undefined)
      return null
    }
    writer?.write(Buffer.from(JSON.stringify({ kind: 'meta', ...meta }) + '\n', 'utf8'))
    const file: ActiveFile = {
      id,
      meta,
      writer,
      logHandle,
      logDecoder: new StringDecoder('utf8'),
      recordingOn: flags.recordingEnabled,
      logOn: flags.logEnabled
    }
    this.active.set(sessionId, file)
    if (writer) this.options.onStateChange?.(sessionId, true)
    return file
  }

  private async finish(sessionId: string): Promise<void> {
    const file = this.active.get(sessionId)
    if (!file) return
    this.active.delete(sessionId)
    const tail = stripAnsi(file.logDecoder.end())
    if (file.logHandle && tail) {
      try {
        await file.logHandle.write(tail, null, 'utf8')
      } catch {
        // 日志盘写入失败不影响加密录制收尾
      }
    }
    try {
      await file.writer?.finalize()
    } catch (err) {
      this.log(`录制收尾失败: ${err instanceof Error ? err.message : String(err)}`)
    }
    try {
      await file.logHandle?.close()
    } catch {
      // 已关闭
    }
    if (file.writer) this.options.onStateChange?.(sessionId, false)
  }

  private async readFile(
    file: string
  ): Promise<{ meta: RecordingMeta; events: RecordingEvent[] } | null> {
    const raw = await readEncryptedFile(file, await this.keyPromise)
    if (!raw) return null
    try {
      let meta: RecordingMeta | null = null
      const events: RecordingEvent[] = []
      for (const line of raw.toString('utf8').split('\n')) {
        if (!line) continue
        const obj = JSON.parse(line) as Record<string, unknown>
        if (obj.kind === 'meta') {
          meta = {
            version: 1,
            sessionId: String(obj.sessionId ?? ''),
            connectionId: String(obj.connectionId ?? ''),
            startedAt: Number(obj.startedAt ?? 0),
            cols: Number(obj.cols ?? 80),
            rows: Number(obj.rows ?? 24)
          }
        } else if (typeof obj.t === 'number' && typeof obj.d === 'string') {
          events.push({ t: obj.t, d: obj.d })
        }
      }
      return meta ? { meta, events } : null
    } catch {
      return null
    }
  }
}
