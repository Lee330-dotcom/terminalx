# 提案：RSA 密钥连接与密钥引导

## Why

公司远程服务器已关闭密码登录，只接受 RSA 私钥认证。用户拿到一台新机器后，实际流程是：

1. 本机生成一对 RSA 密钥；
2. 登录堡垒机 `https://pum.haier.net`，右上角姓名 → 账号设置 → 密钥管理 → 新建，把**公钥**粘贴进去并保存；
3. 用配对的**私钥**发起 SSH 连接。

现状缺口：

1. **验证方式默认是密码**。`ConnectionFormDialog.vue` 里 `authType` 初始值为 `'password'`，而公司环境只支持私钥。用户每次新建连接都要手动切换，一旦忘切就会连不上，且错误信息不会告诉他"服务器已禁用密码"。
2. **没有生成密钥的能力**。用户必须先离开应用、在终端手敲 `ssh-keygen`，再回到表单里"浏览"找到私钥文件。对不熟悉 SSH 的人，这一步最容易卡住；对熟悉的人也是重复劳动。
3. **没有本机密钥检索**。`~/.ssh/` 下可能已有多把密钥（用户本机现有 `id_rsa_workbench` 与 `id_ed25519` 两把，其中只有 RSA 那把能被堡垒机接受），但表单只能靠用户手工浏览定位，且无法提示"哪把类型不对"。
4. **公钥上传这一步缺乏引导**。用户不知道要对哪台主机、用哪把密钥、去哪个页面登记公钥；登记错了只能靠连不上后自行排查。
5. **私钥来源模式没有"生成"这一档**。现有 `privateKeyMode` 只有 `'file'` 与 `'content'`，无法表达"我刚生成的、落到本地的私钥"。

## What Changes

- **默认验证方式改为私钥**：新建连接时 `authType` 默认 `'privateKey'`；编辑已有连接时沿用其原有 `authType`，不覆盖。
- **新增「生成新密钥」路径**：表单内一键生成 **RSA 4096** 密钥对（明确不使用默认的 ed25519），私钥落盘到 `~/.ssh/`（命名 `id_rsa_pum_<主机>_<时间戳>`，权限 `600`），公钥明文展示给用户，并提供「复制公钥」「打开堡垒机」按钮与三步图文引导。私钥路径自动回填到「私钥文件」，用户无需手动粘贴。
- **新增「选择本机已有密钥」路径**：扫描 `~/.ssh/`，列出每个候选的**文件名、密钥类型、位数、指纹、是否加密**；非 RSA 密钥灰显并标注"类型不匹配"不可选；选中即回填私钥文件路径。
- **安全边界**：新增的密钥相关 IPC **只允许返回公钥明文、路径、类型、指纹、加密标志**，严禁把私钥明文回传到渲染进程（与 `src/shared/types.ts` 顶部"main → renderer 不得包含凭据"的约定一致）。
- **保留「粘贴私钥内容」**：作为高级用户与兜底路径。
- **范围界定**：本变更**不**自动调用堡垒机 API 登记公钥（外部系统，无公开接口）；**不**做密钥口令的托管/找回；**不**改动密码登录链路的既有行为。

## Capabilities

### New Capabilities

- `local-key-management`：在本机生成 RSA 密钥对、扫描并枚举 `~/.ssh/` 下已有私钥（仅暴露类型/指纹/加密状态），并保证私钥明文不出主进程。
- `key-auth-onboarding`：以私钥为默认验证方式的新建连接流程，含公钥登记引导与"测试连接"闭环。

### Modified Capabilities

（无：现有 `ssh-terminal-tool` 等能力的规格不涉及密钥生成与校验，`authType` 的默认值属于本变更新增约束。）

## Impact

- **共享类型** `src/shared/types.ts`
  - `privateKeyMode` 语义扩展：`'file' | 'content' | 'generate'`
  - 新增 `KeyPairResult`（公钥明文、私钥文件路径、类型、位数、指纹）
  - 新增 `ScannedKey`（路径、文件名、类型、位数、指纹、`encrypted`、`compatible`）
  - `IpcChannels` 新增 `keyGenerate`、`keyScanSshDir`
  - `RendererApi` 新增 `generateKeyPair`、`scanSshKeys`
- **主进程**
  - 新增 `src/main/ssh/keyManager.ts`：生成 RSA 密钥对、落盘与权限设置、扫描 `~/.ssh/`、指纹计算、类型/加密判定
  - `src/main/ipc.ts`：注册两个新 IPC 处理器
  - `src/preload/index.ts`：暴露 `generateKeyPair`、`scanSshKeys`
- **渲染层**
  - `src/renderer/src/components/ConnectionFormDialog.vue`：`authType` 默认私钥；`privateKeyMode` 增加 `'generate'`；新增生成按钮、公钥展示区、扫描列表、引导步骤
  - `src/renderer/src/i18n.ts`：新增中英文案
- **测试**
  - 新增 `src/main/ssh/__tests__/keyManager.test.ts`：生成/扫描/指纹/类型判定/私钥不外泄
  - 扩展 `ConnectionFormDialog` 相关测试（如存在）
- **跨平台**
  - 路径通过 `app.getPath('home')` / `os.homedir()` 拼 `.ssh`，兼容 Windows
  - `chmod 600` 在 Windows 上跳过
