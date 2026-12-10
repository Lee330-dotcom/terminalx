import { describe, it, expect } from 'vitest'
import {
  ReleaseAsset,
  compareVersions,
  conventionalAssetNames,
  findAppBundle,
  parseDigest,
  parseReleasesAtom,
  parseVersion,
  pickAsset,
  proxiedUrl,
  toAssetInfo
} from '../versionUtils'

function asset(name: string, digest?: string | null): ReleaseAsset {
  return {
    name,
    size: 1024,
    browser_download_url: `https://github.com/x/y/releases/download/v1/${name}`,
    digest
  }
}

describe('parseVersion', () => {
  it('解析带 v 前缀的版本', () => {
    expect(parseVersion('v1.2.3')).toEqual({ core: [1, 2, 3], pre: null })
  })

  it('补齐缺失的段位', () => {
    expect(parseVersion('1.2')).toEqual({ core: [1, 2, 0], pre: null })
  })

  it('识别预发布标记', () => {
    expect(parseVersion('2.0.0-beta.1')).toEqual({ core: [2, 0, 0], pre: 'beta.1' })
  })
})

describe('compareVersions', () => {
  it('主版本更高为大', () => {
    expect(compareVersions('v1.10.0', '1.9.9')).toBe(1)
    expect(compareVersions('1.0.0', '1.0.1')).toBe(-1)
  })

  it('相等返回 0', () => {
    expect(compareVersions('v1.1.0', '1.1.0')).toBe(0)
  })

  it('预发布低于同号正式版', () => {
    expect(compareVersions('1.0.0-beta.1', '1.0.0')).toBe(-1)
    expect(compareVersions('1.0.0', '1.0.0-rc.1')).toBe(1)
  })

  it('预发布之间按字符串比较', () => {
    expect(compareVersions('1.0.0-alpha', '1.0.0-beta')).toBe(-1)
  })
})

describe('pickAsset', () => {
  const assets = [
    asset('terminalx-1.0.0.dmg'),
    asset('terminalx-1.0.0-arm64.dmg'),
    asset('terminalX.Setup.1.0.0.exe'),
    asset('terminalx-1.0.0.exe'),
    asset('source.zip')
  ]

  it('macOS 选 dmg 且优先 arm64', () => {
    expect(pickAsset(assets, 'darwin', 'arm64')?.name).toBe('terminalx-1.0.0-arm64.dmg')
    expect(pickAsset(assets, 'darwin', 'x64')?.name).toBe('terminalx-1.0.0.dmg')
  })

  it('Windows 优先 Setup 安装器', () => {
    expect(pickAsset(assets, 'win32', 'x64')?.name).toBe('terminalX.Setup.1.0.0.exe')
  })

  it('架构不匹配时优先无架构标记的通用包', () => {
    const only = [asset('app-intel.dmg'), asset('other.dmg')]
    expect(pickAsset(only, 'darwin', 'arm64')?.name).toBe('other.dmg')
  })

  it('都没有通用包时退回第一个候选', () => {
    const only = [asset('a-intel.dmg'), asset('b-intel.dmg')]
    expect(pickAsset(only, 'darwin', 'arm64')?.name).toBe('a-intel.dmg')
  })

  it('无匹配资产或不支持的平台返回 null', () => {
    expect(pickAsset([asset('source.zip')], 'darwin', 'arm64')).toBeNull()
    expect(pickAsset(assets, 'linux', 'x64')).toBeNull()
  })
})

describe('parseDigest / toAssetInfo', () => {
  const hex = 'a'.repeat(64)

  it('提取 sha256 十六进制', () => {
    expect(parseDigest(`sha256:${hex.toUpperCase()}`)).toBe(hex)
    expect(parseDigest('sha512:abcd')).toBeUndefined()
    expect(parseDigest(null)).toBeUndefined()
  })

  it('映射为渲染层资产信息', () => {
    const info = toAssetInfo(asset('a.dmg', `sha256:${hex}`))
    expect(info).toEqual({
      name: 'a.dmg',
      size: 1024,
      url: 'https://github.com/x/y/releases/download/v1/a.dmg',
      sha256: hex
    })
  })
})

describe('findAppBundle', () => {
  it('从可执行路径回溯到 .app 包', () => {
    expect(
      findAppBundle('/Applications/terminalX.app/Contents/MacOS/terminalX')
    ).toBe('/Applications/terminalX.app')
  })

  it('路径中没有 .app 时返回 null', () => {
    expect(findAppBundle('/usr/local/bin/electron')).toBeNull()
  })
})

describe('proxiedUrl', () => {
  it('拼接加速前缀并兼容带/不带尾部斜杠', () => {
    expect(proxiedUrl('https://ghfast.top/', 'https://github.com/a/b')).toBe(
      'https://ghfast.top/https://github.com/a/b'
    )
    expect(proxiedUrl('https://ghfast.top', 'https://github.com/a/b')).toBe(
      'https://ghfast.top/https://github.com/a/b'
    )
  })
})

describe('parseReleasesAtom', () => {
  const atom = `<?xml version="1.0" encoding="UTF-8"?>
<feed xmlns="http://www.w3.org/2005/Atom">
  <title>Release notes from terminalx</title>
  <entry>
    <id>tag:github.com,2008:Repository/1/v1.2.0</id>
    <updated>2026-12-08T03:00:00Z</updated>
    <title>v1.2.0</title>
    <content type="html">&lt;h2&gt;新功能&lt;/h2&gt;&lt;ul&gt;&lt;li&gt;自动回退加速通道&lt;/li&gt;&lt;li&gt;手动离线安装&lt;/li&gt;&lt;/ul&gt;</content>
  </entry>
  <entry>
    <title>v1.1.0</title>
  </entry>
</feed>`

  it('取最新一条并转纯文本', () => {
    expect(parseReleasesAtom(atom)).toEqual({
      version: 'v1.2.0',
      releasedAt: '2026-12-08T03:00:00Z',
      releaseNotes: '新功能\n自动回退加速通道\n手动离线安装'
    })
  })

  it('标题带产品名时提取版本号', () => {
    const xml = `<feed><entry><title>terminalX v1.3.1</title></entry></feed>`
    expect(parseReleasesAtom(xml)?.version).toBe('v1.3.1')
    const noV = `<feed><entry><title>terminalX 1.3.1-beta.2</title></entry></feed>`
    expect(parseReleasesAtom(noV)?.version).toBe('1.3.1-beta.2')
  })

  it('无 entry 或 title 返回 null', () => {
    expect(parseReleasesAtom('<feed></feed>')).toBeNull()
    expect(parseReleasesAtom('<feed><entry><id>x</id></entry></feed>')).toBeNull()
  })
})

describe('conventionalAssetNames', () => {
  it('macOS arm64 先具体后通用', () => {
    expect(conventionalAssetNames('v1.2.0', 'darwin', 'arm64')).toEqual([
      'terminalx-1.2.0-arm64.dmg',
      'terminalx-1.2.0.dmg'
    ])
  })

  it('macOS x64 通用优先', () => {
    expect(conventionalAssetNames('v1.2.0', 'darwin', 'x64')[0]).toBe('terminalx-1.2.0.dmg')
  })

  it('Windows 与不支持的平台', () => {
    expect(conventionalAssetNames('1.2.0', 'win32', 'x64')).toEqual([
      'terminalX.Setup.1.2.0.exe',
      'terminalX Setup 1.2.0.exe'
    ])
    expect(conventionalAssetNames('1.2.0', 'linux', 'x64')).toEqual([])
  })
})
