import { defineStore } from 'pinia'
import { McpCommandConfirm } from '@shared/types'

/**
 * MCP 写命令确认队列。
 *
 * 确认请求可能来自外部 MCP 客户端，与 AI 面板状态无关，因此放在独立 store，
 * 由 App.vue 挂载的全局弹窗消费；并发请求按到达顺序逐条确认。
 */
export const useMcpConfirmStore = defineStore('mcpConfirm', {
  state: () => ({
    queue: [] as McpCommandConfirm[],
    unsubPrompt: null as (() => void) | null
  }),
  getters: {
    pending(state): McpCommandConfirm | null {
      return state.queue[0] ?? null
    }
  },
  actions: {
    /** 订阅主进程推送的确认请求（只订阅一次） */
    ensurePromptListener(): void {
      if (this.unsubPrompt) return
      this.unsubPrompt = window.api.onMcpConfirm((prompt) => {
        // 多窗口场景同一请求会推给每个窗口，同一 requestId 只保留一份
        if (this.queue.some((item) => item.requestId === prompt.requestId)) return
        this.queue.push(prompt)
      })
    },
    /** 应答队首请求并出队，继续展示下一条 */
    respond(approved: boolean): void {
      const current = this.queue.shift()
      if (!current) return
      window.api.respondMcpConfirm(current.requestId, approved)
    }
  }
})
