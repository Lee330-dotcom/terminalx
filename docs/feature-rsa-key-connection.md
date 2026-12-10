# 需求规格：terminalX（RSA 密钥连接 + MCP 写命令确认）

> 本文是交给实现 Agent 的**自包含实现规格**。读完本文即可动手，无需再翻阅其它文档。
> 目标项目：terminalX（Electron + Vue 3 + TypeScript + Element Plus + ssh2 ^1.17.0）。
> 仓库根目录：`/Users/liyuan/code/terminalx`。
>
> 本文档含**两项相互独立的需求**：
> - **第一部分（第 1–16 章）**：RSA 密钥连接与密钥引导；
> - **第二部分（第 17–27 章）**：MCP 服务支持写命令、执行前需用户确认。
>
> 两部分可分阶段实现，互不依赖。

---

## 1. 背景与目标

公司远程服务器已**关闭密码登录，只接受 RSA 私钥认证**。新机器的实际使用流程是：

1. 本机生成一对 RSA 密钥；
2. 登录堡垒机 `https://pum.haier.net` → 右上角姓名 → 账号设置 → 密钥管理 → 新建，把**公钥**粘贴进去并保存；
3. 用配对的**私钥**发起 SSH 连接。

现状问题（本需求要解决的）：

| # | 问题 | 说明 |
|---|---|---|
| 1 | 验证方式默认是密码 | `ConnectionFormDialog.vue` 中 `authType` 初始为 `'password'`，与公司环境不符 |
| 2 | 无法在应用内生成密钥 | 用户得先离开应用手敲 `ssh-keygen`，再回来"浏览"选文件 |
| 3 | 无法检索本机已有密钥 | `~/.ssh/` 可能有多把密钥（含 ed25519），表单无法提示哪把类型不对 |
| 4 | 公钥上传缺引导 | 用户不知道该去哪个页面、登记哪把公钥 |
| 5 | 私钥来源没有"生成"这一档 | 现有 `privateKeyMode` 仅 `'file' | 'content'` |
| 6 | 复制连接不带私钥 | 「更多 ▾ → 复制」只把基础字段载入表单（`ConnectionFormDialog.vue:65-79`）；凭据在 `credentialVault` 且渲染层拿不到 → 复制出的新连接凭据为空、无法连接 |

**目标**：新建连接默认私钥；支持一键生成 RSA 密钥对并引导登记公钥；支持扫描 `~/.ssh/` 复用已有密钥；**复制连接时继承源连接的私钥凭据**；全流程私钥明文不出主进程。

---

## 2. 术语

| 术语 | 含义 |
|---|---|
| 公钥 public key | 以 `ssh-rsa AAAA...` 开头，可公开，登记到堡垒机 |
| 私钥 private key | 以 `-----BEGIN ... PRIVATE KEY-----` 开头，必须保密，留在本机 |
| passphrase | 私钥口令；生成本需求密钥时**不设置**（留空） |
| 堡垒机 | `https://pum.haier.net`，外部系统，**本需求不调用其 API** |

---

## 3. 现状代码定位（实现前必读）

| 位置 | 现状 | 本需求的处理 |
|---|---|---|
| `src/renderer/src/components/ConnectionFormDialog.vue` | `form.authType` 默认 `'password'`；`privateKeyMode: 'file' \| 'content'`；已有 `pickKeyFile()` 调 `window.api.openFileDialog()` | 改为默认私钥；新增 `'generate'` 模式；新增生成/扫描 UI |
| `src/shared/types.ts` | `AuthType = 'password' \| 'privateKey'`；无密钥生成/扫描类型 | 新增 `PrivateKeyMode`、`KeyPairResult`、`ScannedKey`、IPC 通道、`RendererApi` 方法 |
| `src/main/ssh/config.ts` | `buildConnectConfig` 用 `fs.readFile(expandHome(privateKeyFile))` 读私钥；`buildConnectConfigFromInput` 处理表单值 | **不需改动**；生成后回填的 `privateKeyFile` 会自然被此逻辑消费 |
| `src/main/ipc.ts` | `ipcMain.handle` 注册各通道；`dialog:open-file` 在 297 行附近 | 新增两个通道注册 |
| `src/preload/index.ts` | `const api: RendererApi = { ... }`，`openFileDialog` 在 131 行 | 新增两个方法暴露 |
| `src/renderer/src/i18n.ts` | `form.*` 文案，中英双语 | 新增文案 |
| `src/main/ssh/keyManager.ts` | **不存在** | 新建，承载生成/扫描逻辑 |
| `src/main/store/connectionStore.ts` | `createConnection` 写入凭据；已有 `getSecret(id)`、`vault`；无"克隆凭据"方法 | 新增 `cloneConnection(sourceId, input)`：复制 meta + 从 `vault.get(sourceId)` 克隆凭据到新 id |
| `src/renderer/src/App.vue` | `cloneConnection(id)`（167 行）只设 `cloneFromId` | 保留；表单保存时改走带凭据克隆的创建 |
| `src/renderer/src/components/ConnectionTable.vue` | 「更多 ▾ → 复制」emit `clone`（116、274 行） | 无改动 |

> 已有工具函数：`expandHome(p)` 在 `src/main/ssh/config.ts:30`（处理 `~`），可复用或复制到 keyManager。

---

## 4. 功能需求

### FR-1 默认私钥认证（P0）

- 新建连接（非编辑、非克隆）：验证方式默认 `privateKey`。
- 编辑/克隆已有连接：沿用其原有 `authType`，**不得**被默认值覆盖。
- 密码认证分支（`authType === 'password'`）逻辑保持不变，只是不再作为新建默认。

### FR-2 一键生成 RSA 密钥对（P0）

- 表单内提供「生成密钥对（RSA 4096）」按钮。
- 点击后由**主进程**生成 RSA 4096 密钥对；**强制 RSA**，不得生成 ed25519 等类型。
- 私钥落盘到 `~/.ssh/`，命名 `id_rsa_pum_<sanitized-host>_<yyyyMMddHHmmss>`；已存在则追加序号，**绝不覆盖**。
- POSIX 下私钥 `chmod 600`、`~/.ssh` 目录 `0700`；Windows 跳过 chmod。
- 返回：公钥单行明文、私钥绝对路径、类型、位数、指纹。**不返回私钥明文**。
- 前端收到后：展示公钥 + 复制按钮 + 打开堡垒机 + 三步引导；私钥路径自动回填到「私钥文件」。

