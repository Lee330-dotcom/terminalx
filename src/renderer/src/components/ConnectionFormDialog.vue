<script setup lang="ts">
import { computed, reactive, ref, watch } from 'vue'
import { ElMessage } from 'element-plus'
import { AuthType, ConnectionInput, PrivateKeyMode, ScannedKey } from '@shared/types'
import { useAppStore } from '../stores/app'
import { t } from '../i18n'
import { copyToClipboard } from '../utils/clipboard'

const props = defineProps<{
  visible: boolean
  connectionId: string
  cloneFromId?: string
}>()

const emit = defineEmits<{
  'update:visible': [boolean]
  saved: []
}>()

const store = useAppStore()
const saving = ref(false)
const testing = ref(false)

const form = reactive({
  name: '',
  groupId: null as string | null,
  host: '',
  port: 22,
  username: '',
  authType: 'privateKey' as AuthType,
  password: '',
  privateKeyMode: 'generate' as PrivateKeyMode,
  privateKeyFile: '',
  privateKeyContent: '',
  passphrase: '',
  remark: '',
  color: '#10b981',
  timeoutMs: null as number | null,
  jumpChain: [] as string[],
  /** 生成成功后展示的公钥，仅用于复制与引导，不参与提交 */
  generatedPublicKey: '',
  scannedKeys: [] as ScannedKey[],
  generating: false,
  scanning: false
})

/** 本次打开对话框是否已扫描过（区分"未扫描"与"扫描结果为空"） */
const scanDone = ref(false)

const isEdit = (): boolean => props.connectionId !== ''
const isClone = (): boolean => !isEdit() && Boolean(props.cloneFromId)

watch(
  () => props.visible,
  async (v) => {
    if (!v) return
    Object.assign(form, {
      name: '',
      groupId: null,
      host: '',
      port: 22,
      username: '',
      authType: 'privateKey',
      password: '',
      privateKeyMode: 'generate',
      privateKeyFile: '',
      privateKeyContent: '',
      passphrase: '',
      remark: '',
      color: '#10b981',
      timeoutMs: null,
      jumpChain: [],
      generatedPublicKey: '',
      scannedKeys: [],
      generating: false,
      scanning: false
    })
    scanDone.value = false
    const sourceId = props.connectionId || props.cloneFromId
    if (sourceId) {
      const conn = store.connections.find((c) => c.id === sourceId)
      if (conn) {
        form.name = conn.name
        form.groupId = conn.groupId
        form.host = conn.host
        form.port = conn.port
        form.username = conn.username
        form.authType = conn.authType
        // 编辑/克隆沿用原验证方式；私钥来源按"已有文件"展开
        if (conn.authType === 'privateKey') form.privateKeyMode = 'file'
        form.remark = conn.remark
        form.color = conn.color
        form.timeoutMs = conn.timeoutMs
        form.jumpChain = (conn.jumpChain ?? []).slice()
      }
    }
  }
)

const jumpChainOptions = computed(() =>
  store.connections.filter((c) => c.id !== props.connectionId && c.id !== props.cloneFromId)
)

async function pickKeyFile(): Promise<void> {
  const path = await window.api.openFileDialog()
  if (path) form.privateKeyFile = path
}

async function doGenerate(): Promise<void> {
  form.generating = true
  try {
    const result = await window.api.generateKeyPair({ hostHint: form.host, bits: 4096 })
    form.generatedPublicKey = result.publicKey
    form.privateKeyFile = result.privateKeyPath
    form.privateKeyMode = 'generate'
    ElMessage.success(t('form.keyGenOk', { path: result.privateKeyPath }))
  } catch (err) {
    ElMessage.error(t('form.keyGenFailed', { err: String(err) }))
  } finally {
    form.generating = false
  }
}

async function doScan(): Promise<void> {
  form.scanning = true
  try {
    form.scannedKeys = await window.api.scanSshKeys()
    scanDone.value = true
  } catch (err) {
    ElMessage.error(t('form.scanFailed', { err: String(err) }))
  } finally {
    form.scanning = false
  }
}

