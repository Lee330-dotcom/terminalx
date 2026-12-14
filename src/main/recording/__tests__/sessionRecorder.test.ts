import { randomBytes } from 'crypto'
import { promises as fs } from 'fs'
import { tmpdir } from 'os'
import { join } from 'path'
import { afterEach, describe, expect, it } from 'vitest'
import { readEncryptedFile } from '../recordingCipher'
import { SessionRecorder, stripAnsi } from '../sessionRecorder'

const dirs: string[] = []

async function tempDir(): Promise<string> {
  const dir = await fs.mkdtemp(join(tmpdir(), 'txrec-test-'))
  dirs.push(dir)
  return dir
}

afterEach(async () => {
  while (dirs.length) {
    const dir = dirs.pop()
    if (dir) await fs.rm(dir, { recursive: true, force: true })
  }
})

interface Harness {
  recorder: SessionRecorder
  flags: { recordingEnabled: boolean; logEnabled: boolean }
  states: Array<[string, boolean]>
  clock: { value: number }
  key: Buffer
}

const STARTED = 1_700_000_000_000

function makeRecorder(dir: string): Harness {
  const flags = { recordingEnabled: true, logEnabled: false }
  const states: Array<[string, boolean]> = []
  const clock = { value: STARTED }
  const key = randomBytes(32)
  const recorder = new SessionRecorder({
    dir,
    key,
    flags: () => ({ ...flags }),
    onStateChange: (sessionId, active) => states.push([sessionId, active]),
    now: () => clock.value,
    log: () => undefined
  })
  return { recorder, flags, states, clock, key }
}

