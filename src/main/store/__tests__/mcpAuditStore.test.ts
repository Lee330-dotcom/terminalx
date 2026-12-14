import { describe, it, expect, beforeEach } from 'vitest'
import { promises as fs } from 'fs'
import { tmpdir } from 'os'
import { join } from 'path'
import { McpAuditStore } from '../mcpAuditStore'
import { McpAuditEntry } from '@shared/types'

let dir: string
let file: string
let store: McpAuditStore

function entry(
  overrides: Partial<Omit<McpAuditEntry, 'id' | 'timestamp'>> = {}
): Omit<McpAuditEntry, 'id' | 'timestamp'> {
  return {
    caller: 'test-agent/1.0',
    connectionId: 'c1',
    connectionName: 'web01',
    host: '10.0.0.1',
    command: 'uptime',
    decision: 'auto',
    ok: true,
    exitCode: 0,
    durationMs: 12,
    summary: 'up 10 days',
    ...overrides
  }
}

beforeEach(async () => {
  dir = await fs.mkdtemp(join(tmpdir(), 'terminalx-mcp-audit-'))
  file = join(dir, 'mcp-audit.json')
  store = new McpAuditStore(file)
})

describe('McpAuditStore', () => {
  it('追加记录自动补 id 与时间戳并持久化', async () => {
    const saved = await store.append(entry())
    expect(saved.id).toBeTruthy()
    expect(saved.timestamp).toBeGreaterThan(0)

    const reloaded = new McpAuditStore(file)
    const list = await reloaded.list()
    expect(list).toHaveLength(1)
    expect(list[0]).toMatchObject({
      command: 'uptime',
      decision: 'auto',
      connectionName: 'web01'
    })
  })

  it('list 按时间倒序（最新在前）', async () => {
    await store.append(entry({ command: 'first' }))
    await new Promise((r) => setTimeout(r, 5))
    await store.append(entry({ command: 'second' }))
    const list = await store.list()
    expect(list.map((e) => e.command)).toEqual(['second', 'first'])
  })

  it('超过 200 条时裁剪最旧记录', async () => {
    for (let i = 0; i < 205; i++) {
      await store.append(entry({ command: `cmd-${i}` }))
    }
    const list = await store.list()
    expect(list).toHaveLength(200)
    expect(list[0].command).toBe('cmd-204')
    expect(list.some((e) => e.command === 'cmd-0')).toBe(false)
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
  })
})
