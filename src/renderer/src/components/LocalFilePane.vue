<script setup lang="ts">
import { computed, onMounted, ref } from 'vue'
import { ElMessage } from 'element-plus'
import { LocalFsEntry } from '@shared/types'
import { t } from '../i18n'
import { isOurDrag, readDragPayload, setDragPayload } from '../utils/sftpDrag'

const emit = defineEmits<{ download: [payload: { remotePath: string; localPath: string }] }>()

const currentPath = ref('')
const parentPath = ref<string | null>(null)
const entries = ref<LocalFsEntry[]>([])
const loading = ref(false)
const dragOver = ref(false)

async function load(dir?: string): Promise<void> {
  loading.value = true
  try {
    const result = await window.api.localFsList(dir)
    currentPath.value = result.path
    parentPath.value = result.parentPath
    entries.value = result.entries
  } catch (err) {
    ElMessage.error(t('lfp.loadFailed', { err: String(err) }))
  } finally {
    loading.value = false
  }
}

function goUp(): void {
  if (parentPath.value) void load(parentPath.value)
}

function goHome(): void {
  void load()
}

function openEntry(entry: LocalFsEntry): void {
  if (entry.isDirectory) void load(entry.path)
}

/** Windows 路径（C:\...）与 POSIX 路径（/...）分别按各自分隔符拆分重组 */
function splitSegments(p: string): { name: string; path: string }[] {
  const isWin = p.includes('\\')
  const sep = isWin ? '\\' : '/'
  const parts = p.split(/[\\/]/).filter(Boolean)
  const out: { name: string; path: string }[] = []
  for (let i = 0; i < parts.length; i++) {
    let path = parts.slice(0, i + 1).join(sep)
    if (isWin) {
      if (i === 0 && /^[a-zA-Z]:$/.test(path)) path += '\\'
    } else {
      path = `/${path}`
    }
    out.push({ name: parts[i], path })
  }
  return out
}

const pathParts = computed(() => splitSegments(currentPath.value))

function formatSize(size: number): string {
  if (size < 1024) return `${size} B`
  if (size < 1024 * 1024) return `${(size / 1024).toFixed(1)} KB`
  if (size < 1024 * 1024 * 1024) return `${(size / 1024 / 1024).toFixed(1)} MB`
  return `${(size / 1024 / 1024 / 1024).toFixed(2)} GB`
}

function formatMtime(mtime: number): string {
  if (!mtime) return ''
  const d = new Date(mtime * 1000)
  const pad = (n: number): string => String(n).padStart(2, '0')
  return `${d.getMonth() + 1}-${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}`
}

function onDragStart(e: DragEvent, entry: LocalFsEntry): void {
  setDragPayload(e, {
    kind: 'local',
    path: entry.path,
    name: entry.name,
    isDirectory: entry.isDirectory
  })
}

function onDragOver(e: DragEvent): void {
  if (!isOurDrag(e)) return
  e.preventDefault()
  if (e.dataTransfer) e.dataTransfer.dropEffect = 'copy'
  dragOver.value = true
}

function onDragLeave(e: DragEvent): void {
  // 子元素间移动时会触发 dragleave，用 relatedTarget 判断是否真的离开窗格
  const related = e.relatedTarget as Node | null
  if (related && (e.currentTarget as HTMLElement).contains(related)) return
  dragOver.value = false
}

function joinLocal(dir: string, name: string): string {
  const sep = dir.includes('\\') && !dir.includes('/') ? '\\' : '/'
  const base = dir.endsWith(sep) ? dir.slice(0, -1) : dir
  return `${base}${sep}${name}`
}

function onDrop(e: DragEvent): void {
  e.preventDefault()
  dragOver.value = false
  const data = readDragPayload(e)
  if (!data || data.kind !== 'remote') return
  if (data.isDirectory) {
    ElMessage.warning(t('sftp.dirTransferUnsupported'))
    return
  }
  emit('download', {
    remotePath: data.path,
    localPath: joinLocal(currentPath.value, data.name)
  })
}

onMounted(() => {
  void load()
})
</script>

