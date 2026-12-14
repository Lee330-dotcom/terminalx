import { promises as fs } from 'fs'
import { basename, extname, join, resolve } from 'path'

/** ZMODEM 传输文件名清洗：只保留 basename，剔除控制字符；空名回退固定值 */
export function sanitizeFileName(name: string): string {
  const base = basename(name.replace(/\\/g, '/'))
    // eslint-disable-next-line no-control-regex
    .replace(/[\u0000-\u001f<>:"|?*]/g, '')
    .trim()
  return base && base !== '.' && base !== '..' ? base : 'zmodem-file'
}

async function exists(path: string): Promise<boolean> {
  try {
    await fs.access(path)
    return true
  } catch {
    return false
  }
}

async function uniqueTarget(dir: string, name: string): Promise<string> {
  const ext = extname(name)
  const stem = name.slice(0, name.length - ext.length)
  let candidate = join(dir, name)
  for (let i = 1; await exists(candidate); i++) {
    if (i > 999) throw new Error('同名文件过多，无法生成唯一文件名')
    candidate = join(dir, `${stem} (${i})${ext}`)
  }
  return candidate
}

/**
 * 把 ZMODEM 接收到的分块写入用户所选目录。
 * 文件名仅取 basename 并防目录穿越；同名自动加序号，绝不覆盖。
 */
export async function saveZmodemFile(
  dir: string,
  name: string,
  chunks: Uint8Array[]
): Promise<{ path: string }> {
  const root = resolve(dir)
  await fs.mkdir(root, { recursive: true })
  const target = await uniqueTarget(root, sanitizeFileName(name))
  if (!target.startsWith(root + (root.endsWith('/') ? '' : '/')) && target !== root) {
    throw new Error('非法保存路径')
  }
  const handle = await fs.open(target, 'w')
  try {
    for (const chunk of chunks) {
      await handle.write(chunk)
    }
  } finally {
    await handle.close()
  }
  return { path: target }
}
