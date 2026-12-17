<script setup lang="ts">
import { computed, onMounted, onUnmounted, ref, watch } from 'vue'
import { ElMessage, ElMessageBox } from 'element-plus'
import {
  Brush,
  Close,
  Connection,
  Cpu,
  Download,
  EditPen,
  Files,
  FolderOpened,
  Lock,
  MagicStick,
  Monitor,
  Plus,
  Refresh,
  Search,
  Setting,
  VideoCamera
} from '@element-plus/icons-vue'
import {
  AiDiagnoseConfidence,
  AiDiagnoseResult,
  AiDiagnoseVerdict,
  AppInfo,
  CommandAllowlistEntry,
  CommandApprovalMode,
  ConnectionWithStatus,
  LocalShellCandidate,
  LocalShellConfig,
  McpAgentPreview,
  McpAgentToolId,
  McpAgentToolInfo,
  McpClientServerInput,
  McpClientServerView,
  McpClientTestResult,
  McpClientTransport,
  Settings,
  TerminalCursorStyle,
  ThemeMode,
  UiSkin,
  UpdateCheckResult
} from '@shared/types'
import { isDarkColor } from '@shared/color'
import { LEARN_APPROVAL_THRESHOLD, normalizeAllowlistPattern } from '@shared/commandAllowlist'
import { buildFullConfigJson } from '@shared/mcpAgent'
import { storeToRefs } from 'pinia'
import { useSettingsStore } from '../stores/settings'
import { useHostKeyStore } from '../stores/hostKeys'
import SnippetManager from './SnippetManager.vue'
import SettingsGroup from './SettingsGroup.vue'
import SettingsSegmented from './SettingsSegmented.vue'
import { t, setLang, Lang } from '../i18n'
import { copyToClipboard } from '../utils/clipboard'
import { DEFAULT_THEME, THEME_PRESETS, ThemePreset } from '../theme'

const props = defineProps<{ visible: boolean }>()
const emit = defineEmits<{ 'update:visible': [boolean] }>()

const settingsStore = useSettingsStore()
const hostKeyStore = useHostKeyStore()
const { settings } = storeToRefs(settingsStore)
const appInfo = ref<AppInfo | null>(null)
const activeSection = ref('theme')
const showToken = ref(false)
const searchQuery = ref('')
const newAllowlistPattern = ref('')
const allowlist = computed<CommandAllowlistEntry[]>(() => settings.value?.commandAllowlist ?? [])

const sections = [
  { id: 'theme', key: 'settings.theme', icon: Brush },
  { id: 'terminal', key: 'settings.terminal', icon: Cpu },
  { id: 'update', key: 'settings.update', icon: Download },
  { id: 'ai', key: 'settings.ai', icon: MagicStick },
  { id: 'mcp', key: 'settings.mcp', icon: Connection },
  { id: 'hostkey', key: 'hostKey.section', icon: Lock },
  { id: 'snippets', key: 'snippet.section', icon: EditPen },
  { id: 'local', key: 'local.section', icon: Monitor },
  { id: 'transfer', key: 'settings.transfer', icon: FolderOpened },
  { id: 'recording', key: 'settings.recording', icon: VideoCamera },
  { id: 'backup', key: 'settings.backup', icon: Files },
  { id: 'system', key: 'settings.system', icon: Setting }
]

const filteredSections = computed(() => {
  const q = searchQuery.value.trim().toLowerCase()
  if (!q) return sections
  return sections.filter((s) => t(s.key).toLowerCase().includes(q))
})

const bgPresets = [
  '#0d0d0d',
  '#141414',
  '#0b1526',
  '#101728',
  '#0e1a13',
  '#1c1408',
  '#151020',
  '#0f2020'
]
const themePresets = ['#10b981', '#409eff', '#8b5cf6', '#06b6d4', '#f59e0b', '#ef4444']
const fontOptions = computed(() => [
  { label: t('theme.systemDefault'), value: '' },
  { label: 'PingFang SC', value: 'PingFang SC' },
  { label: 'Microsoft YaHei', value: 'Microsoft YaHei' },
  { label: 'Helvetica Neue', value: 'Helvetica Neue' }
])
const terminalFontOptions = computed(() => [
  { label: t('terminal.fontSystem'), value: '' },
  { label: 'JetBrains Mono', value: "'JetBrains Mono', monospace" },
  { label: 'Fira Code', value: "'Fira Code', monospace" },
  { label: 'Source Code Pro', value: "'Source Code Pro', monospace" },
  { label: 'SF Mono', value: "'SF Mono', monospace" },
  { label: 'Hack', value: 'Hack, monospace' },
  { label: 'Menlo', value: 'Menlo, monospace' }
])

const toolGroups = [
  {
    nameKey: 'mcp.groupSsh',
    tools: [
      { name: 'list_connections', descKey: 'mcp.tool.listConnections' },
      { name: 'list_sessions', descKey: 'mcp.tool.listSessions' },
      { name: 'exec_command', descKey: 'mcp.tool.execCommand' },
      { name: 'read_terminal', descKey: 'mcp.tool.readTerminal' }
    ]
  },
  {
    nameKey: 'mcp.groupFiles',
    tools: [{ name: 'sftp_list', descKey: 'mcp.tool.sftpList' }]
  },
  {
    nameKey: 'mcp.groupTransfer',
    tools: [
      { name: 'sftp_upload', descKey: 'mcp.tool.sftpUpload' },
      { name: 'sftp_download', descKey: 'mcp.tool.sftpDownload' }
    ]
  }
]

const changelog = [
  {
    version: 'v1.7.0',
    date: '2026-12-16',
    items: [
      'changelog.v170.1',
      'changelog.v170.2',
      'changelog.v170.3',
      'changelog.v170.4',
      'changelog.v170.5'
    ]
  },
  {
    version: 'v1.6.0',
    date: '2026-12-15',
    items: [
      'changelog.v160.1',
      'changelog.v160.2',
      'changelog.v160.3',
      'changelog.v160.4',
      'changelog.v160.5'
    ]
  },
  {
    version: 'v1.5.0',
    date: '2026-12-14',
    items: [
      'changelog.v150.1',
      'changelog.v150.2',
      'changelog.v150.3',
      'changelog.v150.4',
      'changelog.v150.5'
    ]
  },
  {
    version: 'v1.4.1',
    date: '2026-12-14',
    items: ['changelog.v141.1', 'changelog.v141.2', 'changelog.v141.3', 'changelog.v141.4']
  },
  {
    version: 'v1.4.0',
    date: '2026-12-14',
    items: ['changelog.v140.1', 'changelog.v140.2', 'changelog.v140.3']
  },
  {
    version: 'v1.3.1',
    date: '2026-12-10',
    items: ['changelog.v131.1']
  },
  {
    version: 'v1.3.0',
    date: '2026-12-10',
    items: ['changelog.v130.1', 'changelog.v130.2', 'changelog.v130.3']
  },
  {
    version: 'v1.2.0',
    date: '2026-12-10',
    items: [
      'changelog.v120.1',
      'changelog.v120.2',
      'changelog.v120.3',
      'changelog.v120.4',
      'changelog.v120.5'
    ]
  },
  {
    version: 'v1.0.0',
    date: '2026-11-24',
    items: ['changelog.v100.1', 'changelog.v100.2', 'changelog.v100.3']
  },
  {
    version: 'v0.9.0',
    date: '2026-09-12',
    items: ['changelog.v090.1', 'changelog.v090.2']
  },
  {
    version: 'v0.8.0',
    date: '2026-09-05',
    items: ['changelog.v080.1', 'changelog.v080.2']
  }
]

// 本地编辑态（拖动/输入过程中不落盘，change 时保存）
const windowOpacity = ref(100)
const uiScale = ref(100)
const uiFont = ref('')
const terminalFontFamily = ref('')
const terminalFontSize = ref(13)
const terminalLineHeight = ref(1.2)
const terminalCursorStyle = ref<TerminalCursorStyle>('block')
const terminalCursorBlink = ref(true)
const mcpPort = ref(8080)
const mcpConfirmTimeoutMs = ref(120000)
/** 「开放主机」清单：MCP 可访问的连接集合 */
const mcpConnections = ref<ConnectionWithStatus[]>([])

/** Agent 工具集成：本机已安装的工具列表与写入确认弹窗 */
const mcpAgentTools = ref<McpAgentToolInfo[]>([])
const mcpAgentBusyId = ref<McpAgentToolId | null>(null)
const mcpAgentWriting = ref(false)
const mcpAgentPreview = ref<McpAgentPreview | null>(null)
const mcpAgentDialogOpen = ref(false)

/** 外部 MCP 服务（AI 助手可调用的外部工具来源） */
interface McpSecretRow {
  key: string
  value: string
  stored: boolean
  remove: boolean
}
const mcpClientServers = ref<McpClientServerView[]>([])
const mcpClientFormOpen = ref(false)
const mcpClientEditingId = ref<string | null>(null)
const mcpClientSaving = ref(false)
const mcpClientTesting = ref(false)
const mcpClientTestResult = ref<McpClientTestResult | null>(null)
const mcpClientTestingId = ref<string | null>(null)
const mcpClientForm = ref({
  name: '',
  transport: 'stdio' as McpClientTransport,
  command: '',
  argsText: '',
  cwd: '',
  url: ''
})
const mcpClientEnvRows = ref<McpSecretRow[]>([])
const mcpClientHeaderRows = ref<McpSecretRow[]>([])
const closeButtonAction = ref<'quit' | 'hide'>('hide')
const transferSizeLimitMB = ref(1024)
const transferConcurrency = ref(2)
const batchAiConcurrency = ref(5)
const aiBaseUrl = ref('')
const aiModel = ref('')
const aiKeyInput = ref('')
const aiKeySet = ref(false)
const aiTesting = ref(false)
/** 模型名候选：来自服务端 /models 目录，支持模糊搜索与手动创建 */
const aiModelOptions = ref<string[]>([])
const aiModelsLoading = ref(false)
const aiModelsError = ref('')
/** 只有「测试连接」通过后才允许诊断，配置一改立即失效 */
const aiTestPassed = ref(false)
const aiDiagnosing = ref(false)
const aiDiagnoseResult = ref<AiDiagnoseResult | null>(null)

/** 软件更新：检查 → 自动下载 → 下载完确认安装 */
type UpdatePhase = 'idle' | 'checking' | 'downloading' | 'downloaded' | 'latest' | 'error'
const updatePhase = ref<UpdatePhase>('idle')
const updateInfo = ref<UpdateCheckResult | null>(null)
const updatePercent = ref(0)
const updateError = ref('')
let stopUpdateProgress: (() => void) | null = null

/** 本地终端配置：编辑态独立于已保存设置，改动时才落盘 */
const localShell = ref<LocalShellConfig>({ shell: '', args: [], cwd: '', env: {} })
const localShellArgsText = ref('')
const localCwd = ref('')
/** 环境变量按行编辑，保存时再合并成对象 */
const localEnvRows = ref<{ key: string; value: string }[]>([])
/** 主进程探测到的可用 shell */
const detectedShells = ref<LocalShellCandidate[]>([])

function syncLocalShellRefs(): void {
  const cfg = settings.value?.localShell
  if (!cfg) return
  localShell.value = {
    shell: cfg.shell ?? '',
    args: [...(cfg.args ?? [])],
    cwd: cfg.cwd ?? '',
    env: { ...(cfg.env ?? {}) }
  }
  localShellArgsText.value = (cfg.args ?? []).join(' ')
  localCwd.value = cfg.cwd ?? ''
  localEnvRows.value = Object.entries(cfg.env ?? {}).map(([key, value]) => ({ key, value }))
}

/** 载入本机 shell 候选：用于下拉选择 */
async function loadDetectedShells(): Promise<void> {
  try {
    detectedShells.value = await window.api.listLocalShells()
  } catch {
    detectedShells.value = []
  }
}

function addEnvRow(): void {
  localEnvRows.value.push({ key: '', value: '' })
}

function removeEnvRow(index: number): void {
  localEnvRows.value.splice(index, 1)
}

/** 落盘本地终端配置：参数按空白拆分，环境变量按行合并 */
async function saveLocalShell(): Promise<void> {
  const env: Record<string, string> = {}
  for (const row of localEnvRows.value) {
    const key = row.key.trim()
    if (!key) continue
    env[key] = row.value
  }
  const args = localShellArgsText.value.trim() ? localShellArgsText.value.trim().split(/\s+/) : []
  localShell.value = { shell: localShell.value.shell.trim(), args, cwd: localCwd.value.trim(), env }
  await save({ localShell: localShell.value })
}

function syncLocalRefs(): void {
  const s = settings.value
  if (!s) return
  windowOpacity.value = s.windowOpacity
  uiScale.value = s.uiScale
  uiFont.value = s.uiFont
  terminalFontFamily.value = s.terminalFontFamily
  terminalFontSize.value = s.terminalFontSize
  terminalLineHeight.value = s.terminalLineHeight
  terminalCursorStyle.value = s.terminalCursorStyle
  terminalCursorBlink.value = s.terminalCursorBlink
  mcpPort.value = s.mcpPort
  mcpConfirmTimeoutMs.value = s.mcpConfirmTimeoutMs
  closeButtonAction.value = s.closeButtonAction
  transferSizeLimitMB.value = s.transferSizeLimitMB
  transferConcurrency.value = s.transferConcurrency
  batchAiConcurrency.value = s.batchAiConcurrency
  syncLocalShellRefs()
}

async function save(patch: Partial<Omit<Settings, 'mcpToken'>>): Promise<void> {
  try {
    await settingsStore.update(patch)
  } catch (err) {
    ElMessage.error(t('settings.saveFailed', { err: String(err) }))
  }
}

