<script setup lang="ts">
import { computed, onMounted, reactive, watch } from 'vue'
import { ElMessage, ElMessageBox } from 'element-plus'
import { ArrowRight, Folder, MagicStick, Setting } from '@element-plus/icons-vue'
import { useAppStore } from '../stores/app'
import { useSessionStore } from '../stores/sessions'
import { t } from '../i18n'
import type { ConnectionFilter } from '../filter'

const props = defineProps<{
  filter: ConnectionFilter
  /** 从会话视图进入连接中心时自动展开「最近」分组 */
  autoExpandRecent?: boolean
}>()

const emit = defineEmits<{
  changeFilter: [filter: ConnectionFilter]
  openSettings: []
  openBatchAi: []
}>()

const store = useAppStore()
const sessionStore = useSessionStore()

const favoriteCount = computed(() => store.connections.filter((c) => c.favorite).length)
const recentIds = computed(() => sessionStore.recentIds.slice(0, 7))
const frequentIds = computed(() => sessionStore.frequentIds.slice(0, 7))
const favoriteConnections = computed(() => store.connections.filter((c) => c.favorite))

/** 最近/常用只存 ID，连接被删除时退化为显示 ID */
function resolveConn(id: string): { id: string; name: string; online: boolean; favorite: boolean } {
  const c = store.connections.find((x) => x.id === id)
  return { id, name: c?.name ?? id, online: c?.online ?? false, favorite: c?.favorite ?? false }
}
const recentConnections = computed(() => recentIds.value.map(resolveConn))
const frequentConnections = computed(() => frequentIds.value.map(resolveConn))

// 树节点展开状态
const expandedGroups = reactive<Record<string, boolean>>({
  favorite: false,
  recent: Boolean(props.autoExpandRecent),
  frequent: false
})

watch(
  () => props.autoExpandRecent,
  (value) => {
    if (value) expandedGroups.recent = true
  }
)

function toggleGroup(key: string): void {
  expandedGroups[key] = !expandedGroups[key]
}

function isActive(f: ConnectionFilter): boolean {
  return (
    props.filter.kind === f.kind &&
    (props.filter.kind !== 'group' || f.kind !== 'group' || props.filter.groupId === f.groupId)
  )
}

// ---- 分组右键菜单 ----
const menu = reactive({
  visible: false,
  x: 0,
  y: 0,
  groupId: '',
  label: ''
})
function onGroupContextMenu(e: MouseEvent, id: string, name: string): void {
  menu.visible = true
  menu.x = e.clientX
  menu.y = e.clientY
  menu.groupId = id
  menu.label = name
}
function hideMenu(): void {
  menu.visible = false
}
window.addEventListener('click', hideMenu)

async function renameGroup(): Promise<void> {
  try {
    const { value } = await ElMessageBox.prompt(t('tree.newGroupName'), t('tree.renameGroup'), {
      inputValue: menu.label,
      inputPattern: /\S+/,
      inputErrorMessage: t('common.nameNotEmpty')
    })
    await window.api.updateGroup(menu.groupId, value)
    await store.refresh()
  } catch {
    /* 取消 */
  }
}

async function deleteGroup(): Promise<void> {
  try {
    await ElMessageBox.confirm(
      t('tree.deleteGroupConfirm', { name: menu.label }),
      t('common.confirmDelete'),
      {
        type: 'warning'
      }
    )
    await store.deleteGroup(menu.groupId)
    ElMessage.success(t('tree.groupDeleted'))
    if (props.filter.kind === 'group' && props.filter.groupId === menu.groupId) {
      emit('changeFilter', { kind: 'all' })
    }
  } catch {
    /* 取消或失败 */
  }
}

onMounted(() => store.refresh())
</script>

