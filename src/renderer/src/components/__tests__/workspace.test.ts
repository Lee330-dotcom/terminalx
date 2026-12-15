// @vitest-environment jsdom
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { flushPromises, mount, VueWrapper } from '@vue/test-utils'
import { createPinia, setActivePinia } from 'pinia'
import { defineComponent, h } from 'vue'
import ElementPlus from 'element-plus'
import WorkspaceGrid from '../workspace/WorkspaceGrid.vue'
import TerminalPane from '../workspace/TerminalPane.vue'
import BroadcastControl from '../BroadcastControl.vue'
import { useWorkspaceStore } from '../../stores/workspace'

type ApiMock = Record<string, ReturnType<typeof vi.fn>>

const TerminalViewStub = defineComponent({
  name: 'TerminalView',
  props: {
    sessionId: { type: String, required: true },
    interactive: { type: Boolean, default: false },
    broadcastTargets: { type: Array, default: undefined }
  },
  template: '<div class="terminal-stub" />'
})

let sessionSeq = 0

function makeApi(): ApiMock {
  return {
    openSession: vi.fn(async (connectionId: string) => {
      sessionSeq += 1
      return { sessionId: `sess-${connectionId}-${sessionSeq}` }
    }),
    closeSession: vi.fn(async () => undefined),
    reconnectSession: vi.fn(async () => undefined),
    onSessionStatus: vi.fn(() => () => undefined),
    onSessionData: vi.fn(() => () => undefined),
    sendInput: vi.fn(() => undefined)
  }
}

beforeEach(() => {
  sessionSeq = 0
  setActivePinia(createPinia())
  ;(window as unknown as { api: ApiMock }).api = makeApi()
})

async function mountPane(paneId: string): Promise<VueWrapper> {
  const wrapper = mount(TerminalPane, {
    props: { paneId },
    global: { plugins: [ElementPlus] }
  })
  await flushPromises()
  return wrapper
}

async function setupTabWithSessions(
  count: number,
  titlePrefix = '会话'
): Promise<{ tabId: string; paneIds: string[] }> {
  const store = useWorkspaceStore()
  const tab = store.createTab('广播测试')
  const paneIds = [tab.focusedPaneId]
  for (let i = 1; i < count; i += 1) {
    store.splitPane(paneIds[i - 1], 'x')
    paneIds.push(store.focusedPane!.id)
  }
  for (let i = 0; i < paneIds.length; i += 1) {
    const paneId = paneIds[i]
    await store.openSessionInPane(paneId, `conn-${i + 1}`, `${titlePrefix}${i + 1}`)
    store.panes[paneId].status = 'connected'
  }
  return { tabId: tab.id, paneIds }
}

describe('工作区 UI：空窗格与连接选择器', () => {
  it('未绑定会话的窗格展示空态并能列出连接', async () => {
    const store = useWorkspaceStore()
    const tab = store.createTab('空标签')
    const wrapper = await mountPane(tab.focusedPaneId)

    expect(wrapper.text()).toContain('空窗格')
    expect(wrapper.text()).toContain('选择连接')

    await wrapper.find('.pane-empty .el-button').trigger('click')
    await flushPromises()
    // 连接中心未加载任何连接时，列表为空并给出提示
    expect(wrapper.find('.pane-picker').exists()).toBe(true)
    expect(wrapper.text()).toContain('没有匹配的连接')
    wrapper.unmount()
  })

  it('窗格标题栏提供拆分与关闭入口', async () => {
    const store = useWorkspaceStore()
    const tab = store.createTab('空标签')
    const wrapper = await mountPane(tab.focusedPaneId)

    const buttons = wrapper.findAll('.pane-btn')
    expect(buttons.length).toBeGreaterThanOrEqual(3)
    // 第三个按钮是关闭（拆分左右、拆分上下、关闭）
    await buttons[buttons.length - 1].trigger('click')
    await flushPromises()
    expect(store.tabs).toHaveLength(0)
    wrapper.unmount()
  })
})

