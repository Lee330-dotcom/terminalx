<script setup lang="ts">
import { computed, onUnmounted, ref, watch } from 'vue'
import { ElMessage } from 'element-plus'
import type {
  BatchAiEvent,
  BatchAiHostMeta,
  BatchAiHostResult,
  BatchAiHostStatus,
  BatchAiPlanStep,
  BatchAiStepResult,
  BatchAiStepStatus,
  CommandRiskLevel,
  ConnectionWithStatus
} from '@shared/types'
import { t } from '../i18n'
import { useAppStore } from '../stores/app'

const props = defineProps<{ visible: boolean }>()
const emit = defineEmits<{ 'update:visible': [value: boolean] }>()

const appStore = useAppStore()

const dialogVisible = computed({
  get: () => props.visible,
  set: (value: boolean) => emit('update:visible', value)
})

type Phase = 'select' | 'planning' | 'plan' | 'executing' | 'done'

interface HostGroup {
  key: string
  name: string
  connections: ConnectionWithStatus[]
}

const selectedHostIds = ref<string[]>([])
const taskText = ref('')
const phase = ref<Phase>('select')
const requestId = ref<string | null>(null)
const plan = ref<{
  summary: string
  steps: BatchAiPlanStep[]
  hosts: BatchAiHostMeta[]
  concurrency: number
  highRisk: boolean
} | null>(null)
const results = ref<Record<string, BatchAiHostResult>>({})
const highRiskAck = ref(false)
const approving = ref(false)
const cancelled = ref(false)
const errorText = ref('')
const retryingIds = ref<string[]>([])
const expanded = ref<{ connectionId: string; index: number } | null>(null)

const hostGroups = computed<HostGroup[]>(() => {
  const groups: HostGroup[] = []
  for (const g of appStore.groups) {
    const connections = appStore.connections.filter((c) => c.groupId === g.id)
    if (connections.length > 0) groups.push({ key: g.id, name: g.name, connections })
  }
  const groupIds = new Set(appStore.groups.map((g) => g.id))
  const ungrouped = appStore.connections.filter((c) => !c.groupId || !groupIds.has(c.groupId))
  if (ungrouped.length > 0) {
    groups.push({ key: '__ungrouped', name: t('batchAi.ungrouped'), connections: ungrouped })
  }
  return groups
})

const hostRows = computed<BatchAiHostResult[]>(() => {
  if (!plan.value) return []
  return plan.value.hosts.map((h) => {
    return (
      results.value[h.connectionId] ?? {
        connectionId: h.connectionId,
        name: h.name,
        address: h.address,
        status: 'pending' as BatchAiHostStatus,
        durationMs: 0,
        steps: []
      }
    )
  })
})

const failedCount = computed(() => hostRows.value.filter((h) => h.status === 'failed').length)

const doneText = computed(() => {
  if (errorText.value) return `${t('batchAi.failedTitle')}：${errorText.value}`
  if (cancelled.value) return t('batchAi.cancelled')
  if (failedCount.value > 0) return t('batchAi.doneWithFailures', { n: failedCount.value })
  return t('batchAi.done')
})

const bannerClass = computed(() => {
  if (errorText.value) return 'error'
  if (cancelled.value) return 'muted'
  if (failedCount.value > 0) return 'warn'
  return 'success'
})

function isHostSelected(id: string): boolean {
  return selectedHostIds.value.includes(id)
}

function groupAllSelected(group: HostGroup): boolean {
  return group.connections.length > 0 && group.connections.every((c) => isHostSelected(c.id))
}

function groupSomeSelected(group: HostGroup): boolean {
  const selected = group.connections.filter((c) => isHostSelected(c.id)).length
  return selected > 0 && selected < group.connections.length
}

function toggleHost(id: string, checked: boolean): void {
  if (checked) {
    if (!selectedHostIds.value.includes(id)) selectedHostIds.value = [...selectedHostIds.value, id]
  } else {
    selectedHostIds.value = selectedHostIds.value.filter((x) => x !== id)
  }
}

function onHostToggle(id: string, e: Event): void {
  toggleHost(id, (e.target as HTMLInputElement).checked)
}

