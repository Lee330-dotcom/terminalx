<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, ref, watch } from 'vue'
import { ElMessage, ElMessageBox } from 'element-plus'
import { Terminal } from '@xterm/xterm'
import { RecordingData, RecordingSummary } from '@shared/types'
import { t } from '../i18n'
import { renderMarkdown } from '../utils/markdown'
import RunbookPanel from './RunbookPanel.vue'
import { useAppStore } from '../stores/app'
import { useSettingsStore } from '../stores/settings'
import { onThemeChange, themeTokensOrDefault } from '../theme'
import { buildXtermTheme } from '../theme/xtermTheme'
import '@xterm/xterm/css/xterm.css'

const props = defineProps<{ visible: boolean }>()
const emit = defineEmits<{ 'update:visible': [value: boolean] }>()

const appStore = useAppStore()
const settingsStore = useSettingsStore()

const recordings = ref<RecordingSummary[]>([])
const loading = ref(false)
const current = ref<RecordingData | null>(null)
const currentSummary = ref<RecordingSummary | null>(null)
const currentTitle = ref('')
const showRunbook = ref(false)

// ---- AI 摘要（B4） ----
const summaryText = ref('')
const summaryPhase = ref<'idle' | 'running' | 'done'>('idle')
const summaryError = ref('')
const summaryRequestId = ref<string | null>(null)
const summaryHtml = computed(() => (summaryText.value ? renderMarkdown(summaryText.value) : ''))
const summaryRunning = computed(() => summaryPhase.value === 'running')

function errorTextOf(err: unknown): string {
  const raw = err instanceof Error ? err.message : String(err)
  return raw.replace(/^Error invoking remote method '[^']+': (Error: )?/, '')
}

function resetSummary(): void {
  summaryText.value = ''
  summaryPhase.value = 'idle'
  summaryError.value = ''
}

function cancelSummary(): void {
  const id = summaryRequestId.value
  summaryRequestId.value = null
  if (id && summaryPhase.value === 'running') window.api.recordingAiCancel(id)
  if (summaryPhase.value === 'running') {
    summaryPhase.value = 'done'
    summaryError.value = ''
  }
}

async function startSummary(): Promise<void> {
  const summary = currentSummary.value
  if (!summary || summaryPhase.value === 'running') return
  resetSummary()
  const id = `rec-ai-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`
  summaryRequestId.value = id
  summaryPhase.value = 'running'
  try {
    await window.api.recordingAiStart({ requestId: id, recordingId: summary.id })
  } catch (err) {
    if (summaryRequestId.value === id) {
      summaryRequestId.value = null
      summaryPhase.value = 'done'
      summaryError.value = errorTextOf(err)
    }
  }
}

async function exportSummaryMarkdown(): Promise<void> {
  if (!summaryText.value.trim()) return
  try {
    const result = await window.api.exportRecordingSummary(summaryText.value)
    if (result) ElMessage.success(t('recording.aiSummaryExported', { path: result.path }))
  } catch (err) {
    ElMessage.error(t('recording.aiSummaryExportFailed', { err: errorTextOf(err) }))
  }
}

const unsubscribeAi = window.api.onRecordingAiEvent((ev) => {
  if (!summaryRequestId.value || ev.requestId !== summaryRequestId.value) return
  if (ev.type === 'delta') {
    summaryText.value += ev.delta
    return
  }
  summaryRequestId.value = null
  summaryPhase.value = 'done'
  summaryError.value = ev.error ?? ''
})

const playerHost = ref<HTMLDivElement>()
let term: Terminal | null = null
let unsubTheme: (() => void) | null = null

interface PlayEvent {
  t: number
  bytes: Uint8Array
}
let events: PlayEvent[] = []
const totalMs = ref(0)
const positionMs = ref(0)
const playing = ref(false)
let cursor = 0
/** 进度由真实时钟连续驱动；事件只在到达其时间戳时写入（录制的静默段照实保留） */
let playTimer: ReturnType<typeof setInterval> | null = null
let playStartAt = 0
let playStartMs = 0

const dialogVisible = computed({
  get: () => props.visible,
  set: (value: boolean) => emit('update:visible', value)
})

function connectionName(connectionId: string): string {
  return (
    appStore.connections.find((c) => c.id === connectionId)?.name ??
    t('recording.unknownConnection')
  )
}