<template>
  <div class="side-nav">
    <!-- 全部 -->
    <div
      class="tree-item"
      :class="{ active: isActive({ kind: 'all' }) }"
      @click="emit('changeFilter', { kind: 'all' })"
    >
      <span class="tree-label">{{ t('tree.all') }}</span>
      <span class="tree-count">{{ store.connections.length }}</span>
      <el-icon class="tree-settings" @click.stop="emit('openSettings')"><Setting /></el-icon>
    </div>

    <!-- 收藏 -->
    <div class="tree-group">
      <div class="tree-item group-header" @click="toggleGroup('favorite')">
        <el-icon class="tree-arrow" :class="{ expanded: expandedGroups.favorite }">
          <ArrowRight />
        </el-icon>
        <el-icon class="tree-icon"><Folder /></el-icon>
        <span class="tree-label">{{ t('tree.favorite') }}</span>
        <span class="tree-count">{{ favoriteCount }}</span>
      </div>
      <div v-show="expandedGroups.favorite" class="tree-children">
        <div
          v-for="c in favoriteConnections"
          :key="c.id"
          class="tree-item child-item"
          @click="emit('changeFilter', { kind: 'favorite' })"
        >
          <span class="status-dot" :class="{ online: c.online }" />
          <span class="tree-label">{{ c.name }}</span>
          <span class="proto-badge">SSH</span>
          <span v-if="c.favorite" class="fav-star">★</span>
        </div>
      </div>
    </div>

    <!-- 最近 -->
    <div class="tree-group">
      <div class="tree-item group-header" @click="toggleGroup('recent')">
        <el-icon class="tree-arrow" :class="{ expanded: expandedGroups.recent }">
          <ArrowRight />
        </el-icon>
        <el-icon class="tree-icon"><Folder /></el-icon>
        <span class="tree-label">{{ t('tree.recent') }}</span>
        <span class="tree-count">{{ recentIds.length }}</span>
      </div>
      <div v-show="expandedGroups.recent" class="tree-children">
        <div
          v-for="c in recentConnections"
          :key="c.id"
          class="tree-item child-item"
          @click="emit('changeFilter', { kind: 'recent' })"
        >
          <span class="status-dot" :class="{ online: c.online }" />
          <span class="tree-label">{{ c.name }}</span>
          <span class="proto-badge">SSH</span>
          <span v-if="c.favorite" class="fav-star">★</span>
        </div>
      </div>
    </div>

    <!-- 常用 -->
    <div class="tree-group">
      <div class="tree-item group-header" @click="toggleGroup('frequent')">
        <el-icon class="tree-arrow" :class="{ expanded: expandedGroups.frequent }">
          <ArrowRight />
        </el-icon>
        <el-icon class="tree-icon"><Folder /></el-icon>
        <span class="tree-label">{{ t('tree.frequent') }}</span>
        <span class="tree-count">{{ frequentIds.length }}</span>
      </div>
      <div v-show="expandedGroups.frequent" class="tree-children">
        <div
          v-for="c in frequentConnections"
          :key="c.id"
          class="tree-item child-item"
          @click="emit('changeFilter', { kind: 'frequent' })"
        >
          <span class="status-dot" :class="{ online: c.online }" />
          <span class="tree-label">{{ c.name }}</span>
          <span class="proto-badge">SSH</span>
          <span v-if="c.favorite" class="fav-star">★</span>
        </div>
      </div>
    </div>

    <!-- 自定义分组 -->
    <div v-if="store.groups.length > 0" class="tree-divider" />
    <div
      v-for="g in store.groups"
      :key="g.id"
      class="tree-item"
      :class="{ active: isActive({ kind: 'group', groupId: g.id }) }"
      @click="emit('changeFilter', { kind: 'group', groupId: g.id })"
      @contextmenu.prevent="onGroupContextMenu($event, g.id, g.name)"
    >
      <el-icon class="tree-icon"><Folder /></el-icon>
      <span class="tree-label">{{ g.name }}</span>
      <span class="tree-count">{{
        store.connections.filter((c) => c.groupId === g.id).length
      }}</span>
    </div>

    <!-- 批量 AI 运维入口 -->
    <div class="tree-batch">
      <button class="tree-batch-btn" @click="emit('openBatchAi')">
        <el-icon><MagicStick /></el-icon>
        <span>{{ t('tree.batchAi') }}</span>
      </button>
    </div>

    <!-- 右键菜单 -->
    <div
      v-if="menu.visible"
      class="context-menu"
      :style="{ left: `${menu.x}px`, top: `${menu.y}px` }"
      @click.stop
    >
      <div class="menu-item" @click="renameGroup">{{ t('common.rename') }}</div>
      <div class="menu-item danger" @click="deleteGroup">{{ t('tree.deleteGroupTitle') }}</div>
    </div>
  </div>
