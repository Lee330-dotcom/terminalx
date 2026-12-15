<script setup lang="ts">
import { computed, nextTick, onUnmounted, ref, watch } from 'vue'
import { ElMessage, ElMessageBox } from 'element-plus'
import { useMcpActivityStore } from '../stores/mcpActivity'
import { t } from '../i18n'

const emit = defineEmits<{ 'open-settings': [] }>()

const store = useMcpActivityStore()

const now = ref(Date.now())
let tickTimer: ReturnType<typeof setInterval> | null = null

watch(
  () => [store.visible, store.runningCount] as const,
  ([visible, count]) => {
    if (tickTimer) {
      clearInterval(tickTimer)
      tickTimer = null
    }
    if (visible && count > 0) {
      tickTimer = setInterval(() => {
        now.value = Date.now()
      }, 1000)
    }
  },
  { immediate: true }
)

onUnmounted(() => {
  if (tickTimer) clearInterval(tickTimer)
})

function elapsedText(startedAt: number): string {
  const seconds = Math.max(0, Math.floor((now.value - startedAt) / 1000))
  return t('mcpActivity.elapsed', { s: seconds })
}

function formatTime(ts: number): string {
  return new Date(ts).toLocaleString()
}

const decisionLabel: Record<string, () => string> = {
  auto: () => t('mcpActivity.decisionAuto'),
  approved: () => t('mcpActivity.decisionApproved'),
  rejected: () => t('mcpActivity.decisionRejected'),
  denied: () => t('mcpActivity.decisionDenied')
}

const decisionTagType: Record<string, 'success' | 'primary' | 'warning' | 'danger'> = {
  auto: 'success',
  approved: 'primary',
  rejected: 'warning',
  denied: 'danger'
}

// ---- 输出尾自动贴底：用户上翻时不打扰，回到底部后恢复跟随 ----
const outRefs = new Map<string, HTMLElement>()
const stick = new Map<string, boolean>()

function setOutRef(id: string, el: unknown): void {
  if (el instanceof HTMLElement) outRefs.set(id, el)
  else outRefs.delete(id)
}

function onOutScroll(id: string, ev: Event): void {
  const el = ev.target as HTMLElement
  stick.set(id, el.scrollTop + el.clientHeight >= el.scrollHeight - 30)
}

const outputSignature = computed(() =>
  store.running.map((r) => `${r.executionId}:${r.outputTail.length}`).join('|')
)

watch(outputSignature, async () => {
  await nextTick()
  for (const run of store.running) {
    const el = outRefs.get(run.executionId)
    if (!el) continue
    if (stick.get(run.executionId) === false) continue
    el.scrollTop = el.scrollHeight
  }
})

function close(): void {
  store.close()
}

function goSettings(): void {
  store.close()
  emit('open-settings')
}

async function clearAudit(): Promise<void> {
  try {
    await ElMessageBox.confirm(t('mcpActivity.clearConfirm'), t('mcpActivity.clear'), {
      confirmButtonText: t('mcpActivity.clear'),
      cancelButtonText: t('common.cancel'),
      type: 'warning'
    })
  } catch {
    return
  }
  await store.clearAudit()
  ElMessage.success(t('mcpActivity.cleared'))
}

function clientAuditDecisionLabel(decision: 'approved' | 'rejected'): string {
  return decision === 'approved'
    ? t('mcpActivity.decisionApproved')
    : t('mcpActivity.decisionRejected')
}

function clientAuditResultLabel(entry: { decision: 'approved' | 'rejected'; ok: boolean }): string {
  if (entry.decision === 'rejected') return t('mcpActivity.resultSkipped')
  return entry.ok ? t('mcpActivity.resultOk') : t('mcpActivity.resultFailed')
}

async function clearClientAudit(): Promise<void> {
  try {
    await ElMessageBox.confirm(t('mcpActivity.clearClientConfirm'), t('mcpActivity.clear'), {
      confirmButtonText: t('mcpActivity.clear'),
      cancelButtonText: t('common.cancel'),
      type: 'warning'
    })
  } catch {
    return
  }
  await store.clearClientAudit()
  ElMessage.success(t('mcpActivity.cleared'))
}

async function onDrawerOpen(): Promise<void> {
  if (!store.visible) await store.open()
}
</script>

