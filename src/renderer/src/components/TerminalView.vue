<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import { Terminal } from '@xterm/xterm'
import { FitAddon } from '@xterm/addon-fit'
import { SearchAddon } from '@xterm/addon-search'
import { Snippet, TerminalCursorStyle } from '@shared/types'
import { registerTerminalSearch, terminalSearchResult } from '../utils/terminalSearch'
import { useSnippetStore } from '../stores/snippets'
import { useSettingsStore } from '../stores/settings'
import { executeSnippet } from '../snippets/execute'
import { t } from '../i18n'
import { onThemeChange, themeTokensOrDefault } from '../theme'
import { buildSearchDecorations, buildXtermTheme } from '../theme/xtermTheme'
import { dispatchSessionInput } from '../workspace/broadcast'
import { ZmodemClient, ZmodemState } from '../utils/zmodem'
import ZmodemOverlay from './ZmodemOverlay.vue'
import '@xterm/xterm/css/xterm.css'

const props = defineProps<{
  sessionId: string
  interactive?: boolean
  broadcastTargets?: string[]
}>()
const emit = defineEmits<{ explain: [text: string] }>()

const snippetStore = useSnippetStore()
const settingsStore = useSettingsStore()

const DEFAULT_TERM_FONT_FAMILY = 'Menlo, Monaco, "Courier New", monospace'

interface TerminalAppearance {
  fontFamily: string
  fontSize: number
  lineHeight: number
  cursorStyle: TerminalCursorStyle
  cursorBlink: boolean
}

function appearanceFromSettings(): TerminalAppearance {
  const s = settingsStore.settings
  return {
    fontFamily: s?.terminalFontFamily || DEFAULT_TERM_FONT_FAMILY,
    fontSize: s?.terminalFontSize ?? 13,
    lineHeight: s?.terminalLineHeight ?? 1.2,
    cursorStyle: s?.terminalCursorStyle ?? 'block',
    cursorBlink: s?.terminalCursorBlink ?? true
  }
}

watch(
  () => {
    const s = settingsStore.settings
    return s
      ? ([
          s.terminalFontFamily,
          s.terminalFontSize,
          s.terminalLineHeight,
          s.terminalCursorStyle,
          s.terminalCursorBlink
        ] as const)
      : null
  },
  () => {
    if (!term) return
    const appearance = appearanceFromSettings()
    term.options.fontFamily = appearance.fontFamily
    term.options.fontSize = appearance.fontSize
    term.options.lineHeight = appearance.lineHeight
    term.options.cursorStyle = appearance.cursorStyle
    term.options.cursorBlink = appearance.cursorBlink
    safeFit()
    updateHintPosition()
  }
)

const commandNames = [
  'ls',
  'cd',
  'pwd',
  'cat',
  'tail',
  'grep',
  'find',
  'ps',
  'top',
  'df',
  'free',
  'curl',
  'ping',
  'ssh',
  'scp',
  'tar',
  'chmod',
  'chown',
  'mkdir',
  'rm',
  'cp',
  'mv',
  'vim',
  'nano',
  'git',
  'docker',
  'kubectl',
  'systemctl',
  'journalctl',
  'clear',
  'exit',
  'kill',
  'pkill',
  'ollama',
  'rollup',
  'zellij',
  'install',
  'killall',
  'tailcall',
  'll'
]
const inputBuffer = ref('')
const selectedHintIndex = ref(0)
const hintStyle = ref<Record<string, string>>({ left: '12px', top: '12px' })
const commandHints = computed(() => {
  const token = inputBuffer.value.split(/\s/, 1)[0].toLowerCase()
  if (!token || inputBuffer.value.includes(' ')) return []
  return commandNames.filter((name) => name.includes(token) && name !== token).slice(0, 8)
})

const container = ref<HTMLDivElement>()
const selectionPos = ref<{ left: number; top: number } | null>(null)
// 终端右键菜单：按分组展示用户快捷命令
const menuVisible = ref(false)
const menuPos = ref({ left: 0, top: 0 })
const menuSections = computed(() => {
  const sections: { id: string; name: string; items: Snippet[] }[] = []
  for (const group of snippetStore.groups) {
    const items = snippetStore.snippets.filter((s) => s.groupId === group.id)
    if (items.length > 0) sections.push({ id: group.id, name: group.name, items })
  }
  const loose = snippetStore.snippets.filter((s) => !s.groupId)
  if (loose.length > 0) sections.push({ id: '', name: t('snippet.ungrouped'), items: loose })
  return sections
})
let term: Terminal | null = null
let fit: FitAddon | null = null
let search: SearchAddon | null = null
let unregisterSearch: (() => void) | null = null
let searchResultSub: { dispose(): void } | null = null
let unsubData: (() => void) | null = null
let unsubSelection: (() => void) | null = null
let unsubTheme: (() => void) | null = null
let resizeObserver: ResizeObserver | null = null
let lastMouse = { x: 0, y: 0 }

