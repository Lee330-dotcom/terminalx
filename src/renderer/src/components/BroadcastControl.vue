<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import { Promotion } from '@element-plus/icons-vue'
import { useWorkspaceStore } from '../stores/workspace'
import { t } from '../i18n'

const workspace = useWorkspaceStore()

const rootRef = ref<HTMLElement | null>(null)
const entryRef = ref<HTMLElement | null>(null)
const panelVisible = ref(false)
const panelPos = ref({ left: 8, top: 6 })
const selected = ref<string[]>([])

const candidates = computed(() =>
  workspace.tabs.flatMap((tab) => workspace.connectedPanesInTab(tab.id))
)
const broadcasting = computed(() => workspace.broadcast.active)
const canOpen = computed(() => broadcasting.value || candidates.value.length >= 2)
const entryTip = computed(() => {
  if (broadcasting.value) return t('broadcast.manage')
  if (candidates.value.length < 2) return t('broadcast.needTwo')
  return t('broadcast.entryDesc')
})
const panelGroups = computed(() =>
  workspace.tabs
    .map((tab) => ({
      tabId: tab.id,
      title: tab.title,
      panes: broadcasting.value
        ? workspace.tabPanes(tab.id).filter((pane) => workspace.broadcast.paneIds.includes(pane.id))
        : workspace.connectedPanesInTab(tab.id)
    }))
    .filter((group) => group.panes.length > 0)
)

function updatePanelPos(): void {
  const rect = entryRef.value?.getBoundingClientRect()
  if (!rect) return
  const width = 280
  const left = Math.max(8, Math.min(rect.right - width, window.innerWidth - width - 8))
  panelPos.value = { left, top: rect.bottom + 6 }
}

function togglePanel(): void {
  if (panelVisible.value) {
    panelVisible.value = false
    return
  }
  if (!canOpen.value) return
  if (broadcasting.value) {
    selected.value = [...workspace.broadcast.paneIds]
  } else {
    const focused = workspace.focusedPane
    selected.value =
      focused && candidates.value.some((pane) => pane.id === focused.id) ? [focused.id] : []
  }
  updatePanelPos()
  panelVisible.value = true
}

function startBroadcast(): void {
  if (selected.value.length < 2) return
  if (workspace.startBroadcast(selected.value)) panelVisible.value = false
}

function stopBroadcast(): void {
  workspace.stopBroadcast()
  panelVisible.value = false
}

function onDocumentMouseDown(event: MouseEvent): void {
  if (!panelVisible.value) return
  const target = event.target as Node | null
  if (target && rootRef.value?.contains(target)) return
  panelVisible.value = false
}

watch(
  () => workspace.activeTabId,
  () => {
    panelVisible.value = false
    selected.value = []
  }
)

// 广播被自动收尾（成员不足等）时关闭面板，避免留下失效勾选
watch(
  () => workspace.broadcast.active,
  (active) => {
    if (!active && panelVisible.value) {
      panelVisible.value = false
      selected.value = []
    }
  }
)

onMounted(() => document.addEventListener('mousedown', onDocumentMouseDown))
onBeforeUnmount(() => document.removeEventListener('mousedown', onDocumentMouseDown))
</script>

<template>
  <div ref="rootRef" class="broadcast-control" @mousedown.stop>
    <el-tooltip :content="entryTip" placement="bottom">
      <span
        ref="entryRef"
        class="sub-tab broadcast-entry-btn"
        :class="{ active: broadcasting, disabled: !canOpen }"
        role="button"
        :aria-disabled="!canOpen"
        @click="togglePanel"
      >
        <el-icon><Promotion /></el-icon>
        {{ t('broadcast.entry') }}
        <span v-if="broadcasting" class="broadcast-entry-count">
          {{ workspace.broadcast.paneIds.length }}
        </span>
      </span>
    </el-tooltip>
    <div v-if="panelVisible" class="broadcast-panel" :style="panelPos" role="dialog">
      <div class="broadcast-panel-title">{{ t('broadcast.panelTitle') }}</div>
      <div v-if="panelGroups.length === 0" class="broadcast-panel-empty">
        {{ t('broadcast.noSessions') }}
      </div>
      <div class="broadcast-panel-list">
        <div v-for="group in panelGroups" :key="group.tabId" class="broadcast-panel-group">
          <div class="broadcast-panel-group-title">{{ group.title }}</div>
          <label v-for="pane in group.panes" :key="pane.id" class="broadcast-option">
            <input v-model="selected" type="checkbox" :value="pane.id" :disabled="broadcasting" />
            <span class="broadcast-option-status" :class="pane.status" />
            <span class="broadcast-option-title">{{ pane.title || t('ws.paneUntitled') }}</span>
            <span v-if="pane.sessionType === 'local'" class="broadcast-option-tag">
              {{ t('local.badge') }}
            </span>
          </label>
        </div>
      </div>
      <div class="broadcast-panel-actions">
        <template v-if="broadcasting">
          <button class="broadcast-btn danger" @click="stopBroadcast">
            {{ t('broadcast.exit') }}
          </button>
        </template>
        <template v-else>
          <button class="broadcast-btn" @click="panelVisible = false">
            {{ t('common.cancel') }}
          </button>
          <button
            class="broadcast-btn primary"
            :disabled="selected.length < 2"
            @click="startBroadcast"
          >
            {{ t('broadcast.start') }}
          </button>
        </template>
      </div>
    </div>
  </div>
