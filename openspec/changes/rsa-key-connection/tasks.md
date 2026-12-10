# 实施任务（tasks.md）

## 1. 共享类型

- [x] 1.1 `src/shared/types.ts`：新增 `PrivateKeyMode`（`'file' | 'content' | 'generate'`）
- [x] 1.2 `src/shared/types.ts`：新增 `KeyPairResult`、`ScannedKey` 接口（只含公钥与元数据）
- [x] 1.3 `src/shared/types.ts`：`IpcChannels` 新增 `keyGenerate`、`keyScanSshDir`
- [x] 1.4 `src/shared/types.ts`：`RendererApi` 新增 `generateKeyPair`、`scanSshKeys`

## 2. 主进程：密钥管理

- [x] 2.1 新增 `src/main/ssh/keyManager.ts`：`generateKeyPair`（RSA 4096，私钥落盘 + chmod 600）
- [x] 2.2 `keyManager.ts`：公钥 OpenSSH 单行组装 + 指纹计算（`SHA256:`）
- [x] 2.3 `keyManager.ts`：文件名生成 `id_rsa_pum_<host>_<ts>`，不覆盖同名文件
- [x] 2.4 `keyManager.ts`：`scanSshKeys`（枚举 `~/.ssh/`、过滤 `.pub`/known_hosts/config、解析类型与加密标志、mtime 倒序）
- [x] 2.5 `keyManager.ts`：跨平台路径与权限（Windows 跳过 chmod）
- [x] 2.6 `src/main/ipc.ts`：注册 `key:generate`、`key:scan-ssh-dir` 处理器
- [x] 2.7 `src/preload/index.ts`：暴露 `generateKeyPair`、`scanSshKeys`

## 3. 渲染层：连接表单

- [x] 3.1 `ConnectionFormDialog.vue`：`authType` 默认改 `'privateKey'`（编辑沿用原值）
- [x] 3.2 `ConnectionFormDialog.vue`：`privateKeyMode` 增加 `'generate'`，新建时默认该值
- [x] 3.3 `ConnectionFormDialog.vue`：生成按钮 + 生成中 loading + 失败提示
- [x] 3.4 `ConnectionFormDialog.vue`：公钥展示区（只读、可复制）+「打开堡垒机」+ 三步引导
- [x] 3.5 `ConnectionFormDialog.vue`：扫描列表（类型/指纹/加密标记；非 RSA 灰显不可选；选中回填路径）
- [x] 3.6 `ConnectionFormDialog.vue`：「重新扫描」按钮与空结果提示
- [x] 3.7 `buildInput()`：`'generate'` 与 `'file'` 统一走 `privateKeyFile` 分支
- [x] 3.8 `src/renderer/src/i18n.ts`：新增中英文案（模式、生成、复制、打开堡垒机、三步引导、扫描、类型不匹配等）
- [x] 3.9 「测试连接」认证失败时提示先在堡垒机登记公钥（FR-7）

## 4. 样式与交互

- [x] 4.1 生成/扫描按钮与现有 `.key-file-row` 风格一致
- [x] 4.2 公钥框等宽字体、可换行、带复制反馈（成功 toast）
- [x] 4.3 对话框宽度/滚动在新增内容后不溢出（沿用 660px + 内部滚动）

## 5. 测试

- [x] 5.1 新增 `src/main/ssh/__tests__/keyManager.test.ts`：生成返回结构、私钥不出现在返回值、权限 600
- [x] 5.2 `keyManager.test.ts`：扫描过滤规则、加密标记、非 RSA `compatible=false`、损坏文件跳过
- [x] 5.3 `keyManager.test.ts`：同名不覆盖、路径跨平台拼接
- [ ] 5.4 表单层测试（项目暂无表单组件测试基础，未新增）

## 6. 验证与收尾

- [x] 6.1 `npm run typecheck` 通过
- [x] 6.2 `npm run test` 通过（含新增单测）
- [ ] 6.3 `npm run dev` 实机预览：生成密钥 → 公钥可复制 → 扫描到 `id_rsa_workbench`（RSA 可选）与 `id_ed25519`（灰显）
- [ ] 6.4 端到端手测：按引导在堡垒机登记公钥后，「测试连接」成功

## 7. 克隆连接凭据继承（FR-8）

- [x] 7.1 `src/shared/types.ts`：`IpcChannels.connClone` + `RendererApi.cloneConnection`
- [x] 7.2 `ConnectionStore.cloneConnection`：主进程内从凭据库复制源连接凭据，用户填写优先
- [x] 7.3 `ipc.ts` / `preload/index.ts`：注册并暴露克隆接口
- [x] 7.4 `ConnectionFormDialog.vue`：克隆路径改调 `cloneConnection`，表单不携带源凭据
- [x] 7.5 `connectionStore.test.ts`：私钥/密码克隆、用户输入优先、源无凭据、源不存在

## 8. MCP 写命令确认（第二部分）

- [x] 8.1 `src/shared/types.ts`：`McpCommandConfirm`、`Settings.mcpConfirmTimeoutMs`、`mcpConfirmRespond` / `evMcpConfirm`
- [x] 8.2 新增 `src/main/ssh/commandApprovalGate.ts`：挂起请求、应答、超时按拒绝处理
- [x] 8.3 `appContext.ts`：挂载 `commandApprovalGate`，向所有窗口广播确认请求
- [x] 8.4 `mcpService.ts`：`confirm` 分支走闸门；拒绝返回结构化错误；`reject`/`auto` 语义不变
- [x] 8.5 `ipc.ts`：注册 `mcp:confirm-respond`
- [x] 8.6 `preload/index.ts`：暴露 `respondMcpConfirm` / `onMcpConfirm`
- [x] 8.7 渲染层：`stores/mcpConfirm.ts` + `McpConfirmDialog.vue` + `App.vue` 全局挂载
- [x] 8.8 `SettingsPanel.vue`：确认超时设置（5s–600s）+ 中英文案
- [x] 8.9 测试：`commandApprovalGate.test.ts`（批准/拒绝/超时/并发/未知 id）、`mcpService.test.ts`（批准执行、拒绝不执行、reject 直达、auto 不触发闸门）
