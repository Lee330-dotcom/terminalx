import { existsSync, readFileSync } from 'fs'
import { basename } from 'path'
import { LocalShellCandidate } from '@shared/types'

/** 探测用的可注入依赖，便于单测覆盖三平台。 */
export interface ShellDiscoveryOptions {
  platform?: NodeJS.Platform
  env?: NodeJS.ProcessEnv
  /** 判断路径是否存在，默认用 fs.existsSync */
  exists?: (path: string) => boolean
  /** 读取文本文件，默认用 fs.readFileSync */
  readText?: (path: string) => string | null
}

const MAC_LINUX_FALLBACKS = ['/bin/zsh', '/bin/bash', '/bin/sh']

/** Windows 上常见的 PowerShell / Git Bash 安装位置。 */
function windowsCandidates(env: NodeJS.ProcessEnv): string[] {
  const systemRoot = env.SystemRoot ?? env.SYSTEMROOT ?? 'C:\\Windows'
  const programFiles = env.ProgramFiles ?? env.PROGRAMFILES ?? 'C:\\Program Files'
  const programFilesX86 =
    env['ProgramFiles(x86)'] ?? env['PROGRAMFILES(X86)'] ?? 'C:\\Program Files (x86)'
  const localAppData = env.LOCALAPPDATA ?? 'C:\\Users\\Default\\AppData\\Local'
  return [
    env.ComSpec ?? env.COMSPEC ?? 'cmd.exe',
    `${systemRoot}\\System32\\WindowsPowerShell\\v1.0\\powershell.exe`,
    `${programFiles}\\PowerShell\\7\\pwsh.exe`,
    `${programFilesX86}\\PowerShell\\7\\pwsh.exe`,
    `${programFiles}\\Git\\bin\\bash.exe`,
    `${programFilesX86}\\Git\\bin\\bash.exe`,
    `${localAppData}\\Programs\\Git\\bin\\bash.exe`
  ]
}

/**
 * 探测本机可用的 shell。
 *
 * - macOS / Linux：`$SHELL` → `/etc/shells` 中的条目 → `/bin/zsh`、`/bin/bash` 等兜底
 * - Windows：cmd.exe → PowerShell → Git Bash（按常见安装路径探测）
 */
export function detectShells(options: ShellDiscoveryOptions = {}): LocalShellCandidate[] {
  const platform = options.platform ?? process.platform
  const env = options.env ?? process.env
  const exists = options.exists ?? ((p: string) => existsSync(p))
  const readText =
    options.readText ??
    ((p: string): string | null => {
      try {
        return readFileSync(p, 'utf8')
      } catch {
        return null
      }
    })

  const result: LocalShellCandidate[] = []
  const seen = new Set<string>()
  const push = (path: string, source: LocalShellCandidate['source']): void => {
    const trimmed = path.trim()
    if (!trimmed) return
    if (seen.has(trimmed)) return
    seen.add(trimmed)
    result.push({ path: trimmed, label: basename(trimmed) || trimmed, source })
  }

  if (platform === 'win32') {
    for (const path of windowsCandidates(env)) {
      // cmd.exe 允许只写名字（走 PATH 查找），其余必须是存在的绝对路径
      if (path.includes('\\') && !exists(path)) continue
      push(path, 'windows')
    }
    return result
  }

  if (env.SHELL) push(env.SHELL, 'env')

  const shellsFile = readText('/etc/shells')
  if (shellsFile) {
    for (const line of shellsFile.split('\n')) {
      const entry = line.trim()
      if (!entry || entry.startsWith('#')) continue
      if (!exists(entry)) continue
      push(entry, 'shells-file')
    }
  }

  for (const fallback of MAC_LINUX_FALLBACKS) {
    if (exists(fallback)) push(fallback, 'system')
  }

  return result
}

/**
 * 选出默认 shell：配置优先 → 探测列表第一个 → 平台兜底。
 * 兜底路径不保证存在，真正 spawn 失败时由调用方给出可读错误。
 */
export function resolveDefaultShell(
  configured: string,
  candidates: LocalShellCandidate[],
  platform: NodeJS.Platform = process.platform
): string {
  const trimmed = configured.trim()
  if (trimmed) return trimmed
  const first = candidates[0]?.path
  if (first) return first
  if (platform === 'win32') return 'cmd.exe'
  return '/bin/zsh'
}
