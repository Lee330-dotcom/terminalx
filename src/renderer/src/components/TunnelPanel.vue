<script setup lang="ts">
import { computed, onMounted, ref, watch } from 'vue'
import { ElMessage } from 'element-plus'
import { Close, Link, Plus, SwitchButton, VideoPlay } from '@element-plus/icons-vue'
import { useTunnelStore } from '../stores/tunnels'
import { useAppStore } from '../stores/app'
import { TunnelInput, TunnelState, TunnelType } from '@shared/types'
import { t } from '../i18n'

const emit = defineEmits<{ close: [] }>()
const props = withDefaults(defineProps<{ width?: number }>(), { width: 360 })

const store = useTunnelStore()
const appStore = useAppStore()

const formVisible = computed({
  get: () => store.formVisible,
  set: (v) => {
    if (!v) store.closeForm()
  }
})

const editing = computed(() => store.editingId)
const formModel = ref<TunnelInput>({
  name: '',
  connectionId: '',
  type: 'local',
  listenHost: '127.0.0.1',
  listenPort: 0,
  targetHost: '',
  targetPort: 0,
  autoReconnect: true,
  autoStart: false
})

watch(
  () => store.editingId,
  (id) => {
    const existing = id ? store.tunnels.find((t) => t.config.id === id)?.config : null
    if (existing) {
      formModel.value = {
        name: existing.name,
        connectionId: existing.connectionId,
        type: existing.type,
        listenHost: existing.listenHost,
        listenPort: existing.listenPort,
        targetHost: existing.targetHost,
        targetPort: existing.targetPort,
        autoReconnect: existing.autoReconnect,
        autoStart: existing.autoStart
      }
    } else {
      formModel.value = {
        name: '',
        connectionId: appStore.connections[0]?.id ?? '',
        type: 'local',
        listenHost: '127.0.0.1',
        listenPort: 0,
        targetHost: '',
        targetPort: 0,
        autoReconnect: true,
        autoStart: false
      }
    }
  },
  { immediate: true }
)

const connectionOptions = computed(() => appStore.connections)

const targetVisible = computed(() => formModel.value.type !== 'dynamic')
const listenHint = computed(() =>
  formModel.value.listenHost === '0.0.0.0' ? t('tunnel.listenHostHint') : ''
)
const targetHint = computed(() => {
  switch (formModel.value.type) {
    case 'local':
      return t('tunnel.targetHintLocal')
    case 'remote':
      return t('tunnel.targetHintRemote')
    default:
      return ''
  }
})
const formHint = computed(() => {
  switch (formModel.value.type) {
    case 'local':
      return t('tunnel.formHintLocal')
    case 'remote':
      return t('tunnel.formHintRemote')
    case 'dynamic':
      return t('tunnel.formHintDynamic')
  }
})

function connectionName(id: string): string {
  return appStore.connections.find((c) => c.id === id)?.name ?? id
}

function typeLabel(type: TunnelType): string {
  switch (type) {
    case 'local':
      return t('tunnel.typeLocal')
    case 'remote':
      return t('tunnel.typeRemote')
    case 'dynamic':
      return t('tunnel.typeDynamic')
  }
}

function listenAddr(state: TunnelState): string {
  const port = state.boundPort ?? state.config.listenPort
  const host = state.config.listenHost
  return `${host}:${port}`
}

function canSubmit(): boolean {
  const m = formModel.value
  if (!m.name.trim() || !m.connectionId) return false
  if (m.listenPort < 0 || m.listenPort > 65535) return false
  if (m.type !== 'dynamic' && (m.targetPort < 1 || m.targetPort > 65535)) return false
  return true
}

async function onSubmit(): Promise<void> {
  if (!canSubmit()) {
    ElMessage.warning(t('form.fillRequired'))
    return
  }
  await store.submit(formModel.value)
}

onMounted(() => {
  void store.load()
  if (!appStore.loaded) void appStore.refresh()
})
</script>

