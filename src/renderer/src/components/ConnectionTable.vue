<script setup lang="ts">
import { computed, onMounted, onUnmounted, ref, watch } from 'vue'
import { ElMessage, ElMessageBox } from 'element-plus'
import { Clock, DocumentCopy, MoreFilled, Star, StarFilled } from '@element-plus/icons-vue'
import SettingsSegmented from './SettingsSegmented.vue'
import { useAppStore } from '../stores/app'
import { useSessionStore } from '../stores/sessions'
import type { ConnectionFilter } from '../filter'
import { t } from '../i18n'
import { copyToClipboard } from '../utils/clipboard'
import type { ConnectionWithStatus } from '@shared/types'

const props = defineProps<{
  search: string
  filter: ConnectionFilter
}>()

const emit = defineEmits<{
  connect: [id: string]
  edit: [id: string]
  clone: [id: string]
}>()

const store = useAppStore()
const sessionStore = useSessionStore()

const selected = ref<string[]>([])
const expanded = ref<string[]>([])
const sortKey = ref<'latency' | 'name' | 'address' | null>(null)
const sortAsc = ref(true)

type ConnView = 'card' | 'table'
const VIEW_STORAGE_KEY = 'terminalx.connectionView'
function loadView(): ConnView {
  try {
    return localStorage.getItem(VIEW_STORAGE_KEY) === 'table' ? 'table' : 'card'
  } catch {
    return 'card'
  }
}
const view = ref<ConnView>(loadView())
function setView(value: string): void {
  view.value = value === 'table' ? 'table' : 'card'
  try {
    localStorage.setItem(VIEW_STORAGE_KEY, view.value)
  } catch {
    /* 存储不可用时仅本次会话生效 */
  }
}

const cardSort = computed({
  get: () => sortKey.value ?? '',
  set: (v: string) => {
    sortKey.value = v === 'name' || v === 'latency' || v === 'address' ? v : null
    sortAsc.value = true
  }
})

function probeClass(id: string): 'ok' | 'bad' | 'pending' {
  const p = store.probes[id]
  if (p == null) return 'pending'
  return p === null ? 'bad' : 'ok'
}

