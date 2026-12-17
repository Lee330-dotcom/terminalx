// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { flushPromises, mount, VueWrapper, DOMWrapper } from '@vue/test-utils'
import { createPinia, setActivePinia } from 'pinia'
import ElementPlus from 'element-plus'
import SettingsPanel from '../SettingsPanel.vue'
import type { AiDiagnoseResult, Settings } from '@shared/types'

const SETTINGS: Settings = {
  mcpEnabled: true,
  mcpPort: 8080,
  mcpToken: 'token',
  mcpDisabledTools: [],
  mcpConfirmTimeoutMs: 120000,
  themeColor: '#10b981',
  backgroundColor: '#0d0d0d',
  navColor: '#141414',
  themeMode: 'dark',
  uiSkin: 'default',
  uiFont: '',
  windowOpacity: 100,
  uiScale: 100,
  terminalFontFamily: '',
  terminalFontSize: 13,
  terminalLineHeight: 1.2,
  terminalCursorStyle: 'block',
  terminalCursorBlink: true,
  autoLaunch: false,
  disableHardwareAcceleration: false,
  blockSystemSleep: false,
  closeButtonAction: 'hide',
  confirmOnClose: false,
  language: 'zh-CN',
  aiBaseUrl: 'http://127.0.0.1:8123/v1',
  aiModel: 'gpt-4o-mini',
  commandApprovalMode: 'auto',
  commandAllowlist: [],
  batchAiConcurrency: 5,
  transferSizeLimitMB: 1024,
  transferConcurrency: 2,
  sessionRecordingEnabled: false,
  sessionLogEnabled: false,
  localShell: { shell: '', args: [], cwd: '', env: {} },
  mcpClientServers: []
}

const MISMATCH: AiDiagnoseResult = {
  ok: true,
  configuredModel: 'gpt-4o-mini',
  servedModel: 'qwen-max',
  reportedModel: 'Qwen-Max',
  catalogChecked: true,
  catalogMatch: false,
  catalogSimilar: ['gpt-4o'],
  catalogSize: 3,
  verdict: 'mismatch',
  confidence: 'high',
  score: -2,
  probes: [
    {
      id: 'identity-zh',
      ok: true,
      servedModel: 'qwen-max',
      reportedModel: 'Qwen-Max',
      answer: '我是阿里云的 Qwen-Max。',
      durationMs: 12
    }
  ],
  durationMs: 30
}

type ApiMock = Record<string, ReturnType<typeof vi.fn>>

function makeApi(): ApiMock {
  return {
    getSettings: vi.fn(async () => SETTINGS),
    updateSettings: vi.fn(async (patch: Partial<Settings>) => ({ ...SETTINGS, ...patch })),
    getAppInfo: vi.fn(async () => ({ version: '1.0.0', platform: 'darwin' })),
    regenerateToken: vi.fn(async () => 'token'),
    exportSettings: vi.fn(async () => null),
    importSettings: vi.fn(async () => ({ ok: true })),
    aiStatus: vi.fn(async () => ({
      configured: true,
      keySet: true,
      baseUrl: SETTINGS.aiBaseUrl,
      model: SETTINGS.aiModel
    })),
    setAiKey: vi.fn(async () => ({
      configured: true,
      keySet: true,
      baseUrl: SETTINGS.aiBaseUrl,
      model: SETTINGS.aiModel
    })),
    listAiModels: vi.fn(async () => ({
      ok: true,
      models: [{ id: 'gpt-4o' }, { id: 'gpt-4o-mini' }, { id: 'qwen-max' }],
      durationMs: 5
    })),
    testAi: vi.fn(async () => ({ ok: true, durationMs: 18 })),
    diagnoseAi: vi.fn(async () => MISMATCH),
    listMcpClientServers: vi.fn(async () => []),
    saveMcpClientServer: vi.fn(async () => ({})),
    deleteMcpClientServer: vi.fn(async () => undefined),
    testMcpClientServer: vi.fn(async () => ({ ok: true, durationMs: 5, tools: [] })),
    listMcpClientAudit: vi.fn(async () => []),
    clearMcpClientAudit: vi.fn(async () => undefined),
    listMcpAgentTools: vi.fn(async () => []),
    previewMcpAgentTool: vi.fn(async (toolId: string) => ({
      toolId,
      name: toolId,
      method: 'file',
      conflict: 'none'
    })),
    applyMcpAgentTool: vi.fn(async () => ({ ok: true })),
    onUpdateProgress: vi.fn(() => () => {})
  }
}

