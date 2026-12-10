# 设计：RSA 密钥连接与密钥引导

## 1. 总体结构

```
渲染层                                主进程
┌──────────────────────────┐         ┌──────────────────────────────────┐
│ ConnectionFormDialog.vue │  IPC    │ keyManager.ts                     │
│  ├ authType 默认 privateKey│ ──────► │  ├ generateKeyPair(RSA 4096)      │
│  ├ privateKeyMode:        │         │  │    → 私钥落盘 + chmod 600      │
│  │   file / content /     │         │  │    → 返回 { publicKey, path,  │
│  │   generate             │         │  │            type, bits, fp }   │
│  ├ 生成按钮 → 公钥展示区   │         │  └ scanSshDir()                   │
│  └ 扫描列表 → 回填路径     │         │       → 枚举 ~/.ssh/*（非 .pub）  │
└──────────────────────────┘         │       → { path, type, bits, fp,  │
                                      │           encrypted, compatible } │
                                      └──────────────────────────────────┘
                                                    │
                                                    ▼
                                          ~/.ssh/  (文件系统)
```

关键点：**私钥明文只存在于主进程与磁盘**。渲染进程拿到的永远是路径、公钥、类型、指纹——这是 `src/shared/types.ts` 顶部"main → renderer 响应不得包含凭据"的硬约束，`keyManager` 的所有返回值都必须遵守。

## 2. 数据结构

### 2.1 共享类型（`src/shared/types.ts`）

```ts
export type PrivateKeyMode = 'file' | 'content' | 'generate'

/** 生成密钥对的结果：只含公钥与元数据，绝不含私钥明文 */
export interface KeyPairResult {
  /** OpenSSH 公钥单行文本，用于展示与复制 */
  publicKey: string
  /** 私钥落盘的绝对路径（回填到 privateKeyFile） */
  privateKeyPath: string
  /** 'rsa' */
  keyType: string
  /** 位数，如 4096 */
  bits: number
  /** 'SHA256:...' 指纹，便于与堡垒机登记项核对 */
  fingerprint: string
}

/** 扫描到的一把本机私钥：只含元数据 */
export interface ScannedKey {
  path: string
  fileName: string
  keyType: string          // 'ssh-rsa' | 'ssh-ed25519' | ...
  bits: number
  fingerprint: string
  /** 是否带口令（带口令的私钥无法在扫描期读出内容，仅标记） */
  encrypted: boolean
  /** 是否为堡垒机可接受的 RSA 类型（非 RSA 时 UI 灰显不可选） */
  compatible: boolean
}
```

### 2.2 IPC 通道（`IpcChannels`）

```ts
keyGenerate: 'key:generate',
keyScanSshDir: 'key:scan-ssh-dir',
connClone: 'conn:clone',
```

`RendererApi` 对应：

```ts
generateKeyPair(opts: { hostHint?: string; bits?: number }): Promise<KeyPairResult>
scanSshKeys(): Promise<ScannedKey[]>
cloneConnection(sourceId: string, input: ConnectionInput): Promise<ConnectionMeta>
```

## 3. 主进程：`keyManager.ts`

### 3.1 生成密钥对（`generateKeyPair`）

```
generateKeyPair({ hostHint, bits = 4096 }):
  1. 校验 bits ∈ {2048, 3072, 4096}，默认 4096；非 RSA 一律拒绝（本需求只产出 RSA）
  2. ssh2.utils.generateKeyPairSync('rsa', { bits }) 或 node:crypto generateKeyPairSync('rsa')
     → 得到私钥 PEM 与公钥
  3. 组装 OpenSSH 公钥单行（ssh-rsa <base64> <comment>）
     comment 建议 "terminalx@pum" 或 "user@host"
  4. 计算文件名：id_rsa_pum_<sanitized-host>_<yyyyMMddHHmmss>
     sanitized-host 把 '.' ':' 等替换为 '_'；hostHint 缺省用 'local'
  5. 写入 <home>/.ssh/<fileName>（若目录不存在先 mkdir 0700）
     - 私钥内容写盘，POSIX 下 chmod 600；Windows 跳过
     - 已存在同名文件则追加序号，绝不覆盖
  6. 计算指纹：SHA256(公钥 blob) → "SHA256:" + base64（去 padding）
  7. 返回 { publicKey, privateKeyPath, keyType:'rsa', bits, fingerprint }
     —— 私钥明文不进入返回值
```

