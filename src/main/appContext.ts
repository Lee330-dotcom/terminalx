import { join, basename } from 'path'
import { posix } from 'path'
import { app, BrowserWindow } from 'electron'
import { HostVerifier } from 'ssh2'
import { IpcChannels } from '@shared/types'
import { SettingsStore } from './store/settingsStore'
import { CredentialVault } from './store/credentialVault'
import { ConnectionStore } from './store/connectionStore'
import { HostKeyStore } from './store/hostKeyStore'
import { SnippetStore } from './store/snippetStore'
import { TransferStore } from './store/transferStore'
import { AiChatStore } from './store/aiChatStore'
import { McpAuditStore } from './store/mcpAuditStore'
import { McpClientAuditStore } from './store/mcpClientAuditStore'
import { SafeStorageProtector } from './safeStorageProtector'
import { ConnectionManager } from './ssh/connectionManager'
import { SessionManager, SessionEventSink } from './ssh/sessionManager'
import { JumpChainDeps, connectThroughChain, resolveJumpChain } from './ssh/jumpChain'
import { AiService } from './ai/aiService'
import { AgentService } from './ai/agentService'
import { SftpAgentService } from './ai/sftpAgentService'
import { RecordingSummaryService } from './ai/recordingSummaryService'
import { RunbookService } from './ai/runbookService'
import { BatchAiService } from './ai/batchAiService'
import { SftpService, SearchEventSink, TransferEventSink } from './ssh/sftpService'
import { McpService } from './mcp/mcpService'
import { McpClientManager } from './mcp/mcpClientManager'
import { HostKeyGate } from './ssh/hostKeyGate'
import { CommandApprovalGate } from './ssh/commandApprovalGate'
import { buildConnectConfig, SshConnectOptions } from './ssh/config'
import { LocalShellService } from './local/localShellService'
import { TunnelService } from './ssh/tunnelService'
import { MetricsService } from './ssh/metricsService'
import { TunnelStore } from './store/tunnelStore'
import { UpdateService } from './update/updateService'
import { SessionRecorder } from './recording/sessionRecorder'
import { loadOrCreateRecordingKey } from './recording/recordingCipher'

/** 应用级单例：存储与服务的统一入口。 */
export class AppContext {
  readonly settings: SettingsStore
  readonly vault: CredentialVault
  readonly connections: ConnectionStore
  readonly hostKeys: HostKeyStore
  readonly snippets: SnippetStore
  readonly transfers: TransferStore
  readonly aiChats: AiChatStore
  readonly mcpAudit: McpAuditStore
  /** 外部 MCP 工具调用审计（C1） */
  readonly mcpClientAudit: McpClientAuditStore
  /** 外部 MCP 客户端（C1）：AI 助手挂载用户自定义 MCP Server */
  readonly mcpClients: McpClientManager
  readonly ssh: ConnectionManager
  readonly sessions: SessionManager
  readonly sftp: SftpService
  readonly ai: AiService
  readonly agent: AgentService
  /** SFTP 面板自然语言助理（B3）：计划先行 + 工具循环 */
  readonly sftpAi: SftpAgentService
  /** 多主机批量 AI 运维（B6）：计划审批 + 并发下发 */
  readonly batchAi: BatchAiService
  readonly mcp: McpService
  readonly hostKeyGate: HostKeyGate
  /** MCP 写命令执行前的人工确认闸门（外部客户端请求时全局弹窗） */
  readonly commandApprovalGate: CommandApprovalGate
  /** 本地终端（node-pty）会话：与 SSH 会话共用数据/状态事件通道 */
  readonly localShells: LocalShellService
  /** 端口转发隧道服务 */
  readonly tunnels: TunnelService
  /** 服务器资源监控采集（A5） */
  readonly metrics: MetricsService
  /** 会话输出录制（A8） */
  readonly recordings: SessionRecorder
  /** 录制 AI 摘要（B4）：本地录制 → 流式 Markdown 摘要 */
  readonly recordingAi: RecordingSummaryService
  /** Runbook 自动生成（C3）：多条录制 → 带参数模板的命令与脚本 */
  readonly runbook: RunbookService
  /** 软件更新（GitHub Releases） */
  readonly updates: UpdateService

