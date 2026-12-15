<script setup lang="ts">
import { computed, nextTick, ref, watch } from 'vue'
import { ElMessage } from 'element-plus'
import { Close, CopyDocument } from '@element-plus/icons-vue'
import { useAiStore } from '../stores/ai'
import { useAiChatStore, ChatTimelineItem } from '../stores/aiChat'
import { useAiChatHistoryStore } from '../stores/aiChatHistory'
import { useWorkspaceStore } from '../stores/workspace'
import { useSettingsStore } from '../stores/settings'
import type { CommandRisk, CommandSuggestion } from '../utils/aiCommand'
import { renderMarkdown } from '../utils/markdown'
import { markdownToPlainText } from '../utils/markdownText'
import { copyToClipboard } from '../utils/clipboard'
import { t } from '../i18n'

const emit = defineEmits<{ close: []; 'open-settings': [] }>()
const props = withDefaults(defineProps<{ width?: number }>(), { width: 380 })

const aiStore = useAiStore()
const chatStore = useAiChatStore()
const chatHistory = useAiChatHistoryStore()
const workspaceStore = useWorkspaceStore()
const settingsStore = useSettingsStore()
const bodyRef = ref<HTMLDivElement>()
const chatBodyRef = ref<HTMLDivElement>()
const instruction = ref('')
const chatInput = ref('')
const inserted = ref<string[]>([])
/** 历史抽屉是否打开 */
const historyVisible = ref(false)
/** 当前展示的是历史对话（只读回看），发送新消息会另起新对话 */
const historyView = ref(false)

watch(
  () => aiStore.text,
  async () => {
    await nextTick()
    const body = bodyRef.value
    if (body) body.scrollTop = body.scrollHeight
  }
)

watch(
  () => aiStore.commands,
  () => {
    inserted.value = []
  }
)

watch(
  () => {
    const items = chatStore.timeline
    const last = items[items.length - 1]
    return `${items.length}:${last?.type === 'assistant' ? (last.text ?? '').length : (last?.status ?? '')}`
  },
  async () => {
    await nextTick()
    scrollChat()
  }
)

const connectedTab = computed(() => {
  const pane = workspaceStore.focusedPane
  return pane && pane.status === 'connected' ? pane : null
})

const insertTarget = computed(() => {
  if (!aiStore.runSessionId) return null
  const pane = workspaceStore.paneBySessionId(aiStore.runSessionId)
  return pane && pane.status === 'connected' ? pane : null
})

const canSend = computed(
  () =>
    Boolean(connectedTab.value) &&
    // 本地终端不进入 AI 工具面（FR6），主进程也会硬拦截
    connectedTab.value?.sessionType !== 'local' &&
    !aiStore.running &&
    instruction.value.trim().length > 0
)

const canChat = computed(
  () =>
    Boolean(connectedTab.value?.sessionId && connectedTab.value?.connectionId) &&
    chatInput.value.trim().length > 0
)

const currentScope = computed(() =>
  aiStore.panelTab === 'analysis' ? aiStore.scope : (connectedTab.value?.title ?? '')
)

const approvalModeHint = computed(() => {
  switch (settingsStore.settings?.commandApprovalMode) {
    case 'ask':
      return t('ai.approvalAsk')
    case 'full':
      return t('ai.approvalFull')
    default:
      return t('ai.approvalAuto')
  }
})
const analysisHtml = computed(() => renderMarkdown(aiStore.text))

const RISK_KEYS: Record<CommandRisk, string> = {
  low: 'ai.riskLow',
  medium: 'ai.riskMedium',
  high: 'ai.riskHigh',
  unknown: 'ai.riskUnknown'
}

function riskLabel(risk: CommandRisk): string {
  return t(RISK_KEYS[risk])
}

function isMultiline(command: string): boolean {
  return command.includes('\n')
}

function canInsert(command: CommandSuggestion): boolean {
  return Boolean(insertTarget.value) && !isMultiline(command.command)
}

async function copy(): Promise<void> {
  if (!aiStore.text) return
  const ok = await copyToClipboard(markdownToPlainText(aiStore.text))
  if (ok) ElMessage.success(t('ai.copied'))
  else ElMessage.warning(t('ai.copyFailed'))
}

/** 复制一条助手回复的纯文本。 */
async function copyMessage(text: string): Promise<void> {
  if (!text) return
  const ok = await copyToClipboard(markdownToPlainText(text))
  if (ok) ElMessage.success(t('ai.copied'))
  else ElMessage.warning(t('ai.copyFailed'))
}

