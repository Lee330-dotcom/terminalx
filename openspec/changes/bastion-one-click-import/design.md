# 设计（design.md）

## D1 共享类型与 IPC

`src/shared/types.ts` 新增：

```ts
export type BastionImportKeyMode = 'existing' | 'generated'

export type BastionImportStage =
  | 'opening'
  | 'login-required'
  | 'logged-in'
  | 'exporting'
  | 'exported'
  | 'key-page'
  | 'key-select-file'
  | 'key-generating'
  | 'key-created'

export interface BastionImportProgress {
  stage: BastionImportStage
}

export interface BastionImportResult {
  ok: boolean
  cancelled?: boolean
  error?: string
  filePath?: string
  privateKeyPath?: string
  keyMode?: BastionImportKeyMode
}
```

- `ImportApplyRequest` 增加 `privateKeyFile?: string`（堡垒机模式，优先于 `password`）。
- `IpcChannels` 增加 `bastionImportStart: 'bastion-import:start'`、`evBastionImportProgress: 'ev:bastion-import:progress'`、`importDownloadTemplate: 'import:download-template'`。
- `RendererApi` 增加 `startBastionImport(): Promise<BastionImportResult>`、`onBastionImportProgress(cb): () => void` 与 `downloadImportTemplate(): Promise<string | null>`，preload 对应转发。

## D2 页面 DOM 助手（`src/main/import/bastionPage.ts`）

纯函数、无模块闭包，主进程通过 `fn.toString()` 拼进 `webContents.executeJavaScript`，单测可在 jsdom 中直接调用：

- `pageClickByText(text | texts, { exact = true, selector? })`：在可见且未禁用的候选中按规范化文本匹配；排序偏好匹配序号、可点击标签/指针光标、文本最短、DOM 更深，然后派发 `pointer*/mouse*/click` 事件。
- `pageHasText(texts, exact = false)`：可见节点文本匹配（用于错误/成功提示轮询）。
- `pageLoginState()`：可见登录表单元素（`#loginForm`、`#loginBtn`、`#inputUserName`、`#inputPassword`、`input[type=password]`）→ `login`；非堡垒机域名（如 `iama.haier.net` 统一身份认证）→ `login`；堡垒机域名下含顶部栏文案（账号设置/退出/工作台/个人账号/运维审计/访问记录/常用服务）→ `logged-in`；含统一身份认证/为了您的账号安全/验证您的身份/二次验证/动态口令/短信验证码/人脸/扫码登录等中间页文案 → `login`；空白 → `loading/unknown`。
- `pageShowHint(text)` / `pageHideHint()`：页面顶部注入/移除提示条 `#terminalx-bastion-hint`。
- `pageClickTopRightButton(indexFromRight = 2)`：取顶部区域（高度 ≤ min(130, max(80, 12% 视口高))、水平右半区）可见可点击元素，按右边缘降序、合并同一按钮嵌套节点，点击第 N 个（默认第二个）。
- `pageKeyPageState()`：根据文本/URL 判断是否在密钥管理页（密钥管理/密钥串/新增密钥/sshkey）；`hasKeys` 由 `ssh-` / `SHA256:` 材料（含可见 textarea/input 的值）、非空表格行（`table tbody tr` / `.el-table__row` / `.ant-table-row`）或密钥操作按钮（删除/禁用密钥串等）判定；`empty` 由暂无数据/暂无密钥等文案判定；`hasAddButton` 由新建/新增密钥/新建密钥/新增/增加密钥串按钮判定。
- `pageFillKeyForm(publicKey, title)`：在可见弹窗（或整页）内定位密钥串 textarea/input 与标题 input，使用原生 setter 赋值并派发 `input`/`change`/`blur`；已有标题不覆盖。
- `pageKeyFormState()`：是否存在可见的密钥串输入控件（判断弹窗是否关闭）。
- `pageClickDialogButton(labels)`：仅在可见弹窗容器内按文本精确匹配并点击可用按钮。

## D3 自动化宿主（`src/main/import/bastionImportHost.ts`）

`runBastionOneClick(parent, onProgress)`：

