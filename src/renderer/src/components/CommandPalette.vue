<script setup lang="ts">
import { computed, onMounted, onUnmounted, ref, watch } from 'vue'
import { Snippet } from '@shared/types'
import { useSnippetStore } from '../stores/snippets'
import { executeSnippet } from '../snippets/execute'
import { t } from '../i18n'

const props = defineProps<{
  visible: boolean
  sessionId: string
}>()

const emit = defineEmits<{
  close: []
  send: [command: string]
  'new-local': []
}>()

const snippetStore = useSnippetStore()

const search = ref('')
const selectedIndex = ref(0)

interface Command {
  label: string
  description: string
  command: string
  category: string
}

/** 面板结果项：内置命令直接下发文本，用户快捷命令走统一下发路径 */
interface PaletteItem {
  key: string
  label: string
  description: string
  category: string
  builtin?: string
  snippet?: Snippet
  /** 面板动作（不向终端下发文本） */
  action?: 'new-local-terminal'
}

const commands = computed<Command[]>(() => [
  {
    label: 'ls',
    description: t('palette.ls'),
    command: 'ls -la\n',
    category: t('palette.catFiles')
  },
  { label: 'cd', description: t('palette.cd'), command: 'cd ', category: t('palette.catFiles') },
  {
    label: 'pwd',
    description: t('palette.pwd'),
    command: 'pwd\n',
    category: t('palette.catFiles')
  },
  { label: 'cat', description: t('palette.cat'), command: 'cat ', category: t('palette.catFiles') },
  {
    label: 'tail -f',
    description: t('palette.tailf'),
    command: 'tail -f ',
    category: t('palette.catLogs')
  },
  {
    label: 'grep',
    description: t('palette.grep'),
    command: 'grep ',
    category: t('palette.catSearch')
  },
  {
    label: 'find',
    description: t('palette.find'),
    command: 'find . -name ',
    category: t('palette.catSearch')
  },
  {
    label: 'ps aux',
    description: t('palette.ps'),
    command: 'ps aux\n',
    category: t('palette.catSystem')
  },
  {
    label: 'top',
    description: t('palette.top'),
    command: 'top\n',
    category: t('palette.catSystem')
  },
  {
    label: 'df -h',
    description: t('palette.df'),
    command: 'df -h\n',
    category: t('palette.catSystem')
  },
  {
    label: 'free -h',
    description: t('palette.free'),
    command: 'free -h\n',
    category: t('palette.catSystem')
  },
  {
    label: 'netstat',
    description: t('palette.netstat'),
    command: 'netstat -tulpn\n',
    category: t('palette.catNetwork')
  },
  {
    label: 'curl',
    description: t('palette.curl'),
    command: 'curl ',
    category: t('palette.catNetwork')
  },
  {
    label: 'ping',
    description: t('palette.ping'),
    command: 'ping ',
    category: t('palette.catNetwork')
  },
  {
    label: 'ssh',
    description: t('palette.ssh'),
    command: 'ssh ',
    category: t('palette.catNetwork')
  },
  {
    label: 'scp',
    description: t('palette.scp'),
    command: 'scp ',
    category: t('palette.catNetwork')
  },
  {
    label: 'tar',
    description: t('palette.tar'),
    command: 'tar -czvf ',
    category: t('palette.catFiles')
  },
  {
    label: 'chmod',
    description: t('palette.chmod'),
    command: 'chmod ',
    category: t('palette.catFiles')
  },
  {
    label: 'chown',
    description: t('palette.chown'),
    command: 'chown ',
    category: t('palette.catFiles')
  },
  {
    label: 'mkdir',
    description: t('palette.mkdir'),
    command: 'mkdir ',
    category: t('palette.catFiles')
  },
  { label: 'rm', description: t('palette.rm'), command: 'rm ', category: t('palette.catFiles') },
  { label: 'cp', description: t('palette.cp'), command: 'cp ', category: t('palette.catFiles') },
  { label: 'mv', description: t('palette.mv'), command: 'mv ', category: t('palette.catFiles') },
  { label: 'vim', description: t('palette.vim'), command: 'vim ', category: t('palette.catEdit') },
  {
    label: 'nano',
    description: t('palette.nano'),
    command: 'nano ',
    category: t('palette.catEdit')
  },
  {
    label: 'git status',
    description: t('palette.gitStatus'),
    command: 'git status\n',
    category: 'Git'
  },
  {
    label: 'git log',
    description: t('palette.gitLog'),
    command: 'git log --oneline\n',
    category: 'Git'
  },
  { label: 'git pull', description: t('palette.gitPull'), command: 'git pull\n', category: 'Git' },
  {
    label: 'docker ps',
    description: t('palette.dockerPs'),
    command: 'docker ps\n',
    category: 'Docker'
  },
  {
    label: 'docker logs',
    description: t('palette.dockerLogs'),
    command: 'docker logs ',
    category: 'Docker'
  },
  {
    label: 'kubectl get pods',
    description: 'K8s Pods',
    command: 'kubectl get pods\n',
    category: 'K8s'
  },
  {
    label: 'systemctl',
    description: t('palette.systemctl'),
    command: 'systemctl ',
    category: t('palette.catSystem')
  },
  {
    label: 'journalctl',
    description: t('palette.journalctl'),
    command: 'journalctl -u ',
    category: t('palette.catLogs')
  },
  {
    label: 'clear',
    description: t('palette.clear'),
    command: 'clear\n',
    category: t('palette.catSystem')
  },
  {
    label: 'exit',
    description: t('palette.exit'),
    command: 'exit\n',
    category: t('palette.catSystem')
  }
])