优先用 `ssh2` 自带的 `utils.generateKeyPairSync`，可避免额外依赖，且输出格式与 ssh2 连接时解析的格式一致。

### 3.2 扫描本机私钥（`scanSshKeys`）

```
scanSshKeys():
  dir = <home>/.ssh
  1. 目录不存在 → 返回 []
  2. 读取目录项，忽略：
       - *.pub（公钥）
       - known_hosts / known_hosts.old / config / authorized_keys / *.lock
       - 目录
  3. 对每个候选文件尝试用 ssh2.utils.parseKey(content)：
       - 解析成功且为私钥 → 取类型/位数
       - 抛"encrypted"/需要 passphrase → encrypted = true，仍返回条目（无法取位数则留空）
       - 解析失败 → 跳过（不是密钥文件）
  4. 计算 fingerprint（若可解析）；compatible = keyType 表示 RSA
  5. 按 mtime 倒序返回（最近用的靠前）
```

要点：

1. **只读元数据**。扫描阶段绝不把私钥内容返回给渲染层，最多在主进程内解析后丢弃。
2. **加密私钥不报错**。带口令的私钥 `parseKey` 会要求 passphrase，标记 `encrypted:true` 返回即可，由 UI 在选中后提示填口令。
3. **容错**。单个文件解析失败不影响其余条目；权限不足的文件跳过并记日志。
4. **幂等**。多次扫描结果一致（除 mtime）。

## 4. 渲染层：`ConnectionFormDialog.vue`

### 4.1 表单状态

```ts
const form = reactive({
  ...
  authType: 'privateKey' as AuthType,          // 默认私钥（编辑时被 conn.authType 覆盖）
  privateKeyMode: 'generate' as 'file' | 'content' | 'generate',
  privateKeyFile: '',
  privateKeyContent: '',
  passphrase: '',
  generatedPublicKey: '',   // 仅用于展示/复制，不参与提交
  generatedKeyPath: '',     // 生成后的私钥路径
  scannedKeys: [] as ScannedKey[],
})
```

### 4.2 默认值规则

- 新建（非编辑、非克隆）：`authType = 'privateKey'`，`privateKeyMode = 'generate'`。
- 编辑/克隆已有连接：沿用它原有的 `authType`；若为私钥，`privateKeyMode = 'file'`。
- 编辑时私钥字段留空表示"不修改已有凭据"（沿用现有 `buildInput` 语义）。

### 4.3 表单结构位置（对齐现有页面）

现有对话框结构为「左侧基本信息导航 + 右侧 el-form + 底部测试连接/取消/保存」。本变更**只替换"验证方式"与"登录用户"之后的内容**，其余字段（名称、分组、地址、主机备注、超时时间、标签色）保持原位不动。

```
名称
分组
地址 / 端口
验证方式          ← 默认「私钥」（原默认「密码」）
登录用户
─────────────────────────────  ← 此段整体替换
[私钥配置块]        ← 由「登录密码」单一输入框改为：私钥来源三选一 + 对应展开内容
  ├ 生成新密钥：生成按钮 → 公钥框 + 复制/打开堡垒机 + 三步引导 + 私钥路径回填
  ├ 选择本机已有密钥：重新扫描 + 候选列表（RSA 可选、非 RSA 灰显）
  └ 粘贴私钥内容：私钥 textarea + 私钥口令
─────────────────────────────
主机备注
超时时间（毫秒）
标签色
```

约束：密码认证分支（`authType === 'password'`）保持现有「登录密码」单框逻辑不变，只是不再作为新建默认。

### 4.4 三种模式 UI

