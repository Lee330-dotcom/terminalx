<script setup lang="ts">
import { computed, ref } from 'vue'
import { useWorkspaceStore } from '../../stores/workspace'
import { DividerRect, Rect, computeLayout } from '../../workspace/splitTree'
import { t } from '../../i18n'
import TerminalPane from './TerminalPane.vue'

const props = defineProps<{ tabId: string }>()

defineOptions({ name: 'WorkspaceGrid' })

const emit = defineEmits<{ 'open-settings': [] }>()

const workspace = useWorkspaceStore()
const gridRef = ref<HTMLElement | null>(null)

const tab = computed(() => workspace.tabs.find((t) => t.id === props.tabId) ?? null)
const layout = computed(() => computeLayout(tab.value?.root ?? { type: 'pane', paneId: '' }))

/** 窗格按布局顺序平铺，同层按 paneId 作 key：拆分时原窗格组件实例不重建 */
const cells = computed(() => {
  const current = tab.value
  if (!current) return []
  return workspace.tabPanes(props.tabId).map((pane) => ({
    pane,
    rect: layout.value.panes.get(pane.id) ?? { x: 0, y: 0, w: 100, h: 100 }
  }))
})

const dividers = computed(() => layout.value.dividers)

const broadcastBanner = computed(() => {
  const current = tab.value
  const state = workspace.broadcast
  if (!current || !state.active || !workspace.isTabBroadcasting(current.id)) return null
  const count = state.paneIds.filter((id) => {
    const pane = workspace.panes[id]
    return Boolean(pane?.sessionId && pane.status === 'connected')
  }).length
  return count >= 2 ? { count } : null
})

function cellStyle(rect: Rect): Record<string, string> {
  return {
    left: `${rect.x}%`,
    top: `${rect.y}%`,
    width: `${rect.w}%`,
    height: `${rect.h}%`
  }
}

function dividerStyle(divider: DividerRect): Record<string, string> {
  if (divider.axis === 'x') {
    return {
      left: `${divider.pos}%`,
      top: `${divider.y}%`,
      height: `${divider.h}%`
    }
  }
  return {
    left: `${divider.x}%`,
    top: `${divider.pos}%`,
    width: `${divider.w}%`
  }
}

let dragging = false
let pendingRatio = 0.5
let startPos = 0
let startSize = 0
/** 拖拽中的分屏节点 id 与方向 */
let dragSplitId = ''
let dragAxis: 'x' | 'y' = 'x'

function onDividerDown(event: MouseEvent, divider: DividerRect): void {
  const grid = gridRef.value
  const splitRect = layout.value.splits.get(divider.splitId)
  if (!grid || !splitRect) return
  event.preventDefault()
  const gridRect = grid.getBoundingClientRect()
  if (gridRect.width <= 0 || gridRect.height <= 0) return
  dragSplitId = divider.splitId
  dragAxis = divider.axis
  // 分屏节点自身的像素范围：比例换算的分母
  if (divider.axis === 'x') {
    startPos = gridRect.left + (splitRect.x / 100) * gridRect.width
    startSize = (splitRect.w / 100) * gridRect.width
    pendingRatio = (divider.pos - splitRect.x) / splitRect.w
  } else {
    startPos = gridRect.top + (splitRect.y / 100) * gridRect.height
    startSize = (splitRect.h / 100) * gridRect.height
    pendingRatio = (divider.pos - splitRect.y) / splitRect.h
  }
  if (startSize <= 0) return
  dragging = true
  document.addEventListener('mousemove', onDividerMove)
  document.addEventListener('mouseup', onDividerUp)
}

function onDividerMove(event: MouseEvent): void {
  if (!dragging || startSize <= 0 || !dragSplitId) return
  const pos = dragAxis === 'x' ? event.clientX : event.clientY
  pendingRatio = (pos - startPos) / startSize
  workspace.setSplitRatio(dragSplitId, pendingRatio)
}

function onDividerUp(): void {
  // 收尾再落一次比例：窗口不可见时 rAF/事件节流可能漏掉最后一次移动
  if (dragging && startSize > 0 && dragSplitId) {
    workspace.setSplitRatio(dragSplitId, pendingRatio)
  }
  dragging = false
  document.removeEventListener('mousemove', onDividerMove)
  document.removeEventListener('mouseup', onDividerUp)
}
</script>

