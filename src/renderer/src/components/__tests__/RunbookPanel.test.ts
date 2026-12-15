// @vitest-environment jsdom
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { flushPromises, mount, VueWrapper } from '@vue/test-utils'
import { createPinia, setActivePinia } from 'pinia'
import ElementPlus from 'element-plus'
import { Snippet, RunbookEvent } from '@shared/types'
import RunbookPanel from '../RunbookPanel.vue'

const DAY = 86_400_000

const RUNBOOK = {
  name: '重启并检查服务',
  description: '重复出现的服务重启流程',
  command: 'systemctl restart {service} && systemctl status {service}',
  script:
    '#!/usr/bin/env bash\nset -euo pipefail\nSERVICE="${1:-nginx}"\nsystemctl restart "$SERVICE"\n',
  parameters: [{ name: 'service', description: '服务名', defaultValue: 'nginx' }],
  recordingCount: 2,
  truncated: false,
  totalChars: 400
}

type ApiMock = Record<string, ReturnType<typeof vi.fn>>

let listeners: Array<(ev: RunbookEvent) => void> = []
let unsubscribe = vi.fn()
let snippets: Snippet[] = []

function makeApi(): ApiMock {
  const now = Date.now()
  return {
    listRecordings: vi.fn(async () => [
      {
        id: 'r1',
        connectionId: 'c1',
        startedAt: now - DAY,
        durationMs: 1200,
        sizeBytes: 100,
        cols: 80,
        rows: 24
      },
      {
        id: 'r2',
        connectionId: 'c1',
        startedAt: now - 2 * DAY,
        durationMs: 1200,
        sizeBytes: 100,
        cols: 80,
        rows: 24
      },
      {
        id: 'old',
        connectionId: 'c1',
        startedAt: now - 10 * DAY,
        durationMs: 1200,
        sizeBytes: 100,
        cols: 80,
        rows: 24
      }
    ]),
    runbookStart: vi.fn(async () => undefined),
    runbookCancel: vi.fn(),
    onRunbookEvent: vi.fn((cb: (ev: RunbookEvent) => void) => {
      listeners.push(cb)
      return unsubscribe
    }),
    exportRunbookScript: vi.fn(async () => ({ path: '/tmp/runbook.sh' })),
    listSnippets: vi.fn(async () => ({ groups: [], snippets: [...snippets] })),
    upsertSnippet: vi.fn(async (input: Record<string, unknown>) => {
      const snippet: Snippet = {
        id: `s-${snippets.length + 1}`,
        name: String(input.name),
        command: String(input.command),
        description: String(input.description ?? ''),
        groupId: (input.groupId as string | null) ?? null,
        autoEnter: input.autoEnter === true,
        createdAt: 1,
        updatedAt: 1
      }
      snippets.push(snippet)
      return snippet
    })
  }
}

function api(): ApiMock {
  return (window as unknown as { api: ApiMock }).api
}

async function mountPanel(): Promise<VueWrapper> {
  const wrapper = mount(RunbookPanel, { global: { plugins: [ElementPlus] } })
  await flushPromises()
  return wrapper
}

async function startRun(wrapper: VueWrapper, prompt = '这周重复操作沉淀'): Promise<string> {
  await wrapper.find('#runbook-prompt').setValue(prompt)
  await wrapper.find('[data-test="generate"]').trigger('click')
  await flushPromises()
  const calls = api().runbookStart.mock.calls
  const request = calls[calls.length - 1][0] as { requestId: string }
  return request.requestId
}

beforeEach(() => {
  listeners = []
  unsubscribe = vi.fn()
  snippets = []
  setActivePinia(createPinia())
  ;(window as unknown as { api: ApiMock }).api = makeApi()
})

