<script setup lang="ts">
import { computed, nextTick, onUnmounted, ref, watch } from 'vue'
import { SftpAiEvent, SftpAiPlanStep, SftpAiStepInfo, SftpAiStepStatus } from '@shared/types'
import { t } from '../i18n'

const props = defineProps<{ connectionId: string; cwd: string }>()
const emit = defineEmits<{ close: [] }>()

type Phase = 'idle' | 'planning' | 'plan' | 'executing' | 'done'

const instruction = ref('')
const taskText = ref('')
const phase = ref<Phase>('idle')
const requestId = ref<string | null>(null)
const planStream = ref('')
const plan = ref<{ summary: string; steps: SftpAiPlanStep[] } | null>(null)
const planAwaiting = ref(false)
const steps = ref<SftpAiStepInfo[]>([])
const summaryText = ref('')
const errorText = ref('')
const cancelled = ref(false)
const timelineRef = ref<HTMLElement>()

const busy = computed(
  () => phase.value === 'planning' || phase.value === 'executing' || planAwaiting.value
)

const STATUS_KEYS: Record<SftpAiStepStatus, string> = {
  pending: 'sftpAi.stepPending',
  running: 'sftpAi.stepRunning',
  ok: 'sftpAi.stepOk',
  failed: 'sftpAi.stepFailed',
  rejected: 'sftpAi.stepRejected'
}

function statusText(status: SftpAiStepStatus): string {
  return t(STATUS_KEYS[status])
}

function scrollTimeline(): void {
  void nextTick(() => {
    const el = timelineRef.value
    if (el) el.scrollTop = el.scrollHeight
  })
}

function onEvent(ev: SftpAiEvent): void {
  if (!requestId.value || ev.requestId !== requestId.value) return
  switch (ev.type) {
    case 'delta':
      if (phase.value === 'planning') planStream.value += ev.delta
      else summaryText.value += ev.delta
      break
    case 'plan':
      plan.value = { summary: ev.summary, steps: ev.steps }
      planStream.value = ''
      planAwaiting.value = true
      phase.value = 'plan'
      break
    case 'step': {
      const info: SftpAiStepInfo = {
        callId: ev.callId,
        tool: ev.tool,
        label: ev.label,
        purpose: ev.purpose,
        status: ev.status,
        requiresApproval: ev.requiresApproval,
        reason: ev.reason,
        risk: ev.risk,
        detail: ev.detail,
        output: ev.output
      }
      const index = steps.value.findIndex((s) => s.callId === ev.callId)
      if (index >= 0) steps.value.splice(index, 1, info)
      else steps.value.push(info)
      break
    }
    case 'done':
      planAwaiting.value = false
      phase.value = 'done'
      cancelled.value = ev.cancelled === true
      errorText.value = ev.error ?? ''
      break
  }
  scrollTimeline()
}

const unsubscribe = window.api.onSftpAiEvent(onEvent)

function resetTask(): void {
  planStream.value = ''
  plan.value = null
  planAwaiting.value = false
  steps.value = []
  summaryText.value = ''
  errorText.value = ''
  cancelled.value = false
}

function errorTextOf(err: unknown): string {
  const raw = err instanceof Error ? err.message : String(err)
  return raw.replace(/^Error invoking remote method '[^']+': (Error: )?/, '')
}

async function startTask(): Promise<void> {
  const text = instruction.value.trim()
  if (!text || busy.value) return
  resetTask()
  taskText.value = text
  const id = `sftp-ai-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`
  requestId.value = id
  phase.value = 'planning'
  scrollTimeline()
  try {
    await window.api.sftpAiStart({
      requestId: id,
      connectionId: props.connectionId,
      cwd: props.cwd,
      text
    })
  } catch (err) {
    phase.value = 'done'
    errorText.value = t('sftpAi.startFailed', { err: errorTextOf(err) })
  }
}