// ---- ZMODEM（rz / sz）----
const zmodemState = ref<ZmodemState | null>(null)
let zmodem: ZmodemClient | null = null
let zmodemClearTimer: ReturnType<typeof setTimeout> | null = null
const ZMODEM_SAVE_DIR_KEY = 'terminalx.zmodemSaveDir'

function pickZmodemFiles(): Promise<File[]> {
  return new Promise((resolve) => {
    const input = document.createElement('input')
    input.type = 'file'
    input.multiple = true
    input.onchange = () => resolve(Array.from(input.files ?? []))
    input.oncancel = () => resolve([])
    input.click()
  })
}

async function pickZmodemSaveDir(): Promise<string | null> {
  const last = localStorage.getItem(ZMODEM_SAVE_DIR_KEY) ?? undefined
  const dir = await window.api.chooseZmodemDir(last)
  if (dir) localStorage.setItem(ZMODEM_SAVE_DIR_KEY, dir)
  return dir
}

function onZmodemState(state: ZmodemState | null): void {
  zmodemState.value = state
  if (zmodemClearTimer) {
    clearTimeout(zmodemClearTimer)
    zmodemClearTimer = null
  }
  if (!state) return
  if (state.phase === 'pending-send' || state.phase === 'pending-receive') {
    inputBuffer.value = ''
    selectedHintIndex.value = 0
  } else if (state.phase === 'done' || state.phase === 'canceled' || state.phase === 'error') {
    zmodemClearTimer = setTimeout(() => zmodem?.clear(), state.phase === 'error' ? 5000 : 1800)
  }
}

function onZmodemAccept(): void {
  void zmodem?.accept()
}

function onZmodemCancel(): void {
  zmodem?.cancel()
}

function onZmodemDismiss(): void {
  if (
    zmodemState.value?.phase === 'pending-send' ||
    zmodemState.value?.phase === 'pending-receive'
  ) {
    zmodem?.cancel()
  } else {
    zmodem?.clear()
  }
}

function refreshExplainButton(): void {
  requestAnimationFrame(() => {
    if (!term || !container.value) return
    if (!term.getSelection().trim()) {
      selectionPos.value = null
      return
    }
    const rect = container.value.getBoundingClientRect()
    selectionPos.value = {
      left: Math.max(8, Math.min(lastMouse.x - rect.left - 24, rect.width - 110)),
      top: Math.max(8, lastMouse.y - rect.top + 10)
    }
  })
}

function explainSelection(): void {
  const text = term?.getSelection() ?? ''
  selectionPos.value = null
  term?.clearSelection()
  if (text.trim()) emit('explain', text)
}

function safeFit(): void {
  if (!term || !container.value) return
  // 隐藏标签页/连接中心时容器没有布局尺寸：此时 FitAddon 会把父容器的
  // 百分比宽度（如 "100%"）按 100px 解析，推导出 10x6 之类的假列宽。
  // 假尺寸一旦上报给远端，shell 会按错误宽度重绘提示符，切回后留下残行。
  if (container.value.clientWidth === 0 || container.value.clientHeight === 0) return
  try {
    fit?.fit()
    window.api.resizeSession(props.sessionId, term.cols, term.rows)
  } catch {
    /* 容器不可见时 fit 会抛错，忽略 */
  }
}

function updateHintPosition(): void {
  if (!term || !container.value) return
  const shell = container.value.parentElement
  if (!shell) return
  const width = shell.clientWidth
  const height = shell.clientHeight
  if (!width || !height) return

  const cellWidth = width / Math.max(term.cols, 1)
  const lineHeight = height / Math.max(term.rows, 1)
  const cursor = term.buffer.active
  const panelWidth = Math.min(520, width - 32)
  const panelHeight = 330
  const left = Math.min(
    Math.max(12, (cursor.cursorX + 1) * cellWidth + 12),
    width - panelWidth - 12
  )
  const below = (cursor.cursorY + 1) * lineHeight + 8
  const top =
    below + panelHeight <= height - 12
      ? below
      : Math.max(12, cursor.cursorY * lineHeight - panelHeight)
  hintStyle.value = { left: `${left}px`, top: `${top}px`, transform: 'none' }
}

