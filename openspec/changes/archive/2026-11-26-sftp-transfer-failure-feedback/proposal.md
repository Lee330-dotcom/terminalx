## Why

用户下载 `helink-pro.2026-11-26.73.log` / `.74.log` 两个约 100.1 MB 的日志文件时，界面只显示「失败 0 B」，**完全没有告诉用户为什么失败**。排查后发现两个问题叠在一起：

1. **硬编码的 100 MB 传输上限**（`src/main/ssh/sftpService.ts` 的 `MAX_TRANSFER_BYTES = 100 * 1024 * 1024`）在文件开始传输**之前**就把请求拒了，所以「已传输字节数」停在 0，看起来像网络问题，实际上是本地策略拦截。运维场景里拉 100MB~1GB 的日志包是常态，这个上限本身就过于保守，且不可调整。
2. **失败原因被挤掉了**。失败原因虽然写进了 `TransferDoneEvent.error`，但面板里 `.transfer-error` 是同一行 flex 里的最后一项、还带 `max-width: 160px` + 省略号，在真实宽度下几乎看不到内容；「下载记录」抽屉里更是完全没有展示错误字段。用户唯一能看到的就是一个「失败」标签和 `0 B`。

结果是：用户既不知道为什么失败，也不知道该改什么（是文件太大？是权限？是磁盘满？），只能反复重试。

## What Changes

- **传输上限改为可配置**：新增设置项「单文件传输上限」，默认 **1024 MB**（1 GB），可在设置面板调整（100 MB ~ 8192 MB）。主进程在传输前按当前设置校验，超限时失败原因写明「文件实际大小 / 当前上限 / 去哪里改」。
- **失败原因在传输面板可见**：失败条目的原因独占一行完整换行显示（不再单行省略截断），并保留 hover 全文提示。
- **失败时主动弹提示**：任一传输失败时立刻弹出 Toast，直接告知「哪个文件失败了、因为什么」，用户不用去盯进度条。
- **「下载记录」抽屉补齐失败原因**：失败记录展示错误文本，成功记录不显示冗余信息。
- **范围界定**：本变更**不**做断点续传、不做分片传输、不做传输队列并发化（当前仍是全局串行）、不改动 MCP 工具的返回结构。

## Capabilities

### New Capabilities
- `sftp-transfer-failure-feedback`: 传输失败必须对用户可见且可归因——传输上限可配置、失败原因在面板与记录中完整展示、失败时主动提示。

### Modified Capabilities
（无：现有 `openspec/specs/` 下没有传输上限或失败提示的既有能力，本变更只新增能力。）

## Impact

- **主进程**
  - 修改 `src/main/ssh/sftpService.ts`：传输上限从模块常量改为按设置读取；超限/失败原因文案更具体
  - 修改 `src/main/appContext.ts`：把设置读取能力注入 `SftpService`
  - 修改 `src/main/store/settingsStore.ts`、`src/shared/types.ts`：新增 `transferSizeLimitMB` 设置项与默认值
- **渲染层**
  - 修改 `src/renderer/src/stores/transfers.ts`：暴露最近一次失败信息，供界面主动提示
  - 修改 `src/renderer/src/components/SftpPanel.vue`：失败原因换行完整显示、失败 Toast、记录抽屉显示失败原因
  - 修改 `src/renderer/src/components/SettingsPanel.vue`：新增「单文件传输上限」设置项
  - 修改 `src/renderer/src/i18n.ts`：新增文案（中英）
- **测试**
  - 新增 `src/main/ssh/__tests__/sftpService.limit.test.ts`：上限判定与错误文案单测
  - 新增 `src/renderer/src/stores/__tests__/transfers.test.ts` 用例：失败原因透出