| 模式 | 展示 | 提交到 `ConnectionInput` |
|---|---|---|
| 生成新密钥 | 「生成密钥对(RSA 4096)」按钮 → 成功后展示公钥框 + 复制/打开堡垒机 + 三步引导；私钥路径自动回填 | `privateKeyFile = generatedKeyPath` |
| 选择本机已有密钥 | 「重新扫描」按钮 + 列表；RSA 可选，非 RSA 灰显；选中回填路径 | `privateKeyFile = 选中 path` |
| 粘贴内容 | 私钥 textarea | `privateKeyContent` |

`buildInput()` 分支保持与现有实现兼容：`'generate'` 与 `'file'` 在提交时都走 `privateKeyFile` 分支，区别只是路径来源。

### 4.5 生成后引导区（三步）

1. 点「复制公钥」（`navigator.clipboard.writeText(publicKey)`）
2. 登录堡垒机 → 姓名 → 账号设置 → 密钥管理 → 新建 → 粘贴保存（「打开堡垒机」按钮 `shell.openExternal`）
3. 回到表单点「测试连接」验证

引导为纯展示，不做"已登记"状态持久化（不引入额外状态）。

## 4.6 复制连接并克隆凭据（列表行「更多 → 复制」）

**问题**：复制连接只载入基础字段；凭据存 `credentialVault` 且不回传渲染层，导致新连接凭据为空、无法连接。

**方案**：主进程 `ConnectionStore.cloneConnection(sourceId, input)`：
1. 复用 `toMeta(input, now)` 生成新 meta + 新 id 并写入；
2. `saveSecret(newId, input)` 写入用户在表单里显式填写的凭据（覆盖优先）；
3. 若 `input` 不含任何凭据字段，则 `vault.get(sourceId)` → `vault.set(newId, src)` 原样克隆源凭据；
4. 返回 meta（不含凭据）。

渲染层 `save()` 在克隆分支（`cloneFromId` 有值且非编辑）改调 `window.api.cloneConnection(cloneFromId, input)`；凭据字段为空是预期，不拦截、不伪造。`ConnectionFormDialog` 载入源连接仍只填基础字段，保持不变。

## 5. 安全与合规

1. **私钥明文不进渲染层**：`generateKeyPair` 返回不含私钥；`scanSshKeys` 返回不含私钥内容。
2. **落盘权限**：POSIX `chmod 600`；目录 `0700`。Windows 依赖 ACL，跳过 chmod。
3. **不覆盖**：生成同名文件时追加时间戳/序号。
4. **剪贴板**：仅复制公钥，不复制私钥。
5. **日志**：`keyManager` 不打印私钥内容或指纹以外的敏感信息。
6. **复制连接凭据克隆**：`vault.get(源id) → vault.set(新id, ...)` 只在主进程内流转；`cloneConnection` 返回仅 `ConnectionMeta`，凭据 MUST NOT 经 IPC 返回渲染层。

## 6. 跨平台

- 路径：`path.join(os.homedir(), '.ssh')`。
- 文件名 host 片段：`replace(/[^a-zA-Z0-9_-]/g, '_')`。
- 权限：`process.platform !== 'win32'` 时才 `chmodSync(file, 0o600)`。

## 7. 边界与错误处理

| 场景 | 行为 |
|---|---|
| `~/.ssh` 不存在 | 生成时自动创建（0700）；扫描返回空数组 |
| 磁盘不可写 / 权限不足 | 生成失败，返回可读错误（含路径） |
| 生成的公钥用户忘记登记 | 测试连接失败，错误信息提示"请确认已在堡垒机登记公钥" |
| 用户选了非 RSA 密钥 | UI 已禁用；若绕过，连接期由 ssh2 报认证失败并提示类型 |
| 带口令私钥但未填 passphrase | 连接失败，提示填写私钥口令 |
| 重复点「生成」 | 每次生成新文件（时间戳不同），旧文件保留，不覆盖 |
| 复制连接：源有凭据 | 新连接继承源凭据（私钥/口令/密码），源不变 |
| 复制连接：用户填了新凭据 | 以用户输入为准，覆盖源凭据 |
| 复制连接：源无凭据 | 新连接照常创建、凭据为空，不报错 |
