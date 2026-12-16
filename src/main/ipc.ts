import { ipcMain, dialog, BrowserWindow, app, shell } from 'electron'
import { promises as fs } from 'fs'
import {
  AiAnalysisRequest,
  AiChatConversation,
  AiChatStartRequest,
  BatchAiStartRequest,
  ConnectionInput,
  IpcChannels,
  ImportApplyRequest,
  ImportPreviewRequest,
  McpClientServerInput,
  ProbeTarget,
  RecordingAiStartRequest,
  RunbookStartRequest,
  Settings,
  SftpAiStartRequest,
  SnippetInput,
  TunnelInput
} from '@shared/types'
import { AppContext } from './appContext'
import { probeTargets } from './ssh/latencyProbe'
import { describeSshError, testConnect } from './ssh/connectionManager'
import { buildConnectConfigFromInput } from './ssh/config'
import { generateKeyPair, scanSshKeys } from './ssh/keyManager'
import { parseKnownHosts } from './ssh/hostKeyUtils'
import { applySystemSettings, applyWindowUi } from './uiSettings'
import { buildPreview, TEMPLATE_CSV, toConnectionInputs } from './import/importService'
import { runBastionOneClick } from './import/bastionImportHost'
import { detectShells, resolveDefaultShell } from './local/shellDiscovery'
import { listLocalDir } from './local/localFsService'
import { saveZmodemFile } from './zmodem/saveService'
import {
  applyMcpAgentTool,
  listMcpAgentTools,
  previewMcpAgentTool
} from './mcp/agentIntegrationHost'

const MCP_SETTING_KEYS = ['mcpEnabled', 'mcpPort', 'mcpDisabledTools'] as const

function mcpSettingsChanged(patch: Partial<Omit<Settings, 'mcpToken'>>): boolean {
  return MCP_SETTING_KEYS.some((k) => k in patch)
}

