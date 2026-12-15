# 命令风险策略自学习

## ADDED Requirements

### Requirement: 从审批历史学习 allowlist

系统 SHALL 从用户对 `confirm` 命令的批准结果沉淀 allowlist：可学习模式累计批准达到阈值（3 次）后自动启用，后续同类命令在 `auto` 模式下直接放行。

#### Scenario: 累计批准后自动放行

- **WHEN** 用户在 `auto` 模式下连续 3 次批准同一类可学习命令（如 `git push origin main`）
- **THEN** 系统生成并启用模式 `git push *`，后续匹配该模式的干净单条命令判定为 `auto`

#### Scenario: 未达阈值不生效

- **WHEN** 同一模式累计批准次数不足 3 次
- **THEN** 该学习条目保持禁用，命令仍需人工确认

#### Scenario: 用户拒绝后重置

- **WHEN** 用户拒绝一条匹配学习条目的命令
- **THEN** 该条目的批准计数重置为 0 并禁用，后续同类命令恢复人工确认

### Requirement: 高危命令永不自动放行

高危模式（`rm -rf`、`dd`、`:(){ :|:& };:`、`sudo/doas/su` 等）、结构不安全构造（重定向/管道/命令替换/子 shell/后台/多段）、敏感路径与解释器/提权/网络工具族 MUST NOT 被学习或手动加入 allowlist 自动放行；`ask` 模式与删除类强制确认不受 allowlist 影响。

#### Scenario: 高危命令命中规则仍确认

- **WHEN** 命令命中高危模式或属于禁止自动放行的命令族，即使 allowlist 中存在相近或手动规则
- **THEN** 判定保持 `confirm`（或 `reject`），风险为 `high`，不升级为 `auto`

#### Scenario: ask 模式不升级

- **WHEN** 审批模式为 `ask`
- **THEN** 即使命令匹配启用的 allowlist 规则，仍返回 `confirm`

#### Scenario: 手动添加非法模式被拒绝

- **WHEN** 用户尝试添加不符合 `exe *` / `exe verb *` 规范或属于禁止命令族的模式
- **THEN** 系统拒绝添加并提示

### Requirement: 策略上下文驱动

`commandPolicy.ts` SHALL 通过策略上下文（含用户 allowlist 配置）判定命令；AI 助手、SFTP AI 助理与 MCP 的 `exec_command` 均须传入当前 allowlist，并在批准/拒绝后写回学习结果。

#### Scenario: 三处执行入口共用策略上下文

- **WHEN** AI 助手、SFTP AI 助理或 MCP 判定命令
- **THEN** 均传入 `settings.commandAllowlist`，并传 `settings.commandApprovalMode`
- **AND** 学习记录写回失败不影响命令执行或拒绝流程

### Requirement: 学习规则透明可解释

命中 allowlist 的自动放行 SHALL 给出可解释原因，格式为「已学习放行：因为过去 N 次你批准了 X」（手动添加规则为「已手动放行：匹配规则 X」），并在 AI 工具卡片 / SFTP 步骤中展示；设置中可查看、启用/停用、删除、手动添加与清空规则。

#### Scenario: 自动放行展示原因

- **WHEN** 命令因学习规则被自动放行
- **THEN** 对应 AI 助手工具卡片或 SFTP 步骤展示包含过去批准次数与模式名的原因

#### Scenario: 设置中管理规则

- **WHEN** 用户打开 设置 → MCP → 自动放行规则
- **THEN** 可看到每条规则的来源与过去批准次数，并可开关、删除、手动添加或清空全部