function useScanned(key: ScannedKey): void {
  if (!key.compatible) return
  form.privateKeyMode = 'file'
  form.privateKeyFile = key.path
  if (key.encrypted) ElMessage.warning(t('form.keyEncryptedTip'))
}

async function copyPublicKey(): Promise<void> {
  const ok = await copyToClipboard(form.generatedPublicKey)
  if (ok) ElMessage.success(t('form.copyOk'))
  else ElMessage.error(t('form.copyFailed'))
}

async function openBastion(): Promise<void> {
  try {
    await window.api.openExternal('https://pum.haier.net/shterm/#/loginuser/sshkey')
  } catch (err) {
    ElMessage.error(String(err))
  }
}

function buildInput(): ConnectionInput {
  const input: ConnectionInput = {
    name: form.name.trim(),
    groupId: form.groupId,
    host: form.host.trim(),
    port: Number(form.port) || 22,
    username: form.username.trim(),
    authType: form.authType,
    remark: form.remark,
    color: form.color,
    timeoutMs: form.timeoutMs,
    jumpChain: form.jumpChain.length ? form.jumpChain : undefined
  }
  if (form.authType === 'password') {
    // 编辑时留空表示不修改已有密码
    if (form.password) input.password = form.password
  } else {
    // 'generate' 与 'file' 都落到私钥文件，区别只是路径来源
    if (form.privateKeyMode === 'content') {
      if (form.privateKeyContent.trim()) input.privateKeyContent = form.privateKeyContent.trim()
    } else if (form.privateKeyFile) {
      input.privateKeyFile = form.privateKeyFile
    }
    if (form.passphrase) input.passphrase = form.passphrase
  }
  return input
}

async function save(): Promise<void> {
  if (!form.name.trim() || !form.host.trim() || !form.username.trim()) {
    ElMessage.warning(t('form.fillRequired'))
    return
  }
  const input = buildInput()
  saving.value = true
  try {
    if (isEdit()) {
      await window.api.updateConnection(props.connectionId, input)
    } else if (isClone()) {
      // 复制：凭据由主进程从源连接克隆，渲染层拿不到凭据是预期
      await window.api.cloneConnection(props.cloneFromId!, input)
    } else {
      await window.api.createConnection(input)
    }
    await store.refresh()
    ElMessage.success(t('form.saved'))
    emit('saved')
    emit('update:visible', false)
  } catch (err) {
    ElMessage.error(t('form.saveFailed', { err: String(err) }))
  } finally {
    saving.value = false
  }
}

async function test(): Promise<void> {
  if (!form.host.trim() || !form.username.trim()) {
    ElMessage.warning(t('form.fillTestRequired'))
    return
  }
  if (form.authType === 'password' && !form.password && !isEdit()) {
    ElMessage.warning(t('form.fillPassword'))
    return
  }
  testing.value = true
  try {
    const result = await window.api.testConnection(
      buildInput(),
      isEdit() ? props.connectionId : undefined
    )
    if (result.ok) {
      ElMessage.success(t('form.testOk', { ms: result.durationMs ?? 0 }))
    } else {
      const message = result.error ?? ''
      const keyHint =
        form.authType === 'privateKey' &&
        /认证失败|client-authentication|permission denied|authentication methods failed/i.test(
          message
        )
          ? ` ${t('form.testKeyHint')}`
          : ''
      ElMessage.error(t('form.testFailed', { err: message + keyHint }))
    }
  } catch (err) {
    ElMessage.error(t('form.testFailed', { err: String(err) }))
  } finally {
    testing.value = false
  }
}
</script>

