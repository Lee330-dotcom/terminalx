<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref } from 'vue'
import { ElMessage } from 'element-plus'
import { RecordingSummary, RUNBOOK_MAX_RECORDINGS, RunbookDraft } from '@shared/types'
import { t } from '../i18n'
import { useSnippetStore } from '../stores/snippets'

const emit = defineEmits<{ back: [] }>()

const snippetStore = useSnippetStore()

const recordings = ref<RecordingSummary[]>([])
const loading = ref(false)
const sinceDays = ref(7)
const prompt = ref('')
const phase = ref<'idle' | 'running' | 'done'>('idle')
const error = ref('')
const result = ref<RunbookDraft | null>(null)
const requestId = ref<string | null>(null)
const saving = ref(false)
const saved = ref(false)

const rangeOptions = computed(() => [
  { value: 7, label: t('runbook.range7') },
  { value: 30, label: t('runbook.range30') },
  { value: 0, label: t('runbook.rangeAll') }
])

const inRange = computed(() => {
  if (sinceDays.value === 0) return recordings.value
  const cutoff = Date.now() - sinceDays.value * 86_400_000
  return recordings.value.filter((item) => item.startedAt >= cutoff)
})
const selectedCount = computed(() => Math.min(inRange.value.length, RUNBOOK_MAX_RECORDINGS))
const capped = computed(() => inRange.value.length > RUNBOOK_MAX_RECORDINGS)
const running = computed(() => phase.value === 'running')
const canGenerate = computed(
  () => !running.value && prompt.value.trim().length > 0 && selectedCount.value > 0
)
const primaryDisabled = computed(() => (running.value ? false : !canGenerate.value))
const primaryLabel = computed(() =>
  running.value ? t('runbook.stop') : result.value ? t('runbook.regenerate') : t('runbook.generate')
)

function errorTextOf(err: unknown): string {
  const raw = err instanceof Error ? err.message : String(err)
  return raw.replace(/^Error invoking remote method '[^']+': (Error: )?/, '')
}

function formatParam(name: string): string {
  return `{${name}}`
}

async function refreshRecordings(): Promise<void> {
  loading.value = true
  try {
    recordings.value = await window.api.listRecordings()
  } catch {
    recordings.value = []
  } finally {
    loading.value = false
  }
}

function makeRequestId(): string {
  return `runbook-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`
}

function stop(): void {
  const id = requestId.value
  requestId.value = null
  if (id) window.api.runbookCancel(id)
  if (phase.value === 'running') phase.value = 'idle'
}

async function generate(): Promise<void> {
  if (phase.value === 'running') return
  const instruction = prompt.value.trim()
  if (!instruction) {
    ElMessage.warning(t('runbook.promptRequired'))
    return
  }
  if (selectedCount.value === 0) {
    ElMessage.warning(t('runbook.noRecordings'))
    return
  }
  const id = makeRequestId()
  requestId.value = id
  phase.value = 'running'
  error.value = ''
  result.value = null
  saved.value = false
  try {
    await window.api.runbookStart({
      requestId: id,
      instruction,
      sinceDays: sinceDays.value
    })
  } catch (err) {
    if (requestId.value === id) {
      requestId.value = null
      phase.value = 'done'
      error.value = errorTextOf(err)
    }
  }
}

function primaryAction(): void {
  if (running.value) {
    stop()
    return
  }
  void generate()
}

async function saveSnippet(): Promise<void> {
  const runbook = result.value
  if (!runbook || saved.value || saving.value) return
  saving.value = true
  try {
    await snippetStore.save({
      name: runbook.name,
      command: runbook.command,
      description: runbook.description,
      autoEnter: false
    })
    saved.value = true
    ElMessage.success(t('runbook.saved'))
  } catch (err) {
    ElMessage.error(t('runbook.saveFailed', { err: errorTextOf(err) }))
  } finally {
    saving.value = false
  }
}

async function exportScript(): Promise<void> {
  const runbook = result.value
  if (!runbook) return
  try {
    const res = await window.api.exportRunbookScript(runbook.name, runbook.script)
    if (res) ElMessage.success(t('runbook.exported', { path: res.path }))
  } catch (err) {
    ElMessage.error(t('runbook.exportFailed', { err: errorTextOf(err) }))
  }
}

function back(): void {
  stop()
  emit('back')
}

const unsubscribe = window.api.onRunbookEvent((ev) => {
  if (!requestId.value || ev.requestId !== requestId.value) return
  if (ev.type === 'delta') return
  requestId.value = null
  if (ev.cancelled) {
    phase.value = 'idle'
    return
  }
  if (ev.error) {
    phase.value = 'done'
    error.value = ev.error
    return
  }
  if (!ev.runbook) {
    phase.value = 'done'
    error.value = t('runbook.emptyResult')
    return
  }
  result.value = ev.runbook
  phase.value = 'done'
})