<template>
  <aside class="tunnel-panel" :style="{ width: `${width}px` }">
    <header class="tunnel-header">
      <div class="tunnel-title">
        <el-icon><Link /></el-icon>
        <span>{{ t('tunnel.title') }}</span>
      </div>
      <div class="tunnel-actions">
        <el-button text size="small" @click="store.openCreate">
          <el-icon><Plus /></el-icon>
          {{ t('tunnel.new') }}
        </el-button>
        <el-button text circle size="small" :title="t('common.close')" @click="emit('close')">
          <el-icon :size="14"><Close /></el-icon>
        </el-button>
      </div>
    </header>

    <div class="tunnel-body">
      <div v-if="store.loading" class="tunnel-empty">{{ t('ws.connecting') }}</div>
      <div v-else-if="store.tunnels.length === 0" class="tunnel-empty">
        {{ t('tunnel.empty') }}
      </div>
      <div v-else class="tunnel-list">
        <div
          v-for="tunnel in store.tunnels"
          :key="tunnel.config.id"
          class="tunnel-card"
          :class="`status-${tunnel.status}`"
        >
          <div class="tunnel-card-head">
            <div class="tunnel-card-title">
              <span class="tunnel-name">{{ tunnel.config.name }}</span>
              <el-tag size="small" type="info" effect="plain">{{
                typeLabel(tunnel.config.type)
              }}</el-tag>
            </div>
            <el-tag
              size="small"
              :type="store.statusType(tunnel.status)"
              effect="plain"
              class="tunnel-status"
            >
              {{ store.statusLabel(tunnel.status) }}
            </el-tag>
          </div>

          <div class="tunnel-card-meta">
            <span>{{ connectionName(tunnel.config.connectionId) }}</span>
            <span class="tunnel-dot">·</span>
            <span>{{ t('tunnel.listenAddr', { addr: listenAddr(tunnel) }) }}</span>
            <span v-if="tunnel.config.type !== 'dynamic'" class="tunnel-dot">·</span>
            <span v-if="tunnel.config.type !== 'dynamic'"
              >{{ tunnel.config.targetHost }}:{{ tunnel.config.targetPort }}</span
            >
          </div>

          <div v-if="tunnel.errorMessage" class="tunnel-card-error">
            {{ tunnel.errorMessage }}
          </div>

          <div class="tunnel-card-foot">
            <div class="tunnel-traffic">
              <span>{{
                t('tunnel.traffic', {
                  up: store.formatBytes(tunnel.bytesUp),
                  down: store.formatBytes(tunnel.bytesDown)
                })
              }}</span>
              <span v-if="tunnel.activeConnections > 0" class="tunnel-connections">
                · {{ t('tunnel.connections', { n: tunnel.activeConnections }) }}
              </span>
            </div>
            <div class="tunnel-card-actions">
              <el-button
                v-if="tunnel.status === 'running'"
                text
                size="small"
                @click="store.stop(tunnel.config.id)"
              >
                <el-icon><SwitchButton /></el-icon>
                {{ t('tunnel.stop') }}
              </el-button>
              <el-button
                v-else
                text
                size="small"
                :loading="tunnel.status === 'starting'"
                @click="store.start(tunnel.config.id)"
              >
                <el-icon><VideoPlay /></el-icon>
                {{ t('tunnel.start') }}
              </el-button>
              <el-button text size="small" @click="store.openEdit(tunnel.config.id)">
                {{ t('common.edit') }}
              </el-button>
              <el-button
                text
                size="small"
                type="danger"
                @click="store.remove(tunnel.config.id, tunnel.config.name)"
              >
                {{ t('common.delete') }}
              </el-button>
            </div>
          </div>
        </div>
      </div>
    </div>

    <el-dialog
      v-model="formVisible"
      :title="editing ? t('tunnel.edit') : t('tunnel.new')"
      width="420px"
      align-center
      destroy-on-close
    >
      <el-form :model="formModel" label-position="top" size="small">
        <p class="tunnel-form-hint">{{ formHint }}</p>
        <el-form-item :label="t('tunnel.name')" required>
          <el-input v-model="formModel.name" :placeholder="t('tunnel.namePlaceholder')" />
        </el-form-item>
        <el-form-item :label="t('tunnel.connection')" required>
          <el-select v-model="formModel.connectionId" style="width: 100%">
            <el-option
              v-for="conn in connectionOptions"
              :key="conn.id"
              :label="conn.name"
              :value="conn.id"
            />
          </el-select>
        </el-form-item>
        <el-form-item :label="t('tunnel.type')" required>
          <el-radio-group v-model="formModel.type">
            <el-radio-button label="local">{{ t('tunnel.typeLocal') }}</el-radio-button>
            <el-radio-button label="remote">{{ t('tunnel.typeRemote') }}</el-radio-button>
            <el-radio-button label="dynamic">{{ t('tunnel.typeDynamic') }}</el-radio-button>
          </el-radio-group>
        </el-form-item>
        <div class="tunnel-form-row">
          <el-form-item :label="t('tunnel.listenHost')">
            <el-input v-model="formModel.listenHost" />
          </el-form-item>
          <el-form-item :label="t('tunnel.listenPort')">
            <el-input-number
              v-model="formModel.listenPort"
              :min="0"
              :max="65535"
              controls-position="right"
            />
          </el-form-item>
        </div>
        <p v-if="listenHint" class="tunnel-field-hint">{{ listenHint }}</p>
        <template v-if="targetVisible">
          <div class="tunnel-form-row">
            <el-form-item :label="t('tunnel.targetHost')">
              <el-input v-model="formModel.targetHost" />
            </el-form-item>
            <el-form-item :label="t('tunnel.targetPort')">
              <el-input-number
                v-model="formModel.targetPort"
                :min="1"
                :max="65535"
                controls-position="right"
              />
            </el-form-item>
          </div>
          <p v-if="targetHint" class="tunnel-field-hint">{{ targetHint }}</p>
        </template>
        <el-form-item>
          <el-checkbox v-model="formModel.autoReconnect">{{
            t('tunnel.autoReconnect')
          }}</el-checkbox>
        </el-form-item>
        <el-form-item>
          <el-checkbox v-model="formModel.autoStart">{{ t('tunnel.autoStart') }}</el-checkbox>
        </el-form-item>
      </el-form>
      <template #footer>
        <el-button size="small" @click="store.closeForm">{{ t('common.cancel') }}</el-button>
        <el-button type="primary" size="small" :disabled="!canSubmit()" @click="onSubmit">
          {{ t('common.save') }}
        </el-button>
      </template>
    </el-dialog>
  </aside>
