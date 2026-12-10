import { app, net, shell } from 'electron'
import { createHash } from 'crypto'
import { createWriteStream, promises as fs } from 'fs'
import { spawn, execFile } from 'child_process'
import { once } from 'events'
import { tmpdir } from 'os'
import { basename, join } from 'path'
import { promisify } from 'util'
import {
  UpdateCheckResult,
  UpdateInstallResult,
  UpdateProgressEvent
} from '@shared/types'
import {
  GITHUB_PROXY_PREFIXES,
  ReleaseAsset,
  compareVersions,
  conventionalAssetNames,
  findAppBundle,
  parseReleasesAtom,
  pickAsset,
  proxiedUrl,
  toAssetInfo
} from './versionUtils'

const execFileAsync = promisify(execFile)

/** 更新源：公开仓库无需令牌，未认证限流 60 次/小时，检查更新足够用 */
const UPDATE_REPO = 'Lee330-dotcom/terminalx'
const RELEASES_API = `https://api.github.com/repos/${UPDATE_REPO}/releases/latest`
const RELEASES_ATOM = `https://github.com/${UPDATE_REPO}/releases.atom`
const RELEASE_DOWNLOAD = `https://github.com/${UPDATE_REPO}/releases/download`

/** 检查与下载的容忍时间：连接/首包超时、下载停滞判定 */
const CHECK_TIMEOUT_MS = 10_000
const DOWNLOAD_RESPONSE_TIMEOUT_MS = 15_000
const DOWNLOAD_STALL_TIMEOUT_MS = 30_000

type FeedChannel = 'github-api' | 'github-atom'

interface GitHubRelease {
  tag_name?: string
  name?: string
  body?: string | null
  published_at?: string
  assets?: ReleaseAsset[]
}

interface DownloadAttempt {
  url: string
  viaProxy: boolean
}

/**
 * 软件更新服务。检查与下载都按「无感回退链」工作：
 * 1. GitHub API 直连（含系统代理）；
 * 2. releases.atom（github.com 主域名、无 API 限流）；
 * 3. 公共加速通道（内置前缀，对 atom 与安装包下载均适用）。
 * 下载逐通道重试，sha256 已知时任何通道都会校验；全部失败时抛错，
 * 由渲染层提供「打开下载页 / 选择本地安装包」兜底。
 * 安装按平台处理：macOS 挂载 dmg 替换 .app 后重启；Windows 拉起 NSIS。
 */
export class UpdateService {
  private lastCheck: UpdateCheckResult | null = null
  private lastChannel: FeedChannel = 'github-api'
  /** atom 渠道的资产命名约定（拿不到资产列表，只能按 tag 推测） */
  private atomMeta: { tag: string; assetNames: string[] } | null = null
  private downloaded: { version: string; filePath: string } | null = null
  private downloading = false

  constructor(private readonly emitProgress: (ev: UpdateProgressEvent) => void) {}

  async check(): Promise<UpdateCheckResult> {
    const problems: string[] = []

    try {
      const result = await this.checkGitHubApi()
      this.commitCheck(result, 'github-api', null)
      return result
    } catch (err) {
      problems.push(`GitHub API：${(err as Error).message}`)
    }

    try {
      const atom = await this.checkAtomChain()
      this.commitCheck(atom.result, 'github-atom', atom.meta)
      return atom.result
    } catch (err) {
      problems.push(`备用通道：${(err as Error).message}`)
    }

    throw new Error(problems.join('；'))
  }

  private commitCheck(
    result: UpdateCheckResult,
    channel: FeedChannel,
    atomMeta: { tag: string; assetNames: string[] } | null
  ): void {
    if (this.lastCheck?.latestVersion !== result.latestVersion) {
      this.downloaded = null
    }
    this.lastCheck = result
    this.lastChannel = channel
    this.atomMeta = atomMeta
  }