### FR-3 扫描本机已有私钥（P0）

- 提供「重新扫描 ~/.ssh/」按钮。
- 扫描 `<home>/.ssh/`，排除：`*.pub`、`known_hosts`、`known_hosts.old`、`config`、`authorized_keys`、`*.lock`、以及子目录。
- 每项返回：`path`、`fileName`、`keyType`、`bits`、`fingerprint`、`encrypted`、`compatible`。
- `compatible = keyType 为 RSA`；非 RSA 项 UI **灰显不可选**并标注"类型不匹配（需 RSA）"。
- 带口令私钥：`encrypted=true` 正常返回，不报错；选中后提示补填 passphrase。
- 单个文件解析失败：跳过，不影响其它项。
- 按 mtime 倒序（最近修改靠前）。

### FR-4 公钥登记引导（P0）

生成成功后展示：
1. 公钥全文（等宽、可换行、只读）；
2. 「复制公钥」按钮（`navigator.clipboard.writeText`）；
3. 「打开堡垒机 pum.haier.net」按钮（`shell.openExternal('https://pum.haier.net/shterm/#/loginuser/sshkey')`，经 IPC 或直接用 renderer 的 openExternal 封装）；
4. 三步引导文字：① 复制公钥 → ② 堡垒机 姓名 → 账号设置 → 密钥管理 → 新建，粘贴保存 → ③ 回表单点「测试连接」。

引导为纯展示，不持久化"已登记"状态。

### FR-5 选择本机已有密钥（P0）

- 扫描结果列表：每行显示文件名、类型、位数、指纹、是否加密；RSA 项有「选择」按钮，非 RSA 项「不可用」。
- 点击「选择」→ 回填 `privateKeyFile` 为该路径；若 `encrypted`，提示填写 passphrase。

### FR-6 粘贴私钥内容（P0，保留）

- `privateKeyMode = 'content'` 时展示私钥 textarea + passphrase 输入，行为与现状一致。

### FR-7 测试连接闭环（P0）

- 复用现有「测试连接」按钮与 `testConnection` IPC。
- 公钥未登记导致认证失败时，错误提示需包含"请确认已在堡垒机登记该公钥"的引导（可在 UI 侧对 `Permission denied` 做友好包装）。

### FR-8 复制连接时继承认证凭据（P0）

> 对应列表行「更多 ▾ → 复制」按钮。现状缺陷：复制只载入基础字段，凭据库按 ID 隔离且不回传渲染层，导致复制出的新连接没有私钥、无法连接。

- 点击「复制」并保存为新连接时，新连接 MUST 继承源连接的**完整认证凭据**：
  - 私钥认证：`privateKeyFile` 路径 + `privateKeyContent`（如有）+ `passphrase`（如有）原样克隆；
  - 密码认证：`password` 原样克隆；
  - 两者都按源连接 `authType` 对应分支克隆，不做转换。
- 凭据克隆 MUST 在**主进程**完成：`ConnectionStore.cloneConnection(sourceId, input)` 从 `vault.get(sourceId)` 读取源凭据，`vault.set(newId, secret)` 写入新连接凭据库；**绝不**把凭据经 IPC 返回给渲染层。
- 渲染层仍可编辑基础字段（名称/主机/端口/备注等）；用户在新连接表单里手动改动凭据字段时，以用户输入为准覆盖克隆值。
- 源连接凭据不存在时（如历史脏数据）：不得报错，新连接照常创建、凭据为空，UI 无需特殊处理。
- 克隆是"读源 + 写新"，**不得修改或删除**源连接及其凭据。

---

## 5. UI 规格

### 5.1 表单结构位置（对齐现有页面）

现有对话框：「左侧基本信息导航 + 右侧 el-form + 底部测试连接/取消/保存」。
本需求**只替换「验证方式 + 登录用户」之后、直到「主机备注」之前**的内容，其余字段原位不动：

```
名称
分组
地址 / 端口
验证方式          ← 默认「私钥」（原默认「密码」）
登录用户
─────────────────────────────  ← 此段整体替换
[私钥配置块]
  ├ 生成新密钥：生成按钮 → 公钥框 + 复制/打开堡垒机 + 三步引导 + 私钥路径回填
  ├ 选择本机已有密钥：重新扫描 + 候选列表（RSA 可选、非 RSA 灰显）
  └ 粘贴私钥内容：私钥 textarea + 私钥口令
─────────────────────────────
主机备注
超时时间（毫秒）
标签色
```

密码分支：`authType === 'password'` 时仍显示「登录密码」单框（保持现状）。

### 5.2 私钥来源三选一（radio）

「私钥来源」单选：`生成新密钥（RSA 4096）` / `选择本机已有密钥` / `粘贴私钥内容`，默认选中「生成新密钥」。

### 5.3 三态展开

| 状态 | 展开内容 |
|---|---|
| 生成新密钥 | 一个全宽按钮「生成密钥对（RSA 4096）」+ 说明；成功后额外出现：公钥只读框、复制/打开堡垒机按钮、三步引导块、私钥文件（只读回填）、私钥口令（可留空） |
| 选择本机已有密钥 | 全宽「重新扫描 ~/.ssh/」按钮 + 候选列表；下方私钥文件回填框 |
| 粘贴私钥内容 | 私钥 textarea（4 行）+ 私钥口令输入 |

样式与现有 `.key-file-row`、`el-form-item` 风格一致；对话框宽度 660px、内部滚动（沿用 `.conn-body { max-height: 520px; overflow-y:auto }`）。

### 5.4 文案（中英，加入 i18n.ts）