<template>
  <el-dialog
    :model-value="visible"
    :title="isEdit() || isClone() ? t('form.editTitle') : t('form.newTitle')"
    width="660px"
    @update:model-value="emit('update:visible', $event)"
  >
    <div class="conn-dialog">
      <el-form label-width="110px" label-position="left">
        <section class="form-card">
          <div class="form-card-head">
            <span class="form-card-title">{{ t('form.basicInfo') }}</span>
            <span class="form-card-desc">{{ t('form.basicInfoDesc') }}</span>
          </div>
          <el-form-item :label="t('form.name')" required>
            <el-input v-model="form.name" :placeholder="t('form.namePlaceholder')" />
          </el-form-item>
          <el-form-item :label="t('form.group')">
            <el-select
              v-model="form.groupId"
              :placeholder="t('form.groupPlaceholder')"
              clearable
              style="width: 100%"
            >
              <el-option v-for="g in store.groups" :key="g.id" :label="g.name" :value="g.id" />
            </el-select>
          </el-form-item>
          <el-form-item :label="t('form.address')" required>
            <div class="address-row">
              <el-input
                v-model="form.host"
                :placeholder="t('form.hostPlaceholder')"
                class="host-input"
              />
              <el-input-number
                v-model="form.port"
                :min="1"
                :max="65535"
                :controls="false"
                class="port-input"
              />
            </div>
            <div class="form-hint">{{ t('form.addressHint') }}</div>
          </el-form-item>
          <el-form-item :label="t('form.remark')">
            <el-input v-model="form.remark" type="textarea" :rows="2" />
          </el-form-item>
          <el-form-item :label="t('form.colorTag')">
            <el-color-picker v-model="form.color" />
          </el-form-item>
        </section>

        <section class="form-card">
          <div class="form-card-head">
            <span class="form-card-title">{{ t('form.authInfo') }}</span>
            <span class="form-card-desc">{{ t('form.authInfoDesc') }}</span>
          </div>
          <el-form-item :label="t('form.authType')">
            <el-select v-model="form.authType" class="auth-select">
              <el-option value="password" :label="t('form.password')" />
              <el-option value="privateKey" :label="t('form.privateKey')" />
            </el-select>
            <div class="form-hint">
              {{
                form.authType === 'password' ? t('form.authHintPassword') : t('form.authHintKey')
              }}
            </div>
          </el-form-item>
          <el-form-item :label="t('form.loginUser')" required>
            <el-input v-model="form.username" placeholder="root" />
          </el-form-item>
          <template v-if="form.authType === 'password'">
            <el-form-item :label="t('form.loginPassword')">
              <el-input
                v-model="form.password"
                type="password"
                show-password
                :placeholder="isEdit() ? t('form.passwordEditHint') : t('form.passwordCloneHint')"
              />
            </el-form-item>
          </template>
          <template v-else>
            <el-form-item :label="t('form.keySource')">
              <el-radio-group v-model="form.privateKeyMode">
                <el-radio value="generate">{{ t('form.keyModeGenerate') }}</el-radio>
                <el-radio value="file">{{ t('form.keyModeFile') }}</el-radio>
                <el-radio value="content">{{ t('form.pasteContent') }}</el-radio>
              </el-radio-group>
            </el-form-item>

            <!-- 生成新密钥 -->
            <template v-if="form.privateKeyMode === 'generate'">
              <el-form-item :label="t('form.keyGen')">
                <div class="key-block">
                  <el-button :loading="form.generating" @click="doGenerate">
                    {{ t('form.keyGenBtn') }}
                  </el-button>
                  <div class="form-hint">{{ t('form.keyGenHint') }}</div>
                  <div v-if="form.generatedPublicKey" class="pubkey-section">
                    <div class="key-sub-label">{{ t('form.pubKey') }}</div>
                    <el-input
                      class="pubkey-box"
                      type="textarea"
                      :rows="3"
                      readonly
                      :model-value="form.generatedPublicKey"
                    />
                    <div class="key-action-row">
                      <el-button size="small" @click="copyPublicKey">
                        {{ t('form.copyPubKey') }}
                      </el-button>
                      <el-button size="small" @click="openBastion">
                        {{ t('form.openBastion') }}
                      </el-button>
                    </div>
                    <div class="key-guide">
                      <div class="key-sub-label">{{ t('form.keyGuide') }}</div>
                      <ol class="key-guide-list">
                        <li>{{ t('form.keyGuide1') }}</li>
                        <li>{{ t('form.keyGuide2') }}</li>
                        <li>{{ t('form.keyGuide3') }}</li>
                      </ol>
                    </div>
                  </div>
                </div>
              </el-form-item>
              <el-form-item v-if="form.generatedPublicKey" :label="t('form.keyFile')">
                <el-input :model-value="form.privateKeyFile" readonly />
              </el-form-item>
            </template>

            <!-- 选择本机已有密钥 -->
            <template v-else-if="form.privateKeyMode === 'file'">
              <el-form-item :label="t('form.localKeys')">
                <div class="key-block">
                  <el-button :loading="form.scanning" @click="doScan">
                    {{ t('form.scanKeys') }}
                  </el-button>
                  <div class="form-hint">{{ t('form.scanHint') }}</div>
                  <div v-if="form.scannedKeys.length" class="key-list">
                    <div
                      v-for="key in form.scannedKeys"
                      :key="key.path"
                      class="key-item"
                      :class="{ disabled: !key.compatible }"
                    >
                      <div class="key-item-info">
                        <div class="key-item-line">
                          <span class="key-name" :title="key.path">{{ key.fileName }}</span>
                          <el-tag size="small" effect="plain">{{ key.keyType }}</el-tag>
                          <span class="key-meta">{{ key.bits ? `${key.bits} bits` : '—' }}</span>
                          <el-tag v-if="key.encrypted" size="small" type="warning" effect="plain">
                            {{ t('form.keyEncrypted') }}
                          </el-tag>
                          <el-tag v-if="!key.compatible" size="small" type="info" effect="plain">
                            {{ t('form.keyIncompatible') }}
                          </el-tag>
                        </div>
                        <div v-if="key.fingerprint" class="key-fingerprint">
                          {{ key.fingerprint }}
                        </div>
                      </div>
                      <el-button size="small" :disabled="!key.compatible" @click="useScanned(key)">
                        {{ key.compatible ? t('form.useKey') : t('form.keyUnavailable') }}
                      </el-button>
                    </div>
                  </div>
                  <div v-else-if="scanDone" class="form-hint">{{ t('form.scanEmpty') }}</div>
                </div>
              </el-form-item>
              <el-form-item :label="t('form.keyFile')">
                <div class="key-file-row">
                  <el-input v-model="form.privateKeyFile" placeholder="~/.ssh/id_rsa" />
                  <el-button @click="pickKeyFile">{{ t('form.browse') }}</el-button>
                </div>
              </el-form-item>
            </template>

            <!-- 粘贴私钥内容 -->
            <el-form-item v-else :label="t('form.keyContent')">
              <el-input
                v-model="form.privateKeyContent"
                type="textarea"
                :rows="4"
                placeholder="-----BEGIN OPENSSH PRIVATE KEY-----"
              />
            </el-form-item>

            <el-form-item
              v-if="form.privateKeyMode !== 'generate' || form.generatedPublicKey"
              :label="t('form.passphrase')"
            >
              <el-input
                v-model="form.passphrase"
                type="password"
                show-password
                :placeholder="t('form.passphrasePlaceholder')"
              />
            </el-form-item>
          </template>
        </section>

        <section class="form-card">
          <div class="form-card-head">
            <span class="form-card-title">{{ t('form.advancedInfo') }}</span>
            <span class="form-card-desc">{{ t('form.advancedInfoDesc') }}</span>
          </div>
          <el-form-item :label="t('form.timeout')">
            <el-input-number
              v-model="form.timeoutMs"
              :min="1000"
              :max="600000"
              :step="1000"
              :controls="false"
              :placeholder="t('form.timeoutPlaceholder')"
              style="width: 100%"
            />
          </el-form-item>
          <el-form-item :label="t('jumpChain.title')">
            <el-select
              v-model="form.jumpChain"
              multiple
              collapse-tags
              collapse-tags-tooltip
              :placeholder="t('jumpChain.empty')"
              style="width: 100%"
            >
              <el-option
                v-for="conn in jumpChainOptions"
                :key="conn.id"
                :label="conn.name"
                :value="conn.id"
              />
            </el-select>
            <div class="form-hint">{{ t('jumpChain.hint') }}</div>
            <div v-if="form.jumpChain.length" class="jump-chain-order">
              <el-tag
                v-for="(id, idx) in form.jumpChain"
                :key="id"
                size="small"
                type="info"
                effect="plain"
              >
                {{ t('jumpChain.order', { n: idx + 1 }) }} ·
                {{ store.connections.find((c) => c.id === id)?.name ?? id }}
              </el-tag>
            </div>
          </el-form-item>
        </section>
      </el-form>
    </div>
    <template #footer>
      <div class="dialog-footer">
        <el-button :loading="testing" @click="test">{{ t('form.testConnection') }}</el-button>
        <div class="dialog-footer-right">
          <el-button @click="emit('update:visible', false)">{{ t('common.cancel') }}</el-button>
          <el-button type="primary" :loading="saving" @click="save">{{
            t('common.save')
          }}</el-button>
        </div>
      </div>
    </template>
  </el-dialog>