function toggleGroup(group: HostGroup, checked: boolean): void {
  const ids = group.connections.map((c) => c.id)
  if (checked) {
    selectedHostIds.value = Array.from(new Set([...selectedHostIds.value, ...ids]))
  } else {
    const remove = new Set(ids)
    selectedHostIds.value = selectedHostIds.value.filter((id) => !remove.has(id))
  }
}

function selectAll(): void {
  selectedHostIds.value = appStore.connections.map((c) => c.id)
}

function clearSelection(): void {
  selectedHostIds.value = []
}

function errorTextOf(err: unknown): string {
  const raw = err instanceof Error ? err.message : String(err)
  return raw.replace(/^Error invoking remote method '[^']+': (Error: )?/, '')
}

function riskLabel(risk: CommandRiskLevel): string {
  const keys: Record<CommandRiskLevel, string> = {
    low: 'batchAi.riskLow',
    medium: 'batchAi.riskMedium',
    high: 'batchAi.riskHigh',
    unknown: 'batchAi.riskUnknown'
  }
  return t(keys[risk])
}

function verdictLabel(verdict: BatchAiPlanStep['verdict']): string {
  const keys: Record<BatchAiPlanStep['verdict'], string> = {
    auto: 'batchAi.verdictAuto',
    confirm: 'batchAi.verdictConfirm',
    reject: 'batchAi.verdictReject'
  }
  return t(keys[verdict])
}

function hostStatusLabel(status: BatchAiHostStatus): string {
  const keys: Record<BatchAiHostStatus, string> = {
    pending: 'batchAi.statusPending',
    running: 'batchAi.statusRunning',
    ok: 'batchAi.statusOk',
    failed: 'batchAi.statusFailed',
    cancelled: 'batchAi.statusCancelled'
  }
  return t(keys[status])
}

function hostStepStatusLabel(status: BatchAiStepStatus): string {
  if (status === 'ok') return t('sftpAi.stepOk')
  if (status === 'failed') return t('sftpAi.stepFailed')
  return t('batchAi.stepSkipped')
}

function hasStepResult(host: BatchAiHostResult, index: number): boolean {
  return host.steps[index] !== undefined
}

function stepStatusOf(host: BatchAiHostResult, index: number): BatchAiStepStatus {
  return host.steps[index]?.status ?? 'skipped'
}

function stepExitOf(host: BatchAiHostResult, index: number): number | null {
  return host.steps[index]?.exitCode ?? null
}

function isExpanded(connectionId: string, index: number): boolean {
  return expanded.value?.connectionId === connectionId && expanded.value?.index === index
}

function missingStepLabel(host: BatchAiHostResult, index: number): string {
  if (host.status === 'failed' || host.status === 'cancelled') {
    return index >= host.steps.length ? t('batchAi.stepSkipped') : '—'
  }
  return '—'
}

function toggleExpand(connectionId: string, index: number): void {
  const current = expanded.value
  if (current && current.connectionId === connectionId && current.index === index) {
    expanded.value = null
  } else {
    expanded.value = { connectionId, index }
  }
}

const expandedResult = computed<{
  host: BatchAiHostResult
  step: BatchAiStepResult
  index: number
} | null>(() => {
  const cur = expanded.value
  if (!cur) return null
  const host = hostRows.value.find((h) => h.connectionId === cur.connectionId)
  if (!host) return null
  const step = host.steps[cur.index]
  if (!step) return null
  return { host, step, index: cur.index }
})

function resetRunState(): void {
  plan.value = null
  results.value = {}
  highRiskAck.value = false
  cancelled.value = false
  errorText.value = ''
  expanded.value = null
  retryingIds.value = []
}

function resetAll(): void {
  requestId.value = null
  phase.value = 'select'
  taskText.value = ''
  selectedHostIds.value = []
  approving.value = false
  resetRunState()
}

function cancelInFlight(): void {
  const id = requestId.value
  if (id && (phase.value === 'planning' || phase.value === 'plan' || phase.value === 'executing')) {
    window.api.batchAiCancel(id)
  }
}