async function copyCommand(command: string): Promise<void> {
  const ok = await copyToClipboard(command)
  if (ok) ElMessage.success(t('ai.commandCopied'))
  else ElMessage.warning(t('ai.copyFailed'))
}

function focusTerminal(): void {
  document.querySelector<HTMLElement>('.xterm-helper-textarea')?.focus()
}

async function sendCommand(): Promise<void> {
  const tab = connectedTab.value
  if (!tab) {
    ElMessage.warning(t('ai.needConnection'))
    return
  }
  const text = instruction.value.trim()
  if (!text) return
  instruction.value = ''
  void aiStore.run({
    kind: 'command-suggestion',
    title: t('ai.runTitleSuggestion'),
    scope: tab.title,
    sessionId: tab.sessionId ?? undefined,
    connectionId: tab.connectionId ?? undefined,
    instruction: text
  })
}

function onComposerKeydown(ev: KeyboardEvent): void {
  if (ev.isComposing || ev.key !== 'Enter') return
  ev.preventDefault()
  if (canSend.value) void sendCommand()
}

async function insertCommand(command: CommandSuggestion): Promise<void> {
  const target = insertTarget.value
  if (!target) {
    ElMessage.warning(t('ai.sessionDisconnected'))
    return
  }
  if (isMultiline(command.command)) return
  window.api.sendInput(target.sessionId ?? '', new TextEncoder().encode(command.command))
  if (!inserted.value.includes(command.command)) inserted.value.push(command.command)
  ElMessage.success(t('ai.insertedMsg'))
  focusTerminal()
}

function switchTab(tab: 'analysis' | 'assistant'): void {
  if (tab === 'assistant') {
    if (!connectedTab.value) {
      ElMessage.warning(t('ai.needConnection'))
      return
    }
    void chatStore.refreshStatus()
  }
  aiStore.panelTab = tab
  if (tab === 'assistant') void nextTick(scrollChat)
}

function scrollChat(): void {
  const el = chatBodyRef.value
  if (el) el.scrollTop = el.scrollHeight
}

async function sendChat(): Promise<void> {
  const tab = connectedTab.value
  if (!tab?.sessionId || !tab.connectionId) {
    ElMessage.warning(t('ai.needConnection'))
    return
  }
  if (!chatInput.value.trim()) return
  // 回看历史后继续追问：另起新对话，不写进历史对话
  if (historyView.value) {
    chatStore.clear()
    historyView.value = false
  }
  const text = chatInput.value
  chatInput.value = ''
  await chatStore.send(text, {
    sessionId: tab.sessionId,
    connectionId: tab.connectionId
  })
  await nextTick()
  scrollChat()
}

async function openHistory(): Promise<void> {
  await chatHistory.load()
  historyVisible.value = true
}

function openConversation(conversation: {
  id: string
  messages: Parameters<typeof chatStore.loadHistory>[0]
}): void {
  chatStore.loadHistory(conversation.messages)
  historyView.value = true
  historyVisible.value = false
  void nextTick(scrollChat)
}

async function removeConversation(id: string): Promise<void> {
  await chatHistory.remove(id)
}

async function clearHistory(): Promise<void> {
  await chatHistory.clearAll()
}

function startNewChat(): void {
  chatStore.reset()
  historyView.value = false
}