1. **单飞与窗口**：模块级 `activeRun` 防并发；创建 `BrowserWindow`（1180×820，父窗口可选、非模态，标题「堡垒机一键导入」，`partition: 'persist:terminalx-bastion'`，contextIsolation/sandbox 开启）。会话 `setCertificateVerifyProc` 仅接受 `pum.haier.net` 与 `10.132.0.70`，其余走默认校验。`setWindowOpenHandler` 同主机链接在主窗口内打开、外链走系统浏览器。
2. **加载**：加载 `https://pum.haier.net/shterm/`，等待 `did-finish-load`（忽略 `ERR_ABORTED`），30s 超时。
3. **登录**：每 700ms 轮询 `pageLoginState`；登录页、统一身份认证（非堡垒机域名）及含身份验证/验证码/人脸等文案的中间页均判为未登录，持续发 `login-required`、改窗口标题「堡垒机一键导入 - 请登录」并在页面顶部显示提示条；回到堡垒机域名并识别到已登录顶部栏文案后移除提示条并恢复标题，无固定超时（关闭窗口即取消）。
4. **导出**：登录后若路由停在非主页深链（如上次遗留的 `#/loginuser/sshkey`，`resourceaccess` 除外）先重置为 `#/`；发 `exporting`；提前挂 `will-download` 到临时目录 `terminalx-bastion-<ts>/<原文件名>`；优先找直接可见的「导出透传访问配置」，否则先点击「访问资产」（工作台默认页）再找；再等待点击 `root`（精确优先、包含兜底）后点击「导出透传访问配置」；6s 未触发下载则尝试点击弹窗确认按钮（确定/确认/导出/下载/是）；下载完成校验 `state === 'completed'`；若下载文件为 zip（首字节 `PK`），用 `zipExtract.readZipEntries` 解压并提取 `Xshell.csv`（大小写不敏感，兜底首个 `.csv`）写到同目录，缺失则报错；发 `exported`，后续导入使用提取出的 CSV 路径。
5. **密钥管理**：发 `key-page`；优先页面已有「账号设置」→「密钥管理」入口；否则依次点击右上角第 2、1、3、4 个按钮并在下拉中点击「账号设置」→「密钥管理」；仍失败则把 `location.hash` 设为 `#/loginuser/sshkey` 兜底；轮询 `pageKeyPageState` 直到识别到密钥材料/空态；列表加载前可能短暂显示「暂无数据」，空态需连续稳定约 2.5s 才认定无密钥，无密钥且有「新建」按钮时最多等 4s。
6. **已有密钥**：发 `key-select-file`，原生 `dialog.showOpenDialog`（标题「选择与堡垒机密钥对应的私钥文件」，默认 `~/.ssh`，显示隐藏文件）；取消视为取消流程；读取文件头 4KB 校验 `-----BEGIN [A-Z ]*PRIVATE KEY-----`。返回 `{ ok, filePath, privateKeyPath, keyMode: 'existing' }`。
7. **无密钥**：发 `key-generating`；点击「新建」（含新增密钥/新建密钥/新增/增加密钥串）→ `generateKeyPair({ hostHint: 'bastion', bits: 4096 })` → 6s 内重试填表（标题 `terminalx-bastion-<时间戳>`，密钥串填公钥）→ 弹窗内点击「增加」（含保存/确定/确认/新建密钥/创建/提交）→ 最长 12s 轮询：出现错误文案（密钥串格式错误/不能为空/参数不全/已存在相同/标识不允许为空/创建失败等）即失败；出现标题或成功文案（添加成功/新增成功/操作成功等）或弹窗关闭即成功；返回 `{ ok, filePath, privateKeyPath, keyMode: 'generated' }`。
8. **结束**：异常/成功都关闭窗口并清空 `activeRun`；`BastionCancelledError` 或窗口已被用户关闭返回 `{ ok: false, cancelled: true }`；其他错误返回 `{ ok: false, error }`。窗口关闭时触发全部等待器取消。

## D4 导入逻辑（`importService.ts`、`ipc.ts`）

- `toConnectionInputs(preview, groupId, password, privateKeyFile = null)`：`privateKeyFile` 非空时输出 `{ authType: 'privateKey', privateKeyFile }` 且不带密码；为空时保持原密码逻辑。
- `ipc.ts` `importApply` 读取 `req.privateKeyFile`（仅堡垒机模式）传入；新增 `bastion-import:start` handler，把进度广播到所有窗口（与现有事件通道一致），请求方窗口作为自动化窗口父窗口。

## D5 渲染层（`ImportDialog.vue` + `i18n.ts`）

- 堡垒机页签新增 `.import-oneclick` 行：主按钮「堡垒机一键导入」（运行时 loading）+ 提示文案；未运行时显示说明，运行时显示当前阶段（`import.oneClickStage.<stage>`）。
- 挂载时订阅 `onBastionImportProgress`，卸载时取消订阅；仅运行时更新阶段。
- 流程运行中禁用选择文件与确认导入；取消按钮与 `before-close` 在运行时提示「一键导入进行中，请等待完成或关闭堡垒机窗口」并阻止关闭。
- 成功：写入 `filePath`、`autoKeyFile`、`autoKeyMode`，清空密码，`loadPreview()`；提示「已导出，将使用所选私钥导入 / 已导出，将使用新生成的私钥导入」。
- 取消：提示「已取消一键导入」；失败：提示「一键导入失败：{err}」或通用失败文案；异常沿用 `app.opFailed`。
- 预览有可导入行时：存在 `autoKeyFile` 显示「登录私钥（所有连接统一使用）」只读路径与来源说明（已有密钥 / 已自动生成新密钥并上传公钥），隐藏密码输入；否则显示原密码输入。
- 确认导入：堡垒机模式有 `autoKeyFile` 时发送 `privateKeyFile`，不再发送密码；无 `autoKeyFile` 时发送 `password`。
- 手动选择文件、切换导入类型、重新打开对话框清除 `autoKeyFile`/`autoKeyMode`。
- 模板导入模式文件行显示「下载模板」按钮，调用主进程保存对话框写入 `TEMPLATE_CSV`（UTF-8 BOM + `name,host,port,username,remark` 表头），取消不提示，成功后提示「模板已保存」。
- 移除旧的堡垒机手动导出说明卡片，仅保留一键导入按钮与提示。

## D6 测试

- `src/main/import/zipExtract.ts`：纯 Node 实现的最小 zip 读取（EOCD/中央目录/local header，支持存储与 deflate 条目），无新增依赖；供一键导入从导出压缩包中取出 `Xshell.csv`。
- `src/main/import/__tests__/zipExtract.test.ts`：构造 zip 验证存储/deflate 条目解出、目录跳过与非法文件报错。
- `src/main/import/__tests__/importService.test.ts`：privateKeyFile 转换、带 BOM 模板表头解析。
- `src/main/import/__tests__/bastionPage.test.ts`：jsdom 验证文本点击（精确/包含/多候选/隐藏/禁用）、`pageHasText`、登录态、提示条、右上角按钮顺序、密钥页状态（空/已有材料/指纹）、表单填写与事件、弹窗按钮限定。
- `src/renderer/src/components/__tests__/ImportDialog.test.ts`：一键导入进度与已有密钥结果、生成密钥结果、取消、失败、手动密码流程、模板下载按钮。
- 门槛：`npm run typecheck`、`npm test` 全过，触碰文件 prettier + eslint。
