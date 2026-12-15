import { describe, it, expect } from 'vitest'
import { CommandAllowlistEntry } from '@shared/types'
import { normalizeAllowlistPattern } from '@shared/commandAllowlist'
import {
  deriveAllowlistPattern,
  evaluateCommand,
  learnFromApproval,
  learnFromRejection,
  MAX_COMMAND_LENGTH,
  normalizeCommandAllowlist,
  recordCommandApproval,
  recordCommandRejection
} from '../commandPolicy'

function verdict(command: string): string {
  return evaluateCommand(command).verdict
}

describe('commandPolicy 只读白名单', () => {
  it('常见只读命令与简单组合自动执行', () => {
    for (const command of [
      'ls -la',
      'cat /etc/hosts',
      'df -h',
      'ps aux | grep nginx',
      'ls && df -h',
      'ls || df -h',
      'ls; df -h',
      'journalctl -u nginx --no-pager -n 100',
      'systemctl status nginx',
      'systemctl cat nginx',
      'docker ps --format "{{.Names}}"',
      'kubectl get pods -A',
      'git log --oneline -5',
      'git remote -v',
      'git branch --list "feature/*"',
      'git branch -a',
      'kubectl config view',
      'kubectl auth can-i get pods',
      'hostname -f',
      'find /var/log -name "*.log" -mtime -1',
      'date +%F',
      'date -d yesterday +%s',
      'sort -k2 /etc/hosts',
      'uniq -c /tmp/list.txt',
      'vmstat 1 5',
      'docker stats --no-stream',
      '/usr/bin/cat /etc/hosts',
      '/bin/ls /tmp'
    ]) {
      expect(evaluateCommand(command).verdict, command).toBe('auto')
    }
  })

  it('单引号内的命令替换不触发危险构造', () => {
    expect(verdict("ls '$(pwd)'")).toBe('auto')
  })
})

describe('commandPolicy 需要确认的构造', () => {
  it('写操作与未知命令转为确认', () => {
    for (const command of [
      'rm -rf /tmp/x',
      'systemctl restart nginx',
      'docker restart app',
      'git branch -D old',
      'git branch feature-x',
      'git config --add foo.bar baz',
      'kubectl config use-context prod',
      'curl https://example.com',
      'sudo ls',
      '/opt/bin/ls /tmp',
      'VAR=1 ls',
      'tail -f /var/log/app.log',
      'docker logs -f app',
      'docker stats',
      'journalctl -f',
      'find /tmp -name "*.log" -delete',
      'hostname newname',
      'date 01010101',
      'sort -o /tmp/sorted /etc/hosts',
      'uniq /tmp/in.txt /tmp/out.txt',
      'vmstat 1',
      'dmesg -c',
      'ss -K dst 10.0.0.1'
    ]) {
      expect(evaluateCommand(command).verdict, command).toBe('confirm')
    }
  })

  it('重定向、命令替换、后台等危险构造需要确认', () => {
    for (const command of [
      'ls > /tmp/out',
      'ls "$(pwd)"',
      'ls `pwd`',
      'ls &',
      'cat file | xargs rm',
      'echo hi; rm -rf /tmp/x'
    ]) {
      expect(evaluateCommand(command).verdict, command).toBe('confirm')
    }
  })

  it('敏感路径一律高风险管理', () => {
    for (const command of [
      'cat ~/.ssh/id_rsa',
      'cat /etc/shadow',
      'grep -r token ~/.aws/credentials',
      'cat .env',
      'cat /proc/1/environ'
    ]) {
      const decision = evaluateCommand(command)
      expect(decision.verdict, command).toBe('confirm')
      expect(decision.risk, command).toBe('high')
    }
  })

  it('高危写操作标记 high', () => {
    expect(evaluateCommand('rm -rf /').risk).toBe('high')
    expect(evaluateCommand('systemctl restart nginx').risk).toBe('high')
    expect(evaluateCommand('curl https://example.com').risk).toBe('high')
  })
})