| key | zh-CN | en-US |
|---|---|---|
| `form.keyGenBtn` | 生成密钥对（RSA 4096） | Generate key pair (RSA 4096) |
| `form.keyGenHint` | 生成后展示公钥供登记到堡垒机，私钥自动填入下方 | Public key will be shown for registration; private key filled automatically |
| `form.pubKey` | 公钥 | Public key |
| `form.copyPubKey` | 复制公钥 | Copy public key |
| `form.openBastion` | 打开堡垒机 pum.haier.net | Open bastion pum.haier.net |
| `form.keyGuide` | 登记引导 | Registration steps |
| `form.keyGuide1` | 点「复制公钥」 | Click "Copy public key" |
| `form.keyGuide2` | 堡垒机 → 姓名 → 账号设置 → 密钥管理 → 新建，粘贴并保存 | Bastion → Name → Account settings → Key management → New, paste & save |
| `form.keyGuide3` | 回到这里点「测试连接」验证 | Return here and click "Test connection" |
| `form.scanKeys` | 重新扫描 ~/.ssh/ | Rescan ~/.ssh/ |
| `form.scanHint` | 仅读取类型与指纹，不读取私钥明文 | Reads type & fingerprint only, never private key content |
| `form.keyIncompatible` | 类型不匹配（需 RSA） | Incompatible type (RSA required) |
| `form.keyEncrypted` | 已加密（需口令） | Encrypted (passphrase required) |
| `form.useKey` | 选择 | Select |
| `form.keyUnavailable` | 不可用 | Unavailable |
| `form.copyOk` | 公钥已复制 | Public key copied |

---

## 6. 数据结构（`src/shared/types.ts`）

在现有文件追加：

```ts
/** 私钥来源：文件 / 粘贴内容 / 当场生成 */
export type PrivateKeyMode = 'file' | 'content' | 'generate'

/** 生成密钥对的结果：只含公钥与元数据，绝不含私钥明文 */
export interface KeyPairResult {
  /** OpenSSH 公钥单行文本，用于展示与复制 */
  publicKey: string
  /** 私钥落盘的绝对路径（回填到 privateKeyFile） */
  privateKeyPath: string
  /** 'ssh-rsa' */
  keyType: string
  /** 位数，如 4096 */
  bits: number
  /** 'SHA256:...' 指纹 */
  fingerprint: string
}

/** 扫描到的一把本机私钥：只含元数据 */
export interface ScannedKey {
  path: string
  fileName: string
  /** 'ssh-rsa' | 'ssh-ed25519' | ... */
  keyType: string
  bits: number
  fingerprint: string
  /** 是否带口令（带口令的私钥无法在扫描期读出内容，仅标记） */
  encrypted: boolean
  /** 是否为堡垒机可接受的 RSA 类型 */
  compatible: boolean
}
```

`IpcChannels` 追加：

```ts
keyGenerate: 'key:generate',
keyScanSshDir: 'key:scan-ssh-dir',
connClone: 'conn:clone',
```

`RendererApi` 追加：

```ts
generateKeyPair(opts: { hostHint?: string; bits?: number }): Promise<KeyPairResult>
scanSshKeys(): Promise<ScannedKey[]>
/** 复制连接：主进程创建 meta 并克隆凭据，返回新 meta（不含凭据） */
cloneConnection(sourceId: string, input: ConnectionInput): Promise<ConnectionMeta>
```

> 注意：`ConnectionInput` 已有 `privateKeyFile`、`privateKeyContent`、`passphrase`，无需改。生成/选择后统一写 `privateKeyFile` 即可被现有 `buildConnectConfig` 消费。

---

## 7. IPC 契约

### 7.1 preload（`src/preload/index.ts`）

在 `api` 对象中加入：

```ts
generateKeyPair: (opts) => ipcRenderer.invoke(IpcChannels.keyGenerate, opts),
scanSshKeys: () => ipcRenderer.invoke(IpcChannels.keyScanSshDir),
cloneConnection: (sourceId, input) => ipcRenderer.invoke(IpcChannels.connClone, sourceId, input),
```

### 7.2 main（`src/main/ipc.ts`）

```ts
ipcMain.handle(IpcChannels.keyGenerate, (_e, opts?: { hostHint?: string; bits?: number }) =>
  generateKeyPair(opts)
)
ipcMain.handle(IpcChannels.keyScanSshDir, () => scanSshKeys())
ipcMain.handle(IpcChannels.connClone, (_e, sourceId: string, input: ConnectionInput) =>
  ctx.connections.cloneConnection(sourceId, input)
)
```

（前两个从 `src/main/ssh/keyManager.ts` 导入；`cloneConnection` 是 `ConnectionStore` 上的方法，`ctx.connections` 已在 appContext 中持有。）

---

## 8. 主进程：`src/main/ssh/keyManager.ts`

依赖：`node:fs`、`node:path`、`node:os`、`ssh2`（`import { utils } from 'ssh2'`）。
`ssh2 ^1.17.0` 提供 `utils.generateKeyPairSync(type, opts)` 与 `utils.parseKey(data)`。

### 8.1 生成

```ts
export function generateKeyPair(opts?: { hostHint?: string; bits?: number }): KeyPairResult {
  const bits = [2048, 3072, 4096].includes(opts?.bits ?? 0) ? opts!.bits! : 4096
  // 1) 生成 RSA（只产 RSA）
  const pair = utils.generateKeyPairSync('rsa', { bits })   // { private, public }
  // 2) 公钥单行 + 注释
  const publicKey = `${pair.public.trim()} terminalx@pum`
  // 3) ssh 目录 & 文件名
  const sshDir = path.join(os.homedir(), '.ssh')
  fs.mkdirSync(sshDir, { recursive: true, mode: 0o700 })
  const host = sanitizeHost(opts?.hostHint ?? 'local')       // [^a-zA-Z0-9_-] -> _
  const base = `id_rsa_pum_${host}_${timestamp(yyyyMMddHHmmss)}`
  const full = uniquePath(sshDir, base)                      // 存在则 _2/_3...
  // 4) 写盘 + 权限
  fs.writeFileSync(full, pair.private, { mode: 0o600 })
  if (process.platform !== 'win32') fs.chmodSync(full, 0o600)
  // 5) 指纹
  const parsed = utils.parseKey(publicKey)
  const fingerprint = (Array.isArray(parsed) ? parsed[0] : parsed).getFingerprint('sha256')
  // 6) 返回（不含私钥）
  return { publicKey, privateKeyPath: full, keyType: 'ssh-rsa', bits, fingerprint }
}
```

> `utils.generateKeyPairSync` 返回的 `public` 通常已含 `ssh-rsa AAAA...` 前缀，只需补 comment。若返回为空则用 `utils.parseKey(pair.private)` 取公钥。

### 8.2 扫描

