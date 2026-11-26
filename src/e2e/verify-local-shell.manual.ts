/**
 * 手动验证：本地终端（A9）全链路。
 *
 * 复用正在跑的 Vite dev server，再起一个独立 Electron 实例（临时 userData），
 * 避免打扰用户正在看的窗口：
 *   1. 设置面板「本地终端」分区：探测到的 shell、手工路径/参数/目录/环境变量
 *   2. 连接中心「新建本地终端」按钮 → 窗格带「本地」徽标、可执行命令
 *   3. 命令面板 ⌘K → 「新建本地终端」动作项
 *   4. 空窗格选择器 → 「新建本地终端」条目
 *   5. exit 退出 shell → 「会话已结束」覆盖层 → 重新打开可恢复
 *   6. 本地会话不进入 SSH 会话列表（AI / MCP 工具面边界）
 *
 * 运行：node src/e2e/verify-local-shell.manual.ts
 */
import { spawn, ChildProcess, execFileSync } from 'child_process'
import { mkdtempSync, rmSync } from 'fs'
import { tmpdir } from 'os'
import { join, resolve } from 'path'
import puppeteer, { Browser, Page } from 'puppeteer-core'

const DEBUG_PORT = 9352
const ELECTRON_BIN = resolve('node_modules/electron/dist/Electron.app/Contents/MacOS/Electron')
const APP_ROOT = resolve('.')
const RENDERER_URL = 'http://localhost:5173'

let electronLog = ''
let userDataDir = ''

function focusWindow(pid: number): void {
  if (!pid) return
  try {
    execFileSync('osascript', [
      '-e',
      `tell application "System Events" to tell (first process whose unix id is ${pid})
         set frontmost to true
       end tell`
    ])
  } catch {
    /* 无辅助功能权限时忽略 */
  }
}

async function waitForPage(timeoutMs = 30000): Promise<void> {
  const deadline = Date.now() + timeoutMs
  while (Date.now() < deadline) {
    try {
      const res = await fetch(`http://127.0.0.1:${DEBUG_PORT}/json`)
      const targets = (await res.json()) as { type: string }[]
      if (targets.some((t) => t.type === 'page')) return
    } catch {
      /* electron 尚未就绪 */
    }
    await new Promise((r) => setTimeout(r, 300))
  }
  throw new Error('timeout waiting for electron page')
}

/** 聚焦激活标签里的终端容器（多标签时必须限定激活面板，否则会点到隐藏面板） */
async function focusTerminal(page: Page): Promise<void> {
  const box = await page.evaluate(() => {
    const panel = Array.from(document.querySelectorAll('.tab-panel')).find(
      (el) => getComputedStyle(el).display !== 'none'
    )
    const term = panel?.querySelector('.terminal-container') as HTMLElement | null
    if (!term) throw new Error('terminal container not found in active tab')
    const r = term.getBoundingClientRect()
    return { x: r.x + r.width / 2, y: r.y + r.height / 2 }
  })
  // 必须用真实鼠标点击：xterm 只在真实点击后才会把焦点交给内部 textarea
  await page.mouse.click(box.x, box.y)
  await new Promise((r) => setTimeout(r, 200))
}

/** 读取当前激活标签里窗格的状态摘要 */
async function paneSummary(page: Page): Promise<unknown> {
  return page.evaluate(() => {
    const panel = Array.from(document.querySelectorAll('.tab-panel')).find(
      (el) => getComputedStyle(el).display !== 'none'
    )
    const pane = panel?.querySelector('.pane')
    return {
      badge: pane?.querySelector('.pane-badge')?.textContent?.trim() ?? null,
      title: pane?.querySelector('.pane-title')?.textContent?.trim() ?? null,
      state: pane?.querySelector('.pane-state')?.textContent?.trim() ?? null,
      rows: (pane?.querySelector('.xterm-rows')?.textContent ?? '').slice(0, 200)
    }
  })
}