const OS_ICON_PATH =
  'M12.504 0c-.155 0-.315.008-.48.021-4.226.333-3.105 4.807-3.17 6.298-.076 1.092-.3 1.953-1.05 3.02-.885 1.051-2.127 2.75-2.716 4.521-.278.832-.41 1.684-.287 2.489a.424.424 0 00-.11.135c-.26.268-.45.6-.663.839-.199.199-.485.267-.797.4-.313.136-.658.269-.864.68-.09.189-.136.394-.132.602 0 .199.027.4.055.536.058.399.116.728.04.97-.249.68-.28 1.145-.106 1.484.174.334.535.47.94.601.81.2 1.91.135 2.774.6.926.466 1.866.67 2.616.47.526-.116.97-.464 1.208-.946.587-.003 1.23-.269 2.26-.334.699-.058 1.574.267 2.577.2.025.134.063.198.114.333l.003.003c.391.778 1.113 1.132 1.884 1.071.771-.06 1.592-.536 2.257-1.306.631-.765 1.683-1.084 2.378-1.503.348-.199.629-.469.649-.853.023-.4-.2-.811-.714-1.376v-.097l-.003-.003c-.17-.2-.25-.535-.338-.926-.085-.401-.182-.786-.492-1.046h-.003c-.059-.054-.123-.067-.188-.135a.357.357 0 00-.19-.064c.431-1.278.264-2.55-.173-3.694-.533-1.41-1.465-2.638-2.175-3.483-.796-1.005-1.576-1.957-1.56-3.368.026-2.152.236-6.133-3.544-6.139zm.529 3.405h.013c.213 0 .396.062.584.198.19.135.33.332.438.533.105.259.158.459.166.724 0-.02.006-.04.006-.06v.105a.086.086 0 01-.004-.021l-.004-.024a1.807 1.807 0 01-.15.706.953.953 0 01-.213.335.71.71 0 00-.088-.042c-.104-.045-.198-.064-.284-.133a1.312 1.312 0 00-.22-.066c.05-.06.146-.133.183-.198.053-.128.082-.264.088-.402v-.02a1.21 1.21 0 00-.061-.4c-.045-.134-.101-.2-.183-.333-.084-.066-.167-.132-.267-.132h-.016c-.093 0-.176.03-.262.132a.8.8 0 00-.205.334 1.18 1.18 0 00-.09.4v.019c.002.089.008.179.02.267-.193-.067-.438-.135-.607-.202a1.635 1.635 0 01-.018-.2v-.02a1.772 1.772 0 01.15-.768c.082-.22.232-.406.43-.533a.985.985 0 01.594-.2zm-2.962.059h.036c.142 0 .27.048.399.135.146.129.264.288.344.465.09.199.14.4.153.667v.004c.007.134.006.2-.002.266v.08c-.03.007-.056.018-.083.024-.152.055-.274.135-.393.2.012-.09.013-.18.003-.267v-.015c-.012-.133-.04-.2-.082-.333a.613.613 0 00-.166-.267.248.248 0 00-.183-.064h-.021c-.071.006-.13.04-.186.132a.552.552 0 00-.12.27.944.944 0 00-.023.33v.015c.012.135.037.2.08.334.046.134.098.2.166.268.01.009.02.018.034.024-.07.057-.117.07-.176.136a.304.304 0 01-.131.068 2.62 2.62 0 01-.275-.402 1.772 1.772 0 01-.155-.667 1.759 1.759 0 01.08-.668 1.43 1.43 0 01.283-.535c.128-.133.26-.2.418-.2zm1.37 1.706c.332 0 .733.065 1.216.399.293.2.523.269 1.052.468h.003c.255.136.405.266.478.399v-.131a.571.571 0 01.016.47c-.123.31-.516.643-1.063.842v.002c-.268.135-.501.333-.775.465-.276.135-.588.292-1.012.267a1.139 1.139 0 01-.448-.067 3.566 3.566 0 01-.322-.198c-.195-.135-.363-.332-.612-.465v-.005h-.005c-.4-.246-.616-.512-.686-.71-.07-.268-.005-.47.193-.6.224-.135.38-.271.483-.336.104-.074.143-.102.176-.131h.002v-.003c.169-.202.436-.47.839-.601.139-.036.294-.065.466-.065zm2.8 2.142c.358 1.417 1.196 3.475 1.735 4.473.286.534.855 1.659 1.102 3.024.156-.005.33.018.513.064.646-1.671-.546-3.467-1.089-3.966-.22-.2-.232-.335-.123-.335.59.534 1.365 1.572 1.646 2.757.13.535.16 1.104.021 1.67.067.028.135.06.205.067 1.032.534 1.413.938 1.23 1.537v-.043c-.06-.003-.12 0-.18 0h-.016c.151-.467-.182-.825-1.065-1.224-.915-.4-1.646-.336-1.77.465-.008.043-.013.066-.018.135-.068.023-.139.053-.209.064-.43.268-.662.669-.793 1.187-.13.533-.17 1.156-.205 1.869v.003c-.02.334-.17.838-.319 1.35-1.5 1.072-3.58 1.538-5.348.334a2.645 2.645 0 00-.402-.533 1.45 1.45 0 00-.275-.333c.182 0 .338-.03.465-.067a.615.615 0 00.314-.334c.108-.267 0-.697-.345-1.163-.345-.467-.931-.995-1.788-1.521-.63-.4-.986-.87-1.15-1.396-.165-.534-.143-1.085-.015-1.645.245-1.07.873-2.11 1.274-2.763.107-.065.037.135-.408.974-.396.751-1.14 2.497-.122 3.854a8.123 8.123 0 01.647-2.876c.564-1.278 1.743-3.504 1.836-5.268.048.036.217.135.289.202.218.133.38.333.59.465.21.201.477.335.876.335.039.003.075.006.11.006.412 0 .73-.134.997-.268.29-.134.52-.334.74-.4h.005c.467-.135.835-.402 1.044-.7zm2.185 8.958c.037.6.343 1.245.882 1.377.588.134 1.434-.333 1.791-.765l.211-.01c.315-.007.577.01.847.268l.003.003c.208.199.305.53.391.876.085.4.154.78.409 1.066.486.527.645.906.636 1.14l.003-.007v.018l-.003-.012c-.015.262-.185.396-.498.595-.63.401-1.746.712-2.457 1.57-.618.737-1.37 1.14-2.036 1.191-.664.053-1.237-.2-1.574-.898l-.005-.003c-.21-.4-.12-1.025.056-1.69.176-.668.428-1.344.463-1.897.037-.714.076-1.335.195-1.814.12-.465.308-.797.641-.984l.045-.022zm-10.814.049h.01c.053 0 .105.005.157.014.376.055.706.333 1.023.752l.91 1.664.003.003c.243.533.754 1.064 1.189 1.637.434.598.77 1.131.729 1.57v.006c-.057.744-.48 1.148-1.125 1.294-.645.135-1.52.002-2.395-.464-.968-.536-2.118-.469-2.857-.602-.369-.066-.61-.2-.723-.4-.11-.2-.113-.602.123-1.23v-.004l.002-.003c.117-.334.03-.752-.027-1.118-.055-.401-.083-.71.043-.94.16-.334.396-.4.69-.533.294-.135.64-.202.915-.47h.002v-.002c.256-.268.445-.601.668-.838.19-.201.38-.336.663-.336zm7.159-9.074c-.435.201-.945.535-1.488.535-.542 0-.97-.267-1.28-.466-.154-.134-.28-.268-.373-.335-.164-.134-.144-.333-.074-.333.109.016.129.134.199.2.096.066.215.2.36.333.292.2.68.467 1.167.467.485 0 1.053-.267 1.398-.466.195-.135.445-.334.648-.467.156-.136.149-.267.279-.267.128.016.034.134-.147.332a8.097 8.097 0 01-.69.468zm-1.082-1.583V5.64c-.006-.02.013-.042.029-.05.074-.043.18-.027.26.004.063 0 .16.067.15.135-.006.049-.085.066-.135.066-.055 0-.092-.043-.141-.068-.052-.018-.146-.008-.163-.065zm-.551 0c-.02.058-.113.049-.166.066-.047.025-.086.068-.14.068-.05 0-.13-.02-.136-.068-.01-.066.088-.133.15-.133.08-.031.184-.047.259-.005.019.009.036.03.03.05v.02h.003z'

