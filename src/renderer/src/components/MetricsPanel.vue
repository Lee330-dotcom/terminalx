<script setup lang="ts">
import { computed, onUnmounted, watch } from 'vue'
import { Odometer } from '@element-plus/icons-vue'
import { useMetricsStore } from '../stores/metrics'
import MetricsChart from './MetricsChart.vue'
import { t } from '../i18n'

const props = withDefaults(
  defineProps<{ connectionId: string | null; connectionName?: string; width?: number }>(),
  { connectionName: '', width: 340 }
)
const emit = defineEmits<{ close: [] }>()

const store = useMetricsStore()

watch(
  () => props.connectionId,
  (id) => {
    if (id) void store.begin(id)
    else void store.end()
  },
  { immediate: true }
)

onUnmounted(() => {
  void store.end()
})

const intervalOptions = [2000, 5000, 10000, 30000]

const intervalModel = computed({
  get: () => store.intervalMs,
  set: (value: number) => {
    if (props.connectionId) void store.begin(props.connectionId, value)
  }
})

const latest = computed(() => store.samples[store.samples.length - 1] ?? null)

const cpuSeries = computed(() => store.samples.map((s) => s.cpuPercent))
const memSeries = computed(() =>
  store.samples.map((s) => (s.memTotalBytes > 0 ? (s.memUsedBytes / s.memTotalBytes) * 100 : 0))
)
const diskSeries = computed(() =>
  store.samples.map((s) => (s.diskTotalBytes > 0 ? (s.diskUsedBytes / s.diskTotalBytes) * 100 : 0))
)
const netRxSeries = computed(() => store.samples.map((s) => s.netRxBps))
const netTxSeries = computed(() => store.samples.map((s) => s.netTxBps))

function fmtBytes(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return '0 B'
  const units = ['B', 'KB', 'MB', 'GB', 'TB']
  let value = bytes
  let index = 0
  while (value >= 1024 && index < units.length - 1) {
    value /= 1024
    index += 1
  }
  return `${value >= 100 ? value.toFixed(0) : value.toFixed(1)} ${units[index]}`
}

const statusText = computed(() => {
  if (store.status === 'error') return t('metrics.statusError')
  if (store.status === 'running') return t('metrics.statusRunning')
  return t('metrics.statusStopped')
})

function retry(): void {
  if (props.connectionId) void store.begin(props.connectionId, store.intervalMs)
}
</script>

<template>
  <aside class="metrics-panel" :style="{ width: `${props.width}px` }">
    <header class="metrics-header">
      <div class="metrics-title">
        <el-icon><Odometer /></el-icon>
        <span>{{ t('metrics.title') }}</span>
      </div>
      <button
        class="panel-close"
        :aria-label="t('common.cancel')"
        :title="t('common.close')"
        @click="emit('close')"
      >
        ×
      </button>
    </header>

    <div class="metrics-toolbar">
      <span class="status-wrap">
        <span class="status-dot" :class="store.status" />
        <span class="status-text">{{ statusText }}</span>
      </span>
      <el-select v-model="intervalModel" size="small" class="interval-select">
        <el-option
          v-for="option in intervalOptions"
          :key="option"
          :value="option"
          :label="`${option / 1000}s`"
        />
      </el-select>
    </div>

    <div class="metrics-body">
      <div v-if="!props.connectionId" class="metrics-empty">{{ t('metrics.noSession') }}</div>

      <div v-else-if="store.status === 'error'" class="metrics-error">
        <p class="error-title">{{ t('metrics.errorTitle') }}</p>
        <p class="error-detail">{{ store.error || t('metrics.errorUnknown') }}</p>
        <el-button size="small" type="primary" @click="retry">{{ t('metrics.retry') }}</el-button>
      </div>

      <div v-else-if="!latest" class="metrics-empty">{{ t('metrics.waiting') }}</div>

      <template v-else>
        <p class="metrics-host">{{ props.connectionName }}</p>

        <section class="metric-card">
          <header class="metric-head">
            <span class="metric-label">{{ t('metrics.cpu') }}</span>
            <strong class="metric-value">{{ latest.cpuPercent.toFixed(1) }}%</strong>
          </header>
          <MetricsChart :series="[cpuSeries]" :max="100" />
        </section>

        <section class="metric-card">
          <header class="metric-head">
            <span class="metric-label">{{ t('metrics.mem') }}</span>
            <strong class="metric-value">
              {{ fmtBytes(latest.memUsedBytes) }}
              <span class="metric-total">/ {{ fmtBytes(latest.memTotalBytes) }}</span>
            </strong>
          </header>
          <MetricsChart :series="[memSeries]" :max="100" :colors="['var(--tx-info)']" />
        </section>

        <section class="metric-card">
          <header class="metric-head">
            <span class="metric-label">{{ t('metrics.disk') }}</span>
            <strong class="metric-value">
              {{ fmtBytes(latest.diskUsedBytes) }}
              <span class="metric-total">/ {{ fmtBytes(latest.diskTotalBytes) }}</span>
            </strong>
          </header>
          <MetricsChart :series="[diskSeries]" :max="100" :colors="['var(--tx-warning)']" />
        </section>

        <section class="metric-card">
          <header class="metric-head">
            <span class="metric-label">{{ t('metrics.network') }}</span>
            <span class="net-legend">
              <span class="net-item rx">
                {{ t('metrics.rx') }} {{ fmtBytes(latest.netRxBps) }}/s
              </span>
              <span class="net-item tx">
                {{ t('metrics.tx') }} {{ fmtBytes(latest.netTxBps) }}/s
              </span>
            </span>
          </header>
          <MetricsChart
            :series="[netRxSeries, netTxSeries]"
            :colors="['var(--tx-info)', 'var(--tx-accent)']"
          />
        </section>

        <p class="metrics-foot">{{ t('metrics.sampleCount', { n: store.samples.length }) }}</p>
      </template>
    </div>
  </aside>
