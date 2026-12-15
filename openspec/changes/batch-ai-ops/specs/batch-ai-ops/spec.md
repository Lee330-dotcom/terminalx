# 多主机批量 AI 运维

## ADDED Requirements

### Requirement: 一句话任务生成可审批的执行计划

系统 SHALL 将用户在批量运维对话框中输入的一句话任务通过 AI 转换为统一执行计划（摘要 + 1~6 条单行命令），并在用户批准前不执行任何命令。

#### Scenario: 生成计划

- **WHEN** 用户选择至少一台主机并提交非空任务
- **THEN** 系统调用模型生成 JSON 计划，逐条经 `commandPolicy` 判定后广播 `plan` 事件，等待用户批准

#### Scenario: 策略拒绝的命令阻止计划

- **WHEN** 计划中存在被 `commandPolicy` 判定为 `reject` 的命令（如多行、引号不完整、超长）
- **THEN** 任务直接报错结束，不进入确认与执行阶段

#### Scenario: 用户放弃计划

- **WHEN** 用户在计划卡片点击放弃
- **THEN** 任务以取消状态结束，不执行任何命令

### Requirement: 高危命令需二次确认

包含 `risk === 'high'` 命令的计划 MUST 由用户二次确认后才可执行；仅勾选普通批准不足以放行。

#### Scenario: 高危计划二次确认

- **WHEN** 计划中任一命令风险为 `high`
- **THEN** 计划标记 `highRisk`，渲染层要求勾选风险确认，主进程在 `highRiskConfirmed !== true` 时拒绝放行

#### Scenario: 普通计划直接批准

- **WHEN** 计划不含高危命令
- **THEN** 用户点击批准并下发后立即开始执行

### Requirement: 可配置并发的并行执行与失败隔离

系统 SHALL 按 `Settings.batchAiConcurrency`（默认 5，范围 1–20）限制同时执行的主机数，跨主机并行下发命令；单台主机失败 MUST NOT 阻塞其他主机。

#### Scenario: 并发上限

- **WHEN** 用户选择 10 台以上主机且并发设为 N
- **THEN** 同时处于 `running` 状态的主机数不超过 N，全部主机最终都有结果

#### Scenario: 单台失败不阻塞

- **WHEN** 某台主机某步骤退出码非 0 或执行抛错
- **THEN** 该主机标记失败并停止后续步骤，其他主机继续执行并正常产出结果

#### Scenario: 取消任务

- **WHEN** 用户取消执行中的任务
- **THEN** 尚未完成的主机标记为 `cancelled`，任务以 `cancelled: true` 结束

### Requirement: 结果对比表格、失败重试与 CSV 导出

执行完成后系统 SHALL 展示以主机为行的结果对比表格，支持单独重试失败主机并导出 CSV。

#### Scenario: 单独重试失败主机

- **WHEN** 任务结束后用户对某台失败主机点击重试
- **THEN** 仅该主机重新执行计划步骤，其他主机结果不变，完成后广播新的结果

#### Scenario: 导出 CSV

- **WHEN** 用户点击导出 CSV
- **THEN** 主进程生成带 UTF-8 BOM、正确转义且防公式注入的 CSV，经保存对话框写入本地并返回路径

### Requirement: 策略上下文与执行通道安全

批量执行的所有命令 MUST 经 `evaluateCommand` 并传入当前 `commandApprovalMode` 与 `commandAllowlist`；执行 MUST 仅使用独立 exec 通道，禁止向终端会话注入命令。

#### Scenario: 学习规则上下文生效

- **WHEN** 命令命中已启用的 allowlist 规则且审批档为 `auto`
- **THEN** 计划步骤判定为 `auto` 并附带可解释原因

#### Scenario: 不注入终端

- **WHEN** 批量服务执行任何命令
- **THEN** 仅调用连接管理器的 `exec` 独立通道，不向会话终端写入或注入输入