function formatTime(ms: number): string {
  const total = Math.max(0, Math.round(ms / 1000))
  const h = Math.floor(total / 3600)
  const m = Math.floor((total % 3600) / 60)
  const s = total % 60
  const mm = String(m).padStart(2, '0')
  const ss = String(s).padStart(2, '0')
  return h > 0 ? `${h}:${mm}:${ss}` : `${mm}:${ss}`
}

function formatSize(size: number): string {
  if (size < 1024) return `${size} B`
  if (size < 1024 * 1024) return `${(size / 1024).toFixed(1)} KB`
  if (size < 1024 * 1024 * 1024) return `${(size / 1024 / 1024).toFixed(1)} MB`
  return `${(size / 1024 / 1024 / 1024).toFixed(2)} GB`
}

function formatDate(ts: number): string {
  return new Date(ts).toLocaleString()
}

async function refresh(): Promise<void> {
  loading.value = true
  try {
    recordings.value = await window.api.listRecordings()
  } catch {
    recordings.value = []
  } finally {
    loading.value = false
  }
}

watch(
  () => props.visible,
  (visible) => {
    if (visible) {
      current.value = null
      currentTitle.value = ''
      showRunbook.value = false
      cancelSummary()
      resetSummary()
      void refresh()
    } else {
      stopPlayback()
      disposeTerminal()
      cancelSummary()
      resetSummary()
      showRunbook.value = false
    }
  }
)

function openRunbook(): void {
  cancelSummary()
  resetSummary()
  current.value = null
  currentSummary.value = null
  showRunbook.value = true
}

async function openRecording(summary: RecordingSummary): Promise<void> {
  showRunbook.value = false
  cancelSummary()
  resetSummary()
  try {
    const data = await window.api.readRecording(summary.id)
    if (!data) {
      ElMessage.error(t('recording.loadFailed'))
      return
    }
    current.value = data
    currentSummary.value = summary
    currentTitle.value = connectionName(summary.connectionId)
    events = data.events.map((event) => ({
      t: event.t,
      bytes: Uint8Array.from(atob(event.d), (c) => c.charCodeAt(0))
    }))
    totalMs.value = events.length ? events[events.length - 1].t : 0
    positionMs.value = 0
    cursor = 0
    await nextTick()
    mountTerminal()
  } catch {
    ElMessage.error(t('recording.loadFailed'))
  }
}

function backToList(): void {
  stopPlayback()
  disposeTerminal()
  cancelSummary()
  resetSummary()
  current.value = null
  currentSummary.value = null
  currentTitle.value = ''
}

function mountTerminal(): void {
  disposeTerminal()
  if (!playerHost.value || !current.value) return
  const s = settingsStore.settings
  term = new Terminal({
    cols: current.value.meta.cols || 80,
    rows: current.value.meta.rows || 24,
    fontSize: s?.terminalFontSize ?? 13,
    fontFamily: s?.terminalFontFamily || 'Menlo, Monaco, "Courier New", monospace',
    lineHeight: s?.terminalLineHeight ?? 1.2,
    cursorBlink: false,
    disableStdin: true,
    scrollback: 5000,
    theme: buildXtermTheme(themeTokensOrDefault())
  })
  term.open(playerHost.value)
  unsubTheme = onThemeChange((tokens) => {
    if (term) term.options.theme = buildXtermTheme(tokens)
  })
}

function disposeTerminal(): void {
  unsubTheme?.()
  unsubTheme = null
  term?.dispose()
  term = null
}

function concatBytes(list: Uint8Array[]): Uint8Array {
  const total = list.reduce((sum, item) => sum + item.length, 0)
  const out = new Uint8Array(total)
  let offset = 0
  for (const item of list) {
    out.set(item, offset)
    offset += item.length
  }
  return out
}

function pump(): void {
  while (cursor < events.length && events[cursor].t <= positionMs.value) {
    term?.write(events[cursor].bytes)
    cursor += 1
  }
}

function tick(): void {
  const pos = playStartMs + (performance.now() - playStartAt)
  positionMs.value = Math.min(pos, totalMs.value)
  pump()
  if (positionMs.value >= totalMs.value) finishPlayback()
}

function clearPlayTimer(): void {
  if (playTimer) {
    clearInterval(playTimer)
    playTimer = null
  }
}

function startPlayTimer(): void {
  clearPlayTimer()
  playStartMs = positionMs.value
  playStartAt = performance.now()
  playTimer = setInterval(tick, 50)
  tick()
}