  constructor(userDataDir: string) {
    this.settings = new SettingsStore(join(userDataDir, 'settings.json'))
    this.vault = new CredentialVault(
      join(userDataDir, 'credentials.enc'),
      new SafeStorageProtector()
    )
    this.connections = new ConnectionStore(join(userDataDir, 'connections.json'), this.vault)
    this.hostKeys = new HostKeyStore(join(userDataDir, 'hostKeys.json'))
    this.snippets = new SnippetStore(join(userDataDir, 'snippets.json'))
    this.transfers = new TransferStore(join(userDataDir, 'transfers.json'))
    this.aiChats = new AiChatStore(join(userDataDir, 'ai-chats.json'))
    this.mcpAudit = new McpAuditStore(join(userDataDir, 'mcp-audit.json'))
    this.mcpClientAudit = new McpClientAuditStore(join(userDataDir, 'mcp-client-audit.json'))
    this.mcpClients = new McpClientManager({
      settings: this.settings,
      vault: this.vault,
      audit: this.mcpClientAudit,
      version: app.getVersion()
    })
    const tunnelStore = new TunnelStore(join(userDataDir, 'tunnels.json'))

    this.hostKeyGate = new HostKeyGate(this.hostKeys, (request) => {
      for (const win of BrowserWindow.getAllWindows()) {
        win.webContents.send(IpcChannels.evHostKeyPrompt, request)
      }
    })

    this.commandApprovalGate = new CommandApprovalGate((prompt) => {
      for (const win of BrowserWindow.getAllWindows()) {
        win.webContents.send(IpcChannels.evMcpConfirm, prompt)
      }
    })

    this.ssh = new ConnectionManager(async (connectionId) => {
      // 跳板链：先把连接展开成完整的逐级链路，多跳时借前一跳的转发通道建连
      const chainDeps: JumpChainDeps = {
        listConnections: () => this.connections.listConnections(),
        getSecret: (id) => this.connections.getSecret(id),
        hostKeyOptions: (host, port) => this.hostKeyOptions(host, port)
      }
      const hops = await resolveJumpChain(connectionId, chainDeps)
      if (hops.length <= 1) {
        const meta = hops[0].meta
        return buildConnectConfig(
          meta,
          await this.connections.getSecret(meta.id),
          this.hostKeyOptions(meta.host, meta.port)
        )
      }
      const chain = await connectThroughChain(hops, chainDeps)
      return chain.config
    })

    const sink: SessionEventSink = {
      emitData: (sessionId, data) => {
        for (const win of BrowserWindow.getAllWindows()) {
          win.webContents.send(IpcChannels.evSessionData, { sessionId, data })
        }
      },
      emitStatus: (sessionId, status, errorMessage) => {
        for (const win of BrowserWindow.getAllWindows()) {
          win.webContents.send(IpcChannels.evSessionStatus, { sessionId, status, errorMessage })
        }
        if (status !== 'connected') this.agent?.reset(sessionId)
      }
    }
    this.recordings = new SessionRecorder({
      dir: join(userDataDir, 'recordings'),
      key: loadOrCreateRecordingKey(
        join(userDataDir, 'recordings.key'),
        new SafeStorageProtector()
      ),
      flags: () => {
        const current = this.settings.current()
        return {
          recordingEnabled: current?.sessionRecordingEnabled ?? false,
          logEnabled: current?.sessionLogEnabled ?? false
        }
      },
      onStateChange: (sessionId, active) => {
        for (const win of BrowserWindow.getAllWindows()) {
          win.webContents.send(IpcChannels.evRecordingState, { sessionId, active })
        }
      }
    })

    this.sessions = new SessionManager(
      this.ssh,
      sink,
      async (connectionId) => {
        const meta = (await this.connections.listConnections()).find((c) => c.id === connectionId)
        return meta ? { name: meta.name } : null
      },
      this.recordings
    )

    // 本地终端复用同一条数据/状态通道：渲染层的终端组件无需区分会话来源
    this.localShells = new LocalShellService(sink)

    this.tunnels = new TunnelService(
      this.ssh,
      {
        emitState: (state) => {
          for (const win of BrowserWindow.getAllWindows()) {
            win.webContents.send(IpcChannels.evTunnelState, state)
          }
        }
      },
      tunnelStore
    )

    const transferSink: TransferEventSink = {
      emitStart: (ev) => {
        for (const win of BrowserWindow.getAllWindows()) {
          win.webContents.send(IpcChannels.evTransferStart, ev)
        }
        // 传输留痕：入队即落一条记录，失败/取消也能在历史里看到
        void this.transfers.recordStart({
          id: ev.transferId,
          direction: ev.direction,
          name:
            ev.direction === 'download' ? basename(ev.localPath) : posix.basename(ev.remotePath),
          remotePath: ev.remotePath,
          localPath: ev.localPath,
          transferred: 0,
          total: 0,
          status: 'running',
          startedAt: ev.startedAt
        })
      },
      emitProgress: (ev) => {
        for (const win of BrowserWindow.getAllWindows()) {
          win.webContents.send(IpcChannels.evTransferProgress, ev)
        }
        void this.transfers.recordProgress(ev.transferId, ev.transferred, ev.total)
      },
      emitDone: (ev) => {
        for (const win of BrowserWindow.getAllWindows()) {
          win.webContents.send(IpcChannels.evTransferDone, ev)
        }
        const status = ev.ok ? 'done' : ev.error === '已取消' ? 'canceled' : 'error'
        void this.transfers.recordFinish(ev.transferId, status, ev.error)
      },
      emitUpdate: (ev) => {
        for (const win of BrowserWindow.getAllWindows()) {
          win.webContents.send(IpcChannels.evTransferUpdate, ev)
        }
        // 暂停等状态变化时刷新记录里的已传字节
        if (typeof ev.transferred === 'number' && typeof ev.total === 'number') {
          void this.transfers.recordProgress(ev.transferId, ev.transferred, ev.total)
        }
      }
    }
    const searchSink: SearchEventSink = {
      emitSearch: (ev) => {
        for (const win of BrowserWindow.getAllWindows()) {
          win.webContents.send(IpcChannels.evSftpSearch, ev)
        }
      }
    }
    this.sftp = new SftpService(
      this.ssh,
      transferSink,
      searchSink,
      async () => {
        const settings = await this.settings.get()
        return settings.transferSizeLimitMB * 1024 * 1024
      },
      async () => {
        const settings = await this.settings.get()
        return settings.transferConcurrency
      }
    )

    this.ai = new AiService(
      {
        settings: this.settings,
        vault: this.vault,
        connections: this.connections,
        sessions: this.sessions
      },
      {
        emitChunk: (ev) => {
          for (const win of BrowserWindow.getAllWindows()) {
            win.webContents.send(IpcChannels.evAiChunk, ev)
          }
        },
        emitDone: (ev) => {
          for (const win of BrowserWindow.getAllWindows()) {
            win.webContents.send(IpcChannels.evAiDone, ev)
          }
        }
      }
    )

    this.agent = new AgentService(
      {
        settings: this.settings,
        vault: this.vault,
        sessions: this.sessions,
        connections: this.connections,
        exec: (connectionId, command, timeoutMs) => this.ssh.exec(connectionId, command, timeoutMs),
        mcpClients: this.mcpClients
      },
      {
        emit: (ev) => {
          for (const win of BrowserWindow.getAllWindows()) {
            win.webContents.send(IpcChannels.evAiChat, ev)
          }
        }
      }
    )

    this.sftpAi = new SftpAgentService(
      {
        settings: this.settings,
        vault: this.vault,
        connections: this.connections,
        sftp: this.sftp,
        exec: (connectionId, command, timeoutMs) => this.ssh.exec(connectionId, command, timeoutMs),
        localDownloadDir: () => app.getPath('downloads')
      },
      {
        emit: (ev) => {
          for (const win of BrowserWindow.getAllWindows()) {
            win.webContents.send(IpcChannels.evSftpAi, ev)
          }
        }
      }
    )

    this.batchAi = new BatchAiService(
      {
        settings: this.settings,
        vault: this.vault,
        connections: this.connections,
        exec: (connectionId, command, timeoutMs) => this.ssh.exec(connectionId, command, timeoutMs)
      },
      {
        emit: (ev) => {
          for (const win of BrowserWindow.getAllWindows()) {
            win.webContents.send(IpcChannels.evBatchAi, ev)
          }
        }
      }
    )

    this.recordingAi = new RecordingSummaryService(
      {
        settings: this.settings,
        vault: this.vault,
        connections: this.connections,
        recordings: this.recordings
      },
      {
        emit: (ev) => {
          for (const win of BrowserWindow.getAllWindows()) {
            win.webContents.send(IpcChannels.evRecordingAi, ev)
          }
        }
      }
    )

    this.runbook = new RunbookService(
      {
        settings: this.settings,
        vault: this.vault,
        connections: this.connections,
        recordings: this.recordings
      },
      {
        emit: (ev) => {
          for (const win of BrowserWindow.getAllWindows()) {
            win.webContents.send(IpcChannels.evRunbook, ev)
          }
        }
      }
    )

    this.mcp = new McpService(this, (ev) => {
      for (const win of BrowserWindow.getAllWindows()) {
        win.webContents.send(IpcChannels.evMcpActivity, ev)
      }
    })

    this.metrics = new MetricsService(
      (connectionId, command, timeoutMs) => this.ssh.exec(connectionId, command, timeoutMs),
      (ev) => {
        for (const win of BrowserWindow.getAllWindows()) {
          win.webContents.send(IpcChannels.evMetrics, ev)
        }
      }
    )

    this.updates = new UpdateService((ev) => {
      for (const win of BrowserWindow.getAllWindows()) {
        win.webContents.send(IpcChannels.evUpdateProgress, ev)
      }
    })
  }

