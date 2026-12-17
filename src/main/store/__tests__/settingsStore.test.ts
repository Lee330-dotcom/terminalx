import { describe, it, expect, beforeEach } from 'vitest'
import { promises as fs } from 'fs'
import { tmpdir } from 'os'
import { join } from 'path'
import { SettingsStore } from '../settingsStore'

let dir: string
let store: SettingsStore

beforeEach(async () => {
  dir = await fs.mkdtemp(join(tmpdir(), 'terminalx-settings-'))
  store = new SettingsStore(join(dir, 'settings.json'))
})

describe('SettingsStore', () => {
  it('首次读取返回默认值并生成随机 token', async () => {
    const s1 = await store.get()
    const s2 = await store.get()
    expect(s1.mcpEnabled).toBe(true)
    expect(s1.mcpPort).toBe(8080)
    expect(s1.mcpToken).toMatch(/^[0-9a-f]{64}$/)
    expect(s1.mcpToken).toBe(s2.mcpToken)
    expect(s1.mcpClientServers).toEqual([])
  })

  it('update 修改端口且保留 token', async () => {
    const before = await store.get()
    const after = await store.update({ mcpPort: 9000 })
    expect(after.mcpPort).toBe(9000)
    expect(after.mcpToken).toBe(before.mcpToken)
    // 重新加载（模拟重启）后持久化生效
    const reloaded = new SettingsStore(join(dir, 'settings.json'))
    const s = await reloaded.get()
    expect(s.mcpPort).toBe(9000)
    expect(s.mcpToken).toBe(before.mcpToken)
  })

  it('update 不允许修改 token', async () => {
    const before = await store.get()
    const after = await store.update({ mcpToken: 'hacked' } as never)
    expect(after.mcpToken).toBe(before.mcpToken)
  })

  it('regenerateToken 生成新 token 且旧 token 失效', async () => {
    const before = await store.get()
    const next = await store.regenerateToken()
    expect(next).toMatch(/^[0-9a-f]{64}$/)
    expect(next).not.toBe(before.mcpToken)
    const s = await store.get()
    expect(s.mcpToken).toBe(next)
  })
})

describe('外部 MCP 服务配置', () => {
  const CONFIG = {
    id: 'mcp_1',
    name: '数据库查询',
    enabled: true,
    transport: 'stdio' as const,
    command: 'npx',
    args: ['-y', '@example/mcp-db'],
    cwd: '',
    url: '',
    envKeys: ['DB_PASSWORD'],
    headerKeys: [],
    createdAt: 1000,
    updatedAt: 1000
  }

  it('update 归一化配置并持久化，重启后恢复', async () => {
    const after = await store.update({
      mcpClientServers: [
        CONFIG,
        { id: 'bad id', name: 'x', transport: 'stdio', command: 'a' } as unknown as typeof CONFIG
      ]
    })
    expect(after.mcpClientServers).toHaveLength(1)
    expect(after.mcpClientServers[0]).toMatchObject({
      id: 'mcp_1',
      name: '数据库查询',
      envKeys: ['DB_PASSWORD']
    })
    const reloaded = await new SettingsStore(join(dir, 'settings.json')).get()
    expect(reloaded.mcpClientServers).toHaveLength(1)
    expect(reloaded.mcpClientServers[0].command).toBe('npx')
  })

  it('非法值（非数组）归一化为空列表', async () => {
    await store.update({ mcpClientServers: [CONFIG] })
    const after = await store.update({ mcpClientServers: 'oops' as never })
    expect(after.mcpClientServers).toEqual([])
  })

  it('replace 保留并归一化传入的服务列表', async () => {
    const next = await store.replace({ mcpClientServers: [CONFIG] })
    expect(next.mcpClientServers).toHaveLength(1)
    const raw = JSON.parse(await fs.readFile(join(dir, 'settings.json'), 'utf8')) as {
      mcpClientServers: unknown[]
    }
    expect(raw.mcpClientServers).toHaveLength(1)
  })
})