<template>
  <div class="workspace-grid-shell">
    <div v-if="broadcastBanner" class="broadcast-bar" role="status">
      <span class="broadcast-bar-dot" />
      <span class="broadcast-bar-text">
        {{ t('broadcast.banner', { n: broadcastBanner.count }) }}
      </span>
      <span class="broadcast-bar-hint">{{ t('broadcast.bannerHint') }}</span>
      <button class="broadcast-bar-exit" @click="workspace.stopBroadcast()">
        {{ t('broadcast.exit') }}
      </button>
    </div>
    <div ref="gridRef" class="pane-grid">
      <div
        v-for="{ pane, rect } in cells"
        :key="pane.id"
        class="grid-cell"
        :style="cellStyle(rect)"
      >
        <TerminalPane :pane-id="pane.id" @open-settings="emit('open-settings')" />
      </div>
      <div
        v-for="divider in dividers"
        :key="divider.splitId"
        class="grid-divider"
        :class="`axis-${divider.axis}`"
        :style="dividerStyle(divider)"
        @mousedown="(e: MouseEvent) => onDividerDown(e, divider)"
      >
        <span class="grid-grip" />
      </div>
    </div>
  </div>
</template>

<style scoped>
.workspace-grid-shell {
  display: flex;
  flex-direction: column;
  flex: 1;
  min-width: 0;
  min-height: 0;
  overflow: hidden;
}
.broadcast-bar {
  display: flex;
  align-items: center;
  gap: 8px;
  flex-shrink: 0;
  min-height: 30px;
  padding: 4px 10px;
  background: var(--tx-warning-soft);
  border-bottom: 1px solid color-mix(in srgb, var(--tx-warning) 45%, transparent);
  color: var(--tx-warning);
  font-size: var(--tx-font-xs);
}
.broadcast-bar-dot {
  flex-shrink: 0;
  width: 7px;
  height: 7px;
  border-radius: 50%;
  background: var(--tx-warning);
  animation: broadcast-pulse 1.4s ease-in-out infinite;
}
@keyframes broadcast-pulse {
  0%,
  100% {
    opacity: 1;
  }
  50% {
    opacity: 0.35;
  }
}
.broadcast-bar-text {
  flex-shrink: 0;
  font-weight: 600;
}
.broadcast-bar-hint {
  flex: 1;
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  color: var(--tx-text-2);
}
.broadcast-bar-exit {
  flex-shrink: 0;
  padding: 2px 10px;
  border: 1px solid color-mix(in srgb, var(--tx-warning) 55%, transparent);
  border-radius: var(--tx-radius-sm);
  background: var(--tx-card);
  color: var(--tx-warning);
  font: inherit;
  font-weight: 600;
  cursor: pointer;
}
.broadcast-bar-exit:hover {
  background: color-mix(in srgb, var(--tx-warning) 16%, var(--tx-card));
}
.pane-grid {
  position: relative;
  flex: 1;
  min-width: 0;
  min-height: 0;
  overflow: hidden;
}
.grid-cell {
  position: absolute;
  display: flex;
  min-width: 0;
  min-height: 0;
  overflow: hidden;
}
.grid-divider {
  position: absolute;
  z-index: 3;
  display: flex;
  align-items: center;
  justify-content: center;
}
.grid-divider.axis-x {
  width: 7px;
  margin-left: -3px;
  cursor: col-resize;
}
.grid-divider.axis-y {
  height: 7px;
  margin-top: -3px;
  cursor: row-resize;
}
.grid-grip {
  border-radius: 1px;
  background: var(--tx-text-3);
  opacity: 0;
  transition: opacity 0.15s ease;
}
.axis-x .grid-grip {
  width: 2px;
  height: 26px;
}
.axis-y .grid-grip {
  width: 26px;
  height: 2px;
}
.grid-divider:hover .grid-grip {
  opacity: 0.9;
}
.grid-divider:hover {
  background: color-mix(in srgb, var(--tx-accent) 45%, transparent);
}
</style>