function approvePlan(approved: boolean): void {
  if (!requestId.value || !planAwaiting.value) return
  planAwaiting.value = false
  if (approved) phase.value = 'executing'
  window.api.sftpAiApprove(requestId.value, 'plan', approved)
}

function approveStep(callId: string, approved: boolean): void {
  if (!requestId.value) return
  window.api.sftpAiApprove(requestId.value, callId, approved)
}

function stopTask(): void {
  if (requestId.value && phase.value !== 'done') window.api.sftpAiCancel(requestId.value)
}

function closeBar(): void {
  stopTask()
  resetTask()
  requestId.value = null
  phase.value = 'idle'
  instruction.value = ''
  taskText.value = ''
  emit('close')
}

watch(
  () => props.connectionId,
  () => {
    stopTask()
    resetTask()
    requestId.value = null
    phase.value = 'idle'
    instruction.value = ''
    taskText.value = ''
  }
)

onUnmounted(() => {
  stopTask()
  unsubscribe()
})
</script>

<template>
  <div class="sftp-ai-bar" @click.stop>
    <div class="ai-input-row">
      <svg
        class="ai-spark"
        width="15"
        height="15"
        viewBox="0 0 16 16"
        fill="currentColor"
        aria-hidden="true"
      >
        <path d="M8 1.5l1.5 4.9L14.5 8l-5 1.6L8 14.5 6.5 9.6 1.5 8l5-1.6z" />
      </svg>
      <input
        v-model="instruction"
        class="ai-input"
        type="text"
        :placeholder="t('sftpAi.placeholder')"
        :disabled="busy"
        @keyup.enter="startTask"
      />
      <button v-if="busy" class="ai-btn danger" :title="t('sftpAi.stop')" @click="stopTask">
        {{ t('sftpAi.stop') }}
      </button>
      <button
        v-else
        class="ai-btn primary"
        :disabled="!instruction.trim()"
        :title="t('sftpAi.send')"
        @click="startTask"
      >
        {{ t('sftpAi.send') }}
      </button>
      <button class="ai-close" :title="t('sftpAi.close')" @click="closeBar">×</button>
    </div>

    <div v-if="phase !== 'idle'" ref="timelineRef" class="ai-timeline">
      <div class="ai-user-msg">{{ taskText }}</div>

      <div v-if="phase === 'planning'" class="ai-hint">
        <template v-if="planStream">{{ planStream }}</template>
        <template v-else>{{ t('sftpAi.planning') }}</template>
      </div>

      <div v-if="plan" class="ai-plan">
        <div class="ai-plan-head">
          <span class="ai-plan-title">{{ t('sftpAi.planTitle') }}</span>
          <span class="ai-plan-summary">{{ plan.summary }}</span>
        </div>
        <ol class="ai-plan-steps">
          <li v-for="(step, index) in plan.steps" :key="index">
            <span class="ai-plan-index">{{ index + 1 }}</span>
            <span class="ai-plan-purpose">{{ step.purpose || step.tool }}</span>
            <code class="ai-plan-tool">{{ step.tool }}</code>
          </li>
        </ol>
        <div v-if="planAwaiting" class="ai-actions">
          <button class="ai-btn primary" @click="approvePlan(true)">
            {{ t('sftpAi.execute') }}
          </button>
          <button class="ai-btn ghost" @click="approvePlan(false)">
            {{ t('sftpAi.discard') }}
          </button>
        </div>
      </div>

      <div v-for="step in steps" :key="step.callId" class="ai-step" :class="`st-${step.status}`">
        <span class="ai-dot" />
        <div class="ai-step-body">
          <div class="ai-step-line">
            <span class="ai-step-label">{{ step.label }}</span>
            <span class="ai-step-status">{{ statusText(step.status) }}</span>
          </div>
          <div v-if="step.purpose" class="ai-step-purpose">{{ step.purpose }}</div>
          <div v-if="step.reason" class="ai-step-reason">{{ step.reason }}</div>
          <div v-if="step.detail" class="ai-step-detail">{{ step.detail }}</div>
          <pre v-if="step.output" class="ai-step-output">{{ step.output }}</pre>
          <div v-if="step.requiresApproval && step.status === 'pending'" class="ai-actions">
            <button class="ai-btn primary sm" @click="approveStep(step.callId, true)">
              {{ t('sftpAi.approve') }}
            </button>
            <button class="ai-btn ghost sm" @click="approveStep(step.callId, false)">
              {{ t('sftpAi.reject') }}
            </button>
          </div>
        </div>
      </div>

      <div v-if="summaryText" class="ai-summary">
        <div class="ai-summary-title">{{ t('sftpAi.summary') }}</div>
        <div class="ai-summary-text">{{ summaryText }}</div>
      </div>

      <div
        v-if="phase === 'done'"
        class="ai-done"
        :class="{ error: !!errorText, muted: !errorText }"
      >
        {{
          errorText
            ? `${t('sftpAi.failedTitle')}：${errorText}`
            : cancelled
              ? t('sftpAi.cancelled')
              : t('sftpAi.done')
        }}
      </div>
    </div>
  </div>
