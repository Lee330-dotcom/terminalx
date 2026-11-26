import { describe, it, expect, beforeAll, afterAll } from 'vitest'
import { spawn, ChildProcess, execFileSync } from 'child_process'
import { promises as fs } from 'fs'
import { tmpdir } from 'os'
import { join, resolve } from 'path'
import puppeteer, { Browser, Page } from 'puppeteer-core'

const DEBUG_PORT = 9351
const ELECTRON_BIN = resolve('node_modules/electron/dist/Electron.app/Contents/MacOS/Electron')
const APP_ROOT = resolve('.')

let electron: ChildProcess | null = null
let browser: Browser | null = null
let userDataDir: string
let electronLog = ''

function sleep(ms: number): Promise<void> {
  return new Promise((r) => setTimeout(r, ms))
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
    await sleep(300)
  }
  throw new Error('timeout waiting for electron page')
}

/** 窗口被遮挡时 xterm 不渲染，需要置前 */
function focusWindow(pid: number): void {
  if (!pid) return
  try {
    execFileSync('osascript', [
      '-e',
      `tell application "System Events" to tell (first process whose unix id is ${pid})
         set frontmost to true
         set value of attribute "AXMinimized" to false
       end tell`
    ])
  } catch {
    /* 无辅助功能权限时忽略 */
  }
}

beforeAll(async () => {
  userDataDir = await fs.mkdtemp(join(tmpdir(), 'terminalx-local-e2e-'))
  const env: Record<string, string | undefined> = {
    ...process.env,
    NODE_TLS_REJECT_UNAUTHORIZED: '0'
  }
  delete env.ELECTRON_RUN_AS_NODE
  electron = spawn(
    ELECTRON_BIN,
    [APP_ROOT, `--remote-debugging-port=${DEBUG_PORT}`, `--user-data-dir=${userDataDir}`],
    { env }
  )
  electron.stdout?.on('data', (d) => (electronLog += d.toString()))
  electron.stderr?.on('data', (d) => (electronLog += d.toString()))
  await waitForPage()
  browser = await puppeteer.connect({ browserURL: `http://127.0.0.1:${DEBUG_PORT}` })
  focusWindow(electron.pid ?? 0)
}, 60000)

afterAll(async () => {
  await browser?.disconnect()
  const proc = electron
  electron = null
  proc?.kill()
  if (userDataDir) await fs.rm(userDataDir, { recursive: true, force: true })
})

async function getPage(): Promise<Page> {
  const pages = await browser!.pages()
  const page = pages[0]
  await page.bringToFront()
  focusWindow(electron?.pid ?? 0)
  return page
}

/** 激活标签里的第一个窗格 */
async function activePaneText(page: Page): Promise<string> {
  return page.evaluate(() => {
    const panel = Array.from(document.querySelectorAll('.tab-panel')).find(
      (el) => getComputedStyle(el).display !== 'none'
    )
    return panel?.querySelector('.pane')?.textContent ?? ''
  })
}

/** 从连接中心点击「新建本地终端」 */
async function openLocalFromCenter(page: Page): Promise<void> {
  await page.evaluate(() => {
    const btn = Array.from(document.querySelectorAll('.workspace-toolbar-actions button')).find(
      (b) => b.textContent?.includes('新建本地终端')
    )
    if (!btn) throw new Error('local terminal button not found')
    btn.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true }))
  })
}

/** 等待本地终端出现并渲染出终端内容 */
async function waitLocalTerminal(page: Page): Promise<void> {
  await page.waitForFunction(
    () => {
      const panel = Array.from(document.querySelectorAll('.tab-panel')).find(
        (el) => getComputedStyle(el).display !== 'none'
      )
      const pane = panel?.querySelector('.pane')
      if (!pane) return false
      if (!pane.querySelector('.pane-badge')) return false
      return (pane.querySelector('.xterm-rows')?.textContent ?? '').length > 0
    },
    { timeout: 20000, polling: 300 }
  )
}

describe('A9 本地终端', () => {
  it('连接中心可新建本地终端，窗格带「本地」徽标且能执行命令', async () => {
    const page = await getPage()
    await openLocalFromCenter(page)
    await waitLocalTerminal(page)

    const paneText = await activePaneText(page)
    expect(paneText).toContain('本地')

    // 真实键盘输入：走 xterm onData → IPC → 本地 PTY
    await page.click('.terminal-container')
    await page.keyboard.type('echo hello-tx')
    await page.keyboard.press('Enter')
    await page.waitForFunction(
      () => document.querySelector('.xterm-rows')?.textContent?.includes('hello-tx'),
      { timeout: 15000 }
    )
  })

  it('本地会话不进入 SSH 会话列表（AI 与 MCP 工具面的边界）', async () => {
    const page = await getPage()
    const sessions = await page.evaluate(() => window.api.listSessions())
    expect(Array.isArray(sessions)).toBe(true)
    expect(sessions).toHaveLength(0)
  })

  it('本地窗格不显示 AI 摘要入口', async () => {
    const page = await getPage()
    const hasSummary = await page.evaluate(() => Boolean(document.querySelector('.ai-summary-btn')))
    expect(hasSummary).toBe(false)
  })

  it('退出 shell 后显示会话已结束，重新打开可恢复', async () => {
    const page = await getPage()
    await page.click('.terminal-container')
    await page.keyboard.type('exit')
    await page.keyboard.press('Enter')

    await page.waitForFunction(
      () => document.querySelector('.pane-state')?.textContent?.includes('会话已结束'),
      { timeout: 15000 }
    )

    // 点击「重新打开」：应开出新的本地会话
    await page.evaluate(() => {
      const btn = Array.from(document.querySelectorAll('.pane-state button')).find((b) =>
        b.textContent?.includes('重新打开')
      )
      if (!btn) throw new Error('reopen button not found')
      btn.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true }))
    })
    await waitLocalTerminal(page)

    await page.click('.terminal-container')
    await page.keyboard.type('echo again-tx')
    await page.keyboard.press('Enter')
    await page.waitForFunction(
      () => document.querySelector('.xterm-rows')?.textContent?.includes('again-tx'),
      { timeout: 15000 }
    )
  })
})