  private async checkGitHubApi(): Promise<UpdateCheckResult> {
    const res = await this.fetchWithTimeout(
      RELEASES_API,
      {
        headers: {
          Accept: 'application/vnd.github+json',
          'User-Agent': 'terminalX-updater'
        }
      },
      CHECK_TIMEOUT_MS
    )
    if (res.status === 403) {
      throw new Error('接口访问受限')
    }
    if (!res.ok) {
      throw new Error(`HTTP ${res.status}`)
    }
    const release = (await res.json()) as GitHubRelease
    const latestRaw = release.tag_name ?? release.name ?? ''
    const asset = pickAsset(release.assets ?? [], process.platform, process.arch)
    return {
      currentVersion: app.getVersion(),
      latestVersion: latestRaw.replace(/^v/i, ''),
      hasUpdate: Boolean(latestRaw) && compareVersions(latestRaw, app.getVersion()) > 0,
      releasedAt: release.published_at,
      releaseNotes: (release.body ?? '').slice(0, 8000) || undefined,
      asset: asset ? toAssetInfo(asset) : undefined
    }
  }

  /** atom 通道：先直连，失败后并行尝试各加速前缀，取最先成功者。 */
  private async checkAtomChain(): Promise<{
    result: UpdateCheckResult
    meta: { tag: string; assetNames: string[] }
  }> {
    try {
      return await this.tryAtom(null)
    } catch {
      const attempts = GITHUB_PROXY_PREFIXES.map((prefix) => this.tryAtom(prefix))
      try {
        return await Promise.any(attempts)
      } catch {
        throw new Error('releases.atom 与加速通道均不可达')
      }
    }
  }

  private async tryAtom(proxyPrefix: string | null): Promise<{
    result: UpdateCheckResult
    meta: { tag: string; assetNames: string[] }
  }> {
    const url = proxyPrefix ? proxiedUrl(proxyPrefix, RELEASES_ATOM) : RELEASES_ATOM
    const res = await this.fetchWithTimeout(
      url,
      { headers: { 'User-Agent': 'terminalX-updater' } },
      CHECK_TIMEOUT_MS
    )
    if (!res.ok) {
      throw new Error(`atom HTTP ${res.status}`)
    }
    const parsed = parseReleasesAtom(await res.text())
    if (!parsed) {
      throw new Error('atom 解析失败')
    }
    const tag = parsed.version
    const assetNames = conventionalAssetNames(tag, process.platform, process.arch)
    const asset = assetNames[0]
      ? {
          name: assetNames[0],
          size: 0,
          url: `${RELEASE_DOWNLOAD}/${tag}/${assetNames[0]}`
        }
      : undefined
    return {
      result: {
        currentVersion: app.getVersion(),
        latestVersion: tag.replace(/^v/i, ''),
        hasUpdate: compareVersions(tag, app.getVersion()) > 0,
        releasedAt: parsed.releasedAt,
        releaseNotes: parsed.releaseNotes?.slice(0, 8000),
        asset
      },
      meta: { tag, assetNames }
    }
  }

  async download(): Promise<{ filePath: string }> {
    const info = this.lastCheck
    if (!info?.hasUpdate || !info.asset) {
      throw new Error('没有可下载的更新，请先检查更新')
    }
    if (this.downloading) {
      throw new Error('更新包正在下载中')
    }
    if (this.downloaded?.version === info.latestVersion) {
      return { filePath: this.downloaded.filePath }
    }

    const attempts = this.buildDownloadAttempts(info)
    if (attempts.length === 0) {
      throw new Error('更新包地址不在受信范围内')
    }
    this.downloading = true
    try {
      let lastError: Error | null = null
      for (const attempt of attempts) {
        try {
          const filePath = await this.streamDownload(
            attempt.url,
            info.asset.sha256,
            info.asset.size,
            basename(info.asset.name)
          )
          this.downloaded = { version: info.latestVersion, filePath }
          return { filePath }
        } catch (err) {
          lastError = err as Error
        }
      }
      const via = attempts.some((a) => a.viaProxy) ? '直连与加速通道均不可用' : '下载失败'
      throw new Error(`${via}：${lastError?.message ?? '未知错误'}`)
    } finally {
      this.downloading = false
    }
  }

