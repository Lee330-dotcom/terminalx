import { describe, expect, it, vi } from 'vitest'
import { dispatchSessionInput } from '../broadcast'

function collectCalls() {
  const calls: Array<{ sessionId: string; data: Uint8Array }> = []
  const send = vi.fn((sessionId: string, data: Uint8Array) => {
    calls.push({ sessionId, data })
  })
  return { calls, send }
}

describe('dispatchSessionInput', () => {
  it('未参与广播时只发往当前会话', () => {
    const { calls, send } = collectCalls()
    const data = new TextEncoder().encode('ls\r')
    dispatchSessionInput(send, 'sess-1', data)
    expect(calls).toHaveLength(1)
    expect(calls[0].sessionId).toBe('sess-1')
    expect(calls[0].data).toBe(data)
  })

  it('广播时将同一份字节按目标顺序发送到全部会话', () => {
    const { calls, send } = collectCalls()
    const data = new TextEncoder().encode('uptime\r')
    dispatchSessionInput(send, 'sess-1', data, ['sess-1', 'sess-2', 'sess-3'])
    expect(calls.map((c) => c.sessionId)).toEqual(['sess-1', 'sess-2', 'sess-3'])
    expect(calls.every((c) => c.data === data)).toBe(true)
  })

  it('目标重复时每个会话只发送一次', () => {
    const { calls, send } = collectCalls()
    const data = new TextEncoder().encode('x')
    dispatchSessionInput(send, 'sess-1', data, ['sess-2', 'sess-2', 'sess-1', 'sess-1'])
    expect(calls.map((c) => c.sessionId)).toEqual(['sess-2', 'sess-1'])
  })

  it('空目标列表退化为只发当前会话', () => {
    const { calls, send } = collectCalls()
    dispatchSessionInput(send, 'sess-1', new Uint8Array([1, 2]), [])
    expect(calls.map((c) => c.sessionId)).toEqual(['sess-1'])
  })
})
