import { createConnection, createServer, Server, Socket } from 'net'
import { Client, ClientChannel } from 'ssh2'
import {
  TunnelConfig,
  TunnelInput,
  TunnelState,
  TunnelType
} from '@shared/types'
import { ClientHandle, ConnectionManager } from './connectionManager'
import { forwardOut } from './jumpChain'
import { TunnelStore } from '../store/tunnelStore'

const TRAFFIC_INTERVAL_MS = 1000
const MAX_RETRY_DELAY_MS = 30_000

export interface TunnelEventSink {
  emitState(state: TunnelState): void
}

interface ActiveTunnel {
  config: TunnelConfig
  state: TunnelState
  /** 从连接池拿到的连接句柄，停止时 release */
  handle: ClientHandle | null
  /** local / dynamic 的本地监听服务 */
  server: Server | null
  /** remote 的转发取消函数（移除事件监听 + unforwardIn） */
  forwardInCancel: (() => void) | null
  /** 当前活跃的本地 socket / ssh2 通道，停止时强制关闭 */
  connections: Set<Socket | ClientChannel>
  /** 自动重连退避计数 */
  retryCount: number
  /** 自动重连定时器 */
  retryTimer?: NodeJS.Timeout
  /** 流量推送定时器 */
  trafficTimer?: NodeJS.Timeout
  /** 是否由用户主动触发停止（避免服务器意外关闭时误触发重连） */
  stopping: boolean
}

/** 把隧道类型转换为用户可读短标签。 */
export function tunnelTypeLabel(type: TunnelType): string {
  switch (type) {
    case 'local':
      return '本地转发'
    case 'remote':
      return '远程转发'
    case 'dynamic':
      return '动态转发'
  }
}

/**
 * 端口转发隧道服务。
 *
 * 三类隧道：
 * - local:  本机监听 -> client.forwardOut -> 远端目标
 * - remote: client.forwardIn -> 远端监听 -> 本机目标
 * - dynamic: 本机 SOCKS5 代理 -> 按请求 forwardOut -> 任意目标
 *
 * 所有隧道复用 ConnectionManager 的连接池：acquire 拿到句柄，停止时 release，
 * 因此同一台主机的终端、SFTP、隧道共用同一条底层 SSH 连接。
 */
export class TunnelService {
  private active = new Map<string, ActiveTunnel>()

  constructor(
    private readonly connections: ConnectionManager,
    private readonly sink: TunnelEventSink,
    private readonly store: TunnelStore
  ) {}

  /** 读取全部隧道定义并附上运行时状态。 */
  async list(): Promise<TunnelState[]> {
    const configs = await this.store.list()
    return configs.map((config) => this.getOrCreateActive(config).state)
  }

  async create(input: TunnelInput): Promise<TunnelState> {
    this.validateInput(input)
    const config = await this.store.create(input)
    return this.getOrCreateActive(config).state
  }

  async update(id: string, input: TunnelInput): Promise<TunnelState> {
    this.validateInput(input)
    const active = this.active.get(id)
    if (active) {
      // 修改前先停掉，避免运行中的隧道目标与配置不一致
      await this.doStop(active)
    }
    const config = await this.store.update(id, input)
    const next = this.getOrCreateActive(config)
    next.state.status = 'stopped'
    next.state.errorMessage = undefined
    next.state.boundPort = undefined
    next.state.startedAt = undefined
    this.emitState(next)
    return next.state
  }

  async remove(id: string): Promise<void> {
    const active = this.active.get(id)
    if (active) {
      await this.doStop(active)
      this.active.delete(id)
    }
    await this.store.remove(id)
  }