function onEvent(ev: BatchAiEvent): void {
  if (!requestId.value || ev.requestId !== requestId.value) return
  switch (ev.type) {
    case 'plan':
      plan.value = {
        summary: ev.summary,
        steps: ev.steps,
        hosts: ev.hosts,
        concurrency: ev.concurrency,
        highRisk: ev.highRisk
      }
      highRiskAck.value = false
      results.value = {}
      phase.value = 'plan'
      break
    case 'host':
      results.value = { ...results.value, [ev.host.connectionId]: ev.host }
      break
    case 'done':
      phase.value = 'done'
      cancelled.value = ev.cancelled === true
      errorText.value = ev.error ?? ''
      if (ev.hosts.length > 0) {
        const merged: Record<string, BatchAiHostResult> = { ...results.value }
        for (const host of ev.hosts) merged[host.connectionId] = host
        results.value = merged
      }
      break
  }
}

const unsubscribe = window.api.onBatchAiEvent(onEvent)

async function startTask(): Promise<void> {
  if (phase.value !== 'select') return
  if (selectedHostIds.value.length === 0) {
    ElMessage.warning(t('batchAi.noHosts'))
    return
  }
  const text = taskText.value.trim()
  if (!text) return
  resetRunState()
  const id = `batch-ai-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`
  requestId.value = id
  phase.value = 'planning'
  try {
    await window.api.batchAiStart({
      requestId: id,
      connectionIds: [...selectedHostIds.value],
      text
    })
  } catch (err) {
    if (requestId.value === id) {
      requestId.value = null
      phase.value = 'select'
      errorText.value = t('batchAi.planFailed', { err: errorTextOf(err) })
    }
  }
}

async function respondPlan(approved: boolean): Promise<void> {
  if (!requestId.value || phase.value !== 'plan' || approving.value) return
  if (approved && plan.value?.highRisk && !highRiskAck.value) return
  approving.value = true
  try {
    const res = await window.api.batchAiApprove(
      requestId.value,
      approved,
      approved && highRiskAck.value
    )
    if (!res.ok) {
      ElMessage.error(res.error ?? t('batchAi.approveFailed', { err: '' }))
      return
    }
    if (approved && phase.value === 'plan') {
      phase.value = 'executing'
      if (plan.value) {
        const init: Record<string, BatchAiHostResult> = {}
        for (const h of plan.value.hosts) {
          init[h.connectionId] = {
            connectionId: h.connectionId,
            name: h.name,
            address: h.address,
            status: 'pending',
            durationMs: 0,
            steps: []
          }
        }
        results.value = init
      }
    }
  } catch (err) {
    ElMessage.error(t('batchAi.approveFailed', { err: errorTextOf(err) }))
  } finally {
    approving.value = false
  }
}

function cancelTask(): void {
  if (requestId.value) window.api.batchAiCancel(requestId.value)
}

async function retryHost(connectionId: string): Promise<void> {
  if (!requestId.value || phase.value !== 'done' || retryingIds.value.includes(connectionId)) {
    return
  }
  retryingIds.value = [...retryingIds.value, connectionId]
  cancelled.value = false
  errorText.value = ''
  expanded.value = null
  phase.value = 'executing'
  try {
    await window.api.batchAiRetry(requestId.value, connectionId)
  } catch (err) {
    if (phase.value === 'executing') phase.value = 'done'
    ElMessage.error(t('batchAi.retryFailedMsg', { err: errorTextOf(err) }))
  } finally {
    retryingIds.value = retryingIds.value.filter((x) => x !== connectionId)
  }
}

async function exportCsv(): Promise<void> {
  if (!requestId.value) return
  try {
    const result = await window.api.batchAiExportCsv(requestId.value)
    if (result) ElMessage.success(t('batchAi.exported', { path: result.path }))
  } catch (err) {
    ElMessage.error(t('batchAi.exportFailed', { err: errorTextOf(err) }))
  }
}

watch(
  () => props.visible,
  (visible) => {
    if (visible) {
      void appStore.refresh()
    } else {
      cancelInFlight()
      resetAll()
    }
  }
)

onUnmounted(() => {
  cancelInFlight()
  unsubscribe()
})
</script>

