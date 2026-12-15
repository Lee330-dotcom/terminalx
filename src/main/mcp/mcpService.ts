import { randomUUID, timingSafeEqual } from 'crypto'
import { readFileSync } from 'fs'
import { createServer, IncomingMessage, Server, ServerResponse } from 'http'
import { join } from 'path'
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js'
import { StreamableHTTPServerTransport } from '@modelcontextprotocol/sdk/server/streamableHttp.js'
import { z } from 'zod'
import {
  ConnectionMeta,
  ExecCommandResult,
  McpActivityEvent,
  McpActiveExecution
} from '@shared/types'
import type { AppContext } from '../appContext'
import { evaluateCommand, learnFromApproval, learnFromRejection } from '../ai/commandPolicy'

const APP_VERSION = ((): string => {
  try {
    return (
      JSON.parse(readFileSync(join(__dirname, '../../package.json'), 'utf8')) as {
        version: string
      }
    ).version
  } catch {
    return '0.0.0'
  }
})()

const MAX_BODY_BYTES = 1024 * 1024
const MAX_OUTPUT_BYTES = 50 * 1024
/** 活动事件输出节流窗口（毫秒）：合并小块输出，避免 IPC 洪泛 */
const ACTIVITY_FLUSH_MS = 120
/** 进行中任务保留的输出尾长度 */
const ACTIVITY_TAIL_CHARS = 4096

/** 单流截断：保留头尾，中间标注被截掉的字节数。 */
function truncateStream(buf: Buffer, headBytes: number, tailBytes: number): string {
  if (buf.length <= headBytes + tailBytes) return buf.toString('utf8')
  const head = buf.subarray(0, headBytes).toString('utf8')
  const tail = buf.subarray(buf.length - tailBytes).toString('utf8')
  const cut = buf.length - headBytes - tailBytes
  return `${head}\n...[中间省略 ${cut} 字节]...\n${tail}`
}

/** 总输出 50KB 预算：stdout 头尾各 24KB，stderr 头尾各 1KB。 */
export function truncateExecOutput(
  stdout: string,
  stderr: string,
  maxBytes = MAX_OUTPUT_BYTES
): { stdout: string; stderr: string; truncated: boolean } {
  const outBuf = Buffer.from(stdout, 'utf8')
  const errBuf = Buffer.from(stderr, 'utf8')
  if (outBuf.length + errBuf.length <= maxBytes) {
    return { stdout, stderr, truncated: false }
  }
  return {
    stdout: truncateStream(outBuf, 24 * 1024, 24 * 1024),
    stderr: truncateStream(errBuf, 1024, 1024),
    truncated: true
  }
}

function toolError(err: unknown): { content: { type: 'text'; text: string }[]; isError: true } {
  const message = err instanceof Error ? err.message : String(err)
  return { content: [{ type: 'text', text: `错误：${message}` }], isError: true }
}

/** 命令未执行（被策略拒绝 / 用户拒绝）的结构化返回，与执行结果同构。 */
function execErrorResult(error: string): { content: { type: 'text'; text: string }[] } {
  return {
    content: [
      {
        type: 'text',
        text: JSON.stringify({
          error,
          stdout: '',
          stderr: '',
          exit_code: null,
          truncated: false,
          duration_ms: 0
        })
      }
    ]
  }
}

function firstLine(text: string, max = 200): string {
  const line =
    text
      .split('\n')
      .find((l) => l.trim().length > 0)
      ?.trim() ?? ''
  return line.length > max ? `${line.slice(0, max)}…` : line
}

interface ActiveExecution {
  meta: McpActiveExecution
  flushTimer: NodeJS.Timeout | null
  pending: string
}

/**
 * 应用内 MCP server：Streamable HTTP（127.0.0.1:<port>/mcp）+ Bearer token。
 * 无状态模式（每个请求独立 transport 实例）。
 *
 * B1 密钥托管：凭据不出主进程（既有约束）；按连接授权（mcpAccess）、
 * 每次 exec_command 审计留痕、执行活动实时推送渲染层。
 */
export class McpService {
  private httpServer: Server | null = null
  private token = ''
  private enabled = false
  /** 进行中的执行（executionId -> 运行态），供面板打开时补齐实时列表 */
  private readonly active = new Map<string, ActiveExecution>()

