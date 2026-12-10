<script setup lang="ts">
import { computed, onMounted, onUnmounted, ref, watch } from 'vue'
import { ElMessage, ElMessageBox } from 'element-plus'
import {
  Brush,
  Check,
  Close,
  Connection,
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
  Setting
} from '@element-plus/icons-vue'
import {
  AiDiagnoseConfidence,
  AiDiagnoseResult,
  AiDiagnoseVerdict,
  AppInfo,
  LocalShellCandidate,
  LocalShellConfig,
  Settings,
  ThemeMode,
  UiSkin,
  UpdateCheckResult
} from '@shared/types'
import { isDarkColor } from '@shared/color'
import { storeToRefs } from 'pinia'
import { useSettingsStore } from '../stores/settings'
import { useHostKeyStore } from '../stores/hostKeys'
import SnippetManager from './SnippetManager.vue'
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

const sections = [
  { id: 'theme', key: 'settings.theme', icon: Brush },
  { id: 'update', key: 'settings.update', icon: Download },
  { id: 'ai', key: 'settings.ai', icon: MagicStick },
  { id: 'mcp', key: 'settings.mcp', icon: Connection },
  { id: 'hostkey', key: 'hostKey.section', icon: Lock },
  { id: 'snippets', key: 'snippet.section', icon: EditPen },
  { id: 'local', key: 'local.section', icon: Monitor },
  { id: 'transfer', key: 'settings.transfer', icon: FolderOpened },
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
const fontOptions = [
  { label: '系统默认', value: '' },
  { label: 'PingFang SC', value: 'PingFang SC' },
  { label: 'Microsoft YaHei', value: 'Microsoft YaHei' },
  { label: 'Helvetica Neue', value: 'Helvetica Neue' }
]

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
    version: 'v1.2.0',
    date: '2026-12-10',
    items: [
      '软件自动更新：检查 → 下载 → 校验 → 安装，GitHub 不可达自动切换加速通道',
      'RSA 密钥登录：扫描 ~/.ssh 或应用内生成密钥对，私钥加密保存',
      'MCP 写命令确认：外部客户端写操作弹窗批准，超时可配置',
      '界面皮肤：经典 / 纸墨 Winc / 深空 Termius 一键切换',
      '本地终端与端口转发、跳板链'
    ]
  },
  {
    version: 'v1.0.0',
    date: '2026-11-24',
    items: [
      '全新设置面板：主题色/背景色/字体/不透明度/缩放',
      'MCP 服务工具管理：按分组启用或禁用工具',
      '系统配置：开机自启动、阻止系统休眠、关闭按钮行为'
    ]
  },
  {
    version: 'v0.9.0',
    date: '2026-09-12',
    items: ['连接管理：收藏、最近/常用、真实 TCP 延迟探测', '深色绿色主题界面']
  },
  {
    version: 'v0.8.0',
    date: '2026-09-05',
    items: ['内置 MCP 服务：7 个工具，Streamable HTTP + Bearer 鉴权', 'SSH 终端与 SFTP 文件面板']
  }
]

// 本地编辑态（拖动/输入过程中不落盘，change 时保存）
const windowOpacity = ref(100)
const uiScale = ref(100)
const uiFont = ref('')
const mcpPort = ref(8080)
const mcpConfirmTimeoutMs = ref(120000)
const closeButtonAction = ref<'quit' | 'hide'>('hide')
const transferSizeLimitMB = ref(1024)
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
  mcpPort.value = s.mcpPort
  mcpConfirmTimeoutMs.value = s.mcpConfirmTimeoutMs
  closeButtonAction.value = s.closeButtonAction
  transferSizeLimitMB.value = s.transferSizeLimitMB
  syncLocalShellRefs()
}