```ts
export function scanSshKeys(): ScannedKey[] {
  const dir = path.join(os.homedir(), '.ssh')
  if (!fs.existsSync(dir)) return []
  const IGNORE = new Set(['known_hosts','known_hosts.old','config','authorized_keys'])
  const out: ScannedKey[] = []
  for (const name of fs.readdirSync(dir)) {
    if (name.endsWith('.pub') || name.endsWith('.lock') || IGNORE.has(name)) continue
    const full = path.join(dir, name)
    let st: fs.Stats
    try { st = fs.statSync(full) } catch { continue }
    if (!st.isFile()) continue
    let content: string
    try { content = fs.readFileSync(full, 'utf8') } catch { continue }  // 权限不足跳过
    let parsed: any
    let encrypted = false
    try {
      parsed = utils.parseKey(content)
    } catch (e) {
      const msg = String(e).toLowerCase()
      if (msg.includes('encrypt') || msg.includes('passphrase')) {
        encrypted = true
      } else {
        continue   // 不是密钥文件
      }
    }
    const key = Array.isArray(parsed) ? parsed[0] : parsed
    const keyType = key?.type ?? 'unknown'
    const bits = encrypted ? 0 : keyBits(key, keyType)
    const fingerprint = (!encrypted && key?.getFingerprint) ? key.getFingerprint('sha256') : ''
    out.push({
      path: full, fileName: name,
      keyType, bits, fingerprint,
      encrypted,
      compatible: keyType === 'ssh-rsa'
    })
  }
  return out.sort((a, b) => mtime(b.path) - mtime(a.path))
}
```

`keyBits` 辅助：`ssh-rsa` 解析 `key.getPublicSSH()`（SSH wire 格式）中 modulus 的字节数 ×8；`ssh-ed25519` 固定 256；`ecdsa-*` 按曲线（`nistp256`=256、`nistp384`=384、`nistp521`=521）；无法判定返回 0。

### 8.3 硬性红线

- **绝不**把 `pair.private` / 文件内容放进返回值或日志。
- 只返回公钥、路径、类型、位数、指纹、加密标志。

### 8.4 复制连接并克隆凭据（`src/main/store/connectionStore.ts`）

> 现状：`createConnection(input)` 只从 `input` 写凭据；复制时渲染层的 `input` 不含凭据（拿不到），故新连接凭据为空。新增 `cloneConnection` 让主进程自己读源凭据。

```ts
/** 复制连接：复制 meta + 从凭据库克隆源连接的凭据到新 id。 */
async cloneConnection(sourceId: string, input: ConnectionInput): Promise<ConnectionMeta> {
  const data = await this.load()
  const meta = this.toMeta(input, Date.now())        // 复用现有私有方法生成新 meta + 新 id
  data.connections.push(meta)
  await this.save(data)

  // 1) 先把 input 中用户显式填写的凭据写入（用户改动优先）
  await this.saveSecret(meta.id, input)

  // 2) 若用户未显式提供凭据，则从源连接克隆（不修改源）
  const hasInputSecret =
    input.password != null || input.privateKeyFile != null || input.privateKeyContent != null
  if (!hasInputSecret) {
    const src = await this.vault.get(sourceId)       // 现有方法，返回 SecretPayload | null
    if (src) await this.vault.set(meta.id, src)      // 原样克隆整份凭据（含对应字段）
  }
  return meta                                          // 只返回 meta，绝不含凭据
}
```

- 复用已有私有方法 `toMeta()`（51 行起）、`saveSecret()`（117 行）、`vault.get/set`；**不新增**凭据读写逻辑。
- `saveSecret` 只在 `Object.keys(secret).length > 0` 时写入，天然实现"用户没填就不写"，克隆分支据此补齐。
- 源凭据不存在（`get` 返回 `null`）：跳过克隆，新连接凭据为空，不抛错。
- 源连接本身不存在：由 `vault.get` 返回 `null` 自然降级；若日后需要严格校验可在此处补 `throw`，但当前按"不阻塞复制"处理。
- **红线**：`secret` 只在主进程内流转，`cloneConnection` 返回值与任何日志都不含凭据。

---

## 9. 渲染层：`ConnectionFormDialog.vue` 改动要点

### 9.1 表单状态（在现有 `form` 上增补）

```ts
authType: 'privateKey' as AuthType,                 // 默认私钥
privateKeyMode: 'generate' as PrivateKeyMode,        // 新建默认生成
privateKeyFile: '',
privateKeyContent: '',
passphrase: '',
generatedPublicKey: '',   // 仅展示/复制，不提交
generatedKeyPath: '',     // 生成后的私钥路径
scannedKeys: [] as ScannedKey[],
generating: false,
scanning: false,
```

### 9.2 默认值规则（在 `watch(visible)` 的重置逻辑里）

- 新建（无 connectionId 且无 cloneFromId）：`authType='privateKey'`、`privateKeyMode='generate'`。
- 编辑/克隆：`authType = conn.authType`；若为私钥则 `privateKeyMode='file'`。

### 9.3 事件

```ts
async function doGenerate() {
  generating.value = true
  try {
    const r = await window.api.generateKeyPair({ hostHint: form.host, bits: 4096 })
    form.generatedPublicKey = r.publicKey
    form.generatedKeyPath = r.privateKeyPath
    form.privateKeyFile = r.privateKeyPath     // 自动回填
    form.privateKeyMode = 'generate'
  } catch (e) { ElMessage.error(String(e)) }
  finally { generating.value = false }
}

async function doScan() {
  scanning.value = true
  try { form.scannedKeys = await window.api.scanSshKeys() }
  finally { scanning.value = false }
}

function useScanned(k: ScannedKey) {
  if (!k.compatible) return
  form.privateKeyMode = 'file'
  form.privateKeyFile = k.path
  if (k.encrypted) ElMessage.warning(t('form.keyEncrypted'))
}

async function copyPublicKey() {
  await navigator.clipboard.writeText(form.generatedPublicKey)
  ElMessage.success(t('form.copyOk'))
}
```

打开堡垒机按钮：通过已有 IPC 调 `shell.openExternal`（若 preload 未暴露，新增一个 `openExternal(url)` 方法）。

### 9.4 `buildInput()` 兼容

`privateKeyMode === 'file' || 'generate'` 都写 `input.privateKeyFile = form.privateKeyFile`；`'content'` 写 `input.privateKeyContent`。`passphrase` 有值则带上。**无需改** `ConnectionInput` 结构。

### 9.5 复制连接时走克隆通道

> 关键点：复制场景下渲染层**拿不到**源私钥（安全红线），所以 `input` 中凭据字段为空是正常的，**不能**因此阻止保存，也**不能**在渲染层伪造/清空凭据。