  constructor(
    private readonly ctx: AppContext,
    private readonly emitActivity: (ev: McpActivityEvent) => void = () => {}
  ) {}

  async start(): Promise<void> {
    const settings = await this.ctx.settings.get()
    if (!settings.mcpEnabled) return
    this.enabled = true
    this.token = settings.mcpToken

    this.httpServer = createServer((req, res) => this.handle(req, res))
    await new Promise<void>((resolvePromise, reject) => {
      this.httpServer!.once('error', reject)
      this.httpServer!.listen(settings.mcpPort, '127.0.0.1', () => {
        this.httpServer!.removeListener('error', reject)
        resolvePromise()
      })
    })
  }

  async stop(): Promise<void> {
    this.enabled = false
    const server = this.httpServer
    this.httpServer = null
    if (server) {
      await new Promise<void>((resolvePromise) => server.close(() => resolvePromise()))
    }
  }

  async restart(): Promise<void> {
    await this.stop()
    await this.start()
  }

  /** 当前进行中的 MCP 执行（含输出尾）。 */
  listActivity(): McpActiveExecution[] {
    return [...this.active.values()].map((a) => ({ ...a.meta }))
  }

  private isAuthorized(req: IncomingMessage): boolean {
    if (!this.enabled) return false
    const header = req.headers.authorization ?? ''
    const prefix = 'Bearer '
    if (!header.startsWith(prefix)) return false
    const provided = Buffer.from(header.slice(prefix.length))
    const expected = Buffer.from(this.token)
    return provided.length === expected.length && timingSafeEqual(provided, expected)
  }

  /** 审计写入是旁路：失败只记日志，不影响命令执行。 */
  private audit(entry: {
    caller: string
    connectionId: string
    connectionName: string
    host: string
    command: string
    decision: 'auto' | 'approved' | 'rejected' | 'denied'
    ok: boolean
    exitCode: number | null
    durationMs: number
    summary: string
  }): void {
    void this.ctx.mcpAudit.append(entry).catch((err) => {
      console.error('MCP 审计写入失败:', err)
    })
  }

  /** 连接是否对 MCP 开放（不存在或显式关闭都视为不可用）。 */
  private isConnAllowed(conn: ConnectionMeta | undefined): conn is ConnectionMeta {
    return conn != null && conn.mcpAccess !== false
  }

  private async findConnection(connectionId: string): Promise<ConnectionMeta | undefined> {
    const connections = await this.ctx.connections.listConnections()
    return connections.find((c) => c.id === connectionId)
  }

