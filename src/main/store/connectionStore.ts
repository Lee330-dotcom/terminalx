import { randomUUID } from 'crypto'
import {
  ConnectionGroup,
  ConnectionInput,
  ConnectionMeta,
  ConnectionWithStatus
} from '@shared/types'
import { readJson, writeJsonAtomic } from './jsonFile'
import { CredentialVault, SecretPayload } from './credentialVault'

interface ConnectionsFile {
  connections: ConnectionMeta[]
  groups: ConnectionGroup[]
}

export class ConnectionStore {
  constructor(
    private readonly metaFile: string,
    private readonly vault: CredentialVault
  ) {}

  private async load(): Promise<ConnectionsFile> {
    const data = await readJson<ConnectionsFile>(this.metaFile, { connections: [], groups: [] })
    for (const c of data.connections) {
      if (c.favorite == null) c.favorite = false
      if (c.timeoutMs == null) c.timeoutMs = null
      if (!Array.isArray(c.jumpChain)) c.jumpChain = []
      if (c.mcpAccess == null) c.mcpAccess = true
    }
    return data
  }

  private async save(data: ConnectionsFile): Promise<void> {
    await writeJsonAtomic(this.metaFile, data)
  }

  async listConnections(): Promise<ConnectionMeta[]> {
    const data = await this.load()
    return data.connections
  }

  async listGroups(): Promise<ConnectionGroup[]> {
    const data = await this.load()
    return [...data.groups].sort((a, b) => a.order - b.order)
  }

  private toMeta(input: ConnectionInput, now: number): ConnectionMeta {
    return {
      id: randomUUID(),
      name: input.name,
      groupId: input.groupId ?? null,
      host: input.host,
      port: input.port,
      username: input.username,
      authType: input.authType,
      remark: input.remark ?? '',
      color: input.color ?? '#409eff',
      favorite: false,
      createdAt: now,
      updatedAt: now,
      timeoutMs: input.timeoutMs ?? null,
      jumpChain: input.jumpChain ?? [],
      mcpAccess: input.mcpAccess ?? true
    }
  }

  async createConnection(input: ConnectionInput): Promise<ConnectionMeta> {
    const data = await this.load()
    const meta = this.toMeta(input, Date.now())
    data.connections.push(meta)
    await this.save(data)
    await this.saveSecret(meta.id, input)
    return meta
  }

  /**
   * 批量创建（导入场景）：元数据只读写一次，避免 N 条连接触发 N 次原子落盘；
   * 凭据仍逐条进保险库，元数据文件里始终不出现密码。
   */
  async createMany(inputs: ConnectionInput[]): Promise<ConnectionMeta[]> {
    if (inputs.length === 0) return []
    const data = await this.load()
    const now = Date.now()
    const created = inputs.map((input) => this.toMeta(input, now))
    data.connections.push(...created)
    await this.save(data)
    for (const [index, meta] of created.entries()) {
      await this.saveSecret(meta.id, inputs[index])
    }
    return created
  }

  async updateConnection(id: string, input: ConnectionInput): Promise<ConnectionMeta> {
    const data = await this.load()
    const idx = data.connections.findIndex((c) => c.id === id)
    if (idx < 0) throw new Error(`connection not found: ${id}`)
    const prev = data.connections[idx]
    const meta: ConnectionMeta = {
      ...prev,
      name: input.name,
      groupId: input.groupId ?? null,
      host: input.host,
      port: input.port,
      username: input.username,
      authType: input.authType,
      remark: input.remark ?? '',
      color: input.color ?? prev.color,
      updatedAt: Date.now(),
      timeoutMs: input.timeoutMs ?? null,
      jumpChain: input.jumpChain ?? [],
      mcpAccess: input.mcpAccess ?? prev.mcpAccess
    }
    data.connections[idx] = meta
    await this.save(data)
    await this.saveSecret(meta.id, input)
    return meta
  }

  /** 仅当输入包含凭据字段时更新凭据；authType 变更时清空旧类型凭据。 */
  private async saveSecret(id: string, input: ConnectionInput): Promise<void> {
    const secret: SecretPayload = {}
    if (input.authType === 'password') {
      if (input.password != null) secret.password = input.password
    } else {
      if (input.privateKeyContent != null) secret.privateKeyContent = input.privateKeyContent
      if (input.privateKeyFile != null) secret.privateKeyFile = input.privateKeyFile
      if (input.passphrase != null) secret.passphrase = input.passphrase
    }
    if (Object.keys(secret).length > 0) {
      await this.vault.set(id, secret)
    }
  }

  /**
   * 复制连接：新建元数据，并把源连接的凭据整份克隆到新 id。
   *
   * 凭据只在主进程内流转，不经渲染层；渲染层在克隆场景拿不到源私钥是预期行为。
   * 用户在克隆表单里显式填了凭据时以用户输入为准，未填才克隆源凭据。
   */
  async cloneConnection(sourceId: string, input: ConnectionInput): Promise<ConnectionMeta> {
    const data = await this.load()
    const meta = this.toMeta(input, Date.now())
    data.connections.push(meta)
    await this.save(data)

    await this.saveSecret(meta.id, input)
    const userFilledSecret =
      input.password != null || input.privateKeyFile != null || input.privateKeyContent != null
    if (userFilledSecret) return meta

    const source = await this.vault.get(sourceId)
    if (source) await this.vault.set(meta.id, source)
    return meta
  }

  async setMcpAccess(id: string, enabled: boolean): Promise<ConnectionMeta> {
    const data = await this.load()
    const conn = data.connections.find((c) => c.id === id)
    if (!conn) throw new Error(`connection not found: ${id}`)
    conn.mcpAccess = enabled
    await this.save(data)
    return conn
  }

  async deleteConnection(id: string): Promise<void> {
    const data = await this.load()
    data.connections = data.connections.filter((c) => c.id !== id)
    await this.save(data)
    await this.vault.delete(id)
  }

  async toggleFavorite(id: string): Promise<ConnectionMeta> {
    const data = await this.load()
    const conn = data.connections.find((c) => c.id === id)
    if (!conn) throw new Error(`connection not found: ${id}`)
    conn.favorite = !conn.favorite
    await this.save(data)
    return conn
  }

  async getSecret(id: string): Promise<SecretPayload | null> {
    return this.vault.get(id)
  }

  async listConnectionsWithStatus(
    isOnline: (id: string) => boolean
  ): Promise<ConnectionWithStatus[]> {
    const connections = await this.listConnections()
    return connections.map((c) => ({ ...c, online: isOnline(c.id) }))
  }

  async createGroup(name: string): Promise<ConnectionGroup> {
    const data = await this.load()
    const group: ConnectionGroup = {
      id: randomUUID(),
      name,
      order: data.groups.length
    }
    data.groups.push(group)
    await this.save(data)
    return group
  }

  async updateGroup(id: string, name: string): Promise<ConnectionGroup> {
    const data = await this.load()
    const group = data.groups.find((g) => g.id === id)
    if (!group) throw new Error(`group not found: ${id}`)
    group.name = name
    await this.save(data)
    return group
  }

  /** 删除分组，组内连接移至未分组。 */
  async deleteGroup(id: string): Promise<void> {
    const data = await this.load()
    data.groups = data.groups.filter((g) => g.id !== id)
    for (const conn of data.connections) {
      if (conn.groupId === id) conn.groupId = null
    }
    await this.save(data)
  }
}
