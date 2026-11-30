import { defineStore } from 'pinia'
import { ref } from 'vue'
import { ElMessage, ElMessageBox } from 'element-plus'
import { TunnelInput, TunnelState, TunnelType } from '@shared/types'
import { t } from '../i18n'

function formatBytes(n: number): string {
  if (n < 1024) return `${n} B`
  if (n < 1024 * 1024) return `${(n / 1024).toFixed(1)} KB`
  return `${(n / (1024 * 1024)).toFixed(2)} MB`
}

export const useTunnelStore = defineStore('tunnels', () => {
  const tunnels = ref<TunnelState[]>([])
  const loading = ref(false)
  const editingId = ref('')
  const formVisible = ref(false)

  let removeListener: (() => void) | null = null

  function ensureListener(): void {
    if (removeListener) return
    removeListener = window.api.onTunnelState((state) => {
      const idx = tunnels.value.findIndex((t) => t.config.id === state.config.id)
      if (idx >= 0) {
        tunnels.value[idx] = state
      } else {
        tunnels.value.push(state)
      }
    })
  }

  async function load(): Promise<void> {
    loading.value = true
    try {
      tunnels.value = await window.api.listTunnels()
      ensureListener()
    } finally {
      loading.value = false
    }
  }

  function openCreate(): void {
    editingId.value = ''
    formVisible.value = true
  }

  function openEdit(id: string): void {
    editingId.value = id
    formVisible.value = true
  }

  function closeForm(): void {
    formVisible.value = false
    editingId.value = ''
  }

  async function submit(input: TunnelInput): Promise<void> {
    try {
      if (editingId.value) {
        await window.api.updateTunnel(editingId.value, input)
      } else {
        await window.api.createTunnel(input)
      }
      closeForm()
      await load()
    } catch (err) {
      ElMessage.error(String(err))
    }
  }

  async function remove(id: string, name: string): Promise<void> {
    try {
      await ElMessageBox.confirm(t('tunnel.deleteConfirm', { name }), t('common.confirmDelete'), {
        type: 'warning'
      })
      await window.api.deleteTunnel(id)
      await load()
    } catch {
      /* 用户取消 */
    }
  }

  async function start(id: string): Promise<void> {
    try {
      await window.api.startTunnel(id)
    } catch (err) {
      ElMessage.error(String(err))
    }
  }

  async function stop(id: string): Promise<void> {
    try {
      await window.api.stopTunnel(id)
    } catch (err) {
      ElMessage.error(String(err))
    }
  }

  function statusLabel(status: string): string {
    switch (status) {
      case 'running':
        return t('tunnel.statusRunning')
      case 'starting':
        return t('tunnel.statusStarting')
      case 'error':
        return t('tunnel.statusError')
      default:
        return t('tunnel.statusStopped')
    }
  }

  function statusType(status: string): '' | 'success' | 'warning' | 'danger' {
    switch (status) {
      case 'running':
        return 'success'
      case 'starting':
        return 'warning'
      case 'error':
        return 'danger'
      default:
        return ''
    }
  }

  return {
    tunnels,
    loading,
    editingId,
    formVisible,
    load,
    openCreate,
    openEdit,
    closeForm,
    submit,
    remove,
    start,
    stop,
    statusLabel,
    statusType,
    formatBytes
  }
})

export type { TunnelType }