</template>

<style scoped>
:deep(.el-dialog__body) {
  padding: 0;
}

.conn-dialog {
  max-height: 560px;
  overflow-y: auto;
  padding: 16px 20px 8px;
}

.form-card {
  margin-bottom: 12px;
  padding: 12px 16px 4px;
  border: 1px solid var(--tx-border);
  border-radius: 10px;
  background: var(--tx-panel);
}
.form-card:last-child {
  margin-bottom: 0;
}
.form-card-head {
  display: flex;
  align-items: baseline;
  gap: 8px;
  margin-bottom: 12px;
  padding-bottom: 8px;
  border-bottom: 1px solid var(--tx-border);
}
.form-card-title {
  color: var(--tx-text);
  font-size: 13px;
  font-weight: 600;
}
.form-card-desc {
  color: var(--tx-text-3);
  font-size: 11px;
}

.address-row {
  display: flex;
  gap: 8px;
  width: 100%;
}

.host-input {
  flex: 1;
}

.port-input {
  width: 96px;
}

.auth-select {
  width: 180px;
}

.form-hint {
  width: 100%;
  margin-top: 4px;
  font-size: 12px;
  line-height: 1.4;
  color: var(--tx-text-3);
}

.key-file-row {
  display: flex;
  gap: 6px;
  width: 100%;
}

