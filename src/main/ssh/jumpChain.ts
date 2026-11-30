import { Client, ClientChannel } from 'ssh2'
import { ConnectionMeta } from '@shared/types'
import { SecretPayload } from '../store/credentialVault'
import { SshConnectConfig, SshConnectOptions, buildConnectConfig } from './config'

/** 跳板链解析与建链所需的外部依赖（便于单测注入假实现）。 */
export interface JumpChainDeps {
  /** 列出全部连接 */
  listConnections(): Promise<ConnectionMeta[]>
  /** 读取指定连接的凭据 */
  getSecret(connectionId: string): Promise<SecretPayload | null>
  /** 构造目标主机的指纹校验选项 */
  hostKeyOptions(host: string, port: number): SshConnectOptions
}

/** 链路中的一跳。 */
export interface ChainHop {
  /** 跳序（0 起算）：0 为最外层入口，最后一项为目标主机 */
  index: number
  meta: ConnectionMeta
}

/**
 * 解析目标主机的完整跳板链。
 *
 * 语义：连接的 `jumpChain` 是「到达本连接之前要依次经过的跳板」的有序列表。
 * 展开规则（递归）：
 *   expand(conn) = [...expand(hop1), hop1, ...expand(hop2), hop2, ..., conn]
 * 因此目标声明 [A, B] 表示「先连 A，再经 A 连 B，最后经 B 到目标」；
 * 若 A 自己还声明了跳板 X，则链路展开为 X → A → B → 目标。
 *
 * 环检测：展开过程中若某个连接重复出现，立即报错而不是死循环。
 */
export async function resolveJumpChain(
  targetId: string,
  deps: JumpChainDeps
): Promise<ChainHop[]> {
  const connections = await deps.listConnections()
  const byId = new Map(connections.map((c) => [c.id, c]))
  const expanded: ConnectionMeta[] = []
  const visiting = new Set<string>()

  const expand = (meta: ConnectionMeta, trail: string[]): void => {
    if (visiting.has(meta.id)) {
      throw new Error(`跳板链存在环：${[...trail, meta.name].join(' → ')}`)
    }
    visiting.add(meta.id)
    for (const hopId of meta.jumpChain ?? []) {
      const hop = byId.get(hopId)
      if (!hop) throw new Error(`跳板连接不存在：${hopId}`)
      expand(hop, [...trail, meta.name])
    }
    visiting.delete(meta.id)
    expanded.push(meta)
  }

  const target = byId.get(targetId)
  if (!target) throw new Error(`连接不存在：${targetId}`)
  expand(target, [])
  return expanded.map((meta, index) => ({ index, meta }))
}

/**
 * 逐级建立跳板链路。
 *
 * 原理：ssh2 的 `ConnectConfig.sock` 允许把一个 Duplex 流当作底层传输，
 * 而 `forwardOut` 返回的正是这样一个通道流。于是：
 *   clientA --forwardOut--> B --> clientB --forwardOut--> target --> clientTarget
 *
 * 返回的 config 是「最后一跳」的连接配置（携带 sock），
 * cleanup 负责在最终连接关闭或建链失败时回收所有中间连接。
 */
export async function connectThroughChain(
  hops: ChainHop[],
  deps: JumpChainDeps
): Promise<{ config: SshConnectConfig; cleanup: () => void }> {
  if (hops.length === 0) throw new Error('跳板链为空')
  const intermediates: Client[] = []
  const cleanup = (): void => {
    for (const client of intermediates) {
      try {
        client.end()
      } catch {
        /* 中间连接可能已经断开 */
      }
    }
    intermediates.length = 0
  }

  try {
    let sock: ClientChannel | undefined
    for (let i = 0; i < hops.length - 1; i++) {
      const hop = hops[i]
      const next = hops[i + 1]
      const client = await connectHop(hop, deps)
      intermediates.push(client)
      try {
        sock = await forwardOut(client, next.meta.host, next.meta.port)
      } catch (err) {
        throw chainError(hop, next, err)
      }
    }

    const last = hops[hops.length - 1]
    const config = await buildConnectConfig(
      last.meta,
      await deps.getSecret(last.meta.id),
      deps.hostKeyOptions(last.meta.host, last.meta.port)
    )
    if (sock) config.sock = sock
    config.cleanup = cleanup
    return { config, cleanup }
  } catch (err) {
    cleanup()
    throw err
  }
}

/** 错误信息里带上「第 N 跳」的链路位置，便于用户定位是哪台机器出问题。 */
function chainError(from: ChainHop, to: ChainHop, err: unknown): Error {
  const message = err instanceof Error ? err.message : String(err)
  return new Error(
    `跳板链路第 ${from.index + 1} 跳（${from.meta.host}:${from.meta.port}）` +
      `无法到达 ${to.meta.host}:${to.meta.port}：${message}`
  )
}

/** 与单跳建立 SSH 连接（握手完成后保留一个空错误监听，避免未处理异常）。 */
function connectHop(hop: ChainHop, deps: JumpChainDeps): Promise<Client> {
  return (async () => {
    const config = await buildConnectConfig(
      hop.meta,
      await deps.getSecret(hop.meta.id),
      deps.hostKeyOptions(hop.meta.host, hop.meta.port)
    )
    return await openClient(config)
  })()
}

/** 建立一条 SSH 连接并等待握手完成。 */
export function openClient(config: SshConnectConfig): Promise<Client> {
  return new Promise((resolvePromise, reject) => {
    const client = new Client()
    const onError = (err: Error): void => {
      // 主机指纹被拒时 ssh2 只给通用握手错误，换成具体原因
      reject(config.hostKeyFailure?.() ?? err)
    }
    client.once('error', onError)
    client.once('ready', () => {
      client.removeListener('error', onError)
      // 常驻错误监听：握手之后的错误（keepalive 超时等）不应让主进程崩溃
      client.on('error', () => {})
      resolvePromise(client)
    })
    client.connect(config)
  })
}

/** 通过已有连接打开一条到目标地址的转发通道。 */
export function forwardOut(
  client: Client,
  host: string,
  port: number
): Promise<ClientChannel> {
  return new Promise((resolvePromise, reject) => {
    client.forwardOut('127.0.0.1', 0, host, port, (err, stream) => {
      if (err) reject(err)
      else resolvePromise(stream)
    })
  })
}