<template>
  <el-drawer
    :model-value="store.visible"
    :with-header="false"
    size="560px"
    direction="rtl"
    class="mcp-activity-drawer"
    @update:model-value="(v: boolean) => !v && close()"
    @open="onDrawerOpen"
  >
    <div class="mcp-panel">
      <header class="panel-head">
        <div>
          <h3 class="panel-title">{{ t('mcpActivity.title') }}</h3>
          <p class="panel-sub">{{ t('mcpActivity.subtitle') }}</p>
        </div>
        <button
          class="panel-close"
          :aria-label="t('common.cancel')"
          :title="t('common.close')"
          @click="close"
        >
          ×
        </button>
      </header>

      <div v-if="!store.mcpEnabled" class="offline-box">
        <p>{{ t('mcpActivity.offline') }}</p>
        <el-button size="small" type="primary" @click="goSettings">
          {{ t('mcpActivity.goSettings') }}
        </el-button>
      </div>

      <template v-else>
        <section class="panel-section">
          <div class="section-head">
            <span class="section-title">{{ t('mcpActivity.running') }}</span>
            <span class="section-count">{{ store.runningCount }}</span>
          </div>
          <p v-if="!store.runningCount" class="empty-hint">
            {{ t('mcpActivity.emptyRunning') }}
          </p>
          <div v-for="run in store.running" :key="run.executionId" class="run-card">
            <div class="run-head">
              <span class="run-host">{{ run.connectionName }}</span>
              <span class="run-elapsed">{{ elapsedText(run.startedAt) }}</span>
            </div>
            <div class="run-caller">{{ t('mcpActivity.caller') }}: {{ run.caller }}</div>
            <code class="run-command">{{ run.command }}</code>
            <pre
              :ref="(el) => setOutRef(run.executionId, el)"
              class="run-output"
              @scroll="onOutScroll(run.executionId, $event)"
              >{{ run.outputTail || t('mcpActivity.noOutput') }}</pre>
          </div>
        </section>

        <section class="panel-section">
          <div class="section-head">
            <span class="section-title">{{ t('mcpActivity.audit') }}</span>
            <el-button
              v-if="store.audit.length"
              text
              size="small"
              type="danger"
              @click="clearAudit"
            >
              {{ t('mcpActivity.clear') }}
            </el-button>
          </div>
          <p v-if="!store.audit.length" class="empty-hint">{{ t('mcpActivity.emptyAudit') }}</p>
          <div v-for="entry in store.audit" :key="entry.id" class="audit-row">
            <div class="audit-top">
              <span class="audit-time">{{ formatTime(entry.timestamp) }}</span>
              <el-tag size="small" :type="decisionTagType[entry.decision]">
                {{ decisionLabel[entry.decision]() }}
              </el-tag>
            </div>
            <div class="audit-host">{{ entry.connectionName }} · {{ entry.host }}</div>
            <code class="audit-command">{{ entry.command }}</code>
            <div class="audit-meta">
              <span>{{ entry.caller }}</span>
              <span>{{ t('mcpActivity.exit', { code: entry.exitCode ?? '-' }) }}</span>
              <span>{{ t('mcpActivity.duration', { ms: entry.durationMs }) }}</span>
            </div>
            <div class="audit-summary">{{ entry.summary }}</div>
          </div>
        </section>
      </template>

      <section class="panel-section">
        <div class="section-head">
          <span class="section-title">{{ t('mcpActivity.clientAudit') }}</span>
          <el-button
            v-if="store.clientAudit.length"
            text
            size="small"
            type="danger"
            @click="clearClientAudit"
          >
            {{ t('mcpActivity.clear') }}
          </el-button>
        </div>
        <p v-if="!store.clientAudit.length" class="empty-hint">
          {{ t('mcpActivity.emptyClientAudit') }}
        </p>
        <div v-for="entry in store.clientAudit" :key="entry.id" class="audit-row">
          <div class="audit-top">
            <span class="audit-time">{{ formatTime(entry.timestamp) }}</span>
            <el-tag size="small" :type="entry.decision === 'approved' ? 'primary' : 'warning'">
              {{ clientAuditDecisionLabel(entry.decision) }}
            </el-tag>
          </div>
          <div class="audit-host">{{ entry.serverName }} · {{ entry.toolName }}</div>
          <code class="audit-command">{{ entry.args }}</code>
          <div class="audit-meta">
            <span>{{ clientAuditResultLabel(entry) }}</span>
            <span>{{ t('mcpActivity.duration', { ms: entry.durationMs }) }}</span>
          </div>
          <div v-if="entry.summary" class="audit-summary">{{ entry.summary }}</div>
        </div>
      </section>
    </div>
  </el-drawer>
