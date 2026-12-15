/** 学习规则自动启用所需的累计批准次数 */
export const LEARN_APPROVAL_THRESHOLD = 3

/** 永不进入 allowlist 的命令族：破坏性系统命令、提权、解释器/包装器、网络工具 */
export const UNLEARNABLE_COMMANDS: ReadonlySet<string> = new Set([
  'rm',
  'rmdir',
  'unlink',
  'shred',
  'dd',
  'mkfs',
  'wipefs',
  'fdisk',
  'parted',
  'sfdisk',
  'shutdown',
  'reboot',
  'halt',
  'poweroff',
  'init',
  'kill',
  'pkill',
  'killall',
  'iptables',
  'nft',
  'firewall-cmd',
  'passwd',
  'chpasswd',
  'usermod',
  'userdel',
  'useradd',
  'groupadd',
  'groupdel',
  'crontab',
  'mount',
  'umount',
  'sysctl',
  'chmod',
  'chown',
  'chattr',
  'truncate',
  'tee',
  'sudo',
  'doas',
  'su',
  'sh',
  'bash',
  'zsh',
  'dash',
  'fish',
  'csh',
  'tcsh',
  'ksh',
  'eval',
  'exec',
  'env',
  'xargs',
  'nohup',
  'timeout',
  'watch',
  'screen',
  'tmux',
  'chroot',
  'python',
  'python2',
  'python3',
  'perl',
  'ruby',
  'node',
  'nodejs',
  'php',
  'lua',
  'awk',
  'gawk',
  'ssh',
  'scp',
  'rsync',
  'curl',
  'wget',
  'nc',
  'ncat',
  'socat',
  'openssl'
])

const EXE_PATTERN = /^[A-Za-z0-9_.-]+$/
const VERB_PATTERN = /^[A-Za-z][A-Za-z0-9_-]*$/

/** 规范化 allowlist 模式：仅接受 `exe *` 或 `exe verb *`，禁止命令族或格式非法返回 null。 */
export function normalizeAllowlistPattern(input: unknown): string | null {
  if (typeof input !== 'string') return null
  const trimmed = input.trim()
  if (!trimmed) return null
  const tokens = trimmed.split(/\s+/)
  if (tokens.length === 2 && tokens[1] === '*') {
    const exe = tokens[0]
    if (!EXE_PATTERN.test(exe) || UNLEARNABLE_COMMANDS.has(exe.toLowerCase())) return null
    return `${exe} *`
  }
  if (tokens.length === 3 && tokens[2] === '*') {
    const [exe, verb] = tokens
    if (!EXE_PATTERN.test(exe) || UNLEARNABLE_COMMANDS.has(exe.toLowerCase())) return null
    if (!VERB_PATTERN.test(verb)) return null
    return `${exe} ${verb} *`
  }
  return null
}
