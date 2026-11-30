import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { EventEmitter } from 'events'
import { createConnection, Server } from 'net'
import { Client, ClientChannel } from 'ssh2'
import { TunnelInput, TunnelState } from '@shared/types'
import { ClientHandle, ConnectionManager } from '../connectionManager'
import { TunnelService } from '../tunnelService'
import { TunnelStore } from '../../store/tunnelStore'
import { mkdtempSync, rmSync } from 'fs'
import { join } from 'path'
import { tmpdir } from 'os'
import { Readable } from 'stream'

class FakeChannel extends Readable {
  writable = true
  readable = true
  private _writeBufs: Buffer[] = []
  closed = false
  write(chunk: Buffer): boolean {
    this._writeBufs.push(chunk)
    return true
  }
  getWritten(): Buffer {
    return Buffer.concat(this._writeBufs)
  }
  close(): void {
    this.closed = true
    this.emit('close')
  }
  end(): void {
    this.emit('end')
  }
  _read(): void {}
}

class FakeClient extends EventEmitter {
  forwardOut = vi.fn(
    (_srcIP: string, _srcPort: number, _dstIP: string, _dstPort: number, cb: (err: Error | null, stream?: ClientChannel) => void) => {
      const channel = new FakeChannel() as unknown as ClientChannel
      cb(null, channel)
      return channel
    }
  )
  forwardIn = vi.fn((_addr: string, port: number, cb: (err: Error | null, realPort?: number) => void) => {
    cb(null, port)
  })
  unforwardIn = vi.fn()
}

function makeInput(overrides: Partial<TunnelInput> = {}): TunnelInput {
  return {
    name: 'test',
    connectionId: 'conn-1',
    type: 'local',
    listenHost: '127.0.0.1',
    listenPort: 0,
    targetHost: '127.0.0.1',
    targetPort: 80,
    autoReconnect: false,
    autoStart: false,
    ...overrides
  }
}