async function mountPanel(navLabel = 'AI'): Promise<VueWrapper> {
  const pinia = createPinia()
  setActivePinia(pinia)
  const wrapper = mount(SettingsPanel, {
    props: { visible: false },
    global: { plugins: [pinia, ElementPlus] },
    attachTo: document.body
  })
  // 面板常驻挂载、由 visible 控制显示，打开动作才会触发配置加载
  await wrapper.setProps({ visible: true })
  await flushPromises()
  const nav = wrapper.findAll('.nav-item').find((n) => n.text().includes(navLabel))
  expect(nav).toBeTruthy()
  await nav?.trigger('click')
  await flushPromises()
  return wrapper
}

/** `<script setup>` 默认不暴露内部状态，测试通过 setupState 读取/改值 */
function setupState<T>(wrapper: VueWrapper): T {
  return (wrapper.vm.$ as unknown as { setupState: T }).setupState
}

function buttonByText(wrapper: VueWrapper, text: string): DOMWrapper<Element> | undefined {
  return wrapper.findAll('.test-actions button').find((b) => b.text().includes(text))
}

// Element Plus 部分组件依赖 ResizeObserver，jsdom 里用最小实现垫上
class ResizeObserverStub {
  observe(): void {
    /* jsdom stub */
  }
  unobserve(): void {
    /* jsdom stub */
  }
  disconnect(): void {
    /* jsdom stub */
  }
}

function ensureResizeObserver(): void {
  if (!('ResizeObserver' in globalThis)) {
    ;(globalThis as unknown as { ResizeObserver: unknown }).ResizeObserver = ResizeObserverStub
  }
}

describe('设置 - AI：模型下拉框与模型诊断', () => {
  beforeEach(() => {
    const api = makeApi()
    ;(window as unknown as { api: ApiMock }).api = api
    ensureResizeObserver()
  })

  it('进入 AI 分区后模型名是可模糊搜索的下拉框，并已加载目录', async () => {
    const wrapper = await mountPanel()
    const select = wrapper.findComponent({ name: 'ElSelect' })
    expect(select.exists()).toBe(true)
    expect(select.props('filterable')).toBe(true)
    expect(select.props('allowCreate')).toBe(true)
    expect((window as unknown as { api: ApiMock }).api.listAiModels).toHaveBeenCalled()
    wrapper.unmount()
  })

  it('测试连接未通过时诊断按钮禁用且点击不发起请求', async () => {
    const api = (window as unknown as { api: ApiMock }).api
    const wrapper = await mountPanel()
    const diagnose = buttonByText(wrapper, '诊断')
    expect(diagnose).toBeTruthy()
    expect(diagnose?.attributes('disabled')).toBeDefined()

    await diagnose?.trigger('click')
    await flushPromises()
    expect(api.diagnoseAi).not.toHaveBeenCalled()
    wrapper.unmount()
  })

  it('测试连接通过后按钮可用，诊断结果展示不一致结论', async () => {
    const api = (window as unknown as { api: ApiMock }).api
    const wrapper = await mountPanel()

    await buttonByText(wrapper, '测试')?.trigger('click')
    await flushPromises()

    const diagnose = buttonByText(wrapper, '诊断')
    expect(diagnose?.attributes('disabled')).toBeUndefined()

    await diagnose?.trigger('click')
    await flushPromises()

    expect(api.diagnoseAi).toHaveBeenCalledTimes(1)
    expect(wrapper.find('.diagnose-grid').exists()).toBe(true)
    const text = wrapper.text()
    expect(text).toContain('不一致')
    expect(text).toContain('qwen-max')
    expect(text).toContain('Qwen-Max')
    wrapper.unmount()
  })

  it('改动模型名会让诊断按钮重新变回禁用', async () => {
    const wrapper = await mountPanel()

    await buttonByText(wrapper, '测试')?.trigger('click')
    await flushPromises()
    expect(buttonByText(wrapper, '诊断')?.attributes('disabled')).toBeUndefined()

    const vm = setupState<{ aiModel: string }>(wrapper)
    vm.aiModel = 'gpt-4o'
    await flushPromises()
    expect(buttonByText(wrapper, '诊断')?.attributes('disabled')).toBeDefined()
    wrapper.unmount()
  })
})

