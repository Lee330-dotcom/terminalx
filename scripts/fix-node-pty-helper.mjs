/**
 * 修复 node-pty 的 spawn-helper 执行权限。
 *
 * npm 打包后 spawn-helper 的可执行位可能丢失（部分发布渠道不保留权限位），
 * 缺权限时 node-pty 启动会报 `posix_spawnp failed`。
 * node-pty 自带的 install 脚本负责下载/编译原生模块，这里只补权限修复。
 */
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const scriptsDir = path.dirname(fileURLToPath(import.meta.url))
const prebuildsRoot = path.join(scriptsDir, '..', 'node_modules', 'node-pty', 'prebuilds')

if (!fs.existsSync(prebuildsRoot)) {
  console.log('[fix-node-pty-helper] 未找到 node-pty prebuilds，跳过')
  process.exit(0)
}

let fixed = 0
for (const dir of fs.readdirSync(prebuildsRoot)) {
  const helper = path.join(prebuildsRoot, dir, 'spawn-helper')
  if (!fs.existsSync(helper)) continue
  try {
    fs.chmodSync(helper, 0o755)
    fixed += 1
  } catch (err) {
    console.warn(`[fix-node-pty-helper] ${dir}/spawn-helper 权限修复失败：`, err.message)
  }
}

if (fixed > 0) {
  console.log(`[fix-node-pty-helper] 已修复 ${fixed} 个 spawn-helper 的执行权限`)
}