- `watch(visible)` 载入源连接时（65-79 行）仍只载入基础字段，凭据字段保持空——保持不变。
- `save()`（120-142 行）根据是否克隆分支：
  - 新建/编辑：维持 `window.api.createConnection(input)` / `updateConnection`。
  - **克隆**（`isClone()` 为 true，即 `cloneFromId` 有值且非编辑）：改调
    ```ts
    await window.api.cloneConnection(props.cloneFromId!, input)
    ```
- 用户若在克隆表单里手动改了主机/用户名并填了新凭据 → `input` 带凭据 → 主进程 `cloneConnection` 用用户值覆盖（见 8.4）；若没填 → 主进程从源克隆。
- `buildInput()` 无需改动；凭据字段为空时 `input` 里就不含这些键，正好触发主进程克隆分支。

---

## 10. 安全约束（硬性，违反即不接受）

1. 密钥相关 IPC 响应**只含**公钥、路径、类型、位数、指纹、加密标志；**禁止**任何私钥明文。
2. 落盘权限：POSIX 私钥 `600`、目录 `700`；Windows 跳过 chmod。
3. 不覆盖已有密钥文件。
4. 剪贴板只复制**公钥**，绝不复制私钥。
5. 日志不打印私钥内容。
6. **复制连接的凭据克隆只在主进程内流转**：`vault.get(源id) → vault.set(新id, ...)`；`cloneConnection` 的返回值只有 `ConnectionMeta`，**禁止**把凭据经 IPC 返回渲染层。渲染层在克隆场景拿不到源私钥是预期行为，不是缺陷。

---

## 11. 跨平台

- 路径：`path.join(os.homedir(), '.ssh')`。
- 文件名 host 片段：`replace(/[^a-zA-Z0-9_-]/g, '_')`。
- 权限：仅 `process.platform !== 'win32'` 时 `chmodSync(file, 0o600)`。

---

## 12. 边界与错误处理

| 场景 | 行为 |
|---|---|
| `~/.ssh` 不存在 | 生成时自动创建（0700）；扫描返回 `[]` |
| 磁盘不可写/权限不足 | 生成失败，抛出含路径的可读错误 |
| 公钥未登记就测试 | 认证失败，提示"请确认已在堡垒机登记该公钥" |
| 选了非 RSA 密钥 | UI 禁用；若绕过由 ssh2 报认证失败 |
| 带口令私钥未填 passphrase | 连接失败，提示填写私钥口令 |
| 重复点生成 | 每次生成新文件（时间戳/序号不同），旧文件保留 |
| 复制连接：源凭据存在 | 新连接继承源凭据（私钥或密码），可直接连接；源连接不变 |
| 复制连接：用户在表单填了新凭据 | 以用户输入为准覆盖克隆值 |
| 复制连接：源凭据不存在 | 新连接照常创建、凭据为空，不报错 |

---

## 13. 实施任务清单

**A. 共享类型**
- [ ] A1 `src/shared/types.ts`：新增 `PrivateKeyMode`、`KeyPairResult`、`ScannedKey`
- [ ] A2 `IpcChannels` 新增 `keyGenerate`、`keyScanSshDir`、`connClone`
- [ ] A3 `RendererApi` 新增 `generateKeyPair`、`scanSshKeys`、`cloneConnection`（如需，加 `openExternal`）

**B. 主进程**
- [ ] B1 新建 `src/main/ssh/keyManager.ts`：`generateKeyPair`（RSA 4096 + 落盘 + chmod 600 + 不覆盖 + 指纹）
- [ ] B2 `keyManager.ts`：`scanSshKeys`（过滤 + 类型/位数/加密判定 + mtime 倒序）
- [ ] B3 `keyManager.ts`：`keyBits` 辅助（RSA 解析 modulus，ed25519 固定 256，ecdsa 按曲线）
- [ ] B4 `src/main/ipc.ts`：注册 `key:generate`、`key:scan-ssh-dir`、`conn:clone`
- [ ] B5 `src/preload/index.ts`：暴露 `generateKeyPair`、`scanSshKeys`、`cloneConnection`（及 `openExternal` 如需要）
- [ ] B6 `src/main/store/connectionStore.ts`：新增 `cloneConnection(sourceId, input)`——复制 meta + 无用户凭据时从 `vault.get(sourceId)` 克隆整份凭据到新 id，返回 meta 不含凭据

**C. 渲染层**
- [ ] C1 `ConnectionFormDialog.vue`：`authType` 默认私钥（编辑沿用原值）
- [ ] C2 `privateKeyMode` 增加 `'generate'`，新建默认该值
- [ ] C3 生成按钮 + loading + 公钥展示 + 复制 + 打开堡垒机 + 三步引导
- [ ] C4 扫描列表（RSA 可选 / 非 RSA 灰显）+ 重新扫描 + 回填
- [ ] C5 `buildInput()` 兼容 `generate`→`privateKeyFile`
- [ ] C6 `src/renderer/src/i18n.ts`：新增第 5.4 节文案（中英）
- [ ] C7 复制连接：`save()` 克隆分支改调 `window.api.cloneConnection(cloneFromId, input)`；凭据字段空时不拦截、不伪造

**D. 测试**
- [ ] D1 新增 `src/main/ssh/__tests__/keyManager.test.ts`：生成结构、私钥不入返回值、chmod 600
- [ ] D2 扫描：过滤规则、加密标记、非 RSA `compatible=false`、坏文件跳过、mtime 排序
- [ ] D3 不覆盖同名、跨平台路径拼接
- [ ] D4 `connectionStore.test.ts` 增 `cloneConnection` 用例：源凭据被克隆到新 id（私钥/口令/密码）、用户填凭据时覆盖、源无凭据时降级为空、源连接未被修改、返回值不含凭据

**E. 验证**
- [ ] E1 `npm run typecheck` 通过
- [ ] E2 `npm run test` 通过
- [ ] E3 `npm run dev` 手测：生成密钥→复制公钥→扫描到 `id_rsa_workbench`(RSA 可选)/`id_ed25519`(灰显)
- [ ] E4 端到端：堡垒机登记公钥后「测试连接」成功
- [ ] E5 手测：对一条已配私钥的连接点「更多 → 复制」→ 保存 → 新连接能直接「连接」成功，源连接不受影响

---

## 14. 验收标准

