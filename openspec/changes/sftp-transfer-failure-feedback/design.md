## 设计说明（design.md）

## 目标

让每一次传输失败都**可归因、可解释、可行动**：失败时用户立刻知道是哪个文件、因为什么原因失败；传输大小上限从写死常量变成用户可调的设置。

## 上限来源

`MAX_TRANSFER_BYTES` 常量删除，改为运行时从设置读取：

- 新增设置项 `transferSizeLimitMB`（单位 MB），默认 `1024`，取值范围 100 ~ 8192。
- `SettingsStore.get()` 的默认值合并逻辑天然覆盖老配置文件，**无需迁移代码**。
- `SftpService` 构造函数新增可选参数 `limitProvider: () => Promise<number>`，返回**字节数上限**；未传入时回落到内置默认值（1024 MB），保证既有单测与 MCP 调用路径不受影响。
- `appContext.ts` 注入：`async () => (await this.settings.get()).transferSizeLimitMB * 1024 * 1024`。

选择「构造函数注入函数」而不是「直接依赖 SettingsStore」，是为了让 `SftpService` 不反向依赖 store 层，同时便于单测用假 provider 精确构造边界值。

## 超限与失败原因

传输开始前的校验点保持原位（上传 `statSync` 后、下载 `sftp.stat` 后），但错误文案改为携带可行动信息：

```
文件 100.1 MB 超过传输上限 1024 MB，可在「设置 → 通用」中调整上限
```

文案是主进程产出的纯文本，沿用既有做法（传输完成/取消等消息也是主进程中文文案）。i18n 只覆盖渲染层自己拼装的提示语（Toast 模板），不翻译主进程回传的原始原因。

其他失败沿用底层错误消息（权限、连接中断、磁盘满等），但渲染层保证**完整可见**而不是被裁掉。

## 渲染层可见性

### 传输条目

当前结构是单行 flex：名称 / 进度或状态 / 大小 / 错误文本 / 按钮，错误文本 `max-width: 160px` + `text-overflow: ellipsis`，在真实面板宽度下几乎不可读。

改法：`.transfer-item` 允许换行，错误文本改为 `flex-basis: 100%` 独占一行、`white-space: normal` 完整换行，同时保留 `title` 属性做全文 hover 提示。

### 失败 Toast

`transfers` store 新增 `lastFailure: { id, name, error } | null` 与 `clearLastFailure()`。收到 `done` 且 `ok === false` 且原因不是「已取消」时写入。`SftpPanel.vue` 用 `watch` 监听它，弹出 `ElMessage.error`，然后清空。

放在 store 而不是组件内部监听原始事件的理由：store 已经是最早拿到 `done` 事件的地方，失败原因在那里已经归一化（`item.error`），不必在组件里再维护一份「哪些失败已经提示过」的去重逻辑——`lastFailure` 本身就是去重后的最新一条。

### 记录抽屉

`TransferRecord` 已有 `error` 字段（主进程 `recordFinish` 已写入），只是抽屉没渲染。补一行 `.record-error`，仅在 `rec.error` 存在时显示。

## 设置项位置

放在设置面板新增的「文件传输」分组下，与主机指纹、快捷命令等并列；标签「单文件传输上限」，副标题说明「超出该大小的文件会被拒绝传输，默认为 1024 MB」。用 `el-input-number` 绑定本地 ref，`change` 时落盘。

## 测试

- 主进程：`sftpService.limit.test.ts` 用假 provider 构造上限，验证「等于上限允许」「超过上限拒绝且文案含实际大小与上限」「未配置 provider 时使用默认上限」。
- 渲染层：`transfers.test.ts` 增加用例，验证失败时 `lastFailure` 被写入且含文件名与原因；成功/取消不写入。
