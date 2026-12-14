# mcp-key-custodian Specification

## Purpose

让用户以"密钥托管方"的姿态信任内置 MCP Server：凭据不经 MCP 外泄（既有约束），访问范围可由用户逐连接控制，每次命令执行有审计留痕，外部 Agent 的实时活动在应用内可见。

## ADDED Requirements

### Requirement: 按连接授权 MCP 访问

系统 SHALL 允许用户逐连接控制该主机是否对 MCP 开放；未开放的主机 MUST NOT 通过 MCP 被枚举或操作。

#### Scenario: 默认对已有连接保持开放

- **WHEN** 用户升级到包含本能力的版本
- **THEN** 既有连接的 `mcpAccess` 归一化为开放，原有 MCP 工作流不发生变化

#### Scenario: 关闭授权后主机对 MCP 不可见

- **WHEN** 用户在「设置 → MCP → 开放主机」中关闭某台连接
- **THEN** `list_connections` 的结果中不再出现该连接，`list_sessions` 不再列出该连接上的会话

#### Scenario: 未授权连接上的操作被拒绝

- **WHEN** 外部 Agent 对未开放连接调用 `exec_command`、`sftp_list`、`sftp_upload` 或 `sftp_download`
- **THEN** 系统返回结构化错误「该主机未对 MCP 开放」，MUST NOT 执行任何远端操作

#### Scenario: 读取未授权会话被拒绝

- **WHEN** 外部 Agent 对属于未开放连接的会话调用 `read_terminal`
- **THEN** 系统拒绝该调用并返回可读错误

### Requirement: MCP 执行审计

系统 SHALL 为每次 `exec_command` 尝试记录审计条目，包含调用方、主机、命令、时间、决议与结果摘要，并持久化到本地。

#### Scenario: 成功执行的审计

- **WHEN** Agent 经 MCP 执行一条命令并完成
- **THEN** 审计中新增一条记录，含时间戳、调用方（User-Agent）、连接名、命令、决议（自动放行或用户批准）、退出码、耗时与输出摘要

#### Scenario: 被拒绝的执行同样留痕

- **WHEN** 命令被策略拒绝、被用户拒绝、确认超时或连接未授权
- **THEN** 审计中新增一条决议为拒绝/拒绝执行来源的记录，MUST NOT 静默丢弃

#### Scenario: 审计容量有上限

- **WHEN** 审计记录超过 200 条
- **THEN** 最早的记录被裁剪，界面列表按时间倒序展示

#### Scenario: 审计不阻塞主链路

- **WHEN** 审计写入失败
- **THEN** 命令执行结果不受影响，错误仅记录到应用日志

### Requirement: Agent 实时活动网格

系统 SHALL 在应用内实时展示外部 Agent 的 MCP 执行活动：正在执行的主机、命令、调用方与输出流，并提供常驻可见的入口。

#### Scenario: 执行中实时可见

- **WHEN** Agent 经 MCP 开始执行一条命令
- **THEN** 标题栏「MCP 活动」入口的徽标计数增加；打开面板可见该任务的连接、命令、调用方与实时输出

#### Scenario: 输出流实时刷新

- **WHEN** 命令持续产生输出
- **THEN** 面板中的输出尾随实时刷新（节流合并），MUST NOT 造成界面卡顿

#### Scenario: 执行结束状态收敛

- **WHEN** 命令执行结束
- **THEN** 任务从「进行中」转入审计记录（退出码、耗时），徽标计数相应减少

#### Scenario: 服务未开启时的入口行为

- **WHEN** MCP 服务处于关闭状态且用户打开活动面板
- **THEN** 面板提示 MCP 服务未开启并引导前往设置，MUST NOT 报错或展示伪数据
