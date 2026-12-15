# 实施任务（tasks.md）

## 1. 共享层与设置

- [x] 1.1 `src/shared/types.ts`：新增 `BatchAiPlanStep` / `BatchAiStepResult` / `BatchAiHostResult` / `BatchAiHostMeta` / `BatchAiEvent` / `BatchAiStartRequest`、IPC 通道与 `RendererApi` 方法；`Settings.batchAiConcurrency`
- [x] 1.2 `settingsStore.ts`：默认并发 5（1–20），读取/更新/恢复归一化
- [x] 1.3 `preload/index.ts` 暴露 batch AI 方法与事件订阅

## 2. 主进程批量服务

- [x] 2.1 `prompts.ts`：`batchAiPlanPrompt`
- [x] 2.2 新增 `src/main/ai/batchAiService.ts`：`parseBatchPlan`、策略校验、计划确认（含高危二次确认）、并发池执行、取消、重试、CSV 构建
- [x] 2.3 `appContext.ts` 装配；`ipc.ts` start/approve/cancel/retry/export-csv 通道与 `ev:batch-ai` 广播

## 3. 渲染层

- [x] 3.1 新增 `BatchAiDialog.vue`：主机分组多选、任务输入、计划卡片（风险/判定/原因/高危勾选）、执行状态、结果对比表格、失败重试、导出 CSV、取消
- [x] 3.2 `ConnectionTree.vue` 常驻「批量 AI 运维」入口；`App.vue` 挂载对话框
- [x] 3.3 `SettingsPanel.vue` AI 分区新增批量运维并发设置
- [x] 3.4 `i18n.ts` 中英键对齐

## 4. 测试与验证

- [x] 4.1 `batchAiService.test.ts`：计划解析、策略拒绝、高危确认、并发上限（≥10 台）、失败隔离、重试、取消、CSV 转义/BOM/公式注入、allowlist 上下文
- [x] 4.2 设置归一化测试与 SettingsPanel fixture 同步
- [x] 4.3 `npm run typecheck` + `npx vitest run` 全绿；prettier 触碰文件
- [x] 4.4 `npx openspec validate batch-ai-ops --strict`
- [x] 4.5 `npm run dev` 用户预览确认
- [x] 4.6 提交并更新 `execution-log.md`
