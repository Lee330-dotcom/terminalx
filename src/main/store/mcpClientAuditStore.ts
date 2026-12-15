import { randomUUID } from 'crypto'
import { McpClientAuditEntry } from '@shared/types'
import { readJson, writeJsonAtomic } from './jsonFile'

/** 记录上限：只保留最近的一批，避免文件无限增长。 */
const MAX_ENTRIES = 200

/**
 * 外部 MCP 工具调用审计：每次调用尝试落一条记录（mcp-client-audit.json）。
 *
 * 只含脱敏参数与结果摘要，不含密钥与完整输出，因此明文落盘。
 * 写入失败不应影响工具调用流程，调用方负责降级（见 mcpClientManager）。
 */
export class McpClientAuditStore {
  /** 写操作串行化：审计条目可能并发追加，用进程内队列串起"读—改—写"。 */
  private writeChain: Promise<unknown> = Promise.resolve()

  constructor(private readonly file: string) {}

  private async withLock<T>(fn: () => Promise<T>): Promise<T> {
    const run = this.writeChain.then(fn, fn)
    this.writeChain = run.catch(() => undefined)
    return run
  }

  private async load(): Promise<McpClientAuditEntry[]> {
    try {
      const data = await readJson<McpClientAuditEntry[]>(this.file, [])
      return Array.isArray(data) ? data.filter((r) => r && typeof r.id === 'string') : []
    } catch {
      // 文件损坏：降级为空列表，不影响外部 MCP 功能
      return []
    }
  }

  /** 追加一条审计记录（自动补 id 与时间戳），返回落盘后的记录。 */
  async append(entry: Omit<McpClientAuditEntry, 'id' | 'timestamp'>): Promise<McpClientAuditEntry> {
    return this.withLock(async () => {
      const full: McpClientAuditEntry = { id: randomUUID(), timestamp: Date.now(), ...entry }
      const records = await this.load()
      records.push(full)
      // 按写入顺序裁剪最旧记录（同一毫秒内多条时时间戳相同，slice 保持 FIFO）
      const trimmed = records.length <= MAX_ENTRIES ? records : records.slice(-MAX_ENTRIES)
      await writeJsonAtomic(this.file, trimmed)
      return full
    })
  }

  /** 读取全部审计记录，按时间倒序（最新在前）。 */
  async list(): Promise<McpClientAuditEntry[]> {
    const records = await this.load()
    // 倒序展示；同一毫秒内按写入顺序倒排（后写入的在前）
    return records
      .map((entry, index) => ({ entry, index }))
      .sort((a, b) => b.entry.timestamp - a.entry.timestamp || b.index - a.index)
      .map((item) => item.entry)
  }

  /** 清空全部审计记录。 */
  async clear(): Promise<void> {
    await this.withLock(() => writeJsonAtomic(this.file, []))
  }
}
