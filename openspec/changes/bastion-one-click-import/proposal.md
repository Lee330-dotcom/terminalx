# 提案（proposal.md）

## 背景

堡垒机导入目前要求用户先在浏览器登录齐治堡垒机、手动导出透传访问配置 CSV、再手动下载并选择文件，且所有连接共用密码。为减少重复操作，在「堡垒机导入」页签增加「堡垒机一键导入」：自动打开堡垒机页面，未登录时提示登录；登录后自动导出透传访问配置，并进入密钥管理页完成密钥准备，最后把导出的 CSV 与对应的私钥用于本次全部连接。

## 变更范围

1. **主进程页面自动化（`src/main/import/bastionPage.ts`、`bastionImportHost.ts`）**
   - 自包含 DOM 助手（可通过 `fn.toString()` 注入页面，亦可在 jsdom 直接单测）：按可见文本点击、包含匹配、顶部右侧按钮定位、登录态判断、密钥页状态检测、密钥表单填写、弹窗按钮点击、页面提示条注入/移除。
   - 宿主流程：打开独立 `BrowserWindow`（持久分区 `persist:terminalx-bastion`，仅对 `pum.haier.net` / `10.132.0.70` 放宽证书校验；对受信任 Haier 域名放行媒体权限并触发系统摄像头/麦克风授权）；轮询登录态并提示（登录表单、统一身份认证、验证码/人脸等中间页均视为未登录，不设固定超时）；点击 `root` → 「导出透传访问配置」并经 `will-download` 捕获到临时目录，若下载为 zip 则自动解压提取 `Xshell.csv`；进入密钥管理（顶部右上按钮 → 账号设置 → 密钥管理，兜底直达 `#/loginuser/sshkey`）；已有密钥时弹出原生文件选择框让用户选择对应私钥并校验为私钥文件；无密钥时点击新建、本机生成 RSA 4096 密钥对、把公钥填入「密钥串」并提交，成功后返回新私钥路径。
   - 窗口关闭或用户取消文件选择时返回 `{ ok: false, cancelled: true }`；流程错误返回 `{ ok: false, error }`；单飞控制避免并发运行。
2. **导入服务与 IPC（`importService.ts`、`ipc.ts`、`shared/types.ts`、`preload/index.ts`）**
   - `toConnectionInputs` 支持第 4 个参数 `privateKeyFile`：提供时全部连接使用 `authType: 'privateKey'` + `privateKeyFile`，否则沿用密码逻辑。
   - 新增通道 `bastion-import:start` 与事件 `ev:bastion-import:progress`，新增类型 `BastionImportKeyMode` / `BastionImportStage` / `BastionImportProgress` / `BastionImportResult`；`ImportApplyRequest` 增加 `privateKeyFile?`。
   - 新增通道 `import:download-template` 与 `downloadImportTemplate`：保存带 UTF-8 BOM 的标准表头 CSV 模板。
3. **导入对话框（`ImportDialog.vue`、`i18n.ts`）**
   - 堡垒机页签新增加粗主按钮「堡垒机一键导入」与实时阶段提示；运行中按钮 loading、禁止关闭对话框；移除已过时的堡垒机手动导出说明卡片。
   - 模板导入页签文件选择框右侧新增「下载模板」按钮，保存后可填写再导入。
   - 成功后回填导出的 CSV 路径与私钥路径并加载预览，展示「登录私钥」只读行与来源说明（已有密钥 / 新生成并上传公钥），隐藏密码输入；确认导入携带 `privateKeyFile`。
   - 手动选择文件、切换导入类型或重新打开对话框会清除一键导入的私钥状态，恢复原有密码输入流程。
   - 中英文案对齐。
4. **测试**
   - `importService.test.ts`：私钥模式转换。
   - `zipExtract.test.ts`：导出 zip 解析（存储/deflate 条目、目录跳过、非法文件报错）。
   - `bastionPage.test.ts`（jsdom）：文本点击、可见性/禁用过滤、登录态（含统一身份认证中间页）、顶部按钮、密钥页状态、表单填写与事件派发、弹窗按钮。
   - `ImportDialog.test.ts`（jsdom）：一键导入进度、成功/取消/失败、已有密钥与生成密钥两种结果、手动密码路径不受影响。

## 安全边界

- 仅对堡垒机固定域名/地址放宽证书校验；自动化窗口关闭 Node 集成并启用沙箱与上下文隔离。
- 仅点击由主进程指定文案的页面元素；不向页面注入脚本以外的任何凭据，也不读取页面存储的密码。
- 生成密钥沿用 `keyManager.generateKeyPair`（私钥落盘 `~/.ssh` 权限 0600，返回值不含私钥明文）；文件选择框仅接受合法私钥文件（含 `BEGIN ... PRIVATE KEY` 头）。
- 复用已有密钥时由用户亲自在原生对话框选择私钥路径，不自动猜测。

## 影响

- 主进程：`src/main/import/bastionImportHost.ts`、`src/main/import/bastionPage.ts`、`src/main/import/importService.ts`、`src/main/ipc.ts`。
- 共享/预加载：`src/shared/types.ts`、`src/preload/index.ts`。
- 渲染层：`src/renderer/src/components/ImportDialog.vue`、`src/renderer/src/i18n.ts`。
- 测试：`src/main/import/__tests__/importService.test.ts`、`src/main/import/__tests__/bastionPage.test.ts`、`src/renderer/src/components/__tests__/ImportDialog.test.ts`。
