<script setup lang="ts">
import { computed } from 'vue'
import { ZmodemState } from '../utils/zmodem'
import { t } from '../i18n'

const props = defineProps<{ state: ZmodemState }>()
defineEmits<{ accept: []; cancel: []; dismiss: [] }>()

const phase = computed(() => props.state.phase)
const pending = computed(() => phase.value === 'pending-send' || phase.value === 'pending-receive')
const transfering = computed(() => phase.value === 'sending' || phase.value === 'receiving')
const done = computed(() => phase.value === 'done')
const failed = computed(() => phase.value === 'error')

const title = computed(() => {
  switch (phase.value) {
    case 'pending-send':
      return t('zmodem.pendingSendTitle')
    case 'pending-receive':
      return t('zmodem.pendingReceiveTitle')
    case 'sending':
      return t('zmodem.sending')
    case 'receiving':
      return t('zmodem.receiving')
    case 'done':
      return t('zmodem.done')
    case 'canceled':
      return t('zmodem.canceled')
    default:
      return t('zmodem.failed')
  }
})

const hint = computed(() =>
  phase.value === 'pending-send'
    ? t('zmodem.pendingSendHint')
    : phase.value === 'pending-receive'
      ? t('zmodem.pendingReceiveHint')
      : ''
)

const progress = computed(() => props.state.progress)
const percent = computed(() => {
  const p = progress.value
  if (!p || !p.total) return 0
  return Math.min(100, Math.round((p.bytes / p.total) * 100))
})
const indeterminate = computed(() => !progress.value?.total)

function formatSize(size: number): string {
  if (size < 1024) return `${size} B`
  if (size < 1024 * 1024) return `${(size / 1024).toFixed(1)} KB`
  if (size < 1024 * 1024 * 1024) return `${(size / 1024 / 1024).toFixed(1)} MB`
  return `${(size / 1024 / 1024 / 1024).toFixed(2)} GB`
}

const bytesText = computed(() => {
  const p = progress.value
  if (!p) return ''
  return p.total ? `${formatSize(p.bytes)} / ${formatSize(p.total)}` : formatSize(p.bytes)
})

const savedText = computed(() =>
  done.value && props.state.message ? t('zmodem.savedTo', { path: props.state.message }) : ''
)
</script>

<template>
  <div class="zmodem-overlay" role="status" :class="`is-${phase}`">
    <div class="zm-head">
      <span class="zm-icon">
        <svg v-if="phase === 'pending-receive' || phase === 'receiving'" viewBox="0 0 16 16">
          <path d="M8 2v8m0 0 3-3m-3 3L5 7" />
          <path d="M3 12.5h10" />
        </svg>
        <svg v-else-if="phase === 'pending-send' || phase === 'sending'" viewBox="0 0 16 16">
          <path d="M8 10V2m0 0L5 5m3-3 3 3" />
          <path d="M3 12.5h10" />
        </svg>
        <svg v-else-if="done" viewBox="0 0 16 16">
          <path d="m3.5 8.5 3 3 6-7" />
        </svg>
        <svg v-else viewBox="0 0 16 16">
          <path d="M8 4.5v4.5" />
          <circle cx="8" cy="11.6" r="0.9" />
        </svg>
      </span>
      <span class="zm-title">{{ title }}</span>
      <button
        v-if="!transfering"
        class="zm-close"
        :title="t('common.close')"
        @click="$emit('dismiss')"
      >
        ×
      </button>
    </div>

    <p v-if="hint" class="zm-hint">{{ hint }}</p>

    <template v-if="pending">
      <div class="zm-actions">
        <button class="zm-primary" @click="$emit('accept')">
          {{ phase === 'pending-send' ? t('zmodem.chooseFiles') : t('zmodem.chooseDir') }}
        </button>
        <button class="zm-ghost" @click="$emit('cancel')">{{ t('common.cancel') }}</button>
      </div>
    </template>

    <template v-if="transfering">
      <div v-if="progress" class="zm-file" :title="progress.fileName">{{ progress.fileName }}</div>
      <div class="zm-bar" :class="{ indeterminate }">
        <i :style="{ width: indeterminate ? '30%' : `${percent}%` }" />
      </div>
      <div v-if="progress" class="zm-meta">
        <span>{{ progress.index }}/{{ progress.count }}</span>
        <span>{{ bytesText }}</span>
        <span v-if="!indeterminate">{{ percent }}%</span>
      </div>
      <div class="zm-foot">
        <span class="zm-paused">{{ t('zmodem.inputPaused') }}</span>
        <button class="zm-ghost" @click="$emit('cancel')">{{ t('common.cancel') }}</button>
      </div>
    </template>

    <p v-if="savedText" class="zm-saved" :title="state.message">{{ savedText }}</p>
    <p v-if="failed && state.message" class="zm-error" :title="state.message">
      {{ state.message }}
    </p>
  </div>