onMounted(() => {
  const appearance = appearanceFromSettings()
  term = new Terminal({
    fontSize: appearance.fontSize,
    fontFamily: appearance.fontFamily,
    lineHeight: appearance.lineHeight,
    cursorStyle: appearance.cursorStyle,
    cursorBlink: appearance.cursorBlink,
    scrollback: 5000,
    allowProposedApi: true,
    theme: buildXtermTheme(themeTokensOrDefault())
  })
  fit = new FitAddon()
  term.loadAddon(fit)
  search = new SearchAddon()
  term.loadAddon(search)
  searchResultSub = search.onDidChangeResults(({ resultIndex, resultCount }) => {
    terminalSearchResult.index = resultIndex
    terminalSearchResult.total = resultCount
  })
  unregisterSearch = registerTerminalSearch(props.sessionId, {
    findNext: (query, incremental) =>
      search?.findNext(query, {
        incremental,
        decorations: buildSearchDecorations(themeTokensOrDefault())
      }) ?? false,
    findPrevious: (query) =>
      search?.findPrevious(query, {
        decorations: buildSearchDecorations(themeTokensOrDefault())
      }) ?? false,
    clear: () => search?.clearDecorations()
  })
  term.open(container.value!)
  safeFit()
  updateHintPosition()

  zmodem = new ZmodemClient({
    writeTerminal: (bytes) => term?.write(bytes),
    writeRemote: (bytes) => window.api.sendInput(props.sessionId, bytes),
    pickFiles: pickZmodemFiles,
    pickSaveDir: pickZmodemSaveDir,
    saveFile: async (dir, name, chunks) =>
      (await window.api.saveZmodemFile(dir, name, chunks)).path,
    onState: onZmodemState
  })

  function sendInputBytes(bytes: Uint8Array): void {
    dispatchSessionInput(
      (sessionId, data) => window.api.sendInput(sessionId, data),
      props.sessionId,
      bytes,
      props.broadcastTargets
    )
  }

  term.onData((data) => {
    // 连接/重连过程中远端 stream 可能尚未就绪，输入会被丢弃；
    // 此时直接忽略按键，避免用户以为命令已经输入
    if (props.interactive === false) return
    // ZMODEM 传输期间键盘输入挂起，避免二进制流与按键交叉
    if (zmodem?.busy) return
    if (data === '\u001b[A' && commandHints.value.length > 0) {
      selectedHintIndex.value =
        (selectedHintIndex.value - 1 + commandHints.value.length) % commandHints.value.length
      return
    }
    if (data === '\u001b[B' && commandHints.value.length > 0) {
      selectedHintIndex.value = (selectedHintIndex.value + 1) % commandHints.value.length
      return
    }
    if (data === '\t' && commandHints.value.length > 0) {
      const current = inputBuffer.value
      const completion = commandHints.value[selectedHintIndex.value].slice(current.length)
      inputBuffer.value += completion
      sendInputBytes(new TextEncoder().encode(completion))
      return
    }
    if (data === '\r' || data === '\n') {
      inputBuffer.value = ''
      selectedHintIndex.value = 0
    } else if (data === '\u007f') inputBuffer.value = inputBuffer.value.slice(0, -1)
    else if (/^[\x20-\x7e]+$/.test(data)) inputBuffer.value += data
    else if (data.includes('\u001b')) inputBuffer.value = ''
    sendInputBytes(new TextEncoder().encode(data))
    updateHintPosition()
  })

  unsubData = window.api.onSessionData((ev) => {
    if (ev.sessionId === props.sessionId) {
      if (zmodem) zmodem.feed(ev.data)
      else term!.write(ev.data)
      if (commandHints.value.length > 0) requestAnimationFrame(updateHintPosition)
    }
  })

  // 选区清空时隐藏按钮；显示与定位等到 mouseup，避免拖动过程中闪烁
  const selectionDisposable = term.onSelectionChange(() => {
    if (!term?.getSelection().trim()) selectionPos.value = null
  })
  unsubSelection = () => selectionDisposable.dispose()
  container.value!.addEventListener('mouseup', onMouseUp)
  container.value!.addEventListener('contextmenu', onContextMenu)
  document.addEventListener('mousedown', onDocumentMouseDown)
  document.addEventListener('keydown', onDocumentKeydown)

  resizeObserver = new ResizeObserver(() => {
    safeFit()
    updateHintPosition()
  })
  resizeObserver.observe(container.value!)

  // 主题切换后刷新终端配色，连接与滚动内容不受影响
  unsubTheme = onThemeChange((tokens) => {
    if (term) term.options.theme = buildXtermTheme(tokens)
  })
})

