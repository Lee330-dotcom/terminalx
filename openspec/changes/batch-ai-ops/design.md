# 设计（design.md）

## D1 共享类型与设置

```ts
export interface BatchAiPlanStep {
  command: string
  purpose: string
  verdict: 'auto' | 'confirm' | 'reject'
  risk: CommandRiskLevel
  reason: string
  requiresApproval: boolean
}

export interface BatchAiStepResult {
  command: string
  purpose: string
  status: 'ok' | 'failed' | 'skipped'
  exitCode: number | null
  durationMs: number
  output: string
  error?: string
}

export type BatchAiHostStatus = 'pending' | 'running' | 'ok' | 'failed' | 'cancelled'

export interface BatchAiHostResult {
  connectionId: string
  name: string
  address: string
  status: BatchAiHostStatus
  durationMs: number
  error?: string
  steps: BatchAiStepResult[]
}

export type BatchAiEvent =
  | {
      type: 'plan'
      requestId: string
      summary: string
      steps: BatchAiPlanStep[]
      hosts: BatchAiHostMeta[]
      concurrency: number
      highRisk: boolean
    }
  | { type: 'host'; requestId: string; host: BatchAiHostResult }
  | { type: 'done'; requestId: string; hosts: BatchAiHostResult[]; error?: string; cancelled?: boolean }

export interface BatchAiStartRequest {
  requestId: string
  connectionIds: string[]
  text: string
}
```

- `Settings.batchAiConcurrency`：默认 `5`，范围 `1–20`，读写/恢复经 `normalizeBatchAiConcurrency` 钳制。
- IPC：`batch-ai:start`（invoke）、`batch-ai:approve`（invoke，返回 `{ ok, error? }`）、`batch-ai:cancel`（send）、`batch-ai:retry`（invoke）、`batch-ai:export-csv`（invoke，返回 `{ path } | null`）、`ev:batch-ai` 广播。

## D2 计划生成与策略校验

- `parseBatchPlan(raw)`：与 SFTP `parsePlan` 同套路（优先 ```json 围栏，容忍外围文字）；要求 `summary` 非空、步骤 1~`BATCH_AI_MAX_STEPS(6)`、每条 `command` 单行非空（长度 ≤ 500）。
- 计划提示词 `batchAiPlanPrompt`：强调单行非交互命令（禁用 vim/top/tail -f/sudo 等），不输出密钥。
- 校验阶段对每条命令执行 `evaluateCommand(command, mode, { allowlist })`：
  - `reject` → 整体失败并回报原因（不进入计划确认）；
  - 保留 `verdict / risk / reason`，`requiresApproval = verdict === 'confirm'`；
  - `highRisk = steps.some(s => s.risk === 'high')`。
- 审批：计划始终需用户批准；`highRisk` 计划还需 `highRiskConfirmed === true`，主进程校验缺失则返回 `{ ok: false, error }` 并保持等待，不执行。

## D3 并发执行、取消与重试

- `start` 校验：任务非空、至少一台主机、主机存在；`resolveModelConfig` 校验模型配置；快照 `commandApprovalMode / commandAllowlist / batchAiConcurrency`。
- 运行状态 `RunState`：`phase: planning | plan | running | done`、`controller/abort`、`pendingApprove`、`results`、`doneEmitted`。
- 并发池：`worker 数 = min(concurrency, hosts.length)`，共享索引；每台主机内按步骤顺序调用 `exec(connectionId, command, AGENT_EXEC_TIMEOUT_MS)`；退出码非 0 或抛错即停止该主机，标记 `failed` 并写入 step 的 `output/error`；成功则 `ok`。单台失败不影响其他 worker。
- 取消：`abort = { kind: 'cancel' }`；等待审批时立即结束；执行中在步骤/主机边界检查并标记 `cancelled`，最终 `done(cancelled: true)`。
- 重试：仅在任务结束（`done`）后允许；仅针对 `failed/cancelled/pending` 主机，重置该主机记录并重新走并发池；最终按原始主机顺序广播 `done`。
- 主进程在 `done` 后保留 run（供导出/重试）；下一次 `start` 清理已结束的旧 run。

## D4 CSV 导出

`buildBatchCsv(hosts, steps)`：
- 首行 UTF-8 BOM `\uFEFF`；CRLF 换行；
- 表头：`主机, 地址, 状态, 耗时(ms), 错误` + 每步 `步骤N(command) 状态/退出码/输出`；
- 单元格转义：含 `"`/`,`/`\n`/`\r` 时加引号并双写引号；以 `= + - @` 开头时前置 `'` 防公式注入。
- IPC `batch-ai:export-csv` 用 `dialog.showSaveDialog` 写 `batch-ai-<stamp>.csv`。

## D5 渲染层

- `ConnectionTree` 底部常驻「批量 AI 运维」按钮 → 打开 `BatchAiDialog`（`v-model:visible`）。
- `BatchAiDialog` 状态机：`select → planning → plan → executing → done`；事件订阅 `onBatchAiEvent`，按 `requestId` 过滤。
- 主机选择：连接按分组列出示复选框，分组行支持全选/取消该组；顶部全选/清空与已选数量。
- 计划卡片：摘要 + 目标/并发信息 + 步骤列表（序号、命令 code、用途、风险徽标、判定、reason）；`highRisk` 时展示警示与勾选框，未勾选禁止批准；放弃按钮发送 `approve(..., false, false)`。
- 执行与结果：每台主机一行，状态徽标 + 耗时；完成后展示结果对比表格（主机/状态/耗时/每步状态与输出摘要展开），失败主机行提供「重试」，底部「重试失败主机」「导出 CSV」；执行中提供取消。
- 关闭对话框时若有在途任务则取消。
- 设置 → AI 新增「批量运维」分组，`el-input-number` 绑定 `batchAiConcurrency`（1–20），`change` 时 `save({ batchAiConcurrency })`。

## D6 兼容与测试

- 旧设置文件缺 `batchAiConcurrency` 回落默认 5；`SettingsPanel.test`、其他设置 fixture 补字段（`Settings` 类型必填）。
- 单测覆盖计划解析、策略 reject、高危二次确认、并发上限、单台失败隔离、重试、取消、CSV（BOM/转义/公式注入）、allowlist 学习放行上下文与设置归一化。
