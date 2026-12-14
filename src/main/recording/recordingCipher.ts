import { createCipheriv, createDecipheriv, randomBytes } from 'crypto'
import { promises as fs } from 'fs'
import { createWriteStream } from 'fs'
import { dirname } from 'path'
import { KeyProtector } from '../store/credentialVault'
import { readJson, writeJsonAtomic } from '../store/jsonFile'

const MAGIC = Buffer.from('TXREC1\0\0', 'latin1')
const IV_LEN = 12
const TAG_LEN = 16
const KEY_LEN = 32

export interface EncryptedWriter {
  write(chunk: Buffer): void
  finalize(): Promise<void>
}

interface RecordingKeyFile {
  version: 1
  wrappedKey: string
}

/** 录制主密钥：随机 32B，经 KeyProtector（safeStorage）托管后落盘，与凭据库同一保护级别。 */
export async function loadOrCreateRecordingKey(
  file: string,
  protector: KeyProtector
): Promise<Buffer> {
  const existing = await readJson<RecordingKeyFile | null>(file, null)
  if (existing?.wrappedKey) {
    return protector.decrypt(Buffer.from(existing.wrappedKey, 'base64'))
  }
  const key = randomBytes(KEY_LEN)
  await fs.mkdir(dirname(file), { recursive: true })
  const payload: RecordingKeyFile = {
    version: 1,
    wrappedKey: protector.encrypt(key).toString('base64')
  }
  await writeJsonAtomic(file, payload)
  return key
}

/**
 * 流式加密写入：文件结构为 magic(8) + IV(12) + 密文 + tag(16)。
 * 事件为 NDJSON，整文件一个 GCM tag，避免逐块加密的 IV/tag 开销。
 */
export async function createEncryptedWriter(file: string, key: Buffer): Promise<EncryptedWriter> {
  await fs.mkdir(dirname(file), { recursive: true })
  const iv = randomBytes(IV_LEN)
  const cipher = createCipheriv('aes-256-gcm', key, iv)
  const stream = createWriteStream(file)
  await new Promise<void>((resolve, reject) => {
    stream.once('open', () => resolve())
    stream.once('error', reject)
  })
  stream.write(MAGIC)
  stream.write(iv)
  let finalized = false
  return {
    write(chunk: Buffer) {
      if (finalized) return
      stream.write(cipher.update(chunk))
    },
    async finalize() {
      if (finalized) return
      finalized = true
      stream.write(cipher.final())
      const tag = cipher.getAuthTag()
      stream.write(tag)
      await new Promise<void>((resolve, reject) => {
        stream.once('error', reject)
        stream.end(() => resolve())
      })
    }
  }
}

/** 读取并校验录制文件；格式不符或校验失败返回 null（例如崩溃留下的半截文件）。 */
export async function readEncryptedFile(file: string, key: Buffer): Promise<Buffer | null> {
  let raw: Buffer
  try {
    raw = await fs.readFile(file)
  } catch {
    return null
  }
  const headerLen = MAGIC.length + IV_LEN
  if (raw.length < headerLen + TAG_LEN || !raw.subarray(0, MAGIC.length).equals(MAGIC)) {
    return null
  }
  const iv = raw.subarray(MAGIC.length, headerLen)
  const tag = raw.subarray(raw.length - TAG_LEN)
  const enc = raw.subarray(headerLen, raw.length - TAG_LEN)
  try {
    const decipher = createDecipheriv('aes-256-gcm', key, iv)
    decipher.setAuthTag(tag)
    return Buffer.concat([decipher.update(enc), decipher.final()])
  } catch {
    return null
  }
}
