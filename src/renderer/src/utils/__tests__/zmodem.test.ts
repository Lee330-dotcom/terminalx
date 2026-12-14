import { describe, expect, it, vi } from 'vitest'
import { ZmodemClient, ZmodemHooks, ZmodemState } from '../zmodem'

interface FakeSession {
  type: 'send' | 'receive'
  handlers: Record<string, ((...args: unknown[]) => void)[]>
  start: ReturnType<typeof vi.fn>
  send_offer: ReturnType<typeof vi.fn>
  close: ReturnType<typeof vi.fn>
  abort: ReturnType<typeof vi.fn>
  aborted(): boolean
  on(event: string, cb: (...args: unknown[]) => void): void
  emit(event: string, ...args: unknown[]): void
}

function makeSession(type: 'send' | 'receive'): FakeSession {
  let aborted = false
  const session: FakeSession = {
    type,
    handlers: {},
    start: vi.fn(async () => undefined),
    send_offer: vi.fn(async () => makeTransfer()),
    close: vi.fn(async () => undefined),
    abort: vi.fn(() => {
      aborted = true
    }),
    aborted: () => aborted,
    on(event, cb) {
      ;(session.handlers[event] ??= []).push(cb)
    },
    emit(event, ...args) {
      for (const cb of session.handlers[event] ?? []) cb(...args)
    }
  }
  return session
}

function makeTransfer() {
  return {
    send: vi.fn(),
    end: vi.fn(async () => undefined),
    get_offset: () => 0,
    get_details: () => ({})
  }
}

function makeDetection(role: 'send' | 'receive', session: FakeSession) {
  return {
    confirm: vi.fn(() => session),
    deny: vi.fn(),
    get_session_role: () => role,
    is_valid: () => true
  }
}

function makeFile(name: string, content: number[]): File {
  const bytes = new Uint8Array(content)
  return {
    name,
    size: bytes.length,
    lastModified: Date.now(),
    slice: (start: number, end: number) => ({
      arrayBuffer: async () => bytes.slice(start, end).buffer
    })
  } as unknown as File
}

interface Harness {
  client: ZmodemClient
  states: (ZmodemState | null)[]
  terminal: Uint8Array[]
  remote: Uint8Array[]
  fireDetect(role: 'send' | 'receive', session: FakeSession): ReturnType<typeof makeDetection>
  fireRetract(): void
}

function makeHarness(overrides: Partial<ZmodemHooks> = {}): Harness {
  const states: (ZmodemState | null)[] = []
  const terminal: Uint8Array[] = []
  const remote: Uint8Array[] = []
  let options: {
    on_detect(d: unknown): void
    on_retract(): void
    to_terminal(o: number[]): void
  } | null = null
  const hooks: ZmodemHooks = {
    writeTerminal: (bytes) => terminal.push(bytes),
    writeRemote: (bytes) => remote.push(bytes),
    pickFiles: async () => [],
    pickSaveDir: async () => null,
    saveFile: async (_dir, name) => `/save/${name}`,
    onState: (state) => states.push(state),
    ...overrides
  }
  const client = new ZmodemClient(hooks, (opts) => {
    options = opts as never
    return {
      consume: (input) => options!.to_terminal(Array.from(input as Uint8Array))
    }
  })
  return {
    client,
    states,
    terminal,
    remote,
    fireDetect: (role, session) => {
      const detection = makeDetection(role, session)
      options!.on_detect(detection)
      return detection
    },
    fireRetract: () => options!.on_retract()
  }
}

const flush = () => new Promise((resolve) => setTimeout(resolve, 0))

