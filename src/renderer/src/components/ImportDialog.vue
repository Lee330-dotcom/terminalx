<script setup lang="ts">
import { computed, onMounted, onUnmounted, ref, watch } from 'vue'
import { ElMessage } from 'element-plus'
import { Upload, View, Hide, Lightning, Download } from '@element-plus/icons-vue'
import {
  BastionImportKeyMode,
  BastionImportStage,
  ImportKind,
  ImportPreview,
  ImportResult
} from '@shared/types'
import { t } from '../i18n'

const props = defineProps<{
  visible: boolean
}>()

const emit = defineEmits<{
  'update:visible': [boolean]
  imported: []
}>()

const activeKind = ref<ImportKind>('bastion')
const filePath = ref('')
const password = ref('')
const showPassword = ref(false)
const preview = ref<ImportPreview | null>(null)
const loading = ref(false)
const applying = ref(false)
const downloadingTemplate = ref(false)
const oneClickRunning = ref(false)
const oneClickStage = ref<BastionImportStage>('opening')
const autoKeyFile = ref('')
const autoKeyMode = ref<BastionImportKeyMode | null>(null)

const oneClickHint = computed(() =>
  oneClickRunning.value
    ? t(`import.oneClickStage.${oneClickStage.value}`)
    : t('import.oneClickDesc')
)

let unsubscribeProgress: (() => void) | null = null
onMounted(() => {
  unsubscribeProgress =
    window.api.onBastionImportProgress?.((ev) => {
      if (oneClickRunning.value) oneClickStage.value = ev.stage
    }) ?? null
})
onUnmounted(() => {
  unsubscribeProgress?.()
  unsubscribeProgress = null
})

watch(
  () => props.visible,
  (v) => {
    if (!v) return
    activeKind.value = 'bastion'
    filePath.value = ''
    password.value = ''
    preview.value = null
    oneClickRunning.value = false
    oneClickStage.value = 'opening'
    autoKeyFile.value = ''
    autoKeyMode.value = null
  }
)

async function downloadTemplate(): Promise<void> {
  if (downloadingTemplate.value) return
  downloadingTemplate.value = true
  try {
    const saved = await window.api.downloadImportTemplate()
    if (saved) ElMessage.success(t('import.templateSaved'))
  } catch (err) {
    ElMessage.error(t('app.opFailed').replace('{err}', String(err)))
  } finally {
    downloadingTemplate.value = false
  }
}

async function pickFile(): Promise<void> {
  const picked = await window.api.openFileDialog()
  if (picked) {
    autoKeyFile.value = ''
    autoKeyMode.value = null
    filePath.value = picked
    await loadPreview()
  }
}

async function runBastionOneClick(): Promise<void> {
  if (oneClickRunning.value) return
  oneClickRunning.value = true
  oneClickStage.value = 'opening'
  autoKeyFile.value = ''
  autoKeyMode.value = null
  try {
    const result = await window.api.startBastionImport()
    if (result.ok && result.filePath && result.privateKeyPath) {
      filePath.value = result.filePath
      autoKeyFile.value = result.privateKeyPath
      autoKeyMode.value = result.keyMode ?? 'existing'
      password.value = ''
      await loadPreview()
      ElMessage.success(
        result.keyMode === 'generated'
          ? t('import.oneClickDoneGenerated')
          : t('import.oneClickDoneExisting')
      )
    } else if (result.cancelled) {
      ElMessage.info(t('import.oneClickCancelled'))
    } else {
      ElMessage.error(
        result.error
          ? t('import.oneClickFailed', { err: result.error })
          : t('import.oneClickFailedGeneric')
      )
    }
  } catch (err) {
    ElMessage.error(t('app.opFailed').replace('{err}', String(err)))
  } finally {
    oneClickRunning.value = false
    oneClickStage.value = 'opening'
  }
}