describe('工作区 UI：分屏树渲染', () => {
  it('拆分后渲染两个窗格，关闭其中一个后剩余窗格仍在', async () => {
    const store = useWorkspaceStore()
    const tab = store.createTab('标签一')
    const rootPaneId = tab.focusedPaneId
    expect(store.splitPane(rootPaneId, 'x')).toBe(true)
    const newPaneId = store.focusedPane!.id

    // 用响应式宿主渲染，模拟 App.vue 中 `:node="tab.root"` 的传参方式
    const Host = defineComponent({
      setup() {
        const s = useWorkspaceStore()
        return () => h(WorkspaceGrid, { tabId: s.tabs[0].id })
      }
    })
    const wrapper = mount(Host, { global: { plugins: [ElementPlus] } })
    await flushPromises()

    expect(wrapper.findAll('.pane')).toHaveLength(2)
    expect(wrapper.find('.grid-divider').exists()).toBe(true)

    await store.closePane(newPaneId)
    await flushPromises()
    expect(wrapper.findAll('.pane')).toHaveLength(1)
    wrapper.unmount()
  })

  it('达到窗格上限后不再拆分', async () => {
    const store = useWorkspaceStore()
    const tab = store.createTab('标签一')
    const first = tab.focusedPaneId
    store.splitPane(first, 'x')
    store.splitPane(store.focusedPane!.id, 'y')
    store.splitPane(store.focusedPane!.id, 'x')
    expect(store.splitPane(store.focusedPane!.id, 'y')).toBe(false)
    expect(store.tabs[0].root).toBeDefined()
  })

  it('拆分时原窗格组件不重建，终端内容得以保留', async () => {
    const store = useWorkspaceStore()
    const tab = store.createTab('标签一')
    const wrapper = mount(WorkspaceGrid, {
      props: { tabId: tab.id },
      global: { plugins: [ElementPlus] }
    })
    await flushPromises()

    const firstPane = wrapper.find('.pane').element as HTMLElement
    firstPane.dataset.marker = 'keep'

    store.splitPane(tab.focusedPaneId, 'x')
    await flushPromises()

    const panes = wrapper.findAll('.pane')
    expect(panes).toHaveLength(2)
    const kept = panes.find((p) => (p.element as HTMLElement).dataset.marker === 'keep')
    expect(kept).toBeTruthy()
    // 同一个 DOM 节点：说明原窗格没有被卸载重建
    expect(kept?.element).toBe(firstPane)
    wrapper.unmount()
  })
})