export function registerIpcHandlers(ctx: AppContext): void {
  ipcMain.handle(IpcChannels.ping, () => 'pong')

  // ---- 连接与分组 ----
  ipcMain.handle(IpcChannels.connList, () =>
    ctx.connections.listConnectionsWithStatus((id) => ctx.ssh.isOnline(id))
  )
  ipcMain.handle(IpcChannels.connCreate, (_e, input) => ctx.connections.createConnection(input))
  ipcMain.handle(IpcChannels.connUpdate, (_e, id, input) =>
    ctx.connections.updateConnection(id, input)
  )
  ipcMain.handle(IpcChannels.connDelete, (_e, id) => ctx.connections.deleteConnection(id))
  ipcMain.handle(IpcChannels.connToggleFavorite, (_e, id) => ctx.connections.toggleFavorite(id))
  ipcMain.handle(IpcChannels.connProbe, (_e, targets: ProbeTarget[]) => probeTargets(targets))
  ipcMain.handle(IpcChannels.connClone, (_e, sourceId: string, input: ConnectionInput) =>
    ctx.connections.cloneConnection(sourceId, input)
  )

  // ---- 本机密钥 ----
  ipcMain.handle(IpcChannels.keyGenerate, (_e, opts?: { hostHint?: string; bits?: number }) =>
    generateKeyPair(opts)
  )
  ipcMain.handle(IpcChannels.keyScanSshDir, () => scanSshKeys())
  ipcMain.handle(IpcChannels.connTest, async (_e, input: ConnectionInput, existingId?: string) => {
    const started = Date.now()
    try {
      const fallback = existingId ? await ctx.connections.getSecret(existingId) : null
      const config = await buildConnectConfigFromInput(
        input,
        fallback,
        ctx.hostKeyOptions(input.host, input.port)
      )
      await testConnect(config)
      return { ok: true, durationMs: Date.now() - started }
    } catch (err) {
      return { ok: false, error: describeSshError(err as Error) }
    }
  })

  ipcMain.handle(IpcChannels.groupList, () => ctx.connections.listGroups())
  ipcMain.handle(IpcChannels.groupCreate, (_e, name) => ctx.connections.createGroup(name))
  ipcMain.handle(IpcChannels.groupUpdate, (_e, id, name) => ctx.connections.updateGroup(id, name))
  ipcMain.handle(IpcChannels.groupDelete, (_e, id) => ctx.connections.deleteGroup(id))

  // ---- 设置 ----
  ipcMain.handle(IpcChannels.settingsGet, () => ctx.settings.get())
  ipcMain.handle(IpcChannels.settingsUpdate, async (_e, patch) => {
    const result = await ctx.settings.update(patch)
    applySystemSettings(result)
    applyWindowUi(result)
    // 仅 MCP 相关字段变化时重启服务
    if (mcpSettingsChanged(patch)) {
      void ctx.mcp.restart().catch((err) => {
        console.error('MCP 服务重启失败:', err)
      })
    }
    if ('mcpClientServers' in patch) {
      void ctx.mcpClients.reload().catch((err) => {
        console.error('外部 MCP 客户端重载失败:', err)
      })
    }
    return result
  })
  ipcMain.handle(IpcChannels.settingsRegenerateToken, async () => {
    const token = await ctx.settings.regenerateToken()
    void ctx.mcp.restart().catch((err) => {
      console.error('MCP 服务重启失败:', err)
    })
    return token
  })
  ipcMain.handle(IpcChannels.settingsExport, async (e) => {
    const win = BrowserWindow.fromWebContents(e.sender)
    const settings = await ctx.settings.get()
    const date = new Date().toISOString().slice(0, 10)
    const opts = {
      defaultPath: `terminalx-settings-${date}.json`,
      filters: [{ name: 'JSON', extensions: ['json'] }]
    }
    const result = win ? await dialog.showSaveDialog(win, opts) : await dialog.showSaveDialog(opts)
    if (result.canceled || !result.filePath) return null
    await fs.writeFile(result.filePath, JSON.stringify(settings, null, 2), 'utf8')
    return result.filePath
  })
  ipcMain.handle(IpcChannels.settingsImport, async (e) => {
    const win = BrowserWindow.fromWebContents(e.sender)
    const opts = {
      properties: ['openFile' as const],
      filters: [{ name: 'JSON', extensions: ['json'] }]
    }
    const result = win ? await dialog.showOpenDialog(win, opts) : await dialog.showOpenDialog(opts)
    if (result.canceled || !result.filePaths[0]) return { ok: false, error: '已取消' }
    try {
      const raw = JSON.parse(await fs.readFile(result.filePaths[0], 'utf8'))
      const settings = await ctx.settings.replace(raw)
      applySystemSettings(settings)
      applyWindowUi(settings)
      void ctx.mcp.restart().catch((err) => {
        console.error('MCP 服务重启失败:', err)
      })
      void ctx.mcpClients.reload().catch((err) => {
        console.error('外部 MCP 客户端重载失败:', err)
      })
      return { ok: true }
    } catch (err) {
      return { ok: false, error: String(err) }
    }
  })
  ipcMain.handle(IpcChannels.appInfo, () => ({
    version: app.getVersion(),
    platform: process.platform
  }))

  // ---- 软件更新 ----
  ipcMain.handle(IpcChannels.updateCheck, () => ctx.updates.check())
  ipcMain.handle(IpcChannels.updateDownload, () => ctx.updates.download())
  ipcMain.handle(IpcChannels.updateInstall, (_e, filePath?: string) =>
    ctx.updates.install(filePath)
  )

  // ---- 终端会话 ----
  ipcMain.handle(IpcChannels.sessionOpen, (_e, connectionId) => ctx.sessions.open(connectionId))
  ipcMain.handle(IpcChannels.sessionClose, (_e, sessionId) => ctx.sessionClose(sessionId))
  ipcMain.handle(IpcChannels.sessionReconnect, (_e, sessionId) => ctx.sessionReconnect(sessionId))
  ipcMain.handle(IpcChannels.sessionList, () => ctx.sessions.list())
  ipcMain.on(IpcChannels.sessionInput, (_e, sessionId: string, data: Uint8Array) => {
    ctx.sessionInput(sessionId, data)
  })
  ipcMain.on(IpcChannels.sessionResize, (_e, sessionId: string, cols: number, rows: number) => {
    ctx.sessionResize(sessionId, cols, rows)
  })

  // ---- 本地终端 ----
  ipcMain.handle(IpcChannels.localOpen, async (_e, size?: { cols: number; rows: number }) => {
    const settings = await ctx.settings.get()
    const candidates = detectShells()
    const shell = resolveDefaultShell(settings.localShell.shell, candidates)
    return ctx.localShells.open({ ...settings.localShell, shell }, size, (config) => config.shell)
  })
  ipcMain.handle(IpcChannels.localListShells, () => detectShells())

  // ---- AI 只读分析 ----
  ipcMain.handle(IpcChannels.aiStatus, () => ctx.ai.status())
  ipcMain.handle(IpcChannels.aiAnalyze, (_e, request: AiAnalysisRequest) => {
    // 安全边界：本地终端的输出不得进入 AI 服务（FR6），必须在主进程硬拦截
    if (request.sessionId && ctx.localShells.has(request.sessionId)) {
      throw new Error('本地终端不参与 AI 分析')
    }
    return ctx.ai.analyze(request)
  })
  ipcMain.on(IpcChannels.aiCancel, (_e, requestId: string) => ctx.ai.cancel(requestId))
  ipcMain.handle(IpcChannels.aiSetKey, (_e, apiKey: string | null) => ctx.ai.setApiKey(apiKey))
  ipcMain.handle(IpcChannels.aiTest, () => ctx.ai.test())
  ipcMain.handle(IpcChannels.aiListModels, () => ctx.ai.listModels())
  ipcMain.handle(IpcChannels.aiDiagnose, () => ctx.ai.diagnose())

  // ---- AI 全自动助手 ----
  ipcMain.handle(IpcChannels.aiChatStart, (_e, request: AiChatStartRequest) => {
    // 同上：本地终端不进入助手工具面
    if (request.sessionId && ctx.localShells.has(request.sessionId)) {
      throw new Error('本地终端不参与 AI 助手')
    }
    return ctx.agent.start(request)
  })
  ipcMain.on(
    IpcChannels.aiChatApprove,
    (_e, requestId: string, callId: string, approved: boolean) => {
      ctx.agent.approve(requestId, callId, approved === true)
    }
  )
  ipcMain.on(IpcChannels.aiChatCancel, (_e, requestId: string) => ctx.agent.cancel(requestId))
  ipcMain.on(IpcChannels.aiChatReset, (_e, sessionId: string) => ctx.agent.reset(sessionId))

  // ---- 助手对话历史 ----
  ipcMain.handle(IpcChannels.aiChatHistoryList, () => ctx.aiChats.list())
  ipcMain.handle(IpcChannels.aiChatHistorySave, (_e, conversation: AiChatConversation) =>
    ctx.aiChats.saveConversation(conversation)
  )
  ipcMain.handle(IpcChannels.aiChatHistoryDelete, (_e, id: string) => ctx.aiChats.remove(id))
  ipcMain.handle(IpcChannels.aiChatHistoryClear, () => ctx.aiChats.clear())

  // ---- SFTP ----
  ipcMain.handle(IpcChannels.sftpList, (_e, connectionId, path) =>
    ctx.sftp.list(connectionId, path)
  )
  ipcMain.handle(IpcChannels.sftpMkdir, (_e, connectionId, path) =>
    ctx.sftp.mkdir(connectionId, path)
  )
  ipcMain.handle(IpcChannels.sftpDelete, (_e, connectionId, path) =>
    ctx.sftp.delete(connectionId, path)
  )
  ipcMain.handle(IpcChannels.sftpRename, (_e, connectionId, from, to) =>
    ctx.sftp.rename(connectionId, from, to)
  )
  ipcMain.handle(IpcChannels.sftpReadText, (_e, connectionId, path) =>
    ctx.sftp.readText(connectionId, path)
  )
  ipcMain.handle(IpcChannels.sftpUpload, (_e, connectionId, localPath, remotePath) =>
    ctx.sftp.upload(connectionId, localPath, remotePath)
  )
  ipcMain.handle(IpcChannels.sftpDownload, (_e, connectionId, remotePath, localPath) =>
    ctx.sftp.download(connectionId, remotePath, localPath)
  )
  ipcMain.handle(IpcChannels.sftpCancel, (_e, transferId) => ctx.sftp.cancel(transferId))
  ipcMain.handle(IpcChannels.sftpSearch, (_e, connectionId, root, keyword) =>
    ctx.sftp.startSearch(connectionId, root, keyword)
  )
  ipcMain.handle(IpcChannels.sftpSearchCancel, (_e, searchId) => ctx.sftp.cancelSearch(searchId))

  // ---- SFTP 自然语言助理（B3）----
  ipcMain.handle(IpcChannels.sftpAiStart, (_e, request: SftpAiStartRequest) =>
    ctx.sftpAi.start(request)
  )
  ipcMain.on(
    IpcChannels.sftpAiApprove,
    (_e, requestId: string, callId: string, approved: boolean) => {
      ctx.sftpAi.approve(requestId, callId, approved === true)
    }
  )
  ipcMain.on(IpcChannels.sftpAiCancel, (_e, requestId: string) => ctx.sftpAi.cancel(requestId))

  // ---- 传输队列 / 内置编辑器 / 目录大小 / 本地浏览 ----
  ipcMain.handle(IpcChannels.sftpQueueList, () => ctx.sftp.queueList())
  ipcMain.handle(IpcChannels.sftpTaskPause, (_e, transferId: string) =>
    ctx.sftp.pauseTask(transferId)
  )
  ipcMain.handle(IpcChannels.sftpTaskResume, (_e, transferId: string) =>
    ctx.sftp.resumeTask(transferId)
  )
  ipcMain.handle(IpcChannels.sftpTaskCancel, (_e, transferId: string) =>
    ctx.sftp.cancel(transferId)
  )
  ipcMain.handle(IpcChannels.sftpTaskRetry, (_e, transferId: string) =>
    ctx.sftp.retryTask(transferId)
  )
  ipcMain.handle(IpcChannels.sftpEditRead, (_e, connectionId: string, path: string) =>
    ctx.sftp.editRead(connectionId, path)
  )
  ipcMain.handle(
    IpcChannels.sftpEditSave,
    (_e, connectionId: string, path: string, content: string) =>
      ctx.sftp.editSave(connectionId, path, content)
  )
  ipcMain.handle(IpcChannels.sftpDirSize, (_e, connectionId: string, path: string) =>
    ctx.sftp.dirSize(connectionId, path)
  )
  ipcMain.handle(IpcChannels.localFsList, (_e, dir?: string) => listLocalDir(dir))

  // ---- 主机指纹 ----
  ipcMain.handle(IpcChannels.hostKeyList, () => ctx.hostKeys.list())
  ipcMain.handle(IpcChannels.hostKeyForget, (_e, host: string, port: number) =>
    ctx.hostKeys.forget(host, port)
  )
  ipcMain.handle(IpcChannels.hostKeyImport, async (e, filePath?: string) => {
    let target = filePath
    if (!target) {
      const win = BrowserWindow.fromWebContents(e.sender)
      const opts = {
        properties: ['openFile' as const],
        filters: [{ name: 'known_hosts', extensions: ['txt', 'known_hosts'] }]
      }
      const result = win
        ? await dialog.showOpenDialog(win, opts)
        : await dialog.showOpenDialog(opts)
      if (result.canceled || !result.filePaths[0]) return null
      target = result.filePaths[0]
    }
    const content = await fs.readFile(target, 'utf-8')
    const parsed = parseKnownHosts(content)
    const result = await ctx.hostKeys.importRecords(parsed.entries)
    return { ...result, skipped: parsed.skipped }
  })
  ipcMain.handle(IpcChannels.hostKeyRespond, (_e, requestId: string, accept: boolean) => {
    ctx.hostKeyGate.respond(requestId, accept === true)
    return true
  })
  ipcMain.on(IpcChannels.mcpConfirmRespond, (_e, requestId: string, approved: boolean) => {
    ctx.commandApprovalGate.respond(requestId, approved === true)
  })
  ipcMain.handle(IpcChannels.connSetMcpAccess, (_e, id: string, enabled: boolean) =>
    ctx.connections.setMcpAccess(id, enabled === true)
  )
  ipcMain.handle(IpcChannels.mcpAuditList, () => ctx.mcpAudit.list())
  ipcMain.handle(IpcChannels.mcpAuditClear, () => ctx.mcpAudit.clear())
  ipcMain.handle(IpcChannels.mcpActivityList, () => ctx.mcp.listActivity())
  ipcMain.handle(IpcChannels.mcpClientList, () => ctx.mcpClients.listServers())
  ipcMain.handle(IpcChannels.mcpClientSave, (_e, input: McpClientServerInput) =>
    ctx.mcpClients.saveServer(input)
  )
  ipcMain.handle(IpcChannels.mcpClientDelete, (_e, id: string) => ctx.mcpClients.deleteServer(id))
  ipcMain.handle(IpcChannels.mcpClientTest, (_e, input: McpClientServerInput | string) =>
    ctx.mcpClients.testServer(input)
  )
  ipcMain.handle(IpcChannels.mcpClientAuditList, () => ctx.mcpClients.listAudit())
  ipcMain.handle(IpcChannels.mcpClientAuditClear, () => ctx.mcpClients.clearAudit())
  ipcMain.handle(IpcChannels.mcpAgentTools, () => listMcpAgentTools())
  ipcMain.handle(IpcChannels.mcpAgentPreview, async (_e, toolId) => {
    const settings = await ctx.settings.get()
    return previewMcpAgentTool(toolId, { port: settings.mcpPort, token: settings.mcpToken })
  })
  ipcMain.handle(IpcChannels.mcpAgentApply, async (_e, toolId) => {
    const settings = await ctx.settings.get()
    return applyMcpAgentTool(toolId, { port: settings.mcpPort, token: settings.mcpToken })
  })
  ipcMain.handle(IpcChannels.metricsStart, (_e, connectionId: string, intervalMs?: number) => {
    ctx.metrics.start(connectionId, intervalMs)
  })
  ipcMain.handle(IpcChannels.metricsStop, (_e, connectionId: string) => {
    ctx.metrics.stop(connectionId)
  })

  // ---- 会话录制（A8）----
  ipcMain.handle(IpcChannels.recordingList, () => ctx.recordings.list())
  ipcMain.handle(IpcChannels.recordingRead, (_e, id: string) => ctx.recordings.read(id))
  ipcMain.handle(IpcChannels.recordingDelete, (_e, id: string) => ctx.recordings.delete(id))
  ipcMain.handle(
    IpcChannels.recordingExport,
    async (e, id: string, title?: string): Promise<{ path: string } | null> => {
      const content = await ctx.recordings.buildAsciinema(id, title)
      if (!content) throw new Error('录制文件不存在或已损坏')
      const win = BrowserWindow.fromWebContents(e.sender)
      const opts = {
        defaultPath: `${id}.cast`,
        filters: [{ name: 'asciinema', extensions: ['cast'] }]
      }
      const result = win
        ? await dialog.showSaveDialog(win, opts)
        : await dialog.showSaveDialog(opts)
      if (result.canceled || !result.filePath) return null
      await fs.writeFile(result.filePath, content, 'utf8')
      return { path: result.filePath }
    }
  )

  // ---- 会话 AI 摘要（B4）----
  ipcMain.handle(IpcChannels.recordingAiStart, (_e, request: RecordingAiStartRequest) =>
    ctx.recordingAi.start(request)
  )
  ipcMain.on(IpcChannels.recordingAiCancel, (_e, requestId: string) =>
    ctx.recordingAi.cancel(requestId)
  )
  ipcMain.handle(
    IpcChannels.recordingSummaryExport,
    async (e, content: string): Promise<{ path: string } | null> => {
      if (typeof content !== 'string' || !content.trim()) throw new Error('摘要内容为空')
      if (content.length > 2_000_000) throw new Error('摘要内容过大，无法导出')
      const win = BrowserWindow.fromWebContents(e.sender)
      const d = new Date()
      const pad = (n: number): string => String(n).padStart(2, '0')
      const stamp =
        `${d.getFullYear()}${pad(d.getMonth() + 1)}${pad(d.getDate())}` +
        `-${pad(d.getHours())}${pad(d.getMinutes())}`
      const opts = {
        defaultPath: `session-summary-${stamp}.md`,
        filters: [{ name: 'Markdown', extensions: ['md'] }]
      }
      const result = win
        ? await dialog.showSaveDialog(win, opts)
        : await dialog.showSaveDialog(opts)
      if (result.canceled || !result.filePath) return null
      await fs.writeFile(result.filePath, content, 'utf8')
      return { path: result.filePath }
    }
  )

  // ---- Runbook 自动生成（C3）----
  ipcMain.handle(IpcChannels.runbookStart, (_e, request: RunbookStartRequest) =>
    ctx.runbook.start(request)
  )
  ipcMain.on(IpcChannels.runbookCancel, (_e, requestId: string) => ctx.runbook.cancel(requestId))
  ipcMain.handle(
    IpcChannels.runbookExportScript,
    async (e, name: string, script: string): Promise<{ path: string } | null> => {
      if (typeof script !== 'string' || !script.trim()) throw new Error('脚本内容为空')
      if (script.length > 256_000) throw new Error('脚本内容过大，无法导出')
      const safeName =
        (typeof name === 'string' ? name : '')
          .replace(/[\\/:*?"<>|\u0000-\u001f]+/g, '-')
          .replace(/\s+/g, '-')
          .replace(/^-+|-+$/g, '')
          .slice(0, 60) || 'runbook'
      const win = BrowserWindow.fromWebContents(e.sender)
      const opts = {
        defaultPath: `${safeName}.sh`,
        filters: [{ name: 'Shell script', extensions: ['sh'] }]
      }
      const result = win
        ? await dialog.showSaveDialog(win, opts)
        : await dialog.showSaveDialog(opts)
      if (result.canceled || !result.filePath) return null
      const content = script.endsWith('\n') ? script : `${script}\n`
      await fs.writeFile(result.filePath, content, { encoding: 'utf8', mode: 0o755 })
      await fs.chmod(result.filePath, 0o755).catch(() => undefined)
      return { path: result.filePath }
    }
  )

  // ---- 多主机批量 AI 运维（B6）----
  ipcMain.handle(IpcChannels.batchAiStart, (_e, request: BatchAiStartRequest) =>
    ctx.batchAi.start(request)
  )
  ipcMain.handle(
    IpcChannels.batchAiApprove,
    (_e, requestId: string, approved: boolean, highRiskConfirmed?: boolean) =>
      ctx.batchAi.approve(requestId, approved === true, highRiskConfirmed === true)
  )
  ipcMain.on(IpcChannels.batchAiCancel, (_e, requestId: string) => ctx.batchAi.cancel(requestId))
  ipcMain.handle(IpcChannels.batchAiRetry, (_e, requestId: string, connectionId: string) =>
    ctx.batchAi.retry(requestId, connectionId)
  )
  ipcMain.handle(
    IpcChannels.batchAiExportCsv,
    async (e, requestId: string): Promise<{ path: string } | null> => {
      const content = ctx.batchAi.buildCsv(requestId)
      const win = BrowserWindow.fromWebContents(e.sender)
      const d = new Date()
      const pad = (n: number): string => String(n).padStart(2, '0')
      const stamp =
        `${d.getFullYear()}${pad(d.getMonth() + 1)}${pad(d.getDate())}` +
        `-${pad(d.getHours())}${pad(d.getMinutes())}`
      const opts = {
        defaultPath: `batch-ai-${stamp}.csv`,
        filters: [{ name: 'CSV', extensions: ['csv'] }]
      }
      const result = win
        ? await dialog.showSaveDialog(win, opts)
        : await dialog.showSaveDialog(opts)
      if (result.canceled || !result.filePath) return null
      await fs.writeFile(result.filePath, content, 'utf8')
      return { path: result.filePath }
    }
  )

  // ---- 快捷命令 ----
  ipcMain.handle(IpcChannels.snippetList, () => ctx.snippets.list())
  ipcMain.handle(IpcChannels.snippetUpsert, (_e, input: SnippetInput) => ctx.snippets.upsert(input))
  ipcMain.handle(IpcChannels.snippetDelete, (_e, id: string) => ctx.snippets.remove(id))
  ipcMain.handle(IpcChannels.snippetGroupCreate, (_e, name: string) =>
    ctx.snippets.createGroup(name)
  )
  ipcMain.handle(IpcChannels.snippetGroupRename, (_e, id: string, name: string) =>
    ctx.snippets.renameGroup(id, name)
  )
  ipcMain.handle(IpcChannels.snippetGroupDelete, (_e, id: string) => ctx.snippets.removeGroup(id))

  // ---- 端口转发 / 隧道 ----
  ipcMain.handle(IpcChannels.tunnelList, () => ctx.tunnels.list())
  ipcMain.handle(IpcChannels.tunnelCreate, (_e, input: TunnelInput) => ctx.tunnels.create(input))
  ipcMain.handle(IpcChannels.tunnelUpdate, (_e, id: string, input: TunnelInput) =>
    ctx.tunnels.update(id, input)
  )
  ipcMain.handle(IpcChannels.tunnelDelete, (_e, id: string) => ctx.tunnels.remove(id))
  ipcMain.handle(IpcChannels.tunnelStart, (_e, id: string) => ctx.tunnels.start(id))
  ipcMain.handle(IpcChannels.tunnelStop, (_e, id: string) => ctx.tunnels.stop(id))

  // ---- 传输记录 ----
  ipcMain.handle(IpcChannels.transferRecordsList, () => ctx.transfers.list())
  ipcMain.handle(IpcChannels.transferRecordsRemove, (_e, id: string) => ctx.transfers.remove(id))
  ipcMain.handle(IpcChannels.transferRecordsClear, () => ctx.transfers.clear())
  ipcMain.handle(IpcChannels.transferReveal, async (_e, localPath: string) => {
    if (!localPath) return false
    try {
      await fs.access(localPath)
    } catch {
      // 文件已被移动或删除：不报错，只是不定位
      return false
    }
    shell.showItemInFolder(localPath)
    return true
  })

  // ---- 文件对话框 / 外部链接 ----
  ipcMain.handle(IpcChannels.shellOpenExternal, async (_e, url: string) => {
    const parsed = new URL(url)
    if (parsed.protocol !== 'https:') throw new Error('只允许打开 https 链接')
    await shell.openExternal(parsed.toString())
  })
  ipcMain.handle('dialog:open-file', async (e) => {
    const win = BrowserWindow.fromWebContents(e.sender)
    const result = win
      ? await dialog.showOpenDialog(win, { properties: ['openFile'] })
      : await dialog.showOpenDialog({ properties: ['openFile'] })
    return result.canceled ? null : (result.filePaths[0] ?? null)
  })
  ipcMain.handle('dialog:open-directory', async (e) => {
    const win = BrowserWindow.fromWebContents(e.sender)
    const result = win
      ? await dialog.showOpenDialog(win, { properties: ['openDirectory', 'createDirectory'] })
      : await dialog.showOpenDialog({ properties: ['openDirectory', 'createDirectory'] })
    return result.canceled ? null : (result.filePaths[0] ?? null)
  })

  ipcMain.handle(IpcChannels.zmodemChooseDir, async (e, defaultDir?: string) => {
    const win = BrowserWindow.fromWebContents(e.sender)
    const opts = {
      properties: ['openDirectory' as const, 'createDirectory' as const],
      defaultPath: defaultDir || app.getPath('downloads')
    }
    const result = win ? await dialog.showOpenDialog(win, opts) : await dialog.showOpenDialog(opts)
    return result.canceled ? null : (result.filePaths[0] ?? null)
  })
  ipcMain.handle(
    IpcChannels.zmodemSaveFile,
    (_e, dir: string, name: string, chunks: Uint8Array[]) => saveZmodemFile(dir, name, chunks)
  )

  // ---- 导入 ----
  ipcMain.handle(IpcChannels.importPreview, async (_e, req: ImportPreviewRequest) => {
    const content = await fs.readFile(req.filePath, 'utf-8')
    const existing = await ctx.connections.listConnections()
    return buildPreview(req.kind, content, existing)
  })

  ipcMain.handle(IpcChannels.importApply, async (_e, req: ImportApplyRequest) => {
    const content = await fs.readFile(req.filePath, 'utf-8')
    const existing = await ctx.connections.listConnections()
    const preview = buildPreview(req.kind, content, existing)
    if (!preview.ok) throw new Error(preview.error ?? '导入预览失败')
    const password = req.kind === 'bastion' ? (req.password ?? null) : null
    const privateKeyFile = req.kind === 'bastion' ? (req.privateKeyFile ?? null) : null
    const inputs = toConnectionInputs(preview, req.groupId ?? null, password, privateKeyFile)
    // 模板模式：按 host+port+username 注入各行密码
    if (req.kind === 'template' && req.passwordMap) {
      for (const input of inputs) {
        const key = `${input.host}:${input.port}:${input.username}`
        if (req.passwordMap[key]) input.password = req.passwordMap[key]
      }
    }
    const created = await ctx.connections.createMany(inputs)
    return {
      created: created.length,
      skippedDuplicates: preview.duplicates,
      skippedErrors: preview.invalid
    }
  })

  ipcMain.handle(IpcChannels.importDownloadTemplate, async (e) => {
    const win = BrowserWindow.fromWebContents(e.sender)
    const opts = {
      title: '下载导入模板',
      defaultPath: 'terminalx-import-template.csv',
      filters: [{ name: 'CSV', extensions: ['csv'] }]
    }
    const result = win ? await dialog.showSaveDialog(win, opts) : await dialog.showSaveDialog(opts)
    if (result.canceled || !result.filePath) return null
    await fs.writeFile(result.filePath, TEMPLATE_CSV, 'utf8')
    return result.filePath
  })

  ipcMain.handle(IpcChannels.bastionImportStart, (e) => {
    const parent = BrowserWindow.fromWebContents(e.sender)
    return runBastionOneClick(parent, (progress) => {
      for (const win of BrowserWindow.getAllWindows()) {
        if (!win.isDestroyed()) win.webContents.send(IpcChannels.evBastionImportProgress, progress)
      }
    })
  })
}