</template>

<style scoped>
.sftp-ai-bar {
  display: flex;
  flex-direction: column;
  border-bottom: 1px solid var(--tx-border);
  background: var(--tx-bg);
  flex-shrink: 0;
}
.ai-input-row {
  display: flex;
  align-items: center;
  gap: 6px;
  padding: 6px 8px;
}
.ai-spark {
  color: var(--tx-accent);
  flex-shrink: 0;
}
.ai-input {
  flex: 1;
  min-width: 0;
  height: 26px;
  padding: 0 8px;
  border: 1px solid var(--tx-border);
  border-radius: var(--tx-radius-xs);
  background: var(--tx-fill);
  color: var(--tx-text);
  font-size: 12px;
  outline: none;
}
.ai-input:focus {
  border-color: var(--tx-accent);
}
.ai-input:disabled {
  opacity: 0.6;
}
.ai-btn {
  height: 26px;
  padding: 0 10px;
  border: 1px solid transparent;
  border-radius: var(--tx-radius-xs);
  font-size: 12px;
  cursor: pointer;
  flex-shrink: 0;
  transition:
    background 0.15s,
    color 0.15s;
}
.ai-btn.sm {
  height: 22px;
  padding: 0 8px;
  font-size: 11px;
}
.ai-btn.primary {
  background: var(--tx-accent);
  color: var(--tx-on-accent);
}
.ai-btn.primary:hover {
  background: var(--tx-accent-hover);
}
.ai-btn.primary:disabled {
  opacity: 0.5;
  cursor: default;
}
.ai-btn.ghost {
  background: transparent;
  border-color: var(--tx-border);
  color: var(--tx-text-2);
}
.ai-btn.ghost:hover {
  background: var(--tx-hover);
  color: var(--tx-text);
}
.ai-btn.danger {
  background: var(--tx-danger-soft);
  color: var(--tx-danger);
}
.ai-btn.danger:hover {
  background: var(--tx-danger);
  color: #fff;
}
.ai-close {
  width: 24px;
  height: 24px;
  border: none;
  background: transparent;
  color: var(--tx-text-3);
  font-size: 16px;
  line-height: 1;
  border-radius: var(--tx-radius-xs);
  cursor: pointer;
  flex-shrink: 0;
}
.ai-close:hover {
  background: var(--tx-hover);
  color: var(--tx-text);
}