describe('外观模式迁移', () => {
  const file = (dir: string): string => join(dir, 'settings.json')

  async function writeLegacy(dir: string, data: Record<string, unknown>): Promise<void> {
    await fs.writeFile(file(dir), JSON.stringify(data), 'utf8')
  }

  it('旧 followSystemTheme=true 迁移为 system', async () => {
    const dir = await fs.mkdtemp(join(tmpdir(), 'terminalx-settings-'))
    await writeLegacy(dir, { followSystemTheme: true })
    const s = await new SettingsStore(file(dir)).get()
    expect(s.themeMode).toBe('system')
    expect((s as unknown as Record<string, unknown>).followSystemTheme).toBeUndefined()
  })

  it('旧 followSystemTheme=false 且深色背景迁移为 dark', async () => {
    const dir = await fs.mkdtemp(join(tmpdir(), 'terminalx-settings-'))
    await writeLegacy(dir, { followSystemTheme: false, backgroundColor: '#0d0d0d' })
    const s = await new SettingsStore(file(dir)).get()
    expect(s.themeMode).toBe('dark')
  })

  it('旧 followSystemTheme=false 且浅色背景迁移为 light', async () => {
    const dir = await fs.mkdtemp(join(tmpdir(), 'terminalx-settings-'))
    await writeLegacy(dir, { followSystemTheme: false, backgroundColor: '#f4f5f6' })
    const s = await new SettingsStore(file(dir)).get()
    expect(s.themeMode).toBe('light')
  })

  it('已有 themeMode 直接采用，不被旧字段覆盖', async () => {
    const dir = await fs.mkdtemp(join(tmpdir(), 'terminalx-settings-'))
    await writeLegacy(dir, { themeMode: 'light', followSystemTheme: true })
    const s = await new SettingsStore(file(dir)).get()
    expect(s.themeMode).toBe('light')
  })

  it('两者都缺失时沿用默认 dark', async () => {
    const dir = await fs.mkdtemp(join(tmpdir(), 'terminalx-settings-'))
    await writeLegacy(dir, { mcpPort: 9999 })
    const s = await new SettingsStore(file(dir)).get()
    expect(s.themeMode).toBe('dark')
    expect(s.mcpPort).toBe(9999)
  })

  it('replace 同样执行迁移并写回时清理旧字段', async () => {
    const dir = await fs.mkdtemp(join(tmpdir(), 'terminalx-settings-'))
    await writeLegacy(dir, { followSystemTheme: true })
    const store = new SettingsStore(file(dir))
    const next = await store.replace({ followSystemTheme: true })
    expect(next.themeMode).toBe('system')
    const raw = JSON.parse(await fs.readFile(file(dir), 'utf8')) as Record<string, unknown>
    expect(raw.followSystemTheme).toBeUndefined()
    expect(raw.themeMode).toBe('system')
  })
})

describe('传输并发设置', () => {
  it('默认并发数为 2', async () => {
    const s = await store.get()
    expect(s.transferConcurrency).toBe(2)
  })

  it('update 把并发数钳制到 1–4，非法值回落 2', async () => {
    expect((await store.update({ transferConcurrency: 0 })).transferConcurrency).toBe(1)
    expect((await store.update({ transferConcurrency: 9 })).transferConcurrency).toBe(4)
    expect(
      (await store.update({ transferConcurrency: 'three' as never })).transferConcurrency
    ).toBe(2)
    expect((await store.update({ transferConcurrency: 3.4 })).transferConcurrency).toBe(3)
  })

  it('旧配置缺字段时补默认值并持久化', async () => {
    const legacyDir = await fs.mkdtemp(join(tmpdir(), 'terminalx-settings-'))
    await fs.writeFile(join(legacyDir, 'settings.json'), JSON.stringify({ mcpPort: 9999 }), 'utf8')
    const s = await new SettingsStore(join(legacyDir, 'settings.json')).get()
    expect(s.transferConcurrency).toBe(2)
  })
})

