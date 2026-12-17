import { randomBytes } from 'crypto'
import { promises as fs } from 'fs'
import {
  CommandApprovalMode,
  LocalShellConfig,
  Settings,
  TerminalCursorStyle,
  ThemeMode
} from '@shared/types'
import { isDarkColor } from '@shared/color'
import { normalizeMcpClientServers } from '@shared/mcpClient'
import { normalizeCommandAllowlist } from '../ai/commandPolicy'
import { writeJsonAtomic } from './jsonFile'

const DEFAULT_PORT = 8080
const DEFAULT_THEME_COLOR = '#10b981'
const DEFAULT_BACKGROUND = '#0d0d0d'
const DEFAULT_NAV = '#151515'
/** 单文件传输上限默认值：1024 MB */
export const DEFAULT_TRANSFER_SIZE_LIMIT_MB = 1024
/** 单文件传输上限允许范围（MB） */
export const TRANSFER_SIZE_LIMIT_RANGE = { min: 100, max: 8192 } as const
/** 传输队列并发数默认值与允许范围 */
export const DEFAULT_TRANSFER_CONCURRENCY = 2
export const TRANSFER_CONCURRENCY_RANGE = { min: 1, max: 4 } as const
/** MCP 写命令执行确认的超时默认值：120 秒 */
export const DEFAULT_MCP_CONFIRM_TIMEOUT_MS = 120_000
/** 确认超时允许范围（毫秒） */
export const MCP_CONFIRM_TIMEOUT_RANGE = { min: 5_000, max: 600_000 } as const
/** 命令确认模式默认值：只读白名单自动执行，写命令弹窗确认 */
export const DEFAULT_COMMAND_APPROVAL_MODE: CommandApprovalMode = 'auto'
/** 多主机批量 AI 运维并发数默认值与允许范围 */
export const DEFAULT_BATCH_AI_CONCURRENCY = 5
export const BATCH_AI_CONCURRENCY_RANGE = { min: 1, max: 20 } as const
/** 终端外观默认值（内存约束与 UI 选项共用） */
export const TERMINAL_FONT_SIZE_RANGE = { min: 10, max: 24 } as const
export const TERMINAL_LINE_HEIGHT_RANGE = { min: 1.0, max: 2.0 } as const
export const DEFAULT_TERMINAL_FONT_SIZE = 13
export const DEFAULT_TERMINAL_LINE_HEIGHT = 1.2
export const DEFAULT_TERMINAL_CURSOR_STYLE: TerminalCursorStyle = 'block'

/** 旧版设置：followSystemTheme 布尔已由 themeMode 三态取代，aiAutoExecute 由 commandApprovalMode 取代。 */
type LegacySettings = Partial<Settings> & {
  followSystemTheme?: boolean
  aiAutoExecute?: boolean
}

/** 确认模式只接受已知值，非法值回落到默认。
 *  旧版 aiAutoExecute 不再迁移取值（默认 false 会让 MCP 只读命令全部弹窗），统一用新默认。 */
export function normalizeCommandApprovalMode(value: unknown): CommandApprovalMode {
  return value === 'auto' || value === 'ask' || value === 'full'
    ? value
    : DEFAULT_COMMAND_APPROVAL_MODE
}

const UI_SKINS: ReadonlySet<string> = new Set([
  'default',
  'winc',
  'termius',
  'signal',
  'phosphor',
  'linear',
  'moss',
  'noir'
])

/** 界面风格只接受已知值，非法值回落到经典风格。 */
export function normalizeUiSkin(value: unknown): Settings['uiSkin'] {
  return typeof value === 'string' && UI_SKINS.has(value)
    ? (value as Settings['uiSkin'])
    : 'default'
}

/** 终端字号钳制到 10–24；非法值回落默认。 */
export function normalizeTerminalFontSize(value: unknown): number {
  if (typeof value !== 'number' || !Number.isFinite(value)) return DEFAULT_TERMINAL_FONT_SIZE
  return Math.min(
    TERMINAL_FONT_SIZE_RANGE.max,
    Math.max(TERMINAL_FONT_SIZE_RANGE.min, Math.round(value))
  )
}