describe('输入广播：store 状态与生命周期', () => {
  it('仅同一标签内至少 2 个已连接会话可开启广播', async () => {
    const store = useWorkspaceStore()
    const { paneIds } = await setupTabWithSessions(3)
    const [p1, p2, p3] = paneIds

    store.panes[p2].status = 'connecting'
    expect(store.startBroadcast([p1, p2])).toBe(false)
    expect(store.broadcast.active).toBe(false)
    store.panes[p2].status = 'connected'

    expect(store.startBroadcast([p1])).toBe(false)
    expect(store.startBroadcast([p1, p1])).toBe(false)

    const otherTab = store.createTab('其他标签')
    store.panes[otherTab.focusedPaneId].sessionId = 'other-sess'
    store.panes[otherTab.focusedPaneId].status = 'connected'
    expect(store.startBroadcast([p1, otherTab.focusedPaneId])).toBe(false)

    expect(store.startBroadcast([p1, p2])).toBe(true)
    expect(store.broadcast.active).toBe(true)
    expect(store.broadcast.paneIds).toEqual([p1, p2])
    expect(store.isPaneBroadcasting(p1)).toBe(true)
    expect(store.isPaneBroadcasting(p3)).toBe(false)
    expect(store.broadcastTargetsFor(p1)).toEqual([
      store.panes[p1].sessionId,
      store.panes[p2].sessionId
    ])
    expect(store.broadcastTargetsFor(p3)).toEqual([])

    store.stopBroadcast()
    expect(store.broadcast.active).toBe(false)
    expect(store.broadcast.paneIds).toEqual([])
    expect(store.broadcastTargetsFor(p1)).toEqual([])
  })

  it('成员断连自动移出，剩余不足 2 个退出广播', async () => {
    const api = (window as unknown as { api: ApiMock }).api
    const listeners: Array<(ev: Record<string, unknown>) => void> = []
    api.onSessionStatus = vi.fn((cb: (ev: Record<string, unknown>) => void) => {
      listeners.push(cb)
      return () => undefined
    })
    const store = useWorkspaceStore()
    const { paneIds } = await setupTabWithSessions(3)
    const [p1, p2, p3] = paneIds
    expect(listeners).toHaveLength(1)
    expect(store.startBroadcast([p1, p2, p3])).toBe(true)

    listeners[0]({ sessionId: store.panes[p3].sessionId, status: 'disconnected' })
    expect(store.broadcast.active).toBe(true)
    expect(store.broadcast.paneIds).toEqual([p1, p2])
    expect(store.broadcastTargetsFor(p1)).toEqual([
      store.panes[p1].sessionId,
      store.panes[p2].sessionId
    ])

    listeners[0]({ sessionId: store.panes[p2].sessionId, status: 'error' })
    expect(store.broadcast.active).toBe(false)
    expect(store.broadcastTargetsFor(p1)).toEqual([])
  })

  it('关闭会话、替换会话、重连与关闭标签自动收尾', async () => {
    const store = useWorkspaceStore()
    const { paneIds } = await setupTabWithSessions(2)
    const [p1, p2] = paneIds

    expect(store.startBroadcast([p1, p2])).toBe(true)
    await store.closePaneSession(store.panes[p2])
    expect(store.broadcast.active).toBe(false)

    await store.openSessionInPane(p2, 'conn-3', '会话3')
    store.panes[p2].status = 'connected'
    expect(store.startBroadcast([p1, p2])).toBe(true)
    await store.openSessionInPane(p2, 'conn-4', '会话4')
    expect(store.broadcast.active).toBe(false)
    store.panes[p2].status = 'connected'

    expect(store.startBroadcast([p1, p2])).toBe(true)
    await store.reconnectPane(p1)
    expect(store.broadcast.active).toBe(false)
    store.panes[p1].status = 'connected'

    expect(store.startBroadcast([p1, p2])).toBe(true)
    await store.closePane(p2)
    expect(store.broadcast.active).toBe(false)

    const second = await setupTabWithSessions(2)
    expect(store.startBroadcast(second.paneIds)).toBe(true)
    await store.closeTab(second.tabId)
    expect(store.broadcast.active).toBe(false)
    expect(store.broadcast.paneIds).toEqual([])
  })
})

describe('输入广播：入口与选择面板', () => {
  it('已连接会话不足 2 个时入口禁用且不打开面板', async () => {
    await setupTabWithSessions(1)
    const wrapper = mount(BroadcastControl, { global: { plugins: [ElementPlus] } })
    await flushPromises()
    const entry = wrapper.find('.broadcast-entry-btn')
    expect(entry.exists()).toBe(true)
    expect(entry.classes()).toContain('disabled')
    await entry.trigger('click')
    await flushPromises()
    expect(wrapper.find('.broadcast-panel').exists()).toBe(false)
    wrapper.unmount()
  })

  it('多选会话开始广播，广播面板可退出', async () => {
    const store = useWorkspaceStore()
    const { paneIds } = await setupTabWithSessions(3)
    const wrapper = mount(BroadcastControl, { global: { plugins: [ElementPlus] } })
    await flushPromises()
    const entry = wrapper.find('.broadcast-entry-btn')
    expect(entry.classes()).not.toContain('disabled')
    await entry.trigger('click')
    await flushPromises()
    expect(wrapper.find('.broadcast-panel').exists()).toBe(true)
    expect(wrapper.findAll('.broadcast-option')).toHaveLength(3)

    const inputs = wrapper.findAll<HTMLInputElement>('.broadcast-option input')
    // 默认勾选焦点窗格；再勾选另外两个会话中的指定成员
    expect(inputs[2].element.checked).toBe(true)
    expect(wrapper.find('.broadcast-btn.primary').attributes('disabled')).toBeDefined()
    await inputs[2].setValue(false)
    await inputs[0].setValue(true)
    expect(wrapper.find('.broadcast-btn.primary').attributes('disabled')).toBeDefined()
    await inputs[1].setValue(true)
    expect(wrapper.find('.broadcast-btn.primary').attributes('disabled')).toBeUndefined()
    await wrapper.find('.broadcast-btn.primary').trigger('click')
    await flushPromises()

    expect(store.broadcast.active).toBe(true)
    expect(store.broadcast.paneIds).toEqual([paneIds[0], paneIds[1]])
    expect(wrapper.find('.broadcast-panel').exists()).toBe(false)
    expect(wrapper.find('.broadcast-entry-btn').classes()).toContain('active')
    expect(wrapper.find('.broadcast-entry-count').text()).toBe('2')

    await wrapper.find('.broadcast-entry-btn').trigger('click')
    await flushPromises()
    const stopBtn = wrapper.find('.broadcast-btn.danger')
    expect(stopBtn.exists()).toBe(true)
    await stopBtn.trigger('click')
    await flushPromises()
    expect(store.broadcast.active).toBe(false)
    expect(wrapper.find('.broadcast-panel').exists()).toBe(false)
    wrapper.unmount()
  })

  it('切换标签时关闭广播面板', async () => {
    const store = useWorkspaceStore()
    await setupTabWithSessions(2)
    const wrapper = mount(BroadcastControl, { global: { plugins: [ElementPlus] } })
    await flushPromises()
    await wrapper.find('.broadcast-entry-btn').trigger('click')
    await flushPromises()
    expect(wrapper.find('.broadcast-panel').exists()).toBe(true)

    store.createTab('另一个标签')
    await flushPromises()
    expect(wrapper.find('.broadcast-panel').exists()).toBe(false)
    wrapper.unmount()
  })
})