</template>

<style scoped>
.zmodem-overlay {
  position: absolute;
  right: 14px;
  bottom: 14px;
  width: 320px;
  z-index: 20;
  display: flex;
  flex-direction: column;
  gap: 8px;
  padding: 12px;
  border: 1px solid var(--tx-border);
  border-radius: var(--tx-radius-md);
  background: var(--tx-card);
  box-shadow: 0 10px 28px rgba(0, 0, 0, 0.2);
  font-size: 12px;
  color: var(--tx-text);
  animation: zm-in 0.16s ease;
}
@keyframes zm-in {
  from {
    opacity: 0;
    transform: translateY(6px);
  }
  to {
    opacity: 1;
    transform: translateY(0);
  }
}
.zm-head {
  display: flex;
  align-items: center;
  gap: 8px;
}
.zm-icon {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 22px;
  height: 22px;
  border-radius: var(--tx-radius-xs);
  background: var(--tx-accent-soft);
  color: var(--tx-accent);
  flex: 0 0 auto;
}
.zm-icon svg {
  width: 14px;
  height: 14px;
  fill: none;
  stroke: currentColor;
  stroke-width: 1.5;
  stroke-linecap: round;
  stroke-linejoin: round;
}
.is-done .zm-icon {
  background: var(--tx-success-soft);
  color: var(--tx-success);
}
.is-error .zm-icon {
  background: var(--tx-danger-soft);
  color: var(--tx-danger);
}
.zm-title {
  font-weight: 600;
  flex: 1 1 auto;
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.zm-close {
  border: none;
  background: transparent;
  color: var(--tx-text-3);
  font-size: 14px;
  line-height: 1;
  cursor: pointer;
  padding: 2px 4px;
  border-radius: var(--tx-radius-xs);
}
.zm-close:hover {
  background: var(--tx-hover);
  color: var(--tx-text);
}
.zm-hint {
  margin: 0;
  color: var(--tx-text-3);
  line-height: 1.5;
}
.zm-actions {
  display: flex;
  gap: 8px;
}
.zm-primary {
  flex: 1 1 auto;
  border: none;
  border-radius: var(--tx-radius-sm);
  background: var(--tx-accent);
  color: var(--tx-on-accent);
  padding: 6px 10px;
  font-size: 12px;
  font-weight: 500;
  cursor: pointer;
  transition: background 0.15s ease;
}
.zm-primary:hover {
  background: var(--tx-accent-hover);
}
.zm-ghost {
  border: 1px solid var(--tx-border);
  border-radius: var(--tx-radius-sm);
  background: transparent;
  color: var(--tx-text-2);
  padding: 6px 10px;
  font-size: 12px;
  cursor: pointer;
  transition:
    background 0.15s ease,
    border-color 0.15s ease;
}
.zm-ghost:hover {
  background: var(--tx-hover);
  border-color: var(--tx-text-3);
}
.zm-file {
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  font-family: var(--tx-font-mono);
  font-size: 12px;
}
.zm-bar {
  position: relative;
  height: 4px;
  border-radius: var(--tx-radius-full);
  background: var(--tx-fill);
  overflow: hidden;
}
.zm-bar i {
  display: block;
  height: 100%;
  border-radius: inherit;
  background: var(--tx-accent);
  transition: width 0.12s linear;
}
.zm-bar.indeterminate i {
  animation: zm-slide 1.1s ease-in-out infinite;
}
@keyframes zm-slide {
  0% {
    transform: translateX(-100%);
  }
  100% {
    transform: translateX(360%);
  }
}
.zm-meta {
  display: flex;
  justify-content: space-between;
  gap: 8px;
  color: var(--tx-text-3);
  font-size: 11px;
}
.zm-foot {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
}
.zm-paused {
  color: var(--tx-text-3);
  font-size: 11px;
}
.zm-saved,
.zm-error {
  margin: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  font-size: 11px;
}
.zm-saved {
  color: var(--tx-text-3);
}
.zm-error {
  color: var(--tx-danger);
}
</style>
