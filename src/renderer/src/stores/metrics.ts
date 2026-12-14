import { defineStore } from 'pinia'
import { MetricsEvent, MetricsSample, MetricsStatus } from '@shared/types'

const MAX_SAMPLES = 60

/**
 * 监控面板状态：跟随焦点窗格的连接。
 *
 * 采样由主进程按连接轮询推送；切换连接时清空历史，
 * 同一连接调整间隔则保留历史（主进程也保留速率计数器）。
 */
export const useMetricsStore = defineStore('metrics', {
  state: () => ({
    connectionId: null as string | null,
    status: 'stopped' as MetricsStatus,
    error: '',
    intervalMs: 5000,
    samples: [] as MetricsSample[],
    unsub: null as (() => void) | null
  }),
  actions: {
    ensureListener(): void {
      if (this.unsub) return
      this.unsub = window.api.onMetrics((ev) => this.handleEvent(ev))
    },
    handleEvent(ev: MetricsEvent): void {
      if (ev.type === 'sample') {
        if (ev.sample.connectionId !== this.connectionId) return
        this.samples.push(ev.sample)
        if (this.samples.length > MAX_SAMPLES) this.samples = this.samples.slice(-MAX_SAMPLES)
        this.status = 'running'
        this.error = ''
        return
      }
      if (ev.connectionId !== this.connectionId) return
      this.status = ev.status
      this.error = ev.status === 'error' ? (ev.error ?? '') : ''
    },
    /** 绑定连接并开始采集；同连接调整间隔时保留历史。 */
    async begin(connectionId: string, intervalMs?: number): Promise<void> {
      this.ensureListener()
      const interval = intervalMs ?? this.intervalMs
      const sameConnection = this.connectionId === connectionId
      if (sameConnection && this.status === 'running' && this.intervalMs === interval) return
      if (!sameConnection) {
        const previous = this.connectionId
        this.samples = []
        if (previous) await window.api.metricsStop(previous)
      }
      this.connectionId = connectionId
      this.intervalMs = interval
      this.error = ''
      this.status = 'running'
      await window.api.metricsStart(connectionId, interval)
    },
    async end(): Promise<void> {
      const previous = this.connectionId
      this.connectionId = null
      this.status = 'stopped'
      this.error = ''
      this.samples = []
      if (previous) await window.api.metricsStop(previous)
    }
  }
})
