<script setup lang="ts">
import { computed } from 'vue'
import { WarningFilled } from '@element-plus/icons-vue'
import { CommandRiskLevel } from '@shared/types'
import { useMcpConfirmStore } from '../stores/mcpConfirm'
import { t } from '../i18n'

const mcpConfirm = useMcpConfirmStore()

const visible = computed({
  get: () => mcpConfirm.pending !== null,
  set: (v: boolean) => {
    if (!v && mcpConfirm.pending) mcpConfirm.respond(false)
  }
})

const highRisk = computed(() => mcpConfirm.pending?.risk === 'high')

const riskTagType = computed(() => {
  const risk: CommandRiskLevel = mcpConfirm.pending?.risk ?? 'unknown'
  return risk === 'high' ? 'danger' : risk === 'medium' ? 'warning' : 'info'
})

const riskLabel = computed(() => {
  const risk: CommandRiskLevel = mcpConfirm.pending?.risk ?? 'unknown'
  const key =
    risk === 'high'
      ? 'mcpConfirm.riskHigh'
      : risk === 'medium'
        ? 'mcpConfirm.riskMedium'
        : risk === 'low'
          ? 'mcpConfirm.riskLow'
          : 'mcpConfirm.riskUnknown'
  return t(key)
})

function allow(): void {
  mcpConfirm.respond(true)
}

function reject(): void {
  mcpConfirm.respond(false)
}
</script>

<template>
  <el-dialog
    v-model="visible"
    class="mcp-confirm-dialog"
    :width="560"
    :close-on-click-modal="false"
    :close-on-press-escape="false"
    :show-close="false"
    :title="t('mcpConfirm.title')"
  >
    <div v-if="mcpConfirm.pending" class="mcp-confirm-body">
      <div v-if="highRisk" class="mcp-confirm-warning">
        <el-icon class="mcp-confirm-warning-icon"><WarningFilled /></el-icon>
        <span>{{ t('mcpConfirm.highRiskWarn') }}</span>
      </div>
      <p class="mcp-confirm-intro">{{ t('mcpConfirm.intro') }}</p>

      <div class="mcp-confirm-fields">
        <div class="mcp-confirm-field">
          <span class="mcp-confirm-label">{{ t('mcpConfirm.connection') }}</span>
          <span>{{ mcpConfirm.pending.connectionName }}</span>
        </div>
        <div class="mcp-confirm-field">
          <span class="mcp-confirm-label">{{ t('mcpConfirm.risk') }}</span>
          <el-tag size="small" :type="riskTagType" effect="dark">{{ riskLabel }}</el-tag>
        </div>
        <div class="mcp-confirm-field">
          <span class="mcp-confirm-label">{{ t('mcpConfirm.reason') }}</span>
          <span>{{ mcpConfirm.pending.reason }}</span>
        </div>
      </div>

      <div class="mcp-confirm-label">{{ t('mcpConfirm.command') }}</div>
      <pre class="mcp-confirm-command">{{ mcpConfirm.pending.command }}</pre>
    </div>

    <template #footer>
      <el-button :type="highRisk ? 'danger' : 'default'" @click="reject">
        {{ t('mcpConfirm.reject') }}
      </el-button>
      <el-button :type="highRisk ? 'default' : 'primary'" @click="allow">
        {{ t('mcpConfirm.allow') }}
      </el-button>
    </template>
  </el-dialog>
</template>

<style scoped>
.mcp-confirm-body {
  display: flex;
  flex-direction: column;
  gap: var(--tx-space-3);
}
.mcp-confirm-warning {
  display: flex;
  align-items: flex-start;
  gap: var(--tx-space-2);
  padding: var(--tx-space-3);
  border: 1px solid var(--tx-danger);
  border-radius: var(--tx-radius-md);
  background: var(--tx-danger-soft);
  color: var(--tx-danger);
  font-size: var(--tx-font-sm);
  line-height: 1.6;
}
.mcp-confirm-warning-icon {
  flex-shrink: 0;
  margin-top: 2px;
  font-size: 16px;
}
.mcp-confirm-intro {
  margin: 0;
  color: var(--tx-text-2);
  font-size: var(--tx-font-sm);
  line-height: 1.6;
}
.mcp-confirm-fields {
  display: flex;
  flex-direction: column;
  gap: var(--tx-space-2);
  margin: 0;
  padding: var(--tx-space-3);
  border: 1px solid var(--tx-border);
  border-radius: var(--tx-radius-md);
  background: var(--tx-fill);
  font-size: var(--tx-font-sm);
}
.mcp-confirm-field {
  display: flex;
  align-items: center;
  gap: var(--tx-space-3);
}
.mcp-confirm-label {
  flex-shrink: 0;
  color: var(--tx-text-3);
  font-size: var(--tx-font-sm);
}
.mcp-confirm-command {
  margin: 0;
  padding: var(--tx-space-3);
  border: 1px solid var(--tx-border);
  border-radius: var(--tx-radius-md);
  background: var(--tx-fill);
  color: var(--tx-text);
  font-family: ui-monospace, SFMono-Regular, Menlo, monospace;
  font-size: var(--tx-font-xs);
  line-height: 1.6;
  white-space: pre-wrap;
  word-break: break-all;
  max-height: 220px;
  overflow-y: auto;
}
</style>