function finishPlayback(): void {
  clearPlayTimer()
  playing.value = false
  positionMs.value = totalMs.value
  cursor = events.length
}

function play(): void {
  if (!events.length) return
  if (cursor >= events.length && positionMs.value >= totalMs.value) seekTo(0)
  playing.value = true
  startPlayTimer()
}

function pause(): void {
  playing.value = false
  clearPlayTimer()
}

function stopPlayback(): void {
  pause()
}

function togglePlay(): void {
  if (playing.value) pause()
  else play()
}

/** 拖动定位：暂停后快速重放到目标时刻，再从该点继续 */
function seekTo(ms: number): void {
  const wasPlaying = playing.value
  pause()
  const target = Math.min(Math.max(0, ms), totalMs.value)
  positionMs.value = target
  let index = events.findIndex((event) => event.t > target)
  if (index === -1) index = events.length
  cursor = index
  term?.reset()
  const upto: Uint8Array[] = []
  for (let i = 0; i < index; i++) upto.push(events[i].bytes)
  if (upto.length && term) term.write(concatBytes(upto))
  if (wasPlaying && target < totalMs.value) {
    playing.value = true
    startPlayTimer()
  }
}

async function exportCurrent(): Promise<void> {
  const summary = currentSummary.value
  if (!summary) return
  try {
    const result = await window.api.exportRecording(summary.id, currentTitle.value)
    if (result) ElMessage.success(t('recording.exported', { path: result.path }))
  } catch (err) {
    ElMessage.error(
      t('recording.exportFailed', { err: err instanceof Error ? err.message : String(err) })
    )
  }
}

async function exportSummary(summary: RecordingSummary): Promise<void> {
  try {
    const result = await window.api.exportRecording(
      summary.id,
      connectionName(summary.connectionId)
    )
    if (result) ElMessage.success(t('recording.exported', { path: result.path }))
  } catch (err) {
    ElMessage.error(
      t('recording.exportFailed', { err: err instanceof Error ? err.message : String(err) })
    )
  }
}

async function removeRecording(summary: RecordingSummary): Promise<void> {
  const name = `${connectionName(summary.connectionId)} · ${formatDate(summary.startedAt)}`
  try {
    await ElMessageBox.confirm(t('recording.deleteConfirm', { name }), t('common.confirmDelete'), {
      type: 'warning'
    })
  } catch {
    return
  }
  await window.api.deleteRecording(summary.id)
  ElMessage.success(t('recording.deleted'))
  if (currentSummary.value?.id === summary.id) backToList()
  void refresh()
}

onBeforeUnmount(() => {
  stopPlayback()
  disposeTerminal()
  cancelSummary()
  unsubscribeAi()
})
</script>

