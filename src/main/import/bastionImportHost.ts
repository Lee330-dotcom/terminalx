import {
  BrowserWindow,
  dialog,
  session,
  shell,
  systemPreferences,
  type OpenDialogOptions
} from 'electron'
import { existsSync } from 'fs'
import { promises as fs } from 'fs'
import { homedir, tmpdir } from 'os'
import { basename, dirname, join } from 'path'
import { BastionImportProgress, BastionImportResult, BastionImportStage } from '@shared/types'
import { generateKeyPair } from '../ssh/keyManager'
import {
  PageKeyPageState,
  pageClickByText,
  pageClickDialogButton,
  pageClickTopRightButton,
  pageFillKeyForm,
  pageHasText,
  pageHideHint,
  pageKeyFormState,
  pageKeyPageState,
  pageLoginState,
  pageShowHint
} from './bastionPage'
import { readZipEntries } from './zipExtract'

const BASTION_URL = 'https://pum.haier.net/shterm/'
const BASTION_KEY_HASH = '#/loginuser/sshkey'
const BASTION_PARTITION = 'persist:terminalx-bastion'
const TRUSTED_HOSTS = new Set(['pum.haier.net', '10.132.0.70'])
const LOGIN_HINT = '请登录堡垒机，登录后将自动继续导入'

function isTrustedMediaOrigin(origin: string | null | undefined): boolean {
  if (!origin) return false
  try {
    const { hostname } = new URL(origin)
    return (
      TRUSTED_HOSTS.has(hostname) || hostname === 'haier.net' || hostname.endsWith('.haier.net')
    )
  } catch {
    return false
  }
}

async function ensureMediaAccess(types: Array<'video' | 'audio'>): Promise<boolean> {
  if (process.platform !== 'darwin') return true
  for (const type of types) {
    const mediaType = type === 'video' ? 'camera' : 'microphone'
    const status = systemPreferences.getMediaAccessStatus(mediaType)
    if (status === 'granted') continue
    if (status === 'denied' || status === 'restricted') return false
    if (!(await systemPreferences.askForMediaAccess(mediaType))) return false
  }
  return true
}
const KEY_FORM_ERRORS = [
  '密钥串格式错误',
  '密钥串不能为空',
  '参数不全',
  '已存在相同密钥串',
  '已存在相同',
  '标识不允许为空',
  '密钥信息不允许为空',
  '创建失败',
  '新增失败',
  '格式错误'
]
const KEY_FORM_SUCCESS = ['添加成功', '新增成功', '增加成功', '保存成功', '操作成功']

class BastionCancelledError extends Error {
  constructor() {
    super('已取消')
    this.name = 'BastionCancelledError'
  }
}

interface ActiveRun {
  win: BrowserWindow
  closed: boolean
  closeWaiters: Array<() => void>
}

let activeRun: ActiveRun | null = null

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms))
}

/** 把自包含 DOM 助手序列化成可注入页面的脚本调用 */
function callScript(fn: { toString(): string }, args: unknown[]): string {
  const parts = args.map((arg) => {
    const json = JSON.stringify(arg)
    return json === undefined ? 'undefined' : json
  })
  return `(${fn.toString()})(${parts.join(',')})`
}

async function execPage<T>(run: ActiveRun, script: string): Promise<T> {
  if (run.closed || run.win.isDestroyed()) throw new BastionCancelledError()
  return (await run.win.webContents.executeJavaScript(script, true)) as T
}

async function waitFor<T>(
  run: ActiveRun,
  check: () => Promise<T | null | undefined | false>,
  timeoutMs: number,
  intervalMs = 400
): Promise<T | null> {
  const deadline = Date.now() + timeoutMs
  while (Date.now() < deadline) {
    if (run.closed) throw new BastionCancelledError()
    try {
      const value = await check()
      if (value) return value
    } catch (err) {
      if (err instanceof BastionCancelledError) throw err
      // 页面跳转期间执行上下文可能失效，下一轮重试
    }
    await sleep(intervalMs)
  }
  return null
}

async function waitForClick(
  run: ActiveRun,
  texts: string | string[],
  options: Record<string, unknown>,
  timeoutMs: number
): Promise<boolean> {
  const script = callScript(pageClickByText, [texts, options])
  const hit = await waitFor(
    run,
    async () => (await execPage<boolean>(run, script)) || null,
    timeoutMs,
    400
  )
  return hit === true
}

