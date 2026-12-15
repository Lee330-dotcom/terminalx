# 提案（proposal.md）

## 背景

B6「多主机批量 AI 运维」要求：多选主机（或按分组）→ 输入一句话任务 → AI 生成执行计划 → 用户审批 → 并行下发（并发数可配）→ 汇总各主机结果为对比表格，失败主机可单独重试。

验收：
- 至少 10 台主机并发执行稳定，并发上限可配置；
- 单台主机失败不阻塞其他主机；
- 结果对比表格支持导出 CSV。

## 变更范围

1. **主进程批量服务（新增 `src/main/ai/batchAiService.ts`）**
   - `parseBatchPlan`：解析模型输出的 JSON 计划（`summary` + 1~6 条 `{ command, purpose }`）。
   - 计划生成后逐条经 `evaluateCommand(command, mode, { allowlist })` 校验：`reject` 直接判定计划不可执行；记录每条命令的 `verdict / risk / reason` 供审批展示；存在 `risk === 'high'` 时计划标记 `highRisk`。
   - 审批：`approve(requestId, approved, highRiskConfirmed)`；高危计划必须二次确认，否则主进程拒绝放行（防止渲染层绕过）。
   - 并发池执行：并发数取 `Settings.batchAiConcurrency`（默认 5，范围 1–20）；单台主机内按步骤顺序执行，遇非零退出码/异常即停止该主机并标记失败；其他主机继续；支持取消。
   - 失败/取消主机单独重试（`retry`），保留既有成功主机结果。
   - 结果 CSV 导出：`buildBatchCsv` 生成带 UTF-8 BOM 的 CSV，正确转义引号/逗号/换行，防公式注入；主进程经保存对话框写文件。
2. **共享层与 IPC**
   - `Settings.batchAiConcurrency` 及归一化（`settingsStore`）。
   - `BatchAiPlanStep`、`BatchAiHostResult`、`BatchAiEvent`、`BatchAiStartRequest` 等类型；IPC 通道 `batch-ai:start/approve/cancel/retry/export-csv` 与 `ev:batch-ai`；preload 暴露对应方法与事件订阅。
3. **渲染层**
   - 连接树新增「批量 AI 运维」入口按钮，打开 `BatchAiDialog`。
   - `BatchAiDialog.vue`：
     - 主机选择（按分组勾选、全选/清空），展示已选数量；
     - 一句话任务输入 → 生成计划；
     - 计划卡片：摘要、目标主机数、并发数、每条命令的风险等级/判定/可解释原因；含高危命令时需勾选二次确认才可「批准并下发」；
     - 并发执行进度：每台主机一行状态（待执行/执行中/成功/失败/已取消）；
     - 结果对比表格：主机为行、每步命令状态/退出码/输出摘要可展开；失败主机单独重试、重试全部失败主机、导出 CSV、取消任务。
   - 设置 → AI 新增「批量运维」分组：并发主机数配置（持久化，1–20）。
   - 中英 i18n 对齐。
4. **测试**
   - `batchAiService.test.ts`：计划解析、策略拒绝阻止计划、高危二次确认、并发上限（≥10 台不超上限）、单台失败不阻塞、重试成功主机与失败主机、取消、CSV 转义/BOM/公式注入、策略 allowlist 上下文。
   - `settingsStore` 归一化用例；同步设置面板测试 fixture。

## 安全边界

- 所有批量命令必须经过 `commandPolicy`（`evaluateCommand` 传入 `commandApprovalMode` 与 `commandAllowlist`）；`reject` 命令使计划整体不可执行。
- 高危命令（`rm -rf`、`dd`、fork bomb、`sudo` 等）与结构非法命令永不静默放行；含高危命令的计划必须二次确认，且主进程校验 `highRiskConfirmed`。
- 批量执行只使用独立 exec 通道（`ConnectionManager.exec`），不向任何终端会话注入命令。
- 命令与结果不包含凭据；CSV 输出防公式注入。

## 影响

- 主进程：新增 `src/main/ai/batchAiService.ts`；`appContext.ts`、`ipc.ts`、`store/settingsStore.ts`、`ai/prompts.ts`。
- 共享层：`src/shared/types.ts`、`src/preload/index.ts`。
- 渲染层：新增 `BatchAiDialog.vue`；`ConnectionTree.vue`、`App.vue`、`SettingsPanel.vue`、`i18n.ts`。
- 测试：新增 `batchAiService.test.ts`；更新 SettingsPanel fixture 与设置测试。