const groupName = (id: string | null): string =>
  id ? (store.groups.find((g) => g.id === id)?.name ?? '') : ''

const rows = computed<ConnectionWithStatus[]>(() => {
  const q = props.search.trim().toLowerCase()
  const f = props.filter
  let list = store.connections
  if (f.kind === 'favorite') {
    list = list.filter((c) => c.favorite)
  } else if (f.kind === 'recent') {
    const ids = new Set(sessionStore.recentIds)
    list = list.filter((c) => ids.has(c.id))
  } else if (f.kind === 'frequent') {
    const ids = new Set(sessionStore.frequentIds)
    list = list.filter((c) => ids.has(c.id))
  } else if (f.kind === 'group') {
    const gid = f.groupId
    list = list.filter((c) => c.groupId === gid)
  }
  if (q) {
    list = list.filter((c) => c.name.toLowerCase().includes(q))
  }
  // 排序
  if (sortKey.value) {
    const key = sortKey.value
    const asc = sortAsc.value
    list = [...list].sort((a, b) => {
      let va: number | string = 0
      let vb: number | string = 0
      if (key === 'latency') {
        va = store.probes[a.id] ?? 9999
        vb = store.probes[b.id] ?? 9999
      } else if (key === 'name') {
        va = a.name.toLowerCase()
        vb = b.name.toLowerCase()
      } else if (key === 'address') {
        va = a.host.toLowerCase()
        vb = b.host.toLowerCase()
      }
      if (va < vb) return asc ? -1 : 1
      if (va > vb) return asc ? 1 : -1
      return 0
    })
  }
  return list
})

function toggleSort(key: 'latency' | 'name' | 'address'): void {
  if (sortKey.value === key) {
    sortAsc.value = !sortAsc.value
  } else {
    sortKey.value = key
    sortAsc.value = true
  }
}

const allChecked = computed(
  () => rows.value.length > 0 && rows.value.every((r) => selected.value.includes(r.id))
)

function toggleAll(): void {
  selected.value = allChecked.value ? [] : rows.value.map((r) => r.id)
}