describe('输入广播：窗格标识与目标透传', () => {
  it('广播成员显示角标并接收全部目标会话，非成员不显示', async () => {
    const store = useWorkspaceStore()
    const { paneIds } = await setupTabWithSessions(3)
    const [p1, p2, p3] = paneIds
    const wrapper = mount(TerminalPane, {
      props: { paneId: p1 },
      global: { plugins: [ElementPlus], stubs: { TerminalView: TerminalViewStub } }
    })
    await flushPromises()
    expect(wrapper.find('.broadcast-badge').exists()).toBe(false)
    expect(wrapper.find('.pane').classes()).not.toContain('broadcasting')
    expect(
      Array.from(wrapper.findComponent(TerminalViewStub).props('broadcastTargets') ?? [])
    ).toEqual([])

    expect(store.startBroadcast([p1, p2])).toBe(true)
    await flushPromises()
    expect(wrapper.find('.broadcast-badge').exists()).toBe(true)
    expect(wrapper.find('.broadcast-badge').text()).toContain('广播中')
    expect(wrapper.find('.pane').classes()).toContain('broadcasting')
    expect(
      Array.from(wrapper.findComponent(TerminalViewStub).props('broadcastTargets') ?? [])
    ).toEqual([store.panes[p1].sessionId, store.panes[p2].sessionId])
    wrapper.unmount()

    const other = mount(TerminalPane, {
      props: { paneId: p3 },
      global: { plugins: [ElementPlus], stubs: { TerminalView: TerminalViewStub } }
    })
    await flushPromises()
    expect(other.find('.broadcast-badge').exists()).toBe(false)
    expect(
      Array.from(other.findComponent(TerminalViewStub).props('broadcastTargets') ?? [])
    ).toEqual([])
    other.unmount()
  })
})

describe('输入广播：工作区提示条', () => {
  it('广播中显示数量提示条，可点击退出广播', async () => {
    const store = useWorkspaceStore()
    const { tabId, paneIds } = await setupTabWithSessions(2)
    const wrapper = mount(WorkspaceGrid, {
      props: { tabId },
      global: { plugins: [ElementPlus], stubs: { TerminalView: TerminalViewStub } }
    })
    await flushPromises()
    expect(wrapper.find('.broadcast-bar').exists()).toBe(false)
    expect(wrapper.findAll('.broadcast-badge')).toHaveLength(0)

    expect(store.startBroadcast(paneIds)).toBe(true)
    await flushPromises()
    const bar = wrapper.find('.broadcast-bar')
    expect(bar.exists()).toBe(true)
    expect(bar.text()).toContain('2')
    expect(bar.text()).toContain('退出广播')
    expect(wrapper.findAll('.broadcast-badge')).toHaveLength(2)

    await wrapper.find('.broadcast-bar-exit').trigger('click')
    await flushPromises()
    expect(store.broadcast.active).toBe(false)
    expect(wrapper.find('.broadcast-bar').exists()).toBe(false)
    expect(wrapper.findAll('.broadcast-badge')).toHaveLength(0)
    wrapper.unmount()
  })
})
