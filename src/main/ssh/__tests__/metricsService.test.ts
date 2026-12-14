import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { ExecCommandResult, MetricsEvent } from '@shared/types'
import {
  MetricsService,
  buildSample,
  clampMetricsInterval,
  parseMetricsOutput
} from '../metricsService'

const SAMPLE_FULL = `cpu  125000 800 45000 3880000 1200 0 900 0 0 0
@@MEM
MemTotal:       16384000 kB
MemFree:         1000000 kB
MemAvailable:    8000000 kB
Buffers:          200000 kB
Cached:          3000000 kB
@@NET
Inter-|   Receive                                                |  Transmit
 face |bytes    packets errs drop fifo frame compressed multicast|bytes    packets errs drop fifo colls carrier compressed
    lo: 5000000 100 0 0 0 0 0 0 5000000 100 0 0 0 0 0 0
  eth0: 1000000 200 0 0 0 0 0 0 300000 150 0 0 0 0 0 0
  eth1:  500000  50 0 0 0 0 0 0 100000  40 0 0 0 0 0 0
@@DISK
Filesystem     1024-blocks     Used Available Capacity Mounted on
/dev/disk1s1      100000000 25000000  75000000      25% /
`

function makeResult(stdout: string): ExecCommandResult {
  return { stdout, stderr: '', exitCode: 0, truncated: false, durationMs: 1 }
}

describe('parseMetricsOutput', () => {
  it('解析四类指标并排除回环接口', () => {
    const parsed = parseMetricsOutput(SAMPLE_FULL)
    expect(parsed).not.toBeNull()
    expect(parsed!.cpuTotal).toBe(125000 + 800 + 45000 + 3880000 + 1200 + 900)
    expect(parsed!.cpuIdle).toBe(3880000 + 1200)
    expect(parsed!.netRxBytes).toBe(1000000 + 500000)
    expect(parsed!.netTxBytes).toBe(300000 + 100000)
    expect(parsed!.memTotalBytes).toBe(16384000 * 1024)
    expect(parsed!.memAvailableBytes).toBe(8000000 * 1024)
    expect(parsed!.diskTotalBytes).toBe(100000000 * 1024)
    expect(parsed!.diskUsedBytes).toBe(25000000 * 1024)
  })

  it('缺少 MemAvailable 时回退 MemFree + Buffers + Cached', () => {
    const text = SAMPLE_FULL.replace('MemAvailable:    8000000 kB\n', '')
    const parsed = parseMetricsOutput(text)
    expect(parsed!.memAvailableBytes).toBe((1000000 + 200000 + 3000000) * 1024)
  })

  it('非 Linux 输出（缺段）返回 null', () => {
    expect(parseMetricsOutput('Darwin MacBook-Pro 25.0.0\n')).toBeNull()
    const noDisk = SAMPLE_FULL.replace('@@DISK', '')
    expect(parseMetricsOutput(noDisk)).toBeNull()
  })
})

describe('buildSample', () => {
  const parsed = parseMetricsOutput(SAMPLE_FULL)!

  it('首帧 CPU 取开机以来均值，网络速率为 0', () => {
    const sample = buildSample('c1', parsed, undefined, 1000)
    const bootCpu = (1 - parsed.cpuIdle / parsed.cpuTotal) * 100
    expect(sample.cpuPercent).toBeCloseTo(Math.round(bootCpu * 10) / 10, 5)
    expect(sample.netRxBps).toBe(0)
    expect(sample.netTxBps).toBe(0)
    expect(sample.memUsedBytes).toBe((16384000 - 8000000) * 1024)
  })

  it('次帧按时间差计算 CPU 占用与网络速率', () => {
    const prev = {
      cpuTotal: 1000000,
      cpuIdle: 800000,
      netRxBytes: 1000,
      netTxBytes: 500,
      timestamp: 1000
    }
    const current = {
      ...parsed,
      cpuTotal: 1000400,
      cpuIdle: 800100,
      netRxBytes: 3000,
      netTxBytes: 1500
    }
    const sample = buildSample('c1', current, prev, 3000)
    expect(sample.cpuPercent).toBe(75)
    expect(sample.netRxBps).toBe(1000)
    expect(sample.netTxBps).toBe(500)
  })
})

describe('clampMetricsInterval', () => {
  it('默认 5s，越界按 2s–60s 钳制', () => {
    expect(clampMetricsInterval(undefined)).toBe(5000)
    expect(clampMetricsInterval(100)).toBe(2000)
    expect(clampMetricsInterval(120000)).toBe(60000)
    expect(clampMetricsInterval(10000)).toBe(10000)
  })
})

