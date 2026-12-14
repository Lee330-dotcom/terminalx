import { promises as fs } from 'fs'
import { homedir } from 'os'
import { dirname, join, resolve } from 'path'
import { LocalFsEntry, LocalFsListResult } from '@shared/types'

/**
 * 列出本机目录内容（只读）。
 *
 * 缺省目录为用户 Home；符号链接跟随一次 stat 以正确展示目录/大小，
 * 无法访问的条目（断链、权限不足）保留名称但大小记 0。
 */
export async function listLocalDir(dir?: string): Promise<LocalFsListResult> {
  const target = resolve(dir && dir.trim() ? dir : homedir())
  const dirents = await fs.readdir(target, { withFileTypes: true })
  const entries: LocalFsEntry[] = []
  for (const d of dirents) {
    if (d.name === '.' || d.name === '..') continue
    const full = join(target, d.name)
    let isDirectory = d.isDirectory()
    let size = 0
    let mtime = 0
    try {
      const st = await fs.stat(full)
      isDirectory = st.isDirectory()
      size = st.size
      mtime = st.mtimeMs
    } catch {
      // 断链或权限不足：保留条目，元数据置零
    }
    entries.push({ name: d.name, path: full, isDirectory, size, mtime })
  }
  entries.sort((a, b) =>
    a.isDirectory !== b.isDirectory ? (a.isDirectory ? -1 : 1) : a.name.localeCompare(b.name)
  )
  const parent = dirname(target)
  return { path: target, parentPath: parent === target ? null : parent, entries }
}