  /** 组装下载尝试序列：按资产名（atom 可能有多个候选）× 通道（直连→加速前缀）。 */
  private buildDownloadAttempts(info: UpdateCheckResult): DownloadAttempt[] {
    const asset = info.asset!
    const attempts: DownloadAttempt[] = []
    const baseUrls =
      this.lastChannel === 'github-atom' && this.atomMeta
        ? this.atomMeta.assetNames.map((name) => `${RELEASE_DOWNLOAD}/${this.atomMeta!.tag}/${name}`)
        : [asset.url]
    for (const base of baseUrls) {
      if (!base.startsWith('https://github.com/')) continue
      attempts.push({ url: base, viaProxy: false })
      for (const prefix of GITHUB_PROXY_PREFIXES) {
        attempts.push({ url: proxiedUrl(prefix, base), viaProxy: true })
      }
    }
    return attempts
  }

  /** 流式下载单个地址：首包超时 + 停滞超时，成功后校验大小与 sha256。 */
  private async streamDownload(
    url: string,
    sha256: string | undefined,
    sizeHint: number,
    fileName: string
  ): Promise<string> {
    const dir = await fs.mkdtemp(join(tmpdir(), 'terminalx-update-'))
    const filePath = join(dir, fileName)
    const controller = new AbortController()
    const connectTimer = setTimeout(() => controller.abort(), DOWNLOAD_RESPONSE_TIMEOUT_MS)
    let stallTimer: NodeJS.Timeout | undefined
    let file: ReturnType<typeof createWriteStream> | null = null
    try {
      const res = await net.fetch(url, { signal: controller.signal })
      clearTimeout(connectTimer)
      if (!res.ok || !res.body) {
        throw new Error(`HTTP ${res.status}`)
      }
      const total = sizeHint || Number(res.headers.get('content-length')) || 0
      const hash = createHash('sha256')
      file = createWriteStream(filePath)
      const reader = res.body.getReader()
      let transferred = 0
      let lastPercent = -1
      let lastEmit = 0
      const bumpStall = (): void => {
        if (stallTimer) clearTimeout(stallTimer)
        stallTimer = setTimeout(() => controller.abort(), DOWNLOAD_STALL_TIMEOUT_MS)
      }
      bumpStall()

      for (;;) {
        const { done, value } = await reader.read()
        if (done) break
        if (!value) continue
        bumpStall()
        transferred += value.byteLength
        hash.update(value)
        if (!file.write(value)) await once(file, 'drain')
        const percent = total > 0 ? Math.min(100, Math.floor((transferred / total) * 100)) : 0
        const now = Date.now()
        if (percent !== lastPercent && (now - lastEmit >= 250 || percent === 100)) {
          lastPercent = percent
          lastEmit = now
          this.emitProgress({ transferred, total, percent })
        }
      }
      await new Promise<void>((resolve, reject) => {
        file!.end(() => resolve())
        file!.on('error', reject)
      })
      if (total > 0 && transferred !== total) {
        throw new Error('下载不完整')
      }
      if (sha256 && hash.digest('hex') !== sha256) {
        throw new Error('sha256 校验失败')
      }
      this.emitProgress({ transferred, total: transferred, percent: 100 })
      return filePath
    } catch (err) {
      file?.destroy()
      await fs.rm(dir, { recursive: true, force: true }).catch(() => {})
      if ((err as Error).name === 'AbortError') {
        throw new Error('连接超时')
      }
      throw err
    } finally {
      clearTimeout(connectTimer)
      if (stallTimer) clearTimeout(stallTimer)
    }
  }

  private async fetchWithTimeout(
    url: string,
    init: RequestInit,
    timeoutMs: number
  ): Promise<Response> {
    const controller = new AbortController()
    const timer = setTimeout(() => controller.abort(), timeoutMs)
    try {
      return await net.fetch(url, { ...init, signal: controller.signal })
    } catch (err) {
      if ((err as Error).name === 'AbortError') {
        throw new Error('连接超时')
      }
      throw err
    } finally {
      clearTimeout(timer)
    }
  }