<template>
  <el-dialog
    v-model="dialogVisible"
    :title="t('recording.title')"
    width="820px"
    :close-on-click-modal="false"
    append-to-body
    destroy-on-close
  >
    <RunbookPanel v-if="showRunbook" @back="showRunbook = false" />

    <div v-else-if="!current" class="rec-list">
      <div v-if="!loading" class="rec-list-head">
        <span class="rec-list-count">
          {{ t('runbook.recordingsCount', { n: recordings.length }) }}
        </span>
        <button
          class="rec-btn primary"
          :disabled="recordings.length === 0"
          :title="recordings.length === 0 ? t('runbook.noRecordings') : t('runbook.entryDesc')"
          @click="openRunbook"
        >
          {{ t('runbook.entry') }}
        </button>
      </div>
      <div v-if="loading" class="rec-empty">{{ t('recording.loading') }}</div>
      <div v-else-if="recordings.length === 0" class="rec-empty">{{ t('recording.empty') }}</div>
      <div v-else class="rec-items">
        <div v-for="item in recordings" :key="item.id" class="rec-item">
          <div class="rec-info">
            <div class="rec-name">{{ connectionName(item.connectionId) }}</div>
            <div class="rec-meta">
              <span>{{ formatDate(item.startedAt) }}</span>
              <span>{{ t('recording.duration') }} {{ formatTime(item.durationMs) }}</span>
              <span>{{ t('recording.size') }} {{ formatSize(item.sizeBytes) }}</span>
              <span>{{ t('recording.cols', { cols: item.cols, rows: item.rows }) }}</span>
            </div>
          </div>
          <div class="rec-actions">
            <button class="rec-btn primary" @click="openRecording(item)">
              {{ t('recording.play') }}
            </button>
            <button class="rec-btn" @click="exportSummary(item)">
              {{ t('recording.export') }}
            </button>
            <button class="rec-btn danger" @click="removeRecording(item)">
              {{ t('recording.delete') }}
            </button>
          </div>
        </div>
      </div>
    </div>

    <div v-else class="rec-player">
      <div class="rec-player-head">
        <button class="rec-btn" @click="backToList">← {{ t('recording.back') }}</button>
        <span class="rec-player-title">{{ currentTitle }}</span>
        <span class="rec-player-meta">{{ formatDate(current.meta.startedAt) }}</span>
        <button class="rec-btn" :disabled="summaryRunning" @click="startSummary">
          ✦ {{ t('recording.aiSummary') }}
        </button>
        <button class="rec-btn" @click="exportCurrent">{{ t('recording.export') }}</button>
      </div>
      <div v-if="!events.length" class="rec-empty">{{ t('recording.noEvents') }}</div>
      <div ref="playerHost" class="rec-terminal" />
      <div class="rec-controls">
        <button class="rec-play" :disabled="!events.length" @click="togglePlay">
          {{ playing ? '❚❚' : '▶' }}
        </button>
        <el-slider
          class="rec-slider"
          :model-value="positionMs"
          :max="Math.max(totalMs, 1)"
          :disabled="!events.length"
          :format-tooltip="formatTime"
          @change="(v) => seekTo(Number(v))"
        />
        <span class="rec-time">{{ formatTime(positionMs) }} / {{ formatTime(totalMs) }}</span>
      </div>

      <div v-if="summaryPhase !== 'idle'" class="rec-summary">
        <div class="rec-summary-head">
          <span class="rec-summary-title">✦ {{ t('recording.aiSummary') }}</span>
          <span v-if="summaryRunning" class="rec-summary-state">
            {{ t('recording.aiSummaryRunning') }}
          </span>
          <span v-else-if="summaryError" class="rec-summary-state error">
            {{ t('recording.aiSummaryFailed', { err: summaryError }) }}
          </span>
          <div class="rec-summary-actions">
            <button v-if="summaryRunning" class="rec-btn" @click="cancelSummary">
              {{ t('recording.aiSummaryStop') }}
            </button>
            <template v-else>
              <button class="rec-btn" @click="startSummary">
                {{ t('recording.aiSummaryRegenerate') }}
              </button>
              <button
                class="rec-btn primary"
                :disabled="!summaryText.trim()"
                @click="exportSummaryMarkdown"
              >
                {{ t('recording.aiSummaryExport') }}
              </button>
            </template>
          </div>
        </div>
        <div v-if="summaryHtml" class="rec-summary-body markdown-body" v-html="summaryHtml" />
        <div v-else-if="summaryRunning" class="rec-summary-hint">
          {{ t('recording.aiSummaryRunning') }}
        </div>
      </div>
    </div>
  </el-dialog>
</template>

