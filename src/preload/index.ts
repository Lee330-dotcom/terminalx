import { contextBridge, ipcRenderer, webUtils } from 'electron'
import type { IpcRendererEvent } from 'electron'
import { electronAPI } from '@electron-toolkit/preload'
import {
  AiChatEvent,
  AiChunkEvent,
  AiDoneEvent,
  BastionImportProgress,
  BatchAiEvent,
  HostKeyPrompt,
  IpcChannels,
  McpActivityEvent,
  McpCommandConfirm,
  MetricsEvent,
  RecordingAiEvent,
  RecordingStateEvent,
  RunbookEvent,
  RendererApi,
  SessionDataEvent,
  SessionStatusEvent,
  SftpAiEvent,
  SftpSearchEvent,
  TransferProgressEvent,
  TransferDoneEvent,
  TransferStartEvent,
  TransferUpdateEvent,
  TunnelState,
  UpdateProgressEvent
} from '../shared/types'

const api: RendererApi = {
  ping: () => ipcRenderer.invoke(IpcChannels.ping),
  listConnections: () => ipcRenderer.invoke(IpcChannels.connList),
  createConnection: (input) => ipcRenderer.invoke(IpcChannels.connCreate, input),
  updateConnection: (id, input) => ipcRenderer.invoke(IpcChannels.connUpdate, id, input),
  deleteConnection: (id) => ipcRenderer.invoke(IpcChannels.connDelete, id),
  toggleFavorite: (id) => ipcRenderer.invoke(IpcChannels.connToggleFavorite, id),
  probeConnections: (targets) => ipcRenderer.invoke(IpcChannels.connProbe, targets),
  testConnection: (input, existingId) =>
    ipcRenderer.invoke(IpcChannels.connTest, input, existingId),
  cloneConnection: (sourceId, input) => ipcRenderer.invoke(IpcChannels.connClone, sourceId, input),
  generateKeyPair: (opts) => ipcRenderer.invoke(IpcChannels.keyGenerate, opts),
  scanSshKeys: () => ipcRenderer.invoke(IpcChannels.keyScanSshDir),
  listGroups: () => ipcRenderer.invoke(IpcChannels.groupList),
  createGroup: (name) => ipcRenderer.invoke(IpcChannels.groupCreate, name),
  updateGroup: (id, name) => ipcRenderer.invoke(IpcChannels.groupUpdate, id, name),
  deleteGroup: (id) => ipcRenderer.invoke(IpcChannels.groupDelete, id),
  getSettings: () => ipcRenderer.invoke(IpcChannels.settingsGet),
  updateSettings: (patch) => ipcRenderer.invoke(IpcChannels.settingsUpdate, patch),
  regenerateToken: () => ipcRenderer.invoke(IpcChannels.settingsRegenerateToken),
  exportSettings: () => ipcRenderer.invoke(IpcChannels.settingsExport),
  importSettings: () => ipcRenderer.invoke(IpcChannels.settingsImport),
  getAppInfo: () => ipcRenderer.invoke(IpcChannels.appInfo),
  checkForUpdates: () => ipcRenderer.invoke(IpcChannels.updateCheck),
  downloadUpdate: () => ipcRenderer.invoke(IpcChannels.updateDownload),
  installUpdate: (filePath?: string) => ipcRenderer.invoke(IpcChannels.updateInstall, filePath),
  onUpdateProgress: (cb): (() => void) => {
    const listener: (e: IpcRendererEvent, ev: UpdateProgressEvent) => void = (_e, ev) => cb(ev)
    ipcRenderer.on(IpcChannels.evUpdateProgress, listener)
    return () => ipcRenderer.removeListener(IpcChannels.evUpdateProgress, listener)
  },
  openSession: (connectionId) => ipcRenderer.invoke(IpcChannels.sessionOpen, connectionId),
  closeSession: (sessionId) => ipcRenderer.invoke(IpcChannels.sessionClose, sessionId),
  reconnectSession: (sessionId) => ipcRenderer.invoke(IpcChannels.sessionReconnect, sessionId),
  sendInput: (sessionId, data) => ipcRenderer.send(IpcChannels.sessionInput, sessionId, data),
  resizeSession: (sessionId, cols, rows) =>
    ipcRenderer.send(IpcChannels.sessionResize, sessionId, cols, rows),
  listSessions: () => ipcRenderer.invoke(IpcChannels.sessionList),
  openLocalSession: (size) => ipcRenderer.invoke(IpcChannels.localOpen, size),
  listLocalShells: () => ipcRenderer.invoke(IpcChannels.localListShells),
  onSessionData: (cb): (() => void) => {
    const listener: (e: IpcRendererEvent, ev: SessionDataEvent) => void = (_e, ev) => cb(ev)
    ipcRenderer.on(IpcChannels.evSessionData, listener)
    return () => ipcRenderer.removeListener(IpcChannels.evSessionData, listener)
  },
  onSessionStatus: (cb): (() => void) => {
    const listener: (e: IpcRendererEvent, ev: SessionStatusEvent) => void = (_e, ev) => cb(ev)
    ipcRenderer.on(IpcChannels.evSessionStatus, listener)
    return () => ipcRenderer.removeListener(IpcChannels.evSessionStatus, listener)
  },
  listRecordings: () => ipcRenderer.invoke(IpcChannels.recordingList),
  readRecording: (id) => ipcRenderer.invoke(IpcChannels.recordingRead, id),
  deleteRecording: (id) => ipcRenderer.invoke(IpcChannels.recordingDelete, id),
  exportRecording: (id, title) => ipcRenderer.invoke(IpcChannels.recordingExport, id, title),
  recordingAiStart: (request) => ipcRenderer.invoke(IpcChannels.recordingAiStart, request),
  recordingAiCancel: (requestId) => ipcRenderer.send(IpcChannels.recordingAiCancel, requestId),
  exportRecordingSummary: (content) =>
    ipcRenderer.invoke(IpcChannels.recordingSummaryExport, content),
  onRecordingAiEvent: (cb): (() => void) => {
    const listener: (e: IpcRendererEvent, ev: RecordingAiEvent) => void = (_e, ev) => cb(ev)
    ipcRenderer.on(IpcChannels.evRecordingAi, listener)
    return () => ipcRenderer.removeListener(IpcChannels.evRecordingAi, listener)
  },
  onRecordingState: (cb): (() => void) => {
    const listener: (e: IpcRendererEvent, ev: RecordingStateEvent) => void = (_e, ev) => cb(ev)
    ipcRenderer.on(IpcChannels.evRecordingState, listener)
    return () => ipcRenderer.removeListener(IpcChannels.evRecordingState, listener)
  },
  runbookStart: (request) => ipcRenderer.invoke(IpcChannels.runbookStart, request),
  runbookCancel: (requestId) => ipcRenderer.send(IpcChannels.runbookCancel, requestId),
  onRunbookEvent: (cb): (() => void) => {
    const listener: (e: IpcRendererEvent, ev: RunbookEvent) => void = (_e, ev) => cb(ev)
    ipcRenderer.on(IpcChannels.evRunbook, listener)
    return () => ipcRenderer.removeListener(IpcChannels.evRunbook, listener)
  },
  exportRunbookScript: (name, script) =>
    ipcRenderer.invoke(IpcChannels.runbookExportScript, name, script),
  aiStatus: () => ipcRenderer.invoke(IpcChannels.aiStatus),
  aiAnalyze: (request) => ipcRenderer.invoke(IpcChannels.aiAnalyze, request),
  cancelAi: (requestId) => ipcRenderer.send(IpcChannels.aiCancel, requestId),
  setAiKey: (apiKey) => ipcRenderer.invoke(IpcChannels.aiSetKey, apiKey),
  testAi: () => ipcRenderer.invoke(IpcChannels.aiTest),
  listAiModels: () => ipcRenderer.invoke(IpcChannels.aiListModels),
  diagnoseAi: () => ipcRenderer.invoke(IpcChannels.aiDiagnose),
  onAiChunk: (cb): (() => void) => {
    const listener: (e: IpcRendererEvent, ev: AiChunkEvent) => void = (_e, ev) => cb(ev)
    ipcRenderer.on(IpcChannels.evAiChunk, listener)
    return () => ipcRenderer.removeListener(IpcChannels.evAiChunk, listener)
  },
  onAiDone: (cb): (() => void) => {
    const listener: (e: IpcRendererEvent, ev: AiDoneEvent) => void = (_e, ev) => cb(ev)
    ipcRenderer.on(IpcChannels.evAiDone, listener)
    return () => ipcRenderer.removeListener(IpcChannels.evAiDone, listener)
  },
  aiChatStart: (request) => ipcRenderer.invoke(IpcChannels.aiChatStart, request),
  aiChatApprove: (requestId, callId, approved) =>
    ipcRenderer.send(IpcChannels.aiChatApprove, requestId, callId, approved),
  aiChatCancel: (requestId) => ipcRenderer.send(IpcChannels.aiChatCancel, requestId),
  aiChatReset: (sessionId) => ipcRenderer.send(IpcChannels.aiChatReset, sessionId),
  onAiChatEvent: (cb): (() => void) => {
    const listener: (e: IpcRendererEvent, ev: AiChatEvent) => void = (_e, ev) => cb(ev)
    ipcRenderer.on(IpcChannels.evAiChat, listener)
    return () => ipcRenderer.removeListener(IpcChannels.evAiChat, listener)
  },
  listAiChats: () => ipcRenderer.invoke(IpcChannels.aiChatHistoryList),
  saveAiChat: (conversation) => ipcRenderer.invoke(IpcChannels.aiChatHistorySave, conversation),
  deleteAiChat: (id) => ipcRenderer.invoke(IpcChannels.aiChatHistoryDelete, id),
  clearAiChats: () => ipcRenderer.invoke(IpcChannels.aiChatHistoryClear),
  sftpList: (connectionId, path) => ipcRenderer.invoke(IpcChannels.sftpList, connectionId, path),
  sftpMkdir: (connectionId, path) => ipcRenderer.invoke(IpcChannels.sftpMkdir, connectionId, path),
  sftpDelete: (connectionId, path) =>
    ipcRenderer.invoke(IpcChannels.sftpDelete, connectionId, path),
  sftpRename: (connectionId, from, to) =>
    ipcRenderer.invoke(IpcChannels.sftpRename, connectionId, from, to),
  sftpReadText: (connectionId, path) =>
    ipcRenderer.invoke(IpcChannels.sftpReadText, connectionId, path),
  sftpUpload: (connectionId, localPath, remotePath) =>
    ipcRenderer.invoke(IpcChannels.sftpUpload, connectionId, localPath, remotePath),
  sftpDownload: (connectionId, remotePath, localPath) =>
    ipcRenderer.invoke(IpcChannels.sftpDownload, connectionId, remotePath, localPath),
  sftpCancel: (transferId) => ipcRenderer.invoke(IpcChannels.sftpCancel, transferId),
  sftpQueueList: () => ipcRenderer.invoke(IpcChannels.sftpQueueList),
  sftpTaskPause: (transferId) => ipcRenderer.invoke(IpcChannels.sftpTaskPause, transferId),
  sftpTaskResume: (transferId) => ipcRenderer.invoke(IpcChannels.sftpTaskResume, transferId),
  sftpTaskCancel: (transferId) => ipcRenderer.invoke(IpcChannels.sftpTaskCancel, transferId),
  sftpTaskRetry: (transferId) => ipcRenderer.invoke(IpcChannels.sftpTaskRetry, transferId),
  onTransferUpdate: (cb): (() => void) => {
    const listener: (e: IpcRendererEvent, ev: TransferUpdateEvent) => void = (_e, ev) => cb(ev)
    ipcRenderer.on(IpcChannels.evTransferUpdate, listener)
    return () => ipcRenderer.removeListener(IpcChannels.evTransferUpdate, listener)
  },
  sftpEditRead: (connectionId, path) =>
    ipcRenderer.invoke(IpcChannels.sftpEditRead, connectionId, path),
  sftpEditSave: (connectionId, path, content) =>
    ipcRenderer.invoke(IpcChannels.sftpEditSave, connectionId, path, content),
  sftpDirSize: (connectionId, path) =>
    ipcRenderer.invoke(IpcChannels.sftpDirSize, connectionId, path),
  localFsList: (dir) => ipcRenderer.invoke(IpcChannels.localFsList, dir),
  chooseZmodemDir: (defaultDir) => ipcRenderer.invoke(IpcChannels.zmodemChooseDir, defaultDir),
  saveZmodemFile: (dir, name, chunks) =>
    ipcRenderer.invoke(IpcChannels.zmodemSaveFile, dir, name, chunks),
  sftpSearch: (connectionId, root, keyword) =>
    ipcRenderer.invoke(IpcChannels.sftpSearch, connectionId, root, keyword),
  sftpSearchCancel: (searchId) => ipcRenderer.invoke(IpcChannels.sftpSearchCancel, searchId),
  sftpAiStart: (request) => ipcRenderer.invoke(IpcChannels.sftpAiStart, request),
  sftpAiApprove: (requestId, callId, approved) =>
    ipcRenderer.send(IpcChannels.sftpAiApprove, requestId, callId, approved),
  sftpAiCancel: (requestId) => ipcRenderer.send(IpcChannels.sftpAiCancel, requestId),
  onSftpAiEvent: (cb): (() => void) => {
    const listener: (e: IpcRendererEvent, ev: SftpAiEvent) => void = (_e, ev) => cb(ev)
    ipcRenderer.on(IpcChannels.evSftpAi, listener)
    return () => ipcRenderer.removeListener(IpcChannels.evSftpAi, listener)
  },
  batchAiStart: (request) => ipcRenderer.invoke(IpcChannels.batchAiStart, request),
  batchAiApprove: (requestId, approved, highRiskConfirmed) =>
    ipcRenderer.invoke(IpcChannels.batchAiApprove, requestId, approved, highRiskConfirmed),
  batchAiCancel: (requestId) => ipcRenderer.send(IpcChannels.batchAiCancel, requestId),
  batchAiRetry: (requestId, connectionId) =>
    ipcRenderer.invoke(IpcChannels.batchAiRetry, requestId, connectionId),
  batchAiExportCsv: (requestId) => ipcRenderer.invoke(IpcChannels.batchAiExportCsv, requestId),
  onBatchAiEvent: (cb): (() => void) => {
    const listener: (e: IpcRendererEvent, ev: BatchAiEvent) => void = (_e, ev) => cb(ev)
    ipcRenderer.on(IpcChannels.evBatchAi, listener)
    return () => ipcRenderer.removeListener(IpcChannels.evBatchAi, listener)
  },
  listMcpClientServers: () => ipcRenderer.invoke(IpcChannels.mcpClientList),
  saveMcpClientServer: (input) => ipcRenderer.invoke(IpcChannels.mcpClientSave, input),
  deleteMcpClientServer: (id) => ipcRenderer.invoke(IpcChannels.mcpClientDelete, id),
  testMcpClientServer: (input) => ipcRenderer.invoke(IpcChannels.mcpClientTest, input),
  listMcpClientAudit: () => ipcRenderer.invoke(IpcChannels.mcpClientAuditList),
  clearMcpClientAudit: () => ipcRenderer.invoke(IpcChannels.mcpClientAuditClear),
  listMcpAgentTools: () => ipcRenderer.invoke(IpcChannels.mcpAgentTools),
  previewMcpAgentTool: (toolId) => ipcRenderer.invoke(IpcChannels.mcpAgentPreview, toolId),
  applyMcpAgentTool: (toolId) => ipcRenderer.invoke(IpcChannels.mcpAgentApply, toolId),
  listTransferRecords: () => ipcRenderer.invoke(IpcChannels.transferRecordsList),
  removeTransferRecord: (id) => ipcRenderer.invoke(IpcChannels.transferRecordsRemove, id),
  clearTransferRecords: () => ipcRenderer.invoke(IpcChannels.transferRecordsClear),
  revealTransferFile: (localPath) => ipcRenderer.invoke(IpcChannels.transferReveal, localPath),
  onSftpSearch: (cb): (() => void) => {
    const listener: (e: IpcRendererEvent, ev: SftpSearchEvent) => void = (_e, ev) => cb(ev)
    ipcRenderer.on(IpcChannels.evSftpSearch, listener)
    return () => ipcRenderer.removeListener(IpcChannels.evSftpSearch, listener)
  },
  onTransferStart: (cb): (() => void) => {
    const listener: (e: IpcRendererEvent, ev: TransferStartEvent) => void = (_e, ev) => cb(ev)
    ipcRenderer.on(IpcChannels.evTransferStart, listener)
    return () => ipcRenderer.removeListener(IpcChannels.evTransferStart, listener)
  },
  onTransferProgress: (cb): (() => void) => {
    const listener: (e: IpcRendererEvent, ev: TransferProgressEvent) => void = (_e, ev) => cb(ev)
    ipcRenderer.on(IpcChannels.evTransferProgress, listener)
    return () => ipcRenderer.removeListener(IpcChannels.evTransferProgress, listener)
  },
  onTransferDone: (cb): (() => void) => {
    const listener: (e: IpcRendererEvent, ev: TransferDoneEvent) => void = (_e, ev) => cb(ev)
    ipcRenderer.on(IpcChannels.evTransferDone, listener)
    return () => ipcRenderer.removeListener(IpcChannels.evTransferDone, listener)
  },
  getPathForFile: (file) => webUtils.getPathForFile(file as File),
  openFileDialog: () => ipcRenderer.invoke('dialog:open-file'),
  openDirectoryDialog: () => ipcRenderer.invoke('dialog:open-directory'),
  openExternal: (url) => ipcRenderer.invoke(IpcChannels.shellOpenExternal, url),
  importPreview: (request) => ipcRenderer.invoke(IpcChannels.importPreview, request),
  importApply: (request) => ipcRenderer.invoke(IpcChannels.importApply, request),
  downloadImportTemplate: () => ipcRenderer.invoke(IpcChannels.importDownloadTemplate),
  startBastionImport: () => ipcRenderer.invoke(IpcChannels.bastionImportStart),
  onBastionImportProgress: (cb): (() => void) => {
    const listener: (e: IpcRendererEvent, ev: BastionImportProgress) => void = (_e, ev) => cb(ev)
    ipcRenderer.on(IpcChannels.evBastionImportProgress, listener)
    return () => ipcRenderer.removeListener(IpcChannels.evBastionImportProgress, listener)
  },
  listHostKeys: () => ipcRenderer.invoke(IpcChannels.hostKeyList),
  forgetHostKey: (host, port) => ipcRenderer.invoke(IpcChannels.hostKeyForget, host, port),
  importKnownHosts: (filePath) => ipcRenderer.invoke(IpcChannels.hostKeyImport, filePath),
  respondHostKey: (requestId, accept) =>
    ipcRenderer.invoke(IpcChannels.hostKeyRespond, requestId, accept),
  onHostKeyPrompt: (cb): (() => void) => {
    const listener: (e: IpcRendererEvent, ev: HostKeyPrompt) => void = (_e, ev) => cb(ev)
    ipcRenderer.on(IpcChannels.evHostKeyPrompt, listener)
    return () => ipcRenderer.removeListener(IpcChannels.evHostKeyPrompt, listener)
  },
  respondMcpConfirm: (requestId, approved) =>
    ipcRenderer.send(IpcChannels.mcpConfirmRespond, requestId, approved),
  onMcpConfirm: (cb): (() => void) => {
    const listener: (e: IpcRendererEvent, ev: McpCommandConfirm) => void = (_e, ev) => cb(ev)
    ipcRenderer.on(IpcChannels.evMcpConfirm, listener)
    return () => ipcRenderer.removeListener(IpcChannels.evMcpConfirm, listener)
  },
  setConnectionMcpAccess: (id, enabled) =>
    ipcRenderer.invoke(IpcChannels.connSetMcpAccess, id, enabled),
  listMcpAudit: () => ipcRenderer.invoke(IpcChannels.mcpAuditList),
  clearMcpAudit: () => ipcRenderer.invoke(IpcChannels.mcpAuditClear),
  listMcpActivity: () => ipcRenderer.invoke(IpcChannels.mcpActivityList),
  onMcpActivity: (cb): (() => void) => {
    const listener: (e: IpcRendererEvent, ev: McpActivityEvent) => void = (_e, ev) => cb(ev)
    ipcRenderer.on(IpcChannels.evMcpActivity, listener)
    return () => ipcRenderer.removeListener(IpcChannels.evMcpActivity, listener)
  },
  listSnippets: () => ipcRenderer.invoke(IpcChannels.snippetList),
  upsertSnippet: (input) => ipcRenderer.invoke(IpcChannels.snippetUpsert, input),
  deleteSnippet: (id) => ipcRenderer.invoke(IpcChannels.snippetDelete, id),
  createSnippetGroup: (name) => ipcRenderer.invoke(IpcChannels.snippetGroupCreate, name),
  renameSnippetGroup: (id, name) => ipcRenderer.invoke(IpcChannels.snippetGroupRename, id, name),
  deleteSnippetGroup: (id) => ipcRenderer.invoke(IpcChannels.snippetGroupDelete, id),

  // ---- 端口转发 / 隧道 ----
  listTunnels: () => ipcRenderer.invoke(IpcChannels.tunnelList),
  createTunnel: (input) => ipcRenderer.invoke(IpcChannels.tunnelCreate, input),
  updateTunnel: (id, input) => ipcRenderer.invoke(IpcChannels.tunnelUpdate, id, input),
  deleteTunnel: (id) => ipcRenderer.invoke(IpcChannels.tunnelDelete, id),
  startTunnel: (id) => ipcRenderer.invoke(IpcChannels.tunnelStart, id),
  stopTunnel: (id) => ipcRenderer.invoke(IpcChannels.tunnelStop, id),
  onTunnelState: (cb): (() => void) => {
    const listener: (e: IpcRendererEvent, ev: TunnelState) => void = (_e, ev) => cb(ev)
    ipcRenderer.on(IpcChannels.evTunnelState, listener)
    return () => ipcRenderer.removeListener(IpcChannels.evTunnelState, listener)
  },

  // ---- 服务器监控 ----
  metricsStart: (connectionId, intervalMs) =>
    ipcRenderer.invoke(IpcChannels.metricsStart, connectionId, intervalMs),
  metricsStop: (connectionId) => ipcRenderer.invoke(IpcChannels.metricsStop, connectionId),
  onMetrics: (cb): (() => void) => {
    const listener: (e: IpcRendererEvent, ev: MetricsEvent) => void = (_e, ev) => cb(ev)
    ipcRenderer.on(IpcChannels.evMetrics, listener)
    return () => ipcRenderer.removeListener(IpcChannels.evMetrics, listener)
  }
}

if (process.contextIsolated) {
  try {
    contextBridge.exposeInMainWorld('electron', electronAPI)
    contextBridge.exposeInMainWorld('api', api)
  } catch (error) {
    console.error(error)
  }
} else {
  // @ts-ignore (define in dts)
  window.electron = electronAPI
  // @ts-ignore (define in dts)
  window.api = api
}