/** 终端行高钳制到 1.0–2.0（保留两位小数）；非法值回落默认。 */
export function normalizeTerminalLineHeight(value: unknown): number {
  if (typeof value !== 'number' || !Number.isFinite(value)) return DEFAULT_TERMINAL_LINE_HEIGHT
  const clamped = Math.min(
    TERMINAL_LINE_HEIGHT_RANGE.max,
    Math.max(TERMINAL_LINE_HEIGHT_RANGE.min, value)
  )
  return Math.round(clamped * 100) / 100
}

/** 终端光标样式只接受已知值。 */
export function normalizeTerminalCursorStyle(value: unknown): TerminalCursorStyle {
  return value === 'bar' || value === 'underline' ? value : DEFAULT_TERMINAL_CURSOR_STYLE
}

/** 终端字体族去除首尾空白并限长；非字符串回落空串（内置字体栈）。 */
export function normalizeTerminalFontFamily(value: unknown): string {
  if (typeof value !== 'string') return ''
  return value.trim().slice(0, 200)
}

/** 把传输上限收敛到允许范围内；非法值回落到默认值。 */
export function normalizeTransferSizeLimitMB(value: unknown): number {
  if (typeof value !== 'number' || !Number.isFinite(value)) return DEFAULT_TRANSFER_SIZE_LIMIT_MB
  const rounded = Math.round(value)
  if (rounded < TRANSFER_SIZE_LIMIT_RANGE.min) return TRANSFER_SIZE_LIMIT_RANGE.min
  if (rounded > TRANSFER_SIZE_LIMIT_RANGE.max) return TRANSFER_SIZE_LIMIT_RANGE.max
  return rounded
}

/** 把 MCP 确认超时收敛到允许范围内；非法值回落到默认值。 */
export function normalizeMcpConfirmTimeoutMs(value: unknown): number {
  if (typeof value !== 'number' || !Number.isFinite(value)) return DEFAULT_MCP_CONFIRM_TIMEOUT_MS
  const rounded = Math.round(value)
  if (rounded < MCP_CONFIRM_TIMEOUT_RANGE.min) return MCP_CONFIRM_TIMEOUT_RANGE.min
  if (rounded > MCP_CONFIRM_TIMEOUT_RANGE.max) return MCP_CONFIRM_TIMEOUT_RANGE.max
  return rounded
}

/** 传输并发数钳制到 1–4；非法值回落默认 2。 */
export function normalizeTransferConcurrency(value: unknown): number {
  if (typeof value !== 'number' || !Number.isFinite(value)) return DEFAULT_TRANSFER_CONCURRENCY
  const rounded = Math.round(value)
  if (rounded < TRANSFER_CONCURRENCY_RANGE.min) return TRANSFER_CONCURRENCY_RANGE.min
  if (rounded > TRANSFER_CONCURRENCY_RANGE.max) return TRANSFER_CONCURRENCY_RANGE.max
  return rounded
}

/** 批量运维并发数钳制到 1–20；非法值回落默认 5。 */
export function normalizeBatchAiConcurrency(value: unknown): number {
  if (typeof value !== 'number' || !Number.isFinite(value)) return DEFAULT_BATCH_AI_CONCURRENCY
  const rounded = Math.round(value)
  if (rounded < BATCH_AI_CONCURRENCY_RANGE.min) return BATCH_AI_CONCURRENCY_RANGE.min
  if (rounded > BATCH_AI_CONCURRENCY_RANGE.max) return BATCH_AI_CONCURRENCY_RANGE.max
  return rounded
}

/** 本地终端配置的默认值：shell 留空表示按平台自动选择。 */
export function defaultLocalShellConfig(): LocalShellConfig {
  return { shell: '', args: [], cwd: '', env: {} }
}

/** 环境变量名必须是合法标识符，否则子进程拿不到。 */
const ENV_KEY_PATTERN = /^[A-Za-z_][A-Za-z0-9_]*$/

/**
 * 归一化本地终端配置：
 * - shell 路径去空白，非字符串回落为空串（= 自动选择）
 * - args 支持数组或空白分隔的字符串，统一成字符串数组
 * - cwd 去空白
 * - env 只保留键名合法、值为字符串的条目
 */