</template>

<style scoped>
.broadcast-control {
  position: relative;
  display: flex;
  align-items: center;
}
.broadcast-entry-btn {
  padding: 5px 10px;
  gap: 5px;
  white-space: nowrap;
}
.broadcast-entry-btn.active {
  background: var(--tx-warning-soft);
  color: var(--tx-warning);
  font-weight: 600;
}
.broadcast-entry-btn.disabled {
  opacity: 0.45;
  cursor: not-allowed;
}
.broadcast-entry-count {
  display: inline-grid;
  place-items: center;
  min-width: 15px;
  height: 15px;
  padding: 0 4px;
  border-radius: 8px;
  background: var(--tx-warning);
  color: var(--tx-bg);
  font-size: 10px;
  font-weight: 700;
  font-variant-numeric: tabular-nums;
}
.broadcast-panel {
  position: fixed;
  z-index: 80;
  width: 280px;
  padding: 8px;
  border: 1px solid var(--tx-border-strong);
  border-radius: var(--tx-radius-md);
  background: var(--tx-overlay);
  box-shadow: var(--tx-shadow-lg);
  color: var(--tx-text);
}
.broadcast-panel-title {
  padding: 2px 4px 6px;
  color: var(--tx-text-3);
  font-size: 11px;
}
.broadcast-panel-empty {
  padding: 6px 4px 8px;
  color: var(--tx-text-3);
  font-size: 12px;
}
.broadcast-panel-list {
  display: flex;
  flex-direction: column;
  max-height: 240px;
  overflow-y: auto;
  gap: 1px;
}
.broadcast-panel-group + .broadcast-panel-group {
  margin-top: 4px;
}
.broadcast-panel-group-title {
  padding: 4px 5px 2px;
  color: var(--tx-text-3);
  font-size: 10px;
  font-weight: 600;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.broadcast-option {
  display: flex;
  align-items: center;
  gap: 7px;
  min-height: 28px;
  padding: 3px 5px;
  border-radius: var(--tx-radius-sm);
  cursor: pointer;
  font-size: 12px;
}
.broadcast-option:hover {
  background: var(--tx-hover);
}
.broadcast-option input {
  margin: 0;
  accent-color: var(--tx-accent);
  cursor: pointer;
}
.broadcast-option input:disabled {
  cursor: default;
}
.broadcast-option-status {
  flex-shrink: 0;
  width: 6px;
  height: 6px;
  border-radius: 50%;
  background: var(--tx-success);
}
.broadcast-option-title {
  flex: 1;
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.broadcast-option-tag {
  flex-shrink: 0;
  padding: 1px 5px;
  border-radius: 3px;
  background: color-mix(in srgb, var(--tx-accent) 18%, transparent);
  color: var(--tx-accent);
  font-size: 10px;
  line-height: 15px;
}
.broadcast-panel-actions {
  display: flex;
  justify-content: flex-end;
  gap: 6px;
  margin-top: 8px;
  padding-top: 8px;
  border-top: 1px solid var(--tx-border);
}
.broadcast-btn {
  padding: 4px 10px;
  border: 1px solid var(--tx-border);
  border-radius: var(--tx-radius-sm);
  background: var(--tx-card);
  color: var(--tx-text-2);
  font: inherit;
  font-size: 12px;
  cursor: pointer;
}
.broadcast-btn:hover:not(:disabled) {
  color: var(--tx-text);
  background: var(--tx-hover);
}
.broadcast-btn.primary {
  border-color: color-mix(in srgb, var(--tx-accent) 55%, transparent);
  background: color-mix(in srgb, var(--tx-accent) 18%, var(--tx-card));
  color: var(--tx-accent-hover);
  font-weight: 600;
}
.broadcast-btn.danger {
  border-color: color-mix(in srgb, var(--tx-warning) 55%, transparent);
  background: var(--tx-warning-soft);
  color: var(--tx-warning);
  font-weight: 600;
}
.broadcast-btn:disabled {
  opacity: 0.45;
  cursor: not-allowed;
}
</style>