async function main(): Promise<void> {
  userDataDir = mkdtempSync(join(tmpdir(), 'tx-local-'))
  const env: NodeJS.ProcessEnv = { ...process.env, ELECTRON_RENDERER_URL: RENDERER_URL }
  delete env.ELECTRON_RUN_AS_NODE

  const electron: ChildProcess = spawn(
    ELECTRON_BIN,
    [APP_ROOT, `--remote-debugging-port=${DEBUG_PORT}`, `--user-data-dir=${userDataDir}`],
    { env }
  )
  electron.stdout?.on('data', (d: Buffer) => (electronLog += d.toString()))
  electron.stderr?.on('data', (d: Buffer) => (electronLog += d.toString()))

  let browser: Browser | null = null
  try {
    await waitForPage()
    browser = await puppeteer.connect({ browserURL: `http://127.0.0.1:${DEBUG_PORT}` })
    const pages = await browser.pages()
    const page: Page = pages[0]
    await page.bringToFront()
    focusWindow(electron.pid ?? 0)

    await page.waitForFunction(
      () => !!(document.querySelector('#app') as { __vue_app__?: unknown })?.__vue_app__,
      { timeout: 30000 }
    )

    // 1. 设置面板 → 本地终端分区
    await page.evaluate(() => {
      const btn = document.querySelector('.settings-entry-btn') as HTMLElement | null
      btn?.dispatchEvent(new MouseEvent('click', { bubbles: true }))
    })
    await page.waitForSelector('.settings-window', { timeout: 10000 })
    await page.evaluate(() => {
      const items = Array.from(document.querySelectorAll('.nav-item'))
      const hit = items.find((el) => el.textContent?.trim() === '本地终端')
      hit?.dispatchEvent(new MouseEvent('click', { bubbles: true }))
    })
    await new Promise((r) => setTimeout(r, 800))
    const localSection = await page.evaluate(() => {
      const card = document.querySelector('.settings-scroll')
      const options = Array.from(document.querySelectorAll('.el-select-dropdown__item')).map((el) =>
        el.textContent?.trim()
      )
      return {
        text: (card?.textContent ?? '').replace(/\s+/g, ' ').slice(0, 400),
        options
      }
    })
    console.log('[verify] 本地终端设置分区:', JSON.stringify(localSection))
    await page.screenshot({ path: '/tmp/terminalx-local-settings.png' })

    // 关闭设置
    await page.evaluate(() => {
      const btn = document.querySelector('.settings-window .close-btn') as HTMLElement | null
      btn?.dispatchEvent(new MouseEvent('click', { bubbles: true }))
    })
    await new Promise((r) => setTimeout(r, 500))

    // 2. 连接中心 → 新建本地终端
    await page.evaluate(() => {
      const btn = Array.from(document.querySelectorAll('.workspace-toolbar-actions button')).find(
        (b) => b.textContent?.includes('新建本地终端')
      )
      btn?.dispatchEvent(new MouseEvent('click', { bubbles: true }))
    })
    await new Promise((r) => setTimeout(r, 1500))
    console.log('[verify] 新建本地终端后:', JSON.stringify(await paneSummary(page)))

    await focusTerminal(page)
    await page.keyboard.type('echo verify-local-ok')
    await page.keyboard.press('Enter')
    await new Promise((r) => setTimeout(r, 1200))
    console.log('[verify] 执行命令后:', JSON.stringify(await paneSummary(page)))
    await page.screenshot({ path: '/tmp/terminalx-local-terminal.png' })

    // 3. 命令面板 → 新建本地终端
    await page.evaluate(() => {
      document.dispatchEvent(
        new KeyboardEvent('keydown', { key: 'k', metaKey: true, bubbles: true })
      )
    })
    await page.waitForSelector('.cmd-palette', { timeout: 10000 })
    await page.evaluate(() => {
      const input = document.querySelector('.cmd-input') as HTMLInputElement | null
      if (!input) return
      input.value = '本地'
      input.dispatchEvent(new Event('input', { bubbles: true }))
    })
    await new Promise((r) => setTimeout(r, 400))
    const palette = await page.evaluate(() =>
      Array.from(document.querySelectorAll('.cmd-item')).map((el) => ({
        label: el.querySelector('.cmd-label')?.textContent?.trim(),
        desc: el.querySelector('.cmd-desc')?.textContent?.trim(),
        category: el.querySelector('.cmd-category')?.textContent?.trim()
      }))
    )
    console.log('[verify] 命令面板结果:', JSON.stringify(palette))
    await page.evaluate(() => {
      const items = Array.from(document.querySelectorAll('.cmd-item'))
      const hit = items.find((el) => el.textContent?.includes('新建本地终端'))
      hit?.dispatchEvent(new MouseEvent('click', { bubbles: true }))
    })
    await new Promise((r) => setTimeout(r, 1500))
    const tabs = await page.evaluate(() =>
      Array.from(document.querySelectorAll('.tab-bar .tab .tab-title')).map((el) =>
        el.textContent?.trim()
      )
    )
    console.log('[verify] 命令面板新建后的标签:', JSON.stringify(tabs))

    // 4. 空窗格选择器里的本地终端条目
    await page.evaluate(() => {
      document.dispatchEvent(
        new KeyboardEvent('keydown', { key: 't', metaKey: true, bubbles: true })
      )
    })
    await new Promise((r) => setTimeout(r, 800))
    const pickerEntry = await page.evaluate(() => {
      const btn = Array.from(document.querySelectorAll('.pane-empty button')).find((b) =>
        b.textContent?.includes('选择连接')
      )
      btn?.dispatchEvent(new MouseEvent('click', { bubbles: true }))
      return Boolean(btn)
    })
    await new Promise((r) => setTimeout(r, 500))
    const pickerItems = await page.evaluate(() =>
      Array.from(document.querySelectorAll('.pane-picker-local')).map((el) =>
        el.textContent?.trim()
      )
    )
    console.log(
      '[verify] 空窗格选择器入口存在:',
      pickerEntry,
      '本地条目:',
      JSON.stringify(pickerItems)
    )
    await page.screenshot({ path: '/tmp/terminalx-local-picker.png' })

    // 5. exit → 会话已结束 → 重新打开
    await page.evaluate(() => {
      const item = document.querySelector('.pane-picker-local') as HTMLElement | null
      item?.dispatchEvent(new MouseEvent('click', { bubbles: true }))
    })
    await new Promise((r) => setTimeout(r, 1500))
    await focusTerminal(page)
    await page.keyboard.type('exit')
    await page.keyboard.press('Enter')
    await new Promise((r) => setTimeout(r, 1500))
    console.log('[verify] 退出 shell 后:', JSON.stringify(await paneSummary(page)))
    await page.screenshot({ path: '/tmp/terminalx-local-ended.png' })

    await page.evaluate(() => {
      const btn = Array.from(document.querySelectorAll('.pane-state button')).find((b) =>
        b.textContent?.includes('重新打开')
      )
      btn?.dispatchEvent(new MouseEvent('click', { bubbles: true }))
    })
    await new Promise((r) => setTimeout(r, 1500))
    console.log('[verify] 重新打开后:', JSON.stringify(await paneSummary(page)))

    // 6. 本地会话不进入 SSH 会话列表
    const sessions = await page.evaluate(() => window.api.listSessions())
    console.log('[verify] SSH 会话列表（应为空）:', JSON.stringify(sessions))
  } finally {
    await browser?.disconnect()
    electron.kill()
    if (userDataDir) rmSync(userDataDir, { recursive: true, force: true })
    if (electronLog) console.log('[verify] electron 日志尾部:\n' + electronLog.slice(-3000))
  }
}

main().catch((err) => {
  console.error('[verify] 失败:', err)
  process.exit(1)
})