function toggleExpanded(id: string): void {
  const i = expanded.value.indexOf(id)
  if (i >= 0) expanded.value.splice(i, 1)
  else expanded.value.push(id)
}

async function toggleFavorite(id: string): Promise<void> {
  try {
    await store.toggleFavorite(id)
  } catch (err) {
    ElMessage.error(t('app.opFailed', { err: String(err) }))
  }
}

async function copyHost(host: string): Promise<void> {
  const ok = await copyToClipboard(host)
  if (ok) ElMessage.success(t('table.addressCopied'))
  else ElMessage.warning(t('ai.copyFailed'))
}

function onRowCommand(c: ConnectionWithStatus, cmd: string): void {
  if (cmd === 'clone') emit('clone', c.id)
  else if (cmd === 'delete') void deleteOne(c.id)
}

async function deleteOne(id: string): Promise<void> {
  try {
    await ElMessageBox.confirm(t('table.deleteOneConfirm'), t('common.confirmDelete'), {
      type: 'warning'
    })
    await store.deleteConnection(id)
    ElMessage.success(t('table.connectionDeleted'))
  } catch {
    /* 取消 */
  }
}

async function batchDelete(): Promise<void> {
  try {
    await ElMessageBox.confirm(
      t('table.deleteManyConfirm', { n: selected.value.length }),
      t('common.confirmDelete'),
      { type: 'warning' }
    )
    for (const id of selected.value) {
      await store.deleteConnection(id)
    }
    selected.value = []
    ElMessage.success(t('table.deleted'))
  } catch {
    /* 取消 */
  }
}