describe('MetricsService', () => {
  beforeEach(() => {
    vi.useFakeTimers()
  })

  afterEach(() => {
    vi.useRealTimers()
  })

  function createService(exec: () => Promise<ExecCommandResult>): {
    service: MetricsService
    events: MetricsEvent[]
  } {
    const events: MetricsEvent[] = []
    const service = new MetricsService(vi.fn(exec), (ev) => events.push(ev))
    return { service, events }
  }

  it('start 立即采样并持续按间隔轮询', async () => {
    const { service, events } = createService(async () => makeResult(SAMPLE_FULL))
    service.start('c1')
    await vi.advanceTimersByTimeAsync(0)

    expect(events[0]).toMatchObject({ type: 'state', connectionId: 'c1', status: 'running' })
    expect(events[1]).toMatchObject({ type: 'sample' })
    expect(service.isRunning('c1')).toBe(true)

    await vi.advanceTimersByTimeAsync(5000)
    expect(events.filter((e) => e.type === 'sample')).toHaveLength(2)
  })

  it('采样未返回时跳过该 tick，不并发开通道', async () => {
    let resolveExec: (r: ExecCommandResult) => void = () => {}
    const exec = vi.fn(() => new Promise<ExecCommandResult>((resolve) => (resolveExec = resolve)))
    const service = new MetricsService(exec, () => {})
    service.start('c1', 5000)
    await vi.advanceTimersByTimeAsync(6000)
    expect(exec).toHaveBeenCalledTimes(1)
    resolveExec(makeResult(SAMPLE_FULL))
    await vi.advanceTimersByTimeAsync(0)
  })

  it('采集失败进入 error 并停止轮询', async () => {
    const exec = vi.fn(async () => {
      throw new Error('连接已断开')
    })
    const events: MetricsEvent[] = []
    const service = new MetricsService(exec, (ev) => events.push(ev))
    service.start('c1', 2000)
    await vi.advanceTimersByTimeAsync(0)

    const errorEvent = events.find((e) => e.type === 'state' && e.status === 'error')
    expect(errorEvent).toMatchObject({ connectionId: 'c1', error: '连接已断开' })
    expect(service.isRunning('c1')).toBe(false)

    await vi.advanceTimersByTimeAsync(10000)
    expect(exec).toHaveBeenCalledTimes(1)
  })

  it('非 Linux 主机（解析为空）判定为失败', async () => {
    const { service, events } = createService(async () => makeResult('Darwin kernel\n'))
    service.start('c1')
    await vi.advanceTimersByTimeAsync(0)
    const errorEvent = events.find((e) => e.type === 'state' && e.status === 'error')
    expect(errorEvent).toBeTruthy()
    if (errorEvent && errorEvent.type === 'state') {
      expect(errorEvent.error).toContain('不支持监控')
    }
  })

  it('stop 清理定时器并广播 stopped', async () => {
    const { service, events } = createService(async () => makeResult(SAMPLE_FULL))
    service.start('c1')
    await vi.advanceTimersByTimeAsync(0)
    service.stop('c1')
    expect(events[events.length - 1]).toMatchObject({ type: 'state', status: 'stopped' })

    await vi.advanceTimersByTimeAsync(20000)
    expect(events.filter((e) => e.type === 'sample')).toHaveLength(1)
  })

  it('调整间隔保留计数器，下一采样速率按实际时间差计算', async () => {
    let call = 0
    const exec = vi.fn(async () => {
      call += 1
      const text =
        call === 1
          ? SAMPLE_FULL
          : SAMPLE_FULL.replace('eth0: 1000000', 'eth0: 1100000').replace(
              'eth1:  500000',
              'eth1:  600000'
            )
      return makeResult(text)
    })
    const events: MetricsEvent[] = []
    const service = new MetricsService(exec, (ev) => events.push(ev))
    service.start('c1', 5000)
    await vi.advanceTimersByTimeAsync(0)

    service.start('c1', 10000)
    await vi.advanceTimersByTimeAsync(10000)

    const samples = events.filter(
      (e): e is Extract<MetricsEvent, { type: 'sample' }> => e.type === 'sample'
    )
    expect(samples).toHaveLength(2)
    // eth0 +100000，eth1 +100000，10s 窗口 → 20000 B/s
    expect(samples[1].sample.netRxBps).toBe(20000)
  })
})