describe('ZmodemClient 状态机', () => {
  it('普通输出透传，不进入忙态', () => {
    const h = makeHarness()
    const data = new TextEncoder().encode('hello world\n')
    h.client.feed(data)
    expect(h.terminal[0]).toEqual(data)
    expect(h.client.busy).toBe(false)
    expect(h.states).toHaveLength(0)
  })

  it('检测到远端 rz（send 角色）进入待发送，取消则 deny 中止', () => {
    const h = makeHarness()
    const session = makeSession('send')
    const detection = h.fireDetect('send', session)
    expect(h.states.at(-1)).toMatchObject({ phase: 'pending-send' })
    expect(h.client.busy).toBe(true)
    h.client.cancel()
    expect(detection.deny).toHaveBeenCalled()
    expect(h.states.at(-1)).toBeNull()
  })

  it('待发送取消后不再保持忙态', () => {
    const h = makeHarness()
    h.fireDetect('send', makeSession('send'))
    h.client.cancel()
    expect(h.client.busy).toBe(false)
  })

  it('确认发送：选择空文件列表时优雅 close 并复位', async () => {
    const h = makeHarness({ pickFiles: async () => [] })
    const session = makeSession('send')
    h.fireDetect('send', session)
    await h.client.accept()
    await flush()
    expect(session.close).toHaveBeenCalled()
    expect(h.client.currentState).toBeNull()
  })

  it('发送单个文件：send_offer + 分片 + close，最终 done', async () => {
    const file = makeFile('a.txt', [1, 2, 3, 4, 5])
    const transfer = makeTransfer()
    const session = makeSession('send')
    session.send_offer = vi.fn(async () => transfer)
    const h = makeHarness({ pickFiles: async () => [file] })
    h.fireDetect('send', session)
    await h.client.accept()
    await flush()
    expect(session.send_offer).toHaveBeenCalledWith(
      expect.objectContaining({ name: 'a.txt', size: 5, files_remaining: 1, bytes_remaining: 5 })
    )
    expect(transfer.end).toHaveBeenCalledTimes(1)
    const sentChunk = (transfer.end.mock.calls[0] as unknown[])[0] as Uint8Array
    expect(new Uint8Array(sentChunk)).toEqual(new Uint8Array([1, 2, 3, 4, 5]))
    expect(session.close).toHaveBeenCalled()
    expect(h.states.at(-1)).toMatchObject({ phase: 'done' })
  })

  it('确认接收：offer 落盘并展示保存路径', async () => {
    const saveFile = vi.fn(async () => '/save/x.log')
    const h = makeHarness({ pickSaveDir: async () => '/save', saveFile })
    const session = makeSession('receive')
    h.fireDetect('receive', session)
    await h.client.accept()
    expect(session.start).toHaveBeenCalled()
    const offer = {
      get_details: () => ({ name: 'x.log', size: 4, files_remaining: 1 }),
      accept: vi.fn(async () => [new Uint8Array([1, 2, 3, 4])]),
      skip: vi.fn(),
      on: vi.fn()
    }
    session.emit('offer', offer)
    await flush()
    await flush()
    expect(saveFile).toHaveBeenCalledWith('/save', 'x.log', [expect.any(Uint8Array)])
    session.emit('session_end')
    expect(h.states.at(-1)).toMatchObject({ phase: 'done', message: '/save/x.log' })
  })

  it('接收时取消会话：abort 并进入 canceled', async () => {
    const h = makeHarness()
    const session = makeSession('receive')
    h.fireDetect('receive', session)
    await h.client.accept()
    h.client.cancel()
    expect(session.abort).toHaveBeenCalled()
    expect(h.states.at(-1)).toMatchObject({ phase: 'canceled' })
  })
})

describe('真 zmodem.js 检测冒烟（lrzsz 经典帧）', () => {
  function makeReal() {
    const terminal: Uint8Array[] = []
    const states: (ZmodemState | null)[] = []
    const client = new ZmodemClient({
      writeTerminal: (bytes) => terminal.push(bytes),
      writeRemote: () => {},
      pickFiles: async () => [],
      pickSaveDir: async () => null,
      saveFile: async () => '',
      onState: (state) => states.push(state)
    })
    return { client, terminal, states }
  }

  it('sz 的 ZRQINIT 帧识别为待接收', () => {
    const { client, states } = makeReal()
    client.feed(new Uint8Array(Buffer.from('**\x18B00000000000000\r\n', 'binary')))
    expect(states.at(-1)).toMatchObject({ phase: 'pending-receive' })
  })

  it('rz 的 ZRINIT 帧识别为待发送', () => {
    const { client, states } = makeReal()
    const frame = 'rz waiting to receive.\r\n\x18**\x18B0100000023be50\r\x8a\x11'
    client.feed(new Uint8Array(Buffer.from(frame, 'binary')))
    expect(states.at(-1)).toMatchObject({ phase: 'pending-send' })
  })

  it('普通文本不触发检测并原样落屏', () => {
    const { client, terminal, states } = makeReal()
    const text = new TextEncoder().encode('total 24\n-rw-r--r-- 1 root root 0 f\n')
    client.feed(text)
    expect(states).toHaveLength(0)
    expect(Buffer.concat(terminal)).toEqual(Buffer.from(text))
  })
})