</template>

<style scoped>
.side-nav {
  display: flex;
  flex-direction: column;
  height: 100%;
  background: var(--tx-panel);
  overflow-y: auto;
  padding: 8px;
}

.tree-item {
  display: flex;
  align-items: center;
  gap: 7px;
  min-height: 32px;
  padding: 6px 9px;
  border-radius: 6px;
  font-size: 13px;
  color: var(--tx-text-2);
  cursor: pointer;
  white-space: nowrap;
  user-select: none;
}
.tree-item:hover {
  background: var(--tx-hover);
  color: var(--tx-text);
}
.tree-item.active {
  background: color-mix(in srgb, var(--tx-accent) 16%, transparent);
  color: var(--tx-accent-hover);
  box-shadow: inset 2px 0 0 var(--tx-accent);
}

.group-header {
  margin-top: 3px;
  color: var(--tx-text);
  font-weight: 550;
}

.tree-arrow {
  font-size: 12px;
  transition: transform 0.2s;
  color: var(--tx-text-3);
}
.tree-arrow.expanded {
  transform: rotate(90deg);
}

.tree-icon {
  font-size: 14px;
  color: var(--tx-text-3);
  flex-shrink: 0;
}
.tree-item.active .tree-icon {
  color: var(--tx-accent-hover);
}

.tree-label {
  flex: 1;
  overflow: hidden;
  text-overflow: ellipsis;
}

.tree-count {
  font-size: 11px;
  color: var(--tx-text-3);
  background: var(--tx-fill);
  padding: 0 6px;
  border-radius: 8px;
  min-width: 18px;
  text-align: center;
}
.tree-item.active .tree-count {
  background: color-mix(in srgb, var(--tx-accent) 22%, transparent);
  color: var(--tx-accent-hover);
}

.tree-settings {
  font-size: 13px;
  color: var(--tx-text-3);
  cursor: pointer;
}
.tree-settings:hover {
  color: var(--tx-accent-hover);
}

.tree-children {
  margin-left: 7px;
  padding-left: 13px;
  border-left: 1px solid var(--tx-border);
}
.child-item {
  min-height: 29px;
  padding: 5px 9px;
  font-size: 12px;
}
.status-dot {
  flex-shrink: 0;
  width: 7px;
  height: 7px;
  border-radius: 50%;
  background: var(--tx-text-3);
  opacity: 0.55;
}
.status-dot.online {
  background: var(--tx-accent);
  opacity: 1;
  box-shadow: 0 0 0 3px color-mix(in srgb, var(--tx-accent) 16%, transparent);
}
.proto-badge {
  flex-shrink: 0;
  padding: 0 4px;
  border: 1px solid var(--tx-border);
  border-radius: 4px;
  color: var(--tx-text-3);
  font-size: 9px;
  letter-spacing: 0.04em;
  line-height: 1.5;
}
.fav-star {
  flex-shrink: 0;
  color: var(--tx-warning);
  font-size: 11px;
}

.tree-divider {
  height: 1px;
  background: var(--tx-border);
  margin: 8px 12px;
}

.context-menu {
  position: fixed;
  z-index: 3000;
  background: var(--tx-card);
  border: 1px solid var(--tx-border);
  border-radius: 8px;
  box-shadow: var(--tx-shadow-md);
  padding: 4px 0;
  min-width: 110px;
}
.menu-item {
  padding: 7px 14px;
  font-size: 13px;
  color: var(--tx-text);
  cursor: pointer;
}
.menu-item:hover {
  background: var(--tx-hover);
}
.menu-item.danger {
  color: var(--tx-danger);
}

.tree-batch {
  margin-top: auto;
  padding-top: 10px;
}
.tree-batch-btn {
  display: flex;
  align-items: center;
  justify-content: center;
  gap: 6px;
  width: 100%;
  height: 32px;
  border: 1px solid var(--tx-border);
  border-radius: 6px;
  background: transparent;
  color: var(--tx-accent);
  font-size: 12px;
  cursor: pointer;
  transition:
    background 0.15s,
    border-color 0.15s;
}
.tree-batch-btn:hover {
  background: var(--tx-accent-soft);
  border-color: color-mix(in srgb, var(--tx-accent) 45%, transparent);
}
</style>