</template>

<style scoped>
.mcp-panel {
  display: flex;
  flex-direction: column;
  gap: 18px;
  height: 100%;
  overflow-y: auto;
  padding: 4px 2px;
}

.panel-head {
  display: flex;
  align-items: flex-start;
  justify-content: space-between;
  gap: 12px;
}

.panel-title {
  font-size: 17px;
  font-weight: 650;
}

.panel-sub {
  margin-top: 4px;
  font-size: 12px;
  color: var(--tx-text-secondary);
}

.panel-close {
  border: none;
  background: transparent;
  color: var(--tx-text-secondary);
  font-size: 20px;
  line-height: 1;
  cursor: pointer;
  padding: 2px 6px;
  border-radius: 6px;
}

.panel-close:hover {
  background: var(--tx-hover, rgba(127, 127, 127, 0.12));
  color: var(--tx-text);
}

.offline-box {
  display: flex;
  flex-direction: column;
  align-items: flex-start;
  gap: 10px;
  border: 1px dashed var(--tx-border);
  border-radius: 12px;
  padding: 18px;
  font-size: 13px;
  color: var(--tx-text-secondary);
}

.panel-section {
  display: flex;
  flex-direction: column;
  gap: 10px;
}

.section-head {
  display: flex;
  align-items: center;
  gap: 8px;
}

.section-title {
  font-size: 13px;
  font-weight: 650;
  color: var(--tx-text-secondary);
  letter-spacing: 0.4px;
}

.section-count {
  min-width: 20px;
  text-align: center;
  border-radius: 999px;
  padding: 0 7px;
  font-size: 11px;
  line-height: 18px;
  background: color-mix(in srgb, var(--tx-accent) 18%, transparent);
  color: var(--tx-accent);
}

.empty-hint {
  font-size: 12px;
  color: var(--tx-text-secondary);
  padding: 10px 2px 2px;
}

.run-card {
  border: 1px solid color-mix(in srgb, var(--tx-accent) 26%, var(--tx-border));
  border-radius: 12px;
  padding: 12px 14px;
  background: color-mix(in srgb, var(--tx-accent) 6%, transparent);
  display: flex;
  flex-direction: column;
  gap: 8px;
}

.run-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
}

.run-host {
  font-weight: 650;
  font-size: 14px;
}

.run-elapsed {
  font-size: 11px;
  color: var(--tx-accent);
  background: color-mix(in srgb, var(--tx-accent) 14%, transparent);
  border-radius: 999px;
  padding: 1px 8px;
}

.run-caller {
  font-size: 11px;
  color: var(--tx-text-secondary);
}

.run-command,
.audit-command {
  display: block;
  font-family: var(--tx-mono, 'SF Mono', Menlo, Consolas, monospace);
  font-size: 12px;
  background: color-mix(in srgb, var(--tx-bg) 55%, transparent);
  border: 1px solid var(--tx-border);
  border-radius: 8px;
  padding: 7px 10px;
  white-space: pre-wrap;
  word-break: break-all;
}

.run-output {
  margin: 0;
  max-height: 160px;
  overflow-y: auto;
  font-family: var(--tx-mono, 'SF Mono', Menlo, Consolas, monospace);
  font-size: 11.5px;
  line-height: 1.5;
  color: var(--tx-text-secondary);
  background: color-mix(in srgb, var(--tx-bg) 70%, transparent);
  border: 1px solid var(--tx-border);
  border-radius: 8px;
  padding: 8px 10px;
  white-space: pre-wrap;
  word-break: break-all;
}

.audit-row {
  border: 1px solid var(--tx-border);
  border-radius: 10px;
  padding: 10px 12px;
  display: flex;
  flex-direction: column;
  gap: 6px;
}

.audit-top {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
}

.audit-time {
  font-size: 11px;
  color: var(--tx-text-secondary);
}

.audit-host {
  font-size: 12px;
  font-weight: 600;
}

.audit-meta {
  display: flex;
  gap: 12px;
  flex-wrap: wrap;
  font-size: 11px;
  color: var(--tx-text-secondary);
}

.audit-summary {
  font-size: 11.5px;
  color: var(--tx-text-secondary);
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
</style>
