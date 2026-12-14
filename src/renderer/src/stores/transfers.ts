import { defineStore } from 'pinia'
import { ref } from 'vue'
import {
  TransferDoneEvent,
  TransferProgressEvent,
  TransferRecord,
  TransferStartEvent,
  TransferUpdateEvent
} from '@shared/types'

export type LiveTransferStatus =
  | 'queued'
  | 'running'
  | 'paused'
  | 'done'
  | 'error'
  | 'canceled'

export interface TransferItem {
  id: string
  direction: 'upload' | 'download'
  name: string
  remotePath: string
  localPath: string
  transferred: number
  total: number
  status: LiveTransferStatus
  error?: string
  startedAt: number
}

function basenameOf(p: string): string {
  const parts = p.split(/[\\/]/)
  return parts[parts.length - 1] || p
}

/** 面板里最多保留的条目数，超出后丢弃最旧的已结束条目。 */
const MAX_LIVE_ITEMS = 50

/**
 * 全局传输队列：条目由主进程 start 事件创建，进度/完成/状态事件只更新状态。
 *
 * 已结束的条目会保留在列表里（不再自动消失），用户可以清楚看到
 * 「这次传输到底成功了没有」，历史留痕见 records。
 */
export const useTransferStore = defineStore('transfers', () => {
  const transfers = ref<TransferItem[]>([])
  const records = ref<TransferRecord[]>([])
  /** 最近一次失败（不含用户主动取消），供界面主动提示用户 */
  const lastFailure = ref<{ id: string; name: string; error: string } | null>(null)
  let subscribed = false

  function updateItem(id: string, patch: Partial<TransferItem>): void {
    const item = transfers.value.find((t) => t.id === id)
    if (!item) return
    Object.assign(item, patch)
  }

  function onStarted(ev: TransferStartEvent): void {
    if (transfers.value.some((t) => t.id === ev.transferId)) return
    transfers.value.unshift({
      id: ev.transferId,
      direction: ev.direction,
      name: basenameOf(ev.direction === 'download' ? ev.localPath : ev.remotePath),
      remotePath: ev.remotePath,
      localPath: ev.localPath,
      transferred: 0,
      total: 0,
      status: 'queued',
      startedAt: ev.startedAt
    })
    trimLive()
  }

  function onProgress(ev: TransferProgressEvent): void {
    updateItem(ev.transferId, { transferred: ev.transferred, total: ev.total })
  }

  function onUpdate(ev: TransferUpdateEvent): void {
    // 主进程的 failed 在界面统一按 error 展示
    const status: LiveTransferStatus = ev.status === 'failed' ? 'error' : ev.status
    const patch: Partial<TransferItem> = { status }
    if (typeof ev.transferred === 'number') patch.transferred = ev.transferred
    if (typeof ev.total === 'number') patch.total = ev.total
    if (ev.error !== undefined) patch.error = ev.error
    if (status === 'running') patch.error = undefined
    updateItem(ev.transferId, patch)
  }

  function onDone(ev: TransferDoneEvent): void {
    const item = transfers.value.find((t) => t.id === ev.transferId)
    if (!item) return
    let status: LiveTransferStatus = ev.ok ? 'done' : 'error'
    if (!ev.ok && ev.error === '已取消') status = 'canceled'
    updateItem(ev.transferId, { status, error: ev.error })
    // 失败原因要让用户第一时间看到：非取消的失败记入 lastFailure，由界面弹提示
    if (status === 'error' && ev.error) {
      lastFailure.value = { id: item.id, name: item.name, error: ev.error }
    }
    void loadRecords()
  }

  function ensureSubscribed(): void {
    if (subscribed) return
    subscribed = true
    // 订阅生命周期与应用一致，无需取消
    window.api.onTransferStart(onStarted)
    window.api.onTransferProgress(onProgress)
    window.api.onTransferDone(onDone)
    window.api.onTransferUpdate(onUpdate)
  }

  /** 列表过长时丢弃最旧的已结束条目，进行中的始终保留。 */
  function trimLive(): void {
    if (transfers.value.length <= MAX_LIVE_ITEMS) return
    const overflow = transfers.value.length - MAX_LIVE_ITEMS
    const removable = transfers.value
      .filter((t) => t.status !== 'running' && t.status !== 'queued' && t.status !== 'paused')
      .slice(0, overflow)
    if (removable.length === 0) return
    const ids = new Set(removable.map((t) => t.id))
    transfers.value = transfers.value.filter((t) => !ids.has(t.id))
  }

  /** 读取历史传输记录（落盘留痕）。 */
  async function loadRecords(): Promise<void> {
    try {
      records.value = await window.api.listTransferRecords()
    } catch {
      records.value = []
    }
  }

  /** 清空面板里已结束的条目（进行中的不受影响）。 */
  function clearFinished(): void {
    transfers.value = transfers.value.filter(
      (t) => t.status === 'running' || t.status === 'queued' || t.status === 'paused'
    )
  }

  /** 提示已展示，清空最近失败信息，避免重复弹窗。 */
  function clearLastFailure(): void {
    lastFailure.value = null
  }

  async function removeRecord(id: string): Promise<void> {
    await window.api.removeTransferRecord(id)
    records.value = records.value.filter((r) => r.id !== id)
  }

  async function clearRecords(): Promise<void> {
    await window.api.clearTransferRecords()
    records.value = []
  }

  /** 在系统文件管理器中定位本地文件；文件不存在返回 false。 */
  async function reveal(localPath: string): Promise<boolean> {
    return window.api.revealTransferFile(localPath)
  }

  async function upload(
    connectionId: string,
    localPath: string,
    remotePath: string
  ): Promise<void> {
    ensureSubscribed()
    await window.api.sftpUpload(connectionId, localPath, remotePath)
  }

  async function download(
    connectionId: string,
    remotePath: string,
    localPath: string
  ): Promise<void> {
    ensureSubscribed()
    await window.api.sftpDownload(connectionId, remotePath, localPath)
  }

  async function cancel(id: string): Promise<void> {
    await window.api.sftpTaskCancel(id)
  }

  async function pause(id: string): Promise<void> {
    await window.api.sftpTaskPause(id)
  }

  async function resume(id: string): Promise<void> {
    await window.api.sftpTaskResume(id)
  }

  async function retry(id: string): Promise<void> {
    await window.api.sftpTaskRetry(id)
  }

  ensureSubscribed()

  return {
    transfers,
    records,
    lastFailure,
    loadRecords,
    clearFinished,
    clearLastFailure,
    removeRecord,
    clearRecords,
    reveal,
    upload,
    download,
    cancel,
    pause,
    resume,
    retry
  }
})