async function addAllowlist(): Promise<void> {
  const pattern = normalizeAllowlistPattern(newAllowlistPattern.value)
  if (!pattern) {
    ElMessage.warning(t('mcp.allowlistInvalid'))
    return
  }
  if (allowlist.value.some((entry) => entry.pattern === pattern)) {
    ElMessage.warning(t('mcp.allowlistExists'))
    return
  }
  const now = Date.now()
  await save({
    commandAllowlist: [
      ...allowlist.value,
      {
        id: `${now}-${Math.random().toString(36).slice(2, 8)}`,
        pattern,
        sample: '',
        approvedCount: 0,
        source: 'manual',
        enabled: true,
        createdAt: now,
        updatedAt: now
      }
    ]
  })
  newAllowlistPattern.value = ''
  ElMessage.success(t('mcp.allowlistAdded'))
}

async function toggleAllowlist(id: string, enabled: boolean): Promise<void> {
  await save({
    commandAllowlist: allowlist.value.map((entry) =>
      entry.id === id ? { ...entry, enabled, updatedAt: Date.now() } : entry
    )
  })
}

async function removeAllowlist(id: string): Promise<void> {
  await save({ commandAllowlist: allowlist.value.filter((entry) => entry.id !== id) })
}

async function clearAllowlist(): Promise<void> {
  try {
    await ElMessageBox.confirm(t('mcp.allowlistClearConfirm'), t('mcp.allowlist'), {
      type: 'warning'
    })
  } catch {
    return
  }
  await save({ commandAllowlist: [] })
  ElMessage.success(t('mcp.allowlistCleared'))
}

function onCursorStyleChange(value: string): void {
  terminalCursorStyle.value = value as TerminalCursorStyle
  void save({ terminalCursorStyle: value as TerminalCursorStyle })
}

/** 依据底色深浅推导外观模式：选了深色底就进深色模式，浅色底进浅色模式。 */
function modeForColor(hex: string): ThemeMode {
  return isDarkColor(hex) ? 'dark' : 'light'
}

function isPresetActive(p: ThemePreset): boolean {
  const s = settings.value
  if (!s) return false
  return (
    s.themeColor === p.themeColor &&
    s.backgroundColor === p.backgroundColor &&
    s.navColor === p.navColor &&
    s.themeMode === modeForColor(p.backgroundColor)
  )
}

const SKIN_PRESET_IDS: Record<Exclude<UiSkin, 'default'>, { dark: string; light: string }> = {
  winc: { dark: 'winc-night', light: 'winc-paper' },
  termius: { dark: 'termius-night', light: 'termius-day' },
  signal: { dark: 'signal-night', light: 'signal-paper' },
  phosphor: { dark: 'phosphor-night', light: 'phosphor-day' },
  linear: { dark: 'linear-night', light: 'linear-day' },
  moss: { dark: 'moss-night', light: 'moss-day' },
  noir: { dark: 'noir-night', light: 'noir-day' }
}

/** 切换界面风格：纸墨 / 深空 / 信号实验室等风格会按当前明暗自动套用对应预设。 */
async function applySkin(skin: UiSkin): Promise<void> {
  const s = settings.value
  if (!s) return
  if (skin !== 'default') {
    const ids = SKIN_PRESET_IDS[skin]
    const presetId = isDarkColor(s.backgroundColor) ? ids.dark : ids.light
    const preset = THEME_PRESETS.find((p) => p.id === presetId)
    if (preset) {
      await save({
        uiSkin: skin,
        themeColor: preset.themeColor,
        backgroundColor: preset.backgroundColor,
        navColor: preset.navColor,
        themeMode: modeForColor(preset.backgroundColor)
      })
      return
    }
  }
  await save({ uiSkin: skin })
}

async function restoreDefault(): Promise<void> {
  await save({
    themeColor: DEFAULT_THEME.themeColor,
    backgroundColor: DEFAULT_THEME.backgroundColor,
    navColor: DEFAULT_THEME.navColor,
    uiSkin: 'default',
    uiFont: '',
    themeMode: 'dark'
  })
  uiFont.value = ''
  ElMessage.success(t('theme.restored'))
}

async function changeLanguage(lang: Lang): Promise<void> {
  setLang(lang)
  await save({ language: lang })
}

const enabledToolCount = computed(() => {
  const total = toolGroups.reduce((n, g) => n + g.tools.length, 0)
  const disabled = (settings.value?.mcpDisabledTools ?? []).filter((name) =>
    toolGroups.some((g) => g.tools.some((tool) => tool.name === name))
  ).length
  return total - disabled
})

function isToolEnabled(name: string): boolean {
  return !(settings.value?.mcpDisabledTools ?? []).includes(name)
}

async function toggleTool(name: string, enabled: boolean): Promise<void> {
  const disabled = new Set(settings.value?.mcpDisabledTools ?? [])
  if (enabled) disabled.delete(name)
  else disabled.add(name)
  await save({ mcpDisabledTools: [...disabled] })
}

async function syncAiState(): Promise<void> {
  try {
    const status = await window.api.aiStatus()
    aiBaseUrl.value = status.baseUrl
    aiModel.value = status.model
    aiKeySet.value = status.keySet
  } catch (err) {
    ElMessage.error(t('ai.statusFailed', { err: String(err) }))
  }
}

async function saveAi(): Promise<void> {
  await save({ aiBaseUrl: aiBaseUrl.value.trim(), aiModel: aiModel.value.trim() })
  ElMessage.success(t('ai.saved'))
}

async function saveKey(): Promise<void> {
  const key = aiKeyInput.value.trim()
  if (!key) return
  const status = await window.api.setAiKey(key)
  aiKeySet.value = status.keySet
  aiKeyInput.value = ''
  ElMessage.success(t('ai.keySavedMsg'))
}

async function clearKey(): Promise<void> {
  try {
    await ElMessageBox.confirm(t('ai.clearConfirm'), t('ai.key'), { type: 'warning' })
  } catch {
    return
  }
  const status = await window.api.setAiKey(null)
  aiKeySet.value = status.keySet
  ElMessage.success(t('ai.keyClearedMsg'))
}

async function testAi(): Promise<void> {
  aiTesting.value = true
  try {
    // 输入框里尚未保存的 Key/地址/模型先落盘，避免「看起来配好了但测试说没配置」
    if (aiKeyInput.value.trim()) {
      const status = await window.api.setAiKey(aiKeyInput.value.trim())
      aiKeySet.value = status.keySet
      aiKeyInput.value = ''
    }
    const saved = settings.value
    const baseUrl = aiBaseUrl.value.trim()
    const model = aiModel.value.trim()
    if (saved && (saved.aiBaseUrl !== baseUrl || saved.aiModel !== model)) {
      await save({ aiBaseUrl: baseUrl, aiModel: model })
    }
    const result = await window.api.testAi()
    if (result.ok) {
      aiTestPassed.value = true
      ElMessage.success(t('ai.testOk', { ms: String(result.durationMs ?? 0) }))
      // 地址与密钥已验证可用，顺手拉一次模型目录供下拉框使用
      if (aiModelOptions.value.length === 0) void loadModels(true)
    } else {
      aiTestPassed.value = false
      ElMessage.error(t('ai.testFailed', { err: result.error ?? '' }))
    }
  } finally {
    aiTesting.value = false
  }
}

/** 拉取 /models 目录；silent 为 false 时给出成功/失败提示 */
async function loadModels(silent: boolean): Promise<void> {
  if (aiModelsLoading.value) return
  aiModelsLoading.value = true
  aiModelsError.value = ''
  try {
    const result = await window.api.listAiModels()
    if (result.ok) {
      aiModelOptions.value = result.models.map((m) => m.id)
      if (!silent) ElMessage.success(t('ai.modelsLoaded', { n: aiModelOptions.value.length }))
    } else {
      aiModelsError.value = result.error ?? ''
      if (!silent) ElMessage.error(t('ai.modelsFailed', { err: aiModelsError.value }))
    }
  } catch (err) {
    aiModelsError.value = String(err)
    if (!silent) ElMessage.error(t('ai.modelsFailed', { err: aiModelsError.value }))
  } finally {
    aiModelsLoading.value = false
  }
}

async function diagnoseAi(): Promise<void> {
  if (!aiTestPassed.value) return
  aiDiagnosing.value = true
  try {
    const result = await window.api.diagnoseAi()
    aiDiagnoseResult.value = result
    if (!result.ok) {
      ElMessage.error(t('ai.diagnoseFailed', { err: result.error ?? '' }))
      return
    }
  } catch (err) {
    ElMessage.error(t('ai.diagnoseFailed', { err: String(err) }))
  } finally {
    aiDiagnosing.value = false
  }
}

function verdictType(v: AiDiagnoseVerdict | undefined): 'success' | 'warning' | 'danger' | 'info' {
  if (v === 'match') return 'success'
  if (v === 'partial') return 'warning'
  if (v === 'mismatch') return 'danger'
  return 'info'
}

function verdictLabel(v: AiDiagnoseVerdict | undefined): string {
  if (v === 'match') return t('ai.verdictMatch')
  if (v === 'partial') return t('ai.verdictPartial')
  if (v === 'mismatch') return t('ai.verdictMismatch')
  return t('ai.verdictUnknown')
}

function verdictSummary(v: AiDiagnoseVerdict | undefined): string {
  if (v === 'match') return t('ai.summaryMatch')
  if (v === 'partial') return t('ai.summaryPartial')
  if (v === 'mismatch') return t('ai.summaryMismatch')
  return t('ai.summaryUnknown')
}

function confidenceLabel(c: AiDiagnoseConfidence | undefined): string {
  if (c === 'high') return t('ai.confidenceHigh')
  if (c === 'medium') return t('ai.confidenceMedium')
  return t('ai.confidenceLow')
}

function probeLabel(id: string): string {
  return id === 'identity-en' ? t('ai.diagnoseProbeIdentityEn') : t('ai.diagnoseProbeIdentityZh')
}

// 地址、模型或密钥一旦变动，之前的测试结论与诊断结果就作废
watch([aiBaseUrl, aiModel, aiKeyInput], () => {
  aiTestPassed.value = false
  aiDiagnoseResult.value = null
})
watch(aiKeySet, () => {
  aiTestPassed.value = false
  aiDiagnoseResult.value = null
})

async function copyUrl(): Promise<void> {
  const ok = await copyToClipboard(`http://127.0.0.1:${mcpPort.value}/mcp`)
  if (ok) ElMessage.success(t('mcp.urlCopied'))
  else ElMessage.warning(t('ai.copyFailed'))
}

async function copyToken(): Promise<void> {
  if (!settings.value) return
  const ok = await copyToClipboard(settings.value.mcpToken)
  if (ok) ElMessage.success(t('mcp.tokenCopied'))
  else ElMessage.warning(t('ai.copyFailed'))
}

async function copyFullConfig(successKey: string): Promise<void> {
  const ok = await copyToClipboard(
    buildFullConfigJson({ port: mcpPort.value, token: settings.value?.mcpToken ?? '' })
  )
  if (ok) ElMessage.success(t(successKey))
  else ElMessage.warning(t('ai.copyFailed'))
}

function copyConfig(): Promise<void> {
  return copyFullConfig('mcp.configCopied')
}

function copyConfigForDoubao(): Promise<void> {
  return copyFullConfig('mcp.agentDoubaoCopied')
}

function copyConfigForOther(): Promise<void> {
  return copyFullConfig('mcp.agentOtherCopied')
}

async function loadMcpAgentTools(): Promise<void> {
  try {
    mcpAgentTools.value = await window.api.listMcpAgentTools()
  } catch {
    mcpAgentTools.value = []
  }
}

async function addToAgentTool(tool: McpAgentToolInfo): Promise<void> {
  if (mcpAgentBusyId.value) return
  mcpAgentBusyId.value = tool.id
  try {
    if (tool.method === 'deeplink') {
      const result = await window.api.applyMcpAgentTool(tool.id)
      if (result.ok) ElMessage.success(t('mcp.agentOpened', { name: tool.name }))
      else ElMessage.error(t('mcp.agentOpenFailed', { name: tool.name, err: result.error ?? '' }))
      return
    }
    const preview = await window.api.previewMcpAgentTool(tool.id)
    if (preview.error) {
      ElMessage.error(t('mcp.agentPreviewFailed', { err: preview.error }))
      return
    }
    if (preview.conflict === 'same') {
      ElMessage.success(t('mcp.agentAlreadySame'))
      return
    }
    mcpAgentPreview.value = preview
    mcpAgentDialogOpen.value = true
  } catch (err) {
    if (tool.method === 'deeplink') {
      ElMessage.error(t('mcp.agentOpenFailed', { name: tool.name, err: readableIpcError(err) }))
    } else {
      ElMessage.error(t('mcp.agentPreviewFailed', { err: readableIpcError(err) }))
    }
  } finally {
    mcpAgentBusyId.value = null
  }
}

async function confirmAgentWrite(): Promise<void> {
  const preview = mcpAgentPreview.value
  if (!preview || mcpAgentWriting.value) return
  mcpAgentWriting.value = true
  try {
    const result = await window.api.applyMcpAgentTool(preview.toolId)
    if (result.ok) {
      ElMessage.success(t('mcp.agentWritten', { name: preview.name }))
      mcpAgentDialogOpen.value = false
      mcpAgentPreview.value = null
    } else {
      ElMessage.error(t('mcp.agentWriteFailed', { name: preview.name, err: result.error ?? '' }))
    }
  } catch (err) {
    ElMessage.error(t('mcp.agentWriteFailed', { name: preview.name, err: readableIpcError(err) }))
  } finally {
    mcpAgentWriting.value = false
  }
}

function cancelAgentWrite(): void {
  mcpAgentDialogOpen.value = false
  mcpAgentPreview.value = null
}