  private registerTools(mcp: McpServer, disabled: ReadonlySet<string>, caller: string): void {
    const ctx = this.ctx

    if (!disabled.has('list_connections')) {
      mcp.registerTool(
        'list_connections',
        {
          description:
            '列出对 MCP 开放的 SSH 连接及其在线状态（不含任何凭据；用户关闭授权的连接不可见）'
        },
        async () => {
          const connections = (
            await ctx.connections.listConnectionsWithStatus((id) => ctx.ssh.isOnline(id))
          ).filter((c) => c.mcpAccess !== false)
          return {
            content: [{ type: 'text' as const, text: JSON.stringify({ connections }, null, 2) }]
          }
        }
      )
    }

    if (!disabled.has('list_sessions')) {
      mcp.registerTool(
        'list_sessions',
        {
          description:
            '列出当前打开的终端会话（含标签标题与状态；未对 MCP 开放的连接上的会话不可见）'
        },
        async () => {
          const connections = await ctx.connections.listConnections()
          const allowed = new Set(connections.filter((c) => c.mcpAccess !== false).map((c) => c.id))
          const sessions = ctx.sessions.list().filter((s) => allowed.has(s.connectionId))
          return {
            content: [{ type: 'text' as const, text: JSON.stringify({ sessions }, null, 2) }]
          }
        }
      )
    }

    if (!disabled.has('exec_command')) {
      mcp.registerTool(
        'exec_command',
        {
          description:
            '在指定连接上执行命令（复用已有连接，无活跃连接时临时建立），输出超过 50KB 自动截断。不影响交互式终端。',
          inputSchema: {
            connection_id: z.string().describe('连接 ID，来自 list_connections'),
            command: z.string().describe('要执行的 shell 命令'),
            timeout: z
              .number()
              .int()
              .min(1000)
              .max(600000)
              .optional()
              .describe('超时毫秒数，默认 120000')
          }
        },
        async (args): Promise<{ content: { type: 'text'; text: string }[] }> => {
          const conn = await this.findConnection(args.connection_id)
          const connectionName = conn?.name ?? args.connection_id
          const host = conn?.host ?? ''
          let startedAt = Date.now()
          const elapsed = (): number => Date.now() - startedAt
          let decision: 'auto' | 'approved' | 'rejected' | 'denied' = 'auto'

          const auditResult = (
            ok: boolean,
            exitCode: number | null,
            durationMs: number,
            summary: string
          ): void =>
            this.audit({
              caller,
              connectionId: args.connection_id,
              connectionName,
              host,
              command: args.command,
              decision,
              ok,
              exitCode,
              durationMs,
              summary
            })

          try {
            if (!this.isConnAllowed(conn)) {
              decision = 'denied'
              const reason = conn ? '该主机未对 MCP 开放' : `连接不存在：${args.connection_id}`
              auditResult(false, null, 0, reason)
              return execErrorResult(reason)
            }

            // 命令策略检查：防止越界执行；确认模式由全局设置决定
            const settings = await ctx.settings.get()
            const verdict = evaluateCommand(args.command, settings.commandApprovalMode, {
              allowlist: settings.commandAllowlist
            })
            if (verdict.verdict === 'reject') {
              decision = 'rejected'
              auditResult(false, null, 0, `命令被拒绝：${verdict.reason}`)
              return execErrorResult(`命令被拒绝：${verdict.reason}`)
            }
            if (verdict.verdict === 'confirm') {
              // 写命令：挂起请求，等应用内核确认，批准后才执行
              const requestId = randomUUID()
              const approved = await ctx.commandApprovalGate.request(
                {
                  requestId,
                  command: args.command,
                  connectionId: args.connection_id,
                  connectionName,
                  reason: verdict.reason,
                  risk: verdict.risk
                },
                settings.mcpConfirmTimeoutMs
              )
              console.log(
                `[mcp] 写命令${approved ? '已获批准' : '被拒绝'}：` +
                  `${args.connection_id} requestId=${requestId} command=${JSON.stringify(args.command)}`
              )
              if (!approved) {
                await learnFromRejection(ctx.settings, args.command)
                decision = 'rejected'
                auditResult(false, null, 0, '用户拒绝或确认超时')
                return execErrorResult('用户拒绝执行该命令')
              }
              decision = 'approved'
              await learnFromApproval(ctx.settings, args.command)
            }

            // ---- 实时活动：start -> 节流 output -> end ----
            const executionId = randomUUID()
            startedAt = Date.now()
            const activeEntry: ActiveExecution = {
              meta: {
                executionId,
                connectionId: args.connection_id,
                connectionName,
                command: args.command,
                caller,
                startedAt,
                outputTail: ''
              },
              flushTimer: null,
              pending: ''
            }
            this.active.set(executionId, activeEntry)
            this.emitActivity({
              type: 'exec-start',
              executionId,
              connectionId: args.connection_id,
              connectionName,
              command: args.command,
              caller,
              timestamp: startedAt
            })

            const flushOutput = (): void => {
              if (activeEntry.flushTimer) {
                clearTimeout(activeEntry.flushTimer)
                activeEntry.flushTimer = null
              }
              if (!activeEntry.pending) return
              const output = activeEntry.pending
              activeEntry.pending = ''
              this.emitActivity({
                type: 'exec-output',
                executionId,
                connectionId: args.connection_id,
                connectionName,
                command: args.command,
                caller,
                timestamp: Date.now(),
                output
              })
            }

            const onOutput = (chunk: string): void => {
              const tail = activeEntry.meta.outputTail + chunk
              activeEntry.meta.outputTail =
                tail.length > ACTIVITY_TAIL_CHARS ? tail.slice(-ACTIVITY_TAIL_CHARS) : tail
              activeEntry.pending += chunk
              if (!activeEntry.flushTimer) {
                activeEntry.flushTimer = setTimeout(flushOutput, ACTIVITY_FLUSH_MS)
              }
            }

            let result: ExecCommandResult
            try {
              result = await ctx.ssh.exec(args.connection_id, args.command, args.timeout, onOutput)
            } catch (err) {
              flushOutput()
              this.active.delete(executionId)
              this.emitActivity({
                type: 'exec-end',
                executionId,
                connectionId: args.connection_id,
                connectionName,
                command: args.command,
                caller,
                timestamp: Date.now(),
                ok: false,
                exitCode: null,
                durationMs: elapsed()
              })
              throw err
            }
            flushOutput()
            this.active.delete(executionId)

            const { stdout, stderr, truncated } = truncateExecOutput(result.stdout, result.stderr)
            const ok = result.exitCode === 0
            this.emitActivity({
              type: 'exec-end',
              executionId,
              connectionId: args.connection_id,
              connectionName,
              command: args.command,
              caller,
              timestamp: Date.now(),
              ok,
              exitCode: result.exitCode,
              durationMs: result.durationMs
            })
            auditResult(
              ok,
              result.exitCode,
              result.durationMs,
              firstLine(stdout) || firstLine(stderr) || '(无输出)'
            )
            return {
              content: [
                {
                  type: 'text',
                  text: JSON.stringify(
                    {
                      stdout,
                      stderr,
                      exit_code: result.exitCode,
                      truncated,
                      duration_ms: result.durationMs
                    },
                    null,
                    2
                  )
                }
              ]
            }
          } catch (err) {
            const message = err instanceof Error ? err.message : String(err)
            auditResult(false, null, elapsed(), message)
            return toolError(err)
          }
        }
      )
    }

    if (!disabled.has('read_terminal')) {
      mcp.registerTool(
        'read_terminal',
        {
          description: '读取指定终端会话滚动缓冲中的最近 N 行输出（缓冲上限 10000 行）',
          inputSchema: {
            session_id: z.string().describe('会话 ID，来自 list_sessions'),
            lines: z.number().int().min(1).max(1000).optional().describe('读取行数，默认 100')
          }
        },
        async (args): Promise<{ content: { type: 'text'; text: string }[] }> => {
          try {
            const session = ctx.sessions.list().find((s) => s.id === args.session_id)
            if (session) {
              const conn = await this.findConnection(session.connectionId)
              if (!this.isConnAllowed(conn)) {
                return toolError(new Error('该主机未对 MCP 开放'))
              }
            }
            const result = ctx.sessions.readLines(args.session_id, args.lines ?? 100)
            return {
              content: [
                {
                  type: 'text',
                  text: JSON.stringify(
                    {
                      session_id: args.session_id,
                      lines: result.lines,
                      total_lines: result.totalLines
                    },
                    null,
                    2
                  )
                }
              ]
            }
          } catch (err) {
            return toolError(err)
          }
        }
      )
    }

    if (!disabled.has('sftp_list')) {
      mcp.registerTool(
        'sftp_list',
        {
          description: '列出远程目录内容（目录在前按名称排序）',
          inputSchema: {
            connection_id: z.string().describe('连接 ID'),
            path: z.string().describe('远程绝对路径，如 /home/user')
          }
        },
        async (args): Promise<{ content: { type: 'text'; text: string }[] }> => {
          try {
            if (!this.isConnAllowed(await this.findConnection(args.connection_id))) {
              return toolError(new Error('该主机未对 MCP 开放'))
            }
            const result = await ctx.sftp.list(args.connection_id, args.path)
            return {
              content: [{ type: 'text', text: JSON.stringify(result, null, 2) }]
            }
          } catch (err) {
            return toolError(err)
          }
        }
      )
    }

    if (!disabled.has('sftp_upload')) {
      mcp.registerTool(
        'sftp_upload',
        {
          description: '上传本地文件到远程（超过 100MB 拒绝）',
          inputSchema: {
            connection_id: z.string().describe('连接 ID'),
            local_path: z.string().describe('本地文件路径'),
            remote_path: z.string().describe('远程目标文件绝对路径')
          }
        },
        async (args): Promise<{ content: { type: 'text'; text: string }[] }> => {
          try {
            if (!this.isConnAllowed(await this.findConnection(args.connection_id))) {
              return toolError(new Error('该主机未对 MCP 开放'))
            }
            const result = await ctx.sftp.uploadAndWait(
              args.connection_id,
              args.local_path,
              args.remote_path
            )
            return {
              content: [
                {
                  type: 'text',
                  text: JSON.stringify({
                    ok: result.ok,
                    message: result.message,
                    bytes_transferred: result.bytesTransferred
                  })
                }
              ]
            }
          } catch (err) {
            return toolError(err)
          }
        }
      )
    }

    if (!disabled.has('sftp_download')) {
      mcp.registerTool(
        'sftp_download',
        {
          description: '下载远程文件到本地（超过 100MB 拒绝）',
          inputSchema: {
            connection_id: z.string().describe('连接 ID'),
            remote_path: z.string().describe('远程文件绝对路径'),
            local_path: z.string().describe('本地目标文件路径')
          }
        },
        async (args): Promise<{ content: { type: 'text'; text: string }[] }> => {
          try {
            if (!this.isConnAllowed(await this.findConnection(args.connection_id))) {
              return toolError(new Error('该主机未对 MCP 开放'))
            }
            const result = await ctx.sftp.downloadAndWait(
              args.connection_id,
              args.remote_path,
              args.local_path
            )
            return {
              content: [
                {
                  type: 'text',
                  text: JSON.stringify({
                    ok: result.ok,
                    message: result.message,
                    bytes_transferred: result.bytesTransferred
                  })
                }
              ]
            }
          } catch (err) {
            return toolError(err)
          }
        }
      )
    }
  }

