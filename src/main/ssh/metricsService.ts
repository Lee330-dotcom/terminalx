import { ExecCommandResult, MetricsEvent, MetricsSample } from '@shared/types'
import { truncateExecOutput } from '../mcp/mcpService'

/** 一次取齐 CPU / 内存 / 网卡 / 根分区，输出通常 < 2KB；固定只读，不接受外部输入。 */
export const METRICS_COMMAND =
  'LC_ALL=C sh -c \'head -n 1 /proc/stat; echo @@MEM; grep -E "^(MemTotal|MemAvailable|MemFree|Buffers|Cached):" /proc/meminfo; echo @@NET; cat /proc/net/dev; echo @@DISK; df -kP / 2>/dev/null || df -k /\''

export const DEFAULT_METRICS_INTERVAL_MS = 5000
export const MIN_METRICS_INTERVAL_MS = 2000
export const MAX_METRICS_INTERVAL_MS = 60000
const POLL_TIMEOUT_MS = 8000

export function clampMetricsInterval(intervalMs?: number): number {
  if (intervalMs == null || !Number.isFinite(intervalMs)) return DEFAULT_METRICS_INTERVAL_MS
  return Math.min(
    MAX_METRICS_INTERVAL_MS,
    Math.max(MIN_METRICS_INTERVAL_MS, Math.round(intervalMs))
  )
}

export interface RawCounters {
  cpuTotal: number
  cpuIdle: number
  netRxBytes: number
  netTxBytes: number
  timestamp: number
}

export interface ParsedMetrics {
  cpuTotal: number
  cpuIdle: number
  netRxBytes: number
  netTxBytes: number
  memTotalBytes: number
  memAvailableBytes: number
  diskTotalBytes: number
  diskUsedBytes: number
}

function parseCpu(section: string): { total: number; idle: number } | null {
  const line = section.split('\n').find((l) => l.startsWith('cpu '))
  if (!line) return null
  const fields = line.trim().split(/\s+/).slice(1, 9).map(Number)
  if (fields.length < 4 || fields.some((n) => !Number.isFinite(n))) return null
  const total = fields.reduce((sum, n) => sum + n, 0)
  const idle = fields[3] + (fields[4] ?? 0)
  return total > 0 ? { total, idle } : null
}

function parseMem(section: string): { total: number; available: number } | null {
  const values = new Map<string, number>()
  for (const line of section.split('\n')) {
    const match = /^(MemTotal|MemAvailable|MemFree|Buffers|Cached):\s+(\d+)\s*kB/.exec(line)
    if (match) values.set(match[1], Number(match[2]))
  }
  const totalKb = values.get('MemTotal')
  if (!totalKb) return null
  const availableKb =
    values.get('MemAvailable') ??
    (values.get('MemFree') ?? 0) + (values.get('Buffers') ?? 0) + (values.get('Cached') ?? 0)
  return { total: totalKb * 1024, available: availableKb * 1024 }
}

function parseNet(section: string): { rx: number; tx: number } | null {
  let rx = 0
  let tx = 0
  let found = false
  for (const line of section.split('\n')) {
    const colon = line.indexOf(':')
    if (colon < 0) continue
    const name = line.slice(0, colon).trim()
    if (!name || name === 'lo' || name.includes('|')) continue
    const fields = line
      .slice(colon + 1)
      .trim()
      .split(/\s+/)
      .map(Number)
    if (fields.length < 9 || !Number.isFinite(fields[0]) || !Number.isFinite(fields[8])) continue
    rx += fields[0]
    tx += fields[8]
    found = true
  }
  return found ? { rx, tx } : null
}

function parseDisk(section: string): { total: number; used: number } | null {
  for (const line of section.split('\n').reverse()) {
    const fields = line.trim().split(/\s+/)
    if (fields.length < 6) continue
    const total = Number(fields[1])
    const used = Number(fields[2])
    if (Number.isFinite(total) && total > 0 && Number.isFinite(used) && used >= 0) {
      return { total: total * 1024, used: used * 1024 }
    }
  }
  return null
}

/** 解析采集命令输出；任一段缺失（非 Linux 主机等）返回 null。 */
export function parseMetricsOutput(text: string): ParsedMetrics | null {
  const memIdx = text.indexOf('@@MEM')
  const netIdx = text.indexOf('@@NET')
  const diskIdx = text.indexOf('@@DISK')
  if (memIdx < 0 || netIdx < 0 || diskIdx < 0) return null
  const cpu = parseCpu(text.slice(0, memIdx))
  const mem = parseMem(text.slice(memIdx + '@@MEM'.length, netIdx))
  const net = parseNet(text.slice(netIdx + '@@NET'.length, diskIdx))
  const disk = parseDisk(text.slice(diskIdx + '@@DISK'.length))
  if (!cpu || !mem || !net || !disk) return null
  return {
    cpuTotal: cpu.total,
    cpuIdle: cpu.idle,
    netRxBytes: net.rx,
    netTxBytes: net.tx,
    memTotalBytes: mem.total,
    memAvailableBytes: mem.available,
    diskTotalBytes: disk.total,
    diskUsedBytes: disk.used
  }
}