describe('设置 - MCP：外部 MCP 服务', () => {
  beforeEach(() => {
    const api = makeApi()
    ;(window as unknown as { api: ApiMock }).api = api
    ensureResizeObserver()
  })

  it('展示外部 MCP 服务列表、命令与连接状态', async () => {
    const api = (window as unknown as { api: ApiMock }).api
    api.listMcpClientServers = vi.fn(async () => [
      {
        id: 'mcp_1',
        name: '数据库查询',
        enabled: true,
        transport: 'stdio',
        command: 'npx',
        args: ['-y', '@example/mcp-db'],
        cwd: '',
        url: '',
        envKeys: ['DB_PASSWORD'],
        headerKeys: [],
        createdAt: 1,
        updatedAt: 1,
        status: 'connected',
        toolCount: 3
      }
    ])
    const wrapper = await mountPanel('MCP')
    await flushPromises()
    expect(api.listMcpClientServers).toHaveBeenCalled()
    const row = wrapper.find('.mcp-client-row')
    expect(row.exists()).toBe(true)
    expect(row.text()).toContain('数据库查询')
    expect(row.text()).toContain('已连接 · 3 个工具')
    expect(row.text()).toContain('npx -y @example/mcp-db')
    wrapper.unmount()
  })

  it('新增外部 MCP 服务提交归一化输入并刷新列表', async () => {
    const api = (window as unknown as { api: ApiMock }).api
    const wrapper = await mountPanel('MCP')
    await flushPromises()
    expect(wrapper.find('.mcp-client-empty').exists()).toBe(true)
    const addBtn = wrapper
      .findAll('.settings-content button')
      .find((b) => b.text().includes('添加服务'))
    expect(addBtn).toBeTruthy()
    await addBtn?.trigger('click')
    await flushPromises()
    const vm = setupState<{
      mcpClientForm: {
        name: string
        transport: string
        command: string
        argsText: string
        cwd: string
        url: string
      }
    }>(wrapper)
    vm.mcpClientForm.name = '数据库查询'
    vm.mcpClientForm.command = 'npx'
    vm.mcpClientForm.argsText = ' -y \n\n@example/mcp-db '
    await flushPromises()
    const saveBtn = wrapper
      .findAll('.mcp-form-actions button')
      .find((b) => b.text().includes('保存'))
    expect(saveBtn).toBeTruthy()
    await saveBtn?.trigger('click')
    await flushPromises()
    expect(api.saveMcpClientServer).toHaveBeenCalledWith({
      name: '数据库查询',
      transport: 'stdio',
      args: ['-y', '@example/mcp-db'],
      env: {},
      removeEnvKeys: [],
      headers: {},
      removeHeaderKeys: [],
      command: 'npx',
      cwd: ''
    })
    expect(api.listMcpClientServers).toHaveBeenCalled()
    expect(wrapper.find('.mcp-client-form').exists()).toBe(false)
    wrapper.unmount()
  })
})