export function normalizeLocalShellConfig(value: unknown): LocalShellConfig {
  if (typeof value !== 'object' || value === null) return defaultLocalShellConfig()
  const raw = value as Record<string, unknown>
  const shell = typeof raw.shell === 'string' ? raw.shell.trim() : ''
  let args: string[] = []
  if (Array.isArray(raw.args)) {
    args = raw.args.filter((a): a is string => typeof a === 'string' && a.trim() !== '')
  } else if (typeof raw.args === 'string') {
    args = raw.args.split(/\s+/).filter((a) => a !== '')
  }
  const cwd = typeof raw.cwd === 'string' ? raw.cwd.trim() : ''
  const env: Record<string, string> = {}
  if (typeof raw.env === 'object' && raw.env !== null) {
    for (const [key, val] of Object.entries(raw.env as Record<string, unknown>)) {
      if (!ENV_KEY_PATTERN.test(key)) continue
      if (typeof val !== 'string') continue
      env[key] = val
    }
  }
  return { shell, args, cwd, env }
}

function defaultSettings(): Settings {
  return {
    mcpEnabled: true,
    mcpPort: DEFAULT_PORT,
    mcpToken: randomBytes(32).toString('hex'),
    mcpDisabledTools: [],
    mcpConfirmTimeoutMs: DEFAULT_MCP_CONFIRM_TIMEOUT_MS,
    themeColor: DEFAULT_THEME_COLOR,
    backgroundColor: DEFAULT_BACKGROUND,
    navColor: DEFAULT_NAV,
    themeMode: 'dark',
    uiSkin: 'default',
    uiFont: '',
    windowOpacity: 100,
    uiScale: 100,
    terminalFontFamily: '',
    terminalFontSize: DEFAULT_TERMINAL_FONT_SIZE,
    terminalLineHeight: DEFAULT_TERMINAL_LINE_HEIGHT,
    terminalCursorStyle: DEFAULT_TERMINAL_CURSOR_STYLE,
    terminalCursorBlink: true,
    autoLaunch: false,
    disableHardwareAcceleration: false,
    blockSystemSleep: false,
    closeButtonAction: 'hide',
    confirmOnClose: false,
    language: 'zh-CN',
    aiBaseUrl: 'https://api.openai.com/v1',
    aiModel: '',
    commandApprovalMode: DEFAULT_COMMAND_APPROVAL_MODE,
    commandAllowlist: [],
    batchAiConcurrency: DEFAULT_BATCH_AI_CONCURRENCY,
    mcpClientServers: [],
    transferSizeLimitMB: DEFAULT_TRANSFER_SIZE_LIMIT_MB,
    transferConcurrency: DEFAULT_TRANSFER_CONCURRENCY,
    sessionRecordingEnabled: false,
    sessionLogEnabled: false,
    localShell: defaultLocalShellConfig()
  }
}

/**
 * 迁移外观模式：
 * - 已有 themeMode 直接采用
 * - 旧 followSystemTheme=true → system
 * - 旧 followSystemTheme=false → 按背景色深浅推导 light/dark
 * - 都缺失 → 沿用 fallback
 */
function migrateThemeMode(
  parsed: LegacySettings,
  fallback: { mode: ThemeMode; backgroundColor: string }
): ThemeMode {
  if (
    parsed.themeMode === 'light' ||
    parsed.themeMode === 'dark' ||
    parsed.themeMode === 'system'
  ) {
    return parsed.themeMode
  }
  if (typeof parsed.followSystemTheme === 'boolean') {
    if (parsed.followSystemTheme) return 'system'
    return isDarkColor(parsed.backgroundColor ?? fallback.backgroundColor) ? 'dark' : 'light'
  }
  return fallback.mode
}

export class SettingsStore {
  /** 最近一次读取/写入的快照：供同步读取开关状态的旁路逻辑使用 */
  private cached: Settings | null = null

  constructor(private readonly file: string) {}

  /** 已加载的设置快照；尚未加载时为 null。 */
  current(): Settings | null {
    return this.cached
  }

