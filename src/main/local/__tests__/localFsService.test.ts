import { describe, expect, it, beforeEach, afterEach } from 'vitest'
import { promises as fs } from 'fs'
import { homedir, tmpdir } from 'os'
import { join } from 'path'
import { listLocalDir } from '../localFsService'

let dir: string

beforeEach(async () => {
  dir = await fs.mkdtemp(join(tmpdir(), 'terminalx-localfs-'))
})

afterEach(async () => {
  await fs.rm(dir, { recursive: true, force: true })
})

describe('listLocalDir 本机目录列举', () => {
  it('缺省目录为 Home', async () => {
    const result = await listLocalDir()
    expect(result.path).toBe(homedir())
  })

  it('目录在前、按名称排序，文件带大小与修改时间', async () => {
    await fs.mkdir(join(dir, 'sub'))
    await fs.writeFile(join(dir, 'b.txt'), 'hello')
    await fs.writeFile(join(dir, 'a.txt'), 'hi')
    const result = await listLocalDir(dir)
    expect(result.entries.map((e) => e.name)).toEqual(['sub', 'a.txt', 'b.txt'])
    expect(result.entries[0].isDirectory).toBe(true)
    const a = result.entries.find((e) => e.name === 'a.txt')
    expect(a).toMatchObject({ isDirectory: false, size: 2 })
    expect(a?.mtime).toBeGreaterThan(0)
    expect(a?.path).toBe(join(dir, 'a.txt'))
  })

  it('返回上级目录，根目录时为 null', async () => {
    expect((await listLocalDir(dir)).parentPath).toBe(tmpdir())
    expect((await listLocalDir('/')).parentPath).toBeNull()
  })

  it('不存在的目录抛错', async () => {
    await expect(listLocalDir(join(dir, 'missing'))).rejects.toThrow()
  })

  it('路径做绝对化归一', async () => {
    await fs.mkdir(join(dir, 'sub'))
    const result = await listLocalDir(`${dir}/sub/`)
    expect(result.path).toBe(join(dir, 'sub'))
    expect(result.entries).toEqual([])
  })
})
