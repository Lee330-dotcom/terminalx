<script setup lang="ts">
import { computed, nextTick, ref, watch } from 'vue'
import { ElMessage, ElMessageBox } from 'element-plus'
import { EditorView, keymap } from '@codemirror/view'
import { EditorState, Extension } from '@codemirror/state'
import { basicSetup } from 'codemirror'
import { oneDark } from '@codemirror/theme-one-dark'
import { json } from '@codemirror/lang-json'
import { StreamLanguage } from '@codemirror/language'
import { shell } from '@codemirror/legacy-modes/mode/shell'
import { yaml } from '@codemirror/legacy-modes/mode/yaml'
import type { SftpEditSaveResult } from '@shared/types'
import { t } from '../i18n'
import { themeTokensOrDefault } from '../theme'

const props = defineProps<{ connectionId: string; path: string }>()
const visible = defineModel<boolean>({ default: false })

const loading = ref(false)
const saving = ref(false)
const readOnly = ref(false)
const truncated = ref(false)
const dirty = ref(false)
const errorMsg = ref('')
const editorHost = ref<HTMLElement | null>(null)

let view: EditorView | null = null
let original = ''
let pending: { content: string; readOnly: boolean } | null = null

const dialogTitle = computed(() => `${t('sftp.edit')} · ${props.path}`)

function langExtension(path: string): Extension[] {
  const lower = path.toLowerCase()
  if (lower.endsWith('.json')) return [json()]
  if (/\.(sh|bash|zsh|ksh)$/.test(lower)) return [StreamLanguage.define(shell)]
  if (/\.(yml|yaml)$/.test(lower)) return [StreamLanguage.define(yaml)]
  return []
}

function disposeEditor(): void {
  view?.destroy()
  view = null
  pending = null
}

function createEditor(host: HTMLElement, content: string, ro: boolean): void {
  disposeEditor()
  const extensions: Extension[] = [
    basicSetup,
    keymap.of([
      {
        key: 'Mod-s',
        run: () => {
          void save()
          return true
        }
      }
    ]),
    EditorView.updateListener.of((update) => {
      if (update.docChanged) {
        dirty.value = view ? view.state.doc.toString() !== original : false
      }
    }),
    ...langExtension(props.path)
  ]
  if (themeTokensOrDefault().mode === 'dark') extensions.push(oneDark)
  if (ro) {
    extensions.push(EditorState.readOnly.of(true), EditorView.editable.of(false))
  }
  view = new EditorView({
    state: EditorState.create({ doc: content, extensions }),
    parent: host
  })
}

// host 首次渲染完成时补齐编辑器（dialog 惰性挂载）
watch(editorHost, (host) => {
  if (host && pending) {
    createEditor(host, pending.content, pending.readOnly)
    pending = null
  }
})

async function open(): Promise<void> {
  disposeEditor()
  loading.value = true
  errorMsg.value = ''
  dirty.value = false
  truncated.value = false
  readOnly.value = false
  try {
    const data = await window.api.sftpEditRead(props.connectionId, props.path)
    original = data.content
    truncated.value = data.truncated
    readOnly.value = data.readOnly
    loading.value = false
    await nextTick()
    if (editorHost.value) createEditor(editorHost.value, data.content, data.readOnly)
    else pending = { content: data.content, readOnly: data.readOnly }
  } catch (err) {
    loading.value = false
    errorMsg.value = t('editor.loadFailed', { err: String(err) })
  }
}

async function save(): Promise<void> {
  if (!view || readOnly.value || saving.value) return
  const content = view.state.doc.toString()
  if (content === original) return
  saving.value = true
  try {
    const result: SftpEditSaveResult = await window.api.sftpEditSave(
      props.connectionId,
      props.path,
      content
    )
    original = content
    dirty.value = false
    ElMessage.success(`${t('editor.saved')} · ${result.backupPath}`)
  } catch (err) {
    ElMessage.error(t('editor.saveFailed', { err: String(err) }))
  } finally {
    saving.value = false
  }
}

async function handleBeforeClose(done: () => void): Promise<void> {
  if (!dirty.value) {
    done()
    return
  }
  try {
    await ElMessageBox.confirm(t('editor.discardMsg'), t('editor.discardTitle'), {
      type: 'warning',
      confirmButtonText: t('editor.discardOk'),
      cancelButtonText: t('editor.keepEditing')
    })
    done()
  } catch {
    /* 继续编辑 */
  }
}

/** 页脚关闭按钮同样走脏检查（before-close 只覆盖 X 与 ESC） */
function requestClose(): void {
  void handleBeforeClose(() => {
    visible.value = false
  })
}

watch(visible, (v) => {
  if (v) void open()
  else disposeEditor()
})
</script>

<template>
  <el-dialog
    v-model="visible"
    :title="dialogTitle"
    width="78%"
    top="5vh"
    :before-close="handleBeforeClose"
    :close-on-click-modal="false"
    class="sftp-editor-dialog"
  >
    <div v-if="loading" class="editor-loading">…</div>
    <div v-else-if="errorMsg" class="editor-error">{{ errorMsg }}</div>
    <div v-show="!loading && !errorMsg" ref="editorHost" class="editor-host" />
    <template #footer>
      <div class="editor-footer">
        <span class="editor-badges">
          <span v-if="truncated" class="editor-badge warn">{{
            t('editor.truncatedReadOnly')
          }}</span>
          <span v-else-if="readOnly" class="editor-badge">{{ t('editor.readOnly') }}</span>
          <span v-if="dirty" class="editor-badge dirty">{{ t('editor.dirtyTip') }}</span>
        </span>
        <span>
          <el-button size="small" @click="requestClose">{{ t('editor.close') }}</el-button>
          <el-button
            size="small"
            type="primary"
            :disabled="readOnly || !dirty"
            :loading="saving"
            @click="save"
          >
            {{ t('common.save') }}
          </el-button>
        </span>
      </div>
    </template>
  </el-dialog>
</template>

<style scoped>
.editor-loading {
  height: 60vh;
  display: flex;
  align-items: center;
  justify-content: center;
  color: var(--tx-text-3);
}
.editor-error {
  height: 30vh;
  display: flex;
  align-items: center;
  justify-content: center;
  color: var(--tx-danger);
  font-size: 13px;
  padding: 0 24px;
  text-align: center;
}
.editor-host {
  height: 60vh;
  border: 1px solid var(--tx-border);
  border-radius: var(--tx-radius-sm);
  overflow: hidden;
}
.editor-host :deep(.cm-editor) {
  height: 100%;
  font-size: 13px;
}
.editor-host :deep(.cm-editor.cm-focused) {
  outline: none;
}
.editor-host :deep(.cm-scroller) {
  font-family: 'SF Mono', Menlo, Consolas, 'Courier New', monospace;
}
.editor-footer {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
}
.editor-badges {
  display: flex;
  align-items: center;
  gap: 6px;
  min-width: 0;
}
.editor-badge {
  font-size: 12px;
  padding: 1px 8px;
  border-radius: 10px;
  background: var(--tx-hover);
  color: var(--tx-text-3);
  white-space: nowrap;
}
.editor-badge.warn {
  color: #d97706;
  background: color-mix(in srgb, #f59e0b 14%, transparent);
}
.editor-badge.dirty {
  color: var(--tx-accent);
  background: var(--tx-accent-soft);
}
</style>