onMounted(() => {
  void refreshRecordings()
})

onBeforeUnmount(() => {
  const id = requestId.value
  requestId.value = null
  if (id) window.api.runbookCancel(id)
  unsubscribe()
})
</script>

<template>
  <div class="runbook-panel">
    <div class="rb-head">
      <button class="rb-btn" data-test="back" @click="back">← {{ t('runbook.back') }}</button>
      <span class="rb-title">{{ t('runbook.title') }}</span>
    </div>

    <div class="rb-builder">
      <div class="rb-row">
        <label class="rb-label">{{ t('runbook.range') }}</label>
        <el-select v-model="sinceDays" size="small" class="rb-select" :disabled="running">
          <el-option
            v-for="opt in rangeOptions"
            :key="opt.value"
            :label="opt.label"
            :value="opt.value"
          />
        </el-select>
        <span class="rb-count" :class="{ empty: selectedCount === 0 }" data-test="count">
          <template v-if="loading">{{ t('recording.loading') }}</template>
          <template v-else-if="selectedCount === 0">{{ t('runbook.noRecordings') }}</template>
          <template v-else-if="capped">
            {{ t('runbook.includeCapped', { n: selectedCount, total: inRange.length }) }}
          </template>
          <template v-else>{{ t('runbook.includeCount', { n: selectedCount }) }}</template>
        </span>
      </div>

      <label class="rb-label" for="runbook-prompt">{{ t('runbook.prompt') }}</label>
      <textarea
        id="runbook-prompt"
        v-model="prompt"
        class="rb-prompt"
        rows="3"
        :placeholder="t('runbook.promptPlaceholder')"
        :disabled="running"
        spellcheck="false"
      />

      <div class="rb-actions">
        <span class="rb-state">
          <template v-if="running">{{ t('runbook.running') }}</template>
        </span>
        <button
          class="rb-btn primary"
          :class="{ danger: running }"
          data-test="generate"
          :disabled="primaryDisabled"
          @click="primaryAction"
        >
          {{ primaryLabel }}
        </button>
      </div>
    </div>

    <div v-if="error" class="rb-error" data-test="error">
      {{ t('runbook.failed', { err: error }) }}
    </div>

    <div v-if="result" class="rb-result" data-test="result">
      <div class="rb-result-head">
        <div class="rb-result-title">{{ result.name }}</div>
        <span class="rb-badge">{{ t('runbook.sources', { n: result.recordingCount }) }}</span>
      </div>
      <div v-if="result.description" class="rb-desc">{{ result.description }}</div>
      <div v-if="result.truncated" class="rb-warn">{{ t('runbook.truncated') }}</div>

      <div class="rb-section">
        <div class="rb-section-title">{{ t('runbook.parameters') }}</div>
        <div v-if="result.parameters.length === 0" class="rb-muted">
          {{ t('runbook.noParameters') }}
        </div>
        <div v-else class="rb-params">
          <div v-for="param in result.parameters" :key="param.name" class="rb-param">
            <code>{{ formatParam(param.name) }}</code>
            <span v-if="param.description" class="rb-param-desc">{{ param.description }}</span>
            <span v-if="param.defaultValue" class="rb-param-default">
              {{ t('runbook.defaultValue', { value: param.defaultValue }) }}
            </span>
          </div>
        </div>
      </div>

      <div class="rb-section">
        <div class="rb-section-title">{{ t('runbook.command') }}</div>
        <pre class="rb-code" data-test="command">{{ result.command }}</pre>
      </div>

      <div class="rb-section">
        <div class="rb-section-title">{{ t('runbook.script') }}</div>
        <pre class="rb-code rb-script" data-test="script">{{ result.script }}</pre>
      </div>

      <div class="rb-result-actions">
        <button
          class="rb-btn primary"
          data-test="save"
          :disabled="saved || saving"
          @click="saveSnippet"
        >
          {{ saved ? t('runbook.savedButton') : t('runbook.saveSnippet') }}
        </button>
        <button class="rb-btn" data-test="export" @click="exportScript">
          {{ t('runbook.exportScript') }}
        </button>
      </div>
    </div>
  </div>
</template>

