import { describe, it, expect, beforeEach } from 'vitest'
import { promises as fs } from 'fs'
import { tmpdir } from 'os'
import { join } from 'path'
import { McpClientAuditStore } from '../mcpClientAuditStore'
import { McpClientAuditEntry } from '@shared/types'

let dir: string
let file: string
let store: McpClientAuditStore

function entry(
  overrides: Partial<Omit<McpClientAuditEntry, 'id' | 'timestamp'>> = {}
): Omit<McpClientAuditEntry, 'id' | 'timestamp'> {
  return {
    serverId: 'mcp_abcd1234',
    serverName: '数据库查询',
    toolName: 'query',
    args: '{"sql":"select 1"}',
    decision: 'approved',
    ok: true,
    durationMs: 12,
    summary: '1 row',
    ...overrides
  }
}

beforeEach(async () => {
  dir = await fs.mkdtemp(join(tmpdir(), 'terminalx-mcp-client-audit-'))
  file = join(dir, 'mcp-client-audit.json')
  store = new McpClientAuditStore(file)
})

describe('McpClientAuditStore', () => {
  it('追加记录自动补 id 与时间戳并持久化', async () => {
    const saved = await store.append(entry())
    expect(saved.id).toBeTruthy()
    expect(saved.timestamp).toBeGreaterThan(0)

    const reloaded = new McpClientAuditStore(file)
    const list = await reloaded.list()
    expect(list).toHaveLength(1)
    expect(list[0]).toMatchObject({
      serverId: 'mcp_abcd1234',
      toolName: 'query',
      decision: 'approved',
      ok: true
    })
  })

  it('list 按时间倒序（最新在前）', async () => {
    await store.append(entry({ toolName: 'first' }))
    await new Promise((r) => setTimeout(r, 5))
    await store.append(entry({ toolName: 'second' }))
    const list = await store.list()
    expect(list.map((e) => e.toolName)).toEqual(['second', 'first'])
  })

  it('超过 200 条时裁剪最旧记录', async () => {
    for (let i = 0; i < 205; i++) {
      await store.append(entry({ toolName: `tool-${i}` }))
    }
    const list = await store.list()
    expect(list).toHaveLength(200)
    expect(list[0].toolName).toBe('tool-204')
    expect(list.some((e) => e.toolName === 'tool-0')).toBe(false)
  })

  it('clear 清空全部记录', async () => {
    await store.append(entry())
    await store.clear()
    expect(await store.list()).toEqual([])
  })

  it('文件损坏时降级为空列表', async () => {
    await fs.mkdir(dir, { recursive: true })
    await fs.writeFile(file, 'not-json', 'utf8')
    expect(await store.list()).toEqual([])
    await store.append(entry())
    expect(await store.list()).toHaveLength(1)
  })
})