function formatChatTime(ts: number): string {
  const d = new Date(ts)
  const pad = (n: number): string => String(n).padStart(2, '0')
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(d.getHours())}:${pad(
    d.getMinutes()
  )}`
}

function onChatKeydown(ev: KeyboardEvent): void {
  if (ev.isComposing || ev.key !== 'Enter' || ev.shiftKey) return
  ev.preventDefault()
  if (canChat.value) void sendChat()
}

function toolStatusLabel(item: ChatTimelineItem): string {
  switch (item.status) {
    case 'awaiting-approval':
      return t('ai.statusAwaiting')
    case 'running':
      return t('ai.statusRunning')
    case 'success':
      if (item.toolKind === 'mcp') {
        return item.mcpResult?.isError ? t('ai.mcpToolError') : t('ai.statusDone')
      }
      return item.result && item.result.exitCode !== 0
        ? t('ai.statusExitCode', { code: item.result.exitCode ?? '' })
        : t('ai.statusDone')
    case 'failed':
      return item.toolKind === 'mcp' ? t('ai.mcpCallFailed') : t('ai.execFailed')
    case 'rejected':
    case 'skipped':
      return t('ai.statusSkipped')
    default:
      return ''
  }
}

function toolStatusClass(item: ChatTimelineItem): string {
  if (item.status === 'success') {
    if (item.toolKind === 'mcp' && item.mcpResult?.isError) return 'status-warn'
    if (item.result && item.result.exitCode !== 0) return 'status-warn'
  }
  return `status-${item.status ?? 'unknown'}`
}

function mcpTitle(item: ChatTimelineItem): string {
  const server = item.mcp?.serverName || item.mcp?.serverId || ''
  const tool = item.mcp?.toolName || ''
  return [server, tool].filter(Boolean).join(' · ') || t('ai.mcpToolFallback')
}

function outputText(item: ChatTimelineItem): string {
  if (item.mcpResult) {
    const parts: string[] = [item.mcpResult.content || t('ai.noOutput')]
    if (item.mcpResult.truncated) parts.push(t('ai.outputTruncated'))
    return parts.join('\n')
  }
  const result = item.result
  if (!result) return ''
  const parts: string[] = []
  if (result.stdout) parts.push(result.stdout)
  if (result.stderr) parts.push(`[stderr]\n${result.stderr}`)
  if (parts.length === 0) parts.push(t('ai.noOutput'))
  if (result.truncated) parts.push(t('ai.outputTruncated'))
  return parts.join('\n')
}
</script>

<template>
  <aside class="ai-panel" :style="{ width: `${props.width}px` }">
    <header class="ai-header">
      <div class="ai-title">
        <span class="ai-dot" />
        <span>AI</span>
        <span v-if="currentScope" class="ai-scope">{{ currentScope }}</span>
      </div>
      <el-button text circle size="small" :title="t('common.close')" @click="emit('close')">
        <el-icon :size="14"><Close /></el-icon>
      </el-button>
    </header>

    <nav class="ai-tabs">
      <button
        class="ai-tab"
        :class="{ active: aiStore.panelTab === 'analysis' }"
        :title="t('ai.tabAnalysis')"
        @click="switchTab('analysis')"
      >
        {{ t('ai.tabAnalysis') }}
      </button>
      <button
        class="ai-tab"
        :class="{ active: aiStore.panelTab === 'assistant' }"
        :disabled="!connectedTab"
        :title="t('ai.tabAssistant')"
        @click="switchTab('assistant')"
      >
        {{ t('ai.tabAssistant') }}
      </button>
    </nav>

    <div v-if="aiStore.panelTab === 'analysis' && aiStore.title" class="ai-subtitle">
      {{ aiStore.title }}
      <span v-if="aiStore.kind === 'command-suggestion'" class="ai-context">
        · {{ t('ai.contextRecent', { n: 120 }) }}
      </span>
    </div>

    <!-- 分析页签 -->
    <div v-if="aiStore.panelTab === 'analysis'" ref="bodyRef" class="ai-body">
      <div v-if="aiStore.configured === false" class="ai-hint">
        <p>{{ t('ai.notConfigured') }}</p>
        <el-button type="primary" size="small" @click="emit('open-settings')">{{
          t('ai.openSettings')
        }}</el-button>
      </div>
      <template v-else>
        <div v-if="aiStore.commands.length" class="ai-commands">
          <div
            v-for="suggestion in aiStore.commands"
            :key="suggestion.command"
            class="ai-command-card"
            :class="`risk-${suggestion.risk}`"
          >
            <div class="ai-command-head">
              <span class="ai-risk-badge" :class="`risk-${suggestion.risk}`">
                {{ riskLabel(suggestion.risk) }}
              </span>
              <span class="ai-command-note">{{ suggestion.note || t('ai.suggestionNote') }}</span>
            </div>
            <pre class="ai-command-code">{{ suggestion.command }}</pre>
            <p v-if="suggestion.localRisk" class="ai-local-risk">
              {{ t('ai.localRisk', { reason: suggestion.localRisk.reason }) }}
            </p>
            <p v-if="isMultiline(suggestion.command)" class="ai-command-warn">
              {{ t('ai.multilineWarn') }}
            </p>
            <div class="ai-command-actions">
              <el-button
                type="primary"
                size="small"
                :disabled="!canInsert(suggestion) || inserted.includes(suggestion.command)"
                @click="insertCommand(suggestion)"
              >
                {{ inserted.includes(suggestion.command) ? t('ai.inserted') : t('ai.insertBtn') }}
              </el-button>
              <el-button size="small" @click="copyCommand(suggestion.command)">{{
                t('common.copy')
              }}</el-button>
            </div>
          </div>
        </div>

        <!-- eslint-disable vue/no-v-html -- 已经过 DOMPurify 净化 -->
        <div
          v-if="aiStore.text"
          class="ai-text markdown-body"
          :class="{ 'with-commands': aiStore.commands.length }"
          v-html="analysisHtml"
        />
        <!-- eslint-enable vue/no-v-html -->
        <div v-else-if="aiStore.running" class="ai-hint">
          {{
            aiStore.kind === 'command-suggestion' ? t('ai.generatingCommand') : t('ai.analyzing')
          }}
        </div>
        <div v-else-if="!aiStore.error" class="ai-hint">
          {{ t('ai.emptyHint') }}
        </div>
        <div v-if="aiStore.error" class="ai-error">{{ aiStore.error }}</div>
        <div v-if="aiStore.cancelled" class="ai-cancelled">{{ t('ai.cancelledMsg') }}</div>
      </template>
    </div>

    <!-- 助手页签 -->
    <div v-else ref="chatBodyRef" class="ai-body">
      <div v-if="chatStore.configured === false" class="ai-hint">
        <p>{{ t('ai.notConfigured') }}</p>
        <el-button type="primary" size="small" @click="emit('open-settings')">{{
          t('ai.openSettings')
        }}</el-button>
      </div>
      <div v-else-if="!connectedTab" class="ai-hint">
        <p>{{ t('ai.assistantNeedsConnection') }}</p>
      </div>
      <template v-else>
        <div v-if="chatStore.timeline.length" class="chat-timeline">
          <template v-for="item in chatStore.timeline" :key="item.id">
            <div v-if="item.type === 'user'" class="chat-msg user">
              <div class="chat-bubble">{{ item.text }}</div>
            </div>
            <div v-else-if="item.type === 'assistant'" class="chat-msg assistant">
              <!-- eslint-disable vue/no-v-html -- 已经过 DOMPurify 净化 -->
              <div class="markdown-body" v-html="renderMarkdown(item.text ?? '')" />
              <!-- eslint-enable vue/no-v-html -->
              <el-button
                class="chat-copy-btn"
                size="small"
                text
                :disabled="!item.text"
                @click="copyMessage(item.text ?? '')"
              >
                <el-icon :size="13"><CopyDocument /></el-icon>
                {{ t('ai.copyAnswer') }}
              </el-button>
            </div>
            <div v-else-if="item.type === 'notice'" class="chat-notice">{{ item.text }}</div>
            <div
              v-else
              class="chat-tool"
              :class="item.toolKind === 'mcp' ? 'tool-mcp' : `risk-${item.risk ?? 'unknown'}`"
            >
              <div class="chat-tool-head">
                <span v-if="item.toolKind === 'mcp'" class="mcp-badge">MCP</span>
                <span v-else class="ai-risk-badge" :class="`risk-${item.risk ?? 'unknown'}`">
                  {{ riskLabel(item.risk ?? 'unknown') }}
                </span>
                <span class="chat-tool-purpose">{{
                  item.toolKind === 'mcp' ? mcpTitle(item) : item.purpose || t('ai.commandFallback')
                }}</span>
                <span class="chat-tool-status" :class="toolStatusClass(item)">
                  {{ toolStatusLabel(item) }}
                </span>
              </div>
              <pre class="chat-tool-code">{{
                item.toolKind === 'mcp'
                  ? item.mcp?.arguments || '{}'
                  : item.command || t('ai.emptyCommand')
              }}</pre>
              <p v-if="item.reason" class="chat-tool-reason">{{ item.reason }}</p>
              <p v-if="item.error" class="chat-tool-error">{{ item.error }}</p>
              <div v-if="item.status === 'awaiting-approval'" class="chat-tool-actions">
                <el-button
                  type="primary"
                  size="small"
                  @click="chatStore.approve(item.callId!, true)"
                >
                  {{ item.toolKind === 'mcp' ? t('ai.mcpApproveRun') : t('ai.approveRun') }}
                </el-button>
                <el-button size="small" @click="chatStore.approve(item.callId!, false)">
                  {{ item.toolKind === 'mcp' ? t('ai.mcpApproveSkip') : t('ai.approveSkip') }}
                </el-button>
              </div>
              <div v-else-if="item.result || item.mcpResult" class="chat-tool-output">
                <button class="chat-output-toggle" @click="item.expanded = !item.expanded">
                  {{
                    item.expanded
                      ? t('ai.collapseOutput')
                      : item.result?.truncated || item.mcpResult?.truncated
                        ? t('ai.expandOutputTruncated')
                        : t('ai.expandOutput')
                  }}
                </button>
                <pre v-if="item.expanded" class="chat-output">{{ outputText(item) }}</pre>
              </div>
            </div>
          </template>
        </div>
        <div v-else class="ai-hint">
          <p>{{ t('ai.assistantEmpty') }}</p>
          <p class="chat-hint-dim">
            {{ t('ai.assistantEmptySub') }}
          </p>
        </div>
        <div v-if="chatStore.error" class="ai-error">{{ chatStore.error }}</div>
      </template>
    </div>

    <div v-if="aiStore.panelTab === 'analysis' && aiStore.configured !== false" class="ai-composer">
      <el-input
        v-model="instruction"
        size="small"
        :disabled="!connectedTab"
        :placeholder="
          connectedTab ? t('ai.composerPlaceholder') : t('ai.composerPlaceholderOffline')
        "
        @keydown="onComposerKeydown"
      />
      <el-button type="primary" size="small" :disabled="!canSend" @click="sendCommand">
        {{ t('ai.generate') }}
      </el-button>
    </div>

    <div
      v-else-if="aiStore.panelTab === 'assistant' && chatStore.configured !== false"
      class="ai-composer chat-composer"
    >
      <el-input
        v-model="chatInput"
        type="textarea"
        :rows="2"
        resize="none"
        size="small"
        :disabled="!connectedTab"
        :placeholder="connectedTab ? t('ai.chatPlaceholder') : t('ai.chatPlaceholderOffline')"
        @keydown="onChatKeydown"
      />
      <div class="chat-composer-actions">
        <el-button
          v-if="chatStore.running"
          size="small"
          :loading="chatStore.stopping"
          @click="chatStore.stop()"
        >
          {{ t('ai.stop') }}
        </el-button>
        <el-button type="primary" size="small" :disabled="!canChat" @click="sendChat">
          {{ t('ai.send') }}
        </el-button>
      </div>
    </div>

    <footer v-if="aiStore.panelTab === 'analysis'" class="ai-footer">
      <span class="ai-readonly">
        {{
          aiStore.kind === 'command-suggestion' ? t('ai.footerSuggestion') : t('ai.footerReadonly')
        }}
      </span>
      <div class="ai-actions">
        <el-button v-if="aiStore.running" size="small" @click="aiStore.cancel()">{{
          t('ai.stop')
        }}</el-button>
        <el-button size="small" :disabled="!aiStore.text" @click="copy">
          {{ t('ai.copyAnswer') }}
        </el-button>
      </div>
    </footer>
    <footer v-else class="ai-footer">
      <span class="ai-readonly">
        {{ approvalModeHint }}
      </span>
      <div class="ai-actions">
        <el-button size="small" @click="openHistory">{{ t('ai.history') }}</el-button>
        <el-button size="small" @click="startNewChat">{{ t('ai.newChat') }}</el-button>
        <el-button size="small" :disabled="!chatStore.timeline.length" @click="chatStore.reset()">
          {{ t('ai.clearChat') }}
        </el-button>
      </div>
    </footer>

    <!-- 助手对话历史 -->
    <el-drawer v-model="historyVisible" :title="t('ai.historyTitle')" size="420px" direction="rtl">
      <div class="history-toolbar">
        <span class="history-count">{{
          t('ai.historyCount', { n: chatHistory.conversations.length })
        }}</span>
        <el-button size="small" :disabled="!chatHistory.conversations.length" @click="clearHistory">
          {{ t('ai.historyClear') }}
        </el-button>
      </div>
      <div v-if="!chatHistory.conversations.length" class="history-empty">
        {{ t('ai.historyEmpty') }}
      </div>
      <div
        v-for="conv in chatHistory.conversations"
        :key="conv.id"
        class="history-item"
        @click="openConversation(conv)"
      >
        <div class="history-title">{{ conv.title }}</div>
        <div class="history-meta">
          <span>{{ formatChatTime(conv.updatedAt) }}</span>
          <span>{{ t('ai.historyMessages', { n: conv.messages.length }) }}</span>
        </div>
        <el-button
          size="small"
          text
          type="danger"
          class="history-delete"
          @click.stop="removeConversation(conv.id)"
        >
          {{ t('ai.historyDelete') }}
        </el-button>
      </div>
    </el-drawer>
  </aside>
</template>

<style scoped>
.ai-panel {
  flex-shrink: 0;
  display: flex;
  flex-direction: column;
  min-height: 0;
  border-left: 1px solid var(--tx-border);
  background: var(--tx-panel);
}
.ai-header {
  display: flex;
  align-items: center;
  justify-content: space-between;
  padding: 12px 12px 6px 16px;
}
.ai-title {
  display: flex;
  align-items: center;
  gap: 7px;
  color: var(--tx-text);
  font-size: 13px;
  font-weight: 600;
}
.ai-dot {
  width: 7px;
  height: 7px;
  border-radius: 50%;
  background: var(--tx-accent-hover);
  box-shadow: 0 0 10px color-mix(in srgb, var(--tx-accent) 60%, transparent);
}
.ai-scope {
  color: var(--tx-text-3);
  font-size: 11px;
  font-weight: 400;
}
.ai-tabs {
  display: flex;
  gap: 2px;
  padding: 0 12px;
  border-bottom: 1px solid var(--tx-border);
}
.ai-tab {
  flex: 1;
  padding: 7px 0 6px;
  border: 0;
  border-bottom: 2px solid transparent;
  background: transparent;
  color: var(--tx-text-3);
  font: inherit;
  font-size: 12px;
  cursor: pointer;
  transition:
    color 0.15s ease,
    border-color 0.15s ease;
}
.ai-tab:hover:not(:disabled) {
  color: var(--tx-text-2);
}
.ai-tab.active {
  color: var(--tx-accent-hover);
  border-bottom-color: var(--tx-accent);
  font-weight: 600;
}
.ai-tab:disabled {
  opacity: 0.5;
  cursor: default;
}
.ai-subtitle {
  padding: 8px 16px;
  color: var(--tx-text-3);
  font-size: 11px;
  border-bottom: 1px solid var(--tx-border);
}
.ai-context {
  color: var(--tx-text-3);
}
.ai-body {
  flex: 1;
  min-height: 0;
  overflow-y: auto;
  padding: 12px 16px;
}
.ai-text {
  margin: 0;
  color: var(--tx-text-2);
  font-family: inherit;
  font-size: 12.5px;
  line-height: 1.7;
  word-break: break-word;
}
.ai-text.with-commands {
  margin-top: 12px;
  padding-top: 10px;
  border-top: 1px dashed var(--tx-border);
}
/*
 * AI 正文允许被选中文本：全局 base.css 用 body { user-select: none } 禁止误选，
 * 但 AI 产出的结论正是用户要拿走的东西，必须能框选、能 Ctrl+C。
 */
.markdown-body,
.ai-text,
.chat-bubble {
  user-select: text;
}
.markdown-body :deep(h1),
.markdown-body :deep(h2),
.markdown-body :deep(h3),
.markdown-body :deep(h4),
.markdown-body :deep(h5),
.markdown-body :deep(h6) {
  margin: 14px 0 6px;
  color: var(--tx-text);
  font-weight: 600;
  line-height: 1.4;
}
.markdown-body :deep(h1) {
  font-size: 15px;
}
.markdown-body :deep(h2) {
  font-size: 14px;
}
.markdown-body :deep(h3),
.markdown-body :deep(h4),
.markdown-body :deep(h5),
.markdown-body :deep(h6) {
  font-size: 13px;
}
.markdown-body :deep(p) {
  margin: 0 0 8px;
}
.markdown-body :deep(ul),
.markdown-body :deep(ol) {
  margin: 0 0 8px;
  padding-left: 18px;
}
.markdown-body :deep(li) {
  margin: 2px 0;
}
.markdown-body :deep(li > p) {
  margin: 0;
}
.markdown-body :deep(strong) {
  color: var(--tx-text);
  font-weight: 600;
}
.markdown-body :deep(em) {
  color: var(--tx-text);
}
.markdown-body :deep(code) {
  padding: 1px 4px;
  border-radius: 4px;
  background: color-mix(in srgb, var(--tx-bg) 70%, var(--tx-panel));
  font-family: 'SF Mono', Menlo, Consolas, monospace;
  font-size: 11.5px;
}
.markdown-body :deep(pre) {
  margin: 8px 0;
  padding: 10px;
  border-radius: 6px;
  background: var(--tx-bg);
  overflow-x: auto;
}
.markdown-body :deep(pre code) {
  padding: 0;
  background: none;
  font-size: 11.5px;
  line-height: 1.6;
  white-space: pre;
}
.markdown-body :deep(blockquote) {
  margin: 8px 0;
  padding: 2px 0 2px 10px;
  border-left: 2px solid var(--tx-border-strong);
  color: var(--tx-text-3);
}
.markdown-body :deep(a) {
  color: var(--tx-accent-hover);
  text-decoration: none;
}
.markdown-body :deep(a:hover) {
  text-decoration: underline;
}
.markdown-body :deep(hr) {
  margin: 10px 0;
  border: 0;
  border-top: 1px solid var(--tx-border);
}
.markdown-body :deep(table) {
  width: 100%;
  margin: 8px 0;
  border-collapse: collapse;
  font-size: 11.5px;
}
.markdown-body :deep(th),
.markdown-body :deep(td) {
  padding: 4px 6px;
  border: 1px solid var(--tx-border);
  text-align: left;
}
.markdown-body :deep(th) {
  color: var(--tx-text);
  background: color-mix(in srgb, var(--tx-bg) 60%, var(--tx-panel));
}
.markdown-body :deep(img) {
  max-width: 100%;
}
.ai-commands {
  display: flex;
  flex-direction: column;
  gap: 10px;
}
.ai-command-card {
  padding: 10px;
  border-radius: 8px;
  border: 1px solid var(--tx-border);
  background: color-mix(in srgb, var(--tx-panel) 70%, var(--tx-bg));
}
.ai-command-card.risk-medium {
  border-color: color-mix(in srgb, var(--tx-warning) 45%, transparent);
}
.ai-command-card.risk-high {
  border-color: color-mix(in srgb, var(--tx-danger) 60%, transparent);
  background: color-mix(in srgb, var(--tx-danger) 10%, transparent);
}
.ai-command-head {
  display: flex;
  align-items: center;
  gap: 8px;
  margin-bottom: 8px;
}
.ai-command-note {
  color: var(--tx-text-2);
  font-size: 12px;
  line-height: 1.5;
}
.ai-risk-badge {
  flex-shrink: 0;
  padding: 1px 6px;
  border-radius: 4px;
  font-size: 10px;
  font-weight: 600;
  color: var(--tx-text-3);
  background: var(--tx-fill);
}
.ai-risk-badge.risk-low {
  color: var(--tx-accent);
  background: color-mix(in srgb, var(--tx-accent) 16%, transparent);
}
.ai-risk-badge.risk-medium {
  color: var(--tx-warning);
  background: var(--tx-warning-soft);
}
.ai-risk-badge.risk-high {
  color: var(--tx-danger);
  background: var(--tx-danger-soft);
}
.ai-command-code {
  margin: 0;
  padding: 8px 10px;
  border-radius: 6px;
  background: var(--tx-bg);
  color: var(--tx-text);
  font-family: 'SF Mono', Menlo, Consolas, monospace;
  font-size: 12px;
  line-height: 1.55;
  white-space: pre-wrap;
  word-break: break-all;
}
.ai-local-risk,
.ai-command-warn {
  margin: 6px 0 0;
  font-size: 11px;
  line-height: 1.5;
}
.ai-local-risk {
  color: var(--tx-warning);
}
.ai-command-warn {
  color: var(--tx-text-3);
}
.ai-command-actions {
  display: flex;
  gap: 6px;
  margin-top: 8px;
}
.ai-hint {
  display: flex;
  flex-direction: column;
  gap: 10px;
  color: var(--tx-text-3);
  font-size: 12.5px;
  line-height: 1.7;
}
.ai-hint p {
  margin: 0;
}
.ai-error {
  margin-top: 10px;
  padding: 8px 10px;
  border-radius: 6px;
  background: var(--tx-danger-soft);
  color: var(--tx-danger);
  font-size: 12px;
  line-height: 1.6;
  white-space: pre-wrap;
}
.ai-cancelled {
  margin-top: 10px;
  color: var(--tx-text-3);
  font-size: 11px;
}
.ai-composer {
  display: flex;
  gap: 6px;
  padding: 8px 16px 0;
}
.chat-composer {
  flex-direction: column;
  align-items: stretch;
  padding-bottom: 8px;
}
.chat-composer-actions {
  display: flex;
  justify-content: flex-end;
  gap: 6px;
  margin-top: 6px;
}
.ai-footer {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  padding: 10px 16px;
  border-top: 1px solid var(--tx-border);
}
.ai-readonly {
  color: var(--tx-text-3);
  font-size: 10.5px;
}
.ai-actions {
  display: flex;
  gap: 6px;
}

/* 对话历史 */
.history-toolbar {
  display: flex;
  align-items: center;
  justify-content: space-between;
  margin-bottom: 10px;
}
.history-count {
  color: var(--tx-text-3);
  font-size: 12px;
}
.history-empty {
  color: var(--tx-text-3);
  font-size: 13px;
  text-align: center;
  padding: 24px 8px;
}
.history-item {
  position: relative;
  border: 1px solid var(--tx-border);
  border-radius: 6px;
  padding: 8px 10px;
  margin-bottom: 8px;
  cursor: pointer;
}
.history-item:hover {
  border-color: var(--tx-accent);
}
.history-title {
  color: var(--tx-text);
  font-size: 13px;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  padding-right: 48px;
}
.history-meta {
  display: flex;
  gap: 12px;
  color: var(--tx-text-3);
  font-size: 11px;
  margin-top: 4px;
}
.history-delete {
  position: absolute;
  top: 6px;
  right: 6px;
}
.chat-timeline {
  display: flex;
  flex-direction: column;
  gap: 10px;
}
.chat-msg.user {
  display: flex;
  justify-content: flex-end;
}
.chat-bubble {
  max-width: 92%;
  padding: 8px 10px;
  border-radius: 10px 10px 2px 10px;
  background: color-mix(in srgb, var(--tx-accent) 18%, transparent);
  color: var(--tx-text);
  font-size: 12.5px;
  line-height: 1.65;
  white-space: pre-wrap;
  word-break: break-word;
}
.chat-msg.assistant {
  position: relative;
  color: var(--tx-text-2);
  font-family: inherit;
  font-size: 12.5px;
  line-height: 1.7;
  word-break: break-word;
}
/* 复制按钮常驻可见：hover 才出现的按钮移开鼠标就没了，用户找不到 */
.chat-copy-btn {
  position: absolute;
  top: 0;
  right: 0;
  opacity: 0.75;
}
.chat-copy-btn:hover {
  opacity: 1;
}
.chat-msg.assistant :deep(.markdown-body > :first-child) {
  margin-top: 0;
}
.chat-msg.assistant :deep(.markdown-body > :last-child) {
  margin-bottom: 0;
}
.chat-notice {
  padding: 2px 0;
  color: var(--tx-text-3);
  font-size: 11px;
  text-align: center;
}
.chat-tool {
  padding: 10px;
  border-radius: 8px;
  border: 1px solid var(--tx-border);
  background: color-mix(in srgb, var(--tx-panel) 70%, var(--tx-bg));
}
.chat-tool.tool-mcp {
  border-color: color-mix(in srgb, var(--tx-accent) 35%, var(--tx-border));
}
.mcp-badge {
  flex-shrink: 0;
  padding: 0 6px;
  border-radius: 4px;
  background: color-mix(in srgb, var(--tx-accent) 16%, transparent);
  color: var(--tx-accent);
  font-size: 10px;
  font-weight: 650;
  line-height: 18px;
  letter-spacing: 0.4px;
}
.chat-tool.risk-medium {
  border-color: color-mix(in srgb, var(--tx-warning) 45%, transparent);
}
.chat-tool.risk-high {
  border-color: color-mix(in srgb, var(--tx-danger) 60%, transparent);
  background: color-mix(in srgb, var(--tx-danger) 10%, transparent);
}
.chat-tool-head {
  display: flex;
  align-items: center;
  gap: 8px;
}
.chat-tool-purpose {
  flex: 1;
  color: var(--tx-text-2);
  font-size: 12px;
  line-height: 1.5;
  word-break: break-word;
}
.chat-tool-status {
  flex-shrink: 0;
  color: var(--tx-text-3);
  font-size: 10.5px;
}
.status-success {
  color: var(--tx-accent);
}
.status-warn,
.status-awaiting-approval {
  color: var(--tx-warning);
}
.status-failed,
.status-rejected,
.status-skipped {
  color: var(--tx-danger);
}
.chat-tool-code {
  margin: 8px 0 0;
  padding: 8px 10px;
  border-radius: 6px;
  background: var(--tx-bg);
  color: var(--tx-text);
  font-family: 'SF Mono', Menlo, Consolas, monospace;
  font-size: 12px;
  line-height: 1.55;
  white-space: pre-wrap;
  word-break: break-all;
}
.chat-tool-reason,
.chat-tool-error {
  margin: 6px 0 0;
  font-size: 11px;
  line-height: 1.5;
}
.chat-tool-reason {
  color: var(--tx-warning);
}
.chat-tool-error {
  color: var(--tx-danger);
  white-space: pre-wrap;
}
.chat-tool-actions {
  display: flex;
  gap: 6px;
  margin-top: 8px;
}
.chat-output-toggle {
  margin-top: 8px;
  padding: 0;
  border: 0;
  background: transparent;
  color: var(--tx-accent-hover);
  font: inherit;
  font-size: 11px;
  cursor: pointer;
}
.chat-output {
  max-height: 220px;
  margin: 6px 0 0;
  padding: 8px 10px;
  overflow: auto;
  border-radius: 6px;
  background: var(--tx-bg);
  color: var(--tx-text-2);
  font-family: 'SF Mono', Menlo, Consolas, monospace;
  font-size: 11px;
  line-height: 1.55;
  white-space: pre-wrap;
  word-break: break-all;
}
.chat-hint-dim {
  color: var(--tx-text-3);
  font-size: 11.5px;
}
</style>