```gherkin
Feature: RSA 密钥连接引导

  Scenario: 新建连接默认私钥
    Given 用户打开新建连接对话框
    Then 验证方式默认选中「私钥」

  Scenario: 编辑连接保留原验证方式
    Given 一条原本使用密码的连接
    When 用户编辑它
    Then 验证方式仍为「密码」

  Scenario: 生成 RSA 4096 密钥对
    When 用户点击「生成密钥对（RSA 4096）」
    Then 生成 RSA 4096 密钥，私钥写入 ~/.ssh/id_rsa_pum_<host>_<ts>
    And 返回公钥、路径、类型、位数、指纹，且不含私钥明文
    And Unix 下私钥权限为 600

  Scenario: 不覆盖已有密钥
    Given 同名文件已存在
    When 再次生成
    Then 使用新文件名，旧文件保留

  Scenario: 私钥自动回填
    When 生成成功
    Then 私钥路径自动填入「私钥文件」

  Scenario: 扫描并标记不兼容密钥
    When 点击「重新扫描 ~/.ssh/」
    Then 列出所有私钥，RSA 项可选
    And ed25519 等非 RSA 项灰显标注「类型不匹配（需 RSA）」

  Scenario: 加密私钥
    Given 扫描到带口令的私钥
    Then 正常返回并标记 encrypted，不报错

  Scenario: 私钥明文不外泄
    When 前端调用生成/扫描接口
    Then 响应中不含任何私钥明文

  Scenario: 公钥复制与引导
    When 生成成功
    Then 展示公钥全文与「复制公钥」「打开堡垒机」按钮及三步引导

  Scenario: 复制连接继承私钥凭据
    Given 一条已配置 RSA 私钥与口令的连接
    When 用户对该连接点「更多 → 复制」，保持凭据字段为空并保存
    Then 新连接继承源连接的私钥文件路径/内容/口令
    And 新连接可直接连接成功，源连接凭据未被修改
    And 复制过程的 IPC 响应不含任何凭据

  Scenario: 复制连接时用户覆盖凭据
    Given 用户复制一条已配置私钥的连接
    When 用户在新连接表单中填写新的私钥文件或密码
    Then 新连接使用用户输入的新凭据，而非源凭据

  Scenario: 复制连接源无凭据
    Given 一条凭据库中没有凭据的连接
    When 用户复制它并保存
    Then 新连接照常创建、凭据为空，不报错
```

---

## 15. 非目标（本次不做）

- 不自动调用堡垒机 API 登记公钥（外部系统，无公开接口）。
- 不做密钥口令的托管/找回。
- 不改动密码登录链路的既有行为（仅默认值变化）。
- 不引入"已登记"状态持久化。

---

## 16. 交付物

- 上述 A–D 全部代码与测试。
- 通过 E1–E2 自动检查；E3–E4 提供手测结论。
- 变更需在 `openspec/changes/rsa-key-connection/` 下保持与实现一致（本目录已存在 proposal/design/tasks/specs，可作为补充参考）。

---
---

# 第二部分：MCP 写命令的用户确认执行

## 17. 背景与目标

应用内 MCP server（`exec_command` 工具）当前的安全策略是：**只读白名单命令才自动执行，其它命令（写操作、非白名单、敏感文件等）一律返回错误**——也就是 MCP 根本无法执行写命令。

现在需要放开这个限制：**MCP 可以执行写命令，但在真正执行前，必须在应用内弹出确认框由用户批准**；用户拒绝或超时则不执行。这样既保留运维能力（部署、改配置、重启服务等），又不让外部 MCP 客户端静默执行有副作用的操作。

> 关键原则：判定逻辑**完全复用**现有的 `evaluateCommand`（`src/main/ai/commandPolicy.ts`），本需求**不改变**任何风险判定规则；只改变"判为 `confirm` 之后"的处理——从"直接报错"改为"挂起请求 → 用户确认 → 再决定执行/拒绝"。

## 18. 现状代码定位（实现前必读）

| 位置 | 现状 | 本需求的处理 |
|---|---|---|
| `src/main/mcp/mcpService.ts:88-173` | `exec_command` 工具：`decision.verdict==='reject'` 返回错误；`==='confirm'` 时返回"命令需要人工确认（MCP 自动执行仅允许只读白名单命令）"错误；仅 `auto` 落到 `ctx.ssh.exec` | 把 `confirm` 分支改为"经确认闸门批准后执行"；`reject` 分支保持不变 |
| `src/main/ai/commandPolicy.ts:535` `evaluateCommand()` | 三态判定 `auto`/`confirm`/`reject` + `risk` + `reason` | **不改动**；`confirm`/`reject`/`risk`/`reason` 直接复用 |
| `src/main/ssh/hostKeyGate.ts` | 成熟的"推送请求→挂起 Promise→respond→resolve→超时清理"闸门（`HostKeyGate`） | 新建同构的 `CommandApprovalGate`，照抄其模式 |
| `src/main/appContext.ts:61-65` | `HostKeyGate` 的 emitter 用 `BrowserWindow.getAllWindows()` 推 `evHostKeyPrompt` | 新增确认闸门的装配与事件推送（同构） |
| `src/main/ipc.ts:245-247` `hostKeyRespond` | 用户应答回传调 `ctx.hostKeyGate.respond()` | 新增 `mcpConfirmRespond` 回传通道 |
| `src/preload/index.ts:135-143` | `respondHostKey` / `onHostKeyPrompt` 暴露模式 | 新增 `respondMcpConfirm` / `onMcpConfirm` |
| `src/renderer/src/App.vue` | 已有主机密钥确认对话框（监听 `evHostKeyPrompt`） | 新增 MCP 命令确认对话框（监听 `ev:mcp:confirm`），参照同款实现 |
| `src/shared/types.ts` | `IpcChannels`、`RendererApi`、`HostKeyPrompt` | 新增确认请求/应答类型、channel、方法 |

## 19. 功能需求

### FR-M1 三态分流不变（P0）

- `evaluateCommand(command)` 的判定结果按如下处理，**判定规则本身不变**：
  - `auto`（只读白名单）→ 直接执行（现状行为，不变）；
  - `confirm`（写命令/非白名单/敏感模式）→ **进入确认流程**（本需求核心改动）；
  - `reject`（空命令/多行/超长/引号不完整）→ 仍旧直接返回错误，**不进入确认**（这些是明确拒绝，不是"需确认"）。
- 传给 `evaluateCommand` 的命令保持原样，不做预处理。