  private async handle(req: IncomingMessage, res: ServerResponse): Promise<void> {
    res.setHeader('Access-Control-Allow-Origin', '*')
    res.setHeader('Access-Control-Allow-Headers', 'Authorization, Content-Type, Mcp-Session-Id')
    res.setHeader('Access-Control-Allow-Methods', 'GET, POST, DELETE, OPTIONS')

    if (req.method === 'OPTIONS') {
      res.writeHead(204)
      res.end()
      return
    }
    if (!this.isAuthorized(req)) {
      res.writeHead(401, { 'Content-Type': 'application/json' })
      res.end(
        JSON.stringify({
          jsonrpc: '2.0',
          error: { code: -32001, message: '未授权：缺少或错误的 Bearer token' },
          id: null
        })
      )
      return
    }
    if (req.url !== '/mcp') {
      res.writeHead(404, { 'Content-Type': 'application/json' })
      res.end(JSON.stringify({ error: 'not found' }))
      return
    }
    // 无状态模式：每个请求独立的 server + transport，不维护会话（GET/DELETE 不支持）
    if (req.method !== 'POST') {
      res.writeHead(405, { 'Content-Type': 'application/json' })
      res.end(
        JSON.stringify({
          jsonrpc: '2.0',
          error: { code: -32000, message: 'Method not allowed' },
          id: null
        })
      )
      return
    }
    const body = await readJsonBody(req, res)
    if (body === null) return

    const caller = String(req.headers['user-agent'] ?? 'unknown').slice(0, 80)
    const settings = await this.ctx.settings.get()
    const mcp = new McpServer({ name: 'terminalx', version: APP_VERSION })
    this.registerTools(mcp, new Set(settings.mcpDisabledTools ?? []), caller)
    const transport = new StreamableHTTPServerTransport({
      sessionIdGenerator: undefined
    })
    try {
      await mcp.connect(transport)
      await transport.handleRequest(req, res, body)
    } catch (err) {
      console.error('MCP 请求处理失败:', err)
      if (!res.headersSent) {
        res.writeHead(500, { 'Content-Type': 'application/json' })
        res.end(
          JSON.stringify({
            jsonrpc: '2.0',
            error: { code: -32603, message: 'Internal server error' },
            id: null
          })
        )
      }
    }
    res.on('close', () => {
      void transport.close()
      void mcp.close()
    })
  }
}

async function readJsonBody(req: IncomingMessage, res: ServerResponse): Promise<unknown | null> {
  const chunks: Buffer[] = []
  let size = 0
  for await (const chunk of req) {
    const buf = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk as string)
    size += buf.length
    if (size > MAX_BODY_BYTES) {
      res.writeHead(413, { 'Content-Type': 'application/json' })
      res.end(JSON.stringify({ error: 'request body too large' }))
      return null
    }
    chunks.push(buf)
  }
  try {
    return JSON.parse(Buffer.concat(chunks).toString('utf8'))
  } catch {
    res.writeHead(400, { 'Content-Type': 'application/json' })
    res.end(JSON.stringify({ error: 'invalid JSON body' }))
    return null
  }
}