const items = computed<PaletteItem[]>(() => {
  const actions: PaletteItem[] = [
    {
      key: 'action:new-local-terminal',
      label: t('local.new'),
      description: t('local.newDesc'),
      category: t('local.category'),
      action: 'new-local-terminal'
    }
  ]
  const builtins: PaletteItem[] = commands.value.map((c) => ({
    key: `builtin:${c.label}`,
    label: c.label,
    description: c.description,
    category: c.category,
    builtin: c.command
  }))
  const snippets: PaletteItem[] = snippetStore.snippets.map((s) => ({
    key: `snippet:${s.id}`,
    label: s.name,
    description: s.description || s.command,
    category: snippetStore.groupName(s.groupId) || t('snippet.ungrouped'),
    snippet: s
  }))
  return [...actions, ...builtins, ...snippets]
})

const filtered = computed(() => {
  const q = search.value.toLowerCase().trim()
  if (!q) return items.value
  return items.value.filter(
    (c) =>
      c.label.toLowerCase().includes(q) ||
      c.description.toLowerCase().includes(q) ||
      c.category.toLowerCase().includes(q) ||
      (c.snippet?.command.toLowerCase().includes(q) ?? false)
  )
})

watch(filtered, () => {
  selectedIndex.value = 0
})

function onKeyDown(e: KeyboardEvent): void {
  if (!props.visible) return
  if (e.key === 'Escape') {
    emit('close')
  } else if (e.key === 'ArrowDown') {
    e.preventDefault()
    selectedIndex.value = Math.min(selectedIndex.value + 1, filtered.value.length - 1)
  } else if (e.key === 'ArrowUp') {
    e.preventDefault()
    selectedIndex.value = Math.max(selectedIndex.value - 1, 0)
  } else if (e.key === 'Enter') {
    e.preventDefault()
    const cmd = filtered.value[selectedIndex.value]
    if (cmd) void selectCommand(cmd)
  }
}

// 面板打开时刷新快捷命令，保证新建的片段立即可搜到
watch(
  () => props.visible,
  (visible) => {
    if (visible) void snippetStore.load()
  }
)

onMounted(() => {
  document.addEventListener('keydown', onKeyDown)
})

onUnmounted(() => {
  document.removeEventListener('keydown', onKeyDown)
})