  /**
   * 会话输入：按会话归属路由到 SSH 会话或本地 shell。
   *
   * 两类会话在渲染层是同构的（都只有 sessionId），因此路由只能发生在主进程。
   */
  sessionInput(sessionId: string, data: Uint8Array): void {
    if (this.localShells.has(sessionId)) {
      this.localShells.input(sessionId, data)
      return
    }
    this.sessions.input(sessionId, data)
  }

  /** 终端尺寸同步：同样按会话归属路由。 */
  sessionResize(sessionId: string, cols: number, rows: number): void {
    if (this.localShells.has(sessionId)) {
      this.localShells.resize(sessionId, cols, rows)
      return
    }
    this.sessions.resize(sessionId, cols, rows)
  }

  /** 关闭会话：本地 shell 与 SSH 会话都要回收底层资源。 */
  async sessionClose(sessionId: string): Promise<void> {
    if (this.localShells.has(sessionId)) {
      await this.localShells.close(sessionId)
      return
    }
    this.agent.reset(sessionId)
    await this.sessions.close(sessionId)
  }

  /** 重连仅对 SSH 会话有效；本地 shell 退出后需要重新打开。 */
  async sessionReconnect(sessionId: string): Promise<void> {
    if (this.localShells.has(sessionId)) {
      throw new Error('本地终端不支持重连，请重新打开')
    }
    await this.sessions.reconnect(sessionId)
  }

  /**
   * 构造主机指纹校验选项：把 ssh2 的 hostVerifier 接到指纹闸门上。
   *
   * 指纹被拒时 ssh2 只会给通用握手错误，这里通过 hostKeyFailure 把具体原因带出去。
   */
  hostKeyOptions(host: string, port: number): SshConnectOptions {
    let failure: Error | undefined
    const hostVerifier: HostVerifier = (key, verify) => {
      this.hostKeyGate.verify(host, port, key).then(
        () => verify(true),
        (err: Error) => {
          failure = err
          verify(false)
        }
      )
    }
    return {
      hostVerifier,
      hostKeyFailure: () => failure
    }
  }
}
