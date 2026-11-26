# 实施任务（tasks.md）

## 1. 主进程：可配置传输上限

- [x] 1.1 修改 `src/shared/types.ts`：`Settings` 新增 `transferSizeLimitMB`（默认 1024）
- [x] 1.2 修改 `src/main/store/settingsStore.ts`：默认值与范围收敛（100 ~ 8192）
- [x] 1.3 修改 `src/main/ssh/sftpService.ts`：删除 `MAX_TRANSFER_BYTES` 常量，改为 `limitProvider` 注入；超限文案含实际大小与上限
- [x] 1.4 修改 `src/main/appContext.ts`：向 `SftpService` 注入设置读取
- [x] 1.5 新增 `src/main/ssh/__tests__/sftpService.limit.test.ts`：上限判定与文案单测

## 2. 渲染层：失败原因可见

- [x] 2.1 修改 `src/renderer/src/stores/transfers.ts`：新增 `lastFailure` 与 `clearLastFailure`
- [x] 2.2 修改 `src/renderer/src/components/SftpPanel.vue`：失败原因独占一行完整显示、失败 Toast、记录抽屉显示失败原因
- [x] 2.3 修改 `src/renderer/src/components/SettingsPanel.vue`：新增「单文件传输上限」设置项
- [x] 2.4 修改 `src/renderer/src/i18n.ts`：新增文案（中英）
- [x] 2.5 补充 `src/renderer/src/stores/__tests__/transfers.test.ts`：失败原因透出用例

## 3. 验证与收尾

- [x] 3.1 `npm run typecheck` 通过
- [x] 3.2 `npm run test` 通过（含新增单测）
- [x] 3.3 `npm run test:e2e` 通过
- [x] 3.4 `npm run dev` 供用户预览：下载超限文件看到明确原因与 Toast
- [x] 3.5 `openspec validate sftp-transfer-failure-feedback --strict` 通过