function formatTime(ts: number): string {
  const d = new Date(ts)
  const pad = (n: number): string => String(n).padStart(2, '0')
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}`
}

let probeTimer: number | undefined
onMounted(() => {
  void store.refreshProbes()
  probeTimer = window.setInterval(() => void store.refreshProbes(), 15000)
})
onUnmounted(() => window.clearInterval(probeTimer))
watch(
  () => store.connections.map((c) => c.id).join(','),
  () => void store.refreshProbes()
)
</script>

<template>
  <div class="conn-table-wrap">
    <div v-if="selected.length > 0" class="batch-bar">
      <span class="batch-count">{{ t('table.selected', { n: selected.length }) }}</span>
      <el-button size="small" type="danger" plain @click="batchDelete">{{
        t('common.delete')
      }}</el-button>
      <el-button size="small" text @click="selected = []">{{ t('common.cancel') }}</el-button>
    </div>

    <div class="list-toolbar">
      <SettingsSegmented
        :model-value="view"
        :ariaLabel="t('table.view')"
        :options="[
          { value: 'card', label: t('table.viewCard') },
          { value: 'table', label: t('table.viewTable') }
        ]"
        @update:model-value="setView"
      />
      <div v-if="view === 'card' && rows.length > 0" class="card-sort">
        <el-select v-model="cardSort" size="small" style="width: 128px">
          <el-option :label="t('table.sortDefault')" value="" />
          <el-option :label="t('table.name')" value="name" />
          <el-option :label="t('table.latency')" value="latency" />
          <el-option :label="t('table.address')" value="address" />
        </el-select>
        <button
          class="sort-dir"
          :title="t('table.sortDir')"
          :disabled="!sortKey"
          @click="sortAsc = !sortAsc"
        >
          {{ sortAsc ? '↑' : '↓' }}
        </button>
      </div>
    </div>

    <div v-if="rows.length > 0 && view === 'table'" class="conn-table">
      <div class="row head">
        <span class="col-check">
          <el-checkbox :model-value="allChecked" @change="toggleAll" />
        </span>
        <span class="col-drag" />
        <span class="col-star" aria-hidden="true" />
        <span class="col-os">{{ t('table.os') }}</span>
        <span class="col-latency sortable" @click="toggleSort('latency')">
          {{ t('table.latency') }}
          <span v-if="sortKey === 'latency'" class="sort-indicator">{{ sortAsc ? '↑' : '↓' }}</span>
        </span>
        <span class="col-name sortable" @click="toggleSort('name')">
          {{ t('table.name') }}
          <span v-if="sortKey === 'name'" class="sort-indicator">{{ sortAsc ? '↑' : '↓' }}</span>
        </span>
        <span class="col-addr sortable" @click="toggleSort('address')">
          {{ t('table.address') }}
          <span v-if="sortKey === 'address'" class="sort-indicator">{{ sortAsc ? '↑' : '↓' }}</span>
        </span>
        <span class="col-info">{{ t('table.info') }}</span>
        <span class="col-spacer" />
        <span class="col-actions">
          {{ t('table.actions') }}
        </span>
      </div>

      <template v-for="c in rows" :key="c.id">
        <div
          class="row"
          :class="{ expanded: expanded.includes(c.id) }"
          @dblclick="emit('connect', c.id)"
        >
          <span class="col-check">
            <el-checkbox v-model="selected" :value="c.id" @click.stop />
          </span>
          <span class="col-drag" />
          <span
            class="col-star"
            :title="c.favorite ? t('common.unfavorite') : t('common.favorite')"
            @click.stop="toggleFavorite(c.id)"
          >
            <el-icon v-if="c.favorite" class="star filled"><StarFilled /></el-icon>
            <el-icon v-else class="star"><Star /></el-icon>
          </span>
          <span class="col-os">
            <svg class="os-icon" viewBox="0 0 24 24" width="16" height="16" aria-hidden="true">
              <path :d="OS_ICON_PATH" />
            </svg>
          </span>
          <span class="col-latency">
            <template v-if="store.probes[c.id] != null">
              <el-icon class="latency-icon"><Clock /></el-icon>
              <span class="latency-ok">{{ store.probes[c.id] }} ms</span>
            </template>
            <span v-else-if="store.probes[c.id] === null" class="latency-bad">{{
              t('table.timeout')
            }}</span>
            <span v-else class="latency-pending">…</span>
          </span>
          <span class="col-name">
            <span class="color-tag" :style="{ background: c.color }" />
            <span class="conn-name">{{ c.name }}</span>
          </span>
          <span class="col-addr">
            <span class="addr-text">{{ c.host }}</span>
            <el-icon class="copy-icon" :title="t('table.copyHost')" @click.stop="copyHost(c.host)"
              ><DocumentCopy
            /></el-icon>
          </span>
          <span class="col-info">
            <el-switch
              size="small"
              :model-value="expanded.includes(c.id)"
              @change="toggleExpanded(c.id)"
            />
          </span>
          <span class="col-spacer" />
          <span class="col-actions">
            <el-button size="small" type="success" @click.stop="emit('connect', c.id)">
              {{ t('common.connect') }}
            </el-button>
            <el-button size="small" text @click.stop="emit('edit', c.id)">{{
              t('common.edit')
            }}</el-button>
            <el-dropdown trigger="click" @command="(cmd: string) => onRowCommand(c, cmd)">
              <span class="more-btn" @click.stop>
                {{ t('table.more') }}
                <el-icon><MoreFilled /></el-icon>
              </span>
              <template #dropdown>
                <el-dropdown-menu>
                  <el-dropdown-item command="clone">{{ t('common.copy') }}</el-dropdown-item>
                  <el-dropdown-item command="delete" divided>{{
                    t('common.delete')
                  }}</el-dropdown-item>
                </el-dropdown-menu>
              </template>
            </el-dropdown>
          </span>
        </div>

        <div v-if="expanded.includes(c.id)" class="row detail">
          <span class="detail-inner">
            <span class="detail-item">{{ t('table.user', { v: c.username }) }}</span>
            <span class="detail-item">{{ t('table.port', { v: c.port }) }}</span>
            <span class="detail-item">{{
              t('table.group', { v: c.groupId ? groupName(c.groupId) : t('table.ungrouped') })
            }}</span>
            <span class="detail-item">{{
              t('table.auth', {
                v: c.authType === 'password' ? t('table.authPassword') : t('table.authKey')
              })
            }}</span>
            <span v-if="c.remark" class="detail-item">{{
              t('table.remark', { v: c.remark })
            }}</span>
            <span class="detail-item">{{
              t('table.createdAt', { v: formatTime(c.createdAt) })
            }}</span>
            <span v-if="sessionStore.usage[c.id]" class="detail-item">
              {{
                t('table.usage', {
                  count: sessionStore.usage[c.id].count,
                  time: formatTime(sessionStore.usage[c.id].lastAt)
                })
              }}
            </span>
          </span>
        </div>
      </template>
    </div>

    <div v-else-if="rows.length > 0" class="card-grid">
      <div
        v-for="c in rows"
        :key="c.id"
        class="conn-card"
        :class="{ selected: selected.includes(c.id) }"
        @dblclick="emit('connect', c.id)"
      >
        <div class="card-head">
          <el-checkbox v-model="selected" :value="c.id" class="card-check" @click.stop />
          <svg class="os-icon" viewBox="0 0 24 24" width="16" height="16" aria-hidden="true">
            <path :d="OS_ICON_PATH" />
          </svg>
          <span class="color-tag" :style="{ background: c.color }" />
          <span class="card-name" :title="c.name">{{ c.name }}</span>
          <span
            class="card-star"
            :title="c.favorite ? t('common.unfavorite') : t('common.favorite')"
            @click.stop="toggleFavorite(c.id)"
          >
            <el-icon v-if="c.favorite" class="star filled"><StarFilled /></el-icon>
            <el-icon v-else class="star"><Star /></el-icon>
          </span>
        </div>
        <div class="card-addr">
          <span class="addr-text" :title="c.host">{{ c.host }}</span>
          <el-icon class="copy-icon" :title="t('table.copyHost')" @click.stop="copyHost(c.host)"
            ><DocumentCopy
          /></el-icon>
        </div>
        <div class="card-meta">
          <span
            class="group-badge"
            :title="c.groupId ? groupName(c.groupId) : t('table.ungrouped')"
          >
            {{ c.groupId ? groupName(c.groupId) : t('table.ungrouped') }}
          </span>
          <span class="latency-badge" :class="probeClass(c.id)">
            <template v-if="store.probes[c.id] != null">{{ store.probes[c.id] }} ms</template>
            <template v-else-if="store.probes[c.id] === null">{{ t('table.timeout') }}</template>
            <template v-else>{{ t('table.probing') }}</template>
          </span>
        </div>
        <div class="card-actions">
          <el-button size="small" type="success" @click.stop="emit('connect', c.id)">
            {{ t('common.connect') }}
          </el-button>
          <el-button size="small" text @click.stop="emit('edit', c.id)">{{
            t('common.edit')
          }}</el-button>
          <el-dropdown trigger="click" @command="(cmd: string) => onRowCommand(c, cmd)">
            <span class="more-btn" @click.stop>
              {{ t('table.more') }}
              <el-icon><MoreFilled /></el-icon>
            </span>
            <template #dropdown>
              <el-dropdown-menu>
                <el-dropdown-item command="clone">{{ t('common.copy') }}</el-dropdown-item>
                <el-dropdown-item command="delete" divided>{{
                  t('common.delete')
                }}</el-dropdown-item>
              </el-dropdown-menu>
            </template>
          </el-dropdown>
        </div>
      </div>
    </div>

    <div v-else class="table-empty tx-empty">
      <p>{{ store.connections.length === 0 ? t('table.noConnections') : t('table.noMatch') }}</p>
      <el-button v-if="store.connections.length === 0" type="primary" @click="emit('edit', '')">
        {{ t('app.newConnection') }}
      </el-button>
    </div>
  </div>
</template>

<style scoped>
.conn-table-wrap {
  flex: 1;
  display: flex;
  flex-direction: column;
  min-height: 0;
  padding: 12px 22px 20px;
}
.batch-bar {
  display: flex;
  align-items: center;
  gap: 10px;
  padding: 8px 12px;
  margin-bottom: 10px;
  background: color-mix(in srgb, var(--tx-accent) 14%, transparent);
  border: 1px solid color-mix(in srgb, var(--tx-accent) 30%, transparent);
  border-radius: 8px;
}
.batch-count {
  color: var(--tx-accent-hover);
  font-size: 13px;
}
.conn-table {
  flex: 1;
  overflow: auto;
  background: var(--tx-panel);
  border: 1px solid var(--tx-border);
  border-radius: 8px;
  box-shadow: var(--tx-shadow-md);
}
.row {
  display: flex;
  align-items: center;
  gap: 6px;
  min-height: 46px;
  padding: 8px 14px;
  border-bottom: 1px solid var(--tx-border);
  font-size: 13px;
}
.row:hover {
  background: color-mix(in srgb, var(--tx-accent) 5%, var(--tx-hover));
}
.row.expanded {
  background: var(--tx-fill);
}
.row.head {
  position: sticky;
  top: 0;
  min-height: 39px;
  background: color-mix(in srgb, var(--tx-panel) 90%, var(--tx-fill));
  color: var(--tx-text-3);
  font-size: 12px;
  /* 高于 Element Plus 复选框 inner 的 z-index:1，避免行复选框滚到表头下方时盖住表头 */
  z-index: 3;
}
.row.head:hover {
  background: var(--tx-panel);
}
.col-check {
  width: 22px;
  flex-shrink: 0;
}
.col-drag {
  width: 16px;
  flex-shrink: 0;
  cursor: grab;
}
.col-star {
  width: 20px;
  flex-shrink: 0;
  cursor: pointer;
  display: flex;
  align-items: center;
}
.star {
  color: var(--tx-text-3);
  font-size: 15px;
}
.star.filled {
  color: var(--tx-warning);
}
.col-os {
  width: 24px;
  flex-shrink: 0;
  display: flex;
  align-items: center;
  justify-content: center;
}
.os-icon {
  display: block;
  fill: var(--tx-text-2);
}
.col-latency {
  width: 90px;
  flex-shrink: 0;
  font-variant-numeric: tabular-nums;
  display: flex;
  align-items: center;
  gap: 4px;
}
.col-latency.sortable {
  cursor: pointer;
}
.col-latency.sortable:hover {
  color: var(--tx-text);
}
.sort-icon {
  font-size: 12px;
}
.sort-indicator {
  font-size: 10px;
  margin-left: 2px;
}
.latency-icon {
  font-size: 12px;
  color: var(--tx-accent-hover);
}
.latency-ok {
  color: var(--tx-accent-hover);
}
.latency-bad {
  color: var(--tx-danger);
}
.latency-pending {
  color: var(--tx-text-3);
}
.col-name {
  flex: 1;
  min-width: 130px;
  display: flex;
  align-items: center;
  gap: 8px;
}
.col-name.sortable {
  cursor: pointer;
}
.col-name.sortable:hover {
  color: var(--tx-text);
}
.color-tag {
  width: 6px;
  height: 18px;
  border-radius: 3px;
  flex-shrink: 0;
}
.conn-name {
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.col-addr {
  flex: 0 1 150px;
  min-width: 100px;
  display: flex;
  align-items: center;
  gap: 6px;
  color: var(--tx-text-2);
  font-variant-numeric: tabular-nums;
}
.col-addr.sortable {
  cursor: pointer;
}
.col-addr.sortable:hover {
  color: var(--tx-text);
}
.addr-text {
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.copy-icon {
  cursor: pointer;
  color: var(--tx-text-3);
  font-size: 13px;
  flex-shrink: 0;
}
.copy-icon:hover {
  color: var(--tx-accent-hover);
}
.col-info {
  width: 70px;
  flex-shrink: 0;
  display: flex;
  align-items: center;
  gap: 6px;
}
.info-switch {
  transform: scale(0.85);
}
.col-spacer {
  flex: 1;
}
.col-actions {
  width: 220px;
  flex-shrink: 0;
  display: flex;
  align-items: center;
  gap: 4px;
}
.col-actions .el-button--success {
  background: var(--tx-accent);
  border-color: var(--tx-accent);
  color: var(--tx-on-accent);
  font-weight: 600;
}
.col-actions .el-button--success:hover {
  background: var(--tx-accent-hover);
  border-color: var(--tx-accent-hover);
}
.more-btn {
  display: flex;
  align-items: center;
  gap: 4px;
  color: var(--tx-text-2);
  font-size: 12px;
  cursor: pointer;
  padding: 4px 8px;
  border-radius: 4px;
  white-space: nowrap;
}
.more-btn:hover {
  color: var(--tx-accent-hover);
  background: var(--tx-hover);
}
.action-settings {
  font-size: 14px;
  color: var(--tx-text-3);
  cursor: pointer;
  margin-left: 8px;
}
.action-settings:hover {
  color: var(--tx-accent-hover);
}
.row.detail {
  background: var(--tx-fill);
  padding-top: 2px;
  padding-bottom: 8px;
}
.detail-inner {
  display: flex;
  flex-wrap: wrap;
  gap: 4px 18px;
  padding-left: 150px;
  color: var(--tx-text-2);
  font-size: 12px;
}
.table-empty {
  flex: 1;
}
.list-toolbar {
  display: flex;
  align-items: center;
  justify-content: space-between;
  margin-bottom: 10px;
}
.card-sort {
  display: flex;
  align-items: center;
  gap: 6px;
}
.sort-dir {
  width: 28px;
  height: 28px;
  border: 1px solid var(--tx-border);
  border-radius: 6px;
  background: transparent;
  color: var(--tx-text-2);
  font-size: 12px;
  cursor: pointer;
  transition:
    background 0.15s ease,
    color 0.15s ease;
}
.sort-dir:hover:not(:disabled) {
  background: var(--tx-hover);
  color: var(--tx-text);
}
.sort-dir:disabled {
  opacity: 0.4;
  cursor: default;
}
.card-grid {
  flex: 1;
  display: grid;
  grid-template-columns: repeat(auto-fill, minmax(250px, 1fr));
  gap: 12px;
  align-content: start;
  overflow: auto;
  padding-bottom: 4px;
}
.conn-card {
  display: flex;
  flex-direction: column;
  gap: 9px;
  padding: 12px 14px;
  border: 1px solid var(--tx-border);
  border-radius: 10px;
  background: var(--tx-panel);
  transition:
    border-color 0.15s ease,
    background 0.15s ease;
}
.conn-card:hover {
  border-color: var(--tx-border-strong);
  background: color-mix(in srgb, var(--tx-accent) 4%, var(--tx-panel));
}
.conn-card.selected {
  border-color: color-mix(in srgb, var(--tx-accent) 45%, transparent);
  background: color-mix(in srgb, var(--tx-accent) 8%, var(--tx-panel));
}
.card-head {
  display: flex;
  align-items: center;
  gap: 8px;
}
.card-check {
  margin-right: -2px;
  opacity: 0;
  transition: opacity 0.15s ease;
}
.conn-card:hover .card-check,
.conn-card.selected .card-check {
  opacity: 1;
}
.card-name {
  flex: 1;
  min-width: 0;
  overflow: hidden;
  color: var(--tx-text);
  font-size: 13px;
  font-weight: 600;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.card-star {
  display: flex;
  flex-shrink: 0;
  cursor: pointer;
}
.card-addr {
  display: flex;
  align-items: center;
  gap: 6px;
  color: var(--tx-text-2);
  font-size: 12px;
  font-variant-numeric: tabular-nums;
}
.card-meta {
  display: flex;
  align-items: center;
  gap: 8px;
  min-width: 0;
}
.group-badge {
  max-width: 60%;
  overflow: hidden;
  padding: 1px 8px;
  border-radius: 999px;
  background: var(--tx-fill);
  color: var(--tx-text-3);
  font-size: 11px;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.latency-badge {
  margin-left: auto;
  padding: 1px 8px;
  border-radius: 999px;
  font-size: 11px;
  font-variant-numeric: tabular-nums;
}
.latency-badge.ok {
  background: color-mix(in srgb, var(--tx-accent) 14%, transparent);
  color: var(--tx-accent-hover);
}
.latency-badge.bad {
  background: var(--tx-danger-soft);
  color: var(--tx-danger);
}
.latency-badge.pending {
  background: var(--tx-fill);
  color: var(--tx-text-3);
}
.card-actions {
  display: flex;
  align-items: center;
  gap: 4px;
}
.card-actions .el-button--success {
  background: var(--tx-accent);
  border-color: var(--tx-accent);
  color: var(--tx-on-accent);
  font-weight: 600;
}
.card-actions .el-button--success:hover {
  background: var(--tx-accent-hover);
  border-color: var(--tx-accent-hover);
}

@media (max-width: 900px) {
  .conn-table-wrap {
    padding: 10px 12px;
  }
  .col-info,
  .col-spacer {
    display: none;
  }
  .col-actions {
    width: 160px;
  }
  .col-latency {
    width: 72px;
  }
}
</style>