  async get(): Promise<Settings> {
    try {
      const raw = await fs.readFile(this.file, 'utf8')
      const parsed = JSON.parse(raw) as LegacySettings
      const defaults = defaultSettings()
      const next = {
        ...defaults,
        ...parsed,
        themeMode: migrateThemeMode(parsed, {
          mode: defaults.themeMode,
          backgroundColor: defaults.backgroundColor
        }),
        uiSkin: normalizeUiSkin(parsed.uiSkin),
        transferSizeLimitMB: normalizeTransferSizeLimitMB(
          parsed.transferSizeLimitMB ?? defaults.transferSizeLimitMB
        ),
        transferConcurrency: normalizeTransferConcurrency(
          parsed.transferConcurrency ?? defaults.transferConcurrency
        ),
        mcpConfirmTimeoutMs: normalizeMcpConfirmTimeoutMs(
          parsed.mcpConfirmTimeoutMs ?? defaults.mcpConfirmTimeoutMs
        ),
        commandApprovalMode: normalizeCommandApprovalMode(parsed.commandApprovalMode),
        commandAllowlist: normalizeCommandAllowlist(parsed.commandAllowlist),
        batchAiConcurrency: normalizeBatchAiConcurrency(
          parsed.batchAiConcurrency ?? defaults.batchAiConcurrency
        ),
        mcpClientServers: normalizeMcpClientServers(
          parsed.mcpClientServers ?? defaults.mcpClientServers
        ),
        terminalFontFamily: normalizeTerminalFontFamily(
          parsed.terminalFontFamily ?? defaults.terminalFontFamily
        ),
        terminalFontSize: normalizeTerminalFontSize(
          parsed.terminalFontSize ?? defaults.terminalFontSize
        ),
        terminalLineHeight: normalizeTerminalLineHeight(
          parsed.terminalLineHeight ?? defaults.terminalLineHeight
        ),
        terminalCursorStyle: normalizeTerminalCursorStyle(parsed.terminalCursorStyle),
        terminalCursorBlink:
          typeof parsed.terminalCursorBlink === 'boolean'
            ? parsed.terminalCursorBlink
            : defaults.terminalCursorBlink,
        localShell: normalizeLocalShellConfig(parsed.localShell ?? defaults.localShell)
      } as Settings & { followSystemTheme?: boolean; aiAutoExecute?: boolean }
      delete next.followSystemTheme
      delete next.aiAutoExecute
      this.cached = next
      return next
    } catch (err) {
      if ((err as NodeJS.ErrnoException).code === 'ENOENT') {
        // 首次读取：生成默认配置（含随机 token）并持久化
        const settings = defaultSettings()
        await writeJsonAtomic(this.file, settings)
        this.cached = settings
        return settings
      }
      throw err
    }
  }

  /** patch 不允许修改 token（token 只能通过 regenerateToken 变更）。 */
  async update(patch: Partial<Omit<Settings, 'mcpToken'>>): Promise<Settings> {
    const current = await this.get()
    const next: Settings = { ...current, ...patch, mcpToken: current.mcpToken }
    if (patch.transferSizeLimitMB !== undefined) {
      next.transferSizeLimitMB = normalizeTransferSizeLimitMB(patch.transferSizeLimitMB)
    }
    if (patch.transferConcurrency !== undefined) {
      next.transferConcurrency = normalizeTransferConcurrency(patch.transferConcurrency)
    }
    if (patch.mcpConfirmTimeoutMs !== undefined) {
      next.mcpConfirmTimeoutMs = normalizeMcpConfirmTimeoutMs(patch.mcpConfirmTimeoutMs)
    }
    if (patch.commandApprovalMode !== undefined) {
      next.commandApprovalMode = normalizeCommandApprovalMode(patch.commandApprovalMode)
    }
    if (patch.commandAllowlist !== undefined) {
      next.commandAllowlist = normalizeCommandAllowlist(patch.commandAllowlist)
    }
    if (patch.batchAiConcurrency !== undefined) {
      next.batchAiConcurrency = normalizeBatchAiConcurrency(patch.batchAiConcurrency)
    }
    if (patch.mcpClientServers !== undefined) {
      next.mcpClientServers = normalizeMcpClientServers(patch.mcpClientServers)
    }
    if (patch.uiSkin !== undefined) {
      next.uiSkin = normalizeUiSkin(patch.uiSkin)
    }
    if (patch.terminalFontFamily !== undefined) {
      next.terminalFontFamily = normalizeTerminalFontFamily(patch.terminalFontFamily)
    }
    if (patch.terminalFontSize !== undefined) {
      next.terminalFontSize = normalizeTerminalFontSize(patch.terminalFontSize)
    }
    if (patch.terminalLineHeight !== undefined) {
      next.terminalLineHeight = normalizeTerminalLineHeight(patch.terminalLineHeight)
    }
    if (patch.terminalCursorStyle !== undefined) {
      next.terminalCursorStyle = normalizeTerminalCursorStyle(patch.terminalCursorStyle)
    }
    if (patch.localShell !== undefined) {
      next.localShell = normalizeLocalShellConfig(patch.localShell)
    }
    await writeJsonAtomic(this.file, next)
    this.cached = next
    return next
  }

