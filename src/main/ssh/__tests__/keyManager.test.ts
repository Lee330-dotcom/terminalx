import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { mkdirSync, mkdtempSync, readFileSync, statSync, utimesSync, writeFileSync } from 'fs'
import { tmpdir } from 'os'
import { join } from 'path'
import { utils } from 'ssh2'
import { generateKeyPair, keyBits, sanitizeHostHint, scanSshKeys } from '../keyManager'
import { fingerprintOfKeyBlob } from '../hostKeyUtils'

let home: string
let sshDir: string
let originalHome: string | undefined

function writeKey(name: string, content: string): string {
  const p = join(sshDir, name)
  writeFileSync(p, content, { mode: 0o600 })
  return p
}

beforeEach(() => {
  originalHome = process.env.HOME
  home = mkdtempSync(join(tmpdir(), 'terminalx-keymgr-'))
  process.env.HOME = home
  sshDir = join(home, '.ssh')
})

afterEach(() => {
  if (originalHome === undefined) delete process.env.HOME
  else process.env.HOME = originalHome
})

describe('generateKeyPair', () => {
  it('生成 RSA 4096 密钥对，返回公钥与元数据且私钥落盘', () => {
    const result = generateKeyPair({ hostHint: '10.0.0.1:2222' })

    expect(result.keyType).toBe('ssh-rsa')
    expect(result.bits).toBe(4096)
    expect(result.publicKey).toMatch(/^ssh-rsa [A-Za-z0-9+/=]+ terminalx@pum$/)
    expect(result.fingerprint).toMatch(/^SHA256:[A-Za-z0-9+/=]+$/)
    expect(result.privateKeyPath).toContain(join(home, '.ssh'))
    expect(result.privateKeyPath).toContain('id_rsa_pum_10_0_0_1_2222_')

    // 落盘的是私钥，且其公钥指纹与返回值一致（与 ssh-keygen 口径一致）
    const privateContent = readFileSync(result.privateKeyPath, 'utf8')
    expect(privateContent).toContain('OPENSSH PRIVATE KEY')
    const parsed = utils.parseKey(privateContent)
    expect(parsed instanceof Error).toBe(false)
    if (parsed instanceof Error) return
    expect(fingerprintOfKeyBlob(parsed.getPublicSSH())).toBe(result.fingerprint)
  })

  it('返回值不含私钥明文', () => {
    const result = generateKeyPair({ hostHint: 'h', bits: 2048 })
    const serialized = JSON.stringify(result)
    expect(serialized).not.toContain('PRIVATE KEY')
    expect(serialized).not.toContain(readFileSync(result.privateKeyPath, 'utf8').slice(0, 60))
  })

  it('Unix 下私钥权限为 600', () => {
    const result = generateKeyPair({ hostHint: 'h', bits: 2048 })
    if (process.platform !== 'win32') {
      expect(statSync(result.privateKeyPath).mode & 0o777).toBe(0o600)
      expect(statSync(join(home, '.ssh')).mode & 0o777).toBe(0o700)
    }
  })

  it('同名不覆盖：连续生成使用不同文件名，旧文件保留', () => {
    const first = generateKeyPair({ hostHint: 'same', bits: 2048 })
    const second = generateKeyPair({ hostHint: 'same', bits: 2048 })
    expect(second.privateKeyPath).not.toBe(first.privateKeyPath)
    expect(readFileSync(first.privateKeyPath, 'utf8')).toContain('PRIVATE KEY')
    expect(readFileSync(second.privateKeyPath, 'utf8')).toContain('PRIVATE KEY')
  })

  it('非法位数回落到 4096', () => {
    const result = generateKeyPair({ hostHint: 'h', bits: 1024 })
    expect(result.bits).toBe(4096)
  })
})

