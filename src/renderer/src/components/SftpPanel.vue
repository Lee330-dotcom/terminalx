<script setup lang="ts">
import { computed, nextTick, onMounted, onUnmounted, ref, watch } from 'vue'
import { ElMessage, ElMessageBox } from 'element-plus'
import { SftpEntry, SftpSearchEvent } from '@shared/types'
import { useTransferStore } from '../stores/transfers'
import { copyToClipboard } from '../utils/clipboard'
import { isOurDrag, readDragPayload, setDragPayload } from '../utils/sftpDrag'
import { t } from '../i18n'
import LocalFilePane from './LocalFilePane.vue'
import SftpAiBar from './SftpAiBar.vue'
import SftpEditorDialog from './SftpEditorDialog.vue'

const props = defineProps<{ connectionId: string }>()
const emit = defineEmits<{ 'dual-pane-change': [dual: boolean] }>()

const transferStore = useTransferStore()
const currentPath = ref('/')
const treeItems = ref<TreeItem[]>([])
const contextMenu = ref<{ visible: boolean; x: number; y: number; item: FileNode | null }>({
  visible: false,
  x: 0,
  y: 0,
  item: null
})
const dragOver = ref(false)
const previewVisible = ref(false)
const previewText = ref('')
const previewTitle = ref('')
const selectedPath = ref<string | null>(null)

/** 双栏视图：左侧本地窗格 + 右侧远程树，偏好持久化 */
const DUAL_PANE_KEY = 'terminalx.sftpDualPane'
const dualPane = ref(localStorage.getItem(DUAL_PANE_KEY) === '1')
function toggleDualPane(): void {
  dualPane.value = !dualPane.value
  localStorage.setItem(DUAL_PANE_KEY, dualPane.value ? '1' : '0')
  emit('dual-pane-change', dualPane.value)
}

/** 视图模式：树形 / 平铺列表（当前目录），偏好持久化 */
const VIEW_MODE_KEY = 'terminalx.sftpViewMode'
const viewMode = ref<'tree' | 'list'>(
  localStorage.getItem(VIEW_MODE_KEY) === 'list' ? 'list' : 'tree'
)
const listEntries = ref<SftpEntry[]>([])

function setViewMode(mode: 'tree' | 'list'): void {
  if (viewMode.value === mode) return
  viewMode.value = mode
  localStorage.setItem(VIEW_MODE_KEY, mode)
  if (mode === 'list') void loadList()
}

/** 列表视图：拉取当前目录并平铺展示（目录在前，名称排序） */
async function loadList(fromPath?: string): Promise<void> {
  const path = fromPath ?? currentPath.value
  try {
    const result = await window.api.sftpList(props.connectionId, path)
    const entries = [...result.entries].sort((a, b) => {
      if (a.isDirectory !== b.isDirectory) return a.isDirectory ? -1 : 1
      return a.name.localeCompare(b.name)
    })
    listEntries.value = entries
  } catch (err) {
    ElMessage.error(t('sftp.listFailed', { err: String(err) }))
  }
}

/** 远程文件编辑器 */
const editorVisible = ref(false)
const editorPath = ref('')

/** 文件名搜索 */
const searchKeyword = ref('')
/** AI 助理条是否展开 */
const aiOpen = ref(false)

function toggleAiBar(): void {
  aiOpen.value = !aiOpen.value
}
const searchScope = ref<'current' | 'root'>('current')
const searchResults = ref<SftpEntry[]>([])
const searching = ref(false)
const searchTruncated = ref(false)
const searchStopped = ref(false)
const searchId = ref<string | null>(null)
/** 搜索框是否展开（默认收起，用放大镜按钮拉出） */
const searchOpen = ref(false)
/** 主进程可能早于 invoke 返回就推送了结果，先按 searchId 暂存 */
const searchEventBuffer = new Map<string, SftpSearchEvent[]>()

interface FileNode {
  path: string
  name: string
  isDirectory: boolean
  size: number
  mode: number
  mtime: number
}

interface TreeItem extends FileNode {
  depth: number
  isSymlink: boolean
  loaded: boolean
  expanded: boolean
  loading: boolean
}

function joinPosix(dir: string, name: string): string {
  const d = dir.endsWith('/') && dir.length > 1 ? dir.slice(0, -1) : dir
  return d === '/' ? `/${name}` : `${d}/${name}`
}

function basename(p: string): string {
  const parts = p.split('/')
  return parts[parts.length - 1] || p
}

async function refreshTree(fromPath?: string): Promise<void> {
  const path = fromPath ?? currentPath.value
  if (fromPath !== undefined) currentPath.value = path

  const parentItem = treeItems.value.find((it) => it.path === path)
  const depth = parentItem ? parentItem.depth + 1 : 0

  let entries: SftpEntry[]
  try {
    const result = await window.api.sftpList(props.connectionId, path)
    entries = result.entries
  } catch (err) {
    ElMessage.error(t('sftp.listFailed', { err: String(err) }))
    return
  }

  entries.sort((a, b) => {
    if (a.isDirectory !== b.isDirectory) return a.isDirectory ? -1 : 1
    return a.name.localeCompare(b.name)
  })

  const idx = parentItem ? treeItems.value.indexOf(parentItem) : -1
  const insertAt = idx >= 0 ? idx + 1 : treeItems.value.length

  // Remove old children of this path
  if (idx >= 0 && parentItem) {
    let removeCount = 0
    for (let i = idx + 1; i < treeItems.value.length; i++) {
      if (treeItems.value[i].depth > parentItem.depth) removeCount++
      else break
    }
    if (removeCount > 0) treeItems.value.splice(idx + 1, removeCount)
  }

  const newItems: TreeItem[] = entries.map((e) => ({
    path: e.path,
    name: e.name,
    depth,
    isDirectory: e.isDirectory,
    isSymlink: (e.mode & 0o170000) === 0o120000,
    size: e.size,
    mode: e.mode,
    mtime: e.mtime,
    loaded: false,
    expanded: false,
    loading: false
  }))

  treeItems.value.splice(insertAt, 0, ...newItems)

  if (parentItem) {
    parentItem.loaded = true
    parentItem.loading = false
  }
}

async function toggleExpand(item: TreeItem): Promise<void> {
  if (!item.isDirectory) return
  if (item.expanded) {
    collapseItem(item)
  } else {
    item.loading = true
    await refreshTree(item.path)
    item.expanded = true
  }
}

function collapseItem(item: TreeItem): void {
  const idx = treeItems.value.indexOf(item)
  if (idx < 0) return
  let count = 0
  for (let i = idx + 1; i < treeItems.value.length; i++) {
    if (treeItems.value[i].depth > item.depth) count++
    else break
  }
  if (count > 0) treeItems.value.splice(idx + 1, count)
  item.expanded = false
}

function onTreeClick(item: { path: string }): void {
  selectedPath.value = item.path
  contextMenu.value.visible = false
}

function onTreeDblclick(item: FileNode): void {
  // 双击目录：进入该目录；双击文件：在内置编辑器中打开
  if (item.isDirectory) {
    navigateTo(item.path)
    return
  }
  openEditor(item)
}

function openEditor(item: FileNode | SftpEntry | null): void {
  closeContext()
  if (!item || item.isDirectory) return
  editorPath.value = item.path
  editorVisible.value = true
}

function onContextMenu(e: MouseEvent, item: FileNode): void {
  e.preventDefault()
  e.stopPropagation()
  selectedPath.value = item.path
  contextMenu.value = { visible: true, x: e.clientX, y: e.clientY, item }
}

function onPanelClick(): void {
  contextMenu.value.visible = false
  selectedPath.value = null
}

function navigateTo(path: string): void {
  treeItems.value = []
  void refreshTree(path)
  if (viewMode.value === 'list') void loadList(path)
}

function closeContext(): void {
  contextMenu.value.visible = false
}

async function previewFile(item: FileNode): Promise<void> {
  if (item.isDirectory) return
  if (item.size > 2 * 1024 * 1024) {
    ElMessage.warning(t('sftp.fileTooLarge'))
    return
  }
  try {
    previewTitle.value = item.name
    previewText.value = await window.api.sftpReadText(props.connectionId, item.path)
    previewVisible.value = true
  } catch (err) {
    ElMessage.error(t('sftp.readFailed', { err: String(err) }))
  }
}

// ---- 文件名搜索 ----

const searchActive = computed(() => searchKeyword.value.trim().length > 0)
const searchRootPath = computed(() => (searchScope.value === 'root' ? '/' : currentPath.value))