.ai-timeline {
  max-height: 260px;
  overflow-y: auto;
  padding: 0 8px 8px;
  display: flex;
  flex-direction: column;
  gap: 6px;
  font-size: 12px;
}
.ai-user-msg {
  align-self: flex-end;
  max-width: 85%;
  padding: 4px 8px;
  border-radius: var(--tx-radius-sm);
  background: var(--tx-accent-soft);
  color: var(--tx-text);
  white-space: pre-wrap;
  word-break: break-word;
}
.ai-hint {
  color: var(--tx-text-3);
  white-space: pre-wrap;
  word-break: break-word;
  max-height: 80px;
  overflow: hidden;
}
.ai-plan {
  border: 1px solid var(--tx-border);
  border-radius: var(--tx-radius-sm);
  padding: 8px;
  display: flex;
  flex-direction: column;
  gap: 6px;
  background: var(--tx-fill);
}
.ai-plan-head {
  display: flex;
  align-items: baseline;
  gap: 8px;
}
.ai-plan-title {
  font-weight: 600;
  color: var(--tx-accent);
  flex-shrink: 0;
}
.ai-plan-summary {
  color: var(--tx-text);
  word-break: break-word;
}
.ai-plan-steps {
  margin: 0;
  padding: 0;
  list-style: none;
  display: flex;
  flex-direction: column;
  gap: 3px;
}
.ai-plan-steps li {
  display: flex;
  align-items: baseline;
  gap: 6px;
  color: var(--tx-text-2);
}
.ai-plan-index {
  flex-shrink: 0;
  width: 16px;
  color: var(--tx-text-3);
}
.ai-plan-purpose {
  flex: 1;
  min-width: 0;
  word-break: break-word;
}
.ai-plan-tool {
  flex-shrink: 0;
  font-size: 11px;
  color: var(--tx-text-3);
}
.ai-actions {
  display: flex;
  gap: 6px;
}
.ai-step {
  display: flex;
  gap: 6px;
  align-items: flex-start;
}
.ai-dot {
  flex-shrink: 0;
  width: 7px;
  height: 7px;
  margin-top: 5px;
  border-radius: 50%;
  background: var(--tx-text-3);
}
.ai-step.st-running .ai-dot {
  background: var(--tx-accent);
  animation: ai-pulse 1.2s ease-in-out infinite;
}
.ai-step.st-ok .ai-dot {
  background: var(--tx-success);
}
.ai-step.st-failed .ai-dot {
  background: var(--tx-danger);
}
.ai-step.st-rejected .ai-dot {
  background: var(--tx-warning);
}
@keyframes ai-pulse {
  0%,
  100% {
    opacity: 1;
  }
  50% {
    opacity: 0.35;
  }
}
.ai-step-body {
  flex: 1;
  min-width: 0;
  display: flex;
  flex-direction: column;
  gap: 2px;
}
.ai-step-line {
  display: flex;
  align-items: baseline;
  gap: 8px;
}
.ai-step-label {
  flex: 1;
  min-width: 0;
  color: var(--tx-text);
  word-break: break-all;
}
.ai-step-status {
  flex-shrink: 0;
  color: var(--tx-text-3);
  font-size: 11px;
}
.ai-step.st-failed .ai-step-status {
  color: var(--tx-danger);
}
.ai-step.st-ok .ai-step-status {
  color: var(--tx-success);
}
.ai-step-purpose,
.ai-step-detail {
  color: var(--tx-text-3);
  word-break: break-word;
}
.ai-step-reason {
  color: var(--tx-warning);
  word-break: break-word;
}
.ai-step-output {
  margin: 2px 0 0;
  padding: 4px 6px;
  max-height: 90px;
  overflow: auto;
  background: var(--tx-fill);
  border: 1px solid var(--tx-border);
  border-radius: var(--tx-radius-xs);
  color: var(--tx-text-2);
  font-size: 11px;
  white-space: pre-wrap;
  word-break: break-all;
}
.ai-summary {
  border-top: 1px dashed var(--tx-border);
  padding-top: 6px;
  display: flex;
  flex-direction: column;
  gap: 2px;
}
.ai-summary-title {
  color: var(--tx-text-3);
  font-size: 11px;
}
.ai-summary-text {
  color: var(--tx-text);
  white-space: pre-wrap;
  word-break: break-word;
}
.ai-done {
  color: var(--tx-success);
  font-size: 11px;
}
.ai-done.muted {
  color: var(--tx-text-3);
}
.ai-done.error {
  color: var(--tx-danger);
}
</style>