  /** 安装更新；filePath 为手动选择的本地安装包（离线更新）。 */
  async install(filePath?: string): Promise<UpdateInstallResult> {
    if (filePath) {
      const problem = await this.validateLocalInstaller(filePath)
      if (problem) return { ok: false, error: problem }
    }
    const target = filePath ?? this.downloaded?.filePath
    if (!target) {
      return { ok: false, error: '尚未下载更新包' }
    }
    if (!app.isPackaged) {
      return { ok: false, error: '开发模式下不支持自动安装更新' }
    }
    if (process.platform === 'darwin') {
      return this.installMac(target)
    }
    if (process.platform === 'win32') {
      spawn(target, [], { detached: true, stdio: 'ignore' }).unref()
      setTimeout(() => app.quit(), 300)
      return { ok: true }
    }
    return { ok: false, error: '当前平台暂不支持自动安装更新' }
  }

  /** 手动安装包校验：必须存在且后缀与平台匹配。 */
  private async validateLocalInstaller(filePath: string): Promise<string | null> {
    const ext = process.platform === 'darwin' ? '.dmg' : process.platform === 'win32' ? '.exe' : null
    if (!ext || !filePath.toLowerCase().endsWith(ext)) {
      return `请选择 ${ext ?? '受支持'} 格式的安装包`
    }
    try {
      const stat = await fs.stat(filePath)
      if (!stat.isFile()) return '所选路径不是文件'
    } catch {
      return '安装包不存在或无法访问'
    }
    return null
  }

  /** macOS：挂载 dmg，替换当前 .app 后重启；无权限时回退为打开安装包。 */
  private async installMac(dmgPath: string): Promise<UpdateInstallResult> {
    const bundlePath = findAppBundle(app.getPath('exe'))
    if (!bundlePath || bundlePath.startsWith('/Volumes/')) {
      await shell.openPath(dmgPath)
      return { ok: false, manualOpened: true, error: '请把新版本拖入「应用程序」覆盖安装' }
    }
    const mount = await fs.mkdtemp(join(tmpdir(), 'terminalx-mnt-'))
    let attached = false
    try {
      await execFileAsync('hdiutil', [
        'attach',
        '-nobrowse',
        '-noverify',
        '-quiet',
        '-mountpoint',
        mount,
        dmgPath
      ])
      attached = true
      const entries = await fs.readdir(mount)
      const appName = entries.find((n) => n.endsWith('.app'))
      if (!appName) {
        await shell.openPath(dmgPath)
        return { ok: false, manualOpened: true, error: '安装包内未找到应用，已为你打开安装包' }
      }
      const stageDir = await fs.mkdtemp(join(tmpdir(), 'terminalx-stage-'))
      const stageApp = join(stageDir, appName)
      await execFileAsync('ditto', [join(mount, appName), stageApp])
      await execFileAsync('xattr', ['-dr', 'com.apple.quarantine', stageApp]).catch(() => {})

      const backup = `${bundlePath}.old-${Date.now()}`
      try {
        await fs.rename(bundlePath, backup)
      } catch {
        await shell.openPath(dmgPath)
        return { ok: false, manualOpened: true, error: '没有安装目录的写入权限，已为你打开安装包' }
      }
      try {
        await execFileAsync('ditto', [stageApp, bundlePath])
      } catch {
        await fs.rename(backup, bundlePath).catch(() => {})
        await shell.openPath(dmgPath)
        return { ok: false, manualOpened: true, error: '替换应用失败，已为你打开安装包' }
      }
      await fs.rm(backup, { recursive: true, force: true }).catch(() => {})
      await fs.rm(stageDir, { recursive: true, force: true }).catch(() => {})

      // 等旧进程退出后再拉起新版本
      spawn('/bin/sh', ['-c', `sleep 1; open "${bundlePath}"`], {
        detached: true,
        stdio: 'ignore'
      }).unref()
      setTimeout(() => app.quit(), 300)
      return { ok: true }
    } finally {
      if (attached) {
        await execFileAsync('hdiutil', ['detach', mount, '-quiet']).catch(() => {})
      }
      await fs.rm(mount, { recursive: true, force: true }).catch(() => {})
    }
  }
}