### FR-M2 确认闸门：挂起 → 推送 → 应答（P0）

- 新增主进程单例 `CommandApprovalGate`（挂在 `AppContext` 上，参照 `HostKeyGate`）：
  - `request(prompt): Promise<boolean>`：生成 `requestId`，创建 pending（Promise + resolve + 超时定时器），**推送确认事件到渲染层**，返回等待用户应答的 Promise；
  - `respond(requestId, approved)`：按 `requestId` 找到 pending，settle（resolve + 清理定时器）；
  - 超时（默认 **120000ms**，与 `HostKeyGate` 一致）按**拒绝**处理（`resolve(false)`），避免 MCP 请求永久挂起。
- 同一条命令的并发请求：**每次请求都单独确认**（不做去重——与主机指纹不同，写命令每次都应让用户看见）。

### FR-M3 确认事件与 UI 对话框（P0）

- 推送事件 `ev:mcp:confirm`，载荷含：
  - `requestId`、`command`（命令全文）、`connectionId`、`connectionName`；
  - `reason`（判定原因，如"'rm' 不在只读白名单内"）、`risk`（`low`/`medium`/`high`/`unknown`）。
- 渲染层新增全局确认对话框（App.vue 层，**不依赖** AI 面板是否打开——MCP 请求可能来自外部客户端）：
  - 标题"MCP 命令执行确认"；展示命令全文（等宽、可换行）、风险等级徽标、判定原因、目标连接；
  - 两个按钮：「拒绝」（默认/高危强调）与「允许执行」；
  - 点击任一按钮 → 调 `respondMcpConfirm(requestId, approved)` → 关闭对话框。
- 高危（`risk==='high'`）用醒目样式（红色徽标 + 警告文案），中低风险用普通样式。

### FR-M4 应答后闭环（P0）

- `approved===true` → `exec_command` 继续执行 `ctx.ssh.exec(connection_id, command, timeout)`，输出走现有 `truncateExecOutput`，返回成功结果；
- `approved===false`（用户拒绝或超时）→ **不执行**，返回结构化错误：`{ error: "用户拒绝执行该命令", stdout:"", stderr:"", exit_code:null, truncated:false, duration_ms:0 }`，`isError` 语义按工具约定；
- 日志：记录"命令被用户批准/拒绝"（`requestId`、命令、连接、结果），**不打印凭据**（沿用现有日志红线）。

### FR-M5 设置项（P1）

- 在设置中增加开关 `mcpConfirmTimeoutMs`（或复用常量），默认 120000ms，允许用户调整超时。
- 非目标：不做"永久允许某命令"的白名单记忆（写命令每次都确认，最安全）。

## 20. 数据结构（`src/shared/types.ts` 追加）

```ts
/** MCP 命令执行确认请求（主进程 → 渲染层） */
export interface McpCommandConfirm {
  requestId: string
  command: string
  connectionId: string
  connectionName: string
  reason: string
  risk: CommandRiskLevel   // 'low' | 'medium' | 'high' | 'unknown'
}
```

`IpcChannels` 追加：

```ts
mcpConfirmRespond: 'mcp:confirm-respond',
evMcpConfirm: 'ev:mcp:confirm',
```

`RendererApi` 追加：

```ts
respondMcpConfirm(requestId: string, approved: boolean): void
onMcpConfirm(cb: (prompt: McpCommandConfirm) => void): () => void
```

## 21. IPC 契约

**preload（`src/preload/index.ts`）**：

```ts
respondMcpConfirm: (requestId, approved) =>
  ipcRenderer.send(IpcChannels.mcpConfirmRespond, requestId, approved),
onMcpConfirm: (cb) => {
  const listener: (e: IpcRendererEvent, ev: McpCommandConfirm) => void = (_e, ev) => cb(ev)
  ipcRenderer.on(IpcChannels.evMcpConfirm, listener)
  return () => ipcRenderer.removeListener(IpcChannels.evMcpConfirm, listener)
},
```

> 注：`respond` 用 `ipcRenderer.send`（单向），与 `aiChatApprove`（send）一致；若需回执可改 `invoke`，但闸门 `respond()` 本身无返回值，send 足够。

**main（`src/main/ipc.ts`）**：

```ts
ipcMain.on(IpcChannels.mcpConfirmRespond, (_e, requestId: string, approved: boolean) => {
  ctx.commandApprovalGate.respond(requestId, approved === true)
})
```

## 22. 主进程：`CommandApprovalGate` + `mcpService` 改动

### 22.1 新文件 `src/main/ssh/commandApprovalGate.ts`

结构**照抄** `hostKeyGate.ts`，仅把载荷从 `HostKeyPromptRequest` 换成 `McpCommandConfirm`：

```ts
type Emitter = (prompt: McpCommandConfirm) => void
interface PendingConfirm {
  requestId: string
  promise: Promise<boolean>
  resolve: (a: boolean) => void
  timer: NodeJS.Timeout
}
class CommandApprovalGate {
  private readonly pending = new Map<string, PendingConfirm>()
  constructor(private readonly emit: Emitter, private readonly timeoutMs = 120_000) {}
  async request(prompt: McpCommandConfirm): Promise<boolean> { /* create pending → emit → await，同 HostKeyGate */ }
  respond(requestId: string, approved: boolean): void { /* 按 requestId settle */ }
  private settle(id: string, approved: boolean): void { /* delete + clearTimeout + resolve */ }
  get pendingCount(): number { return this.pending.size }
}
```

- 超时按 `false`（拒绝）settle；`request` 每次新建 pending（不按命令去重）。

### 22.2 `AppContext` 装配

```ts
readonly commandApprovalGate: CommandApprovalGate
// constructor 内：
this.commandApprovalGate = new CommandApprovalGate((prompt) => {
  for (const win of BrowserWindow.getAllWindows()) {
    win.webContents.send(IpcChannels.evMcpConfirm, prompt)
  }
})
```

### 22.3 `mcpService.ts` 的 `exec_command` 改动

把 `confirm` 分支从"返回错误"改为：