<style scoped>
.runbook-panel {
  display: flex;
  flex-direction: column;
  gap: 10px;
}
.rb-head {
  display: flex;
  align-items: center;
  gap: 10px;
}
.rb-title {
  color: var(--tx-text);
  font-size: 13px;
  font-weight: 600;
}
.rb-btn {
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
.rb-btn:hover {
  background: var(--tx-hover);
  border-color: var(--tx-text-3);
  color: var(--tx-text);
}
.rb-btn:disabled {
  opacity: 0.5;
  cursor: default;
}
.rb-btn:disabled:hover {
  background: transparent;
  border-color: var(--tx-border);
  color: var(--tx-text-2);
}
.rb-btn.primary {
  border-color: transparent;
  background: var(--tx-accent-soft);
  color: var(--tx-accent);
}
.rb-btn.primary:hover:not(:disabled) {
  background: var(--tx-accent);
  color: var(--tx-on-accent);
}
.rb-btn.danger {
  background: var(--tx-fill);
  color: var(--tx-danger);
}
.rb-builder {
  display: flex;
  flex-direction: column;
  gap: 8px;
  padding: 10px 12px;
  border: 1px solid var(--tx-border);
  border-radius: var(--tx-radius-md);
  background: var(--tx-panel);
}
.rb-row {
  display: flex;
  align-items: center;
  gap: 8px;
  flex-wrap: wrap;
}
.rb-label {
  color: var(--tx-text-2);
  font-size: 12px;
}
.rb-select {
  width: 140px;
}
.rb-count {
  color: var(--tx-text-3);
  font-size: 11px;
}
.rb-count.empty {
  color: var(--tx-warning);
}
.rb-prompt {
  width: 100%;
  min-height: 64px;
  padding: 8px 10px;
  border: 1px solid var(--tx-border);
  border-radius: var(--tx-radius-sm);
  background: var(--tx-card);
  color: var(--tx-text);
  font-family: inherit;
  font-size: 12px;
  line-height: 1.5;
  resize: vertical;
  outline: none;
  box-sizing: border-box;
}
.rb-prompt:focus {
  border-color: var(--tx-accent);
}
.rb-prompt:disabled {
  opacity: 0.65;
}
.rb-actions {
  display: flex;
  align-items: center;
  justify-content: flex-end;
  gap: 10px;
}
.rb-state {
  flex: 1 1 auto;
  min-width: 0;
  color: var(--tx-text-3);
  font-size: 11px;
}
.rb-error {
  padding: 8px 10px;
  border: 1px solid var(--tx-danger);
  border-radius: var(--tx-radius-sm);
  background: var(--tx-fill);
  color: var(--tx-danger);
  font-size: 12px;
  line-height: 1.5;
  word-break: break-word;
}
.rb-result {
  display: flex;
  flex-direction: column;
  gap: 8px;
  padding: 10px 12px;
  border: 1px solid var(--tx-border);
  border-radius: var(--tx-radius-md);
  background: var(--tx-panel);
}
.rb-result-head {
  display: flex;
  align-items: center;
  gap: 8px;
  flex-wrap: wrap;
}
.rb-result-title {
  flex: 1 1 auto;
  min-width: 0;
  color: var(--tx-text);
  font-size: 13px;
  font-weight: 600;
}
.rb-badge {
  flex: 0 0 auto;
  padding: 1px 6px;
  border-radius: 999px;
  background: var(--tx-accent-soft);
  color: var(--tx-accent);
  font-size: 10px;
}
.rb-desc {
  color: var(--tx-text-2);
  font-size: 12px;
  line-height: 1.5;
}
.rb-warn {
  color: var(--tx-warning);
  font-size: 11px;
}
.rb-section {
  display: flex;
  flex-direction: column;
  gap: 4px;
}
.rb-section-title {
  color: var(--tx-text-3);
  font-size: 11px;
  font-weight: 600;
}
.rb-muted {
  color: var(--tx-text-3);
  font-size: 11px;
}
.rb-params {
  display: flex;
  flex-direction: column;
  gap: 4px;
}
.rb-param {
  display: flex;
  align-items: center;
  gap: 8px;
  flex-wrap: wrap;
  color: var(--tx-text-2);
  font-size: 11px;
}
.rb-param code {
  padding: 1px 4px;
  border-radius: 3px;
  background: var(--tx-fill);
  color: var(--tx-accent);
  font-family: ui-monospace, SFMono-Regular, Menlo, monospace;
}
.rb-param-desc {
  color: var(--tx-text-2);
}
.rb-param-default {
  color: var(--tx-text-3);
}
.rb-code {
  margin: 0;
  padding: 8px 10px;
  border: 1px solid var(--tx-border);
  border-radius: var(--tx-radius-sm);
  background: var(--tx-card);
  color: var(--tx-text);
  font-family: ui-monospace, SFMono-Regular, Menlo, monospace;
  font-size: 11px;
  line-height: 1.55;
  white-space: pre-wrap;
  word-break: break-word;
  max-height: 150px;
  overflow-y: auto;
}
.rb-script {
  max-height: 200px;
}
.rb-result-actions {
  display: flex;
  justify-content: flex-end;
  gap: 6px;
  margin-top: 2px;
}
</style>