async function loadBastionPage(run: ActiveRun): Promise<void> {
  const wc = run.win.webContents
  await new Promise<void>((resolve, reject) => {
    let settled = false
    const finish = (err?: Error): void => {
      if (settled) return
      settled = true
      clearTimeout(timer)
      wc.removeListener('did-fail-load', onFail)
      wc.removeListener('did-finish-load', onLoad)
      if (err) reject(err)
      else resolve()
    }
    const timer = setTimeout(() => finish(new Error('堡垒机页面加载超时')), 30000)
    const onFail = (
      _e: Electron.Event,
      code: number,
      desc: string,
      _url: string,
      isMainFrame: boolean
    ): void => {
      if (!isMainFrame) return
      if (code === -3) return
      finish(new Error(`堡垒机页面加载失败：${desc || code}`))
    }
    const onLoad = (): void => finish()
    wc.on('did-fail-load', onFail)
    wc.once('did-finish-load', onLoad)
    run.closeWaiters.push(() => finish(new BastionCancelledError()))
    void run.win.loadURL(BASTION_URL).catch((err) => {
      const msg = err instanceof Error ? err.message : String(err)
      if (/ERR_ABORTED/.test(msg)) return
      finish(new Error(`堡垒机页面加载失败：${msg}`))
    })
  })
  if (run.closed) throw new BastionCancelledError()
}

async function waitForLogin(
  run: ActiveRun,
  emit: (stage: BastionImportStage) => void
): Promise<void> {
  let prompted = false
  let lastState = ''
  while (true) {
    if (run.closed) throw new BastionCancelledError()
    let state = 'unknown'
    try {
      state = await execPage<string>(run, callScript(pageLoginState, []))
    } catch {
      state = 'unknown'
    }
    if (state !== lastState) {
      lastState = state
    }
    if (state === 'logged-in') {
      try {
        await execPage(run, callScript(pageHideHint, []))
      } catch {
        // 忽略
      }
      if (!run.win.isDestroyed()) run.win.setTitle('堡垒机一键导入')
      return
    }
    if (state === 'login' || state === 'loading') {
      // 尚未登录（含登录页加载中）：先提示用户，在打开的窗口里完成登录
      if (!prompted) {
        prompted = true
        emit('login-required')
        if (!run.win.isDestroyed()) run.win.setTitle('堡垒机一键导入 - 请登录')
      }
      try {
        await execPage(run, callScript(pageShowHint, [LOGIN_HINT]))
      } catch {
        // 忽略
      }
    }
    await sleep(700)
  }
}

function prepareDownload(
  run: ActiveRun,
  dir: string
): { promise: Promise<string>; dispose: () => void } {
  const ses = run.win.webContents.session
  let settled = false
  let resolveDone!: (filePath: string) => void
  let rejectDone!: (err: Error) => void
  const promise = new Promise<string>((resolve, reject) => {
    resolveDone = resolve
    rejectDone = reject
  })
  void promise.catch(() => {
    // 防止调用方未及时等待时出现未处理拒绝
  })
  const onWillDownload = (
    _event: Electron.Event,
    item: Electron.DownloadItem,
    webContents: Electron.WebContents
  ): void => {
    if (webContents && webContents.id !== run.win.webContents.id) return
    const rawName = item.getFilename() || 'Xshell.csv'
    const name = basename(rawName) || 'Xshell.csv'
    const targetPath = join(dir, name)
    item.setSavePath(targetPath)
    item.once('done', (_e, state) => {
      if (settled) return
      settled = true
      if (state === 'completed') resolveDone(targetPath)
      else rejectDone(new Error(state === 'cancelled' ? '导出下载已取消' : '导出文件下载失败'))
    })
  }
  ses.on('will-download', onWillDownload)
  run.closeWaiters.push(() => {
    if (settled) return
    settled = true
    rejectDone(new BastionCancelledError())
  })
  return {
    promise,
    dispose: () => {
      ses.removeListener('will-download', onWillDownload)
    }
  }
}

