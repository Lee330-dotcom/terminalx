import { randomUUID } from 'crypto'
import { TunnelConfig, TunnelInput } from '@shared/types'
import { readJson, writeJsonAtomic } from './jsonFile'

interface TunnelsFile {
  tunnels: TunnelConfig[]
}

/**
 * 隧道定义持久化。
 *
 * 与凭据库分离：这里只保存用户配置的监听地址、目标地址等元数据，
 * 隧道绑定的连接凭据仍按连接 ID 从 credentialVault 读取。
 */
export class TunnelStore {
  constructor(private readonly file: string) {}

  private async load(): Promise<TunnelsFile> {
    const data = await readJson<TunnelsFile>(this.file, { tunnels: [] })
    return { tunnels: Array.isArray(data.tunnels) ? data.tunnels : [] }
  }

  private async save(data: TunnelsFile): Promise<void> {
    await writeJsonAtomic(this.file, data)
  }

  /** 读取全部隧道定义。 */
  async list(): Promise<TunnelConfig[]> {
    const data = await this.load()
    return [...data.tunnels].sort((a, b) => a.createdAt - b.createdAt || a.name.localeCompare(b.name))
  }

  /** 新建隧道。 */
  async create(input: TunnelInput, now = Date.now()): Promise<TunnelConfig> {
    const config: TunnelConfig = {
      id: randomUUID(),
      name: input.name.trim(),
      connectionId: input.connectionId,
      type: input.type,
      listenHost: input.listenHost.trim(),
      listenPort: input.listenPort,
      targetHost: input.targetHost.trim(),
      targetPort: input.targetPort,
      autoReconnect: input.autoReconnect,
      autoStart: input.autoStart,
      createdAt: now
    }
    const data = await this.load()
    data.tunnels.push(config)
    await this.save(data)
    return config
  }

  /** 修改隧道定义；不存在的 id 会抛错。 */
  async update(id: string, input: TunnelInput): Promise<TunnelConfig> {
    const data = await this.load()
    const idx = data.tunnels.findIndex((t) => t.id === id)
    if (idx < 0) throw new Error(`隧道不存在: ${id}`)
    const prev = data.tunnels[idx]
    const next: TunnelConfig = {
      ...prev,
      name: input.name.trim(),
      connectionId: input.connectionId,
      type: input.type,
      listenHost: input.listenHost.trim(),
      listenPort: input.listenPort,
      targetHost: input.targetHost.trim(),
      targetPort: input.targetPort,
      autoReconnect: input.autoReconnect,
      autoStart: input.autoStart
    }
    data.tunnels[idx] = next
    await this.save(data)
    return next
  }

  /** 删除隧道定义。 */
  async remove(id: string): Promise<boolean> {
    const data = await this.load()
    const before = data.tunnels.length
    data.tunnels = data.tunnels.filter((t) => t.id !== id)
    if (data.tunnels.length === before) return false
    await this.save(data)
    return true
  }
}
