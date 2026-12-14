import { existsSync, mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from 'fs'
import { tmpdir } from 'os'
import { join } from 'path'
import { Readable, Writable } from 'stream'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { SFTPWrapper } from 'ssh2'
import {
  TransferDoneEvent,
  TransferProgressEvent,
  TransferStartEvent,
  TransferUpdateEvent
} from '@shared/types'
import { TransferQueue } from '../transferQueue'

/** 模拟远端文件系统：内容随写入增量持久化，便于验证断点续传。 */
class FakeSftp {
  files = new Map<string, Buffer>()
  /** 每次远端读的起始偏移（验证下载续传 offset） */
  readStarts: number[] = []
  /** 每次远端写流的打开参数（验证上传续传以 r+ 打开 .part） */
  writeOpens: { path: string; flags?: string; start?: number }[] = []
  /** 下一次打开这些路径的写流时直接失败 */
  failWritesOnce = new Set<string>()
  readDelayMs = 10
  writeDelayMs = 10
  chunkSize = 16 * 1024

  stat(path: string, cb: (err: Error | null, attrs?: { size: number }) => void): void {
    const content = this.files.get(path)
    if (content) cb(null, { size: content.length })
    else cb(new Error(`No such file: ${path}`))
  }

  unlink(path: string, cb: (err?: Error | null) => void): void {
    this.files.delete(path)
    cb(null)
  }

  rename(from: string, to: string, cb: (err?: Error | null) => void): void {
    const content = this.files.get(from)
    if (content) {
      this.files.delete(from)
      this.files.set(to, content)
    }
    cb(null)
  }

  createReadStream(path: string, opts?: { start?: number }): Readable {
    const content = this.files.get(path)
    this.readStarts.push(opts?.start ?? 0)
    if (!content) {
      return new Readable({
        read() {
          this.destroy(new Error(`No such file: ${path}`))
        }
      })
    }
    const data = content.subarray(opts?.start ?? 0)
    const chunks: Buffer[] = []
    for (let i = 0; i < data.length; i += this.chunkSize) {
      chunks.push(data.subarray(i, i + this.chunkSize))
    }
    const delay = this.readDelayMs
    let i = 0
    return new Readable({
      read() {
        const chunk = chunks[i++]
        if (!chunk) {
          this.push(null)
          return
        }
        setTimeout(() => this.push(chunk), delay)
      }
    })
  }

  createWriteStream(path: string, opts?: { flags?: string; start?: number }): Writable {
    const start = opts?.start ?? 0
    this.writeOpens.push({ path, flags: opts?.flags, start: opts?.start })
    const existing = opts?.flags === 'r+' ? (this.files.get(path) ?? Buffer.alloc(0)) : Buffer.alloc(0)
    let buf = Buffer.from(existing.subarray(0, start))
    // 打开即落空文件：真实文件系统 open('w') 会立刻创建文件
    this.files.set(path, buf)
    if (this.failWritesOnce.delete(path)) {
      return new Writable({
        write: (_chunk, _enc, cb) => {
          setTimeout(() => cb(new Error('remote io error')), 0)
        }
      })
    }
    const delay = this.writeDelayMs
    return new Writable({
      write: (chunk, _enc, cb) => {
        buf = Buffer.concat([buf, Buffer.from(chunk)])
        this.files.set(path, buf)
        setTimeout(cb, delay)
      }
    })
  }
}

interface Collected {
  start: TransferStartEvent[]
  progress: TransferProgressEvent[]
  done: TransferDoneEvent[]
  update: TransferUpdateEvent[]
}

function makeQueue(
  concurrency: number,
  sftp: FakeSftp
): { queue: TransferQueue; collected: Collected } {
  const collected: Collected = { start: [], progress: [], done: [], update: [] }
  const queue = new TransferQueue({
    openSftp: async () => ({ sftp: sftp as unknown as SFTPWrapper, release: () => undefined }),
    resolveLimit: async () => 1024 * 1024 * 1024,
    resolveConcurrency: async () => concurrency,
    events: {
      emitStart: (ev) => collected.start.push(ev),
      emitProgress: (ev) => collected.progress.push(ev),
      emitDone: (ev) => collected.done.push(ev),
      emitUpdate: (ev) => collected.update.push(ev)
    }
  })
  return { queue, collected }
}

async function waitFor(predicate: () => boolean, timeoutMs = 4000): Promise<void> {
  const started = Date.now()
  while (!predicate()) {
    if (Date.now() - started > timeoutMs) throw new Error('waitFor 超时')
    await new Promise((r) => setTimeout(r, 5))
  }
}

describe('TransferQueue 传输队列', () => {
  let dir: string
  let sftp: FakeSftp

  beforeEach(() => {
    dir = mkdtempSync(join(tmpdir(), 'tx-queue-'))
    sftp = new FakeSftp()
  })

  afterEach(() => {
    rmSync(dir, { recursive: true, force: true })
  })

  it('并发上限：同时运行的任务数不超过配置', async () => {
    sftp.readDelayMs = 20
    sftp.writeDelayMs = 20
    const { queue, collected } = makeQueue(2, sftp)
    sftp.files.set('/big.bin', Buffer.alloc(128 * 1024, 0x11))
    const ids = [0, 1, 2].map((i) =>
      queue.enqueue({
        connectionId: 'c1',
        direction: 'download',
        remotePath: '/big.bin',
        localPath: join(dir, `d${i}.bin`)
      })
    )
    await waitFor(() => queue.list().filter((t) => t.status === 'running').length === 2)
    const snapshot = queue.list()
    expect(snapshot.filter((t) => t.status === 'running')).toHaveLength(2)
    expect(snapshot.filter((t) => t.status === 'queued')).toHaveLength(1)
    await waitFor(() => ids.every((id) => collected.done.some((d) => d.transferId === id)))
    expect(collected.done.every((d) => d.ok)).toBe(true)
  })

  it('暂停保留 .part，继续时按已传偏移续传并改名', async () => {
    const { queue, collected } = makeQueue(1, sftp)
    const source = Buffer.alloc(256 * 1024, 0x22)
    sftp.files.set('/big.bin', source)
    const target = join(dir, 'resume.bin')
    const part = `${target}.part`
    const id = queue.enqueue({
      connectionId: 'c1',
      direction: 'download',
      remotePath: '/big.bin',
      localPath: target
    })
    await waitFor(() => existsSync(part) && statSync(part).size > 0)
    expect(queue.pause(id)).toBe(true)
    await waitFor(() => queue.list().find((t) => t.id === id)?.status === 'paused')
    const partSize = statSync(part).size
    expect(partSize).toBeGreaterThan(0)
    expect(partSize).toBeLessThan(source.length)
    expect(queue.resume(id)).toBe(true)
    await waitFor(() => collected.done.some((d) => d.transferId === id))
    expect(collected.done.find((d) => d.transferId === id)?.ok).toBe(true)
    // 续传从 .part 大小开始读远端
    expect(sftp.readStarts.at(-1)).toBe(partSize)
    expect(readFileSync(target).equals(source)).toBe(true)
    expect(existsSync(part)).toBe(false)
  })

  it('取消运行中的任务：删除 .part 并从队列移除', async () => {
    const { queue, collected } = makeQueue(1, sftp)
    sftp.files.set('/big.bin', Buffer.alloc(256 * 1024, 0x33))
    const target = join(dir, 'cancel.bin')
    const part = `${target}.part`
    const id = queue.enqueue({
      connectionId: 'c1',
      direction: 'download',
      remotePath: '/big.bin',
      localPath: target
    })
    await waitFor(() => existsSync(part) && statSync(part).size > 0)
    queue.cancel(id)
    await waitFor(() => collected.done.some((d) => d.transferId === id))
    expect(collected.done.find((d) => d.transferId === id)).toMatchObject({
      ok: false,
      error: '已取消'
    })
    await waitFor(() => !existsSync(part))
    expect(queue.list().some((t) => t.id === id)).toBe(false)
    expect(existsSync(target)).toBe(false)
  })

  it('上传失败后重试成功', async () => {
    const { queue, collected } = makeQueue(1, sftp)
    const local = join(dir, 'up.bin')
    const content = Buffer.alloc(64 * 1024, 0x44)
    writeFileSync(local, content)
    sftp.failWritesOnce.add('/remote/up.bin.part')
    const id = queue.enqueue({
      connectionId: 'c1',
      direction: 'upload',
      remotePath: '/remote/up.bin',
      localPath: local
    })
    await waitFor(() => collected.done.some((d) => d.transferId === id))
    expect(collected.done.find((d) => d.transferId === id)?.ok).toBe(false)
    expect(queue.list().find((t) => t.id === id)?.status).toBe('failed')
    expect(queue.retry(id)).toBe(true)
    await waitFor(() => collected.done.filter((d) => d.transferId === id && d.ok).length === 1)
    expect(sftp.files.get('/remote/up.bin')?.equals(content)).toBe(true)
    expect(sftp.files.has('/remote/up.bin.part')).toBe(false)
  })

  it('上传续传：远端 .part 决定本地读取偏移，完成后改名', async () => {
    const { queue, collected } = makeQueue(1, sftp)
    const local = join(dir, 'partial.bin')
    const content = Buffer.alloc(64 * 1024, 0x55)
    writeFileSync(local, content)
    // 预置已传一半的远端 .part
    sftp.files.set('/remote/partial.bin.part', content.subarray(0, 32 * 1024))
    const id = queue.enqueue({
      connectionId: 'c1',
      direction: 'upload',
      remotePath: '/remote/partial.bin',
      localPath: local
    })
    await waitFor(() => collected.done.some((d) => d.transferId === id))
    expect(collected.done.find((d) => d.transferId === id)?.ok).toBe(true)
    // 远端 .part 续传：以 r+ 从已有偏移打开，不重写已传内容
    expect(sftp.writeOpens.at(-1)).toMatchObject({
      path: '/remote/partial.bin.part',
      flags: 'r+',
      start: 32 * 1024
    })
    expect(sftp.files.get('/remote/partial.bin')?.equals(content)).toBe(true)
    expect(sftp.files.has('/remote/partial.bin.part')).toBe(false)
  })

  it('空文件上传：正常创建目标文件', async () => {
    const { queue, collected } = makeQueue(1, sftp)
    const local = join(dir, 'empty.txt')
    writeFileSync(local, '')
    const id = queue.enqueue({
      connectionId: 'c1',
      direction: 'upload',
      remotePath: '/remote/empty.txt',
      localPath: local
    })
    await waitFor(() => collected.done.some((d) => d.transferId === id))
    expect(collected.done.find((d) => d.transferId === id)?.ok).toBe(true)
    expect(sftp.files.get('/remote/empty.txt')?.length).toBe(0)
  })

  it('参数起止：start 事件先于进度事件广播', async () => {
    const { queue, collected } = makeQueue(1, sftp)
    sftp.files.set('/x.bin', Buffer.alloc(8 * 1024))
    const id = queue.enqueue({
      connectionId: 'c1',
      direction: 'download',
      remotePath: '/x.bin',
      localPath: join(dir, 'x.bin')
    })
    expect(collected.start.map((s) => s.transferId)).toContain(id)
    await waitFor(() => collected.progress.some((p) => p.transferId === id))
    const startIndex = collected.update.findIndex(
      (u) => u.transferId === id && u.status === 'queued'
    )
    expect(startIndex).toBe(0)
  })
})