async function waitPromise<T>(
  run: ActiveRun,
  promise: Promise<T>,
  timeoutMs: number
): Promise<T | null> {
  return new Promise<T | null>((resolve, reject) => {
    let settled = false
    const timer = setTimeout(() => {
      if (settled) return
      settled = true
      resolve(null)
    }, timeoutMs)
    const checkClosed = (): void => {
      if (settled) return
      settled = true
      clearTimeout(timer)
      reject(new BastionCancelledError())
    }
    run.closeWaiters.push(checkClosed)
    promise.then(
      (value) => {
        if (settled) return
        settled = true
        clearTimeout(timer)
        resolve(value)
      },
      (err) => {
        if (settled) return
        settled = true
        clearTimeout(timer)
        reject(err)
      }
    )
  })
}

async function resolveExportedCsv(downloadPath: string): Promise<string> {
  const buf = await fs.readFile(downloadPath)
  if (buf.length < 4 || buf[0] !== 0x50 || buf[1] !== 0x4b) return downloadPath
  const entries = readZipEntries(buf)
  const csvEntry =
    entries.find((e) => basename(e.name).toLowerCase() === 'xshell.csv') ??
    entries.find((e) => /\.csv$/i.test(e.name))
  if (!csvEntry) throw new Error('导出压缩包中未找到 Xshell.csv')
  const csvPath = join(dirname(downloadPath), basename(csvEntry.name))
  await fs.writeFile(csvPath, csvEntry.data)
  return csvPath
}

/** 登录后可能停在密钥管理等深链路由，导出前先回到主页面 */
async function ensureMainRoute(run: ActiveRun): Promise<void> {
  let hash = ''
  try {
    hash = await execPage<string>(run, 'location.hash')
  } catch {
    return
  }
  if (!hash || hash === '#' || hash === '#/') return
  if (/resourceaccess/i.test(hash)) return
  try {
    await execPage(run, "location.hash = '#/'")
  } catch {
    return
  }
  await sleep(900)
}

async function exportConfigCsv(
  run: ActiveRun,
  emit: (stage: BastionImportStage) => void
): Promise<string> {
  emit('exporting')
  const downloadDir = join(tmpdir(), `terminalx-bastion-${Date.now()}`)
  await fs.mkdir(downloadDir, { recursive: true })
  const download = prepareDownload(run, downloadDir)
  try {
    // 页面可能直接展示导出按钮；否则先进入“访问资产”页
    let clickedExport = await waitForClick(run, ['导出透传访问配置'], { exact: true }, 2500)
    if (!clickedExport) {
      const enteredAssets = await waitForClick(run, ['访问资产', '资产访问'], { exact: true }, 4000)
      if (enteredAssets) {
        await sleep(1200)
        clickedExport = await waitForClick(run, ['导出透传访问配置'], { exact: true }, 2500)
      }
    }
    if (!clickedExport) {
      const clickedRoot = await waitForClick(run, ['root'], { exact: true }, 8000)
      const clickedRootFallback = clickedRoot
        ? true
        : await waitForClick(run, ['root'], { exact: false }, 2000)
      if (clickedRootFallback) await sleep(600)
      clickedExport = await waitForClick(run, ['导出透传访问配置'], { exact: true }, 8000)
      if (!clickedExport) {
        clickedExport = await waitForClick(run, ['导出透传'], { exact: false }, 3000)
      }
    }
    if (!clickedExport) {
      throw new Error('未找到“导出透传访问配置”入口')
    }

    let filePath = await waitPromise(run, download.promise, 6000)
    if (!filePath) {
      // 部分版本点击后会弹确认框
      const confirmLabels = ['确定', '确认', '导出', '下载', '是']
      let confirmHit = false
      try {
        confirmHit = await execPage<boolean>(
          run,
          callScript(pageClickDialogButton, [confirmLabels])
        )
      } catch {
        confirmHit = false
      }
      if (!confirmHit) {
        confirmHit = await waitForClick(run, confirmLabels, { exact: true }, 2000)
      }
      if (confirmHit) filePath = await waitPromise(run, download.promise, 20000)
    }
    if (!filePath) filePath = await waitPromise(run, download.promise, 10000)
    if (!filePath) throw new Error('未捕获到导出的配置文件')
    const csvPath = await resolveExportedCsv(filePath)
    emit('exported')
    return csvPath
  } finally {
    download.dispose()
  }
}