describe('设置 - MCP：连接信息复制与 Agent 工具', () => {
  const FULL_CONFIG = JSON.stringify(
    {
      mcpServers: {
        terminalx: {
          type: 'http',
          url: 'http://127.0.0.1:8080/mcp',
          headers: { Authorization: 'Bearer token' }
        }
      }
    },
    null,
    2
  )

  let writeText: ReturnType<typeof vi.fn>

  beforeEach(() => {
    const api = makeApi()
    ;(window as unknown as { api: ApiMock }).api = api
    writeText = vi.fn(async () => undefined)
    Object.defineProperty(window.navigator, 'clipboard', {
      value: { writeText },
      configurable: true
    })
    ensureResizeObserver()
  })

  function contentButton(wrapper: VueWrapper, text: string): DOMWrapper<Element> | undefined {
    return wrapper.findAll('.settings-content button').find((b) => b.text().trim() === text)
  }

  function dialogConfirmButton(): HTMLButtonElement | undefined {
    return Array.from(document.querySelectorAll('.el-dialog__footer button')).find((b) =>
      b.textContent?.includes('确认写入')
    ) as HTMLButtonElement | undefined
  }

  it('复制完整配置 JSON 含地址与 Bearer 鉴权', async () => {
    const wrapper = await mountPanel('MCP')
    await flushPromises()
    const copyBtn = contentButton(wrapper, '复制 JSON')
    expect(copyBtn).toBeTruthy()
    await copyBtn?.trigger('click')
    await flushPromises()
    expect(writeText).toHaveBeenCalledWith(FULL_CONFIG)
    wrapper.unmount()
  })

  it('点击 deeplink 工具直接唤起，不弹写入确认', async () => {
    const api = (window as unknown as { api: ApiMock }).api
    api.listMcpAgentTools = vi.fn(async () => [
      { id: 'qoder', name: 'Qoder', method: 'deeplink' },
      { id: 'claude-code', name: 'Claude Code', method: 'file' }
    ])
    const wrapper = await mountPanel('MCP')
    await flushPromises()
    const qoderBtn = contentButton(wrapper, 'Qoder')
    expect(qoderBtn).toBeTruthy()
    await qoderBtn?.trigger('click')
    await flushPromises()
    expect(api.applyMcpAgentTool).toHaveBeenCalledWith('qoder')
    expect(api.previewMcpAgentTool).not.toHaveBeenCalled()
    expect(document.querySelector('.agent-write')).toBeNull()
    wrapper.unmount()
  })

  it('文件类工具先预览，确认后写入并关闭弹窗', async () => {
    const api = (window as unknown as { api: ApiMock }).api
    api.listMcpAgentTools = vi.fn(async () => [
      { id: 'claude-code', name: 'Claude Code', method: 'file' }
    ])
    api.previewMcpAgentTool = vi.fn(async () => ({
      toolId: 'claude-code',
      name: 'Claude Code',
      method: 'file',
      targetPath: '/Users/u/.claude.json',
      snippet: '"terminalx": { "type": "http" }',
      conflict: 'different'
    }))
    const wrapper = await mountPanel('MCP')
    await flushPromises()
    await contentButton(wrapper, 'Claude Code')?.trigger('click')
    await flushPromises()

    const dialog = document.querySelector('.agent-write')
    expect(dialog).toBeTruthy()
    expect(dialog?.textContent).toContain('/Users/u/.claude.json')
    expect(dialog?.textContent).toContain('将覆盖已有的 terminalx 配置')
    expect(dialog?.textContent).toContain('"terminalx": { "type": "http" }')
    expect(api.applyMcpAgentTool).not.toHaveBeenCalled()

    dialogConfirmButton()?.click()
    await flushPromises()
    expect(api.applyMcpAgentTool).toHaveBeenCalledWith('claude-code')
    const vm = setupState<{ mcpAgentDialogOpen: boolean }>(wrapper)
    expect(vm.mcpAgentDialogOpen).toBe(false)
    wrapper.unmount()
  })

  it('同名配置等价时不弹窗也不写入', async () => {
    const api = (window as unknown as { api: ApiMock }).api
    api.listMcpAgentTools = vi.fn(async () => [{ id: 'codex', name: 'Codex', method: 'file' }])
    api.previewMcpAgentTool = vi.fn(async () => ({
      toolId: 'codex',
      name: 'Codex',
      method: 'file',
      targetPath: '/Users/u/.codex/config.toml',
      snippet: '[mcp_servers.terminalx]',
      conflict: 'same'
    }))
    const wrapper = await mountPanel('MCP')
    await flushPromises()
    await contentButton(wrapper, 'Codex')?.trigger('click')
    await flushPromises()
    expect(api.applyMcpAgentTool).not.toHaveBeenCalled()
    expect(document.querySelector('.agent-write')).toBeNull()
    wrapper.unmount()
  })

  it('预览读取失败时报错且不弹窗', async () => {
    const api = (window as unknown as { api: ApiMock }).api
    api.listMcpAgentTools = vi.fn(async () => [{ id: 'trae', name: 'Trae CN', method: 'file' }])
    api.previewMcpAgentTool = vi.fn(async () => ({
      toolId: 'trae',
      name: 'Trae CN',
      method: 'file',
      conflict: 'none',
      error: '现有配置文件不是有效的 JSON，未写入'
    }))
    const wrapper = await mountPanel('MCP')
    await flushPromises()
    await contentButton(wrapper, 'Trae CN')?.trigger('click')
    await flushPromises()
    expect(api.applyMcpAgentTool).not.toHaveBeenCalled()
    expect(document.querySelector('.agent-write')).toBeNull()
    wrapper.unmount()
  })

  it('豆包工作与其他 Agent 入口复制完整配置 JSON', async () => {
    const wrapper = await mountPanel('MCP')
    await flushPromises()
    expect(wrapper.find('.agent-manual-list').text()).toContain('其他 Agent')
    const copyBtns = wrapper.findAll('.agent-manual-row button')
    expect(copyBtns).toHaveLength(2)
    await copyBtns[0].trigger('click')
    await flushPromises()
    expect(writeText).toHaveBeenLastCalledWith(FULL_CONFIG)
    await copyBtns[1].trigger('click')
    await flushPromises()
    expect(writeText).toHaveBeenCalledTimes(2)
    expect(writeText).toHaveBeenLastCalledWith(FULL_CONFIG)
    wrapper.unmount()
  })
})