  /** 从备份文件整体恢复：未知字段丢弃，token 缺失时重新生成。 */
  async replace(raw: unknown): Promise<Settings> {
    if (typeof raw !== 'object' || raw === null) {
      throw new Error('配置文件格式无效')
    }
    const current = await this.get()
    const parsed = raw as LegacySettings
    const next = {
      ...defaultSettings(),
      ...current,
      ...parsed,
      themeMode: migrateThemeMode(parsed, {
        mode: current.themeMode,
        backgroundColor: current.backgroundColor
      }),
      uiSkin: normalizeUiSkin(parsed.uiSkin),
      transferSizeLimitMB: normalizeTransferSizeLimitMB(
        parsed.transferSizeLimitMB ?? current.transferSizeLimitMB
      ),
      transferConcurrency: normalizeTransferConcurrency(
        parsed.transferConcurrency ?? current.transferConcurrency
      ),
      mcpConfirmTimeoutMs: normalizeMcpConfirmTimeoutMs(
        parsed.mcpConfirmTimeoutMs ?? current.mcpConfirmTimeoutMs
      ),
      commandApprovalMode: normalizeCommandApprovalMode(parsed.commandApprovalMode),
      commandAllowlist: normalizeCommandAllowlist(
        parsed.commandAllowlist ?? current.commandAllowlist
      ),
      batchAiConcurrency: normalizeBatchAiConcurrency(
        parsed.batchAiConcurrency ?? current.batchAiConcurrency
      ),
      mcpClientServers: normalizeMcpClientServers(
        parsed.mcpClientServers ?? current.mcpClientServers
      ),
      terminalFontFamily: normalizeTerminalFontFamily(
        parsed.terminalFontFamily ?? current.terminalFontFamily
      ),
      terminalFontSize: normalizeTerminalFontSize(
        parsed.terminalFontSize ?? current.terminalFontSize
      ),
      terminalLineHeight: normalizeTerminalLineHeight(
        parsed.terminalLineHeight ?? current.terminalLineHeight
      ),
      terminalCursorStyle: normalizeTerminalCursorStyle(
        parsed.terminalCursorStyle ?? current.terminalCursorStyle
      ),
      terminalCursorBlink:
        typeof parsed.terminalCursorBlink === 'boolean'
          ? parsed.terminalCursorBlink
          : current.terminalCursorBlink,
      localShell: normalizeLocalShellConfig(parsed.localShell ?? current.localShell),
      mcpToken:
        typeof parsed.mcpToken === 'string' && parsed.mcpToken.length >= 16
          ? parsed.mcpToken
          : current.mcpToken
    } as Settings & { followSystemTheme?: boolean; aiAutoExecute?: boolean }
    delete next.followSystemTheme
    delete next.aiAutoExecute
    await writeJsonAtomic(this.file, next)
    this.cached = next
    return next
  }

  async regenerateToken(): Promise<string> {
    const current = await this.get()
    const next: Settings = { ...current, mcpToken: randomBytes(32).toString('hex') }
    await writeJsonAtomic(this.file, next)
    this.cached = next
    return next.mcpToken
  }
}