<template>
  <div class="lfp-pane">
    <div class="lfp-head">
      <button class="lfp-btn" :title="t('lfp.up')" @click.stop="goUp" :disabled="!parentPath">
        <svg
          width="14"
          height="14"
          viewBox="0 0 16 16"
          fill="none"
          stroke="currentColor"
          stroke-width="1.5"
        >
          <path d="M8 12V4M4 8l4-4 4 4" />
        </svg>
      </button>
      <button class="lfp-btn" :title="t('lfp.home')" @click.stop="goHome">
        <svg
          width="14"
          height="14"
          viewBox="0 0 16 16"
          fill="none"
          stroke="currentColor"
          stroke-width="1.5"
        >
          <path d="M2 7l6-5 6 5v7H2V7z" />
          <path d="M6 14v-4h4v4" />
        </svg>
      </button>
      <span class="lfp-crumbs">
        <template v-for="(part, i) in pathParts" :key="part.path">
          <span v-if="i > 0" class="lfp-sep">&gt;</span>
          <span class="lfp-crumb" :title="part.path" @click.stop="load(part.path)">{{
            part.name
          }}</span>
        </template>
      </span>
      <button class="lfp-btn" :title="t('sftp.refresh')" @click.stop="load(currentPath)">
        <svg
          width="14"
          height="14"
          viewBox="0 0 16 16"
          fill="none"
          stroke="currentColor"
          stroke-width="1.5"
        >
          <path d="M13 8A5 5 0 1 1 8 3" />
          <path d="M8 1v3h3" />
        </svg>
      </button>
    </div>
    <div
      class="lfp-list"
      :class="{ 'drag-over': dragOver }"
      @dragover="onDragOver"
      @dragleave="onDragLeave"
      @drop="onDrop"
    >
      <div v-if="loading && entries.length === 0" class="lfp-empty">…</div>
      <div v-else-if="entries.length === 0" class="lfp-empty">{{ t('lfp.empty') }}</div>
      <div
        v-for="entry in entries"
        :key="entry.path"
        class="lfp-item"
        :class="{ 'is-dir': entry.isDirectory }"
        draggable="true"
        :title="entry.path"
        @dragstart="onDragStart($event, entry)"
        @dblclick.stop="openEntry(entry)"
      >
        <span class="lfp-icon">
          <svg
            v-if="entry.isDirectory"
            width="14"
            height="14"
            viewBox="0 0 16 16"
            fill="currentColor"
            class="icon-folder"
          >
            <path d="M2 3h5l2 2h5v8H2V3z" />
          </svg>
          <svg
            v-else
            width="14"
            height="14"
            viewBox="0 0 16 16"
            fill="currentColor"
            class="icon-file"
          >
            <path d="M4 1h5l4 4v10H4V1z" />
          </svg>
        </span>
        <span class="lfp-name">{{ entry.name }}</span>
        <span v-if="!entry.isDirectory" class="lfp-size">{{ formatSize(entry.size) }}</span>
        <span class="lfp-mtime">{{ formatMtime(entry.mtime) }}</span>
      </div>
    </div>
  </div>
</template>

<style scoped>
.lfp-pane {
  display: flex;
  flex-direction: column;
  min-width: 0;
  min-height: 0;
  flex: 1;
  border-right: 1px solid var(--tx-border);
}
.lfp-head {
  display: flex;
  align-items: center;
  gap: 2px;
  padding: 6px 6px;
  border-bottom: 1px solid var(--tx-border);
  flex-shrink: 0;
}
.lfp-btn {
  display: flex;
  align-items: center;
  justify-content: center;
  width: 24px;
  height: 24px;
  border: none;
  background: transparent;
  color: var(--tx-text-3);
  border-radius: 4px;
  cursor: pointer;
  flex-shrink: 0;
}
.lfp-btn:hover:not(:disabled) {
  background: var(--tx-hover);
  color: var(--tx-text);
}
.lfp-btn:disabled {
  opacity: 0.35;
  cursor: default;
}
.lfp-crumbs {
  flex: 1;
  display: flex;
  align-items: center;
  gap: 2px;
  overflow-x: auto;
  white-space: nowrap;
  min-width: 0;
  font-size: 12px;
}
.lfp-crumbs::-webkit-scrollbar {
  display: none;
}
.lfp-sep {
  color: var(--tx-text-3);
  font-size: 10px;
  flex-shrink: 0;
}
.lfp-crumb {
  color: var(--tx-text-2);
  cursor: pointer;
  padding: 1px 3px;
  border-radius: 3px;
  flex-shrink: 0;
}
.lfp-crumb:hover {
  background: var(--tx-hover);
  color: var(--tx-accent-hover);
}
.lfp-list {
  flex: 1;
  overflow: auto;
  padding: 4px 0;
  position: relative;
}
.lfp-list.drag-over {
  outline: 1px dashed var(--tx-accent);
  outline-offset: -2px;
  background: color-mix(in srgb, var(--tx-accent) 6%, transparent);
}
.lfp-empty {
  padding: 24px 12px;
  text-align: center;
  color: var(--tx-text-3);
  font-size: 13px;
}
.lfp-item {
  display: flex;
  align-items: center;
  gap: 6px;
  height: 28px;
  padding: 0 8px;
  font-size: 13px;
  color: var(--tx-text-2);
  cursor: default;
  user-select: none;
}
.lfp-item:hover {
  background: var(--tx-hover);
}
.lfp-icon {
  display: flex;
  align-items: center;
  flex-shrink: 0;
}
.lfp-icon .icon-folder {
  color: var(--tx-accent);
}
.lfp-icon .icon-file {
  color: var(--tx-text-3);
}
.lfp-name {
  flex: 1;
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.lfp-size {
  color: var(--tx-text-3);
  font-size: 11px;
  flex-shrink: 0;
}
.lfp-mtime {
  color: var(--tx-text-3);
  font-size: 11px;
  flex-shrink: 0;
  opacity: 0.8;
}
</style>
