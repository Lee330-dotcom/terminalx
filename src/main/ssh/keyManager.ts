import { chmodSync, existsSync, mkdirSync, readFileSync, readdirSync, statSync, writeFileSync } from 'fs'
import { homedir } from 'os'
import { join } from 'path'
import { utils } from 'ssh2'
import { KeyPairResult, ScannedKey } from '@shared/types'
import { fingerprintOfKeyBlob } from './hostKeyUtils'

/**
 * 本机密钥管理：生成 RSA 密钥对、扫描 `~/.ssh/` 下已有私钥。
 *
 * 安全红线：本模块的返回值只含公钥与元数据，私钥明文只在写盘时出现在参数里，
 * 绝不进入返回值、日志或 IPC 响应。
 */

/** 堡垒机只接受 RSA；位数限定在这几档，非法入参一律回落到默认值 */
const ALLOWED_BITS = [2048, 3072, 4096]
const DEFAULT_BITS = 4096
const RSA_KEY_TYPE = 'ssh-rsa'
/** 公钥注释，便于在堡垒机里辨认来源 */
const PUBLIC_KEY_COMMENT = 'terminalx@pum'
/** 不是私钥的文件名，扫描时直接跳过 */
const IGNORED_NAMES = new Set(['known_hosts', 'known_hosts.old', 'config', 'authorized_keys'])
const PRIVATE_KEY_PEM = /-----BEGIN [A-Z ]*PRIVATE KEY-----/

function sshDir(): string {
  return join(homedir(), '.ssh')
}

/** 主机名转文件名片段：除字母数字与 -_ 外一律下划线。 */
export function sanitizeHostHint(host: string): string {
  const cleaned = host.trim().replace(/[^a-zA-Z0-9_-]/g, '_')
  return cleaned || 'local'
}

/** yyyyMMddHHmmss（本地时区）。 */
function timestamp(now: Date): string {
  const pad = (n: number): string => String(n).padStart(2, '0')
  return (
    `${now.getFullYear()}${pad(now.getMonth() + 1)}${pad(now.getDate())}` +
    `${pad(now.getHours())}${pad(now.getMinutes())}${pad(now.getSeconds())}`
  )
}

/** 同名文件已存在时追加序号，绝不覆盖已有密钥。 */
function uniquePath(dir: string, base: string): string {
  let candidate = join(dir, base)
  for (let seq = 2; existsSync(candidate); seq++) {
    candidate = join(dir, `${base}_${seq}`)
  }
  return candidate
}

function ensureSshDir(): string {
  const dir = sshDir()
  if (!existsSync(dir)) {
    mkdirSync(dir, { recursive: true, mode: 0o700 })
  }
  if (process.platform !== 'win32') {
    try {
      chmodSync(dir, 0o700)
    } catch {
      // 目录归属他人等情况：留给后续私钥写入去暴露真正的权限问题
    }
  }
  return dir
}

/** 从 SSH wire 格式的公钥 blob 取算法名（4 字节长度 + 名称）。 */
function keyNameOfBlob(blob: Buffer): string {
  if (blob.length < 4) return 'unknown'
  const len = blob.readUInt32BE(0)
  if (len <= 0 || len > blob.length - 4) return 'unknown'
  return blob.subarray(4, 4 + len).toString('latin1')
}

/**
 * 密钥位数：RSA 取模数字节数（正数 mpint 的前导 0x00 是符号位，不计入）；
 * ed25519 固定 256；ecdsa 按曲线；其余无法判定返回 0。
 */
export function keyBits(keyType: string, blob: Buffer | null): number {
  if (keyType === 'ssh-ed25519') return 256
  const curve = /^ecdsa-sha2-nistp(\d+)$/.exec(keyType)
  if (curve) return Number(curve[1])
  if (keyType !== RSA_KEY_TYPE || !blob) return 0
  try {
    let off = 0
    const readString = (): Buffer => {
      const len = blob.readUInt32BE(off)
      off += 4
      const value = blob.subarray(off, off + len)
      off += len
      return value
    }
    readString() // 算法名
    readString() // 公钥指数 e
    const modulus = readString()
    let start = 0
    while (start < modulus.length - 1 && modulus[start] === 0) start++
    return (modulus.length - start) * 8
  } catch {
    return 0
  }
}

/**
 * 从私钥文本里取出明文公钥 blob。
 *
 * OpenSSH 私钥格式的公钥段不加密，因此带口令的私钥也能读出类型、位数与指纹；
 * 其它格式（PKCS#8 等）读不出，返回 null 由调用方降级为"仅标记加密"。
 */