async function loadPreview(): Promise<void> {
  if (!filePath.value) return
  loading.value = true
  try {
    preview.value = await window.api.importPreview({
      kind: activeKind.value,
      filePath: filePath.value
    })
  } catch (err) {
    ElMessage.error(t('app.opFailed').replace('{err}', String(err)))
    preview.value = null
  } finally {
    loading.value = false
  }
}

async function applyImport(): Promise<void> {
  if (!preview.value || !preview.value.ok || preview.value.rows.length === 0) return
  applying.value = true
  try {
    const req: Parameters<typeof window.api.importApply>[0] = {
      kind: activeKind.value,
      filePath: filePath.value
    }
    if (activeKind.value === 'bastion') {
      if (autoKeyFile.value) {
        req.privateKeyFile = autoKeyFile.value
      } else {
        req.password = password.value
      }
    }
    const result: ImportResult = await window.api.importApply(req)
    ElMessage.success(
      t('import.done', { created: result.created }) +
        (result.skippedDuplicates > 0 ? t('import.doneDup', { n: result.skippedDuplicates }) : '') +
        (result.skippedErrors > 0 ? t('import.doneErr', { n: result.skippedErrors }) : '')
    )
    emit('imported')
    emit('update:visible', false)
  } catch (err) {
    ElMessage.error(t('app.opFailed').replace('{err}', String(err)))
  } finally {
    applying.value = false
  }
}

function switchKind(kind: ImportKind): void {
  activeKind.value = kind
  filePath.value = ''
  preview.value = null
  autoKeyFile.value = ''
  autoKeyMode.value = null
}

function requestClose(): void {
  if (oneClickRunning.value) {
    ElMessage.info(t('import.oneClickCloseBlocked'))
    return
  }
  emit('update:visible', false)
}

function beforeClose(done: () => void): void {
  if (oneClickRunning.value) {
    ElMessage.info(t('import.oneClickCloseBlocked'))
    return
  }
  done()
}
</script>

<template>
  <el-dialog
    :model-value="visible"
    :title="t('app.import')"
    width="560px"
    :before-close="beforeClose"
    @update:model-value="emit('update:visible', $event)"
  >
    <div class="import-kind-tabs">
      <div
        class="import-kind-card"
        :class="{ active: activeKind === 'bastion' }"
        @click="switchKind('bastion')"
      >
        <div class="import-kind-title">{{ t('import.bastionTitle') }}</div>
        <div class="import-kind-desc">{{ t('import.bastionDesc') }}</div>
      </div>
      <div
        class="import-kind-card"
        :class="{ active: activeKind === 'template' }"
        @click="switchKind('template')"
      >
        <div class="import-kind-title">{{ t('import.templateTitle') }}</div>
        <div class="import-kind-desc">{{ t('import.templateDesc') }}</div>
      </div>
    </div>

    <div v-if="activeKind === 'bastion'" class="import-oneclick">
      <el-button type="primary" :loading="oneClickRunning" @click="runBastionOneClick">
        <el-icon v-if="!oneClickRunning"><Lightning /></el-icon>
        {{ t('import.oneClickBtn') }}
      </el-button>
      <span class="import-oneclick-hint" :class="{ active: oneClickRunning }">
        {{ oneClickHint }}
      </span>
    </div>

    <div class="import-file-row">
      <el-input v-model="filePath" readonly :placeholder="t('import.pickPlaceholder')" />
      <el-button
        v-if="activeKind === 'template'"
        class="import-template-download"
        :loading="downloadingTemplate"
        :disabled="oneClickRunning"
        @click="downloadTemplate"
      >
        <el-icon v-if="!downloadingTemplate"><Download /></el-icon>
        {{ t('import.downloadTemplate') }}
      </el-button>
      <el-button :loading="loading" :disabled="oneClickRunning" @click="pickFile">
        <el-icon><Upload /></el-icon>
        {{ t('import.pickBtn') }}
      </el-button>
    </div>

    <div v-if="preview && preview.ok" class="import-preview">
      <div class="import-preview-summary">
        {{ t('import.summary', { total: preview.total, rows: preview.rows.length }) }}
        <span v-if="preview.duplicates > 0">{{
          t('import.skipDup', { n: preview.duplicates })
        }}</span>
        <span v-if="preview.invalid > 0">{{ t('import.skipErr', { n: preview.invalid }) }}</span>
      </div>
      <div v-if="preview.samples.length > 0" class="import-preview-samples">
        {{ t('import.samples', { list: preview.samples.join(t('import.sampleSep')) }) }}
      </div>
    </div>
    <div v-else-if="preview && !preview.ok" class="import-preview import-preview-error">
      {{ preview.error }}
    </div>

    <div
      v-if="activeKind === 'bastion' && preview && preview.rows.length > 0 && autoKeyFile"
      class="import-key-info"
    >
      <div class="import-password-label">{{ t('import.privateKeyLabel') }}</div>
      <el-input :model-value="autoKeyFile" readonly />
      <div class="import-key-note">
        {{
          autoKeyMode === 'generated'
            ? t('import.privateKeyGenerated')
            : t('import.privateKeyExisting')
        }}
      </div>
    </div>

    <div
      v-if="activeKind === 'bastion' && preview && preview.rows.length > 0 && !autoKeyFile"
      class="import-password"
    >
      <div class="import-password-label">{{ t('import.passwordLabel') }}</div>
      <el-input
        v-model="password"
        :type="showPassword ? 'text' : 'password'"
        :placeholder="t('import.passwordPlaceholder')"
      >
        <template #suffix>
          <el-icon class="import-password-eye" @click="showPassword = !showPassword">
            <component :is="showPassword ? Hide : View" />
          </el-icon>
        </template>
      </el-input>
    </div>

    <template #footer>
      <el-button @click="requestClose">{{ t('common.cancel') }}</el-button>
      <el-button
        type="primary"
        :disabled="oneClickRunning || !preview || !preview.ok || preview.rows.length === 0"
        :loading="applying"
        @click="applyImport"
      >
        {{ t('import.confirmBtn') }}
      </el-button>
    </template>
  </el-dialog>