```ts
if (decision.verdict === 'confirm') {
  // 1) 取连接名用于展示（ConnectionStore 无 get(id)，用 listConnections 查）
  const conn = (await ctx.connections.listConnections()).find((c) => c.id === args.connection_id)
  const approved = await ctx.commandApprovalGate.request({
    requestId: randomUUID(),
    command: args.command,
    connectionId: args.connection_id,
    connectionName: conn?.name ?? args.connection_id,
    reason: decision.reason,
    risk: decision.risk
  })
  if (!approved) {
    return { content: [{ type: 'text', text: JSON.stringify({
      error: '用户拒绝执行该命令', stdout: '', stderr: '',
      exit_code: null, truncated: false, duration_ms: 0
    }) }] }
  }
  // 2) 批准后落到原有的执行逻辑（与 auto 分支共用同一段）：
}
// auto 与已批准的 confirm 共用：ctx.ssh.exec → truncateExecOutput → 返回结果
```

- 建议把执行段抽成局部函数 `runExec(args)`，`auto` 与"批准的 confirm"都调用它，避免重复。
- `reject` 分支（原样）：保持不变。

## 23. 渲染层：确认对话框

- 新建组件 `src/renderer/src/components/McpConfirmDialog.vue`（或在 App.vue 内联），参照主机密钥确认对话框：
  - `onMcpConfirm` 订阅请求 → 放入当前待确认项（若并发多个，用队列逐条展示）；
  - 展示 `command`（等宽 pre）、`risk` 徽标、`reason`、`connectionName`；
  - 「允许执行」/「拒绝」→ `respondMcpConfirm(requestId, bool)` → 出队下一条。
- i18n 新增文案（中英）：`mcpConfirm.title`、`mcpConfirm.command`、`mcpConfirm.reason`、`mcpConfirm.risk`、`mcpConfirm.allow`、`mcpConfirm.reject`、`mcpConfirm.highRiskWarn`、`mcpConfirm.rejected`。

## 24. 安全约束（硬性）

1. **判定规则不改**：`commandPolicy.ts` 与 `READONLY_COMMANDS` / 风险模式**不动**；本需求只改 `confirm` 之后的动作。
2. **写命令必须确认**：`confirm` 命令未获显式批准，**绝不**执行；超时/拒绝一律视为不批准。
3. **reject 不可绕过**：`reject` 类命令不得因本需求变成"可确认执行"。
4. **无静默执行**：MCP 请求来自外部客户端，确认框在应用全局层弹出，不依赖 AI 面板状态。
5. **凭据不回传**：确认载荷、日志、IPC 响应均不含任何凭据（沿用第一部分安全红线）。
6. **超时兜底**：任何 pending 必须在超时后 settle，防止 MCP HTTP 请求永久挂起。

## 25. 边界与错误处理

| 场景 | 行为 |
|---|---|
| 用户点「允许执行」 | 执行命令，返回正常结果 |
| 用户点「拒绝」 | 不执行，返回"用户拒绝执行该命令"错误 |
| 用户超时未操作 | 按拒绝处理，返回错误，清理 pending |
| 并发多个 MCP 写命令请求 | 每个请求独立确认，UI 队列逐条展示，按各自 `requestId` 应答 |
| 应用关闭/窗口全关 | pending 随进程退出丢弃；HTTP 请求随服务停止结束 |
| 连接名获取失败 | `connectionName` 回退为 `connection_id`，不影响确认 |
| `reject` 类命令 | 直接返回错误，不进入确认（现状不变） |

## 26. 实施任务清单（第二部分）

**F. 共享类型与 IPC**
- [ ] F1 `types.ts`：新增 `McpCommandConfirm`、`mcpConfirmRespond`/`evMcpConfirm`、`respondMcpConfirm`/`onMcpConfirm`
- [ ] F2 `preload/index.ts`：暴露 `respondMcpConfirm`、`onMcpConfirm`
- [ ] F3 `ipc.ts`：注册 `mcpConfirmRespond`（`ipcMain.on`）

**G. 主进程**
- [ ] G1 新建 `src/main/ssh/commandApprovalGate.ts`（照抄 `HostKeyGate`，载荷改为 `McpCommandConfirm`，超时按拒绝）
- [ ] G2 `appContext.ts`：装配 `commandApprovalGate` + 事件推送
- [ ] G3 `mcpService.ts`：`exec_command` 的 `confirm` 分支改为"闸门批准 → 执行"；`auto`/批准的 confirm 共用执行段；`reject` 不变
- [ ] G4（P1）超时做成设置项

**H. 渲染层**
- [ ] H1 新增 `McpConfirmDialog.vue`（全局，命令/风险/原因/连接 + 允许/拒绝），并发队列
- [ ] H2 `App.vue` 挂载该对话框
- [ ] H3 `i18n.ts` 新增 `mcpConfirm.*` 文案（中英）

**I. 测试**
- [ ] I1 `commandApprovalGate.test.ts`：request→respond 通过、超时按拒绝、并发多请求、respond 未知 id 无害
- [ ] I2 `mcpService.test.ts`：`confirm` 命令经批准后执行、拒绝后不执行并返回错误、`reject` 仍直接拒绝、`auto` 不受影响
- [ ] I3 手测：外部 MCP 客户端调 `exec_command` 执行写命令 → 应用弹确认框 → 允许/拒绝/超时三条路径

## 27. 第二部分验收标准

```gherkin
Feature: MCP 写命令的用户确认执行

  Scenario: 只读命令直接执行
    Given MCP 客户端调用 exec_command 执行只读白名单命令（如 ls）
    When 命令判定为 auto
    Then 直接执行并返回结果，不弹确认框

  Scenario: 写命令需用户确认后执行
    Given MCP 客户端调用 exec_command 执行写命令（判定为 confirm）
    When 应用内弹出确认框，用户点击「允许执行」
    Then 命令被执行并返回结果

  Scenario: 用户拒绝写命令
    Given 应用内弹出写命令确认框
    When 用户点击「拒绝」
    Then 命令不执行，返回"用户拒绝执行该命令"错误

  Scenario: 超时未确认按拒绝
    Given 应用内弹出写命令确认框
    When 用户超时未操作
    Then 命令不执行，pending 被清理，返回错误

  Scenario: 危险命令仍直接拒绝
    Given MCP 客户端调用 exec_command 执行 reject 类命令（如多行、超长）
    When 命令判定为 reject
    Then 直接返回错误，不弹确认框、不执行

  Scenario: 并发写命令逐个确认
    Given 两个 MCP 请求同时执行写命令
    Then 生成两个确认请求，各自按 requestId 独立应答

  Scenario: 判定规则不变
    Given 同一条命令
    Then evaluateCommand 的判定结果与本需求实施前完全一致
```
