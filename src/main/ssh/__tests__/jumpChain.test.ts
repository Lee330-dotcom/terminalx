import { describe, it, expect } from 'vitest'
import { ConnectionMeta } from '@shared/types'
import { resolveJumpChain, JumpChainDeps } from '../jumpChain'
import { SecretPayload } from '../../store/credentialVault'

function makeMeta(id: string, name: string, jumpChain?: string[]): ConnectionMeta {
  return {
    id,
    name,
    groupId: null,
    host: `${name}.local`,
    port: 22,
    username: 'ops',
    authType: 'password',
    remark: '',
    color: '#409eff',
    favorite: false,
    createdAt: 0,
    updatedAt: 0,
    timeoutMs: null,
    jumpChain: jumpChain ?? [],
    mcpAccess: true
  }
}

function deps(metas: ConnectionMeta[]): JumpChainDeps {
  return {
    listConnections: async () => metas,
    getSecret: async () => ({ password: 'secret' } satisfies SecretPayload),
    hostKeyOptions: () => ({})
  }
}

describe('resolveJumpChain', () => {
  it('无跳板时只返回目标主机', async () => {
    const metas = [makeMeta('target', 'target')]
    const chain = await resolveJumpChain('target', deps(metas))
    expect(chain.map((h) => h.meta.id)).toEqual(['target'])
  })

  it('按目标声明的顺序展开两跳', async () => {
    const metas = [
      makeMeta('target', 'target', ['hop1', 'hop2']),
      makeMeta('hop1', 'hop1'),
      makeMeta('hop2', 'hop2')
    ]
    const chain = await resolveJumpChain('target', deps(metas))
    expect(chain.map((h) => h.meta.id)).toEqual(['hop1', 'hop2', 'target'])
    expect(chain.map((h) => h.index)).toEqual([0, 1, 2])
  })

  it('递归展开跳板的跳板链', async () => {
    const metas = [
      makeMeta('target', 'target', ['b']),
      makeMeta('b', 'b', ['a']),
      makeMeta('a', 'a')
    ]
    const chain = await resolveJumpChain('target', deps(metas))
    expect(chain.map((h) => h.meta.id)).toEqual(['a', 'b', 'target'])
  })

  it('检测到环时抛出可读错误', async () => {
    const metas = [
      makeMeta('a', 'a', ['b']),
      makeMeta('b', 'b', ['a'])
    ]
    await expect(resolveJumpChain('a', deps(metas))).rejects.toThrow('跳板链存在环')
  })

  it('不存在的跳板连接抛出可读错误', async () => {
    const metas = [makeMeta('target', 'target', ['missing'])]
    await expect(resolveJumpChain('target', deps(metas))).rejects.toThrow('跳板连接不存在')
  })
})
