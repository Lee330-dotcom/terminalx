<script setup lang="ts">
import { ref, watch } from 'vue'
import { ElMessage } from 'element-plus'
import { Upload, View, Hide } from '@element-plus/icons-vue'
import { ImportKind, ImportPreview, ImportResult } from '@shared/types'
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

watch(
  () => props.visible,
  (v) => {
    if (!v) return
    activeKind.value = 'bastion'
    filePath.value = ''
    password.value = ''
    preview.value = null
  }
)

async function pickFile(): Promise<void> {
  const picked = await window.api.openFileDialog()
  if (picked) {
    filePath.value = picked
    await loadPreview()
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
      req.password = password.value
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
}
</script>

<template>
  <el-dialog
    :model-value="visible"
    :title="t('app.import')"
    width="560px"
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

    <div v-if="activeKind === 'bastion'" class="import-guide">
      <p>{{ t('import.guide') }}</p>
      <p class="import-guide-hint">{{ t('import.guideHint') }}</p>
    </div>

    <div class="import-file-row">
      <el-input v-model="filePath" readonly :placeholder="t('import.pickPlaceholder')" />
      <el-button @click="pickFile" :loading="loading">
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
      v-if="activeKind === 'bastion' && preview && preview.rows.length > 0"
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
      <el-button @click="emit('update:visible', false)">{{ t('common.cancel') }}</el-button>
      <el-button
        type="primary"
        :disabled="!preview || !preview.ok || preview.rows.length === 0"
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
.import-guide {
  background: var(--el-fill-color-light);
  border-radius: 6px;
  padding: 12px;
  margin-bottom: 16px;
  font-size: 13px;
  line-height: 1.6;
}
.import-guide p {
  margin: 0 0 8px;
}
.import-guide p:last-child {
  margin-bottom: 0;
}
.import-guide-hint {
  color: var(--el-text-color-secondary);
  font-size: 12px;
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
</style>