async function dismissOverlay(run: ActiveRun): Promise<void> {
  try {
    await execPage(
      run,
      `(() => {
        window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
        document.body && document.body.dispatchEvent(new MouseEvent('click', { bubbles: true }));
        return true;
      })()`
    )
  } catch {
    // 忽略
  }
}

async function goToKeyPage(run: ActiveRun): Promise<void> {
  const isOnKeyPage = async (): Promise<boolean> => {
    const state = await execPage<PageKeyPageState>(run, callScript(pageKeyPageState, []))
    return Boolean(state && state.onPage)
  }
  try {
    if (await isOnKeyPage()) return
  } catch {
    // 继续
  }

  // 1) 页面上直接可见的入口
  if (await waitForClick(run, ['账号设置'], { exact: true }, 1500)) {
    if (await waitForClick(run, ['密钥管理'], { exact: true }, 5000)) {
      if (await waitFor(run, async () => (await isOnKeyPage()) || null, 6000)) return
    }
    try {
      if (await isOnKeyPage()) return
    } catch {
      // 继续
    }
  } else if (await waitForClick(run, ['密钥管理'], { exact: true }, 800)) {
    if (await waitFor(run, async () => (await isOnKeyPage()) || null, 6000)) return
  }

  // 2) 右上角按钮下拉：按用户路径先点第二个，再兜底其他位置
  for (const index of [2, 1, 3, 4]) {
    try {
      const clicked = await execPage<boolean>(run, callScript(pageClickTopRightButton, [index]))
      if (!clicked) continue
    } catch {
      continue
    }
    await sleep(450)
    const accountClicked = await waitForClick(run, ['账号设置'], { exact: true }, 1500)
    if (accountClicked) {
      if (await waitForClick(run, ['密钥管理'], { exact: true }, 5000)) {
        if (await waitFor(run, async () => (await isOnKeyPage()) || null, 6000)) return
      }
      try {
        if (await isOnKeyPage()) return
      } catch {
        // 继续
      }
    } else {
      const keyClicked = await waitForClick(run, ['密钥管理'], { exact: true }, 800)
      if (keyClicked) {
        if (await waitFor(run, async () => (await isOnKeyPage()) || null, 6000)) return
      }
    }
    await dismissOverlay(run)
    await sleep(250)
  }

  // 3) 直达已知路由（ConnectionFormDialog 中也使用该地址）
  try {
    await execPage(
      run,
      `(() => { location.hash = ${JSON.stringify(BASTION_KEY_HASH)}; return true; })()`
    )
  } catch {
    // 忽略
  }
  const arrived = await waitFor(run, async () => (await isOnKeyPage()) || null, 10000)
  if (!arrived) throw new Error('未找到“密钥管理”入口')
}

async function waitForKeysState(run: ActiveRun): Promise<PageKeyPageState> {
  const start = Date.now()
  let last: PageKeyPageState = { onPage: false, hasKeys: false, empty: false, hasAddButton: false }
  let settledSince = 0
  let emptySince = 0
  let sawContent = false
  while (Date.now() - start < 15000) {
    if (run.closed) throw new BastionCancelledError()
    try {
      last = await execPage<PageKeyPageState>(run, callScript(pageKeyPageState, []))
    } catch {
      // 忽略跳转瞬间的失败
    }
    if (last.onPage && (last.hasKeys || last.empty || last.hasAddButton)) {
      sawContent = true
      if (last.hasKeys) return last
      if (last.empty) {
        // 列表加载完成前可能短暂显示“暂无数据”，需稳定等待一段时间
        if (!emptySince) emptySince = Date.now()
        if (Date.now() - emptySince > 2500) return last
      } else {
        emptySince = 0
      }
      if (!settledSince) settledSince = Date.now()
      if (Date.now() - settledSince > 4000) return last
    } else {
      settledSince = 0
      emptySince = 0
    }
    await sleep(400)
  }
  if (!sawContent) throw new Error('密钥管理页面加载超时')
  return last
}

