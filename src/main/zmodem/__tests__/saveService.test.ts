import { describe, expect, it, beforeEach, afterEach } from 'vitest'
import { promises as fs } from 'fs'
import { tmpdir } from 'os'
import { join } from 'path'
import { sanitizeFileName, saveZmodemFile } from '../saveService'

let dir: string

beforeEach(async () => {
  dir = await fs.mkdtemp(join(tmpdir(), 'terminalx-zmodem-'))
})

afterEach(async () => {
  await fs.rm(dir, { recursive: true, force: true })
})

describe('sanitizeFileName 文件名清洗', () => {
  it('只保留 basename，防目录穿越', () => {
    expect(sanitizeFileName('../../etc/passwd')).toBe('passwd')
    expect(sanitizeFileName('..\\..\\windows\\evil.exe')).toBe('evil.exe')
  })

  it('剔除控制字符与空名回退', () => {
    expect(sanitizeFileName('a\u0000b\u001fc.txt')).toBe('abc.txt')
    expect(sanitizeFileName('')).toBe('zmodem-file')
    expect(sanitizeFileName('.')).toBe('zmodem-file')
    expect(sanitizeFileName('..')).toBe('zmodem-file')
  })
})

describe('saveZmodemFile 分块落盘', () => {
  it('按顺序拼接分块写入所选目录', async () => {
    const { path } = await saveZmodemFile(dir, 'backup.tar.gz', [
      new Uint8Array([1, 2, 3]),
      new Uint8Array([4, 5])
    ])
    expect(path).toBe(join(dir, 'backup.tar.gz'))
    expect([...(await fs.readFile(path))]).toEqual([1, 2, 3, 4, 5])
  })

  it('同名文件自动避让，不覆盖原文件', async () => {
    await fs.writeFile(join(dir, 'app.log'), 'old')
    const first = await saveZmodemFile(dir, 'app.log', [new Uint8Array([65])])
    const second = await saveZmodemFile(dir, 'app.log', [new Uint8Array([66])])
    expect(first.path).toBe(join(dir, 'app (1).log'))
    expect(second.path).toBe(join(dir, 'app (2).log'))
    expect(await fs.readFile(join(dir, 'app.log'), 'utf8')).toBe('old')
  })

  it('带路径的文件名只写入目标目录', async () => {
    const { path } = await saveZmodemFile(dir, '../../../tmp/x', [new Uint8Array([7])])
    expect(path).toBe(join(dir, 'x'))
    expect(path.startsWith(dir)).toBe(true)
  })

  it('目录不存在时创建', async () => {
    const nested = join(dir, 'a', 'b')
    const { path } = await saveZmodemFile(nested, 'f.txt', [new Uint8Array([9])])
    expect(path).toBe(join(nested, 'f.txt'))
    expect(await fs.readFile(path)).toHaveLength(1)
  })
})