<template>
  <el-dialog
    v-model="dialogVisible"
    :title="t('batchAi.title')"
    width="920px"
    top="5vh"
    :close-on-click-modal="false"
    append-to-body
  >
    <div class="batch-ai">
      <section class="ba-section">
        <div class="ba-section-head">
          <span class="ba-section-title">{{ t('batchAi.hosts') }}</span>
          <span class="ba-count">{{
            t('batchAi.hostsSelected', { n: selectedHostIds.length })
          }}</span>
          <div class="ba-spacer" />
          <button
            class="ba-link"
            :disabled="phase !== 'select' || appStore.connections.length === 0"
            @click="selectAll"
          >
            {{ t('batchAi.selectAll') }}
          </button>
          <button
            class="ba-link"
            :disabled="phase !== 'select' || selectedHostIds.length === 0"
            @click="clearSelection"
          >
            {{ t('batchAi.clearSelection') }}
          </button>
        </div>
        <div v-if="hostGroups.length === 0" class="ba-empty">—</div>
        <div v-else class="ba-groups">
          <div v-for="g in hostGroups" :key="g.key" class="ba-group">
            <div class="ba-group-head">
              <el-checkbox
                :model-value="groupAllSelected(g)"
                :indeterminate="groupSomeSelected(g)"
                :disabled="phase !== 'select'"
                @change="(v) => toggleGroup(g, v === true)"
              />
              <span class="ba-group-name">{{ g.name }}</span>
              <span class="ba-group-count">{{ g.connections.length }}</span>
            </div>
            <div class="ba-hosts">
              <label
                v-for="c in g.connections"
                :key="c.id"
                class="ba-host-chip"
                :class="{ selected: isHostSelected(c.id), disabled: phase !== 'select' }"
              >
                <input
                  type="checkbox"
                  :checked="isHostSelected(c.id)"
                  :disabled="phase !== 'select'"
                  @change="onHostToggle(c.id, $event)"
                />
                <span class="ba-dot" :class="{ online: c.online }" />
                <span class="ba-host-name">{{ c.name }}</span>
                <span class="ba-host-addr">{{ c.username }}@{{ c.host }}</span>
              </label>
            </div>
          </div>
        </div>
      </section>

      <section class="ba-section">
        <div class="ba-section-head">
          <span class="ba-section-title">{{ t('batchAi.task') }}</span>
        </div>
        <div class="ba-task-row">
          <input
            v-model="taskText"
            class="ba-input"
            type="text"
            :placeholder="t('batchAi.taskPlaceholder')"
            :disabled="phase !== 'select'"
            @keyup.enter="startTask"
          />
          <button
            class="ba-btn primary"
            :disabled="phase !== 'select' || !taskText.trim() || selectedHostIds.length === 0"
            @click="startTask"
          >
            {{ t('batchAi.generate') }}
          </button>
        </div>
        <div v-if="errorText && phase === 'select'" class="ba-banner error">{{ errorText }}</div>
      </section>

      <div v-if="phase === 'planning'" class="ba-hint">{{ t('batchAi.planning') }}</div>

      <section v-if="plan" class="ba-section ba-plan">
        <div class="ba-plan-head">
          <span class="ba-section-title">{{ t('batchAi.planTitle') }}</span>
          <span class="ba-plan-summary">{{ plan.summary }}</span>
          <span class="ba-meta">{{ t('batchAi.hostCount', { n: plan.hosts.length }) }}</span>
          <span class="ba-meta">{{ t('batchAi.concurrency', { n: plan.concurrency }) }}</span>
        </div>
        <ol class="ba-steps">
          <li v-for="(step, i) in plan.steps" :key="i" class="ba-step">
            <span class="ba-step-index">{{ i + 1 }}</span>
            <div class="ba-step-body">
              <div class="ba-step-line">
                <code class="ba-cmd">{{ step.command }}</code>
                <span class="ba-badge" :class="`risk-${step.risk}`">{{
                  riskLabel(step.risk)
                }}</span>
                <span class="ba-badge" :class="`verdict-${step.verdict}`">{{
                  verdictLabel(step.verdict)
                }}</span>
              </div>
              <div v-if="step.purpose" class="ba-step-purpose">{{ step.purpose }}</div>
              <div
                v-if="
                  step.reason &&
                  (step.verdict !== 'auto' || step.risk === 'high' || step.reason.includes('放行'))
                "
                class="ba-step-reason"
              >
                {{ step.reason }}
              </div>
            </div>
          </li>
        </ol>
        <template v-if="phase === 'plan'">
          <div v-if="plan.highRisk" class="ba-warn">
            <div class="ba-warn-text">{{ t('batchAi.highRiskWarn') }}</div>
            <label class="ba-ack">
              <input v-model="highRiskAck" type="checkbox" />
              {{ t('batchAi.confirmHighRisk') }}
            </label>
          </div>
          <div class="ba-actions">
            <button
              class="ba-btn primary"
              :disabled="approving || (plan.highRisk && !highRiskAck)"
              @click="respondPlan(true)"
            >
              {{ t('batchAi.approveRun') }}
            </button>
            <button class="ba-btn ghost" :disabled="approving" @click="respondPlan(false)">
              {{ t('batchAi.discard') }}
            </button>
          </div>
        </template>
      </section>

      <section v-if="phase === 'executing' || phase === 'done'" class="ba-section">
        <div class="ba-section-head">
          <span class="ba-section-title">{{ t('batchAi.resultTitle') }}</span>
          <div class="ba-spacer" />
          <button v-if="phase === 'executing'" class="ba-btn danger sm" @click="cancelTask">
            {{ t('batchAi.cancel') }}
          </button>
          <button v-if="phase === 'done' && plan" class="ba-btn sm" @click="exportCsv">
            {{ t('batchAi.exportCsv') }}
          </button>
        </div>
        <div v-if="phase === 'done'" class="ba-banner" :class="bannerClass">{{ doneText }}</div>
        <div v-if="plan" class="ba-table-wrap">
          <table class="ba-table">
            <thead>
              <tr>
                <th class="col-host">{{ t('batchAi.host') }}</th>
                <th class="col-status">{{ t('batchAi.status') }}</th>
                <th class="col-duration">{{ t('batchAi.duration') }}</th>
                <th v-for="(step, i) in plan.steps" :key="i" class="col-step">
                  <div class="ba-th-cmd">{{ i + 1 }}. {{ step.purpose || step.command }}</div>
                  <code class="ba-th-code">{{ step.command }}</code>
                </th>
                <th class="col-action" />
              </tr>
            </thead>
            <tbody>
              <template v-for="host in hostRows" :key="host.connectionId">
                <tr class="ba-row">
                  <td class="col-host">
                    <div class="ba-host-cell">{{ host.name }}</div>
                    <div class="ba-host-sub">{{ host.address }}</div>
                  </td>
                  <td class="col-status">
                    <span class="ba-status" :class="`st-${host.status}`">{{
                      hostStatusLabel(host.status)
                    }}</span>
                    <div v-if="host.error" class="ba-host-error">{{ host.error }}</div>
                  </td>
                  <td class="col-duration">
                    {{ host.durationMs ? `${host.durationMs} ms` : '—' }}
                  </td>
                  <td v-for="(_step, i) in plan.steps" :key="i" class="col-step">
                    <button
                      v-if="hasStepResult(host, i)"
                      class="ba-step-cell"
                      :class="[
                        `st-${stepStatusOf(host, i)}`,
                        { active: isExpanded(host.connectionId, i) }
                      ]"
                      @click="toggleExpand(host.connectionId, i)"
                    >
                      <span>{{ hostStepStatusLabel(stepStatusOf(host, i)) }}</span>
                      <span v-if="stepExitOf(host, i) !== null" class="ba-exit"
                        >exit {{ stepExitOf(host, i) }}</span
                      >
                    </button>
                    <span v-else class="ba-step-wait">{{ missingStepLabel(host, i) }}</span>
                  </td>
                  <td class="col-action">
                    <button
                      v-if="
                        phase === 'done' &&
                        (host.status === 'failed' || host.status === 'cancelled')
                      "
                      class="ba-btn sm"
                      :disabled="retryingIds.includes(host.connectionId)"
                      @click="retryHost(host.connectionId)"
                    >
                      {{ t('batchAi.retry') }}
                    </button>
                  </td>
                </tr>
                <tr
                  v-if="
                    expandedResult &&
                    expandedResult.host.connectionId === host.connectionId &&
                    plan.steps[expandedResult.index]
                  "
                  class="ba-expand-row"
                >
                  <td :colspan="plan.steps.length + 4">
                    <div class="ba-expand-head">
                      <code class="ba-cmd">{{ expandedResult.step.command }}</code>
                      <span v-if="expandedResult.step.error" class="ba-expand-err">
                        {{ t('batchAi.error') }}：{{ expandedResult.step.error }}
                      </span>
                      <span class="ba-expand-time">{{ expandedResult.step.durationMs }} ms</span>
                    </div>
                    <pre v-if="expandedResult.step.output" class="ba-output">{{
                      expandedResult.step.output
                    }}</pre>
                    <div v-else class="ba-output-empty">—</div>
                  </td>
                </tr>
              </template>
            </tbody>
          </table>
        </div>
      </section>
    </div>
  </el-dialog>