async function validatePrivateKey(privateKeyPath: string): Promise<void> {
  let head = ''
  try {
    const fh = await fs.open(privateKeyPath, 'r')
    try {
      const buf = Buffer.alloc(4096)
      const { bytesRead } = await fh.read(buf, 0, buf.length, 0)
      head = buf.subarray(0, bytesRead).toString('utf8')
    } finally {
      await fh.close()
    }
  } catch (err) {
    throw new Error(`无法读取私钥文件：${err instanceof Error ? err.message : String(err)}`)
  }
  if (!/-----BEGIN [A-Z ]*PRIVATE KEY-----/.test(head)) {
    throw new Error('所选文件不是有效的私钥文件')
  }
}

function keyTitle(now = new Date()): string {
  const pad = (n: number): string => String(n).padStart(2, '0')
  return (
    `terminalx-bastion-${now.getFullYear()}${pad(now.getMonth() + 1)}${pad(now.getDate())}` +
    `-${pad(now.getHours())}${pad(now.getMinutes())}${pad(now.getSeconds())}`
  )
}

async function pickExistingPrivateKey(run: ActiveRun): Promise<string> {
  const sshDir = join(homedir(), '.ssh')
  const options: OpenDialogOptions = {
    title: '选择与堡垒机密钥对应的私钥文件',
    message: '堡垒机已有密钥，请选择本机对应的私钥文件',
    defaultPath: existsSync(sshDir) ? sshDir : homedir(),
    properties: ['openFile', 'showHiddenFiles']
  }
  const result = run.win.isDestroyed()
    ? await dialog.showOpenDialog(options)
    : await dialog.showOpenDialog(run.win, options)
  if (run.closed) throw new BastionCancelledError()
  if (result.canceled || !result.filePaths[0]) throw new BastionCancelledError()
  const privateKeyPath = result.filePaths[0]
  await validatePrivateKey(privateKeyPath)
  return privateKeyPath
}

async function createAndUploadKey(
  run: ActiveRun,
  emit: (stage: BastionImportStage) => void
): Promise<string> {
  emit('key-generating')
  const title = keyTitle()
  const clickedNew = await waitForClick(
    run,
    ['新建', '新增密钥', '新建密钥', '新增', '增加密钥串'],
    { exact: true },
    6000
  )
  if (!clickedNew) throw new Error('未找到“新建”按钮')

  const pair = generateKeyPair({ hostHint: 'bastion', bits: 4096 })
  let filled = { title: false, key: false }
  const fillDeadline = Date.now() + 6000
  while (Date.now() < fillDeadline) {
    if (run.closed) throw new BastionCancelledError()
    try {
      filled = await execPage<{ title: boolean; key: boolean }>(
        run,
        callScript(pageFillKeyForm, [pair.publicKey, title])
      )
    } catch {
      filled = { title: false, key: false }
    }
    if (filled.key) break
    await sleep(400)
  }
  if (!filled.key) throw new Error('未找到“密钥串”输入框')

  const submitLabels = ['增加', '保存', '确定', '确认', '新建密钥', '创建', '提交']
  let submitted = false
  try {
    submitted = await execPage<boolean>(run, callScript(pageClickDialogButton, [submitLabels]))
  } catch {
    submitted = false
  }
  if (!submitted) submitted = await waitForClick(run, submitLabels, { exact: true }, 2000)
  if (!submitted) throw new Error('未找到保存密钥按钮')

  const deadline = Date.now() + 12000
  let sawFormOpen = false
  while (Date.now() < deadline) {
    if (run.closed) throw new BastionCancelledError()
    let formOpen: boolean | null = null
    try {
      const formState = await execPage<{ open: boolean }>(run, callScript(pageKeyFormState, []))
      formOpen = formState.open
    } catch {
      formOpen = null
    }
    if (formOpen) {
      if (formOpen) sawFormOpen = true
      let errorLabel: string | null = null
      for (const label of KEY_FORM_ERRORS) {
        try {
          const hit = await execPage<boolean>(run, callScript(pageHasText, [[label], false]))
          if (hit) {
            errorLabel = label
            break
          }
        } catch {
          // 忽略
        }
      }
      if (errorLabel) throw new Error(`添加密钥失败：${errorLabel}`)
      let successVisible = false
      try {
        successVisible = await execPage<boolean>(
          run,
          callScript(pageHasText, [[title, ...KEY_FORM_SUCCESS], false])
        )
      } catch {
        successVisible = false
      }
      if (successVisible) {
        emit('key-created')
        return pair.privateKeyPath
      }
      if (sawFormOpen && !formOpen) {
        emit('key-created')
        return pair.privateKeyPath
      }
    }
    await sleep(500)
  }
  // 超时前最后检查一次错误文案，便于给出可读原因
  for (const label of KEY_FORM_ERRORS) {
    try {
      if (await execPage<boolean>(run, callScript(pageHasText, [[label], false]))) {
        throw new Error(`添加密钥失败：${label}`)
      }
    } catch (err) {
      if (err instanceof Error && err.message.startsWith('添加密钥失败')) throw err
    }
  }
  throw new Error('添加密钥超时，请检查堡垒机页面')
}