/** 输入停顿多久后自动开始搜索（毫秒） */
const AUTO_SEARCH_DELAY_MS = 600
let autoSearchTimer: ReturnType<typeof setTimeout> | null = null
const searchInputRef = ref<HTMLInputElement | null>(null)

/** 命中片段在名称中的位置，用于高亮 */
function highlightParts(name: string): { text: string; hit: boolean }[] {
  const key = searchKeyword.value.trim().toLowerCase()
  if (!key) return [{ text: name, hit: false }]
  const idx = name.toLowerCase().indexOf(key)
  if (idx < 0) return [{ text: name, hit: false }]
  const parts: { text: string; hit: boolean }[] = []
  if (idx > 0) parts.push({ text: name.slice(0, idx), hit: false })
  parts.push({ text: name.slice(idx, idx + key.length), hit: true })
  if (idx + key.length < name.length) parts.push({ text: name.slice(idx + key.length), hit: false })
  return parts
}

/** 结果项展示的相对目录（相对于搜索根） */
function resultDir(entry: SftpEntry): string {
  const dir = entry.path.slice(0, entry.path.length - entry.name.length - 1) || '/'
  const root = searchRootPath.value
  if (root !== '/' && dir.startsWith(root)) {
    const rel = dir.slice(root.length).replace(/^\//, '')
    return rel || '/'
  }
  return dir
}

function cancelAutoSearch(): void {
  if (autoSearchTimer) {
    clearTimeout(autoSearchTimer)
    autoSearchTimer = null
  }
}

/** 输入停顿后自动搜索 */
function scheduleAutoSearch(): void {
  cancelAutoSearch()
  autoSearchTimer = setTimeout(() => {
    autoSearchTimer = null
    void startSearch()
  }, AUTO_SEARCH_DELAY_MS)
}

async function startSearch(): Promise<void> {
  cancelAutoSearch()
  const keyword = searchKeyword.value.trim()
  if (!keyword) return
  await stopSearch()
  searchResults.value = []
  searchTruncated.value = false
  searchStopped.value = false
  searching.value = true
  const root = searchRootPath.value
  try {
    const id = await window.api.sftpSearch(props.connectionId, root, keyword)
    searchId.value = id
    // 主进程可能已经推送了部分结果，这里补上
    const buffered = searchEventBuffer.get(id)
    if (buffered) {
      for (const ev of buffered) applySearchEvent(ev)
      searchEventBuffer.delete(id)
    }
  } catch (err) {
    searching.value = false
    ElMessage.error(t('sftp.searchFailed', { err: String(err) }))
  }
}

async function stopSearch(): Promise<void> {
  cancelAutoSearch()
  const id = searchId.value
  searchId.value = null
  searching.value = false
  if (!id) return
  try {
    await window.api.sftpSearchCancel(id)
  } catch {
    /* 主进程已结束时忽略 */
  }
}

function clearSearch(): void {
  void stopSearch()
  searchKeyword.value = ''
  searchResults.value = []
  searchTruncated.value = false
  searchStopped.value = false
}

/** 放大镜按钮：拉出 / 收起搜索框 */
function toggleSearchBox(): void {
  searchOpen.value = !searchOpen.value
  if (searchOpen.value) {
    void nextTick(() => searchInputRef.value?.focus())
  } else {
    cancelAutoSearch()
  }
}

/** 切换搜索范围；有关键字时立即按新范围重搜 */
function setSearchScope(scope: 'current' | 'root'): void {
  if (searchScope.value === scope) return
  searchScope.value = scope
  if (searchActive.value) void startSearch()
}

// 输入即搜索：停顿 AUTO_SEARCH_DELAY_MS 后自动发起；回车可立即发起
watch(searchKeyword, (kw) => {
  if (!searchOpen.value) return
  if (!kw.trim()) {
    void stopSearch()
    searchResults.value = []
    return
  }
  scheduleAutoSearch()
})

function applySearchEvent(ev: SftpSearchEvent): void {
  if (ev.type === 'match') {
    if (ev.entries?.length) searchResults.value.push(...ev.entries)
    return
  }
  searching.value = false
  if (ev.type === 'error') {
    ElMessage.error(t('sftp.searchFailed', { err: ev.message ?? '' }))
    return
  }
  searchTruncated.value = ev.truncated === true
  searchStopped.value = ev.stopped === true
}

function onSearchEvent(ev: SftpSearchEvent): void {
  if (ev.connectionId !== props.connectionId) return
  if (ev.searchId === searchId.value) {
    applySearchEvent(ev)
    return
  }
  // 尚未拿到本次 searchId（invoke 未返回）时先暂存
  const list = searchEventBuffer.get(ev.searchId) ?? []
  list.push(ev)
  searchEventBuffer.set(ev.searchId, list)
}

function onSearchResultClick(entry: SftpEntry): void {
  // 定位到结果所在目录：目录结果直接进入，文件结果进入父目录并选中它
  clearSearch()
  if (entry.isDirectory) {
    navigateTo(entry.path)
    return
  }
  navigateTo(parentDirOf(entry))
  selectedPath.value = entry.path
}

function onSearchResultContextMenu(e: MouseEvent, entry: SftpEntry): void {
  e.preventDefault()
  e.stopPropagation()
  selectedPath.value = entry.path
  contextMenu.value = { visible: true, x: e.clientX, y: e.clientY, item: entry }
}

/** 条目所在目录 */
function parentDirOf(item: FileNode): string {
  return item.path.slice(0, item.path.length - item.name.length - 1) || '/'
}

async function doPreview(): Promise<void> {
  closeContext()
  const item = contextMenu.value.item
  if (item) await previewFile(item)
}

/** 远程条目作为拖拽源：本地窗格接收后触发下载 */
function onRemoteDragStart(e: DragEvent, item: FileNode | SftpEntry): void {
  setDragPayload(e, {
    kind: 'remote',
    path: item.path,
    name: item.name,
    isDirectory: item.isDirectory
  })
}

/** 目录大小统计：右键目录后展示递归统计结果 */
async function doDirSize(): Promise<void> {
  closeContext()
  const item = contextMenu.value.item
  if (!item || !item.isDirectory) return
  const path = item.path
  try {
    const r = await window.api.sftpDirSize(props.connectionId, path)
    let text = t('sftp.sizeStatResult', {
      path: r.path,
      size: formatSize(r.bytes),
      files: r.files,
      dirs: r.dirs
    })
    if (r.truncated) text += t('sftp.sizeStatTruncated')
    await ElMessageBox.alert(text, t('sftp.sizeStatTitle'), {
      confirmButtonText: t('common.close')
    })
  } catch (err) {
    ElMessage.error(t('sftp.readFailed', { err: String(err) }))
  }
}

/** 本地窗格拖拽过来的文件 → 下载到本地窗格当前目录 */
async function onPaneDownload(payload: { remotePath: string; localPath: string }): Promise<void> {
  await transferStore.download(props.connectionId, payload.remotePath, payload.localPath)
}

async function doRefresh(): Promise<void> {
  closeContext()
  const item = contextMenu.value.item
  if (viewMode.value === 'list') {
    // 列表模式：重新拉取当前目录
    treeItems.value = []
    await refreshTree(currentPath.value)
    await loadList()
    return
  }
  if (!item) {
    // 刷新根目录
    treeItems.value = []
    await refreshTree(currentPath.value)
    return
  }
  const treeItem = treeItems.value.find((it) => it.path === item.path)
  if (treeItem?.isDirectory) {
    // 收起后重新加载该目录
    if (treeItem.expanded) {
      collapseItem(treeItem)
      treeItem.loaded = false
    }
    treeItem.loading = true
    await refreshTree(treeItem.path)
    treeItem.expanded = true
    return
  }
  if (treeItem) {
    // 树内文件：刷新其所在目录
    const parent = treeItems.value.find((it) => it.path === parentDirOf(treeItem))
    if (parent) await refreshTree(parent.path)
    else {
      treeItems.value = []
      await refreshTree(currentPath.value)
    }
    return
  }
  // 搜索结果：定位到所在目录
  navigateTo(item.isDirectory ? item.path : parentDirOf(item))
}

async function doUpload(): Promise<void> {
  closeContext()
  const localPath = await window.api.openFileDialog()
  if (!localPath) return
  const targetDir = contextMenu.value.item?.isDirectory
    ? contextMenu.value.item.path
    : currentPath.value
  await transferStore.upload(
    props.connectionId,
    localPath,
    joinPosix(targetDir, basename(localPath))
  )
}

async function doCreateFolder(): Promise<void> {
  closeContext()
  try {
    const { value } = await ElMessageBox.prompt(
      t('sftp.folderNamePrompt'),
      t('sftp.folderNameTitle'),
      { inputPattern: /^[^/]+$/, inputErrorMessage: t('sftp.nameNoSlash') }
    )
    const targetDir = contextMenu.value.item?.isDirectory
      ? contextMenu.value.item.path
      : currentPath.value
    await window.api.sftpMkdir(props.connectionId, joinPosix(targetDir, value))
    // Reload parent
    treeItems.value = []
    await refreshTree(currentPath.value)
    if (viewMode.value === 'list') await loadList()
  } catch {
    /* cancelled */
  }
}

async function doDownload(): Promise<void> {
  closeContext()
  const item = contextMenu.value.item
  if (!item || item.isDirectory) return
  const dir = await window.api.openDirectoryDialog()
  if (!dir) return
  await transferStore.download(props.connectionId, item.path, joinPosix(dir, item.name))
}

async function doCopyPath(): Promise<void> {
  closeContext()
  const item = contextMenu.value.item
  if (!item) return
  const ok = await copyToClipboard(item.path)
  if (ok) ElMessage.success(t('sftp.pathCopied'))
  else ElMessage.warning(t('ai.copyFailed'))
}

async function doDelete(): Promise<void> {
  closeContext()
  const item = contextMenu.value.item
  if (!item) return
  try {
    await ElMessageBox.confirm(
      t('sftp.deleteConfirm', {
        name: item.name,
        suffix: item.isDirectory ? t('sftp.deleteDirSuffix') : ''
      }),
      t('common.confirmDelete'),
      {
        type: 'warning',
        confirmButtonText: t('common.delete'),
        cancelButtonText: t('common.cancel')
      }
    )
    await window.api.sftpDelete(props.connectionId, item.path)
    treeItems.value = []
    await refreshTree(currentPath.value)
    if (viewMode.value === 'list') await loadList()
  } catch {
    /* cancelled */
  }
}

async function uploadFiles(): Promise<void> {
  const localPath = await window.api.openFileDialog()
  if (!localPath) return
  await transferStore.upload(
    props.connectionId,
    localPath,
    joinPosix(currentPath.value, basename(localPath))
  )
}

function formatSize(size: number): string {
  if (size < 1024) return `${size} B`
  if (size < 1024 * 1024) return `${(size / 1024).toFixed(1)} KB`
  if (size < 1024 * 1024 * 1024) return `${(size / 1024 / 1024).toFixed(1)} MB`
  return `${(size / 1024 / 1024 / 1024).toFixed(2)} GB`
}

function isSymlinkMode(mode: number): boolean {
  return (mode & 0o170000) === 0o120000
}

/** mtime 为秒级时间戳，列表列与本地窗格一样只展示到分钟 */
function formatMtime(sec: number): string {
  if (!sec) return ''
  const d = new Date(sec * 1000)
  const pad = (n: number): string => String(n).padStart(2, '0')
  return `${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}`
}

function formatMode(mode: number, isDir: boolean): string {
  let s = isDir ? 'd' : '-'
  for (const shift of [6, 3, 0]) {
    s += mode & (4 << shift) ? 'r' : '-'
    s += mode & (2 << shift) ? 'w' : '-'
    s += mode & (1 << shift) ? 'x' : '-'
  }
  return s
}

function onRemoteDragOver(e: DragEvent): void {
  e.preventDefault()
  if (e.dataTransfer) e.dataTransfer.dropEffect = 'copy'
  dragOver.value = true
}

function onRemoteDragLeave(e: DragEvent): void {
  const related = e.relatedTarget as Node | null
  if (related && (e.currentTarget as HTMLElement).contains(related)) return
  dragOver.value = false
}

/** 远程区域接收拖入：本地窗格条目或系统文件 → 上传到当前目录 */
function onRemoteDrop(e: DragEvent): void {
  e.preventDefault()
  dragOver.value = false
  if (isOurDrag(e)) {
    const data = readDragPayload(e)
    if (!data || data.kind !== 'local') return
    if (data.isDirectory) {
      ElMessage.warning(t('sftp.dirTransferUnsupported'))
      return
    }
    void transferStore.upload(
      props.connectionId,
      data.path,
      joinPosix(currentPath.value, data.name)
    )
    return
  }
  const files = e.dataTransfer?.files
  if (!files) return
  for (const file of Array.from(files)) {
    const localPath = window.api.getPathForFile(file)
    void transferStore.upload(
      props.connectionId,
      localPath,
      joinPosix(currentPath.value, file.name)
    )
  }
}

const pathParts = computed(() => {
  const parts = currentPath.value.split('/').filter(Boolean)
  return parts.map((p, i) => ({
    name: p,
    path: '/' + parts.slice(0, i + 1).join('/')
  }))
})

/** 传输记录抽屉 */
const recordsVisible = ref(false)
const recordFilter = ref<'all' | 'download' | 'upload'>('all')
const RECORD_FILTERS = [
  { value: 'all', label: 'sftp.recordsFilterAll' },
  { value: 'download', label: 'sftp.recordsFilterDownload' },
  { value: 'upload', label: 'sftp.recordsFilterUpload' }
] as const

/** 记录状态 → 徽章配色（failed 与渲染层 error 同为失败态） */
function recordStatusClass(status: string): string {
  if (status === 'done') return 'status-done'
  if (status === 'canceled') return 'status-canceled'
  return 'status-danger'
}

const filteredRecords = computed(() => {
  const all = transferStore.records
  if (recordFilter.value === 'all') return all
  return all.filter((r) => r.direction === recordFilter.value)
})

const hasFinishedTransfers = computed(() =>
  transferStore.transfers.some((t) => t.status !== 'running')
)

/**
 * 传输失败主动提示：用户不用盯着进度条猜发生了什么。
 * 失败原因来自主进程（可能是超限、权限、连接中断等），原样透出。
 */
watch(
  () => transferStore.lastFailure,
  (failure) => {
    if (!failure) return
    ElMessage.error(t('sftp.transferFailedToast', { name: failure.name, err: failure.error }))
    transferStore.clearLastFailure()
  }
)

function transferStatusLabel(status: string): string {
  switch (status) {
    case 'queued':
      return t('sftp.statusQueued')
    case 'running':
      return t('sftp.statusRunning')
    case 'paused':
      return t('sftp.statusPaused')
    case 'done':
      return t('sftp.statusDone')
    case 'error':
    case 'failed':
      return t('sftp.statusError')
    case 'canceled':
      return t('sftp.statusCanceled')
    default:
      return status
  }
}

function formatTime(ts: number): string {
  if (!ts) return ''
  const d = new Date(ts)
  const pad = (n: number): string => String(n).padStart(2, '0')
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(d.getHours())}:${pad(
    d.getMinutes()
  )}:${pad(d.getSeconds())}`
}

function openRecords(): void {
  recordsVisible.value = true
  void transferStore.loadRecords()
}

async function revealTransfer(localPath: string): Promise<void> {
  const ok = await transferStore.reveal(localPath)
  if (!ok) ElMessage.warning(t('sftp.recordsMissing'))
}

async function removeRecord(id: string): Promise<void> {
  await transferStore.removeRecord(id)
}

async function clearAllRecords(): Promise<void> {
  await transferStore.clearRecords()
}

function onGlobalClick(): void {
  if (contextMenu.value.visible) contextMenu.value.visible = false
}

let unsubSearch: (() => void) | null = null

onMounted(() => {
  document.addEventListener('click', onGlobalClick)
  unsubSearch = window.api.onSftpSearch(onSearchEvent)
  // 持久化的双栏偏好：挂载时通知外层调整宽度
  if (dualPane.value) emit('dual-pane-change', true)
})

onUnmounted(() => {
  document.removeEventListener('click', onGlobalClick)
  unsubSearch?.()
  cancelAutoSearch()
  void stopSearch()
})

// Watch connection changes
watch(
  () => props.connectionId,
  () => {
    currentPath.value = '/'
    treeItems.value = []
    listEntries.value = []
    selectedPath.value = null
    clearSearch()
    void refreshTree()
    if (viewMode.value === 'list') void loadList('/')
  },
  { immediate: true }
)
</script>

<template>
  <div class="sftp-panel" @click="onPanelClick">
    <!-- Toolbar -->
    <div class="sftp-toolbar">
      <button
        class="tool-btn"
        :class="{ active: viewMode === 'tree' }"
        :title="t('sftp.treeView')"
        @click.stop="setViewMode('tree')"
      >
        <svg width="16" height="16" viewBox="0 0 16 16" fill="currentColor">
          <rect x="1" y="1" width="5" height="4" rx="1" />
          <rect x="1" y="7" width="5" height="4" rx="1" />
          <rect x="1" y="13" width="5" height="2" rx="0.5" />
          <rect x="8" y="1" width="7" height="2" rx="0.5" />
          <rect x="8" y="5" width="7" height="2" rx="0.5" />
          <rect x="8" y="9" width="7" height="2" rx="0.5" />
          <rect x="8" y="13" width="7" height="2" rx="0.5" />
        </svg>
      </button>
      <button
        class="tool-btn"
        :class="{ active: viewMode === 'list' }"
        :title="t('sftp.listView')"
        @click.stop="setViewMode('list')"
      >
        <svg width="16" height="16" viewBox="0 0 16 16" fill="currentColor">
          <rect x="1" y="2" width="14" height="2" rx="0.5" />
          <rect x="1" y="6" width="14" height="2" rx="0.5" />
          <rect x="1" y="10" width="14" height="2" rx="0.5" />
          <rect x="1" y="14" width="14" height="1" rx="0.5" />
        </svg>
      </button>
      <button
        class="tool-btn"
        :class="{ active: dualPane }"
        :title="t('sftp.dualPane')"
        @click.stop="toggleDualPane"
      >
        <svg
          width="16"
          height="16"
          viewBox="0 0 16 16"
          fill="none"
          stroke="currentColor"
          stroke-width="1.4"
        >
          <rect x="1.5" y="2" width="13" height="12" rx="1.5" />
          <path d="M8 2v12" />
        </svg>
      </button>
      <div class="toolbar-sep" />
      <button class="tool-btn" :title="t('sftp.upload')" @click.stop="uploadFiles">
        <svg
          width="16"
          height="16"
          viewBox="0 0 16 16"
          fill="none"
          stroke="currentColor"
          stroke-width="1.5"
        >
          <path d="M8 12V3M4 6l4-4 4 4" />
          <path d="M2 12v2h12v-2" />
        </svg>
      </button>
      <button class="tool-btn" :title="t('sftp.newFolder')" @click.stop="doCreateFolder">
        <svg
          width="16"
          height="16"
          viewBox="0 0 16 16"
          fill="none"
          stroke="currentColor"
          stroke-width="1.5"
        >
          <path d="M2 4h4l2 2h6v7H2V4z" />
          <path d="M8 9v4M6 11h4" />
        </svg>
      </button>
      <button class="tool-btn" :title="t('sftp.records')" @click.stop="openRecords">
        <svg
          width="16"
          height="16"
          viewBox="0 0 16 16"
          fill="none"
          stroke="currentColor"
          stroke-width="1.5"
        >
          <circle cx="8" cy="8" r="6" />
          <path d="M8 4.5V8l2.5 1.5" />
        </svg>
      </button>
      <div class="toolbar-sep" />
      <button
        class="tool-btn ai-entry-btn"
        :class="{ active: aiOpen }"
        :title="t('sftpAi.entry')"
        @click.stop="toggleAiBar"
      >
        <svg width="15" height="15" viewBox="0 0 16 16" fill="currentColor" aria-hidden="true">
          <path d="M8 1.5l1.5 4.9L14.5 8l-5 1.6L8 14.5 6.5 9.6 1.5 8l5-1.6z" />
        </svg>
        <span class="ai-entry-text">{{ t('sftpAi.entry') }}</span>
      </button>
    </div>

    <!-- AI 助理（自然语言文件任务） -->
    <SftpAiBar
      v-if="aiOpen"
      :connection-id="connectionId"
      :cwd="currentPath"
      @close="aiOpen = false"
    />

    <!-- Breadcrumb -->
    <div class="sftp-breadcrumb">
      <button class="breadcrumb-btn" :title="t('sftp.goRoot')" @click.stop="navigateTo('/')">
        <svg width="14" height="14" viewBox="0 0 16 16" fill="currentColor">
          <path d="M2 3h5l2 2h5v8H2V3z" />
        </svg>
      </button>
      <span class="breadcrumb-path">
        <span class="breadcrumb-root" @click.stop="navigateTo('/')">/</span>
        <template v-for="part in pathParts" :key="part.path">
          <span class="breadcrumb-sep">&gt;</span>
          <span class="breadcrumb-part" @click.stop="navigateTo(part.path)">{{ part.name }}</span>
        </template>
      </span>
      <button class="breadcrumb-btn" :title="t('sftp.refresh')" @click.stop="doRefresh">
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
      <!-- 放大镜：点开搜索框 -->
      <button
        class="breadcrumb-btn search-toggle"
        :class="{ active: searchOpen }"
        :title="searchOpen ? t('sftp.searchClose') : t('sftp.searchOpen')"
        @click.stop="toggleSearchBox"
      >
        <svg
          width="14"
          height="14"
          viewBox="0 0 16 16"
          fill="none"
          stroke="currentColor"
          stroke-width="1.5"
        >
          <circle cx="7" cy="7" r="4.5" />
          <path d="M10.5 10.5L14 14" />
        </svg>
      </button>
    </div>

    <!-- 文件名搜索 -->
    <div v-show="searchOpen" class="sftp-search">
      <div class="search-field">
        <svg
          class="search-icon"
          width="14"
          height="14"
          viewBox="0 0 16 16"
          fill="none"
          stroke="currentColor"
          stroke-width="1.5"
        >
          <circle cx="7" cy="7" r="4.5" />
          <path d="M10.5 10.5L14 14" />
        </svg>
        <input
          ref="searchInputRef"
          v-model="searchKeyword"
          class="search-input"
          type="text"
          :placeholder="t('sftp.searchPlaceholder')"
          @keyup.enter="startSearch"
          @keyup.esc="clearSearch"
        />
        <button
          v-if="searchKeyword"
          class="search-clear"
          :title="t('sftp.searchClear')"
          @click.stop="clearSearch"
        >
          ×
        </button>
      </div>
      <!-- 搜索范围：当前目录 / 全盘，当前选中项高亮 -->
      <div class="search-scope" role="group" :aria-label="t('sftp.searchScopeLabel')">
        <button
          class="scope-opt"
          :class="{ active: searchScope === 'current' }"
          :title="t('sftp.searchScopeCurrent')"
          @click.stop="setSearchScope('current')"
        >
          {{ t('sftp.searchScopeCurrent') }}
        </button>
        <button
          class="scope-opt"
          :class="{ active: searchScope === 'root' }"
          :title="t('sftp.searchScopeRoot')"
          @click.stop="setSearchScope('root')"
        >
          {{ t('sftp.searchScopeRoot') }}
        </button>
      </div>
      <button
        v-if="searching"
        class="search-btn stop"
        :title="t('sftp.searchStop')"
        @click.stop="stopSearch"
      >
        {{ t('sftp.searchStop') }}
      </button>
      <button v-else class="search-btn" :title="t('sftp.search')" @click.stop="startSearch">
        {{ t('sftp.search') }}
      </button>
    </div>

    <!-- Body：双栏时左侧本地窗格 + 右侧远程树 -->
    <div class="sftp-body">
      <LocalFilePane v-show="dualPane" @download="onPaneDownload" />
      <div
        class="sftp-remote"
        :class="{ 'drag-over': dragOver }"
        @dragover="onRemoteDragOver"
        @dragleave="onRemoteDragLeave"
        @drop.prevent="onRemoteDrop"
      >
        <!-- Tree -->
        <div class="sftp-tree">
          <template v-if="searchActive">
            <div class="search-status">
              <span>{{
                t('sftp.searchResultCount', { n: searchResults.length, root: searchRootPath })
              }}</span>
              <span v-if="searching" class="search-status-running">{{ t('sftp.searching') }}</span>
              <span v-else-if="searchStopped" class="search-status-warn">{{
                t('sftp.searchStopped')
              }}</span>
              <span v-else-if="searchTruncated" class="search-status-warn">{{
                t('sftp.searchTruncated')
              }}</span>
            </div>
            <div v-if="!searching && searchResults.length === 0" class="tree-empty">
              {{ t('sftp.searchNoResult') }}
            </div>
            <div
              v-for="entry in searchResults"
              :key="entry.path"
              class="tree-item search-result"
              :class="{ 'is-dir': entry.isDirectory }"
              draggable="true"
              @dragstart="onRemoteDragStart($event, entry)"
              @click.stop="onSearchResultClick(entry)"
              @contextmenu.stop="onSearchResultContextMenu($event, entry)"
            >
              <span class="tree-icon">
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
              <span class="search-result-main">
                <span class="tree-name">
                  <template v-for="(part, i) in highlightParts(entry.name)" :key="i">
                    <span :class="part.hit ? 'search-hit' : ''">{{ part.text }}</span>
                  </template>
                </span>
                <span class="search-result-dir" :title="resultDir(entry)">{{
                  '\u200E' + resultDir(entry)
                }}</span>
              </span>
              <span v-if="!entry.isDirectory && entry.size > 0" class="tree-size">{{
                formatSize(entry.size)
              }}</span>
            </div>
          </template>
          <template v-else-if="viewMode === 'list'">
            <div class="list-header">
              <span class="list-head-icon" />
              <span class="list-head-name">{{ t('sftp.colName') }}</span>
              <span class="tree-size">{{ t('sftp.colSize') }}</span>
              <span class="tree-mode">{{ t('sftp.colMode') }}</span>
              <span class="list-mtime">{{ t('sftp.colMtime') }}</span>
            </div>
            <div v-if="listEntries.length === 0" class="tree-empty">{{ t('sftp.emptyDir') }}</div>
            <div
              v-for="entry in listEntries"
              :key="entry.path"
              class="tree-item list-row"
              :class="{
                selected: selectedPath === entry.path,
                'is-dir': entry.isDirectory
              }"
              :title="entry.path"
              draggable="true"
              @dragstart="onRemoteDragStart($event, entry)"
              @click.stop="onTreeClick(entry)"
              @dblclick.stop="onTreeDblclick(entry)"
              @contextmenu.stop="onContextMenu($event, entry)"
            >
              <span class="tree-icon">
                <svg
                  v-if="isSymlinkMode(entry.mode)"
                  width="14"
                  height="14"
                  viewBox="0 0 16 16"
                  fill="none"
                  stroke="currentColor"
                  stroke-width="1.2"
                >
                  <path d="M6 10l4-4M6 6h4v4" />
                </svg>
                <svg
                  v-else-if="entry.isDirectory"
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
              <span class="tree-name">{{ entry.name }}</span>
              <span class="tree-size">{{ entry.isDirectory ? '' : formatSize(entry.size) }}</span>
              <span class="tree-mode">{{ formatMode(entry.mode, entry.isDirectory) }}</span>
              <span class="list-mtime">{{ formatMtime(entry.mtime) }}</span>
            </div>
          </template>
          <template v-else>
            <div v-if="treeItems.length === 0" class="tree-empty">{{ t('sftp.emptyDir') }}</div>
            <div
              v-for="item in treeItems"
              :key="item.path"
              class="tree-item"
              :class="{
                selected: selectedPath === item.path,
                'is-dir': item.isDirectory
              }"
              :style="{ paddingLeft: `${item.depth * 20 + 8}px` }"
              draggable="true"
              @dragstart="onRemoteDragStart($event, item)"
              @click.stop="onTreeClick(item)"
              @dblclick.stop="onTreeDblclick(item)"
              @contextmenu.stop="onContextMenu($event, item)"
            >
              <span
                class="tree-arrow"
                @click.stop="item.isDirectory ? toggleExpand(item) : undefined"
              >
                <template v-if="item.isDirectory">
                  <span v-if="item.loading" class="tree-spinner" />
                  <svg
                    v-else-if="item.expanded"
                    width="10"
                    height="10"
                    viewBox="0 0 10 10"
                    fill="currentColor"
                  >
                    <path d="M2 3l3 4 3-4z" />
                  </svg>
                  <svg v-else width="10" height="10" viewBox="0 0 10 10" fill="currentColor">
                    <path d="M3 2l4 3-4 3z" />
                  </svg>
                </template>
              </span>
              <span class="tree-icon">
                <template v-if="item.isSymlink">
                  <svg
                    width="14"
                    height="14"
                    viewBox="0 0 16 16"
                    fill="none"
                    stroke="currentColor"
                    stroke-width="1.2"
                  >
                    <path d="M6 10l4-4M6 6h4v4" />
                  </svg>
                </template>
                <template v-else-if="item.isDirectory">
                  <svg
                    width="14"
                    height="14"
                    viewBox="0 0 16 16"
                    fill="currentColor"
                    class="icon-folder"
                  >
                    <path d="M2 3h5l2 2h5v8H2V3z" />
                  </svg>
                </template>
                <template v-else>
                  <svg
                    width="14"
                    height="14"
                    viewBox="0 0 16 16"
                    fill="currentColor"
                    class="icon-file"
                  >
                    <path d="M4 1h5l4 4v10H4V1z" />
                  </svg>
                </template>
              </span>
              <span class="tree-name">
                {{ item.name }}
                <span v-if="item.isSymlink" class="tree-symlink">→ {{ basename(item.path) }}</span>
              </span>
              <span v-if="!item.isDirectory" class="tree-size">{{ formatSize(item.size) }}</span>
              <span class="tree-mode">{{ formatMode(item.mode, item.isDirectory) }}</span>
            </div>
          </template>
        </div>
      </div>
    </div>

    <!-- Transfers -->
    <div v-if="transferStore.transfers.length > 0" class="transfer-list">
      <div class="transfer-head">
        <span class="transfer-head-title">{{ t('sftp.transfers') }}</span>
        <el-button
          size="small"
          text
          :disabled="!hasFinishedTransfers"
          @click="transferStore.clearFinished()"
        >
          {{ t('sftp.transferClear') }}
        </el-button>
      </div>
      <div
        v-for="tr in transferStore.transfers"
        :key="tr.id"
        class="transfer-item"
        :class="`transfer-${tr.status}`"
      >
        <span class="transfer-name" :title="tr.remotePath">{{ tr.name }}</span>
        <el-progress
          v-if="tr.status === 'running' || tr.status === 'paused'"
          class="transfer-progress"
          :percentage="
            tr.total > 0 ? Math.min(100, Math.round((tr.transferred / tr.total) * 100)) : 0
          "
          :stroke-width="6"
          :show-text="false"
        />
        <span v-else class="transfer-status" :class="`transfer-status-${tr.status}`">
          {{ transferStatusLabel(tr.status) }}
        </span>
        <span class="transfer-size">
          {{ formatSize(tr.transferred) }}{{ tr.total > 0 ? ` / ${formatSize(tr.total)}` : '' }}
        </span>
        <el-button
          v-if="tr.status === 'running'"
          size="small"
          text
          @click="transferStore.pause(tr.id)"
        >
          {{ t('sftp.pause') }}
        </el-button>
        <el-button
          v-if="tr.status === 'paused'"
          size="small"
          text
          @click="transferStore.resume(tr.id)"
        >
          {{ t('sftp.resume') }}
        </el-button>
        <el-button
          v-if="tr.status === 'running' || tr.status === 'queued' || tr.status === 'paused'"
          size="small"
          text
          type="danger"
          @click="transferStore.cancel(tr.id)"
        >
          {{ t('common.cancel') }}
        </el-button>
        <el-button
          v-if="tr.status === 'error'"
          size="small"
          text
          @click="transferStore.retry(tr.id)"
        >
          {{ t('sftp.retry') }}
        </el-button>
        <el-button
          v-else-if="tr.direction === 'download' && tr.status === 'done'"
          size="small"
          text
          @click="revealTransfer(tr.localPath)"
        >
          {{ t('sftp.reveal') }}
        </el-button>
        <span v-if="tr.error" class="transfer-error" :title="tr.error">{{ tr.error }}</span>
      </div>
    </div>

    <!-- Context Menu -->
    <div
      v-if="contextMenu.visible"
      class="context-menu"
      :style="{ left: contextMenu.x + 'px', top: contextMenu.y + 'px' }"
      @click.stop
    >
      <div class="ctx-item" @click.stop="doRefresh">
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
        {{ t('sftp.refresh') }}
      </div>
      <div class="ctx-item" @click.stop="doUpload">
        <svg
          width="14"
          height="14"
          viewBox="0 0 16 16"
          fill="none"
          stroke="currentColor"
          stroke-width="1.5"
        >
          <path d="M8 12V3M4 6l4-4 4 4" />
          <path d="M2 12v2h12v-2" />
        </svg>
        {{ t('sftp.upload') }}
      </div>
      <div class="ctx-item" @click.stop="doCreateFolder">
        <svg
          width="14"
          height="14"
          viewBox="0 0 16 16"
          fill="none"
          stroke="currentColor"
          stroke-width="1.5"
        >
          <path d="M2 4h4l2 2h6v7H2V4z" />
          <path d="M8 9v4M6 11h4" />
        </svg>
        {{ t('sftp.newFolder') }}
      </div>
      <div class="ctx-sep" />
      <div
        class="ctx-item"
        :class="{ disabled: !contextMenu.item || contextMenu.item.isDirectory }"
        @click.stop="openEditor(contextMenu.item)"
      >
        <svg
          width="14"
          height="14"
          viewBox="0 0 16 16"
          fill="none"
          stroke="currentColor"
          stroke-width="1.5"
        >
          <path d="M11 2l3 3-8 8H3v-3l8-8z" />
        </svg>
        {{ t('sftp.edit') }}
      </div>
      <div
        class="ctx-item"
        :class="{ disabled: !contextMenu.item || contextMenu.item.isDirectory }"
        @click.stop="doPreview"
      >
        <svg
          width="14"
          height="14"
          viewBox="0 0 16 16"
          fill="none"
          stroke="currentColor"
          stroke-width="1.5"
        >
          <circle cx="8" cy="8" r="2.5" />
          <path d="M1.5 8S4 3.5 8 3.5 14.5 8 14.5 8 12 12.5 8 12.5 1.5 8 1.5 8z" />
        </svg>
        {{ t('sftp.preview') }}
      </div>
      <div
        class="ctx-item"
        :class="{ disabled: !contextMenu.item || !contextMenu.item.isDirectory }"
        @click.stop="doDirSize"
      >
        <svg
          width="14"
          height="14"
          viewBox="0 0 16 16"
          fill="none"
          stroke="currentColor"
          stroke-width="1.5"
        >
          <path d="M2 13V4h5l2 2h5v7H2z" />
          <path d="M6 10h4M6 8h4" />
        </svg>
        {{ t('sftp.sizeStat') }}
      </div>
      <div class="ctx-sep" />
      <div
        class="ctx-item"
        :class="{ disabled: !contextMenu.item || contextMenu.item.isDirectory }"
        @click.stop="doDownload"
      >
        <svg
          width="14"
          height="14"
          viewBox="0 0 16 16"
          fill="none"
          stroke="currentColor"
          stroke-width="1.5"
        >
          <path d="M8 3v9M4 9l4 4 4-4" />
          <path d="M2 12v2h12v-2" />
        </svg>
        {{ t('sftp.download') }}
      </div>
      <div class="ctx-item" :class="{ disabled: !contextMenu.item }" @click.stop="doCopyPath">
        <svg
          width="14"
          height="14"
          viewBox="0 0 16 16"
          fill="none"
          stroke="currentColor"
          stroke-width="1.5"
        >
          <rect x="5" y="5" width="9" height="9" rx="1" />
          <path d="M3 11V3h8" />
        </svg>
        {{ t('sftp.copyPath') }}
      </div>
      <div class="ctx-sep" />
      <div
        class="ctx-item ctx-danger"
        :class="{ disabled: !contextMenu.item }"
        @click.stop="doDelete"
      >
        <svg
          width="14"
          height="14"
          viewBox="0 0 16 16"
          fill="none"
          stroke="currentColor"
          stroke-width="1.5"
        >
          <path
            d="M3 4h10M6 4V3a1 1 0 0 1 1-1h2a1 1 0 0 1 1 1v1M5 4v9a1 1 0 0 0 1 1h4a1 1 0 0 0 1-1V4"
          />
        </svg>
        {{ t('common.delete') }}
      </div>
    </div>

    <!-- Preview Dialog -->
    <el-dialog v-model="previewVisible" :title="previewTitle" width="70%" top="6vh">
      <pre class="preview-text">{{ previewText }}</pre>
    </el-dialog>

    <!-- 远程文件编辑器 -->
    <SftpEditorDialog v-model="editorVisible" :connection-id="connectionId" :path="editorPath" />

    <!-- 传输记录抽屉 -->
    <el-drawer
      v-model="recordsVisible"
      :title="t('sftp.recordsTitle')"
      size="520px"
      direction="rtl"
    >
      <div class="records-toolbar">
        <div class="records-filter" role="group">
          <button
            v-for="opt in RECORD_FILTERS"
            :key="opt.value"
            class="records-filter-opt"
            :class="{ active: recordFilter === opt.value }"
            @click="recordFilter = opt.value"
          >
            {{ t(opt.label) }}
          </button>
        </div>
        <button class="records-clear" :disabled="!filteredRecords.length" @click="clearAllRecords">
          {{ t('sftp.recordsClear') }}
        </button>
      </div>
      <div v-if="!filteredRecords.length" class="records-empty">
        <svg
          width="28"
          height="28"
          viewBox="0 0 16 16"
          fill="none"
          stroke="currentColor"
          stroke-width="1.2"
        >
          <circle cx="8" cy="8" r="6" />
          <path d="M8 4.5V8l2.5 1.5" />
        </svg>
        <span>{{ t('sftp.recordsEmpty') }}</span>
      </div>
      <div v-for="rec in filteredRecords" :key="rec.id" class="record-item">
        <span class="record-dir" :class="rec.direction">
          <svg
            v-if="rec.direction === 'download'"
            width="13"
            height="13"
            viewBox="0 0 16 16"
            fill="none"
            stroke="currentColor"
            stroke-width="1.6"
          >
            <path d="M8 3v9M4 8l4 4 4-4" />
            <path d="M3 14h10" />
          </svg>
          <svg
            v-else
            width="13"
            height="13"
            viewBox="0 0 16 16"
            fill="none"
            stroke="currentColor"
            stroke-width="1.6"
          >
            <path d="M8 12V3M4 7l4-4 4 4" />
            <path d="M3 14h10" />
          </svg>
        </span>
        <div class="record-body">
          <div class="record-head">
            <span class="record-name" :title="rec.remotePath">{{ rec.name }}</span>
            <span class="record-status" :class="recordStatusClass(rec.status)">
              {{ transferStatusLabel(rec.status) }}
            </span>
          </div>
          <div class="record-meta">
            <span>{{
              rec.direction === 'download'
                ? t('sftp.recordsFilterDownload')
                : t('sftp.recordsFilterUpload')
            }}</span>
            <span class="record-dot">·</span>
            <span>{{ formatTime(rec.startedAt) }}</span>
            <span class="record-dot">·</span>
            <span>{{ formatSize(rec.total || rec.transferred) }}</span>
            <span class="record-actions">
              <button
                v-if="rec.direction === 'download' && rec.status === 'done'"
                class="record-act"
                :title="t('sftp.reveal')"
                @click="revealTransfer(rec.localPath)"
              >
                <svg
                  width="13"
                  height="13"
                  viewBox="0 0 16 16"
                  fill="none"
                  stroke="currentColor"
                  stroke-width="1.5"
                >
                  <path d="M2 4h4l2 2h6v7H2V4z" />
                </svg>
              </button>
              <button
                class="record-act danger"
                :title="t('sftp.recordsDelete')"
                @click="removeRecord(rec.id)"
              >
                <svg
                  width="13"
                  height="13"
                  viewBox="0 0 16 16"
                  fill="none"
                  stroke="currentColor"
                  stroke-width="1.5"
                >
                  <path
                    d="M3 4h10M6 4V3a1 1 0 0 1 1-1h2a1 1 0 0 1 1 1v1M5 4v9a1 1 0 0 0 1 1h4a1 1 0 0 0 1-1V4"
                  />
                </svg>
              </button>
            </span>
          </div>
          <div class="record-path" :title="rec.localPath">{{ rec.localPath }}</div>
          <div v-if="rec.error" class="record-error" :title="rec.error">{{ rec.error }}</div>
        </div>
      </div>
    </el-drawer>
  </div>
</template>

<style scoped>
.sftp-panel {
  display: flex;
  flex-direction: column;
  flex: 1;
  min-height: 0;
  background: var(--tx-bg);
  position: relative;
  overflow: hidden;
}
/* 双栏：本地窗格 + 远程区并排 */
.sftp-body {
  display: flex;
  flex: 1;
  min-height: 0;
}
.sftp-remote {
  display: flex;
  flex-direction: column;
  flex: 1;
  min-width: 0;
  min-height: 0;
  position: relative;
}
.sftp-remote.drag-over::after {
  content: '松开鼠标上传到当前目录';
  position: absolute;
  inset: 0;
  background: color-mix(in srgb, var(--tx-accent) 10%, transparent);
  border: 2px dashed var(--tx-accent);
  display: flex;
  align-items: center;
  justify-content: center;
  color: var(--tx-accent-hover);
  font-size: 14px;
  z-index: 10;
  pointer-events: none;
}
:lang(en-US) .sftp-remote.drag-over::after {
  content: 'Release to upload to current directory';
}

/* Toolbar */
.sftp-toolbar {
  display: flex;
  align-items: center;
  gap: 2px;
  padding: 6px 8px;
  border-bottom: 1px solid var(--tx-border);
  flex-shrink: 0;
}
.tool-btn {
  display: flex;
  align-items: center;
  justify-content: center;
  width: 30px;
  height: 28px;
  border: none;
  background: transparent;
  color: var(--tx-text-3);
  border-radius: 4px;
  cursor: pointer;
  transition: all 0.15s;
}
.tool-btn:hover {
  background: var(--tx-hover);
  color: var(--tx-text);
}
.tool-btn.active {
  color: var(--tx-accent);
  background: var(--tx-accent-soft);
}
.toolbar-sep {
  width: 1px;
  height: 18px;
  background: var(--tx-border);
  margin: 0 4px;
}
.ai-entry-btn {
  width: auto;
  gap: 4px;
  padding: 0 8px;
}
.ai-entry-text {
  font-size: 12px;
  line-height: 1;
}

/* Breadcrumb */
.sftp-breadcrumb {
  display: flex;
  align-items: center;
  gap: 4px;
  padding: 6px 8px;
  border-bottom: 1px solid var(--tx-border);
  flex-shrink: 0;
  font-size: 13px;
}
.breadcrumb-btn {
  display: flex;
  align-items: center;
  justify-content: center;
  width: 26px;
  height: 26px;
  border: none;
  background: transparent;
  color: var(--tx-text-3);
  border-radius: 4px;
  cursor: pointer;
  flex-shrink: 0;
}
.breadcrumb-btn:hover {
  background: var(--tx-hover);
  color: var(--tx-text);
}
/* 搜索放大镜：展开时高亮，提示当前处于搜索状态 */
.search-toggle.active {
  background: var(--tx-accent-soft);
  color: var(--tx-accent);
}
.breadcrumb-path {
  flex: 1;
  display: flex;
  align-items: center;
  gap: 4px;
  overflow-x: auto;
  white-space: nowrap;
  min-width: 0;
}
.breadcrumb-root {
  color: var(--tx-text-2);
  cursor: pointer;
  padding: 2px 4px;
  border-radius: 3px;
}
.breadcrumb-root:hover {
  background: var(--tx-hover);
  color: var(--tx-accent-hover);
}
.breadcrumb-sep {
  color: var(--tx-text-3);
  font-size: 11px;
}
.breadcrumb-part {
  color: var(--tx-text-2);
  cursor: pointer;
  padding: 2px 4px;
  border-radius: 3px;
}
.breadcrumb-part:hover {
  background: var(--tx-hover);
  color: var(--tx-accent-hover);
}

/* 文件名搜索 */
.sftp-search {
  /* 两行固定网格：输入框独占一行，范围与搜索按钮各占一角。
     面板被拉窄时不会互相挤压或被裁掉。 */
  display: grid;
  grid-template-columns: 1fr auto;
  grid-template-areas:
    'field field'
    'scope btn';
  align-items: center;
  gap: 6px;
  padding: 6px 8px;
  border-bottom: 1px solid var(--tx-border);
  flex-shrink: 0;
}
.search-field {
  grid-area: field;
  flex: 1;
  min-width: 0;
  display: flex;
  align-items: center;
  gap: 6px;
  height: 26px;
  padding: 0 6px 0 8px;
  border: 1px solid var(--tx-border);
  border-radius: var(--tx-radius-sm);
  background: var(--tx-bg);
  color: var(--tx-text-3);
}
.search-field:focus-within {
  border-color: var(--tx-accent);
}
.search-icon {
  flex-shrink: 0;
}
.search-input {
  flex: 1;
  min-width: 0;
  border: none;
  outline: none;
  background: transparent;
  color: var(--tx-text);
  font: inherit;
  font-size: 13px;
}
.search-input::placeholder {
  color: var(--tx-text-3);
}
.search-clear {
  flex-shrink: 0;
  width: 16px;
  height: 16px;
  padding: 0;
  border: none;
  border-radius: 3px;
  background: transparent;
  color: var(--tx-text-3);
  font-size: 14px;
  line-height: 1;
  cursor: pointer;
}
.search-clear:hover {
  background: var(--tx-hover);
  color: var(--tx-text);
}
.search-scope {
  grid-area: scope;
  justify-self: start;
  display: inline-flex;
  flex-shrink: 0;
  height: 26px;
  border: 1px solid var(--tx-border);
  border-radius: var(--tx-radius-sm);
  background: var(--tx-bg);
  overflow: hidden;
}
.scope-opt {
  border: none;
  background: transparent;
  color: var(--tx-text-3);
  font: inherit;
  font-size: var(--tx-font-xs);
  padding: 0 8px;
  cursor: pointer;
  white-space: nowrap;
}
.scope-opt:hover {
  color: var(--tx-text);
}
.scope-opt.active {
  background: var(--tx-accent-soft);
  color: var(--tx-accent);
  font-weight: 500;
}
.search-btn {
  grid-area: btn;
  justify-self: end;
  flex-shrink: 0;
  height: 26px;
  padding: 0 10px;
  border: 1px solid transparent;
  border-radius: var(--tx-radius-sm);
  background: var(--tx-accent);
  color: var(--tx-on-accent);
  font: inherit;
  font-size: var(--tx-font-xs);
  cursor: pointer;
}
.search-btn:hover {
  background: var(--tx-accent-hover);
}
.search-btn.stop {
  background: var(--tx-fill);
  border-color: var(--tx-border);
  color: var(--tx-text-2);
}
.search-btn.stop:hover {
  background: var(--tx-hover);
  color: var(--tx-text);
}

/* 搜索结果 */
.search-status {
  display: flex;
  align-items: center;
  gap: 8px;
  padding: 6px 10px;
  border-bottom: 1px solid var(--tx-border);
  color: var(--tx-text-3);
  font-size: var(--tx-font-xs);
}
.search-status-running {
  color: var(--tx-accent);
}
.search-status-warn {
  color: var(--tx-warning);
}
/* 窄面板下文件名被压缩得看不清，改为「名称一行 + 路径一行」两行排布 */
.search-result {
  height: auto;
  min-height: 30px;
  align-items: flex-start;
  padding: 4px 8px;
}
.search-result .tree-icon {
  margin-top: 3px;
}
.search-result-main {
  flex: 1;
  min-width: 0;
  display: flex;
  flex-direction: column;
  gap: 1px;
}
.search-result-main .tree-name {
  flex: none;
}
.search-hit {
  color: var(--tx-accent-hover);
  background: var(--tx-accent-soft);
  border-radius: 2px;
}
/* 路径过长时从左侧省略：direction:rtl 把省略号放到行尾（左侧） */
.search-result-dir {
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  direction: rtl;
  text-align: left;
  color: var(--tx-text-3);
  font-size: 11px;
}

/* Tree */
.sftp-tree {
  flex: 1;
  overflow-y: auto;
  overflow-x: hidden;
  min-height: 0;
}
.tree-empty {
  padding: 30px;
  text-align: center;
  color: var(--tx-text-3);
  font-size: 13px;
}
.tree-item {
  display: flex;
  align-items: center;
  gap: 4px;
  height: 30px;
  cursor: pointer;
  user-select: none;
  white-space: nowrap;
  border-left: 3px solid transparent;
  transition: background 0.1s;
}
.tree-item:hover {
  background: var(--tx-hover);
}
.tree-item.selected {
  background: var(--tx-accent-soft);
  border-left-color: var(--tx-accent);
}
.tree-arrow {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 16px;
  height: 16px;
  flex-shrink: 0;
  color: var(--tx-text-3);
}
.tree-spinner {
  display: inline-block;
  width: 10px;
  height: 10px;
  border: 2px solid var(--tx-border);
  border-top-color: var(--tx-accent);
  border-radius: 50%;
  animation: spin 0.6s linear infinite;
}
@keyframes spin {
  to {
    transform: rotate(360deg);
  }
}
.tree-icon {
  display: inline-flex;
  align-items: center;
  flex-shrink: 0;
  color: var(--tx-text-2);
}
.icon-folder {
  color: var(--tx-warning);
}
.icon-file {
  color: var(--tx-text-3);
}
.tree-name {
  flex: 1;
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  font-size: 13px;
  color: var(--tx-text);
}
.tree-symlink {
  color: var(--tx-text-3);
  font-size: 11px;
  margin-left: 4px;
}
.tree-size {
  font-size: 11px;
  color: var(--tx-text-3);
  width: 60px;
  text-align: right;
  flex-shrink: 0;
}
.tree-mode {
  font-size: 11px;
  color: var(--tx-text-3);
  width: 75px;
  text-align: right;
  flex-shrink: 0;
  font-family: var(--tx-font-mono);
}

/* 列表视图：当前目录平铺，列宽与树内行一致 */
.list-header {
  position: sticky;
  top: 0;
  z-index: 1;
  display: flex;
  align-items: center;
  gap: 4px;
  height: 26px;
  padding: 0 8px;
  border-bottom: 1px solid var(--tx-border);
  background: var(--tx-bg);
  color: var(--tx-text-3);
  font-size: 11px;
}
.list-head-icon {
  width: 14px;
  flex-shrink: 0;
}
.list-head-name {
  flex: 1;
  min-width: 0;
}
.list-row {
  padding: 0 8px;
}
.list-mtime {
  width: 78px;
  text-align: right;
  flex-shrink: 0;
  font-size: 11px;
  color: var(--tx-text-3);
}

/* Context Menu */
.context-menu {
  position: fixed;
  z-index: 10000;
  min-width: 180px;
  background: var(--tx-card);
  border: 1px solid var(--tx-border);
  border-radius: 8px;
  box-shadow: var(--tx-shadow-lg);
  padding: 4px 0;
  overflow: hidden;
}
.ctx-item {
  display: flex;
  align-items: center;
  gap: 10px;
  padding: 8px 16px;
  font-size: 13px;
  color: var(--tx-text);
  cursor: pointer;
  transition: background 0.1s;
}
.ctx-item:hover {
  background: var(--tx-hover);
}
.ctx-item.disabled {
  color: var(--tx-text-3);
  cursor: default;
}
.ctx-item.disabled:hover {
  background: transparent;
}
.ctx-danger {
  color: var(--tx-danger);
}
.ctx-danger:hover {
  background: var(--tx-danger-soft);
}
.ctx-sep {
  height: 1px;
  background: var(--tx-border);
  margin: 4px 0;
}

/* Transfers */
.transfer-list {
  border-top: 1px solid var(--tx-border);
  padding: 6px 8px;
  max-height: 120px;
  overflow-y: auto;
  background: var(--tx-panel);
  flex-shrink: 0;
}
.transfer-item {
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  gap: 8px;
  font-size: 12px;
  padding: 2px 0;
}
.transfer-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  padding-bottom: 4px;
  margin-bottom: 2px;
  border-bottom: 1px solid var(--tx-border);
}
.transfer-head-title {
  font-size: 11px;
  color: var(--tx-text-3);
}
.transfer-name {
  width: 100px;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  flex-shrink: 0;
}
.transfer-progress {
  flex: 1;
}
.transfer-size {
  color: var(--tx-text-3);
  white-space: nowrap;
}
.transfer-status {
  white-space: nowrap;
  flex-shrink: 0;
}
.transfer-status-done {
  color: var(--tx-success);
}
.transfer-status-error {
  color: var(--tx-danger);
}
.transfer-status-canceled {
  color: var(--tx-text-3);
}
.transfer-status-running {
  color: var(--tx-accent);
}
.transfer-status-queued {
  color: var(--tx-text-3);
}
.transfer-status-paused {
  color: var(--tx-warning);
}
.transfer-error {
  /* 失败原因独占一行完整显示：原因常被单行省略截掉，用户看不到就等于没告知 */
  flex: 0 0 100%;
  color: var(--tx-danger);
  white-space: normal;
  word-break: break-word;
  line-height: 1.5;
}

/* 传输记录 */
.records-toolbar {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  margin-bottom: 12px;
}
.records-filter {
  display: inline-flex;
  gap: 2px;
  padding: 2px;
  border: 1px solid var(--tx-border);
  border-radius: var(--tx-radius-sm);
  background: var(--tx-bg);
}
.records-filter-opt {
  height: 24px;
  padding: 0 12px;
  border: none;
  border-radius: var(--tx-radius-xs);
  background: transparent;
  color: var(--tx-text-3);
  font: inherit;
  font-size: 12px;
  cursor: pointer;
  transition:
    background 0.12s,
    color 0.12s;
}
.records-filter-opt:hover {
  color: var(--tx-text);
}
.records-filter-opt.active {
  background: var(--tx-accent-soft);
  color: var(--tx-accent);
  font-weight: 500;
}
.records-clear {
  height: 28px;
  padding: 0 10px;
  border: none;
  border-radius: var(--tx-radius-sm);
  background: transparent;
  color: var(--tx-text-3);
  font: inherit;
  font-size: 12px;
  cursor: pointer;
  transition:
    background 0.12s,
    color 0.12s;
}
.records-clear:hover:not(:disabled) {
  background: var(--tx-hover);
  color: var(--tx-text);
}
.records-clear:disabled {
  opacity: 0.45;
  cursor: default;
}
.records-empty {
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: 10px;
  padding: 64px 0;
  color: var(--tx-text-3);
  font-size: 13px;
}
.records-empty svg {
  opacity: 0.5;
}
.record-item {
  display: flex;
  gap: 10px;
  border: 1px solid var(--tx-border);
  border-radius: var(--tx-radius-md);
  padding: 10px 12px;
  margin-bottom: 8px;
  background: var(--tx-card);
  transition: border-color 0.15s;
}
.record-item:hover {
  border-color: color-mix(in srgb, var(--tx-accent) 38%, var(--tx-border));
}
.record-dir {
  display: flex;
  align-items: center;
  justify-content: center;
  width: 26px;
  height: 26px;
  border-radius: var(--tx-radius-md);
  flex-shrink: 0;
  margin-top: 1px;
}
.record-dir.download {
  color: var(--tx-accent);
  background: var(--tx-accent-soft);
}
.record-dir.upload {
  color: var(--tx-success);
  background: var(--tx-success-soft);
}
.record-body {
  flex: 1;
  min-width: 0;
}
.record-head {
  display: flex;
  align-items: center;
  gap: 8px;
}
.record-name {
  flex: 1;
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  color: var(--tx-text);
  font-size: 13px;
  font-weight: 500;
}
.record-status {
  flex-shrink: 0;
  font-size: 11px;
  line-height: 1.7;
  padding: 0 8px;
  border-radius: var(--tx-radius-full);
}
.record-status.status-done {
  color: var(--tx-success);
  background: var(--tx-success-soft);
}
.record-status.status-danger {
  color: var(--tx-danger);
  background: var(--tx-danger-soft);
}
.record-status.status-canceled {
  color: var(--tx-text-3);
  background: var(--tx-fill);
}
.record-meta {
  display: flex;
  align-items: center;
  gap: 6px;
  margin-top: 3px;
  color: var(--tx-text-3);
  font-size: 11px;
}
.record-dot {
  opacity: 0.6;
}
.record-actions {
  margin-left: auto;
  display: flex;
  gap: 2px;
}
.record-act {
  display: flex;
  align-items: center;
  justify-content: center;
  width: 22px;
  height: 22px;
  border: none;
  border-radius: var(--tx-radius-xs);
  background: transparent;
  color: var(--tx-text-3);
  cursor: pointer;
  transition:
    background 0.12s,
    color 0.12s;
}
.record-act:hover {
  background: var(--tx-hover);
  color: var(--tx-text);
}
.record-act.danger:hover {
  background: var(--tx-danger-soft);
  color: var(--tx-danger);
}
.record-path {
  margin-top: 3px;
  color: var(--tx-text-3);
  font-size: 11px;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.record-error {
  margin-top: 3px;
  color: var(--tx-danger);
  font-size: 11px;
  line-height: 1.5;
  word-break: break-word;
}

/* Preview */
.preview-text {
  max-height: 60vh;
  overflow: auto;
  margin: 0;
  font-size: 12px;
  line-height: 1.5;
  background: var(--tx-fill);
  color: var(--tx-text);
  padding: 12px;
  border-radius: 4px;
  white-space: pre-wrap;
  word-break: break-all;
}
</style>