async function regenerate(): Promise<void> {
  try {
    await ElMessageBox.confirm(t('mcp.regenerateConfirm'), t('mcp.regenerateTitle'), {
      type: 'warning'
    })
    await window.api.regenerateToken()
    await settingsStore.load()
    ElMessage.success(t('mcp.tokenUpdated'))
  } catch {
    /* 取消 */
  }
}

async function exportSettings(): Promise<void> {
  try {
    const path = await window.api.exportSettings()
    if (path) ElMessage.success(t('backup.exportSuccess', { path }))
  } catch (err) {
    ElMessage.error(t('backup.exportFailed', { err: String(err) }))
  }
}

async function importSettings(): Promise<void> {
  try {
    await ElMessageBox.confirm(t('backup.importDesc'), t('backup.import'), {
      type: 'warning',
      confirmButtonText: t('backup.importBtn'),
      cancelButtonText: t('common.cancel')
    })
  } catch {
    return
  }
  const result = await window.api.importSettings()
  if (result.ok) {
    await settingsStore.load()
    syncLocalRefs()
    ElMessage.success(t('backup.importSuccess'))
  } else {
    ElMessage.error(t('backup.importFailed', { err: result.error ?? '' }))
  }
}

/** 点击检查更新：有新版本就自动下载，下载完弹窗确认安装。 */
async function checkUpdate(): Promise<void> {
  updatePhase.value = 'checking'
  updateError.value = ''
  updatePercent.value = 0
  try {
    const info = await window.api.checkForUpdates()
    updateInfo.value = info
    if (!info.hasUpdate) {
      updatePhase.value = 'latest'
      ElMessage.success(t('update.latest'))
      return
    }
    if (!info.asset) {
      updatePhase.value = 'error'
      updateError.value = t('update.noAsset')
      return
    }
    await downloadUpdate()
  } catch (err) {
    updatePhase.value = 'error'
    updateError.value = (err as Error).message
    ElMessage.error(t('update.checkFailed', { err: updateError.value }))
  }
}

async function downloadUpdate(): Promise<void> {
  updatePhase.value = 'downloading'
  updatePercent.value = 0
  try {
    await window.api.downloadUpdate()
    updatePhase.value = 'downloaded'
    await confirmInstall()
  } catch (err) {
    updatePhase.value = 'error'
    updateError.value = (err as Error).message
    ElMessage.error(t('update.downloadFailed', { err: updateError.value }))
  }
}

/** 安装会退出应用，先让用户确认。 */
async function confirmInstall(): Promise<void> {
  const version = updateInfo.value?.latestVersion ?? ''
  try {
    await ElMessageBox.confirm(t('update.installConfirm', { version }), t('update.installTitle'), {
      type: 'info',
      confirmButtonText: t('update.installNow'),
      cancelButtonText: t('update.later')
    })
  } catch {
    return
  }
  updatePhase.value = 'downloading'
  updatePercent.value = 100
  try {
    const result = await window.api.installUpdate()
    if (result.ok) {
      ElMessage.success(t('update.installing'))
      return
    }
    updatePhase.value = 'downloaded'
    if (result.manualOpened) {
      ElMessage.warning(t('update.manualOpened'))
    } else {
      updateError.value = result.error ?? ''
      ElMessage.error(t('update.installFailed', { err: updateError.value }))
    }
  } catch (err) {
    updatePhase.value = 'downloaded'
    updateError.value = (err as Error).message
    ElMessage.error(t('update.installFailed', { err: updateError.value }))
  }
}

/** 连不上更新服务时的兜底：打开浏览器下载页。 */
function openReleasesPage(): void {
  void window.api.openExternal('https://github.com/Lee330-dotcom/terminalx/releases/latest')
}

/** 离线更新：手动选择已下载的安装包，复用同一套安装流程。 */
async function pickLocalInstaller(): Promise<void> {
  const filePath = await window.api.openFileDialog()
  if (!filePath) return
  const fileName = filePath.split(/[/\\]/).pop() ?? filePath
  try {
    await ElMessageBox.confirm(
      t('update.localConfirm', { file: fileName }),
      t('update.installTitle'),
      {
        type: 'info',
        confirmButtonText: t('update.installNow'),
        cancelButtonText: t('common.cancel')
      }
    )
  } catch {
    return
  }
  updatePhase.value = 'downloading'
  updatePercent.value = 100
  try {
    const result = await window.api.installUpdate(filePath)
    if (result.ok) {
      ElMessage.success(t('update.installing'))
      return
    }
    updatePhase.value = 'error'
    if (result.manualOpened) {
      ElMessage.warning(t('update.manualOpened'))
    } else {
      updateError.value = result.error ?? ''
      ElMessage.error(t('update.installFailed', { err: updateError.value }))
    }
  } catch (err) {
    updatePhase.value = 'error'
    updateError.value = (err as Error).message
    ElMessage.error(t('update.installFailed', { err: updateError.value }))
  }
}

async function loadMcpConnections(): Promise<void> {
  try {
    mcpConnections.value = await window.api.listConnections()
  } catch {
    mcpConnections.value = []
  }
}

async function toggleMcpAccess(id: string, enabled: boolean): Promise<void> {
  const updated = await window.api.setConnectionMcpAccess(id, enabled)
  const idx = mcpConnections.value.findIndex((c) => c.id === id)
  if (idx >= 0) mcpConnections.value[idx] = { ...mcpConnections.value[idx], ...updated }
}

function readableIpcError(err: unknown): string {
  const raw = err instanceof Error ? err.message : String(err)
  return raw.replace(/^Error invoking remote method '[^']+':\s*(Error:\s*)?/, '')
}

async function loadMcpClientServers(): Promise<void> {
  try {
    mcpClientServers.value = await window.api.listMcpClientServers()
  } catch {
    mcpClientServers.value = []
  }
}

function resetMcpClientForm(): void {
  mcpClientFormOpen.value = false
  mcpClientEditingId.value = null
  mcpClientForm.value = {
    name: '',
    transport: 'stdio',
    command: '',
    argsText: '',
    cwd: '',
    url: ''
  }
  mcpClientEnvRows.value = []
  mcpClientHeaderRows.value = []
  mcpClientTestResult.value = null
}

function openMcpClientCreate(): void {
  resetMcpClientForm()
  mcpClientFormOpen.value = true
}

function openMcpClientEdit(server: McpClientServerView): void {
  resetMcpClientForm()
  mcpClientEditingId.value = server.id
  mcpClientForm.value = {
    name: server.name,
    transport: server.transport,
    command: server.command,
    argsText: server.args.join('\n'),
    cwd: server.cwd,
    url: server.url
  }
  mcpClientEnvRows.value = server.envKeys.map((key) => ({
    key,
    value: '',
    stored: true,
    remove: false
  }))
  mcpClientHeaderRows.value = server.headerKeys.map((key) => ({
    key,
    value: '',
    stored: true,
    remove: false
  }))
  mcpClientFormOpen.value = true
}

function addMcpSecretRow(kind: 'env' | 'header'): void {
  const rows = kind === 'env' ? mcpClientEnvRows : mcpClientHeaderRows
  rows.value.push({ key: '', value: '', stored: false, remove: false })
}

function removeMcpSecretRow(kind: 'env' | 'header', index: number): void {
  const rows = kind === 'env' ? mcpClientEnvRows : mcpClientHeaderRows
  const row = rows.value[index]
  if (!row) return
  if (row.stored) row.remove = !row.remove
  else rows.value.splice(index, 1)
}

function buildMcpClientInput(): McpClientServerInput {
  const form = mcpClientForm.value
  const collect = (rows: McpSecretRow[]): { map: Record<string, string>; removed: string[] } => {
    const map: Record<string, string> = {}
    const removed: string[] = []
    for (const row of rows) {
      const key = row.key.trim()
      if (!key) continue
      if (row.stored) {
        if (row.remove) removed.push(key)
        else if (row.value !== '') map[key] = row.value
      } else if (row.value !== '') {
        map[key] = row.value
      }
    }
    return { map, removed }
  }
  const env = collect(mcpClientEnvRows.value)
  const headers = collect(mcpClientHeaderRows.value)
  const input: McpClientServerInput = {
    name: form.name.trim(),
    transport: form.transport,
    args: form.argsText
      .split(/\r?\n/)
      .map((line) => line.trim())
      .filter(Boolean),
    env: env.map,
    removeEnvKeys: env.removed,
    headers: headers.map,
    removeHeaderKeys: headers.removed
  }
  if (mcpClientEditingId.value) input.id = mcpClientEditingId.value
  if (form.transport === 'stdio') {
    input.command = form.command.trim()
    input.cwd = form.cwd.trim()
  } else {
    input.url = form.url.trim()
  }
  return input
}

async function toggleMcpClientEnabled(
  server: McpClientServerView,
  enabled: boolean
): Promise<void> {
  try {
    await window.api.saveMcpClientServer({
      id: server.id,
      name: server.name,
      enabled,
      transport: server.transport
    })
    await loadMcpClientServers()
  } catch (err) {
    ElMessage.error(readableIpcError(err))
  }
}

async function testMcpClientRow(server: McpClientServerView): Promise<void> {
  mcpClientTestingId.value = server.id
  try {
    const result = await window.api.testMcpClientServer(server.id)
    if (result.ok) {
      ElMessage.success(t('mcpClient.testOk', { n: result.tools.length }))
    } else {
      ElMessage.error(t('mcpClient.testFailed', { err: result.error ?? '' }))
    }
  } catch (err) {
    ElMessage.error(readableIpcError(err))
  } finally {
    mcpClientTestingId.value = null
  }
}

async function testMcpClientForm(): Promise<void> {
  mcpClientTesting.value = true
  mcpClientTestResult.value = null
  try {
    mcpClientTestResult.value = await window.api.testMcpClientServer(buildMcpClientInput())
  } catch (err) {
    mcpClientTestResult.value = {
      ok: false,
      durationMs: 0,
      tools: [],
      error: readableIpcError(err)
    }
  } finally {
    mcpClientTesting.value = false
  }
}

async function saveMcpClient(): Promise<void> {
  mcpClientSaving.value = true
  try {
    await window.api.saveMcpClientServer(buildMcpClientInput())
    await loadMcpClientServers()
    resetMcpClientForm()
    ElMessage.success(t('mcpClient.saved'))
  } catch (err) {
    ElMessage.error(readableIpcError(err))
  } finally {
    mcpClientSaving.value = false
  }
}

async function deleteMcpClient(server: McpClientServerView): Promise<void> {
  try {
    await ElMessageBox.confirm(t('mcpClient.deleteConfirm', { name: server.name }), server.name, {
      type: 'warning',
      confirmButtonText: t('common.delete'),
      cancelButtonText: t('common.cancel')
    })
  } catch {
    return
  }
  try {
    await window.api.deleteMcpClientServer(server.id)
    if (mcpClientEditingId.value === server.id) resetMcpClientForm()
    await loadMcpClientServers()
    ElMessage.success(t('mcpClient.deleted'))
  } catch (err) {
    ElMessage.error(readableIpcError(err))
  }
}

function mcpClientStatusLabel(server: McpClientServerView): string {
  if (!server.enabled) return t('mcpClient.statusDisabled')
  switch (server.status) {
    case 'connecting':
      return t('mcpClient.statusConnecting')
    case 'connected':
      return t('mcpClient.statusConnected', { n: server.toolCount })
    case 'error':
      return t('mcpClient.statusError')
    default:
      return t('mcpClient.statusIdle')
  }
}

function mcpClientStatusClass(server: McpClientServerView): string {
  if (!server.enabled) return 'status-idle'
  return `status-${server.status}`
}

function mcpSecretRows(kind: 'env' | 'header'): McpSecretRow[] {
  return kind === 'env' ? mcpClientEnvRows.value : mcpClientHeaderRows.value
}

async function load(): Promise<void> {
  await settingsStore.load()
  syncLocalRefs()
  void loadMcpConnections()
  void loadMcpClientServers()
  void loadMcpAgentTools()
  await syncAiState()
  appInfo.value = await window.api.getAppInfo()
  if (aiBaseUrl.value.trim() && aiKeySet.value) void loadModels(true)
}

watch(activeSection, (section) => {
  if (section === 'ai' && aiModelOptions.value.length === 0 && aiKeySet.value) {
    void loadModels(true)
  }
  if (section === 'hostkey') {
    void hostKeyStore.load()
  }
  if (section === 'local' && detectedShells.value.length === 0) {
    void loadDetectedShells()
  }
  if (section === 'mcp') {
    void loadMcpConnections()
    void loadMcpClientServers()
    void loadMcpAgentTools()
  }
})