  async start(id: string): Promise<TunnelState> {
    const configs = await this.store.list()
    const config = configs.find((c) => c.id === id)
    if (!config) throw new Error(`隧道不存在: ${id}`)
    const active = this.getOrCreateActive(config)

    if (active.state.status === 'running' || active.state.status === 'starting') {
      return active.state
    }

    this.clearRetry(active)
    active.retryCount = 0
    active.stopping = false
    active.state.status = 'starting'
    active.state.errorMessage = undefined
    active.state.startedAt = Date.now()
    this.emitState(active)

    try {
      await this.runTunnel(active)
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err)
      active.state.status = 'error'
      active.state.errorMessage = message
      this.emitState(active)
      if (active.config.autoReconnect) {
        this.scheduleReconnect(active)
      }
    }
    return active.state
  }

  async stop(id: string): Promise<TunnelState> {
    const active = this.active.get(id)
    if (!active) {
      const configs = await this.store.list()
      const config = configs.find((c) => c.id === id)
      if (!config) throw new Error(`隧道不存在: ${id}`)
      return this.getOrCreateActive(config).state
    }
    await this.doStop(active)
    return active.state
  }

  /** 应用启动后，把标记为 autoStart 的隧道拉起。 */
  async restore(): Promise<void> {
    const configs = await this.store.list()
    for (const config of configs) {
      if (!config.autoStart) continue
      const active = this.getOrCreateActive(config)
      if (active.state.status === 'running' || active.state.status === 'starting') continue
      void this.start(config.id)
    }
  }

  /** 应用退出前停止所有隧道。 */
  async dispose(): Promise<void> {
    for (const active of [...this.active.values()]) {
      await this.doStop(active)
    }
  }

  private validateInput(input: TunnelInput): void {
    if (!input.name.trim()) throw new Error('隧道名称不能为空')
    if (!input.connectionId) throw new Error('必须选择绑定的连接')
    if (input.listenPort < 0 || input.listenPort > 65535) {
      throw new Error('监听端口必须在 0-65535 之间')
    }
    if (input.type !== 'dynamic') {
      if (input.targetPort < 1 || input.targetPort > 65535) {
        throw new Error('目标端口必须在 1-65535 之间')
      }
    }
  }

  private getOrCreateActive(config: TunnelConfig): ActiveTunnel {
    let active = this.active.get(config.id)
    if (!active) {
      active = {
        config,
        state: {
          config,
          status: 'stopped',
          bytesUp: 0,
          bytesDown: 0,
          activeConnections: 0
        },
        handle: null,
        server: null,
        forwardInCancel: null,
        connections: new Set(),
        retryCount: 0,
        stopping: false
      }
      this.active.set(config.id, active)
    } else {
      active.config = config
      active.state.config = config
    }
    return active
  }

  private emitState(active: ActiveTunnel): void {
    this.sink.emitState({ ...active.state })
  }

  private startTrafficTimer(active: ActiveTunnel): void {
    if (active.trafficTimer) return
    active.trafficTimer = setInterval(() => {
      if (active.state.status === 'running') {
        this.emitState(active)
      }
    }, TRAFFIC_INTERVAL_MS)
  }

  private stopTrafficTimer(active: ActiveTunnel): void {
    if (active.trafficTimer) {
      clearInterval(active.trafficTimer)
      active.trafficTimer = undefined
    }
  }

  private clearRetry(active: ActiveTunnel): void {
    if (active.retryTimer) {
      clearTimeout(active.retryTimer)
      active.retryTimer = undefined
    }
  }

  private scheduleReconnect(active: ActiveTunnel): void {
    if (active.stopping || active.retryTimer) return
    const delay = Math.min(1000 * 2 ** active.retryCount, MAX_RETRY_DELAY_MS)
    active.retryCount++
    active.retryTimer = setTimeout(() => {
      active.retryTimer = undefined
      if (active.state.status !== 'stopped') {
        void this.start(active.config.id)
      }
    }, delay)
  }

  private async doStop(active: ActiveTunnel): Promise<void> {
    active.stopping = true
    this.clearRetry(active)
    this.stopTrafficTimer(active)

    // 关闭已有连接
    for (const conn of active.connections) {
      try {
        if ('close' in conn && typeof (conn as ClientChannel).close === 'function') {
          ;(conn as ClientChannel).close()
        } else {
          ;(conn as Socket).end()
        }
      } catch {
        /* ignore */
      }
    }
    active.connections.clear()

    // 停止 local/dynamic 监听
    if (active.server) {
      await new Promise<void>((resolve) => {
        active.server?.close(() => resolve())
        setTimeout(resolve, 50)
      })
      active.server = null
    }

    // 取消 remote 转发
    if (active.forwardInCancel) {
      try {
        active.forwardInCancel()
      } catch {
        /* ignore */
      }
      active.forwardInCancel = null
    }

    // 释放连接池引用
    if (active.handle) {
      active.handle.release()
      active.handle = null
    }

    active.state.status = 'stopped'
    active.state.errorMessage = undefined
    active.state.boundPort = undefined
    active.state.startedAt = undefined
    active.state.activeConnections = 0
    this.emitState(active)
  }

  private async runTunnel(active: ActiveTunnel): Promise<void> {
    const handle = await this.connections.acquire(active.config.connectionId)
    active.handle = handle

    // 连接断开时触发自动重连
    const onClientClose = (): void => {
      if (active.stopping) return
      active.handle = null
      active.state.status = 'error'
      active.state.errorMessage = 'SSH 连接已断开'
      this.emitState(active)
      this.stopTrafficTimer(active)
      if (active.config.autoReconnect) {
        this.scheduleReconnect(active)
      }
    }
    handle.client.once('close', onClientClose)

    switch (active.config.type) {
      case 'local':
        await this.runLocal(active)
        break
      case 'remote':
        await this.runRemote(active)
        break
      case 'dynamic':
        await this.runDynamic(active)
        break
      default:
        throw new Error(`不支持的隧道类型: ${active.config.type}`)
    }

    active.state.status = 'running'
    active.state.errorMessage = undefined
    active.retryCount = 0
    this.emitState(active)
    this.startTrafficTimer(active)
  }

  private async runLocal(active: ActiveTunnel): Promise<void> {
    const { config } = active
    const server = createServer(async (socket) => {
      if (!active.handle) {
        socket.end()
        return
      }
      try {
        const channel = await forwardOut(
          active.handle.client,
          config.targetHost,
          config.targetPort
        )
        active.connections.add(socket)
        active.connections.add(channel)
        active.state.activeConnections++
        this.pipeData(socket, channel, active.state, () => {
          active.connections.delete(socket)
          active.connections.delete(channel)
        })
      } catch {
        socket.end()
      }
    })

    await this.bindServer(server, active)
    active.server = server
  }

  private async runRemote(active: ActiveTunnel): Promise<void> {
    const { config } = active
    const client = active.handle!.client

    const realPort = await new Promise<number>((resolvePromise, reject) => {
      client.forwardIn(config.listenHost, config.listenPort, (err, port) => {
        if (err) reject(err instanceof Error ? err : new Error(String(err)))
        else resolvePromise(port ?? config.listenPort)
      })
    })
    active.state.boundPort = realPort

    const onForwarded = (_info: unknown, accept: () => ClientChannel, rejectFn: () => void): void => {
      let channel: ClientChannel | null = null
      try {
        channel = accept()
      } catch {
        rejectFn()
        return
      }
      const localSocket: Socket = createConnection(config.targetPort, config.targetHost)
      active.connections.add(localSocket)
      active.connections.add(channel)

      localSocket.once('connect', () => {
        active.state.activeConnections++
        this.pipeData(localSocket, channel!, active.state, () => {
          active.connections.delete(localSocket)
          active.connections.delete(channel!)
        })
      })
      localSocket.on('error', () => {
        try { channel?.close() } catch {}
      })
      channel.on('close', () => {
        localSocket.end()
      })
    }

    ;(client as any).on('forwarded-tcpip', onForwarded)
    active.forwardInCancel = () => {
      ;(client as any).removeListener('forwarded-tcpip', onForwarded)
      client.unforwardIn(config.listenHost, realPort, () => {})
    }
  }

  private async runDynamic(active: ActiveTunnel): Promise<void> {
    const server = createServer((socket) => {
      if (!active.handle) {
        socket.end()
        return
      }
      this.handleSocks5(socket, active.handle.client, active)
    })
    await this.bindServer(server, active)
    active.server = server
  }

  private bindServer(server: Server, active: ActiveTunnel): Promise<void> {
    return new Promise((resolvePromise, reject) => {
      const onError = (err: Error): void => {
        server.removeListener('error', onError)
        reject(err)
      }
      server.once('error', onError)
      server.once('listening', () => {
        server.removeListener('error', onError)
        const addr = server.address()
        if (addr && typeof addr === 'object') {
          active.state.boundPort = addr.port
        }
        resolvePromise()
      })
      server.on('error', (err) => {
        // 运行期监听异常（如连接池断开导致的 socket 错误）
        if (active.stopping) return
        active.state.status = 'error'
        active.state.errorMessage = err.message
        this.emitState(active)
        if (active.config.autoReconnect) {
          this.scheduleReconnect(active)
        }
      })
      server.listen(active.config.listenPort, active.config.listenHost)
    })
  }

  private pipeData(
    local: Socket,
    remote: ClientChannel,
    state: TunnelState,
    onDone: () => void
  ): void {
    let closed = false
    const finish = (): void => {
      if (closed) return
      closed = true
      state.activeConnections = Math.max(0, state.activeConnections - 1)
      try { local.end() } catch {}
      try { remote.close() } catch {}
      onDone()
    }
    local.on('data', (d) => {
      state.bytesUp += d.length
      try { remote.write(d) } catch { finish() }
    })
    remote.on('data', (d) => {
      state.bytesDown += d.length
      try { local.write(d) } catch { finish() }
    })
    local.on('close', finish)
    remote.on('close', finish)
    local.on('error', finish)
    remote.on('error', finish)
  }

  /** 最小 SOCKS5 握手：仅支持 NO AUTH 与 CONNECT。 */
  private handleSocks5(socket: Socket, client: Client, active: ActiveTunnel): void {
    let state: 'methods' | 'request' | 'connected' = 'methods'
    let buf = Buffer.alloc(0)

    const rejectSocks = (replyCode: number): void => {
      try {
        socket.write(Buffer.from([0x05, replyCode, 0x00, 0x01, 0, 0, 0, 0, 0, 0]))
      } catch {}
      socket.end()
    }

    const onData = (data: Buffer): void => {
      if (state === 'connected') return
      buf = Buffer.concat([buf, data])

      if (state === 'methods') {
        if (buf.length < 2) return
        const nmethods = buf[1]
        if (buf.length < 2 + nmethods) return
        if (buf[0] !== 0x05) {
          socket.removeListener('data', onData)
          socket.end()
          return
        }
        try {
          socket.write(Buffer.from([0x05, 0x00]))
        } catch {
          socket.end()
          return
        }
        buf = buf.subarray(2 + nmethods)
        state = 'request'
        if (buf.length > 0) onData(Buffer.alloc(0))
        return
      }

      if (state === 'request') {
        if (buf.length < 5) return
        const cmd = buf[1]
        const atyp = buf[3]
        if (buf[0] !== 0x05 || cmd !== 0x01) {
          socket.removeListener('data', onData)
          rejectSocks(0x07)
          return
        }

        let host = ''
        let port = 0
        let offset = 0
        if (atyp === 0x01) {
          if (buf.length < 10) return
          host = `${buf[4]}.${buf[5]}.${buf[6]}.${buf[7]}`
          port = buf.readUInt16BE(8)
          offset = 10
        } else if (atyp === 0x03) {
          const len = buf[4]
          if (buf.length < 5 + len + 2) return
          host = buf.subarray(5, 5 + len).toString('utf8')
          port = buf.readUInt16BE(5 + len)
          offset = 5 + len + 2
        } else if (atyp === 0x04) {
          if (buf.length < 22) return
          const parts: string[] = []
          for (let i = 0; i < 8; i++) {
            parts.push(buf.subarray(4 + i * 2, 6 + i * 2).toString('hex'))
          }
          host = parts.join(':')
          port = buf.readUInt16BE(20)
          offset = 22
        } else {
          socket.removeListener('data', onData)
          rejectSocks(0x08)
          return
        }
        buf = buf.subarray(offset)
        socket.removeListener('data', onData)
        state = 'connected'

        forwardOut(client, host, port)
          .then((channel) => {
            try {
              // 回复成功：BND.ADDR 用 0.0.0.0:0 即可
              socket.write(Buffer.from([0x05, 0x00, 0x00, 0x01, 0, 0, 0, 0, 0, 0]))
            } catch {
              channel.close()
              socket.end()
              return
            }
            active.connections.add(socket)
            active.connections.add(channel)
            active.state.activeConnections++
            // 如果有已经收到的 payload，先交给 channel
            if (buf.length > 0) {
              try { channel.write(buf) } catch { /* ignore */ }
              buf = Buffer.alloc(0)
            }
            this.pipeData(socket, channel, active.state, () => {
              active.connections.delete(socket)
              active.connections.delete(channel)
            })
          })
          .catch(() => rejectSocks(0x01))
      }
    }

    socket.on('data', onData)
    socket.on('error', () => socket.end())
  }
}