describe('scanSshKeys', () => {
  it('~/.ssh 不存在时返回空数组', () => {
    expect(scanSshKeys()).toEqual([])
  })

  it('过滤非私钥文件，标记加密与非 RSA，并按 mtime 倒序', () => {
    mkdirSync(sshDir, { recursive: true, mode: 0o700 })

    const rsa = utils.generateKeyPairSync('rsa', { bits: 2048, comment: 'plain' })
    const ed = utils.generateKeyPairSync('ed25519', { comment: 'ed' })
    const enc = utils.generateKeyPairSync('rsa', {
      bits: 2048,
      passphrase: 'secret',
      cipher: 'aes256-ctr',
      rounds: 16
    })

    const rsaPath = writeKey('id_rsa_workbench', String(rsa.private))
    const edPath = writeKey('id_ed25519', String(ed.private))
    const encPath = writeKey('id_rsa_encrypted', String(enc.private))
    writeKey('id_rsa_workbench.pub', String(rsa.public))
    writeKey('known_hosts', 'example.com ssh-ed25519 AAAA')
    writeKey('known_hosts.old', '')
    writeKey('config', 'Host *\n  ServerAliveInterval 30\n')
    writeKey('authorized_keys', String(ed.public))
    writeKey('notes.txt', 'just notes, not a key')
    mkdirSync(join(sshDir, 'nested'))

    const now = Date.now() / 1000
    utimesSync(rsaPath, now - 300, now - 300)
    utimesSync(edPath, now - 100, now - 100)
    utimesSync(encPath, now - 200, now - 200)

    const keys = scanSshKeys()
    expect(keys.map((k) => k.fileName)).toEqual([
      'id_ed25519',
      'id_rsa_encrypted',
      'id_rsa_workbench'
    ])

    const byName = new Map(keys.map((k) => [k.fileName, k]))
    const rsaKey = byName.get('id_rsa_workbench')!
    expect(rsaKey).toMatchObject({
      path: rsaPath,
      keyType: 'ssh-rsa',
      bits: 2048,
      encrypted: false,
      compatible: true
    })
    expect(rsaKey.fingerprint).toMatch(/^SHA256:/)

    const edKey = byName.get('id_ed25519')!
    expect(edKey.keyType).toBe('ssh-ed25519')
    expect(edKey.bits).toBe(256)
    expect(edKey.compatible).toBe(false)
    expect(edKey.encrypted).toBe(false)

    // 带口令的私钥不报错：仍能读出类型/位数/指纹，并标记 encrypted
    const encKey = byName.get('id_rsa_encrypted')!
    expect(encKey.encrypted).toBe(true)
    expect(encKey.keyType).toBe('ssh-rsa')
    expect(encKey.bits).toBe(2048)
    expect(encKey.compatible).toBe(true)
    expect(encKey.fingerprint).toMatch(/^SHA256:/)
  })

  it('扫描结果不含私钥明文', () => {
    mkdirSync(sshDir, { recursive: true })
    const pair = utils.generateKeyPairSync('rsa', { bits: 2048 })
    const path = writeKey('id_rsa', String(pair.private))
    const serialized = JSON.stringify(scanSshKeys())
    expect(serialized).not.toContain('PRIVATE KEY')
    expect(serialized).not.toContain(readFileSync(path, 'utf8').slice(0, 60))
  })
})

describe('keyBits', () => {
  it('RSA 按模数位数计算，ed25519 固定 256，ecdsa 按曲线', () => {
    const rsa = utils.parseKey(String(utils.generateKeyPairSync('rsa', { bits: 2048 }).private))
    expect(rsa instanceof Error).toBe(false)
    if (!(rsa instanceof Error)) {
      expect(keyBits('ssh-rsa', rsa.getPublicSSH())).toBe(2048)
    }
    expect(keyBits('ssh-ed25519', null)).toBe(256)
    expect(keyBits('ecdsa-sha2-nistp384', null)).toBe(384)
    expect(keyBits('ssh-dss', null)).toBe(0)
  })
})

describe('sanitizeHostHint', () => {
  it('非字母数字与 -_ 一律替换为下划线，空值回落 local', () => {
    expect(sanitizeHostHint('10.0.0.1')).toBe('10_0_0_1')
    expect(sanitizeHostHint('host:2222')).toBe('host_2222')
    expect(sanitizeHostHint('  ')).toBe('local')
  })
})