describe('commandPolicy 直接拒绝', () => {
  it('多行、空命令、超长命令与不完整引号直接拒绝', () => {
    expect(verdict('')).toBe('reject')
    expect(verdict('   ')).toBe('reject')
    expect(verdict('ls\nls')).toBe('reject')
    expect(verdict('ls\r\ndf -h')).toBe('reject')
    expect(verdict('cat "unclosed')).toBe('reject')
    expect(verdict(`ls ${'a'.repeat(MAX_COMMAND_LENGTH)}`)).toBe('reject')
  })

  it('拒绝时给出原因', () => {
    expect(evaluateCommand('ls\nls').reason).toContain('多行')
    expect(evaluateCommand('cat "unclosed').reason).toContain('引号')
  })
})

describe('commandPolicy 确认模式', () => {
  it('ask 模式把只读命令转为确认', () => {
    const decision = evaluateCommand('ls -la', 'ask')
    expect(decision.verdict).toBe('confirm')
    expect(decision.reason).toContain('询问模式')
    expect(evaluateCommand('mkdir /tmp/x', 'ask').verdict).toBe('confirm')
  })

  it('full 模式把写命令转为直接执行并保留风险等级', () => {
    const decision = evaluateCommand('mkdir /tmp/x', 'full')
    expect(decision.verdict).toBe('auto')
    expect(decision.reason).toContain('完全模式')
    const risky = evaluateCommand('rm -rf /', 'full')
    expect(risky.verdict).toBe('auto')
    expect(risky.risk).toBe('high')
  })

  it('结构非法命令在 ask/full 模式下仍被拒绝', () => {
    for (const mode of ['ask', 'full'] as const) {
      expect(evaluateCommand('ls\nls', mode).verdict).toBe('reject')
      expect(evaluateCommand('cat "unclosed', mode).verdict).toBe('reject')
      expect(evaluateCommand('', mode).verdict).toBe('reject')
    }
  })
})

function enabledRule(
  pattern: string,
  opts: Partial<CommandAllowlistEntry> = {}
): CommandAllowlistEntry {
  return {
    id: `id-${pattern}`,
    pattern,
    sample: '',
    approvedCount: 3,
    source: 'learned',
    enabled: true,
    createdAt: 0,
    updatedAt: 0,
    ...opts
  }
}

describe('commandPolicy 自学习模式推导', () => {
  it('非白名单命令与多动词工具生成规范模式', () => {
    expect(deriveAllowlistPattern('mkdir -p /tmp/x')).toBe('mkdir *')
    expect(deriveAllowlistPattern('nginx -s reload')).toBe('nginx *')
    expect(deriveAllowlistPattern('git push origin main')).toBe('git push *')
    expect(deriveAllowlistPattern('kubectl apply -f deploy.yaml')).toBe('kubectl apply *')
    expect(deriveAllowlistPattern('docker compose up -d')).toBe('docker compose *')
    expect(deriveAllowlistPattern('npm install lodash')).toBe('npm install *')
  })

  it('高危、结构不安全与特殊防护命令不产生模式', () => {
    for (const command of [
      'rm -rf /tmp/x',
      'dd if=/dev/zero of=/tmp/x',
      ':(){ :|:& };:',
      'sudo mkdir /tmp/x',
      'sh -c "mkdir /tmp/x"',
      'python3 deploy.py',
      'env mkdir /tmp/x',
      'xargs mkdir',
      'git push origin main > /tmp/out',
      'mkdir /tmp/x > /tmp/out',
      'mkdir /tmp/a && mkdir /tmp/b',
      'mkdir /tmp/a | tee /tmp/log',
      'ls > /tmp/out',
      'cat ~/.ssh/id_rsa',
      'VAR=1 mkdir /tmp/x',
      'git branch -D old',
      'git config --add foo.bar baz',
      'kubectl config use-context prod',
      'find /tmp -name "*.log" -delete',
      'tail -f /var/log/app.log',
      'docker logs -f app',
      'ls -la'
    ]) {
      expect(deriveAllowlistPattern(command), command).toBeNull()
    }
  })

  it('fork bomb 与 sudo/doas 标记为高危', () => {
    for (const command of [':(){ :|:& };:', ': () { :|:& };:', 'sudo ls', 'doas ls']) {
      const decision = evaluateCommand(command)
      expect(decision.verdict, command).toBe('confirm')
      expect(decision.risk, command).toBe('high')
    }
  })

  it('手动模式校验', () => {
    expect(normalizeAllowlistPattern('  git   push   * ')).toBe('git push *')
    expect(normalizeAllowlistPattern('mkdir *')).toBe('mkdir *')
    for (const pattern of [
      '',
      '*',
      'rm *',
      'sudo *',
      'bash *',
      'rm -rf *',
      'git push * extra',
      'git push',
      '/usr/bin/git push *'
    ]) {
      expect(normalizeAllowlistPattern(pattern), pattern).toBeNull()
    }
  })
})