<style scoped>
.rec-list {
  min-height: 220px;
}
.rec-list-head {
  display: flex;
  align-items: center;
  gap: 10px;
  margin-bottom: 10px;
}
.rec-list-count {
  flex: 1 1 auto;
  color: var(--tx-text-3);
  font-size: 11px;
}
.rec-empty {
  padding: 48px 0;
  color: var(--tx-text-3);
  text-align: center;
  font-size: 12px;
}
.rec-items {
  display: flex;
  flex-direction: column;
  gap: 6px;
  max-height: 420px;
  overflow-y: auto;
}
.rec-item {
  display: flex;
  align-items: center;
  gap: 12px;
  padding: 10px 12px;
  border: 1px solid var(--tx-border);
  border-radius: var(--tx-radius-md);
  background: var(--tx-panel);
}
.rec-item:hover {
  border-color: var(--tx-border-strong);
}
.rec-info {
  flex: 1 1 auto;
  min-width: 0;
}
.rec-name {
  color: var(--tx-text);
  font-size: 13px;
  font-weight: 600;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.rec-meta {
  display: flex;
  flex-wrap: wrap;
  gap: 10px;
  margin-top: 3px;
  color: var(--tx-text-3);
  font-size: 11px;
}
.rec-actions {
  display: flex;
  gap: 6px;
  flex: 0 0 auto;
}
.rec-btn {
  border: 1px solid var(--tx-border);
  border-radius: var(--tx-radius-sm);
  background: transparent;
  color: var(--tx-text-2);
  padding: 4px 10px;
  font-size: 12px;
  cursor: pointer;
  transition:
    background 0.15s ease,
    border-color 0.15s ease,
    color 0.15s ease;
}
.rec-btn:hover {
  background: var(--tx-hover);
  border-color: var(--tx-text-3);
  color: var(--tx-text);
}
.rec-btn:disabled {
  opacity: 0.5;
  cursor: default;
}
.rec-btn:disabled:hover {
  background: transparent;
  border-color: var(--tx-border);
  color: var(--tx-text-2);
}
.rec-btn.primary {
  border-color: transparent;
  background: var(--tx-accent-soft);
  color: var(--tx-accent);
}
.rec-btn.primary:hover {
  background: var(--tx-accent);
  color: var(--tx-on-accent);
}
.rec-btn.danger:hover {
  border-color: var(--tx-danger);
  color: var(--tx-danger);
}
.rec-player {
  display: flex;
  flex-direction: column;
  gap: 10px;
}
.rec-player-head {
  display: flex;
  align-items: center;
  gap: 10px;
}
.rec-player-title {
  color: var(--tx-text);
  font-size: 13px;
  font-weight: 600;
}
.rec-player-meta {
  flex: 1 1 auto;
  color: var(--tx-text-3);
  font-size: 11px;
}
.rec-terminal {
  height: 380px;
  overflow: auto;
  padding: 6px;
  border: 1px solid var(--tx-border);
  border-radius: var(--tx-radius-md);
  background: var(--tx-card);
}
.rec-terminal :deep(.xterm) {
  height: 100%;
}
.rec-terminal :deep(.xterm .xterm-viewport) {
  background-color: var(--tx-card);
}
.rec-controls {
  display: flex;
  align-items: center;
  gap: 12px;
}
.rec-play {
  width: 32px;
  height: 32px;
  border: 1px solid var(--tx-border);
  border-radius: var(--tx-radius-sm);
  background: transparent;
  color: var(--tx-text);
  cursor: pointer;
  font-size: 12px;
}
.rec-play:hover:not(:disabled) {
  background: var(--tx-hover);
}
.rec-play:disabled {
  color: var(--tx-text-3);
  cursor: default;
}
.rec-slider {
  flex: 1 1 auto;
}
.rec-time {
  color: var(--tx-text-2);
  font-variant-numeric: tabular-nums;
  font-size: 11px;
  white-space: nowrap;
}

.rec-summary {
  display: flex;
  flex-direction: column;
  gap: 8px;
  padding: 10px 12px;
  border: 1px solid var(--tx-border);
  border-radius: var(--tx-radius-md);
  background: var(--tx-panel);
}
.rec-summary-head {
  display: flex;
  align-items: center;
  gap: 10px;
}
.rec-summary-title {
  color: var(--tx-accent);
  font-size: 12px;
  font-weight: 600;
  flex: 0 0 auto;
}
.rec-summary-state {
  flex: 1 1 auto;
  min-width: 0;
  color: var(--tx-text-3);
  font-size: 11px;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.rec-summary-state.error {
  color: var(--tx-danger);
}
.rec-summary-actions {
  display: flex;
  gap: 6px;
  flex: 0 0 auto;
}
.rec-summary-hint {
  color: var(--tx-text-3);
  font-size: 12px;
}
.rec-summary-body {
  max-height: 260px;
  overflow-y: auto;
  color: var(--tx-text);
  font-size: 12px;
  line-height: 1.6;
  word-break: break-word;
}
.rec-summary-body :deep(h2) {
  margin: 8px 0 4px;
  font-size: 13px;
  color: var(--tx-text);
}
.rec-summary-body :deep(h2:first-child) {
  margin-top: 0;
}
.rec-summary-body :deep(p) {
  margin: 4px 0;
}
.rec-summary-body :deep(ul),
.rec-summary-body :deep(ol) {
  margin: 4px 0;
  padding-left: 18px;
}
.rec-summary-body :deep(code) {
  padding: 1px 4px;
  border-radius: 3px;
  background: var(--tx-fill);
  font-size: 11px;
}
.rec-summary-body :deep(pre) {
  margin: 6px 0;
  padding: 6px 8px;
  border: 1px solid var(--tx-border);
  border-radius: var(--tx-radius-xs);
  background: var(--tx-fill);
  overflow-x: auto;
}
.rec-summary-body :deep(pre code) {
  padding: 0;
  background: transparent;
}
</style>