describe('TunnelService', () => {
  let dir: string
  let store: TunnelStore
  let fakeClient: FakeClient
  let fakeHandle: ClientHandle
  let fakeConnections: ConnectionManager
  let states: TunnelState[]
  let service: TunnelService

  beforeEach(() => {
    dir = mkdtempSync(join(tmpdir(), 'tx-tunnel-'))
    store = new TunnelStore(join(dir, 'tunnels.json'))
    fakeClient = new FakeClient()
    fakeHandle = {
      client: fakeClient as unknown as Client,
      release: vi.fn(),
      drop: vi.fn()
    }
    fakeConnections = {
      acquire: vi.fn(async () => fakeHandle),
      isOnline: vi.fn()
    } as unknown as ConnectionManager
    states = []
    service = new TunnelService(
      fakeConnections,
      { emitState: (s) => states.push(s) },
      store
    )
  })

  afterEach(async () => {
    try {
      await service.dispose()
    } catch {}
    rmSync(dir, { recursive: true, force: true })
  })

  it('创建隧道后状态为 stopped', async () => {
    const state = await service.create(makeInput())
    expect(state.status).toBe('stopped')
    expect(state.config.name).toBe('test')
  })

  it('本地隧道启动后监听端口，连接触发 forwardOut', async () => {
    const created = await service.create(makeInput({ type: 'local', targetPort: 3306 }))
    const running = await service.start(created.config.id)
    expect(running.status).toBe('running')
    expect(running.boundPort).toBeGreaterThan(0)

    const clientSocket = createConnection(running.boundPort!, '127.0.0.1')
    await new Promise<void>((resolve, reject) => {
      clientSocket.once('connect', resolve)
      clientSocket.once('error', reject)
    })
    // 给 server 连接事件处理留出时间
    await new Promise<void>((resolve) => setTimeout(resolve, 100))
    // forwardOut 被调用，目标为远端 127.0.0.1:3306
    expect(fakeClient.forwardOut).toHaveBeenCalledWith(
      '127.0.0.1',
      0,
      '127.0.0.1',
      3306,
      expect.any(Function)
    )

    clientSocket.end()
    await service.stop(created.config.id)
  })

  it('本地隧道流量被正确计数', async () => {
    const created = await service.create(makeInput({ type: 'local' }))
    await service.start(created.config.id)
    const state = states[states.length - 1]
    expect(state.status).toBe('running')

    const clientSocket = createConnection(state.boundPort!, '127.0.0.1')
    await new Promise<void>((resolve, reject) => {
      clientSocket.once('connect', resolve)
      clientSocket.once('error', reject)
    })
    await new Promise<void>((resolve) => setTimeout(resolve, 100))

    const channel = fakeClient.forwardOut.mock.results[0].value as FakeChannel
    clientSocket.write('hello')
    channel.push(Buffer.from('world'))

    // 直接读取当前状态，避免依赖流量推送定时器
    const current = (await service.list()).find((s) => s.config.id === created.config.id)
    expect(current?.bytesUp).toBe(5)
    expect(current?.bytesDown).toBe(5)

    clientSocket.end()
    await service.stop(created.config.id)
  })

  it('远程隧道启动后调用 forwardIn，收到 forwarded-tcpip 时连接本地目标', async () => {
    const created = await service.create(
      makeInput({
        type: 'remote',
        listenHost: '0.0.0.0',
        listenPort: 9090,
        targetHost: '127.0.0.1',
        targetPort: 8080
      })
    )
    const running = await service.start(created.config.id)
    expect(running.status).toBe('running')
    expect(fakeClient.forwardIn).toHaveBeenCalledWith('0.0.0.0', 9090, expect.any(Function))

    // 模拟服务端来一个远端连接
    const channel = new FakeChannel() as unknown as ClientChannel
    ;(fakeClient as any).emit('forwarded-tcpip', {}, () => channel, () => {})

    // 需要让本地 connect 完成；这里只是验证没有抛错且 forwardIn 已启用
    await service.stop(created.config.id)
    expect(fakeClient.unforwardIn).toHaveBeenCalled()
  })

  it('动态隧道启动后提供 SOCKS5 代理并转发到请求目标', async () => {
    const created = await service.create(makeInput({ type: 'dynamic', listenPort: 0, targetHost: '', targetPort: 0 }))
    const running = await service.start(created.config.id)
    expect(running.status).toBe('running')

    const clientSocket = createConnection(running.boundPort!, '127.0.0.1')
    await new Promise<void>((resolve, reject) => {
      clientSocket.once('connect', resolve)
      clientSocket.once('error', reject)
    })

    // SOCKS5 握手：版本 + nmethods + 方法
    clientSocket.write(Buffer.from([0x05, 0x01, 0x00]))
    const serverMethodsReply = await new Promise<Buffer>((resolve) => clientSocket.once('data', resolve))
    expect(serverMethodsReply).toEqual(Buffer.from([0x05, 0x00]))

    // CONNECT 请求：IPv4 127.0.0.1:8443
    clientSocket.write(Buffer.from([0x05, 0x01, 0x00, 0x01, 127, 0, 0, 1, 0x20, 0xfb]))
    const serverConnectReply = await new Promise<Buffer>((resolve) => clientSocket.once('data', resolve))
    expect(serverConnectReply[1]).toBe(0x00) // 成功
    await new Promise<void>((resolve) => process.nextTick(resolve))

    expect(fakeClient.forwardOut).toHaveBeenCalledWith(
      '127.0.0.1',
      0,
      '127.0.0.1',
      8443,
      expect.any(Function)
    )

    clientSocket.end()
    await service.stop(created.config.id)
  })

  it('停止后状态为 stopped，连接池引用被释放', async () => {
    const created = await service.create(makeInput())
    await service.start(created.config.id)
    await service.stop(created.config.id)
    const state = states[states.length - 1]
    expect(state.status).toBe('stopped')
    expect(fakeHandle.release).toHaveBeenCalled()
  })

  it('自动重连：连接断开后进入错误状态并按退避重试', async () => {
    const created = await service.create(makeInput({ autoReconnect: true }))
    await service.start(created.config.id)
    expect(states[states.length - 1].status).toBe('running')

    fakeClient.emit('close')
    expect(states[states.length - 1].status).toBe('error')

    // 第一次重试在 1s 后，用轮询等待实际重试发生
    fakeClient.forwardOut.mockClear()
    const start = Date.now()
    while ((fakeConnections.acquire as ReturnType<typeof vi.fn>).mock.calls.length < 2) {
      if (Date.now() - start > 3000) throw new Error('auto-reconnect timeout')
      await new Promise<void>((resolve) => setTimeout(resolve, 50))
    }
    expect(fakeConnections.acquire).toHaveBeenCalledTimes(2)
  })

  it('端口被占用时返回错误状态', async () => {
    const server = new Server()
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve))
    const port = (server.address() as { port: number }).port

    const created = await service.create(makeInput({ listenPort: port }))
    await service.start(created.config.id)
    const state = states[states.length - 1]
    expect(state.status).toBe('error')
    expect(state.errorMessage).toMatch(/EADDRINUSE|address already in use/i)

    await new Promise<void>((resolve) => server.close(() => resolve()))
  })
})
