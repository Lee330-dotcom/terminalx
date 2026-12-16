# 实施任务（tasks.md）

## 1. 共享类型与 IPC

- [x] 1.1 `src/shared/types.ts`：新增 `BastionImportKeyMode` / `BastionImportStage` / `BastionImportProgress` / `BastionImportResult`，`ImportApplyRequest` 增加 `privateKeyFile?`，`IpcChannels` 增加 `bastionImportStart` 与 `evBastionImportProgress`，`RendererApi` 增加 `startBastionImport` / `onBastionImportProgress`
- [x] 1.2 `src/preload/index.ts`：暴露两个新方法并转发进度事件

## 2. 导入服务与页面助手

- [x] 2.1 `toConnectionInputs` 支持 `privateKeyFile` 参数，全部连接切换为私钥认证
- [x] 2.2 新增 `src/main/import/bastionPage.ts`：自包含 DOM 助手（文本点击、文本检测、登录态、提示条、右上角按钮、密钥页状态、表单填写、弹窗按钮）

## 3. 自动化宿主与 IPC

- [x] 3.1 新增 `src/main/import/bastionImportHost.ts`：浏览器窗口 + 持久分区 + 证书白名单、等待登录、导出下载捕获、密钥管理导航（菜单 + 路由兜底）、已有密钥选文件、无密钥生成并上传、取消/错误处理
- [x] 3.2 `src/main/ipc.ts`：`importApply` 传入 `privateKeyFile`；注册 `bastion-import:start` 并广播进度事件

## 4. 渲染层

- [x] 4.1 `ImportDialog.vue`：新增「堡垒机一键导入」按钮、阶段提示、运行中防关闭
- [x] 4.2 `ImportDialog.vue`：成功回填 CSV 与私钥、隐藏密码并展示私钥来源；确认导入携带 `privateKeyFile`
- [x] 4.3 `ImportDialog.vue`：手动选文件/切换类型/重开弹窗重置私钥状态
- [x] 4.4 `i18n.ts`：一键导入按钮、阶段、结果、私钥提示等中英键对齐；更新手动导入说明
- [x] 4.5 `ImportDialog.vue` + IPC：模板导入页签新增「下载模板」，保存带 UTF-8 BOM 的标准表头 CSV 模板
- [x] 4.6 `ImportDialog.vue`：移除已过时的堡垒机手动导出说明卡片

## 5. 测试与验证

- [x] 5.1 `importService.test.ts`：私钥模式转换与带 BOM 模板解析
- [x] 5.2 `bastionPage.test.ts`：DOM 助手 jsdom 单测
- [x] 5.3 `ImportDialog.test.ts`：一键导入进度/成功/取消/失败/私钥两种来源、手动密码路径与模板下载
- [x] 5.4 `npm run typecheck`、`npm test` 全过；触碰文件 `prettier --write`
- [x] 5.5 启动 `npm run dev` 供用户预览确认（已验证登录/导出解压/密钥管理/已有密钥选择与无密钥生成流程）