describe('RunbookPanel', () => {
  it('按时间范围显示纳入录制数，空需求时禁用生成', async () => {
    const wrapper = await mountPanel()
    expect(wrapper.find('[data-test="count"]').text()).toContain('2')
    expect(wrapper.find('[data-test="generate"]').attributes('disabled')).toBeDefined()

    await wrapper.find('#runbook-prompt').setValue('   ')
    expect(wrapper.find('[data-test="generate"]').attributes('disabled')).toBeDefined()

    await wrapper.find('#runbook-prompt').setValue('这周我手动做了 3 遍的事')
    expect(wrapper.find('[data-test="generate"]').attributes('disabled')).toBeUndefined()
    wrapper.unmount()
  })

  it('发起生成并在 done 后展示结果，可保存 Snippet 与导出脚本', async () => {
    const wrapper = await mountPanel()
    const requestId = await startRun(wrapper)
    expect(api().runbookStart).toHaveBeenCalledWith({
      requestId,
      instruction: '这周重复操作沉淀',
      sinceDays: 7
    })
    expect(wrapper.find('[data-test="generate"]').text()).toBe('停止')
    expect(wrapper.text()).toContain('正在分析录制')

    listeners[0]({ type: 'delta', requestId, delta: '{"name"' })
    listeners[0]({ type: 'done', requestId, runbook: RUNBOOK })
    await flushPromises()
    expect(wrapper.find('[data-test="result"]').exists()).toBe(true)
    expect(wrapper.text()).toContain('重启并检查服务')
    expect(wrapper.find('[data-test="command"]').text()).toBe(RUNBOOK.command)
    expect(wrapper.find('[data-test="script"]').text()).toContain('set -euo pipefail')
    expect(wrapper.find('[data-test="generate"]').text()).toBe('重新生成')

    await wrapper.find('[data-test="save"]').trigger('click')
    await flushPromises()
    expect(api().upsertSnippet).toHaveBeenCalledWith({
      name: RUNBOOK.name,
      command: RUNBOOK.command,
      description: RUNBOOK.description,
      autoEnter: false
    })
    expect(wrapper.find('[data-test="save"]').text()).toBe('已保存')
    expect(wrapper.find('[data-test="save"]').attributes('disabled')).toBeDefined()

    await wrapper.find('[data-test="export"]').trigger('click')
    await flushPromises()
    expect(api().exportRunbookScript).toHaveBeenCalledWith(RUNBOOK.name, RUNBOOK.script)
    wrapper.unmount()
  })

  it('运行中停止与卸载都会取消在途请求', async () => {
    const wrapper = await mountPanel()
    const firstId = await startRun(wrapper)
    expect(wrapper.find('[data-test="generate"]').text()).toBe('停止')
    await wrapper.find('[data-test="generate"]').trigger('click')
    expect(api().runbookCancel).toHaveBeenCalledWith(firstId)
    await flushPromises()
    expect(wrapper.find('[data-test="generate"]').text()).toBe('生成 Runbook')

    const secondId = await startRun(wrapper, '另一条需求')
    wrapper.unmount()
    expect(api().runbookCancel).toHaveBeenCalledWith(secondId)
    expect(unsubscribe).toHaveBeenCalled()
  })

  it('错误事件展示错误信息且不产生结果', async () => {
    const wrapper = await mountPanel()
    const requestId = await startRun(wrapper)
    listeners[0]({ type: 'done', requestId, error: '模型服务返回 500' })
    await flushPromises()
    expect(wrapper.find('[data-test="result"]').exists()).toBe(false)
    expect(wrapper.find('[data-test="error"]').text()).toContain('模型服务返回 500')
    expect(wrapper.find('[data-test="generate"]').text()).toBe('生成 Runbook')
    wrapper.unmount()
  })

  it('返回按钮通知父级并取消在途请求', async () => {
    const wrapper = await mountPanel()
    const requestId = await startRun(wrapper)
    await wrapper.find('[data-test="back"]').trigger('click')
    expect(api().runbookCancel).toHaveBeenCalledWith(requestId)
    expect(wrapper.emitted('back')).toHaveLength(1)
    wrapper.unmount()
  })
})