</template>

<style scoped>
.import-kind-tabs {
  display: flex;
  gap: 12px;
  margin-bottom: 16px;
}
.import-kind-card {
  flex: 1;
  padding: 12px;
  border: 1px solid var(--el-border-color-light);
  border-radius: 6px;
  cursor: pointer;
  transition: all 0.2s;
}
.import-kind-card:hover {
  border-color: var(--el-color-primary);
}
.import-kind-card.active {
  border-color: var(--el-color-primary);
  background: var(--el-color-primary-light-9);
}
.import-kind-title {
  font-weight: 500;
  margin-bottom: 4px;
}
.import-kind-desc {
  font-size: 12px;
  color: var(--el-text-color-secondary);
}
.import-file-row {
  display: flex;
  gap: 8px;
  margin-bottom: 16px;
}
.import-file-row .el-input {
  flex: 1;
}
.import-preview {
  background: var(--el-fill-color-light);
  border-radius: 6px;
  padding: 12px;
  margin-bottom: 16px;
  font-size: 13px;
}
.import-preview-summary {
  font-weight: 500;
}
.import-preview-samples {
  margin-top: 6px;
  color: var(--el-text-color-secondary);
  font-size: 12px;
}
.import-preview-error {
  color: var(--el-color-danger);
}
.import-password {
  margin-bottom: 16px;
}
.import-password-label {
  font-size: 13px;
  margin-bottom: 6px;
  color: var(--el-text-color-regular);
}
.import-password-eye {
  cursor: pointer;
}
.import-oneclick {
  display: flex;
  align-items: center;
  gap: 10px;
  margin-bottom: 12px;
}
.import-oneclick-hint {
  font-size: 12px;
  color: var(--el-text-color-secondary);
  line-height: 1.5;
}
.import-oneclick-hint.active {
  color: var(--el-color-primary);
}
.import-key-info {
  margin-bottom: 16px;
}
.import-key-note {
  margin-top: 6px;
  font-size: 12px;
  color: var(--el-text-color-secondary);
}
</style>