watch(
  () => props.interactive,
  (interactive) => {
    if (interactive === false) {
      inputBuffer.value = ''
      selectedHintIndex.value = 0
    }
  }
)

function onMouseUp(e: MouseEvent): void {
  lastMouse = { x: e.clientX, y: e.clientY }
  refreshExplainButton()
}

/** 右键打开快捷命令菜单（阻断浏览器默认菜单）。 */
function onContextMenu(e: MouseEvent): void {
  e.preventDefault()
  const shell = container.value?.parentElement
  if (!shell) return
  const rect = shell.getBoundingClientRect()
  menuPos.value = { left: e.clientX - rect.left, top: e.clientY - rect.top }
  menuVisible.value = true
}

function closeMenu(): void {
  menuVisible.value = false
}

async function runMenuSnippet(snippet: Snippet): Promise<void> {
  closeMenu()
  await executeSnippet(snippet, props.sessionId)
}

function onDocumentMouseDown(e: MouseEvent): void {
  if (!menuVisible.value) return
  const target = e.target as HTMLElement | null
  if (target?.closest('.terminal-menu')) return
  closeMenu()
}

function onDocumentKeydown(e: KeyboardEvent): void {
  if (e.key === 'Escape') closeMenu()
}

onBeforeUnmount(() => {
  unsubData?.()
  unsubSelection?.()
  unsubTheme?.()
  unregisterSearch?.()
  searchResultSub?.dispose()
  if (zmodemClearTimer) clearTimeout(zmodemClearTimer)
  zmodem?.dispose()
  zmodem = null
  container.value?.removeEventListener('mouseup', onMouseUp)
  container.value?.removeEventListener('contextmenu', onContextMenu)
  document.removeEventListener('mousedown', onDocumentMouseDown)
  document.removeEventListener('keydown', onDocumentKeydown)
  resizeObserver?.disconnect()
  term?.dispose()
  term = null
})

defineExpose({ fit: safeFit })
</script>

<template>
  <div class="terminal-shell">
    <div ref="container" class="terminal-container" />
    <div
      v-if="commandHints.length > 0"
      class="command-hints"
      :style="hintStyle"
      :aria-label="t('terminal.commandHints')"
    >
      <div class="command-hints-list">
        <div
          v-for="(hint, index) in commandHints"
          :key="hint"
          class="command-hint"
          :class="{ selected: index === selectedHintIndex }"
        >
          <span class="command-hint-icon">ϟ</span>
          <span>{{ hint }}</span>
        </div>
      </div>
      <div class="command-hints-footer">
        <span class="command-hints-description">{{ t('terminal.noDescription') }}</span>
        <span class="command-hints-key">{{ t('terminal.hintKeys') }}</span>
        <span class="command-hints-settings">⚙</span>
      </div>
    </div>
    <button
      v-if="selectionPos"
      class="ai-explain-btn"
      :title="t('terminal.aiExplain')"
      :style="{ left: `${selectionPos.left}px`, top: `${selectionPos.top}px` }"
      @mousedown.prevent
      @click.stop="explainSelection"
    >
      ✦ {{ t('terminal.aiExplain') }}
    </button>
    <ZmodemOverlay
      v-if="zmodemState"
      :state="zmodemState"
      @accept="onZmodemAccept"
      @cancel="onZmodemCancel"
      @dismiss="onZmodemDismiss"
    />
    <div
      v-if="menuVisible"
      class="terminal-menu"
      :style="{ left: `${menuPos.left}px`, top: `${menuPos.top}px` }"
      @mousedown.stop
    >
      <div class="terminal-menu-title">{{ t('snippet.menuTitle') }}</div>
      <div v-if="menuSections.length === 0" class="terminal-menu-empty">
        {{ t('snippet.menuEmpty') }}
      </div>
      <template v-for="section in menuSections" :key="section.id || 'loose'">
        <div class="terminal-menu-group">{{ section.name }}</div>
        <button
          v-for="item in section.items"
          :key="item.id"
          class="terminal-menu-item"
          :title="item.command"
          @click="runMenuSnippet(item)"
        >
          <span class="terminal-menu-item-name">{{ item.name }}</span>
          <code class="terminal-menu-item-command">{{ item.command }}</code>
        </button>
      </template>
    </div>
  </div>