</template>

<style scoped>
.batch-ai {
  display: flex;
  flex-direction: column;
  gap: 14px;
  font-size: 13px;
  color: var(--tx-text);
}
.ba-section {
  border: 1px solid var(--tx-border);
  border-radius: var(--tx-radius-sm);
  padding: 10px 12px;
  background: var(--tx-fill);
  display: flex;
  flex-direction: column;
  gap: 8px;
}
.ba-section-head {
  display: flex;
  align-items: center;
  gap: 8px;
}
.ba-section-title {
  font-weight: 600;
  color: var(--tx-text);
}
.ba-count,
.ba-meta {
  font-size: 11px;
  color: var(--tx-text-3);
  background: var(--tx-fill);
  border: 1px solid var(--tx-border);
  padding: 1px 6px;
  border-radius: 8px;
}
.ba-spacer {
  flex: 1;
}
.ba-link {
  border: none;
  background: transparent;
  color: var(--tx-accent);
  font-size: 12px;
  cursor: pointer;
  padding: 0 2px;
}
.ba-link:disabled {
  color: var(--tx-text-3);
  cursor: default;
  opacity: 0.6;
}
.ba-empty {
  color: var(--tx-text-3);
  font-size: 12px;
}
.ba-groups {
  display: flex;
  flex-direction: column;
  gap: 8px;
  max-height: 220px;
  overflow-y: auto;
}
.ba-group-head {
  display: flex;
  align-items: center;
  gap: 6px;
  margin-bottom: 4px;
}
.ba-group-name {
  font-size: 12px;
  font-weight: 550;
  color: var(--tx-text-2);
}
.ba-group-count {
  font-size: 11px;
  color: var(--tx-text-3);
}
.ba-hosts {
  display: grid;
  grid-template-columns: repeat(auto-fill, minmax(200px, 1fr));
  gap: 4px 8px;
  padding-left: 22px;
}
.ba-host-chip {
  display: flex;
  align-items: center;
  gap: 5px;
  min-width: 0;
  padding: 3px 6px;
  border: 1px solid transparent;
  border-radius: var(--tx-radius-xs);
  cursor: pointer;
  font-size: 12px;
  color: var(--tx-text-2);
}
.ba-host-chip:hover {
  background: var(--tx-hover);
}
.ba-host-chip.selected {
  border-color: color-mix(in srgb, var(--tx-accent) 45%, transparent);
  background: var(--tx-accent-soft);
  color: var(--tx-text);
}
.ba-host-chip.disabled {
  cursor: default;
  opacity: 0.7;
}
.ba-host-chip input {
  accent-color: var(--tx-accent);
  margin: 0;
  flex-shrink: 0;
}
.ba-dot {
  width: 6px;
  height: 6px;
  border-radius: 50%;
  background: var(--tx-text-3);
  opacity: 0.55;
  flex-shrink: 0;
}
.ba-dot.online {
  background: var(--tx-accent);
  opacity: 1;
}
.ba-host-name {
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.ba-host-addr {
  margin-left: auto;
  font-size: 10px;
  color: var(--tx-text-3);
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.ba-task-row {
  display: flex;
  gap: 6px;
}
.ba-input {
  flex: 1;
  min-width: 0;
  height: 30px;
  padding: 0 8px;
  border: 1px solid var(--tx-border);
  border-radius: var(--tx-radius-xs);
  background: var(--tx-bg);
  color: var(--tx-text);
  font-size: 12px;
  outline: none;
}
.ba-input:focus {
  border-color: var(--tx-accent);
}
.ba-input:disabled {
  opacity: 0.6;
}
.ba-btn {
  height: 30px;
  padding: 0 12px;
  border: 1px solid var(--tx-border);
  border-radius: var(--tx-radius-xs);
  background: transparent;
  color: var(--tx-text-2);
  font-size: 12px;
  cursor: pointer;
  flex-shrink: 0;
  transition:
    background 0.15s,
    color 0.15s;
}
.ba-btn.sm {
  height: 22px;
  padding: 0 8px;
  font-size: 11px;
}
.ba-btn:hover:not(:disabled) {
  background: var(--tx-hover);
  color: var(--tx-text);
}
.ba-btn.primary {
  background: var(--tx-accent);
  border-color: transparent;
  color: var(--tx-on-accent);
}
.ba-btn.primary:hover:not(:disabled) {
  background: var(--tx-accent-hover);
  color: var(--tx-on-accent);
}
.ba-btn.ghost {
  background: transparent;
}
.ba-btn.danger {
  background: var(--tx-danger-soft);
  border-color: transparent;
  color: var(--tx-danger);
}
.ba-btn.danger:hover:not(:disabled) {
  background: var(--tx-danger);
  color: #fff;
}
.ba-btn:disabled {
  opacity: 0.45;
  cursor: default;
}
.ba-hint {
  color: var(--tx-text-3);
  font-size: 12px;
}
.ba-banner {
  padding: 6px 8px;
  border-radius: var(--tx-radius-xs);
  font-size: 12px;
  border: 1px solid var(--tx-border);
  color: var(--tx-text-2);
  word-break: break-word;
}
.ba-banner.error {
  border-color: color-mix(in srgb, var(--tx-danger) 40%, transparent);
  background: var(--tx-danger-soft);
  color: var(--tx-danger);
}
.ba-banner.muted {
  color: var(--tx-text-3);
}
.ba-banner.success {
  border-color: color-mix(in srgb, var(--tx-success) 40%, transparent);
  color: var(--tx-success);
}
.ba-banner.warn {
  border-color: color-mix(in srgb, var(--tx-warning) 40%, transparent);
  color: var(--tx-warning);
}
.ba-plan-head {
  display: flex;
  align-items: center;
  gap: 8px;
  flex-wrap: wrap;
}
.ba-plan-summary {
  color: var(--tx-text);
  word-break: break-word;
}
.ba-steps {
  margin: 0;
  padding: 0;
  list-style: none;
  display: flex;
  flex-direction: column;
  gap: 6px;
}
.ba-step {
  display: flex;
  gap: 7px;
  align-items: flex-start;
}
.ba-step-index {
  flex-shrink: 0;
  width: 16px;
  color: var(--tx-text-3);
  font-size: 12px;
  line-height: 20px;
}
.ba-step-body {
  flex: 1;
  min-width: 0;
  display: flex;
  flex-direction: column;
  gap: 2px;
}
.ba-step-line {
  display: flex;
  align-items: center;
  gap: 6px;
  flex-wrap: wrap;
}
.ba-cmd {
  font-family: var(--tx-font-mono, 'SFMono-Regular', Consolas, monospace);
  font-size: 12px;
  color: var(--tx-text);
  background: var(--tx-bg);
  border: 1px solid var(--tx-border);
  border-radius: 4px;
  padding: 1px 5px;
  word-break: break-all;
}
.ba-badge {
  flex-shrink: 0;
  font-size: 10px;
  padding: 1px 5px;
  border-radius: 4px;
  border: 1px solid var(--tx-border);
  color: var(--tx-text-3);
}
.ba-badge.risk-high {
  color: var(--tx-danger);
  border-color: color-mix(in srgb, var(--tx-danger) 45%, transparent);
  background: var(--tx-danger-soft);
}
.ba-badge.risk-medium {
  color: var(--tx-warning);
  border-color: color-mix(in srgb, var(--tx-warning) 45%, transparent);
}
.ba-badge.verdict-confirm {
  color: var(--tx-warning);
}
.ba-badge.verdict-reject {
  color: var(--tx-danger);
}
.ba-step-purpose {
  color: var(--tx-text-2);
  font-size: 12px;
  word-break: break-word;
}
.ba-step-reason {
  color: var(--tx-warning);
  font-size: 11px;
  word-break: break-word;
}
.ba-warn {
  border: 1px solid color-mix(in srgb, var(--tx-danger) 40%, transparent);
  background: var(--tx-danger-soft);
  border-radius: var(--tx-radius-xs);
  padding: 6px 8px;
  display: flex;
  flex-direction: column;
  gap: 4px;
}
.ba-warn-text {
  color: var(--tx-danger);
  font-size: 12px;
}
.ba-ack {
  display: flex;
  align-items: center;
  gap: 6px;
  font-size: 12px;
  color: var(--tx-text);
  cursor: pointer;
}
.ba-ack input {
  accent-color: var(--tx-danger);
  margin: 0;
}
.ba-actions {
  display: flex;
  gap: 6px;
}
.ba-table-wrap {
  overflow-x: auto;
  border: 1px solid var(--tx-border);
  border-radius: var(--tx-radius-xs);
  background: var(--tx-bg);
}
.ba-table {
  width: 100%;
  border-collapse: collapse;
  font-size: 12px;
}
.ba-table th {
  text-align: left;
  font-weight: 550;
  color: var(--tx-text-3);
  padding: 6px 8px;
  border-bottom: 1px solid var(--tx-border);
  vertical-align: top;
  white-space: nowrap;
}
.ba-table td {
  padding: 6px 8px;
  border-bottom: 1px solid var(--tx-border);
  vertical-align: top;
}
.ba-row:last-child td {
  border-bottom: none;
}
.col-host {
  min-width: 120px;
}
.col-status {
  min-width: 72px;
}
.col-duration {
  min-width: 64px;
  white-space: nowrap;
  color: var(--tx-text-2);
}
.col-step {
  min-width: 96px;
}
.col-action {
  width: 1%;
  white-space: nowrap;
}
.ba-th-cmd {
  color: var(--tx-text-2);
  font-weight: 500;
  white-space: normal;
  word-break: break-word;
}
.ba-th-code {
  display: block;
  margin-top: 2px;
  font-family: var(--tx-font-mono, 'SFMono-Regular', Consolas, monospace);
  font-size: 10px;
  color: var(--tx-text-3);
  white-space: normal;
  word-break: break-all;
}
.ba-host-cell {
  color: var(--tx-text);
  font-weight: 550;
  word-break: break-word;
}
.ba-host-sub {
  color: var(--tx-text-3);
  font-size: 10px;
  word-break: break-all;
}
.ba-status {
  font-size: 11px;
  color: var(--tx-text-3);
}
.ba-status.st-running {
  color: var(--tx-accent);
}
.ba-status.st-ok {
  color: var(--tx-success);
}
.ba-status.st-failed {
  color: var(--tx-danger);
}
.ba-status.st-cancelled {
  color: var(--tx-warning);
}
.ba-host-error {
  margin-top: 2px;
  color: var(--tx-danger);
  font-size: 10px;
  word-break: break-word;
}
.ba-step-cell {
  display: inline-flex;
  flex-direction: column;
  align-items: flex-start;
  gap: 1px;
  border: 1px solid var(--tx-border);
  border-radius: var(--tx-radius-xs);
  background: transparent;
  padding: 2px 6px;
  font-size: 11px;
  color: var(--tx-text-2);
  cursor: pointer;
}
.ba-step-cell:hover,
.ba-step-cell.active {
  border-color: var(--tx-accent);
}
.ba-step-cell.st-ok {
  color: var(--tx-success);
}
.ba-step-cell.st-failed {
  color: var(--tx-danger);
  border-color: color-mix(in srgb, var(--tx-danger) 40%, transparent);
}
.ba-exit {
  font-size: 10px;
  color: var(--tx-text-3);
}
.ba-step-wait {
  color: var(--tx-text-3);
  font-size: 11px;
}
.ba-expand-row td {
  background: var(--tx-fill);
}
.ba-expand-head {
  display: flex;
  align-items: center;
  gap: 8px;
  flex-wrap: wrap;
  margin-bottom: 4px;
}
.ba-expand-err {
  color: var(--tx-danger);
  font-size: 11px;
  word-break: break-word;
}
.ba-expand-time {
  margin-left: auto;
  color: var(--tx-text-3);
  font-size: 10px;
}
.ba-output {
  margin: 0;
  padding: 6px;
  max-height: 160px;
  overflow: auto;
  background: var(--tx-bg);
  border: 1px solid var(--tx-border);
  border-radius: var(--tx-radius-xs);
  color: var(--tx-text-2);
  font-size: 11px;
  white-space: pre-wrap;
  word-break: break-all;
}
.ba-output-empty {
  color: var(--tx-text-3);
  font-size: 11px;
}
</style>
