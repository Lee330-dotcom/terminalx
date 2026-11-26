import { describe, it, expect } from 'vitest'
import { detectShells, resolveDefaultShell } from '../shellDiscovery'

describe('detectShells', () => {
  it('macOS 优先使用 $SHELL，并按顺序补齐 /etc/shells 与系统兜底', () => {
    const result = detectShells({
      platform: 'darwin',
      env: { SHELL: '/bin/zsh' },
      exists: (p) => p === '/bin/zsh' || p === '/bin/bash' || p === '/etc/shells',
      readText: (p) => (p === '/etc/shells' ? '# comment\n/bin/bash\n/bin/fish\n' : null)
    })
    const paths = result.map((c) => c.path)
    expect(paths[0]).toBe('/bin/zsh')
    expect(paths).toContain('/bin/bash')
    // /bin/fish 在 /etc/shells 里但文件不存在，必须被跳过
    expect(paths).not.toContain('/bin/fish')
    expect(result[0].source).toBe('env')
  })

  it('忽略 /etc/shells 中的注释与空行', () => {
    const result = detectShells({
      platform: 'linux',
      env: {},
      exists: (p) => p === '/bin/sh',
      readText: (p) => (p === '/etc/shells' ? '\n# c\n/bin/sh\n\n' : null)
    })
    expect(result.map((c) => c.path)).toEqual(['/bin/sh'])
  })

  it('去重：同一路径只出现一次', () => {
    const result = detectShells({
      platform: 'linux',
      env: { SHELL: '/bin/bash' },
      exists: () => true,
      readText: (p) => (p === '/etc/shells' ? '/bin/bash\n/bin/bash\n' : null)
    })
    const paths = result.map((c) => c.path)
    expect(paths.filter((p) => p === '/bin/bash')).toHaveLength(1)
  })

  it('Windows 下按常见安装路径探测 PowerShell 与 Git Bash', () => {
    const result = detectShells({
      platform: 'win32',
      env: {
        SystemRoot: 'C:\\Windows',
        ProgramFiles: 'C:\\Program Files',
        'ProgramFiles(x86)': 'C:\\Program Files (x86)'
      },
      exists: (p) => p === 'C:\\Program Files\\Git\\bin\\bash.exe',
      readText: () => null
    })
    const paths = result.map((c) => c.path)
    expect(paths).toContain('cmd.exe')
    expect(paths).toContain('C:\\Program Files\\Git\\bin\\bash.exe')
    // 不存在的路径不能进入候选
    expect(paths).not.toContain('C:\\Program Files\\PowerShell\\7\\pwsh.exe')
  })

  it('读不到 /etc/shells 时仍能给出系统兜底候选', () => {
    const result = detectShells({
      platform: 'linux',
      env: {},
      exists: (p) => p === '/bin/sh',
      readText: () => null
    })
    expect(result.map((c) => c.path)).toEqual(['/bin/sh'])
  })
})

describe('resolveDefaultShell', () => {
  it('配置优先于探测结果', () => {
    const shell = resolveDefaultShell('/opt/custom/sh', [
      { path: '/bin/zsh', label: 'zsh', source: 'system' }
    ])
    expect(shell).toBe('/opt/custom/sh')
  })

  it('未配置时取探测列表第一个', () => {
    const shell = resolveDefaultShell('   ', [
      { path: '/bin/zsh', label: 'zsh', source: 'system' },
      { path: '/bin/bash', label: 'bash', source: 'system' }
    ])
    expect(shell).toBe('/bin/zsh')
  })

  it('候选为空时按平台兜底', () => {
    expect(resolveDefaultShell('', [], 'darwin')).toBe('/bin/zsh')
    expect(resolveDefaultShell('', [], 'win32')).toBe('cmd.exe')
  })
})
