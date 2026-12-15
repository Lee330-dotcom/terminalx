import { defineStore } from 'pinia'
import {
  McpActiveExecution,
  McpActivityEvent,
  McpAuditEntry,
  McpClientAuditEntry
} from '@shared/types'

const TAIL_LIMIT = 4096

/**
 * MCP 实时活动 + 审计记录。
 *
 * 活动事件由主进程广播（exec-start / exec-output / exec-end），
 * 面板关闭时也持续收集进行中任务；审计记录在打开面板与每次执行结束时拉取。
 */
export const useMcpActivityStore = defineStore('mcpActivity', {
  state: () => ({
    visible: false,
    mcpEnabled: true,
    running: [] as McpActiveExecution[],
    audit: [] as McpAuditEntry[],
    clientAudit: [] as McpClientAuditEntry[],
    loadingAudit: false,
    unsub: null as (() => void) | null
  }),
  getters: {
    runningCount(state): number {
      return state.running.length
    }
  },
  actions: {
    ensureListener(): void {
      if (this.unsub) return
      this.unsub = window.api.onMcpActivity((ev) => this.handleEvent(ev))
    },
    handleEvent(ev: McpActivityEvent): void {
      if (ev.type === 'exec-start') {
        if (this.running.some((r) => r.executionId === ev.executionId)) return
        this.running.push({
          executionId: ev.executionId,
          connectionId: ev.connectionId,
          connectionName: ev.connectionName,
          command: ev.command,
          caller: ev.caller,
          startedAt: ev.timestamp,
          outputTail: ''
        })
        return
      }
      const run = this.running.find((r) => r.executionId === ev.executionId)
      if (ev.type === 'exec-output') {
        if (!run || !ev.output) return
        const tail = run.outputTail + ev.output
        run.outputTail = tail.length > TAIL_LIMIT ? tail.slice(-TAIL_LIMIT) : tail
        return
      }
      // exec-end：移出进行中并刷新审计
      this.running = this.running.filter((r) => r.executionId !== ev.executionId)
      if (this.visible) void this.loadAudit()
    },
    async open(): Promise<void> {
      this.visible = true
      const [settings, active] = await Promise.all([
        window.api.getSettings(),
        window.api.listMcpActivity()
      ])
      this.mcpEnabled = settings.mcpEnabled
      // 面板打开前已在执行的任务以此补齐；仍以事件流继续更新
      for (const run of active) {
        if (!this.running.some((r) => r.executionId === run.executionId)) this.running.push(run)
      }
      await Promise.all([this.loadAudit(), this.loadClientAudit()])
    },
    close(): void {
      this.visible = false
    },
    async loadAudit(): Promise<void> {
      this.loadingAudit = true
      try {
        this.audit = await window.api.listMcpAudit()
      } finally {
        this.loadingAudit = false
      }
    },
    async clearAudit(): Promise<void> {
      await window.api.clearMcpAudit()
      this.audit = []
    },
    async loadClientAudit(): Promise<void> {
      try {
        this.clientAudit = await window.api.listMcpClientAudit()
      } catch {
        this.clientAudit = []
      }
    },
    async clearClientAudit(): Promise<void> {
      await window.api.clearMcpClientAudit()
      this.clientAudit = []
    }
  }
})
