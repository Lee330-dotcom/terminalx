import { inflateRawSync } from 'zlib'

export interface ZipEntry {
  name: string
  data: Buffer
}

const EOCD_SIG = 0x06054b50
const CD_SIG = 0x02014b50
const LOCAL_SIG = 0x04034b50

function findEocd(buf: Buffer): number {
  const start = Math.max(0, buf.length - 65557)
  for (let i = buf.length - 22; i >= start; i--) {
    if (buf.readUInt32LE(i) === EOCD_SIG) return i
  }
  return -1
}

export function readZipEntries(buf: Buffer): ZipEntry[] {
  if (buf.length < 22) throw new Error('压缩包文件无效')
  const eocd = findEocd(buf)
  if (eocd < 0) throw new Error('压缩包文件无效')
  const total = buf.readUInt16LE(eocd + 10)
  const cdSize = buf.readUInt32LE(eocd + 12)
  const cdOffset = buf.readUInt32LE(eocd + 16)
  const entries: ZipEntry[] = []
  let p = cdOffset
  const cdEnd = Math.min(buf.length, cdOffset + cdSize)
  for (let i = 0; i < total && p + 46 <= cdEnd; i++) {
    if (buf.readUInt32LE(p) !== CD_SIG) throw new Error('压缩包目录损坏')
    const method = buf.readUInt16LE(p + 10)
    const compSize = buf.readUInt32LE(p + 20)
    const uncompSize = buf.readUInt32LE(p + 24)
    const nameLen = buf.readUInt16LE(p + 28)
    const extraLen = buf.readUInt16LE(p + 30)
    const commentLen = buf.readUInt16LE(p + 32)
    const localOffset = buf.readUInt32LE(p + 42)
    const name = buf.subarray(p + 46, p + 46 + nameLen).toString('utf8')
    p += 46 + nameLen + extraLen + commentLen
    if (!name || name.endsWith('/')) continue
    if (localOffset + 30 > buf.length || buf.readUInt32LE(localOffset) !== LOCAL_SIG) {
      throw new Error('压缩包条目损坏')
    }
    const localNameLen = buf.readUInt16LE(localOffset + 26)
    const localExtraLen = buf.readUInt16LE(localOffset + 28)
    const dataStart = localOffset + 30 + localNameLen + localExtraLen
    if (dataStart + compSize > buf.length) throw new Error('压缩包条目损坏')
    const compressed = buf.subarray(dataStart, dataStart + compSize)
    let data: Buffer
    if (method === 0) {
      data = Buffer.from(compressed)
    } else if (method === 8) {
      data = inflateRawSync(compressed)
    } else {
      throw new Error(`不支持的压缩方式：${method}`)
    }
    if (uncompSize >= 0 && data.length !== uncompSize) {
      throw new Error('压缩包条目大小不匹配')
    }
    entries.push({ name, data })
  }
  return entries
}