</template>

<style scoped>
.tunnel-panel {
  flex-shrink: 0;
  display: flex;
  flex-direction: column;
  border-left: 1px solid var(--tx-border);
  background: var(--tx-panel);
  height: 100%;
  overflow: hidden;
}
.tunnel-header {
  display: flex;
  align-items: center;
  justify-content: space-between;
  padding: 12px 14px;
  border-bottom: 1px solid var(--tx-border);
  background: var(--tx-nav);
  flex-shrink: 0;
}
.tunnel-title {
  display: flex;
  align-items: center;
  gap: 8px;
  font-size: 14px;
  font-weight: 600;
  color: var(--tx-text);
}
.tunnel-actions {
  display: flex;
  align-items: center;
  gap: 4px;
}
.tunnel-body {
  flex: 1;
  min-height: 0;
  overflow-y: auto;
  padding: 12px;
}
.tunnel-empty {
  display: flex;
  align-items: center;
  justify-content: center;
  height: 120px;
  color: var(--tx-text-3);
  font-size: 13px;
  text-align: center;
  padding: 0 20px;
}
.tunnel-list {
  display: flex;
  flex-direction: column;
  gap: 10px;
}
.tunnel-card {
  border: 1px solid var(--tx-border);
  border-radius: 8px;
  padding: 12px;
  background: var(--tx-card);
  transition: border-color 0.2s ease;
}
.tunnel-card.status-running {
  border-color: color-mix(in srgb, var(--tx-success) 45%, var(--tx-border));
}
.tunnel-card.status-error {
  border-color: color-mix(in srgb, var(--tx-danger) 45%, var(--tx-border));
}
.tunnel-card-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  margin-bottom: 8px;
}
.tunnel-card-title {
  display: flex;
  align-items: center;
  gap: 8px;
  min-width: 0;
}
.tunnel-name {
  font-weight: 600;
  color: var(--tx-text);
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.tunnel-status {
  flex-shrink: 0;
}
.tunnel-card-meta {
  display: flex;
  align-items: center;
  gap: 6px;
  flex-wrap: wrap;
  font-size: 12px;
  color: var(--tx-text-2);
  margin-bottom: 6px;
}
.tunnel-dot {
  color: var(--tx-text-3);
}
.tunnel-card-error {
  font-size: 12px;
  color: var(--tx-danger);
  background: var(--tx-danger-soft);
  padding: 6px 8px;
  border-radius: 5px;
  margin-bottom: 8px;
}
.tunnel-card-foot {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
}
.tunnel-traffic {
  font-size: 12px;
  color: var(--tx-text-2);
  font-variant-numeric: tabular-nums;
}
.tunnel-connections {
  color: var(--tx-text-3);
}
.tunnel-card-actions {
  display: flex;
  align-items: center;
  gap: 2px;
}
.tunnel-form-hint {
  margin: 0 0 12px;
  font-size: 12px;
  color: var(--tx-text-3);
}
.tunnel-form-row {
  display: grid;
  grid-template-columns: 1fr 110px;
  gap: 12px;
}
.tunnel-field-hint {
  margin: -8px 0 12px;
  font-size: 12px;
  color: var(--tx-warning);
}
</style>
