import { describe, expect, it } from 'vitest'
import { execSync, spawn, ChildProcessWithoutNullStreams } from 'child_process'
import { promises as fs } from 'fs'
import { tmpdir } from 'os'
import { join } from 'path'
import { ZmodemClient } from '../zmodem'

function hasBinary(name: string): boolean {
  try {
    execSync(`command -v ${name}`, { stdio: 'ignore' })
    return true
  } catch {
    return false
  }
}

const hasLrzsz = hasBinary('sz') && hasBinary('rz') && hasBinary('python3')

/**
 * lrzsz 必须跑在 PTY 上且 slave 端为 raw 模式：canonical 行缓冲会吞掉
 * 不含换行的 ZACK 帧，导致远端在首个 1KB 子包后停等。这里用 python
 * 建立 pty 并双向转发 stdin/stdout，等价于真实终端数据流。
 */
const PTY_RUN = `
import os, pty, sys, tty, select
pid, fd = pty.fork()
if pid == 0:
    tty.setraw(0)
    os.execvp(sys.argv[1], sys.argv[1:])
while True:
    try:
        r, _, _ = select.select([fd, 0], [], [])
    except InterruptedError:
        continue
    if fd in r:
        try:
            data = os.read(fd, 65536)
        except OSError:
            break
        if not data:
            break
        os.write(1, data)
    if 0 in r:
        data = os.read(0, 65536)
        if not data:
            break
        os.write(fd, data)
os.waitpid(pid, 0)
`

function spawnPty(argv: string[], cwd: string): ChildProcessWithoutNullStreams {
  return spawn('python3', ['-c', PTY_RUN, ...argv], { cwd })
}

function fakeFile(name: string, content: Buffer): File {
  return {
    name,
    size: content.length,
    lastModified: Date.now(),
    slice: (start: number, end: number) => ({
      arrayBuffer: async () => {
        const part = content.subarray(start, end)
        return part.buffer.slice(part.byteOffset, part.byteOffset + part.byteLength)
      }
    })
  } as unknown as File
}

function waitExit(proc: ChildProcessWithoutNullStreams): Promise<number | null> {
  return new Promise((resolve) => proc.on('exit', (code) => resolve(code)))
}

function timeout(ms: number, message: string): Promise<never> {
  return new Promise((_, reject) => setTimeout(() => reject(new Error(message)), ms))
}

async function makeTempDir(prefix: string): Promise<string> {
  return fs.mkdtemp(join(tmpdir(), prefix))
}

/**
 * 与真实 lrzsz 进程通过 stdin/stdout 管道互通：
 * 管道等价于终端数据流，验证协议实现的双向互操作性。
 * 本机无 lrzsz 时跳过（CI/其他机器）。
 */
describe.skipIf(!hasLrzsz)('与真实 lrzsz 互通', () => {
  it('sz 发送的文件可被完整接收', async () => {
    const srcDir = await makeTempDir('tx-zmodem-src-')
    const saveDir = await makeTempDir('tx-zmodem-save-')
    const payload = Buffer.from('hello zmodem '.repeat(20000))
    const src = join(srcDir, 'sample.log')
    await fs.writeFile(src, payload)

    const proc = spawnPty(['sz', '-b', src], srcDir)
    let resolveDone!: () => void
    let rejectDone!: (err: Error) => void
    const done = new Promise<void>((res, rej) => {
      resolveDone = res
      rejectDone = rej
    })
    let client!: ZmodemClient
    client = new ZmodemClient({
      writeTerminal: () => {},
      writeRemote: (bytes) => proc.stdin.write(Buffer.from(bytes)),
      pickFiles: async () => [],
      pickSaveDir: async () => saveDir,
      saveFile: async (dir, name, chunks) => {
        const target = join(dir, name)
        await fs.writeFile(target, Buffer.concat(chunks.map((c) => Buffer.from(c))))
        return target
      },
      onState: (state) => {
        if (state?.phase === 'pending-receive') void client.accept()
        if (state?.phase === 'done') resolveDone()
        if (state?.phase === 'error') rejectDone(new Error(state.message))
      }
    })
    proc.stdout.on('data', (chunk) => client.feed(new Uint8Array(chunk)))

    await Promise.race([done, timeout(20000, '接收超时')])
    await waitExit(proc)
    const saved = await fs.readFile(join(saveDir, 'sample.log'))
    expect(saved.equals(payload)).toBe(true)
    await fs.rm(srcDir, { recursive: true, force: true })
    await fs.rm(saveDir, { recursive: true, force: true })
  }, 30000)

  it('可向 rz 发送文件且远端完整落盘', async () => {
    const dir = await makeTempDir('tx-zmodem-rz-')
    const payload = Buffer.from('upload via zmodem '.repeat(20000))
    const proc = spawnPty(['rz', '-b'], dir)
    let resolveDone!: () => void
    let rejectDone!: (err: Error) => void
    const done = new Promise<void>((res, rej) => {
      resolveDone = res
      rejectDone = rej
    })
    let client!: ZmodemClient
    client = new ZmodemClient({
      writeTerminal: () => {},
      writeRemote: (bytes) => proc.stdin.write(Buffer.from(bytes)),
      pickFiles: async () => [fakeFile('up.txt', payload)],
      pickSaveDir: async () => null,
      saveFile: async () => '',
      onState: (state) => {
        if (state?.phase === 'pending-send') void client.accept()
        if (state?.phase === 'done') resolveDone()
        if (state?.phase === 'error') rejectDone(new Error(state.message))
      }
    })
    proc.stdout.on('data', (chunk) => client.feed(new Uint8Array(chunk)))

    await Promise.race([done, timeout(20000, '发送超时')])
    await waitExit(proc)
    const received = await fs.readFile(join(dir, 'up.txt'))
    expect(received.equals(payload)).toBe(true)
    await fs.rm(dir, { recursive: true, force: true })
  }, 30000)
})