</template>

<style scoped>
.metrics-panel {
  flex-shrink: 0;
  display: flex;
  flex-direction: column;
  border-left: 1px solid var(--tx-border);
  background: var(--tx-panel);
  height: 100%;
  overflow: hidden;
}

.metrics-header {
  display: flex;
  align-items: center;
  justify-content: space-between;
  padding: 12px 14px;
  border-bottom: 1px solid var(--tx-border);
  background: var(--tx-nav);
  flex-shrink: 0;
}

.metrics-title {
  display: flex;
  align-items: center;
  gap: 8px;
  font-size: 13px;
  font-weight: 650;
}

.panel-close {
  border: none;
  background: transparent;
  color: var(--tx-text-2);
  font-size: 20px;
  line-height: 1;
  cursor: pointer;
  padding: 2px 6px;
  border-radius: 6px;
}

.panel-close:hover {
  background: var(--tx-hover);
  color: var(--tx-text);
}

.metrics-toolbar {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 10px;
  padding: 10px 14px;
  border-bottom: 1px solid var(--tx-border);
  flex-shrink: 0;
}

.status-wrap {
  display: flex;
  align-items: center;
  gap: 7px;
  font-size: 12px;
  color: var(--tx-text-2);
}

.status-dot {
  width: 7px;
  height: 7px;
  border-radius: 50%;
  background: var(--tx-text-3);
}

.status-dot.running {
  background: var(--tx-accent);
}

.status-dot.error {
  background: var(--tx-danger);
}

.interval-select {
  width: 84px;
}

.metrics-body {
  flex: 1;
  overflow-y: auto;
  padding: 12px 14px 18px;
  display: flex;
  flex-direction: column;
  gap: 12px;
}

.metrics-empty {
  font-size: 12px;
  color: var(--tx-text-2);
  border: 1px dashed var(--tx-border);
  border-radius: 10px;
  padding: 18px 14px;
  line-height: 1.6;
}

.metrics-error {
  border: 1px solid color-mix(in srgb, var(--tx-danger) 40%, var(--tx-border));
  border-radius: 10px;
  padding: 14px;
  display: flex;
  flex-direction: column;
  align-items: flex-start;
  gap: 8px;
  background: color-mix(in srgb, var(--tx-danger) 7%, transparent);
}

.error-title {
  font-size: 13px;
  font-weight: 650;
  color: var(--tx-danger);
}

.error-detail {
  font-size: 12px;
  color: var(--tx-text-2);
  line-height: 1.6;
  word-break: break-all;
}

.metrics-host {
  font-size: 12px;
  font-weight: 600;
  color: var(--tx-text-2);
  padding: 0 2px;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.metric-card {
  border: 1px solid var(--tx-border);
  border-radius: 10px;
  padding: 10px 12px 8px;
  display: flex;
  flex-direction: column;
  gap: 6px;
}

.metric-head {
  display: flex;
  align-items: baseline;
  justify-content: space-between;
  gap: 8px;
}

.metric-label {
  font-size: 12px;
  color: var(--tx-text-2);
}

.metric-value {
  font-size: 14px;
  font-weight: 650;
  font-variant-numeric: tabular-nums;
}

.metric-total {
  font-size: 11px;
  font-weight: 400;
  color: var(--tx-text-3);
}

.net-legend {
  display: flex;
  gap: 10px;
  font-size: 11px;
  font-variant-numeric: tabular-nums;
}

.net-item.rx {
  color: var(--tx-info);
}

.net-item.tx {
  color: var(--tx-accent);
}

.metrics-foot {
  font-size: 11px;
  color: var(--tx-text-3);
  text-align: right;
  padding: 0 2px;
}
</style>