function clampPercent(value: number): number {
  if (!Number.isFinite(value)) return 0
  return Math.min(100, Math.max(0, Math.round(value * 10) / 10))
}

/** 由解析结果与上一帧计数器生成采样；首帧 CPU 用开机以来均值、网络速率为 0。 */
export function buildSample(
  connectionId: string,
  parsed: ParsedMetrics,
  prev: RawCounters | undefined,
  now: number
): MetricsSample {
  let cpuPercent: number
  if (prev && parsed.cpuTotal > prev.cpuTotal) {
    const dTotal = parsed.cpuTotal - prev.cpuTotal
    const dIdle = Math.max(0, parsed.cpuIdle - prev.cpuIdle)
    cpuPercent = clampPercent((1 - dIdle / dTotal) * 100)
  } else if (parsed.cpuTotal > 0) {
    cpuPercent = clampPercent((1 - parsed.cpuIdle / parsed.cpuTotal) * 100)
  } else {
    cpuPercent = 0
  }

  let netRxBps = 0
  let netTxBps = 0
  if (prev) {
    const dtSeconds = (now - prev.timestamp) / 1000
    if (dtSeconds > 0) {
      netRxBps = Math.max(0, Math.round((parsed.netRxBytes - prev.netRxBytes) / dtSeconds))
      netTxBps = Math.max(0, Math.round((parsed.netTxBytes - prev.netTxBytes) / dtSeconds))
    }
  }

  return {
    connectionId,
    timestamp: now,
    cpuPercent,
    memUsedBytes: Math.max(0, parsed.memTotalBytes - parsed.memAvailableBytes),
    memTotalBytes: parsed.memTotalBytes,
    diskUsedBytes: parsed.diskUsedBytes,
    diskTotalBytes: parsed.diskTotalBytes,
    netRxBps,
    netTxBps
  }
}

interface PollState {
  timer: ReturnType<typeof setInterval>
  intervalMs: number
  prev?: RawCounters
  busy: boolean
}

export type MetricsExecFn = (
  connectionId: string,
  command: string,
  timeoutMs: number
) => Promise<ExecCommandResult>

/**
 * 每连接独立轮询；失败即停止该连接并广播 error（静默降级，不影响终端）。
 * 采样走独立 exec 通道，不注入任何交互式 shell。
 */
export class MetricsService {
  private readonly states = new Map<string, PollState>()

  constructor(
    private readonly exec: MetricsExecFn,
    private readonly emit: (ev: MetricsEvent) => void = () => {}
  ) {}

  isRunning(connectionId: string): boolean {
    return this.states.has(connectionId)
  }

  start(connectionId: string, intervalMs?: number): void {
    const interval = clampMetricsInterval(intervalMs)
    const existing = this.states.get(connectionId)
    if (existing) {
      // 已在采集：仅调整间隔，保留速率计数器避免假 0 点
      if (existing.intervalMs === interval) return
      clearInterval(existing.timer)
      existing.intervalMs = interval
      existing.timer = setInterval(() => void this.poll(connectionId), interval)
      return
    }
    const state: PollState = {
      intervalMs: interval,
      busy: false,
      timer: setInterval(() => void this.poll(connectionId), interval)
    }
    this.states.set(connectionId, state)
    this.emit({ type: 'state', connectionId, status: 'running' })
    void this.poll(connectionId)
  }

  stop(connectionId: string): void {
    const state = this.states.get(connectionId)
    if (!state) return
    clearInterval(state.timer)
    this.states.delete(connectionId)
    this.emit({ type: 'state', connectionId, status: 'stopped' })
  }

  stopAll(): void {
    for (const id of [...this.states.keys()]) this.stop(id)
  }

  private fail(connectionId: string, message: string): void {
    const state = this.states.get(connectionId)
    if (!state) return
    clearInterval(state.timer)
    this.states.delete(connectionId)
    this.emit({ type: 'state', connectionId, status: 'error', error: message })
  }

  private async poll(connectionId: string): Promise<void> {
    const state = this.states.get(connectionId)
    if (!state || state.busy) return
    state.busy = true
    try {
      const result = await this.exec(connectionId, METRICS_COMMAND, POLL_TIMEOUT_MS)
      const current = this.states.get(connectionId)
      if (!current) return
      const { stdout } = truncateExecOutput(result.stdout, result.stderr)
      const parsed = parseMetricsOutput(stdout)
      if (!parsed) {
        const reason = result.stderr.trim() || `采集命令退出码 ${result.exitCode ?? '未知'}`
        throw new Error(`当前主机不支持监控（${reason}）`)
      }
      const sample = buildSample(connectionId, parsed, current.prev, Date.now())
      current.prev = {
        cpuTotal: parsed.cpuTotal,
        cpuIdle: parsed.cpuIdle,
        netRxBytes: parsed.netRxBytes,
        netTxBytes: parsed.netTxBytes,
        timestamp: sample.timestamp
      }
      this.emit({ type: 'sample', sample })
    } catch (err) {
      this.fail(connectionId, err instanceof Error ? err.message : String(err))
    } finally {
      const current = this.states.get(connectionId)
      if (current) current.busy = false
    }
  }
}