describe('commandPolicy 学习记录', () => {
  it('累计批准达到阈值后启用学习规则', () => {
    let list = recordCommandApproval([], 'git push origin main')
    expect(list).not.toBeNull()
    expect(list![0]).toMatchObject({
      pattern: 'git push *',
      approvedCount: 1,
      source: 'learned',
      enabled: false
    })
    list = recordCommandApproval(list, 'git push origin dev')
    expect(list![0]).toMatchObject({ approvedCount: 2, enabled: false })
    list = recordCommandApproval(list, 'git push origin main')
    expect(list![0]).toMatchObject({
      pattern: 'git push *',
      approvedCount: 3,
      enabled: true,
      sample: 'git push origin main'
    })
  })

  it('不可学习命令不产生记录', () => {
    expect(recordCommandApproval([], 'rm -rf /')).toBeNull()
    expect(recordCommandApproval([], ':(){ :|:& };:')).toBeNull()
    expect(recordCommandApproval([], 'ls -la')).toBeNull()
  })

  it('批准手动条目只累计次数，不改变启停状态', () => {
    const manualEnabled = [enabledRule('mkdir *', { source: 'manual', approvedCount: 0 })]
    const next = recordCommandApproval(manualEnabled, 'mkdir /tmp/x')
    expect(next![0]).toMatchObject({
      source: 'manual',
      enabled: true,
      approvedCount: 1
    })
    const manualDisabled = [
      enabledRule('mkdir *', { source: 'manual', enabled: false, approvedCount: 0 })
    ]
    const next2 = recordCommandApproval(manualDisabled, 'mkdir /tmp/x')
    expect(next2![0]).toMatchObject({ enabled: false, approvedCount: 1 })
  })

  it('拒绝后重置并禁用学习规则，手动规则不变', () => {
    let list = recordCommandApproval([], 'git push origin main')
    list = recordCommandApproval(list, 'git push origin main')
    list = recordCommandApproval(list, 'git push origin main')
    expect(list![0].enabled).toBe(true)
    const rejected = recordCommandRejection(list, 'git push origin main')
    expect(rejected![0]).toMatchObject({ approvedCount: 0, enabled: false })
    expect(recordCommandRejection(rejected, 'git push origin main')).toBeNull()
    const manual = [enabledRule('mkdir *', { source: 'manual' })]
    expect(recordCommandRejection(manual, 'mkdir /tmp/x')).toBeNull()
  })

  it('清洗 allowlist：丢弃非法模式、去重并补齐字段', () => {
    const cleaned = normalizeCommandAllowlist([
      { pattern: 'git push *', approvedCount: 5, enabled: true, source: 'learned' },
      { pattern: 'git  push *', approvedCount: 1 },
      { pattern: 'rm *' },
      { pattern: 'mkdir *', source: 'manual', enabled: true, id: 'm1', sample: 'mkdir /tmp/x' },
      null,
      'bad'
    ])
    expect(cleaned).toHaveLength(2)
    expect(cleaned[0]).toMatchObject({
      pattern: 'git push *',
      approvedCount: 5,
      enabled: true,
      source: 'learned'
    })
    expect(cleaned[0].id).toBeTruthy()
    expect(cleaned[1]).toMatchObject({
      id: 'm1',
      pattern: 'mkdir *',
      source: 'manual',
      enabled: true,
      sample: 'mkdir /tmp/x'
    })
  })
})