</template>

<style scoped>
.terminal-shell {
  position: relative;
  flex: 1 1 auto;
  min-height: 0;
  width: 100%;
  height: 100%;
}
.terminal-container {
  width: 100%;
  height: 100%;
}
.terminal-container :deep(.xterm) {
  height: 100%;
  padding: 4px;
}
/* xterm.css 的视口默认底色是黑色，浅色主题下内边距环形区域会露出黑边 */
.terminal-container :deep(.xterm .xterm-viewport) {
  background-color: var(--tx-card);
}
.command-hints {
  position: absolute;
  top: 12px;
  left: 12px;
  width: min(520px, calc(100% - 32px));
  overflow: hidden;
  border: 1px solid var(--tx-border-strong);
  border-radius: var(--tx-radius-md);
  background: var(--tx-overlay);
  box-shadow: var(--tx-shadow-lg);
  pointer-events: none;
  color: var(--tx-text);
  font-size: var(--tx-font-sm);
}
.command-hints-list {
  max-height: 272px;
  overflow: hidden;
  padding: 7px 0;
}
.command-hint {
  display: flex;
  align-items: center;
  gap: 9px;
  height: 34px;
  padding: 0 14px;
  font-family: ui-monospace, SFMono-Regular, Menlo, monospace;
}
.command-hint.selected {
  background: var(--tx-accent-soft);
}
.command-hint-icon {
  width: 16px;
  color: var(--tx-warning);
  font-size: 19px;
  line-height: 1;
}
.command-hints-footer {
  display: flex;
  align-items: center;
  gap: 10px;
  min-height: 52px;
  padding: 7px 12px;
  border-top: 1px solid var(--tx-border);
  color: var(--tx-text-2);
}
.command-hints-description {
  flex: 1;
  color: var(--tx-accent);
  font-size: var(--tx-font-md);
}
.command-hints-key {
  white-space: nowrap;
  color: var(--tx-text-2);
}
.command-hints-settings {
  color: var(--tx-text-3);
  font-size: 16px;
}
.ai-explain-btn {
  position: absolute;
  z-index: 8;
  padding: 4px 10px;
  border: 1px solid color-mix(in srgb, var(--tx-accent) 45%, transparent);
  border-radius: var(--tx-radius-sm);
  background: color-mix(in srgb, var(--tx-panel) 92%, transparent);
  color: var(--tx-accent-hover);
  font: inherit;
  font-size: var(--tx-font-xs);
  cursor: pointer;
  box-shadow: var(--tx-shadow-md);
}
.ai-explain-btn:hover {
  background: color-mix(in srgb, var(--tx-accent) 18%, var(--tx-panel));
  color: var(--tx-text);
}
.terminal-menu {
  position: absolute;
  z-index: 20;
  min-width: 200px;
  max-width: 320px;
  max-height: 320px;
  overflow-y: auto;
  padding: 5px;
  border: 1px solid var(--tx-border-strong);
  border-radius: var(--tx-radius-md);
  background: var(--tx-overlay);
  box-shadow: var(--tx-shadow-lg);
  color: var(--tx-text);
}
.terminal-menu-title {
  padding: 4px 8px 6px;
  color: var(--tx-text-3);
  font-size: 11px;
}
.terminal-menu-empty {
  padding: 6px 8px 8px;
  color: var(--tx-text-3);
  font-size: 12px;
}
.terminal-menu-group {
  padding: 6px 8px 3px;
  color: var(--tx-text-3);
  font-size: 10px;
  font-weight: 600;
  letter-spacing: 0.06em;
}
.terminal-menu-item {
  display: flex;
  flex-direction: column;
  gap: 2px;
  width: 100%;
  padding: 5px 8px;
  border: 0;
  border-radius: var(--tx-radius-sm);
  background: transparent;
  color: var(--tx-text);
  font: inherit;
  text-align: left;
  cursor: pointer;
}
.terminal-menu-item:hover {
  background: var(--tx-accent-soft);
}
.terminal-menu-item-name {
  font-size: 12px;
}
.terminal-menu-item-command {
  overflow: hidden;
  color: var(--tx-text-3);
  font-family: ui-monospace, SFMono-Regular, Menlo, monospace;
  font-size: 11px;
  text-overflow: ellipsis;
  white-space: nowrap;
}
</style>
