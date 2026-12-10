import { dirname } from 'path'
import { UpdateAssetInfo } from '@shared/types'

/** GitHub Release 资产的最小字段集 */
export interface ReleaseAsset {
  name: string
  size: number
  browser_download_url: string
  digest?: string | null
}

/** 解析版本号：v1.2.3 / 1.2.3-beta.1 → 主版本数字段与预发布标记。 */
export function parseVersion(version: string): { core: number[]; pre: string | null } {
  const clean = version.trim().replace(/^v/i, '')
  const [corePart, ...rest] = clean.split('-')
  const core = corePart.split('.').map((seg) => {
    const n = parseInt(seg, 10)
    return Number.isFinite(n) ? n : 0
  })
  while (core.length < 3) core.push(0)
  return { core, pre: rest.length > 0 ? rest.join('-') : null }
}

/** 比较版本：a>b 返回 1，a<b 返回 -1，相等返回 0。预发布版本低于同号正式版。 */
export function compareVersions(a: string, b: string): number {
  const va = parseVersion(a)
  const vb = parseVersion(b)
  for (let i = 0; i < Math.max(va.core.length, vb.core.length); i++) {
    const diff = (va.core[i] ?? 0) - (vb.core[i] ?? 0)
    if (diff !== 0) return diff > 0 ? 1 : -1
  }
  if (va.pre === vb.pre) return 0
  if (va.pre === null) return 1
  if (vb.pre === null) return -1
  return va.pre > vb.pre ? 1 : -1
}

/**
 * 按平台与架构挑选安装包：
 * - macOS 选 .dmg，Windows 选 .exe（优先 Setup 安装器）
 * - 多架构资产时优先匹配当前 arch；无匹配时优先无架构标记的通用包，最后退回第一个候选
 */
export function pickAsset(
  assets: ReleaseAsset[],
  platform: NodeJS.Platform,
  arch: string
): ReleaseAsset | null {
  const suffix = platform === 'darwin' ? '.dmg' : platform === 'win32' ? '.exe' : null
  if (!suffix) return null
  const candidates = assets.filter((a) => a.name.toLowerCase().endsWith(suffix))
  if (candidates.length === 0) return null
  if (platform === 'win32') {
    return candidates.find((a) => a.name.toLowerCase().includes('setup')) ?? candidates[0]
  }
  const allArchTokens = ['arm64', 'aarch64', 'x64', 'x86_64', 'intel']
  const archTokens = arch === 'arm64' ? ['arm64', 'aarch64'] : ['x64', 'x86_64', 'intel']
  const byArch = candidates.find((a) =>
    archTokens.some((t) => a.name.toLowerCase().includes(t))
  )
  if (byArch) return byArch
  const generic = candidates.find(
    (a) => !allArchTokens.some((t) => a.name.toLowerCase().includes(t))
  )
  return generic ?? candidates[0]
}

/** GitHub 的 digest 形如 "sha256:abc..."，取出十六进制部分。 */
export function parseDigest(digest: string | null | undefined): string | undefined {
  if (!digest) return undefined
  const match = /^sha256:([0-9a-f]{64})$/i.exec(digest.trim())
  return match ? match[1].toLowerCase() : undefined
}

/** Release 资产 → 渲染层安全子集。 */
export function toAssetInfo(asset: ReleaseAsset): UpdateAssetInfo {
  return {
    name: asset.name,
    size: asset.size,
    url: asset.browser_download_url,
    sha256: parseDigest(asset.digest)
  }
}

/** 定位当前运行路径所在的 .app 包；路径不含 .app 时返回 null。 */
export function findAppBundle(exePath: string): string | null {
  let p = exePath
  while (p && p !== '/' && !p.endsWith('.app')) p = dirname(p)
  return p.endsWith('.app') ? p : null
}

/**
 * GitHub 公共加速通道：直连不可达时按顺序尝试（下载与 atom 检查均可套前缀）。
 * 公共代理随时可能失效（2026-12 实测：gh-proxy.com 全通；ddlc/ghproxy.net 下载可用；
 * ghfast 部分地区直连不稳），失效时在此增删即可。
 */
export const GITHUB_PROXY_PREFIXES = [
  'https://gh-proxy.com/',
  'https://gh.ddlc.top/',
  'https://ghproxy.net/',
  'https://ghfast.top/'
]

/** 把 GitHub 原始地址套上加速前缀。 */
export function proxiedUrl(prefix: string, url: string): string {
  return `${prefix.replace(/\/+$/, '')}/${url}`
}

function decodeXmlEntities(text: string): string {
  return text
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/&#x27;/gi, "'")
    .replace(/&nbsp;/g, ' ')
    .replace(/&amp;/g, '&')
}

/** atom 的 content 是渲染后的 HTML，粗略转回纯文本（保留换行）。 */
function htmlToText(html: string): string {
  return decodeXmlEntities(html)
    .replace(/<br\s*\/?>/gi, '\n')
    .replace(/<\/(p|li|div|h[1-6])>/gi, '\n')
    .replace(/<[^>]+>/g, '')
    .replace(/\n{3,}/g, '\n\n')
    .trim()
}

/**
 * 解析 releases.atom 的最新一条记录。
 * atom 走 github.com 主域名、无 API 限流，适合 api.github.com 不可用/被限流时兜底。
 * 注意 GitHub 的 entry 标题形如「terminalX v1.0.0」，需从中提取版本号。
 */
export function parseReleasesAtom(
  xml: string
): { version: string; releasedAt?: string; releaseNotes?: string } | null {
  const entry = /<entry>([\s\S]*?)<\/entry>/.exec(xml)?.[1]
  if (!entry) return null
  const title = /<title>([\s\S]*?)<\/title>/.exec(entry)?.[1]?.trim()
  if (!title) return null
  const titleText = decodeXmlEntities(title)
  const versionMatch = /v?\d+\.\d+\.\d+(?:[-.][0-9A-Za-z.-]+)?/.exec(titleText)
  if (!versionMatch) return null
  const updated = /<updated>([\s\S]*?)<\/updated>/.exec(entry)?.[1]?.trim()
  const content = /<content[^>]*>([\s\S]*?)<\/content>/.exec(entry)?.[1]
  const notes = content ? htmlToText(content) : undefined
  return {
    version: versionMatch[0],
    releasedAt: updated,
    releaseNotes: notes || undefined
  }
}

/**
 * atom 渠道拿不到资产列表，按 electron-builder 的命名约定推测安装包名。
 * 顺序即下载尝试顺序（更具体的在前）。
 */
export function conventionalAssetNames(
  version: string,
  platform: NodeJS.Platform,
  arch: string
): string[] {
  const v = version.replace(/^v/i, '')
  if (platform === 'darwin') {
    return arch === 'arm64'
      ? [`terminalx-${v}-arm64.dmg`, `terminalx-${v}.dmg`]
      : [`terminalx-${v}.dmg`, `terminalx-${v}-x64.dmg`]
  }
  if (platform === 'win32') {
    return [`terminalX.Setup.${v}.exe`, `terminalX Setup ${v}.exe`]
  }
  return []
}