function peekPublicKeyBlob(content: string): Buffer | null {
  const match = PRIVATE_KEY_PEM.exec(content)
  if (!match) return null
  const body = content.slice(match.index + match[0].length).split('-----')[0]
  let buf: Buffer
  try {
    buf = Buffer.from(body.replace(/\s+/g, ''), 'base64')
  } catch {
    return null
  }
  if (buf.length < 15 || buf.subarray(0, 15).toString('latin1') !== 'openssh-key-v1\0') {
    return null
  }
  try {
    let off = 15
    const readString = (): Buffer => {
      const len = buf.readUInt32BE(off)
      off += 4 + len
      return buf.subarray(off - len, off)
    }
    readString() // ciphername
    readString() // kdfname
    readString() // kdfoptions
    off += 4 // key count
    const blob = readString()
    return blob.length > 0 ? blob : null
  } catch {
    return null
  }
}

/** 生成 RSA 密钥对：私钥落盘到 `~/.ssh/`，只返回公钥与元数据。 */
export function generateKeyPair(opts: { hostHint?: string; bits?: number } = {}): KeyPairResult {
  const bits = ALLOWED_BITS.includes(opts.bits ?? 0) ? opts.bits! : DEFAULT_BITS
  const pair = utils.generateKeyPairSync('rsa', { bits })
  const privatePem = String(pair.private)
  const parsed = utils.parseKey(privatePem)
  if (parsed instanceof Error || typeof parsed.getPublicSSH !== 'function') {
    throw new Error('密钥生成失败：无法解析新生成的私钥')
  }
  const blob = parsed.getPublicSSH() as Buffer
  const keyType = keyNameOfBlob(blob)
  const publicKey = `${keyType} ${blob.toString('base64')} ${PUBLIC_KEY_COMMENT}`

  const dir = ensureSshDir()
  const base = `id_rsa_pum_${sanitizeHostHint(opts.hostHint ?? '')}_${timestamp(new Date())}`
  const privateKeyPath = uniquePath(dir, base)
  try {
    writeFileSync(privateKeyPath, privatePem.endsWith('\n') ? privatePem : `${privatePem}\n`, {
      mode: 0o600
    })
    if (process.platform !== 'win32') chmodSync(privateKeyPath, 0o600)
  } catch (err) {
    throw new Error(
      `私钥写入失败：${privateKeyPath}（${err instanceof Error ? err.message : String(err)}）`
    )
  }

  return {
    publicKey,
    privateKeyPath,
    keyType,
    bits: keyBits(keyType, blob),
    fingerprint: fingerprintOfKeyBlob(blob)
  }
}

/** 扫描 `~/.ssh/`：只返回私钥的类型/位数/指纹等元数据，解析失败的文件跳过。 */
export function scanSshKeys(): ScannedKey[] {
  const dir = sshDir()
  if (!existsSync(dir)) return []
  let names: string[]
  try {
    names = readdirSync(dir)
  } catch {
    return []
  }

  const out: ScannedKey[] = []
  for (const name of names) {
    if (IGNORED_NAMES.has(name) || name.endsWith('.pub') || name.endsWith('.lock')) continue
    const full = join(dir, name)
    try {
      if (!statSync(full).isFile()) continue
    } catch {
      continue
    }
    let content: string
    try {
      content = readFileSync(full, 'utf8')
    } catch {
      continue
    }
    if (!PRIVATE_KEY_PEM.test(content)) continue

    const parsed = utils.parseKey(content)
    const readable =
      !(parsed instanceof Error) &&
      typeof parsed.isPrivateKey === 'function' &&
      typeof parsed.getPublicSSH === 'function' &&
      parsed.isPrivateKey()
    // 带口令的私钥解不开，但 OpenSSH 格式的公钥段是明文，照样能判定类型与指纹
    const blob = readable ? (parsed.getPublicSSH() as Buffer) : peekPublicKeyBlob(content)
    if (!blob) {
      // 既解不开也读不出公钥段：只有确实是加密私钥才作为"需要口令"的候选列出
      if (!/ENCRYPTED|Proc-Type/i.test(content)) continue
      out.push({
        path: full,
        fileName: name,
        keyType: 'unknown',
        bits: 0,
        fingerprint: '',
        encrypted: true,
        compatible: false
      })
      continue
    }

    const keyType = keyNameOfBlob(blob)
    out.push({
      path: full,
      fileName: name,
      keyType,
      bits: keyBits(keyType, blob),
      fingerprint: fingerprintOfKeyBlob(blob),
      encrypted: !readable,
      compatible: keyType === RSA_KEY_TYPE
    })
  }

  return out.sort((a, b) => mtimeOf(b.path) - mtimeOf(a.path))
}

function mtimeOf(p: string): number {
  try {
    return statSync(p).mtimeMs
  } catch {
    return 0
  }
}