async function save(patch: Partial<Omit<Settings, 'mcpToken'>>): Promise<void> {
  try {
    await settingsStore.update(patch)
  } catch (err) {
    ElMessage.error(t('settings.saveFailed', { err: String(err) }))
  }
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

/** 切换界面风格：纸墨 / 深空会按当前明暗自动套用对应预设。 */
async function applySkin(skin: UiSkin): Promise<void> {
  const s = settings.value
  if (!s) return
  const dark = isDarkColor(s.backgroundColor)
  const presetId =
    skin === 'winc'
      ? dark
        ? 'winc-night'
        : 'winc-paper'
      : skin === 'termius'
        ? dark
          ? 'termius-night'
          : 'termius-day'
        : null
  if (presetId) {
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
    await ElMessageBox.confirm(
      t('update.installConfirm', { version }),
      t('update.installTitle'),
      {
        type: 'info',
        confirmButtonText: t('update.installNow'),
        cancelButtonText: t('update.later')
      }
    )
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

async function load(): Promise<void> {
  await settingsStore.load()
  syncLocalRefs()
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
        <div v-if="filteredSections.length === 0" class="nav-hint">无匹配项</div>
      </aside>

      <div class="settings-content">
        <header class="settings-header">
          <span class="header-title">
            {{ t(sections.find((s) => s.id === activeSection)?.key ?? '') }}
          </span>
          <div class="header-actions">
            <el-button v-if="activeSection === 'theme'" size="small" text @click="restoreDefault">
              {{ t('theme.restoreDefault') }}
            </el-button>
            <el-button text circle class="close-btn" @click="emit('update:visible', false)">
              <el-icon :size="16"><Close /></el-icon>
            </el-button>
          </div>
        </header>

        <div class="settings-scroll">
          <!-- 主题界面 -->
          <template v-if="activeSection === 'theme' && settings">
            <div class="settings-card">
              <div class="card-title">{{ t('theme.skin') }}</div>
              <div class="setting-desc">{{ t('theme.skinDesc') }}</div>
              <el-radio-group
                :model-value="settings.uiSkin"
                @change="(v) => applySkin(v as UiSkin)"
              >
                <el-radio-button value="default">{{ t('theme.skinDefault') }}</el-radio-button>
                <el-radio-button value="winc">{{ t('theme.skinWinc') }}</el-radio-button>
                <el-radio-button value="termius">{{ t('theme.skinTermius') }}</el-radio-button>
              </el-radio-group>
            </div>

            <div class="settings-card">
              <div class="card-title">{{ t('theme.appearance') }}</div>
              <div class="setting-desc">{{ t('theme.appearanceDesc') }}</div>
              <el-radio-group
                :model-value="settings.themeMode"
                @change="(v) => save({ themeMode: v as ThemeMode })"
              >
                <el-radio-button value="light">{{ t('theme.modeLight') }}</el-radio-button>
                <el-radio-button value="dark">{{ t('theme.modeDark') }}</el-radio-button>
                <el-radio-button value="system">{{ t('theme.modeSystem') }}</el-radio-button>
              </el-radio-group>
            </div>

            <div class="settings-card">
              <div class="card-title">{{ t('theme.bgPresets') }}</div>
              <div class="setting-desc">{{ t('theme.bgPresetsDesc') }}</div>
              <div class="preset-grid">
                <div
                  v-for="p in THEME_PRESETS"
                  :key="p.id"
                  class="preset-tile"
                  :class="{ active: isPresetActive(p) }"
                  @click="
                    save({
                      themeColor: p.themeColor,
                      backgroundColor: p.backgroundColor,
                      navColor: p.navColor,
                      themeMode: modeForColor(p.backgroundColor)
                    })
                  "
                >
                  <div class="preset-preview" :style="{ background: p.backgroundColor }">
                    <span class="preset-nav" :style="{ background: p.navColor }" />
                    <span class="preset-dot" :style="{ background: p.themeColor }" />
                  </div>
                  <span class="preset-name">{{ t('preset.' + p.id) }}</span>
                </div>
              </div>
            </div>

            <div class="settings-card">
              <div class="card-title">{{ t('theme.themeColor') }}</div>
              <div class="setting-desc">{{ t('theme.themeColorDesc') }}</div>
              <div class="swatch-row">
                <div
                  v-for="c in themePresets"
                  :key="c"
                  class="swatch"
                  :class="{ active: settings.themeColor === c }"
                  :style="{ background: c }"
                  @click="save({ themeColor: c })"
                >
                  <el-icon v-if="settings.themeColor === c" :size="13" color="var(--tx-text)">
                    <Check />
                  </el-icon>
                </div>
                <el-color-picker
                  :model-value="settings.themeColor"
                  @change="(v) => v && save({ themeColor: v })"
                />
                <span class="color-value">{{ settings.themeColor }}</span>
              </div>
            </div>

            <div class="settings-card">
              <div class="card-title">{{ t('theme.bgColor') }}</div>
              <div class="setting-desc">{{ t('theme.bgColorDesc') }}</div>
              <div class="swatch-row">
                <div
                  v-for="c in bgPresets"
                  :key="c"
                  class="swatch"
                  :class="{ active: settings.backgroundColor === c }"
                  :style="{ background: c }"
                  @click="save({ backgroundColor: c, themeMode: modeForColor(c) })"
                >
                  <el-icon v-if="settings.backgroundColor === c" :size="13" color="var(--tx-text)">
                    <Check />
                  </el-icon>
                </div>
                <el-color-picker
                  :model-value="settings.backgroundColor"
                  @change="(v) => v && save({ backgroundColor: v, themeMode: modeForColor(v) })"
                />
                <span class="color-value">{{ settings.backgroundColor }}</span>
              </div>
            </div>

            <div class="settings-card">
              <div class="card-title">{{ t('theme.navColor') }}</div>
              <div class="setting-desc">{{ t('theme.navColorDesc') }}</div>
              <div class="swatch-row">
                <div
                  v-for="c in themePresets"
                  :key="c"
                  class="swatch"
                  :class="{ active: settings.navColor === c }"
                  :style="{ background: c }"
                  @click="save({ navColor: c })"
                >
                  <el-icon v-if="settings.navColor === c" :size="13" color="var(--tx-text)">
                    <Check />
                  </el-icon>
                </div>
                <el-color-picker
                  :model-value="settings.navColor"
                  @change="(v) => v && save({ navColor: v })"
                />
                <span class="color-value">{{ settings.navColor }}</span>
              </div>
            </div>

            <div class="settings-card">
              <div class="card-title">{{ t('theme.ui') }}</div>
              <div class="setting-row">
                <div>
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
                <div>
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
                <div>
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
            </div>
          </template>

          <!-- 软件更新 -->
          <template v-if="activeSection === 'update'">
            <div class="settings-card">
              <div class="card-title">{{ t('update.currentVersion') }}</div>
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
                  {{
                    t('update.downloadingDesc', { version: updateInfo?.latestVersion ?? '' })
                  }}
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
            </div>
            <div v-if="updateInfo?.hasUpdate" class="settings-card">
              <div class="card-title">
                {{ t('update.whatsNew', { version: updateInfo.latestVersion }) }}
              </div>
              <div v-if="updateInfo.releasedAt" class="setting-desc">
                {{ updateInfo.releasedAt.slice(0, 10) }}
              </div>
              <pre class="release-notes">{{
                updateInfo.releaseNotes || t('update.noNotes')
              }}</pre>
            </div>
            <div class="settings-card">
              <div class="card-title">{{ t('update.log') }}</div>
              <div v-for="item in changelog" :key="item.version" class="changelog-item">
                <div class="changelog-head">
                  <span class="changelog-version">{{ item.version }}</span>
                  <span class="changelog-date">{{ item.date }}</span>
                </div>
                <ul class="changelog-list">
                  <li v-for="line in item.items" :key="line">{{ line }}</li>
                </ul>
              </div>
            </div>
          </template>

          <!-- MCP 服务 -->
          <template v-if="activeSection === 'mcp' && settings">
            <div class="settings-card">
              <div class="card-title">{{ t('mcp.basic') }}</div>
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
            </div>

            <div class="settings-card">
              <div class="card-title-row">
                <span class="card-title">{{ t('mcp.tools') }}</span>
                <span class="tool-count">
                  {{ t('mcp.enabledCount', { n: enabledToolCount, total: 7 }) }}
                </span>
              </div>
              <div class="setting-desc" style="margin-bottom: 6px">
                {{ t('mcp.toolsDesc') }}
              </div>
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
            </div>
          </template>

          <!-- AI 只读分析 -->
          <template v-if="activeSection === 'ai' && settings">
            <div class="settings-card">
              <div class="card-title">{{ t('ai.provider') }}</div>
              <div class="setting-desc" style="margin-bottom: 8px">
                {{ t('ai.providerDesc') }}
              </div>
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
            </div>

            <div class="settings-card">
              <div class="setting-row">
                <div>
                  <div class="setting-label">{{ t('ai.autoExecute') }}</div>
                  <div class="setting-desc">{{ t('ai.autoExecuteDesc') }}</div>
                </div>
                <el-switch
                  :model-value="settings.aiAutoExecute"
                  @change="(v) => save({ aiAutoExecute: v as boolean })"
                />
              </div>
            </div>

            <div class="settings-card">
              <div class="card-title">{{ t('ai.key') }}</div>
              <div class="setting-desc" style="margin-bottom: 8px">
                {{ aiKeySet ? t('ai.keySaved') : t('ai.keyMissing') }}
              </div>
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
            </div>

            <div class="settings-card">
              <div class="setting-row">
                <div>
                  <div class="setting-label">{{ t('ai.test') }}</div>
                  <div class="setting-desc">{{ t('ai.testDesc') }}</div>
                </div>
                <div class="test-actions">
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
            </div>

            <!-- 模型诊断结果 -->
            <div v-if="aiDiagnoseResult?.ok" class="settings-card">
              <div class="diagnose-head">
                <div class="card-title">{{ t('ai.diagnoseTitle') }}</div>
                <el-tag :type="verdictType(aiDiagnoseResult.verdict)" effect="dark" size="small">
                  {{ verdictLabel(aiDiagnoseResult.verdict) }}
                </el-tag>
              </div>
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
            </div>

            <div class="settings-card">
              <div class="setting-desc">{{ t('ai.readonlyNote') }}</div>
            </div>
          </template>

          <!-- 备份恢复 -->
          <template v-if="activeSection === 'backup'">
            <div class="settings-card">
              <div class="card-title">{{ t('backup.export') }}</div>
              <div class="setting-desc">{{ t('backup.exportDesc') }}</div>
              <div style="margin-top: 12px">
                <el-button type="primary" @click="exportSettings">
                  {{ t('backup.exportBtn') }}
                </el-button>
              </div>
            </div>
            <div class="settings-card">
              <div class="card-title">{{ t('backup.import') }}</div>
              <div class="setting-desc">{{ t('backup.importDesc') }}</div>
              <div style="margin-top: 12px">
                <el-button @click="importSettings">{{ t('backup.importBtn') }}</el-button>
              </div>
            </div>
          </template>

          <!-- 主机指纹 -->
          <template v-if="activeSection === 'hostkey'">
            <div class="settings-card">
              <div class="card-title">{{ t('hostKey.section') }}</div>
              <div class="setting-desc">{{ t('hostKey.sectionDesc') }}</div>
              <div style="margin-top: 12px">
                <el-button @click="importKnownHosts">{{ t('hostKey.import') }}</el-button>
              </div>
            </div>

            <div class="settings-card">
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
            </div>
          </template>

          <!-- 快捷命令 -->
          <template v-if="activeSection === 'snippets'">
            <div class="settings-card">
              <div class="card-title">{{ t('snippet.section') }}</div>
              <div class="setting-desc">{{ t('snippet.sectionDesc') }}</div>
            </div>
            <div class="settings-card">
              <SnippetManager />
            </div>
          </template>

          <!-- 本地终端 -->
          <template v-if="activeSection === 'local' && settings">
            <div class="settings-card">
              <div class="card-title">{{ t('local.section') }}</div>
              <div class="setting-desc">{{ t('local.sectionDesc') }}</div>
            </div>
            <div class="settings-card">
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
            </div>
            <div class="settings-card">
              <div class="card-title-row">
                <span class="card-title">{{ t('local.env') }}</span>
                <el-button size="small" @click="addEnvRow">
                  <el-icon><Plus /></el-icon> {{ t('local.addEnv') }}
                </el-button>
              </div>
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
            </div>
          </template>

          <!-- 文件传输 -->
          <template v-if="activeSection === 'transfer' && settings">
            <div class="settings-card">
              <div class="card-title">{{ t('transfer.section') }}</div>
              <div class="setting-desc">{{ t('transfer.sectionDesc') }}</div>
            </div>
            <div class="settings-card">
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
            </div>
          </template>

          <!-- 系统配置 -->
          <template v-if="activeSection === 'system' && settings">
            <div class="settings-card">
              <div class="card-title">{{ t('system.startup') }}</div>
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
            </div>

            <div class="settings-card">
              <div class="card-title">{{ t('system.window') }}</div>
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
            </div>

            <div class="settings-card">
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
            </div>
          </template>
        </div>
      </div>
    </div>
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
  padding: 48px;
  background: var(--el-mask-color);
}
.settings-window {
  display: flex;
  width: min(1120px, calc(100vw - 96px));
  height: min(760px, calc(100vh - 96px));
  min-height: 420px;
  overflow: hidden;
  border: 1px solid var(--tx-border);
  border-radius: 12px;
  background: var(--tx-bg);
  box-shadow: var(--tx-shadow-lg);
}
.settings-sidebar {
  width: 220px;
  flex-shrink: 0;
  border-right: 1px solid var(--tx-border);
  background: var(--tx-panel);
  padding: 16px 10px;
  display: flex;
  flex-direction: column;
  gap: 2px;
}
.sidebar-title {
  padding: 4px 12px 12px;
  font-size: 15px;
  font-weight: 600;
  color: var(--tx-text);
}
.sidebar-search {
  margin: 0 2px 10px;
}
.nav-item {
  display: flex;
  align-items: center;
  gap: 10px;
  padding: 9px 12px;
  border-radius: 6px;
  font-size: 13px;
  color: var(--tx-text-2);
  cursor: pointer;
}
.nav-item:hover {
  background: var(--tx-hover);
}
.nav-item.active {
  background: color-mix(in srgb, var(--tx-accent) 14%, transparent);
  color: var(--tx-accent-hover);
  font-weight: 600;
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
  padding: 12px 24px;
  border-bottom: 1px solid var(--tx-border);
  flex-shrink: 0;
}
.header-title {
  font-size: 15px;
  font-weight: 600;
  color: var(--tx-text);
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
  padding: 20px 24px 40px;
  display: flex;
  flex-direction: column;
  gap: 16px;
}
.settings-card {
  background: var(--tx-card);
  border: 1px solid var(--tx-border);
  border-radius: 10px;
  padding: 18px 20px;
}
.card-title {
  font-size: 14px;
  font-weight: 600;
  color: var(--tx-text);
  margin-bottom: 10px;
}
.card-title-row {
  display: flex;
  align-items: center;
  gap: 10px;
}
.card-title-row .card-title {
  margin-bottom: 6px;
}
.tool-count {
  font-size: 12px;
  color: var(--tx-accent-hover);
  margin-bottom: 6px;
}
.setting-row {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 20px;
  padding: 11px 0;
}
.setting-row + .setting-row {
  border-top: 1px solid var(--tx-border);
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
.preset-grid {
  display: grid;
  grid-template-columns: repeat(10, 1fr);
  gap: 10px;
  margin-top: 12px;
}
.preset-tile {
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: 6px;
  cursor: pointer;
  padding: 4px 0;
  border-radius: 8px;
}
.preset-tile:hover {
  background: var(--tx-hover);
}
.preset-tile.active {
  background: color-mix(in srgb, var(--tx-accent) 12%, transparent);
}
.preset-preview {
  width: 44px;
  height: 34px;
  border-radius: 6px;
  border: 1px solid var(--tx-border);
  position: relative;
  overflow: hidden;
}
.preset-nav {
  position: absolute;
  top: 0;
  left: 0;
  right: 0;
  height: 10px;
}
.preset-dot {
  position: absolute;
  left: 50%;
  top: 50%;
  transform: translate(-50%, -50%);
  width: 10px;
  height: 10px;
  border-radius: 50%;
  margin-top: 3px;
}
.preset-name {
  font-size: 11px;
  color: var(--tx-text-2);
  white-space: nowrap;
}
.preset-tile.active .preset-name {
  color: var(--tx-accent-hover);
}
.swatch-row {
  display: flex;
  align-items: center;
  gap: 10px;
  flex-wrap: wrap;
  margin-top: 10px;
}
.swatch {
  width: 28px;
  height: 28px;
  border-radius: 8px;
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
.diagnose-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
}
.diagnose-head .card-title {
  margin-bottom: 0;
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
</style>
