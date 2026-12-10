import { beforeEach, describe, expect, it } from 'vitest'
import { McpCommandConfirm } from '@shared/types'
import { CommandApprovalGate } from '../commandApprovalGate'

function makePrompt(requestId: string, command = 'mkdir /tmp/x'): McpCommandConfirm {
  return {
    requestId,
    command,
    connectionId: 'c1',
    connectionName: 'web01',
    reason: '写命令需要确认',
    risk: 'medium'
  }
}

let requests: McpCommandConfirm[]
let gate: CommandApprovalGate

beforeEach(() => {
  requests = []
  gate = new CommandApprovalGate((prompt) => requests.push(prompt), 200)
})

describe('CommandApprovalGate', () => {
  it('推送请求，用户批准后 resolve(true)', async () => {
    const promise = gate.request(makePrompt('r1'))
    expect(requests).toHaveLength(1)
    expect(requests[0].command).toBe('mkdir /tmp/x')
    expect(gate.pendingCount).toBe(1)

    gate.respond('r1', true)
    await expect(promise).resolves.toBe(true)
    expect(gate.pendingCount).toBe(0)
  })

  it('用户拒绝后 resolve(false)', async () => {
    const promise = gate.request(makePrompt('r1'))
    gate.respond('r1', false)
    await expect(promise).resolves.toBe(false)
  })

  it('超时未应答按拒绝处理并清理 pending', async () => {
    const promise = gate.request(makePrompt('r1'), 30)
    await expect(promise).resolves.toBe(false)
    expect(gate.pendingCount).toBe(0)
  })

  it('并发请求各自独立应答', async () => {
    const p1 = gate.request(makePrompt('r1', 'mkdir /a'))
    const p2 = gate.request(makePrompt('r2', 'mkdir /b'))
    expect(requests).toHaveLength(2)

    gate.respond('r2', true)
    await expect(p2).resolves.toBe(true)
    expect(gate.pendingCount).toBe(1)

    gate.respond('r1', false)
    await expect(p1).resolves.toBe(false)
    expect(gate.pendingCount).toBe(0)
  })

  it('应答未知 requestId 无副作用', async () => {
    const promise = gate.request(makePrompt('r1'))
    expect(() => gate.respond('unknown', true)).not.toThrow()
    expect(gate.pendingCount).toBe(1)
    gate.respond('r1', true)
    await expect(promise).resolves.toBe(true)
  })
})