/** 指纹信任时间的本地化展示。 */
function formatTime(ts: number): string {
  if (!ts) return '-'
  const d = new Date(ts)
  const pad = (n: number): string => String(n).padStart(2, '0')
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}`
}

/** 忘记某主机的指纹：确认后删除记录，下次连接需要重新确认。 */
async function forgetHostKey(host: string, port: number): Promise<void> {
  try {
    await ElMessageBox.confirm(
      t('hostKey.forgetConfirm', { host: `${host}:${port}` }),
      t('hostKey.forget'),
      {
        type: 'warning',
        confirmButtonText: t('hostKey.forget'),
        cancelButtonText: t('common.cancel')
      }
    )
  } catch {
    return
  }
  await hostKeyStore.forget(host, port)
}

/** 导入 known_hosts 文件：交给主进程解析并合并到本地指纹库。 */
async function importKnownHosts(): Promise<void> {
  try {
    const result = await hostKeyStore.importKnownHosts()
    if (result === null) {
      ElMessage.info(t('hostKey.importCancelled'))
      return
    }
    ElMessage.success(
      t('hostKey.imported', {
        imported: result.imported,
        updated: result.updated,
        skipped: result.skipped
      })
    )
  } catch (err) {
    ElMessage.error(err instanceof Error ? err.message : String(err))
  }
}

watch(
  () => props.visible,
  (v) => {
    if (v) void load()
  }
)

function onKeydown(e: KeyboardEvent): void {
  if (e.key === 'Escape' && props.visible) emit('update:visible', false)
}

onMounted(() => {
  window.addEventListener('keydown', onKeydown)
  stopUpdateProgress = window.api.onUpdateProgress((ev) => {
    if (updatePhase.value === 'downloading') updatePercent.value = ev.percent
  })
})
onUnmounted(() => {
  window.removeEventListener('keydown', onKeydown)
  stopUpdateProgress?.()
  stopUpdateProgress = null
})
</script>

<template>
  <div v-if="visible" class="settings-overlay" @click.self="emit('update:visible', false)">
    <div class="settings-window">
      <aside class="settings-sidebar">
        <div class="sidebar-title">{{ t('settings.title') }}</div>
        <el-input
          v-model="searchQuery"
          class="sidebar-search"
          :placeholder="t('settings.searchPlaceholder')"
          :prefix-icon="Search"
          clearable
        />
        <div
          v-for="sec in filteredSections"
          :key="sec.id"
          class="nav-item"
          :class="{ active: activeSection === sec.id }"
          @click="activeSection = sec.id"
        >
          <el-icon :size="15"><component :is="sec.icon" /></el-icon>
          <span>{{ t(sec.key) }}</span>
        </div>
        <div v-if="filteredSections.length === 0" class="nav-hint">{{ t('settings.noMatch') }}</div>
      </aside>

      <div class="settings-content">
        <header class="settings-header">
          <div class="breadcrumbs">
            <span>{{ t('settings.title') }}</span>
            <span class="breadcrumb-separator">›</span>
            <strong class="header-title">
              {{ t(sections.find((s) => s.id === activeSection)?.key ?? '') }}
            </strong>
          </div>
          <div class="header-actions">
            <el-button v-if="activeSection === 'theme'" size="small" text @click="restoreDefault">
              {{ t('theme.restoreDefault') }}
            </el-button>
            <el-button
              text
              circle
              class="close-btn"
              :title="t('common.close')"
              @click="emit('update:visible', false)"
            >
              <el-icon :size="16"><Close /></el-icon>
            </el-button>
          </div>
        </header>

        <div class="settings-scroll">
          <!-- 外观设置：按「外观 / 配色 / 界面细节」分组，组内使用连续选项行。 -->
          <template v-if="activeSection === 'theme' && settings">
            <SettingsGroup :title="t('settings.appearanceGroup')">
              <div class="setting-row skin-row">
                <div class="setting-copy">
                  <div class="setting-label">{{ t('theme.skin') }}</div>
                  <div class="setting-desc">{{ t('theme.skinDesc') }}</div>
                </div>
                <SettingsSegmented
                  class="skin-segmented"
                  :model-value="settings.uiSkin"
                  :ariaLabel="t('theme.skin')"
                  :options="[
                    { value: 'default', label: t('theme.skinDefault') },
                    { value: 'winc', label: t('theme.skinWinc') },
                    { value: 'termius', label: t('theme.skinTermius') },
                    { value: 'signal', label: t('theme.skinSignal') },
                    { value: 'phosphor', label: t('theme.skinPhosphor') },
                    { value: 'linear', label: t('theme.skinLinear') },
                    { value: 'moss', label: t('theme.skinMoss') },
                    { value: 'noir', label: t('theme.skinNoir') }
                  ]"
                  @update:model-value="(v) => applySkin(v as UiSkin)"
                />
              </div>
              <div class="setting-row">
                <div class="setting-copy">
                  <div class="setting-label">{{ t('theme.appearance') }}</div>
                  <div class="setting-desc">{{ t('theme.appearanceDesc') }}</div>
                </div>
                <SettingsSegmented
                  :model-value="settings.themeMode"
                  :ariaLabel="t('theme.appearance')"
                  :options="[
                    { value: 'light', label: t('theme.modeLight') },
                    { value: 'dark', label: t('theme.modeDark') },
                    { value: 'system', label: t('theme.modeSystem') }
                  ]"
                  @update:model-value="(v) => save({ themeMode: v as ThemeMode })"
                />
              </div>
            </SettingsGroup>

            <SettingsGroup
              :title="t('theme.bgPresets')"
              :description="t('theme.bgPresetsDesc')"
              flush
            >
              <div class="theme-preset-grid">
                <button
                  v-for="p in THEME_PRESETS"
                  :key="p.id"
                  type="button"
                  class="theme-preset"
                  :class="{ active: isPresetActive(p) }"
                  :aria-pressed="isPresetActive(p)"
                  :title="t('preset.' + p.id)"
                  @click="
                    save({
                      themeColor: p.themeColor,
                      backgroundColor: p.backgroundColor,
                      navColor: p.navColor,
                      themeMode: modeForColor(p.backgroundColor)
                    })
                  "
                >
                  <span class="theme-preset-swatch" :style="{ background: p.backgroundColor }">
                    <span :style="{ background: p.themeColor }" />
                  </span>
                  <span>{{ t('preset.' + p.id) }}</span>
                </button>
              </div>
            </SettingsGroup>

            <SettingsGroup :title="t('settings.customColors')">
              <div class="setting-row">
                <div class="setting-copy">
                  <div class="setting-label">{{ t('theme.themeColor') }}</div>
                  <div class="setting-desc">{{ t('theme.themeColorDesc') }}</div>
                </div>
                <div class="swatch-row">
                  <button
                    v-for="c in themePresets"
                    :key="c"
                    type="button"
                    class="swatch"
                    :class="{ active: settings.themeColor === c }"
                    :style="{ background: c }"
                    :aria-label="c"
                    :title="c"
                    @click="save({ themeColor: c })"
                  />
                  <el-color-picker
                    :model-value="settings.themeColor"
                    @change="(v) => v && save({ themeColor: v })"
                  />
                  <span class="color-value">{{ settings.themeColor }}</span>
                </div>
              </div>
              <div class="setting-row">
                <div class="setting-copy">
                  <div class="setting-label">{{ t('theme.bgColor') }}</div>
                  <div class="setting-desc">{{ t('theme.bgColorDesc') }}</div>
                </div>
                <div class="swatch-row">
                  <button
                    v-for="c in bgPresets"
                    :key="c"
                    type="button"
                    class="swatch"
                    :class="{ active: settings.backgroundColor === c }"
                    :style="{ background: c }"
                    :aria-label="c"
                    :title="c"
                    @click="save({ backgroundColor: c, themeMode: modeForColor(c) })"
                  />
                  <el-color-picker
                    :model-value="settings.backgroundColor"
                    @change="(v) => v && save({ backgroundColor: v, themeMode: modeForColor(v) })"
                  />
                  <span class="color-value">{{ settings.backgroundColor }}</span>
                </div>
              </div>
              <div class="setting-row">
                <div class="setting-copy">
                  <div class="setting-label">{{ t('theme.navColor') }}</div>
                  <div class="setting-desc">{{ t('theme.navColorDesc') }}</div>
                </div>
                <div class="swatch-row">
                  <button
                    v-for="c in themePresets"
                    :key="c"
                    type="button"
                    class="swatch"
                    :class="{ active: settings.navColor === c }"
                    :style="{ background: c }"
                    :aria-label="c"
                    :title="c"
                    @click="save({ navColor: c })"
                  />
                  <el-color-picker
                    :model-value="settings.navColor"
                    @change="(v) => v && save({ navColor: v })"
                  />
                  <span class="color-value">{{ settings.navColor }}</span>
                </div>
              </div>
            </SettingsGroup>

            <SettingsGroup :title="t('theme.ui')">
              <div class="setting-row">
                <div class="setting-copy">
                  <div class="setting-label">{{ t('theme.uiFont') }}</div>
                  <div class="setting-desc">{{ t('theme.uiFontDesc') }}</div>
                </div>
                <el-select
                  v-model="uiFont"
                  :placeholder="t('theme.systemDefault')"
                  style="width: 180px"
                  @change="save({ uiFont })"
                >
                  <el-option
                    v-for="f in fontOptions"
                    :key="f.label"
                    :label="f.label"
                    :value="f.value"
                  />
                </el-select>
              </div>
              <div class="setting-row">
                <div class="setting-copy">
                  <div class="setting-label">{{ t('theme.opacity') }}</div>
                  <div class="setting-desc">{{ t('theme.opacityDesc') }}</div>
                </div>
                <div class="slider-wrap">
                  <el-slider
                    v-model="windowOpacity"
                    :min="60"
                    :max="100"
                    style="width: 220px"
                    @change="save({ windowOpacity })"
                  />
                  <span class="slider-value">{{ windowOpacity }}%</span>
                </div>
              </div>
              <div class="setting-row">
                <div class="setting-copy">
                  <div class="setting-label">{{ t('theme.scale') }}</div>
                  <div class="setting-desc">{{ t('theme.scaleDesc') }}</div>
                </div>
                <div class="slider-wrap">
                  <el-slider
                    v-model="uiScale"
                    :min="80"
                    :max="140"
                    :step="5"
                    style="width: 220px"
                    @change="save({ uiScale })"
                  />
                  <span class="slider-value">{{ uiScale }}%</span>
                </div>
              </div>
            </SettingsGroup>
          </template>

          <!-- 终端外观 -->
          <template v-if="activeSection === 'terminal' && settings">
            <SettingsGroup
              :title="t('terminal.appearance')"
              :description="t('terminal.appearanceDesc')"
            >
              <div class="setting-row">
                <div class="setting-copy">
                  <div class="setting-label">{{ t('terminal.font') }}</div>
                  <div class="setting-desc">{{ t('terminal.fontDesc') }}</div>
                </div>
                <el-select
                  v-model="terminalFontFamily"
                  filterable
                  allow-create
                  default-first-option
                  :placeholder="t('terminal.fontSystem')"
                  style="width: 220px"
                  @change="save({ terminalFontFamily })"
                >
                  <el-option
                    v-for="f in terminalFontOptions"
                    :key="f.label"
                    :label="f.label"
                    :value="f.value"
                  />
                </el-select>
              </div>
              <div class="setting-row">
                <div class="setting-copy">
                  <div class="setting-label">{{ t('terminal.fontSize') }}</div>
                  <div class="setting-desc">{{ t('terminal.fontSizeDesc') }}</div>
                </div>
                <div class="slider-wrap">
                  <el-slider
                    v-model="terminalFontSize"
                    :min="10"
                    :max="24"
                    style="width: 220px"
                    @change="save({ terminalFontSize })"
                  />
                  <span class="slider-value">{{ terminalFontSize }}px</span>
                </div>
              </div>
              <div class="setting-row">
                <div class="setting-copy">
                  <div class="setting-label">{{ t('terminal.lineHeight') }}</div>
                  <div class="setting-desc">{{ t('terminal.lineHeightDesc') }}</div>
                </div>
                <div class="slider-wrap">
                  <el-slider
                    v-model="terminalLineHeight"
                    :min="1"
                    :max="2"
                    :step="0.05"
                    style="width: 220px"
                    @change="save({ terminalLineHeight })"
                  />
                  <span class="slider-value">{{ terminalLineHeight.toFixed(2) }}×</span>
                </div>
              </div>
              <div class="setting-row">
                <div class="setting-copy">
                  <div class="setting-label">{{ t('terminal.cursorStyle') }}</div>
                  <div class="setting-desc">{{ t('terminal.cursorStyleDesc') }}</div>
                </div>
                <SettingsSegmented
                  :model-value="terminalCursorStyle"
                  :ariaLabel="t('terminal.cursorStyle')"
                  :options="[
                    { value: 'block', label: t('terminal.cursorBlock') },
                    { value: 'bar', label: t('terminal.cursorBar') },
                    { value: 'underline', label: t('terminal.cursorUnderline') }
                  ]"
                  @update:model-value="onCursorStyleChange"
                />
              </div>
              <div class="setting-row">
                <div class="setting-copy">
                  <div class="setting-label">{{ t('terminal.cursorBlink') }}</div>
                  <div class="setting-desc">{{ t('terminal.cursorBlinkDesc') }}</div>
                </div>
                <el-switch v-model="terminalCursorBlink" @change="save({ terminalCursorBlink })" />
              </div>
            </SettingsGroup>
          </template>

          <!-- 软件更新 -->
          <template v-if="activeSection === 'update'">
            <SettingsGroup :title="t('update.currentVersion')">
              <div class="setting-row">
                <div>
                  <div class="setting-label">
                    terminal<span class="brand-x">X</span>
                    {{ appInfo ? `v${appInfo.version}` : '…' }}
                  </div>
                  <div class="setting-desc">{{ t('update.channel') }}</div>
                </div>
                <el-button
                  type="primary"
                  :loading="updatePhase === 'checking' || updatePhase === 'downloading'"
                  @click="checkUpdate"
                >
                  {{
                    updatePhase === 'checking'
                      ? t('update.checking')
                      : updatePhase === 'downloading'
                        ? t('update.downloading')
                        : t('update.check')
                  }}
                </el-button>
              </div>
              <div v-if="updatePhase === 'downloading'" class="update-progress">
                <el-progress :percentage="updatePercent" :stroke-width="8" />
                <div class="setting-desc">
                  {{ t('update.downloadingDesc', { version: updateInfo?.latestVersion ?? '' }) }}
                </div>
              </div>
              <div v-else-if="updatePhase === 'downloaded'" class="update-ready">
                <div>
                  <div class="setting-label">
                    {{ t('update.ready', { version: updateInfo?.latestVersion ?? '' }) }}
                  </div>
                  <div class="setting-desc">
                    {{ updateError || t('update.readyDesc') }}
                  </div>
                </div>
                <el-button type="primary" @click="confirmInstall">
                  {{ t('update.installNow') }}
                </el-button>
              </div>
              <div v-else-if="updatePhase === 'latest'" class="update-ok">
                {{ t('update.latestDesc', { version: appInfo?.version ?? '' }) }}
              </div>
              <div v-else-if="updatePhase === 'error'" class="update-err">
                <div>{{ updateError }}</div>
                <div class="update-err-actions">
                  <el-button size="small" @click="openReleasesPage">
                    {{ t('update.openReleases') }}
                  </el-button>
                  <el-button size="small" @click="pickLocalInstaller">
                    {{ t('update.pickLocal') }}
                  </el-button>
                </div>
              </div>
            </SettingsGroup>
            <SettingsGroup
              v-if="updateInfo?.hasUpdate"
              :title="t('update.whatsNew', { version: updateInfo.latestVersion })"
            >
              <div v-if="updateInfo.releasedAt" class="setting-desc">
                {{ updateInfo.releasedAt.slice(0, 10) }}
              </div>
              <pre class="release-notes">{{ updateInfo.releaseNotes || t('update.noNotes') }}</pre>
            </SettingsGroup>
            <SettingsGroup :title="t('update.log')">
              <div v-for="item in changelog" :key="item.version" class="changelog-item">
                <div class="changelog-head">
                  <span class="changelog-version">{{ item.version }}</span>
                  <span class="changelog-date">{{ item.date }}</span>
                </div>
                <ul class="changelog-list">
                  <li v-for="line in item.items" :key="line">{{ t(line) }}</li>
                </ul>
              </div>
            </SettingsGroup>
          </template>

          <!-- MCP 服务 -->
          <template v-if="activeSection === 'mcp' && settings">
            <SettingsGroup :title="t('mcp.basic')">
              <div class="setting-row">
                <div>
                  <div class="setting-label">{{ t('mcp.enable') }}</div>
                  <div class="setting-desc">{{ t('mcp.enableDesc') }}</div>
                </div>
                <el-switch
                  :model-value="settings.mcpEnabled"
                  @change="(v) => save({ mcpEnabled: v as boolean })"
                />
              </div>
              <div class="setting-row">
                <div>
                  <div class="setting-label">{{ t('mcp.port') }}</div>
                  <div class="setting-desc">{{ t('mcp.portDesc') }}</div>
                </div>
                <el-input-number
                  v-model="mcpPort"
                  :min="1024"
                  :max="65535"
                  @change="save({ mcpPort })"
                />
              </div>
              <div class="setting-row">
                <div>
                  <div class="setting-label">{{ t('mcp.approvalMode') }}</div>
                  <div class="setting-desc">{{ t('mcp.approvalModeDesc') }}</div>
                </div>
                <SettingsSegmented
                  :model-value="settings.commandApprovalMode"
                  :ariaLabel="t('mcp.approvalMode')"
                  :options="[
                    { value: 'auto', label: t('mcp.approvalAuto') },
                    { value: 'ask', label: t('mcp.approvalAsk') },
                    { value: 'full', label: t('mcp.approvalFull') }
                  ]"
                  @update:model-value="
                    (v) => save({ commandApprovalMode: v as CommandApprovalMode })
                  "
                />
              </div>
              <div class="setting-row">
                <div>
                  <div class="setting-label">{{ t('mcp.confirmTimeout') }}</div>
                  <div class="setting-desc">{{ t('mcp.confirmTimeoutDesc') }}</div>
                </div>
                <el-input-number
                  v-model="mcpConfirmTimeoutMs"
                  :min="5000"
                  :max="600000"
                  :step="5000"
                  @change="save({ mcpConfirmTimeoutMs })"
                />
              </div>
              <div class="setting-row">
                <div>
                  <div class="setting-label">{{ t('mcp.url') }}</div>
                  <div class="setting-desc">{{ t('mcp.urlDesc') }}</div>
                </div>
                <div class="url-row">
                  <code class="url-text">http://127.0.0.1:{{ mcpPort }}/mcp</code>
                  <el-button size="small" @click="copyUrl">{{ t('mcp.copy') }}</el-button>
                </div>
              </div>
              <div class="setting-row">
                <div>
                  <div class="setting-label">{{ t('mcp.token') }}</div>
                  <div class="setting-desc">{{ t('mcp.tokenDesc') }}</div>
                </div>
                <div class="token-row">
                  <code class="token-text">
                    {{ showToken ? settings.mcpToken : '•'.repeat(32) }}
                  </code>
                  <el-button size="small" text @click="showToken = !showToken">
                    {{ showToken ? t('mcp.hide') : t('mcp.show') }}
                  </el-button>
                  <el-button size="small" @click="copyToken">{{ t('mcp.copy') }}</el-button>
                  <el-button size="small" type="danger" plain @click="regenerate">
                    {{ t('mcp.regenerate') }}
                  </el-button>
                </div>
              </div>
              <div class="setting-row">
                <div>
                  <div class="setting-label">{{ t('mcp.fullConfig') }}</div>
                  <div class="setting-desc">{{ t('mcp.fullConfigDesc') }}</div>
                </div>
                <el-button size="small" @click="copyConfig">{{ t('mcp.copyJson') }}</el-button>
              </div>
              <div class="setting-row">
                <div>
                  <div class="setting-label">{{ t('mcp.agentTools') }}</div>
                  <div class="setting-desc">{{ t('mcp.agentToolsDesc') }}</div>
                </div>
                <div class="agent-tools">
                  <div v-if="mcpAgentTools.length" class="agent-tool-list">
                    <el-button
                      v-for="tool in mcpAgentTools"
                      :key="tool.id"
                      size="small"
                      :loading="mcpAgentBusyId === tool.id"
                      :disabled="mcpAgentBusyId !== null && mcpAgentBusyId !== tool.id"
                      @click="addToAgentTool(tool)"
                    >
                      {{ tool.name }}
                    </el-button>
                  </div>
                  <div class="agent-manual-list">
                    <div class="agent-manual-row">
                      <span>{{ t('mcp.agentDoubaoHint') }}</span>
                      <el-button size="small" text @click="copyConfigForDoubao">
                        {{ t('mcp.agentCopyConfig') }}
                      </el-button>
                    </div>
                    <div class="agent-manual-row">
                      <span>{{ t('mcp.agentOtherHint') }}</span>
                      <el-button size="small" text @click="copyConfigForOther">
                        {{ t('mcp.agentCopyConfig') }}
                      </el-button>
                    </div>
                  </div>
                </div>
              </div>
            </SettingsGroup>

            <SettingsGroup
              :title="t('mcp.allowlist')"
              :description="t('mcp.allowlistDesc', { n: LEARN_APPROVAL_THRESHOLD })"
            >
              <template #actions>
                <el-button
                  v-if="allowlist.length > 0"
                  size="small"
                  text
                  type="danger"
                  @click="clearAllowlist"
                >
                  {{ t('mcp.allowlistClear') }}
                </el-button>
              </template>
              <p v-if="allowlist.length === 0" class="tool-desc">
                {{ t('mcp.allowlistEmpty', { n: LEARN_APPROVAL_THRESHOLD }) }}
              </p>
              <div v-for="entry in allowlist" :key="entry.id" class="tool-row">
                <div class="tool-info">
                  <span class="tool-name">{{ entry.pattern }}</span>
                  <span class="tool-desc">
                    {{
                      entry.source === 'manual'
                        ? t('mcp.allowlistManual')
                        : t('mcp.allowlistLearned', { n: entry.approvedCount })
                    }}<template v-if="entry.sample"> · {{ entry.sample }}</template>
                  </span>
                </div>
                <div class="allowlist-actions">
                  <el-switch
                    :model-value="entry.enabled"
                    @change="(v) => toggleAllowlist(entry.id, v as boolean)"
                  />
                  <el-button size="small" text @click="removeAllowlist(entry.id)">
                    {{ t('mcp.allowlistRemove') }}
                  </el-button>
                </div>
              </div>
              <div class="allowlist-add">
                <el-input
                  v-model="newAllowlistPattern"
                  size="small"
                  :placeholder="t('mcp.allowlistPlaceholder')"
                  @keyup.enter="addAllowlist"
                />
                <el-button size="small" @click="addAllowlist">
                  {{ t('mcp.allowlistAdd') }}
                </el-button>
              </div>
            </SettingsGroup>

            <SettingsGroup :title="t('mcp.openHosts')" :description="t('mcp.openHostsDesc')">
              <p v-if="mcpConnections.length === 0" class="tool-desc">
                {{ t('mcp.openHostsEmpty') }}
              </p>
              <div v-for="conn in mcpConnections" :key="conn.id" class="tool-row">
                <div class="tool-info">
                  <span class="tool-name">{{ conn.name }}</span>
                  <span class="tool-desc">{{ conn.username }}@{{ conn.host }}:{{ conn.port }}</span>
                </div>
                <el-switch
                  :model-value="conn.mcpAccess"
                  @change="(v) => toggleMcpAccess(conn.id, v as boolean)"
                />
              </div>
            </SettingsGroup>

            <SettingsGroup :title="t('mcp.tools')" :description="t('mcp.toolsDesc')">
              <template #actions>
                <span class="tool-count">
                  {{ t('mcp.enabledCount', { n: enabledToolCount, total: 7 }) }}
                </span>
              </template>
              <div v-for="group in toolGroups" :key="group.nameKey">
                <div class="tool-group-name">{{ t(group.nameKey) }}</div>
                <div v-for="tool in group.tools" :key="tool.name" class="tool-row">
                  <div class="tool-info">
                    <span class="tool-name">{{ tool.name }}</span>
                    <span class="tool-desc">{{ t(tool.descKey) }}</span>
                  </div>
                  <el-switch
                    :model-value="isToolEnabled(tool.name)"
                    @change="(v) => toggleTool(tool.name, v as boolean)"
                  />
                </div>
              </div>
            </SettingsGroup>

            <SettingsGroup
              :title="t('mcpClient.section')"
              :description="t('mcpClient.sectionDesc')"
            >
              <template #actions>
                <el-button
                  v-if="!mcpClientFormOpen"
                  size="small"
                  :disabled="mcpClientServers.length >= 20"
                  @click="openMcpClientCreate"
                >
                  {{ t('mcpClient.add') }}
                </el-button>
              </template>
              <p
                v-if="mcpClientServers.length === 0 && !mcpClientFormOpen"
                class="tool-desc mcp-client-empty"
              >
                {{ t('mcpClient.empty') }}
              </p>
              <div v-for="server in mcpClientServers" :key="server.id" class="mcp-client-row">
                <div class="mcp-client-info">
                  <div class="mcp-client-title-line">
                    <span class="mcp-client-name">{{ server.name }}</span>
                    <el-tag size="small" effect="plain">{{ server.transport }}</el-tag>
                    <span class="mcp-client-status" :class="mcpClientStatusClass(server)">
                      <i class="mcp-status-dot" />
                      {{ mcpClientStatusLabel(server) }}
                    </span>
                  </div>
                  <code v-if="server.transport === 'stdio'" class="mcp-client-cmd">
                    {{ [server.command, ...server.args].join(' ') }}
                  </code>
                  <code v-else class="mcp-client-cmd">{{ server.url }}</code>
                  <div v-if="server.enabled && server.error" class="mcp-client-error">
                    {{ server.error }}
                  </div>
                </div>
                <div class="mcp-client-actions">
                  <el-switch
                    :model-value="server.enabled"
                    @change="(v) => toggleMcpClientEnabled(server, v as boolean)"
                  />
                  <el-button
                    size="small"
                    text
                    :loading="mcpClientTestingId === server.id"
                    @click="testMcpClientRow(server)"
                  >
                    {{ t('mcpClient.test') }}
                  </el-button>
                  <el-button size="small" text @click="openMcpClientEdit(server)">
                    {{ t('common.edit') }}
                  </el-button>
                  <el-button size="small" text type="danger" @click="deleteMcpClient(server)">
                    {{ t('common.delete') }}
                  </el-button>
                </div>
              </div>

              <div v-if="mcpClientFormOpen" class="mcp-client-form">
                <div class="mcp-form-title">
                  {{ mcpClientEditingId ? t('mcpClient.editTitle') : t('mcpClient.addTitle') }}
                </div>
                <div class="mcp-form-field">
                  <label class="mcp-form-label">{{ t('mcpClient.name') }}</label>
                  <el-input
                    v-model="mcpClientForm.name"
                    size="small"
                    :placeholder="t('mcpClient.namePlaceholder')"
                  />
                </div>
                <div class="mcp-form-field">
                  <label class="mcp-form-label">{{ t('mcpClient.transport') }}</label>
                  <SettingsSegmented
                    :model-value="mcpClientForm.transport"
                    :ariaLabel="t('mcpClient.transport')"
                    :options="[
                      { value: 'stdio', label: 'stdio' },
                      { value: 'http', label: 'HTTP' }
                    ]"
                    @update:model-value="(v) => (mcpClientForm.transport = v as McpClientTransport)"
                  />
                </div>
                <template v-if="mcpClientForm.transport === 'stdio'">
                  <div class="mcp-form-field">
                    <label class="mcp-form-label">{{ t('mcpClient.command') }}</label>
                    <el-input
                      v-model="mcpClientForm.command"
                      size="small"
                      :placeholder="t('mcpClient.commandPlaceholder')"
                    />
                  </div>
                  <div class="mcp-form-field">
                    <label class="mcp-form-label">{{ t('mcpClient.args') }}</label>
                    <el-input
                      v-model="mcpClientForm.argsText"
                      type="textarea"
                      :rows="2"
                      resize="none"
                      :placeholder="t('mcpClient.argsPlaceholder')"
                    />
                  </div>
                  <div class="mcp-form-field">
                    <label class="mcp-form-label">{{ t('mcpClient.cwd') }}</label>
                    <el-input
                      v-model="mcpClientForm.cwd"
                      size="small"
                      :placeholder="t('mcpClient.cwdPlaceholder')"
                    />
                  </div>
                </template>
                <div v-else class="mcp-form-field">
                  <label class="mcp-form-label">{{ t('mcpClient.url') }}</label>
                  <el-input
                    v-model="mcpClientForm.url"
                    size="small"
                    :placeholder="t('mcpClient.urlPlaceholder')"
                  />
                </div>

                <div class="mcp-form-secrets">
                  <div class="mcp-secret-head">
                    <span class="mcp-form-label">
                      {{
                        mcpClientForm.transport === 'stdio'
                          ? t('mcpClient.env')
                          : t('mcpClient.headers')
                      }}
                    </span>
                    <el-button
                      size="small"
                      text
                      @click="
                        addMcpSecretRow(mcpClientForm.transport === 'stdio' ? 'env' : 'header')
                      "
                    >
                      {{ t('mcpClient.addSecret') }}
                    </el-button>
                  </div>
                  <p class="mcp-secret-note">{{ t('mcpClient.secretsNote') }}</p>
                  <div
                    v-for="(row, index) in mcpSecretRows(
                      mcpClientForm.transport === 'stdio' ? 'env' : 'header'
                    )"
                    :key="index"
                    class="mcp-secret-row"
                    :class="{ removed: row.remove }"
                  >
                    <el-input
                      v-model="row.key"
                      size="small"
                      :disabled="row.stored"
                      :placeholder="t('mcpClient.secretKey')"
                    />
                    <el-input
                      v-model="row.value"
                      size="small"
                      type="password"
                      show-password
                      :disabled="row.remove"
                      :placeholder="
                        row.stored ? t('mcpClient.secretKeep') : t('mcpClient.secretValue')
                      "
                    />
                    <el-button
                      size="small"
                      text
                      :type="row.remove ? undefined : 'danger'"
                      @click="
                        removeMcpSecretRow(
                          mcpClientForm.transport === 'stdio' ? 'env' : 'header',
                          index
                        )
                      "
                    >
                      {{ row.remove ? t('mcpClient.restore') : t('mcpClient.remove') }}
                    </el-button>
                  </div>
                </div>

                <div
                  v-if="mcpClientTestResult"
                  class="mcp-test-result"
                  :class="{ ok: mcpClientTestResult.ok }"
                >
                  <template v-if="mcpClientTestResult.ok">
                    {{
                      t('mcpClient.testOkDetail', {
                        n: mcpClientTestResult.tools.length,
                        ms: mcpClientTestResult.durationMs
                      })
                    }}
                    <span v-if="mcpClientTestResult.tools.length" class="mcp-test-tools">
                      {{ mcpClientTestResult.tools.map((tool) => tool.name).join('、') }}
                    </span>
                  </template>
                  <template v-else>
                    {{ t('mcpClient.testFailed', { err: mcpClientTestResult.error ?? '' }) }}
                  </template>
                </div>

                <div class="mcp-form-actions">
                  <el-button size="small" :disabled="mcpClientSaving" @click="resetMcpClientForm">
                    {{ t('common.cancel') }}
                  </el-button>
                  <el-button size="small" :loading="mcpClientTesting" @click="testMcpClientForm">
                    {{ t('mcpClient.test') }}
                  </el-button>
                  <el-button
                    size="small"
                    type="primary"
                    :loading="mcpClientSaving"
                    @click="saveMcpClient"
                  >
                    {{ t('common.save') }}
                  </el-button>
                </div>
              </div>
            </SettingsGroup>
          </template>

          <!-- AI 只读分析 -->
          <template v-if="activeSection === 'ai' && settings">
            <SettingsGroup :title="t('ai.provider')" :description="t('ai.providerDesc')">
              <div class="setting-row">
                <div>
                  <div class="setting-label">{{ t('ai.baseUrl') }}</div>
                  <div class="setting-desc">{{ t('ai.baseUrlDesc') }}</div>
                </div>
                <el-input
                  v-model="aiBaseUrl"
                  style="width: 300px"
                  placeholder="https://api.openai.com/v1"
                  @change="saveAi"
                />
              </div>
              <div class="setting-row">
                <div>
                  <div class="setting-label">{{ t('ai.model') }}</div>
                  <div class="setting-desc">{{ t('ai.modelDesc') }}</div>
                </div>
                <div class="model-picker">
                  <el-select
                    v-model="aiModel"
                    filterable
                    allow-create
                    clearable
                    default-first-option
                    :reserve-keyword="false"
                    :loading="aiModelsLoading"
                    :placeholder="t('ai.modelPlaceholder')"
                    style="width: 262px"
                    @change="saveAi"
                  >
                    <el-option v-for="m in aiModelOptions" :key="m" :label="m" :value="m" />
                  </el-select>
                  <el-button
                    size="small"
                    :loading="aiModelsLoading"
                    :title="t('ai.refreshModels')"
                    @click="loadModels(false)"
                  >
                    <el-icon><Refresh /></el-icon>
                  </el-button>
                </div>
              </div>
              <div v-if="aiModelsError" class="models-error">
                {{ t('ai.modelsFailed', { err: aiModelsError }) }}
              </div>
            </SettingsGroup>

            <SettingsGroup
              :title="t('ai.key')"
              :description="aiKeySet ? t('ai.keySaved') : t('ai.keyMissing')"
            >
              <div class="token-row">
                <el-input
                  v-model="aiKeyInput"
                  type="password"
                  show-password
                  :placeholder="t('ai.keyPlaceholder')"
                  style="width: 280px"
                />
                <el-button
                  size="small"
                  type="primary"
                  :disabled="!aiKeyInput.trim()"
                  @click="saveKey"
                >
                  {{ t('common.save') }}
                </el-button>
                <el-button v-if="aiKeySet" size="small" type="danger" plain @click="clearKey">
                  {{ t('ai.clearKey') }}
                </el-button>
              </div>
            </SettingsGroup>

            <SettingsGroup :title="t('ai.test')" :description="t('ai.testDesc')">
              <div class="setting-row">
                <div class="test-actions align-right">
                  <el-button size="small" :loading="aiTesting" @click="testAi">
                    {{ t('ai.testBtn') }}
                  </el-button>
                  <el-button
                    size="small"
                    type="primary"
                    plain
                    :loading="aiDiagnosing"
                    :disabled="!aiTestPassed"
                    :title="aiTestPassed ? t('ai.diagnoseDesc') : t('ai.diagnoseLocked')"
                    @click="diagnoseAi"
                  >
                    {{ t('ai.diagnoseBtn') }}
                  </el-button>
                </div>
              </div>
              <div class="diagnose-hint" :class="{ passed: aiTestPassed }">
                {{ aiTestPassed ? t('ai.diagnoseDesc') : t('ai.diagnoseLocked') }}
              </div>
            </SettingsGroup>

            <!-- 模型诊断结果 -->
            <SettingsGroup v-if="aiDiagnoseResult?.ok" :title="t('ai.diagnoseTitle')">
              <template #actions>
                <el-tag :type="verdictType(aiDiagnoseResult.verdict)" effect="dark" size="small">
                  {{ verdictLabel(aiDiagnoseResult.verdict) }}
                </el-tag>
              </template>
              <div class="diagnose-summary">{{ verdictSummary(aiDiagnoseResult.verdict) }}</div>
              <div class="diagnose-grid">
                <div class="diagnose-cell">
                  <span class="diagnose-key">{{ t('ai.diagnoseConfigModel') }}</span>
                  <span class="diagnose-val">{{ aiDiagnoseResult.configuredModel }}</span>
                </div>
                <div class="diagnose-cell">
                  <span class="diagnose-key">{{ t('ai.diagnoseServedModel') }}</span>
                  <span class="diagnose-val">{{ aiDiagnoseResult.servedModel || '—' }}</span>
                </div>
                <div class="diagnose-cell">
                  <span class="diagnose-key">{{ t('ai.diagnoseReportedModel') }}</span>
                  <span class="diagnose-val">{{ aiDiagnoseResult.reportedModel || '—' }}</span>
                </div>
                <div class="diagnose-cell">
                  <span class="diagnose-key">{{ t('ai.diagnoseConfidenceLabel') }}</span>
                  <span class="diagnose-val">
                    {{ confidenceLabel(aiDiagnoseResult.confidence) }}
                  </span>
                </div>
              </div>
              <div class="diagnose-line">
                <span class="diagnose-key">{{ t('ai.diagnoseCatalog') }}：</span>
                <template v-if="!aiDiagnoseResult.catalogChecked">
                  {{ t('ai.diagnoseCatalogSkipped') }}
                </template>
                <template v-else-if="aiDiagnoseResult.catalogMatch">
                  {{ t('ai.diagnoseCatalogIn', { n: aiDiagnoseResult.catalogSize }) }}
                </template>
                <template v-else>
                  {{ t('ai.diagnoseCatalogOut', { n: aiDiagnoseResult.catalogSize }) }}
                </template>
              </div>
              <div v-if="aiDiagnoseResult.catalogSimilar.length" class="diagnose-line">
                {{ t('ai.diagnoseSimilar', { list: aiDiagnoseResult.catalogSimilar.join('、') }) }}
              </div>
              <div class="diagnose-probes">
                <div class="diagnose-line strong">{{ t('ai.diagnoseProbe') }}</div>
                <div v-for="p in aiDiagnoseResult.probes" :key="p.id" class="probe-row">
                  <div class="probe-head">
                    <span class="probe-name">{{ probeLabel(p.id) }}</span>
                    <span class="probe-meta">
                      <template v-if="p.ok">
                        {{ p.servedModel || '—' }} · {{ p.reportedModel || '—' }} ·
                        {{ p.durationMs }}ms
                      </template>
                      <template v-else> {{ t('ai.diagnoseProbeFailed') }}：{{ p.error }} </template>
                    </span>
                  </div>
                  <div v-if="p.answer" class="probe-answer">{{ p.answer }}</div>
                </div>
              </div>
              <div class="diagnose-note">{{ t('ai.diagnoseNote') }}</div>
            </SettingsGroup>

            <SettingsGroup
              :title="t('batchAi.settingsTitle')"
              :description="t('batchAi.settingsDesc')"
            >
              <div class="setting-row">
                <div>
                  <div class="setting-label">{{ t('batchAi.concurrencyLabel') }}</div>
                </div>
                <el-input-number
                  v-model="batchAiConcurrency"
                  :min="1"
                  :max="20"
                  :step="1"
                  size="small"
                  style="width: 140px"
                  @change="save({ batchAiConcurrency })"
                />
              </div>
            </SettingsGroup>

            <p class="settings-inline-note">{{ t('ai.readonlyNote') }}</p>
          </template>

          <!-- 备份恢复 -->
          <template v-if="activeSection === 'backup'">
            <SettingsGroup :title="t('settings.backup')">
              <div class="setting-row">
                <div>
                  <div class="setting-label">{{ t('backup.export') }}</div>
                  <div class="setting-desc">{{ t('backup.exportDesc') }}</div>
                </div>
                <el-button type="primary" @click="exportSettings">
                  {{ t('backup.exportBtn') }}
                </el-button>
              </div>
              <div class="setting-row">
                <div>
                  <div class="setting-label">{{ t('backup.import') }}</div>
                  <div class="setting-desc">{{ t('backup.importDesc') }}</div>
                </div>
                <el-button @click="importSettings">{{ t('backup.importBtn') }}</el-button>
              </div>
            </SettingsGroup>
          </template>

          <!-- 主机指纹 -->
          <template v-if="activeSection === 'hostkey'">
            <SettingsGroup :title="t('hostKey.section')" :description="t('hostKey.sectionDesc')">
              <template #actions>
                <el-button size="small" @click="importKnownHosts">
                  {{ t('hostKey.import') }}
                </el-button>
              </template>
              <div v-if="hostKeyStore.records.length === 0" class="setting-desc">
                {{ t('hostKey.empty') }}
              </div>
              <div
                v-for="record in hostKeyStore.records"
                :key="`${record.host}:${record.port}`"
                class="setting-row"
              >
                <div style="min-width: 0">
                  <div class="setting-label">
                    {{ record.host }}:{{ record.port }}
                    <span style="color: var(--tx-text-3); font-weight: 400"
                      >（{{ record.keyType }}）</span
                    >
                  </div>
                  <div class="setting-desc hostkey-fp">{{ record.fingerprint }}</div>
                  <div class="setting-desc">
                    {{ t('hostKey.addedAt') }}: {{ formatTime(record.addedAt) }}
                  </div>
                </div>
                <el-button size="small" @click="forgetHostKey(record.host, record.port)">
                  {{ t('hostKey.forget') }}
                </el-button>
              </div>
            </SettingsGroup>
          </template>

          <!-- 快捷命令 -->
          <template v-if="activeSection === 'snippets'">
            <SettingsGroup
              :title="t('snippet.section')"
              :description="t('snippet.sectionDesc')"
              flush
            >
              <SnippetManager />
            </SettingsGroup>
          </template>

          <!-- 本地终端 -->
          <template v-if="activeSection === 'local' && settings">
            <SettingsGroup :title="t('local.section')" :description="t('local.sectionDesc')">
              <div class="setting-row">
                <div>
                  <div class="setting-label">{{ t('local.shell') }}</div>
                  <div class="setting-desc">{{ t('local.shellPlaceholder') }}</div>
                </div>
                <el-select
                  v-model="localShell.shell"
                  filterable
                  allow-create
                  clearable
                  default-first-option
                  :reserve-keyword="false"
                  :placeholder="t('local.shellPlaceholder')"
                  style="width: 320px"
                  @change="saveLocalShell"
                >
                  <el-option
                    v-for="s in detectedShells"
                    :key="s.path"
                    :label="`${s.label} · ${s.path}`"
                    :value="s.path"
                  />
                </el-select>
              </div>
              <div class="setting-row">
                <div>
                  <div class="setting-label">{{ t('local.args') }}</div>
                  <div class="setting-desc">{{ t('local.argsPlaceholder') }}</div>
                </div>
                <el-input
                  v-model="localShellArgsText"
                  size="small"
                  :placeholder="t('local.argsPlaceholder')"
                  style="width: 320px"
                  @change="saveLocalShell"
                />
              </div>
              <div class="setting-row">
                <div>
                  <div class="setting-label">{{ t('local.cwd') }}</div>
                  <div class="setting-desc">{{ t('local.cwdPlaceholder') }}</div>
                </div>
                <el-input
                  v-model="localCwd"
                  size="small"
                  :placeholder="t('local.cwdPlaceholder')"
                  style="width: 320px"
                  @change="saveLocalShell"
                />
              </div>
            </SettingsGroup>
            <SettingsGroup :title="t('local.env')">
              <template #actions>
                <el-button size="small" @click="addEnvRow">
                  <el-icon><Plus /></el-icon> {{ t('local.addEnv') }}
                </el-button>
              </template>
              <div v-if="localEnvRows.length === 0" class="setting-desc">
                {{ t('local.envEmpty') }}
              </div>
              <div v-for="(row, index) in localEnvRows" :key="index" class="setting-row env-row">
                <el-input
                  v-model="row.key"
                  size="small"
                  :placeholder="t('local.envKey')"
                  style="width: 190px"
                />
                <el-input
                  v-model="row.value"
                  size="small"
                  :placeholder="t('local.envValue')"
                  style="width: 240px"
                />
                <el-button size="small" text @click="removeEnvRow(index)">
                  {{ t('local.removeEnv') }}
                </el-button>
              </div>
              <div style="margin-top: 12px">
                <el-button type="primary" @click="saveLocalShell">
                  {{ t('common.save') }}
                </el-button>
              </div>
            </SettingsGroup>
          </template>

          <!-- 文件传输 -->
          <template v-if="activeSection === 'transfer' && settings">
            <SettingsGroup :title="t('transfer.section')" :description="t('transfer.sectionDesc')">
              <div class="setting-row">
                <div>
                  <div class="setting-label">{{ t('transfer.sizeLimit') }}</div>
                  <div class="setting-desc">{{ t('transfer.sizeLimitDesc') }}</div>
                </div>
                <el-input-number
                  v-model="transferSizeLimitMB"
                  :min="100"
                  :max="8192"
                  :step="128"
                  size="small"
                  style="width: 140px"
                  @change="save({ transferSizeLimitMB })"
                />
              </div>
              <div class="setting-row">
                <div>
                  <div class="setting-label">{{ t('transfer.concurrency') }}</div>
                  <div class="setting-desc">{{ t('transfer.concurrencyDesc') }}</div>
                </div>
                <el-input-number
                  v-model="transferConcurrency"
                  :min="1"
                  :max="4"
                  :step="1"
                  size="small"
                  style="width: 140px"
                  @change="save({ transferConcurrency })"
                />
              </div>
            </SettingsGroup>
          </template>

          <!-- 录制与日志（A8） -->
          <template v-if="activeSection === 'recording' && settings">
            <SettingsGroup
              :title="t('recording.section')"
              :description="t('recording.sectionDesc')"
            >
              <div class="setting-row">
                <div>
                  <div class="setting-label">{{ t('recording.enable') }}</div>
                  <div class="setting-desc">{{ t('recording.enableDesc') }}</div>
                </div>
                <el-switch
                  :model-value="settings.sessionRecordingEnabled"
                  @change="(v) => save({ sessionRecordingEnabled: v as boolean })"
                />
              </div>
              <div class="setting-row">
                <div>
                  <div class="setting-label">{{ t('recording.logEnable') }}</div>
                  <div class="setting-desc">{{ t('recording.logEnableDesc') }}</div>
                </div>
                <el-switch
                  :model-value="settings.sessionLogEnabled"
                  @change="(v) => save({ sessionLogEnabled: v as boolean })"
                />
              </div>
            </SettingsGroup>
          </template>

          <!-- 系统配置 -->
          <template v-if="activeSection === 'system' && settings">
            <SettingsGroup :title="t('system.startup')">
              <div class="setting-row">
                <div>
                  <div class="setting-label">{{ t('system.autoLaunch') }}</div>
                  <div class="setting-desc">{{ t('system.autoLaunchDesc') }}</div>
                </div>
                <el-switch
                  :model-value="settings.autoLaunch"
                  @change="(v) => save({ autoLaunch: v as boolean })"
                />
              </div>
              <div class="setting-row">
                <div>
                  <div class="setting-label">{{ t('system.blockSleep') }}</div>
                  <div class="setting-desc">{{ t('system.blockSleepDesc') }}</div>
                </div>
                <el-switch
                  :model-value="settings.blockSystemSleep"
                  @change="(v) => save({ blockSystemSleep: v as boolean })"
                />
              </div>
              <div class="setting-row">
                <div>
                  <div class="setting-label">{{ t('system.noHardwareAccel') }}</div>
                  <div class="setting-desc">{{ t('system.noHardwareAccelDesc') }}</div>
                </div>
                <el-switch
                  :model-value="settings.disableHardwareAcceleration"
                  @change="(v) => save({ disableHardwareAcceleration: v as boolean })"
                />
              </div>
            </SettingsGroup>

            <SettingsGroup :title="t('system.window')">
              <div class="setting-row">
                <div>
                  <div class="setting-label">{{ t('system.closeAction') }}</div>
                  <div class="setting-desc">{{ t('system.closeActionDesc') }}</div>
                </div>
                <el-radio-group v-model="closeButtonAction" @change="save({ closeButtonAction })">
                  <el-radio value="hide">{{ t('system.hideToDock') }}</el-radio>
                  <el-radio value="quit">{{ t('system.quit') }}</el-radio>
                </el-radio-group>
              </div>
              <div class="setting-row">
                <div>
                  <div class="setting-label">{{ t('system.confirmOnClose') }}</div>
                  <div class="setting-desc">{{ t('system.confirmOnCloseDesc') }}</div>
                </div>
                <el-switch
                  :model-value="settings.confirmOnClose"
                  @change="(v) => save({ confirmOnClose: v as boolean })"
                />
              </div>
            </SettingsGroup>

            <SettingsGroup :title="t('settings.languageGroup')">
              <div class="setting-row">
                <div>
                  <div class="setting-label">{{ t('system.language') }}</div>
                  <div class="setting-desc">{{ t('system.languageDesc') }}</div>
                </div>
                <el-select
                  :model-value="settings.language"
                  style="width: 140px"
                  @change="(v) => changeLanguage(v as Lang)"
                >
                  <el-option label="中文" value="zh-CN" />
                  <el-option label="English" value="en-US" />
                </el-select>
              </div>
            </SettingsGroup>
          </template>
        </div>
      </div>
    </div>
    <el-dialog
      v-model="mcpAgentDialogOpen"
      :title="t('mcp.agentWriteTitle', { name: mcpAgentPreview?.name ?? '' })"
      width="560px"
      append-to-body
      @closed="cancelAgentWrite"
    >
      <div v-if="mcpAgentPreview" class="agent-write">
        <div class="agent-write-label">{{ t('mcp.agentTargetPath') }}</div>
        <code class="agent-write-path">{{ mcpAgentPreview.targetPath }}</code>
        <div v-if="mcpAgentPreview.conflict === 'different'" class="agent-write-warn">
          {{ t('mcp.agentOverwrite') }}
        </div>
        <div class="agent-write-label">{{ t('mcp.agentContent') }}</div>
        <pre class="agent-write-snippet">{{ mcpAgentPreview.snippet }}</pre>
      </div>
      <template #footer>
        <el-button size="small" @click="cancelAgentWrite">{{ t('common.cancel') }}</el-button>
        <el-button
          size="small"
          type="primary"
          :loading="mcpAgentWriting"
          :disabled="!mcpAgentPreview"
          @click="confirmAgentWrite"
        >
          {{ t('mcp.agentConfirm') }}
        </el-button>
      </template>
    </el-dialog>
  </div>
</template>

<style scoped>
.settings-overlay {
  position: fixed;
  inset: 0;
  z-index: 300;
  display: flex;
  align-items: center;
  justify-content: center;
  padding: 32px;
  background: color-mix(in srgb, var(--tx-bg) 58%, transparent);
  backdrop-filter: blur(8px);
}
.settings-window {
  display: flex;
  width: min(1180px, calc(100vw - 64px));
  height: min(820px, calc(100vh - 64px));
  min-height: 420px;
  overflow: hidden;
  border: 1px solid color-mix(in srgb, var(--tx-accent) 18%, var(--tx-border));
  border-radius: 18px;
  background: color-mix(in srgb, var(--tx-bg) 94%, transparent);
  box-shadow: 0 28px 90px color-mix(in srgb, var(--tx-bg) 68%, transparent);
  backdrop-filter: blur(22px) saturate(125%);
}
.settings-sidebar {
  width: 236px;
  flex-shrink: 0;
  border-right: 1px solid var(--tx-border);
  background: color-mix(in srgb, var(--tx-panel) 86%, transparent);
  padding: 22px 12px;
  display: flex;
  flex-direction: column;
  gap: 2px;
}
.sidebar-title {
  padding: 2px 12px 18px;
  color: var(--tx-text);
  font-size: 18px;
  font-weight: 700;
  letter-spacing: -0.02em;
}
.sidebar-search {
  margin: 0 2px 18px;
}
.sidebar-search :deep(.el-input__wrapper) {
  min-height: 38px;
  border: 1px solid color-mix(in srgb, var(--tx-accent) 18%, var(--tx-border));
  border-radius: 10px;
  background: color-mix(in srgb, var(--tx-fill) 82%, transparent);
  box-shadow: none;
}
.nav-item {
  display: flex;
  align-items: center;
  gap: 10px;
  padding: 10px 12px;
  border-radius: 9px;
  font-size: 13px;
  color: var(--tx-text-2);
  cursor: pointer;
}
.nav-item:hover {
  background: var(--tx-hover);
}
.nav-item.active {
  background: linear-gradient(
    100deg,
    color-mix(in srgb, var(--tx-accent) 22%, transparent),
    color-mix(in srgb, var(--tx-accent) 7%, transparent)
  );
  color: var(--tx-accent-hover);
  font-weight: 600;
  box-shadow: inset 3px 0 0 var(--tx-accent);
}
.nav-hint {
  padding: 8px 12px;
  font-size: 12px;
  color: var(--tx-text-3);
}
.settings-content {
  flex: 1;
  display: flex;
  flex-direction: column;
  min-width: 0;
  min-height: 0;
}
.settings-header {
  display: flex;
  align-items: center;
  justify-content: space-between;
  padding: 18px 28px;
  border-bottom: 1px solid color-mix(in srgb, var(--tx-accent) 12%, var(--tx-border));
  flex-shrink: 0;
}
.header-title {
  font-size: 18px;
  font-weight: 700;
  color: var(--tx-text);
}
.breadcrumbs {
  display: flex;
  align-items: center;
  gap: 10px;
  color: var(--tx-text-3);
  font-size: 15px;
}
.breadcrumb-separator {
  color: var(--tx-border-strong);
  font-size: 22px;
  line-height: 1;
}
.header-actions {
  display: flex;
  align-items: center;
  gap: 8px;
}
.close-btn {
  color: var(--tx-text-2);
}
.close-btn:hover {
  color: var(--tx-accent-hover);
}
.settings-scroll {
  flex: 1;
  overflow-y: auto;
  padding: 22px 28px 40px;
  display: flex;
  flex-direction: column;
  gap: 18px;
}
.card-title {
  font-size: 14px;
  font-weight: 650;
  color: var(--tx-text);
  margin-bottom: 7px;
}
.tool-count {
  font-size: 12px;
  color: var(--tx-accent-hover);
}
.setting-row {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 20px;
  min-height: 56px;
  padding: 11px 0;
}
.setting-row + .setting-row {
  border-top: 1px solid color-mix(in srgb, var(--tx-border) 72%, transparent);
}
.skin-row :deep(.skin-segmented) {
  flex-wrap: wrap;
  justify-content: flex-end;
  max-width: 560px;
}
.setting-copy {
  flex: 1;
  min-width: 160px;
}
.setting-label {
  font-size: 13px;
  color: var(--tx-text);
}
.brand-x {
  font-weight: 800;
}
.setting-desc {
  font-size: 12px;
  color: var(--tx-text-3);
  margin-top: 3px;
}
.hostkey-fp {
  font-family: ui-monospace, SFMono-Regular, Menlo, monospace;
  word-break: break-all;
}
.env-row {
  justify-content: flex-start;
  gap: 10px;
  padding: 8px 0;
}
.swatch-row {
  display: flex;
  align-items: center;
  justify-content: flex-end;
  gap: 8px;
  flex-wrap: wrap;
  margin-top: 0;
}
.swatch {
  width: 24px;
  height: 24px;
  padding: 0;
  border-radius: 7px;
  cursor: pointer;
  border: 2px solid transparent;
  display: flex;
  align-items: center;
  justify-content: center;
}
.swatch:hover {
  border-color: var(--tx-border-strong);
}
.swatch.active {
  border-color: var(--tx-accent);
}
.color-value {
  font-size: 12px;
  color: var(--tx-text-3);
  font-family: ui-monospace, Menlo, monospace;
}
.slider-wrap {
  display: flex;
  align-items: center;
  gap: 12px;
}
.theme-preset-grid {
  display: grid;
  grid-template-columns: repeat(auto-fill, minmax(105px, 1fr));
  gap: 4px;
  padding: 10px;
}
.theme-preset {
  display: flex;
  align-items: center;
  gap: 8px;
  min-width: 0;
  min-height: 34px;
  padding: 5px 8px;
  border: 1px solid transparent;
  border-radius: 7px;
  background: transparent;
  color: var(--tx-text-2);
  font: inherit;
  font-size: 11px;
  text-align: left;
  white-space: nowrap;
  cursor: pointer;
  transition:
    background 140ms ease,
    border-color 140ms ease,
    color 140ms ease;
}
.theme-preset:hover {
  background: var(--tx-hover);
  color: var(--tx-text);
}
.theme-preset.active {
  border-color: color-mix(in srgb, var(--tx-accent) 42%, var(--tx-border));
  background: var(--tx-accent-soft);
  color: var(--tx-accent-hover);
}
.theme-preset-swatch {
  display: grid;
  place-items: center;
  flex: 0 0 25px;
  width: 25px;
  height: 18px;
  border: 1px solid color-mix(in srgb, var(--tx-text) 14%, transparent);
  border-radius: 5px;
}
.theme-preset-swatch > span {
  width: 8px;
  height: 8px;
  border-radius: 50%;
}
.theme-preset:focus-visible,
.swatch:focus-visible {
  outline: 2px solid var(--tx-accent);
  outline-offset: 2px;
}
.slider-value {
  width: 44px;
  text-align: right;
  font-size: 12px;
  color: var(--tx-text-2);
  font-family: ui-monospace, Menlo, monospace;
}
.url-row,
.token-row {
  display: flex;
  align-items: center;
  gap: 8px;
  flex: 1;
  max-width: 560px;
}
.url-text,
.token-text {
  flex: 1;
  background: var(--tx-fill);
  padding: 5px 10px;
  border-radius: 4px;
  font-size: 12px;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.agent-tools {
  display: flex;
  flex-direction: column;
  align-items: flex-end;
  gap: 8px;
  max-width: 560px;
}
.agent-tool-list {
  display: flex;
  flex-wrap: wrap;
  justify-content: flex-end;
  gap: 8px;
}
.agent-tool-list .el-button + .el-button {
  margin-left: 0;
}
.agent-manual-list {
  display: flex;
  flex-direction: column;
  align-items: flex-end;
  gap: 2px;
}
.agent-manual-row {
  display: flex;
  align-items: center;
  gap: 2px;
  font-size: 12px;
  color: var(--tx-text-3);
  text-align: right;
}
.agent-write {
  display: flex;
  flex-direction: column;
  gap: 8px;
}
.agent-write-label {
  font-size: 12px;
  color: var(--tx-text-3);
}
.agent-write-path {
  display: block;
  padding: 6px 10px;
  border-radius: 4px;
  background: var(--tx-fill);
  font-size: 12px;
  word-break: break-all;
}
.agent-write-warn {
  padding: 6px 10px;
  border-radius: 4px;
  color: var(--tx-danger);
  background: color-mix(in srgb, var(--tx-danger) 8%, transparent);
  font-size: 12px;
}
.agent-write-snippet {
  margin: 0;
  padding: 10px;
  max-height: 220px;
  overflow: auto;
  border-radius: 4px;
  background: var(--tx-fill);
  font-family: ui-monospace, SFMono-Regular, Menlo, monospace;
  font-size: 12px;
  line-height: 1.5;
  white-space: pre;
}
.settings-inline-note {
  padding: 0 4px;
  color: var(--tx-text-3);
  font-size: 12px;
  line-height: 1.6;
}
.tool-group-name {
  font-size: 12px;
  color: var(--tx-text-3);
  margin: 14px 0 4px;
}
.tool-group-name:first-child {
  margin-top: 6px;
}
.tool-row {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 16px;
  padding: 8px 0;
  border-bottom: 1px solid var(--tx-border);
}
.tool-row:last-child {
  border-bottom: none;
}
.tool-info {
  display: flex;
  align-items: baseline;
  gap: 12px;
  min-width: 0;
}
.tool-name {
  font-family: ui-monospace, Menlo, monospace;
  font-size: 13px;
  color: var(--tx-accent-hover);
  flex-shrink: 0;
}
.tool-desc {
  font-size: 12px;
  color: var(--tx-text-3);
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.allowlist-actions {
  display: flex;
  align-items: center;
  gap: 8px;
  flex-shrink: 0;
}
.allowlist-add {
  display: flex;
  gap: 8px;
  margin-top: 10px;
}
.mcp-client-empty {
  padding: 10px 0;
}
.mcp-client-row {
  display: flex;
  align-items: flex-start;
  justify-content: space-between;
  gap: 16px;
  padding: 10px 0;
  border-bottom: 1px solid var(--tx-border);
}
.mcp-client-info {
  flex: 1;
  min-width: 0;
  display: flex;
  flex-direction: column;
  gap: 4px;
}
.mcp-client-title-line {
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  gap: 8px;
}
.mcp-client-name {
  font-size: 13px;
  font-weight: 600;
  color: var(--tx-text);
}
.mcp-client-status {
  display: inline-flex;
  align-items: center;
  gap: 5px;
  font-size: 11px;
  color: var(--tx-text-3);
}
.mcp-status-dot {
  width: 6px;
  height: 6px;
  border-radius: 50%;
  background: var(--tx-text-3);
}
.mcp-client-status.status-connected {
  color: var(--tx-accent);
}
.mcp-client-status.status-connected .mcp-status-dot {
  background: var(--tx-accent);
}
.mcp-client-status.status-connecting {
  color: var(--tx-warning);
}
.mcp-client-status.status-connecting .mcp-status-dot {
  background: var(--tx-warning);
}
.mcp-client-status.status-error {
  color: var(--tx-danger);
}
.mcp-client-status.status-error .mcp-status-dot {
  background: var(--tx-danger);
}
.mcp-client-cmd {
  display: block;
  font-family: ui-monospace, Menlo, monospace;
  font-size: 11.5px;
  color: var(--tx-text-3);
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.mcp-client-error {
  font-size: 11.5px;
  color: var(--tx-danger);
  word-break: break-word;
}
.mcp-client-actions {
  display: flex;
  align-items: center;
  gap: 4px;
  flex-shrink: 0;
}
.mcp-client-form {
  display: flex;
  flex-direction: column;
  gap: 10px;
  margin-top: 12px;
  padding: 12px;
  border: 1px solid color-mix(in srgb, var(--tx-accent) 28%, var(--tx-border));
  border-radius: 10px;
  background: color-mix(in srgb, var(--tx-accent) 4%, transparent);
}
.mcp-form-title {
  font-size: 12.5px;
  font-weight: 600;
  color: var(--tx-text);
}
.mcp-form-field {
  display: flex;
  flex-direction: column;
  gap: 5px;
}
.mcp-form-label {
  font-size: 12px;
  color: var(--tx-text-2);
}
.mcp-form-secrets {
  display: flex;
  flex-direction: column;
  gap: 6px;
  padding-top: 8px;
  border-top: 1px solid var(--tx-border);
}
.mcp-secret-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
}
.mcp-secret-note {
  margin: 0;
  font-size: 11px;
  color: var(--tx-text-3);
}
.mcp-secret-row {
  display: grid;
  grid-template-columns: 1fr 1fr auto;
  align-items: center;
  gap: 6px;
}
.mcp-secret-row.removed {
  opacity: 0.55;
}
.mcp-test-result {
  font-size: 11.5px;
  line-height: 1.5;
  padding: 7px 9px;
  border-radius: 7px;
  color: var(--tx-danger);
  background: color-mix(in srgb, var(--tx-danger) 8%, transparent);
  word-break: break-word;
}
.mcp-test-result.ok {
  color: var(--tx-accent);
  background: color-mix(in srgb, var(--tx-accent) 8%, transparent);
}
.mcp-test-tools {
  display: block;
  margin-top: 3px;
  font-family: ui-monospace, Menlo, monospace;
  font-size: 11px;
  color: var(--tx-text-2);
}
.mcp-form-actions {
  display: flex;
  justify-content: flex-end;
  gap: 6px;
}
.changelog-item {
  padding: 10px 0;
}
.update-progress {
  display: flex;
  flex-direction: column;
  gap: 6px;
  padding-top: 12px;
}
.update-ready {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 16px;
  padding-top: 12px;
  border-top: 1px solid var(--tx-border);
  margin-top: 12px;
}
.update-ok {
  padding-top: 10px;
  font-size: 12px;
  color: var(--tx-success);
}
.update-err {
  padding-top: 10px;
  font-size: 12px;
  color: var(--tx-danger);
}
.update-err-actions {
  display: flex;
  gap: 8px;
  margin-top: 10px;
}
.release-notes {
  margin-top: 8px;
  padding: 12px 14px;
  max-height: 320px;
  overflow: auto;
  background: var(--tx-fill);
  border: 1px solid var(--tx-border);
  border-radius: 8px;
  color: var(--tx-text-2);
  font-size: 12px;
  line-height: 1.7;
  white-space: pre-wrap;
  word-break: break-word;
}
.changelog-item + .changelog-item {
  border-top: 1px solid var(--tx-border);
}
.changelog-head {
  display: flex;
  align-items: center;
  gap: 10px;
  margin-bottom: 6px;
}
.changelog-version {
  font-size: 13px;
  font-weight: 600;
  color: var(--tx-accent-hover);
}
.changelog-date {
  font-size: 12px;
  color: var(--tx-text-3);
}
.changelog-list {
  padding-left: 18px;
}
.changelog-list li {
  font-size: 12px;
  color: var(--tx-text-2);
  line-height: 1.9;
  list-style: disc;
}

/* ---- AI 模型诊断 ---- */
.model-picker,
.test-actions {
  display: flex;
  align-items: center;
  gap: 8px;
}
.test-actions.align-right {
  margin-left: auto;
}
.model-picker :deep(.el-select__wrapper) {
  min-height: 32px;
}
.models-error {
  margin-top: 8px;
  font-size: 12px;
  line-height: 1.6;
  color: var(--el-color-warning);
  word-break: break-all;
}
.diagnose-hint {
  margin-top: 4px;
  padding-top: 10px;
  border-top: 1px solid var(--tx-border);
  font-size: 12px;
  color: var(--tx-text-3);
}
.diagnose-hint.passed {
  color: var(--tx-accent-hover);
}
.diagnose-summary {
  margin-top: 10px;
  font-size: 13px;
  line-height: 1.6;
  color: var(--tx-text-2);
}
.diagnose-grid {
  display: grid;
  grid-template-columns: repeat(auto-fit, minmax(220px, 1fr));
  gap: 8px 16px;
  margin: 14px 0 10px;
}
.diagnose-cell {
  display: flex;
  align-items: baseline;
  gap: 10px;
  padding: 8px 10px;
  border: 1px solid var(--tx-border);
  border-radius: 8px;
  background: var(--tx-hover);
  overflow: hidden;
}
.diagnose-key {
  font-size: 12px;
  color: var(--tx-text-3);
  flex-shrink: 0;
}
.diagnose-val {
  font-size: 13px;
  color: var(--tx-text);
  word-break: break-all;
}
.diagnose-line {
  font-size: 12px;
  color: var(--tx-text-2);
  line-height: 1.8;
  word-break: break-all;
}
.diagnose-line.strong {
  color: var(--tx-text);
  font-weight: 600;
  margin-bottom: 4px;
}
.diagnose-probes {
  margin-top: 14px;
  padding-top: 12px;
  border-top: 1px solid var(--tx-border);
}
.probe-row {
  padding: 8px 0;
}
.probe-row + .probe-row {
  border-top: 1px dashed var(--tx-border);
}
.probe-head {
  display: flex;
  align-items: baseline;
  justify-content: space-between;
  gap: 12px;
}
.probe-name {
  font-size: 12px;
  color: var(--tx-text);
}
.probe-meta {
  font-size: 12px;
  color: var(--tx-text-3);
  word-break: break-all;
  text-align: right;
}
.probe-answer {
  margin-top: 6px;
  padding: 8px 10px;
  border-radius: 8px;
  background: var(--tx-hover);
  font-size: 12px;
  line-height: 1.6;
  color: var(--tx-text-2);
  white-space: pre-wrap;
  word-break: break-word;
}
.diagnose-note {
  margin-top: 14px;
  padding-top: 10px;
  border-top: 1px solid var(--tx-border);
  font-size: 12px;
  line-height: 1.7;
  color: var(--tx-text-3);
}

@media (max-width: 900px) {
  .settings-overlay {
    padding: 14px;
  }
  .settings-window {
    width: calc(100vw - 28px);
    height: calc(100vh - 28px);
  }
  .settings-sidebar {
    width: 190px;
  }
  .settings-header,
  .settings-scroll {
    padding-right: 18px;
    padding-left: 18px;
  }
  .setting-row {
    gap: 12px;
  }
}

@media (max-width: 620px) {
  .settings-overlay {
    padding: 0;
  }
  .settings-window {
    flex-direction: column;
    width: 100vw;
    height: 100vh;
    border-radius: 0;
  }
  .settings-sidebar {
    width: 100%;
    max-height: 240px;
    overflow: auto;
    border-right: 0;
    border-bottom: 1px solid var(--tx-border);
  }
  .settings-header {
    padding: 12px 16px;
  }
  .settings-scroll {
    padding: 14px 16px 28px;
  }
  .setting-row {
    align-items: flex-start;
    flex-direction: column;
  }
  .setting-copy {
    min-width: 0;
  }
  .swatch-row,
  .slider-wrap {
    justify-content: flex-start;
    width: 100%;
  }
  .theme-preset-grid {
    grid-template-columns: repeat(2, minmax(0, 1fr));
  }
}
</style>
