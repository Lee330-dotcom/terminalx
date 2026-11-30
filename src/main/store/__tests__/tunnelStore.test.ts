import { describe, it, expect, beforeEach } from 'vitest'
import { mkdtempSync } from 'fs'
import { join } from 'path'
import { tmpdir } from 'os'
import { TunnelStore } from '../tunnelStore'
import { TunnelInput } from '@shared/types'

function makeInput(overrides: Partial<TunnelInput> = {}): TunnelInput {
  return {
    name: 'test',
    connectionId: 'conn-1',
    type: 'local',
    listenHost: '127.0.0.1',
    listenPort: 10080,
    targetHost: '127.0.0.1',
    targetPort: 80,
    autoReconnect: true,
    autoStart: false,
    ...overrides
  }
}

describe('TunnelStore', () => {
  let dir: string
  let store: TunnelStore

  beforeEach(() => {
    dir = mkdtempSync(join(tmpdir(), 'tx-tunnel-'))
    store = new TunnelStore(join(dir, 'tunnels.json'))
  })

  it('初始为空', async () => {
    expect(await store.list()).toEqual([])
  })

  it('创建并读取隧道', async () => {
    const created = await store.create(makeInput({ name: 'mysql' }))
    expect(created.name).toBe('mysql')
    expect(created.id).toBeDefined()
    const list = await store.list()
    expect(list).toHaveLength(1)
    expect(list[0].name).toBe('mysql')
  })

  it('修改隧道保留 id 与创建时间', async () => {
    const created = await store.create(makeInput({ name: 'old' }))
    const updated = await store.update(created.id, makeInput({ name: 'new', listenPort: 20080 }))
    expect(updated.id).toBe(created.id)
    expect(updated.createdAt).toBe(created.createdAt)
    expect(updated.name).toBe('new')
    expect(updated.listenPort).toBe(20080)
  })

  it('修改不存在的 id 抛错', async () => {
    await expect(store.update('missing', makeInput())).rejects.toThrow('隧道不存在')
  })

  it('删除隧道', async () => {
    const created = await store.create(makeInput())
    expect(await store.remove(created.id)).toBe(true)
    expect(await store.list()).toEqual([])
    expect(await store.remove('missing')).toBe(false)
  })

  it('持久化：重新实例化后数据仍在', async () => {
    const created = await store.create(makeInput({ name: 'persist' }))
    const store2 = new TunnelStore(store['file'])
    const list = await store2.list()
    expect(list).toHaveLength(1)
    expect(list[0].id).toBe(created.id)
  })
})