describe('SessionRecorder', () => {
  it('录制输出加密落盘，回读一致且文件不含明文', async () => {
    const dir = await tempDir()
    const { recorder, clock, key } = makeRecorder(dir)
    recorder.start('session-1', 'conn-1', { cols: 100, rows: 40 })
    recorder.output('session-1', Buffer.from('hello '))
    // list 会等待写链清空，保证第一个事件在 clock 前进前落盘
    await recorder.list()
    clock.value += 1500
    recorder.output('session-1', Buffer.from('world'))
    recorder.stop('session-1')

    const summaries = await recorder.list()
    expect(summaries).toHaveLength(1)
    const summary = summaries[0]
    expect(summary.connectionId).toBe('conn-1')
    expect(summary.startedAt).toBe(STARTED)
    expect(summary.durationMs).toBe(1500)
    expect(summary.cols).toBe(100)
    expect(summary.rows).toBe(40)
    expect(summary.sizeBytes).toBeGreaterThan(0)

    const data = await recorder.read(summary.id)
    expect(data).not.toBeNull()
    expect(data?.meta.sessionId).toBe('session-1')
    const text = data?.events
      .map((event) => Buffer.from(event.d, 'base64').toString('utf8'))
      .join('')
    expect(text).toBe('hello world')
    expect(data?.events[0].t).toBe(0)
    expect(data?.events[1].t).toBe(1500)

    const raw = await fs.readFile(join(dir, `${summary.id}.txrec`))
    expect(raw.includes(Buffer.from('hello'))).toBe(false)
    // 换一把密钥读同一文件必须解密失败
    expect(await readEncryptedFile(join(dir, `${summary.id}.txrec`), randomBytes(32))).toBeNull()
    expect(key.length).toBe(32)
  })

  it('两个开关都关闭时不产生录制文件', async () => {
    const dir = await tempDir()
    const { recorder, flags } = makeRecorder(dir)
    flags.recordingEnabled = false
    flags.logEnabled = false
    recorder.start('session-2', 'conn-1')
    recorder.output('session-2', Buffer.from('ignored'))
    recorder.stop('session-2')

    expect(await recorder.list()).toHaveLength(0)
    expect(await fs.readdir(dir)).toHaveLength(0)
  })

  it('录制/日志开关中途切换会收尾当前文件并按新开关重开', async () => {
    const dir = await tempDir()
    const { recorder, flags, states } = makeRecorder(dir)
    recorder.start('session-3', 'conn-1')
    recorder.output('session-3', Buffer.from('only-recorded\n'))
    await recorder.list()

    flags.recordingEnabled = false
    flags.logEnabled = true
    recorder.output('session-3', Buffer.from('only-logged\n'))
    await recorder.list()
    recorder.stop('session-3')

    expect(states).toEqual([
      ['session-3', true],
      ['session-3', false]
    ])
    const summaries = await recorder.list()
    expect(summaries).toHaveLength(1)
    const logs = (await fs.readdir(dir)).filter((name) => name.endsWith('.log'))
    expect(logs).toHaveLength(1)
    const logText = await fs.readFile(join(dir, logs[0]), 'utf8')
    expect(logText).toContain('only-logged')
    expect(logText).not.toContain('only-recorded')
  })

  it('纯文本日志去除 ANSI 控制序列', async () => {
    expect(stripAnsi('\x1b[1;32mOK\x1b[0m \x1b]0;title\x07done')).toBe('OK done')

    const dir = await tempDir()
    const { recorder, flags } = makeRecorder(dir)
    flags.recordingEnabled = false
    flags.logEnabled = true
    recorder.start('session-4', 'conn-1')
    recorder.output('session-4', Buffer.from('\x1b[31mred\x1b[0m line\n'))
    recorder.stop('session-4')
    await recorder.list()

    const logs = (await fs.readdir(dir)).filter((name) => name.endsWith('.log'))
    expect(logs).toHaveLength(1)
    expect(await fs.readFile(join(dir, logs[0]), 'utf8')).toBe('red line\n')
  })

  it('导出 asciinema v2：头行 + 事件行，跨事件多字节字符不截断', async () => {
    const dir = await tempDir()
    const { recorder, clock } = makeRecorder(dir)
    const full = Buffer.from('中文')
    recorder.start('session-5', 'conn-1', { cols: 80, rows: 24 })
    // '中' 3 字节后人为切断，让 '文' 的首字节落在下一个事件里
    recorder.output('session-5', full.subarray(0, 4))
    await recorder.list()
    clock.value += 500
    recorder.output('session-5', full.subarray(4))
    recorder.stop('session-5')

    const summaries = await recorder.list()
    expect(summaries).toHaveLength(1)
    const cast = await recorder.buildAsciinema(summaries[0].id, 'demo')
    expect(cast).not.toBeNull()
    const lines = (cast ?? '').trimEnd().split('\n')
    const header = JSON.parse(lines[0])
    expect(header.version).toBe(2)
    expect(header.width).toBe(80)
    expect(header.height).toBe(24)
    expect(header.title).toBe('demo')
    expect(header.timestamp).toBe(Math.floor(STARTED / 1000))

    const tail = lines.slice(1).map((line) => JSON.parse(line))
    for (const entry of tail) {
      expect(entry).toHaveLength(3)
      expect(typeof entry[0]).toBe('number')
      expect(entry[1]).toBe('o')
      expect(typeof entry[2]).toBe('string')
    }
    expect(tail.map((entry) => entry[2]).join('')).toBe('中文')
    expect(tail[1][0]).toBe(0.5)
  })

  it('损坏或半截录制文件被忽略，删除会清理录制与日志', async () => {
    const dir = await tempDir()
    const { recorder } = makeRecorder(dir)
    recorder.start('session-6', 'conn-1')
    recorder.output('session-6', Buffer.from('data'))
    recorder.stop('session-6')
    await fs.writeFile(join(dir, 'broken.txrec'), 'not-a-valid-recording')
    await fs.writeFile(join(dir, 'truncated.txrec'), Buffer.alloc(10))

    const summaries = await recorder.list()
    expect(summaries).toHaveLength(1)
    expect(await recorder.read('broken')).toBeNull()
    expect(await recorder.read('../escape')).toBeNull()

    const logName = `${summaries[0].id}.log`
    await fs.writeFile(join(dir, logName), 'x')
    await recorder.delete(summaries[0].id)
    expect(await recorder.list()).toHaveLength(0)
    const names = await fs.readdir(dir)
    expect(names).not.toContain(`${summaries[0].id}.txrec`)
    expect(names).not.toContain(logName)
    expect(names).toContain('broken.txrec')
  })

  it('首个输出前上报的尺寸写入录制元数据', async () => {
    const dir = await tempDir()
    const { recorder } = makeRecorder(dir)
    recorder.start('session-7', 'conn-1')
    recorder.size('session-7', 132, 43)
    recorder.output('session-7', Buffer.from('x'))
    recorder.stop('session-7')

    const summaries = await recorder.list()
    expect(summaries[0].cols).toBe(132)
    expect(summaries[0].rows).toBe(43)
  })
})