describe('设置 - 主题：界面风格', () => {
  beforeEach(() => {
    const api = makeApi()
    ;(window as unknown as { api: ApiMock }).api = api
    ensureResizeObserver()
  })

  afterEach(() => {
    const root = document.documentElement
    delete root.dataset.skin
    root.removeAttribute('style')
    root.classList.remove('dark')
  })

  function skinOption(wrapper: VueWrapper): DOMWrapper<Element> | undefined {
    return wrapper
      .findAll('.settings-segment')
      .find((b) => b.text().includes('信号实验室·技术杂志'))
  }

  it('提供信号实验室风格选项，深色底切换套用 signal-night 预设', async () => {
    const api = (window as unknown as { api: ApiMock }).api
    const wrapper = await mountPanel('主题界面')
    const option = skinOption(wrapper)
    expect(option).toBeTruthy()
    await option?.trigger('click')
    await flushPromises()
    expect(api.updateSettings).toHaveBeenCalledWith({
      uiSkin: 'signal',
      themeColor: '#ff6b3d',
      backgroundColor: '#0f1115',
      navColor: '#14171d',
      themeMode: 'dark'
    })
    expect(document.documentElement.dataset.skin).toBe('signal')
    wrapper.unmount()
  })

  it('浅色底切换套用 signal-paper 预设', async () => {
    const api = (window as unknown as { api: ApiMock }).api
    api.getSettings = vi.fn(async () => ({
      ...SETTINGS,
      themeColor: '#059669',
      backgroundColor: '#f4f5f6',
      navColor: '#ffffff',
      themeMode: 'light'
    }))
    const wrapper = await mountPanel('主题界面')
    const option = skinOption(wrapper)
    expect(option).toBeTruthy()
    await option?.trigger('click')
    await flushPromises()
    expect(api.updateSettings).toHaveBeenCalledWith({
      uiSkin: 'signal',
      themeColor: '#c8441d',
      backgroundColor: '#f4f2ec',
      navColor: '#faf8f2',
      themeMode: 'light'
    })
    expect(document.documentElement.dataset.skin).toBe('signal')
    wrapper.unmount()
  })

  it.each([
    ['磷光绿·复古终端', 'phosphor', '#39ff88', '#070b08', '#0d140f'],
    ['静蓝工业·Linear', 'linear', '#5aa9ff', '#0b0f17', '#131a26'],
    ['苔纸·素简', 'moss', '#9db68c', '#141815', '#1a1f1b'],
    ['黑金·夜航', 'noir', '#e8c37a', '#0d0d0f', '#141416']
  ])('深色底选择 %s 套用夜间预设', async (label, skin, themeColor, backgroundColor, navColor) => {
    const api = (window as unknown as { api: ApiMock }).api
    const wrapper = await mountPanel('主题界面')
    const option = wrapper.findAll('.settings-segment').find((b) => b.text().includes(label))
    expect(option).toBeTruthy()
    await option?.trigger('click')
    await flushPromises()
    expect(api.updateSettings).toHaveBeenCalledWith({
      uiSkin: skin,
      themeColor,
      backgroundColor,
      navColor,
      themeMode: 'dark'
    })
    expect(document.documentElement.dataset.skin).toBe(skin)
    wrapper.unmount()
  })

  it.each([
    ['磷光绿·复古终端', 'phosphor', '#127a3a', '#eef5ee', '#f6faf6'],
    ['静蓝工业·Linear', 'linear', '#2f6fed', '#f5f7fb', '#ffffff'],
    ['苔纸·素简', 'moss', '#5e7a52', '#f0f1e9', '#f7f8f1'],
    ['黑金·夜航', 'noir', '#8a651a', '#f7f3ea', '#fbf8f1']
  ])('浅色底选择 %s 套用日间预设', async (label, skin, themeColor, backgroundColor, navColor) => {
    const api = (window as unknown as { api: ApiMock }).api
    api.getSettings = vi.fn(async () => ({
      ...SETTINGS,
      themeColor: '#059669',
      backgroundColor: '#f4f5f6',
      navColor: '#ffffff',
      themeMode: 'light'
    }))
    const wrapper = await mountPanel('主题界面')
    const option = wrapper.findAll('.settings-segment').find((b) => b.text().includes(label))
    expect(option).toBeTruthy()
    await option?.trigger('click')
    await flushPromises()
    expect(api.updateSettings).toHaveBeenCalledWith({
      uiSkin: skin,
      themeColor,
      backgroundColor,
      navColor,
      themeMode: 'light'
    })
    expect(document.documentElement.dataset.skin).toBe(skin)
    wrapper.unmount()
  })
})