describe('批量运维并发设置', () => {
  it('默认并发数为 5', async () => {
    const s = await store.get()
    expect(s.batchAiConcurrency).toBe(5)
  })

  it('update 把并发数钳制到 1–20，非法值回落 5', async () => {
    expect((await store.update({ batchAiConcurrency: 0 })).batchAiConcurrency).toBe(1)
    expect((await store.update({ batchAiConcurrency: 99 })).batchAiConcurrency).toBe(20)
    expect((await store.update({ batchAiConcurrency: 'many' as never })).batchAiConcurrency).toBe(5)
    expect((await store.update({ batchAiConcurrency: 10.6 })).batchAiConcurrency).toBe(11)
  })

  it('旧配置缺字段时补默认值', async () => {
    const legacyDir = await fs.mkdtemp(join(tmpdir(), 'terminalx-settings-'))
    await fs.writeFile(join(legacyDir, 'settings.json'), JSON.stringify({ mcpPort: 9999 }), 'utf8')
    const s = await new SettingsStore(join(legacyDir, 'settings.json')).get()
    expect(s.batchAiConcurrency).toBe(5)
  })
})

describe('终端外观设置', () => {
  it('默认值：13px / 行高 1.2 / 方块光标 / 闪烁', async () => {
    const s = await store.get()
    expect(s.terminalFontFamily).toBe('')
    expect(s.terminalFontSize).toBe(13)
    expect(s.terminalLineHeight).toBe(1.2)
    expect(s.terminalCursorStyle).toBe('block')
    expect(s.terminalCursorBlink).toBe(true)
  })

  it('旧配置缺少终端字段时补默认值', async () => {
    const legacyDir = await fs.mkdtemp(join(tmpdir(), 'terminalx-settings-'))
    await fs.writeFile(join(legacyDir, 'settings.json'), JSON.stringify({ mcpPort: 9999 }), 'utf8')
    const s = await new SettingsStore(join(legacyDir, 'settings.json')).get()
    expect(s.terminalFontSize).toBe(13)
    expect(s.terminalCursorStyle).toBe('block')
  })

  it('update 对字号 / 行高钳制并回落非法光标样式', async () => {
    const low = await store.update({ terminalFontSize: 5, terminalLineHeight: 0.5 })
    expect(low.terminalFontSize).toBe(10)
    expect(low.terminalLineHeight).toBe(1)
    const high = await store.update({
      terminalFontSize: 99,
      terminalLineHeight: 3,
      terminalCursorStyle: 'beam' as never,
      terminalFontFamily: '  JetBrains Mono  '
    })
    expect(high.terminalFontSize).toBe(24)
    expect(high.terminalLineHeight).toBe(2)
    expect(high.terminalCursorStyle).toBe('block')
    expect(high.terminalFontFamily).toBe('JetBrains Mono')
  })

  it('持久化后重新加载保持终端外观', async () => {
    await store.update({
      terminalFontSize: 16,
      terminalLineHeight: 1.5,
      terminalCursorStyle: 'bar',
      terminalCursorBlink: false
    })
    const reloaded = new SettingsStore(join(dir, 'settings.json'))
    const s = await reloaded.get()
    expect(s.terminalFontSize).toBe(16)
    expect(s.terminalLineHeight).toBe(1.5)
    expect(s.terminalCursorStyle).toBe('bar')
    expect(s.terminalCursorBlink).toBe(false)
  })
})

describe('界面风格设置', () => {
  it('默认风格为经典（default）', async () => {
    const s = await store.get()
    expect(s.uiSkin).toBe('default')
  })

  it.each(['winc', 'termius', 'signal', 'phosphor', 'linear', 'moss', 'noir'] as const)(
    'update 接受 %s 并持久化，重启后恢复',
    async (skin) => {
      expect((await store.update({ uiSkin: skin })).uiSkin).toBe(skin)
      const reloaded = new SettingsStore(join(dir, 'settings.json'))
      expect((await reloaded.get()).uiSkin).toBe(skin)
    }
  )

  it('非法风格值回落到 default', async () => {
    expect((await store.update({ uiSkin: 'neon' as never })).uiSkin).toBe('default')
    const legacyDir = await fs.mkdtemp(join(tmpdir(), 'terminalx-settings-'))
    await fs.writeFile(
      join(legacyDir, 'settings.json'),
      JSON.stringify({ uiSkin: 'unknown' }),
      'utf8'
    )
    const s = await new SettingsStore(join(legacyDir, 'settings.json')).get()
    expect(s.uiSkin).toBe('default')
  })
})
