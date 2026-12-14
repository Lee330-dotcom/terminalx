import { describe, expect, it } from 'vitest'
import { mkdtempSync, openSync, closeSync, truncateSync, rmSync } from 'fs'
import { tmpdir } from 'os'
import { join } from 'path'
import { Writable } from 'stream'
import type { ConnectionManager } from '../connectionManager'
import {
  DEFAULT_MAX_TRANSFER_BYTES,
  describeSizeLimitError,
  formatBytes,
  SftpService,
  TransferEventSink
} from '../sftpService'

/** 构造一个只包含 SFTP 通道的假连接管理器。 */
function makeFakeSsh(): { ssh: ConnectionManager; sftp: Record<string, unknown> } {
  const sftp: Record<string, unknown> = {
    end: () => undefined,
    stat: (_path: string, cb: (err: Error | null, attrs?: unknown) => void) =>
      cb(new Error('ENOENT')),
    unlink: (_path: string, cb: (err?: Error | null) => void) => cb(null),
    rename: (_from: string, _to: string, cb: (err?: Error | null) => void) => cb(null),
    createWriteStream: () =>
      new Writable({
        write(_chunk, _enc, cb) {
          cb()
        }
      })
  }
  const ssh = {
    acquireIsolated: async () => ({
      client: {
        sftp: (cb: (err: Error | null, s: unknown) => void) => cb(null, sftp)
      },
      release: () => undefined
    })
  } as unknown as ConnectionManager
  return { ssh, sftp }
}

function makeSink(): TransferEventSink & { done: Array<{ ok: boolean; error?: string }> } {
  const done: Array<{ ok: boolean; error?: string }> = []
  return {
    done,
    emitStart: () => undefined,
    emitProgress: () => undefined,
    emitDone: (ev) => done.push({ ok: ev.ok, error: ev.error }),
    emitUpdate: () => undefined
  }
}

/** 创建指定大小的稀疏文件，用于验证大文件体积判断（不实际占用磁盘）。 */
function makeSparseFile(dir: string, name: string, size: number): string {
  const path = join(dir, name)
  const fd = openSync(path, 'w')
  closeSync(fd)
  truncateSync(path, size)
  return path
}

describe('传输体积格式化', () => {
  it('按 1024 进位输出可读体积', () => {
    expect(formatBytes(512)).toBe('512 B')
    expect(formatBytes(1024)).toBe('1 KB')
    expect(formatBytes(1536)).toBe('1.5 KB')
    expect(formatBytes(1024 * 1024)).toBe('1 MB')
    expect(formatBytes(1024 * 1024 * 1024)).toBe('1 GB')
  })

  it('失败原因同时给出文件实际大小与当前上限', () => {
    const msg = describeSizeLimitError(100.1 * 1024 * 1024, 100 * 1024 * 1024)
    expect(msg).toContain('100.1 MB')
    expect(msg).toContain('100 MB')
  })
})

describe('单文件传输上限', () => {
  it('未注入上限设置时使用 1024 MB 默认值', () => {
    expect(DEFAULT_MAX_TRANSFER_BYTES).toBe(1024 * 1024 * 1024)
  })

  it('文件大小等于上限时允许传输', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'tx-limit-'))
    try {
      const { ssh } = makeFakeSsh()
      const sink = makeSink()
      const service = new SftpService(ssh, sink, undefined, async () => 1024)
      const local = makeSparseFile(dir, 'equal.bin', 1024)
      const result = await service.uploadAndWait('c1', local, '/remote/equal.bin')
      expect(result.ok).toBe(true)
      expect(sink.done[0]?.ok).toBe(true)
    } finally {
      rmSync(dir, { recursive: true, force: true })
    }
  })

  it('文件大小超过上限时拒绝传输并给出原因，且未传输任何字节', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'tx-limit-'))
    try {
      const { ssh } = makeFakeSsh()
      const sink = makeSink()
      const service = new SftpService(ssh, sink, undefined, async () => 1024 * 1024)
      const local = makeSparseFile(dir, 'over.bin', 1024 * 1024 + 512 * 1024)
      const result = await service.uploadAndWait('c1', local, '/remote/over.bin')
      expect(result.ok).toBe(false)
      expect(result.bytesTransferred).toBe(0)
      expect(result.message).toContain('1.5 MB')
      expect(result.message).toContain('1 MB')
      expect(sink.done[0]?.ok).toBe(false)
      expect(sink.done[0]?.error).toContain('超过传输上限')
    } finally {
      rmSync(dir, { recursive: true, force: true })
    }
  })

  it('上限由设置决定：100 MB 上限下 2 MB 文件允许传输', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'tx-limit-'))
    try {
      const { ssh } = makeFakeSsh()
      const sink = makeSink()
      const service = new SftpService(ssh, sink, undefined, async () => 100 * 1024 * 1024)
      const local = makeSparseFile(dir, 'small.bin', 2 * 1024 * 1024)
      const result = await service.uploadAndWait('c1', local, '/remote/small.bin')
      expect(result.ok).toBe(true)
    } finally {
      rmSync(dir, { recursive: true, force: true })
    }
  })

  it('读取上限失败时回落到默认上限（1 GB）', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'tx-limit-'))
    try {
      const { ssh } = makeFakeSsh()
      const sink = makeSink()
      const service = new SftpService(ssh, sink, undefined, async () => {
        throw new Error('读取设置失败')
      })
      const local = makeSparseFile(dir, 'huge.bin', 1024 * 1024 * 1024 + 1)
      const result = await service.uploadAndWait('c1', local, '/remote/huge.bin')
      expect(result.ok).toBe(false)
      expect(result.message).toContain('1 GB')
    } finally {
      rmSync(dir, { recursive: true, force: true })
    }
  })

  it('非法上限值回落到默认上限', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'tx-limit-'))
    try {
      const { ssh } = makeFakeSsh()
      const sink = makeSink()
      const service = new SftpService(ssh, sink, undefined, async () => 0)
      const local = makeSparseFile(dir, 'huge2.bin', 1024 * 1024 * 1024 + 1)
      const result = await service.uploadAndWait('c1', local, '/remote/huge2.bin')
      expect(result.ok).toBe(false)
      expect(result.message).toContain('1 GB')
    } finally {
      rmSync(dir, { recursive: true, force: true })
    }
  })
})