async function selectCommand(cmd: PaletteItem): Promise<void> {
  if (cmd.action === 'new-local-terminal') {
    emit('new-local')
    emit('close')
    return
  }
  if (cmd.snippet) {
    // 用户快捷命令：含参数时先填参确认，确认后才下发；取消则面板保持打开
    const done = await executeSnippet(cmd.snippet, props.sessionId)
    if (done) emit('close')
    return
  }
  if (cmd.builtin !== undefined) {
    emit('send', cmd.builtin)
    emit('close')
  }
}
</script>

<template>
  <Teleport to="body">
    <div v-if="visible" class="cmd-palette-overlay" @click.self="emit('close')">
      <div class="cmd-palette">
        <div class="cmd-search">
          <span class="cmd-icon">⌘</span>
          <input
            ref="searchInput"
            v-model="search"
            class="cmd-input"
            :placeholder="t('palette.placeholder')"
            autofocus
          />
          <span class="cmd-hint">{{ t('palette.escClose') }}</span>
        </div>
        <div class="cmd-list">
          <div
            v-for="(cmd, idx) in filtered"
            :key="cmd.key"
            class="cmd-item"
            :class="{ active: idx === selectedIndex }"
            @click="selectCommand(cmd)"
          >
            <div class="cmd-item-left">
              <code class="cmd-label">{{ cmd.label }}</code>
              <span class="cmd-desc">{{ cmd.description }}</span>
            </div>
            <span class="cmd-category">{{ cmd.category }}</span>
          </div>
          <div v-if="filtered.length === 0" class="cmd-empty">{{ t('palette.empty') }}</div>
        </div>
      </div>
    </div>
  </Teleport>
</template>

<style scoped>
.cmd-palette-overlay {
  position: fixed;
  inset: 0;
  z-index: 9999;
  background: var(--el-mask-color);
  display: flex;
  align-items: flex-start;
  justify-content: center;
  padding-top: 15vh;
  backdrop-filter: blur(4px);
}
.cmd-palette {
  width: 560px;
  max-height: 420px;
  background: var(--tx-card);
  border: 1px solid var(--tx-border);
  border-radius: 12px;
  box-shadow: var(--tx-shadow-lg);
  overflow: hidden;
  display: flex;
  flex-direction: column;
}
.cmd-search {
  display: flex;
  align-items: center;
  gap: 10px;
  padding: 14px 18px;
  border-bottom: 1px solid var(--tx-border);
  background: var(--tx-panel);
}
.cmd-icon {
  color: var(--tx-text-3);
  font-size: 14px;
}
.cmd-input {
  flex: 1;
  background: transparent;
  border: none;
  outline: none;
  color: var(--tx-text);
  font-size: 15px;
  font-family: inherit;
}
.cmd-input::placeholder {
  color: var(--tx-text-3);
}
.cmd-hint {
  font-size: 12px;
  color: var(--tx-text-3);
  background: var(--tx-fill);
  padding: 2px 8px;
  border-radius: 4px;
}
.cmd-list {
  overflow-y: auto;
  max-height: 340px;
  padding: 6px;
}
.cmd-item {
  display: flex;
  align-items: center;
  justify-content: space-between;
  padding: 10px 14px;
  border-radius: 8px;
  cursor: pointer;
  transition: background 0.15s;
}
.cmd-item:hover,
.cmd-item.active {
  background: var(--tx-hover);
}
.cmd-item-left {
  display: flex;
  align-items: center;
  gap: 12px;
  min-width: 0;
}
.cmd-label {
  font-size: 13px;
  color: var(--tx-accent-hover);
  background: var(--tx-accent-soft);
  padding: 2px 8px;
  border-radius: 4px;
  font-family: 'Menlo, Monaco, monospace';
  white-space: nowrap;
}
.cmd-desc {
  font-size: 13px;
  color: var(--tx-text-2);
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.cmd-category {
  font-size: 11px;
  color: var(--tx-text-3);
  background: var(--tx-fill);
  padding: 2px 8px;
  border-radius: 4px;
  white-space: nowrap;
  flex-shrink: 0;
}
.cmd-empty {
  padding: 30px;
  text-align: center;
  color: var(--tx-text-3);
  font-size: 13px;
}
</style>