export async function runBastionOneClick(
  parent: BrowserWindow | null,
  onProgress: (progress: BastionImportProgress) => void
): Promise<BastionImportResult> {
  if (activeRun) return { ok: false, error: '已有正在进行的堡垒机导入' }
  const emit = (stage: BastionImportStage): void => {
    onProgress({ stage })
  }
  emit('opening')

  const ses = session.fromPartition(BASTION_PARTITION)
  ses.setCertificateVerifyProc((request, callback) => {
    if (TRUSTED_HOSTS.has(request.hostname)) callback(0)
    else callback(-3)
  })
  ses.setPermissionRequestHandler((_wc, permission, callback, details) => {
    if (permission !== 'media') {
      callback(false)
      return
    }
    const securityOrigin = 'securityOrigin' in details ? details.securityOrigin : undefined
    const originTrusted =
      isTrustedMediaOrigin(securityOrigin) || isTrustedMediaOrigin(details.requestingUrl)
    const mediaTypes = 'mediaTypes' in details ? (details.mediaTypes ?? []) : []
    if (!originTrusted || mediaTypes.length === 0) {
      callback(false)
      return
    }
    void ensureMediaAccess(mediaTypes).then(
      (ok) => callback(ok),
      () => callback(false)
    )
  })

  const win = new BrowserWindow({
    width: 1180,
    height: 820,
    parent: parent && !parent.isDestroyed() ? parent : undefined,
    modal: false,
    title: '堡垒机一键导入',
    autoHideMenuBar: true,
    webPreferences: {
      partition: BASTION_PARTITION,
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true
    }
  })
  const run: ActiveRun = { win, closed: false, closeWaiters: [] }
  activeRun = run
  win.on('closed', () => {
    run.closed = true
    for (const waiter of run.closeWaiters.splice(0)) waiter()
  })
  win.webContents.setWindowOpenHandler(({ url }) => {
    try {
      const target = new URL(url)
      if (target.protocol === 'https:' || target.protocol === 'http:') {
        const currentHost = new URL(win.webContents.getURL() || BASTION_URL).host
        if (target.host === currentHost) {
          setImmediate(() => {
            if (!win.isDestroyed()) void win.loadURL(target.toString())
          })
        } else {
          void shell.openExternal(target.toString())
        }
      }
    } catch {
      // 非法 URL：直接忽略
    }
    return { action: 'deny' }
  })

  try {
    await loadBastionPage(run)
    await waitForLogin(run, emit)
    emit('logged-in')
    await ensureMainRoute(run)

    const filePath = await exportConfigCsv(run, emit)

    emit('key-page')
    await goToKeyPage(run)
    const keyState = await waitForKeysState(run)

    if (keyState.hasKeys) {
      emit('key-select-file')
      const privateKeyPath = await pickExistingPrivateKey(run)
      return { ok: true, filePath, privateKeyPath, keyMode: 'existing' }
    }

    const privateKeyPath = await createAndUploadKey(run, emit)
    return { ok: true, filePath, privateKeyPath, keyMode: 'generated' }
  } catch (err) {
    if (err instanceof BastionCancelledError || run.closed) {
      return { ok: false, cancelled: true }
    }
    return { ok: false, error: err instanceof Error ? err.message : String(err) }
  } finally {
    activeRun = null
    if (!win.isDestroyed()) {
      try {
        win.close()
      } catch {
        // 忽略
      }
    }
  }
}
