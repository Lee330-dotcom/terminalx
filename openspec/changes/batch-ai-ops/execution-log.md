# 执行日志（execution-log.md）

## 2026-12-15

- 创建 change `batch-ai-ops`（proposal / design / tasks / specs），`openspec validate --strict` 通过。
- 实现：
  - 共享层：`src/shared/types.ts` 新增 `Settings.batchAiConcurrency`、`BatchAiHostMeta` / `BatchAiPlanStep` / `BatchAiStartRequest` / `BatchAiStepResult` / `BatchAiHostResult` / `BatchAiEvent`，`IpcChannels` 新增 `batch-ai:start|approve|cancel|retry|export-csv` 与 `ev:batch-ai`，`RendererApi` 同步暴露；`src/preload/index.ts` 暴露 batch AI 方法与事件订阅。
  - 设置存储 `settingsStore.ts`：新增 `batchAiConcurrency` 默认 5、范围 1–20（`normalizeBatchAiConcurrency`），读取/更新/恢复归一化，旧配置缺字段补默认。
  - 主进程：`src/main/ai/prompts.ts` 新增 `batchAiPlanPrompt`（无工具输出 ```json 围栏 `{summary,steps:[{command,purpose}]}`，约束单行非交互命令 ≤6 步）；新增 `src/main/ai/batchAiService.ts`——`parseBatchPlan`（步数/单行/长度校验）、`evaluateBatchPlan`（逐条 `evaluateCommand(command, mode, { allowlist })`，任一 reject 整体阻止并带高危标记）、`BatchAiService`：
    - `start` 校验输入、解析模型配置与连接，清理其他已完成 run；`runPlan` 流式请求模型 → 解析 → 策略判定 → 广播 `plan` → 等待批准；未批准以 `cancelled` 结束且不执行。
    - `approve` 防御性校验：高危计划在 `highRiskConfirmed !== true` 时拒绝放行。
    - `executeHosts` 并发池（`min(concurrency, hosts.length)`），单台主机内步骤顺序执行，非零退出码/异常即失败停止，不影响其他主机；`cancel` 立即广播 `cancelled` 汇总并忽略迟到结果（`doneEmitted` 守卫）；`retry` 仅对结束后失败/取消/待执行主机重跑；`buildCsv` 走 `buildBatchCsv`（UTF-8 BOM、CRLF、引号转义、`= + - @` 前置 `'` 防公式注入）。
    - 执行仅调用 `ConnectionManager.exec` 独立通道，禁止向终端会话注入。
  - 主进程装配：`appContext.ts` 构造 `BatchAiService` 并广播 `ev:batch-ai`；`ipc.ts` 新增 start/approve/cancel/retry/export-csv 通道（导出经保存对话框写本地文件）。
  - 渲染层：新增 `BatchAiDialog.vue`（主机分组多选、一句话任务、计划卡片含风险/判定/原因/高危勾选、执行状态与取消、结果对比表格、步骤输出展开、失败主机单独重试、导出 CSV）；`ConnectionTree.vue` 底部常驻「批量 AI 运维」入口；`App.vue` 挂载对话框；`SettingsPanel.vue` AI 分区新增批量运维并发设置；`i18n.ts` 中英键对齐。
- 验证：
  - `npm run typecheck` 通过（node + web）。
  - `npx vitest run`：58 文件 / 604 用例全部通过（新增 `src/main/ai/__tests__/batchAiService.test.ts` 20 例：计划解析、策略拒绝、高危二次确认、放弃计划、12 台并发上限、失败隔离、取消与迟到结果、重试、CSV 转义/BOM/公式注入、allowlist 学习上下文、输入与配置校验、HTTP 错误；`settingsStore.test.ts` 新增批量并发归一化 3 例；`SettingsPanel.test.ts` fixture 同步）。
  - `npx openspec validate batch-ai-ops --strict` 通过；触碰文件 prettier 格式化完成。
- 用户预览确认通过（2026-12-15）。
