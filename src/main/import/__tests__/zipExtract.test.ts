import { deflateRawSync } from 'zlib'
import { describe, expect, it } from 'vitest'
import { readZipEntries } from '../zipExtract'

function buildZip(files: Array<{ name: string; content: string; deflate?: boolean }>): Buffer {
  const localParts: Buffer[] = []
  const centralParts: Buffer[] = []
  let offset = 0
  for (const f of files) {
    const nameBuf = Buffer.from(f.name, 'utf8')
    const raw = Buffer.from(f.content, 'utf8')
    const method = f.deflate ? 8 : 0
    const data = f.deflate ? deflateRawSync(raw) : raw
    const local = Buffer.alloc(30)
    local.writeUInt32LE(0x04034b50, 0)
    local.writeUInt16LE(20, 4)
    local.writeUInt16LE(0x800, 6)
    local.writeUInt16LE(method, 8)
    local.writeUInt32LE(data.length, 18)
    local.writeUInt32LE(raw.length, 22)
    local.writeUInt16LE(nameBuf.length, 26)
    localParts.push(local, nameBuf, data)
    const central = Buffer.alloc(46)
    central.writeUInt32LE(0x02014b50, 0)
    central.writeUInt16LE(20, 4)
    central.writeUInt16LE(20, 6)
    central.writeUInt16LE(0x800, 8)
    central.writeUInt16LE(method, 10)
    central.writeUInt32LE(data.length, 20)
    central.writeUInt32LE(raw.length, 24)
    central.writeUInt16LE(nameBuf.length, 28)
    central.writeUInt32LE(offset, 42)
    centralParts.push(central, nameBuf)
    offset += local.length + nameBuf.length + data.length
  }
  const centralBuf = Buffer.concat(centralParts)
  const eocd = Buffer.alloc(22)
  eocd.writeUInt32LE(0x06054b50, 0)
  eocd.writeUInt16LE(files.length, 8)
  eocd.writeUInt16LE(files.length, 10)
  eocd.writeUInt32LE(centralBuf.length, 12)
  eocd.writeUInt32LE(offset, 16)
  return Buffer.concat([...localParts, centralBuf, eocd])
}

describe('readZipEntries', () => {
  it('解出存储和 deflate 条目并跳过多级目录', () => {
    const zip = buildZip([
      { name: 'sub/', content: '' },
      { name: 'Xshell.csv', content: 'name,host\nhelink,10.132.0.70', deflate: true },
      { name: 'SecureCRT.xml', content: '<x/>' }
    ])
    const entries = readZipEntries(zip)
    expect(entries.map((e) => e.name)).toEqual(['Xshell.csv', 'SecureCRT.xml'])
    expect(entries[0].data.toString('utf8')).toContain('helink,10.132.0.70')
    expect(entries[1].data.toString('utf8')).toBe('<x/>')
  })

  it('非法压缩包抛出错误', () => {
    expect(() => readZipEntries(Buffer.from('not zip'))).toThrow('压缩包文件无效')
  })
})