.key-block {
  display: flex;
  flex-direction: column;
  gap: 6px;
  width: 100%;
}

.pubkey-section {
  display: flex;
  flex-direction: column;
  gap: 6px;
  width: 100%;
}

.key-sub-label {
  font-size: 12px;
  color: var(--tx-text-3);
}

.pubkey-box :deep(textarea) {
  font-family: ui-monospace, SFMono-Regular, Menlo, monospace;
  font-size: 12px;
  word-break: break-all;
}

.key-action-row {
  display: flex;
  gap: 6px;
}

.key-guide {
  padding: 8px 10px;
  border: 1px solid var(--tx-border);
  border-radius: 6px;
  background: var(--tx-fill);
}

.key-guide-list {
  margin: 4px 0 0;
  padding-left: 18px;
  font-size: 12px;
  line-height: 1.7;
  color: var(--tx-text-2);
}

.key-list {
  display: flex;
  flex-direction: column;
  gap: 6px;
  width: 100%;
  margin-top: 4px;
}

.key-item {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  padding: 6px 10px;
  border: 1px solid var(--tx-border);
  border-radius: 6px;
}

.key-item.disabled {
  opacity: 0.55;
}

.key-item-info {
  min-width: 0;
}

.key-item-line {
  display: flex;
  align-items: center;
  gap: 6px;
  flex-wrap: wrap;
}

.key-name {
  font-size: 13px;
  color: var(--tx-text);
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  max-width: 220px;
}

.key-meta {
  font-size: 12px;
  color: var(--tx-text-3);
}

.key-fingerprint {
  margin-top: 2px;
  font-family: ui-monospace, SFMono-Regular, Menlo, monospace;
  font-size: 11px;
  color: var(--tx-text-3);
  word-break: break-all;
}

.dialog-footer {
  display: flex;
  justify-content: space-between;
  align-items: center;
  width: 100%;
}

.dialog-footer-right {
  display: flex;
  gap: 6px;
}

.jump-chain-order {
  display: flex;
  flex-wrap: wrap;
  gap: 6px;
  margin-top: 8px;
}
</style>