describe('commandPolicy 策略上下文', () => {
  it('启用规则后同类命令自动放行并给出可解释原因', () => {
    const allowlist = [enabledRule('git push *', { approvedCount: 3 })]
    const decision = evaluateCommand('git push origin main', 'auto', { allowlist })
    expect(decision.verdict).toBe('auto')
    expect(decision.risk).toBe('medium')
    expect(decision.reason).toContain('因为过去 3 次你批准了 git push *')
    expect(decision.learned).toEqual({ pattern: 'git push *', approvedCount: 3 })
    expect(evaluateCommand('git pull origin main', 'auto', { allowlist }).verdict).toBe('confirm')
  })

  it('禁用规则与未达阈值规则不生效', () => {
    const disabled = [enabledRule('git push *', { enabled: false })]
    expect(evaluateCommand('git push origin main', 'auto', { allowlist: disabled }).verdict).toBe(
      'confirm'
    )
    expect(
      evaluateCommand('git push origin main', 'ask', { allowlist: [enabledRule('git push *')] })
        .verdict
    ).toBe('confirm')
  })

  it('手动规则立即放行且原因区分来源', () => {
    const allowlist = [enabledRule('mkdir *', { source: 'manual', approvedCount: 0 })]
    const decision = evaluateCommand('mkdir -p /tmp/x', 'auto', { allowlist })
    expect(decision.verdict).toBe('auto')
    expect(decision.reason).toContain('已手动放行：匹配规则 mkdir *')
  })

  it('高危、结构不安全、reject 与删除类命令不会被规则放行', () => {
    const allowlist = [
      enabledRule('rm *', { source: 'manual' }),
      enabledRule('sudo *', { source: 'manual' }),
      enabledRule('bash *', { source: 'manual' }),
      enabledRule('git push *'),
      enabledRule('mkdir *', { source: 'manual' })
    ]
    expect(evaluateCommand('rm -rf /', 'auto', { allowlist })).toMatchObject({
      verdict: 'confirm',
      risk: 'high'
    })
    expect(evaluateCommand('sudo mkdir /tmp/x', 'auto', { allowlist }).risk).toBe('high')
    expect(evaluateCommand('bash -c "mkdir /tmp/x"', 'auto', { allowlist }).verdict).toBe('confirm')
    expect(evaluateCommand(':(){ :|:& };:', 'auto', { allowlist }).risk).toBe('high')
    expect(evaluateCommand('git push origin main > /tmp/out', 'auto', { allowlist }).verdict).toBe(
      'confirm'
    )
    expect(evaluateCommand('mkdir /tmp/a && mkdir /tmp/b', 'auto', { allowlist }).verdict).toBe(
      'confirm'
    )
    expect(evaluateCommand('', 'auto', { allowlist }).verdict).toBe('reject')
  })

  it('学习记录写回设置，失败不抛出', async () => {
    let stored: CommandAllowlistEntry[] = []
    const settings = {
      get: async () => ({ commandAllowlist: stored }),
      update: async (patch: { commandAllowlist: CommandAllowlistEntry[] }) => {
        stored = patch.commandAllowlist
        return patch
      }
    }
    await learnFromApproval(settings, 'git push origin main')
    expect(stored[0]).toMatchObject({ pattern: 'git push *', approvedCount: 1, enabled: false })
    await learnFromApproval(settings, 'git push origin main')
    await learnFromApproval(settings, 'git push origin main')
    expect(stored[0]).toMatchObject({ approvedCount: 3, enabled: true })
    await learnFromRejection(settings, 'git push origin main')
    expect(stored[0]).toMatchObject({ approvedCount: 0, enabled: false })
    const broken = {
      get: async () => ({ commandAllowlist: [] }),
      update: async () => {
        throw new Error('disk full')
      }
    }
    await expect(learnFromApproval(broken, 'git push origin main')).resolves.toBeUndefined()
    await expect(learnFromRejection(broken, 'git push origin main')).resolves.toBeUndefined()
  })
})
