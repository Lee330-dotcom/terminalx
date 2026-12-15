# 外部 MCP 客户端（AI 助手）

## ADDED Requirements

### Requirement: 可配置并管理外部 MCP Server

系统 SHALL 允许用户在设置面板配置最多 20 个外部 MCP Server，支持 stdio 与 Streamable HTTP 两种传输方式，并可启用/禁用、编辑、删除与测试连接。

#### Scenario: 配置 stdio 服务

- **WHEN** 用户填写名称、启动命令、参数/工作目录并保存
- **THEN** 系统将其保存到 `Settings.mcpClientServers`（不含任何密钥值），并生成唯一 id

#### Scenario: 配置 HTTP 服务

- **WHEN** 用户选择 HTTP 并填写合法 http/https URL 与请求头并保存
- **THEN** 系统保存配置，仅记录请求头键名到设置，请求头值写入凭据库

#### Scenario: 校验与上限

- **WHEN** 名称为空、名称重复、stdio 缺少命令、URL 非法或包含用户名密码、密钥键名非法、超过 20 个服务
- **THEN** 保存被拒绝并返回可读错误，原配置不受影响

#### Scenario: 测试连接

- **WHEN** 用户对一个外部 MCP 服务或表单配置点击测试
- **THEN** 系统创建临时连接调用 `tools/list`，返回工具列表与耗时或错误，并关闭临时连接

#### Scenario: 删除服务

- **WHEN** 用户删除一个外部 MCP 服务
- **THEN** 系统从设置移除配置、删除其凭据库条目并关闭对应连接

### Requirement: 外部 MCP 密钥只存凭据库

外部 MCP Server 的环境变量值与请求头值 MUST 只保存在 `CredentialVault` 中，MUST NOT 出现在 `settings.json`、IPC 列表返回值、事件或审计摘要中。

#### Scenario: 列表不回显密钥值

- **WHEN** 渲染层读取外部 MCP 服务列表或导出设置
- **THEN** 仅返回 `envKeys` 与 `headerKeys` 键名，不含任何密钥值

#### Scenario: 编辑时保留与替换密钥

- **WHEN** 用户编辑已有服务且未填写某已有键的新值，或填写新值/移除键
- **THEN** 未填写的键保持原值，填写的新值覆盖旧值，移除的键从凭据库删除；全部移除后凭据条目被删除

### Requirement: AI 工具列表动态合并外部 MCP 工具

系统 SHALL 在每次模型请求前拉取已启用外部 MCP Server 的工具列表，与内置 `execute_command` 工具合并提供给模型；单个服务连接失败 MUST NOT 影响其他服务与内置工具。

#### Scenario: 三个及以上服务合并

- **WHEN** 启用 3 个外部 MCP Server 并开始对话
- **THEN** 模型请求的 `tools` 列表包含 `execute_command` 及三个服务的全部工具，工具名带 `mcp__<serverId>__` 命名空间且满足 64 字符与冲突约束

#### Scenario: 单服务失败隔离

- **WHEN** 某个外部 MCP Server 无法连接或启动失败
- **THEN** 该服务状态标记为 error 并记录原因，其他服务工具与内置工具仍正常合并，对话继续

#### Scenario: 工具 schema 归一化

- **WHEN** 外部服务返回带 `inputSchema` 的工具定义
- **THEN** 系统将其转换为 OpenAI 工具 schema 传给模型，非法或超大的 schema 退化为空对象 schema

### Requirement: 外部工具调用受审批闸门管控

所有外部 MCP 工具调用 MUST 在用户明确批准后才执行，不受 `commandApprovalMode`（自动/询问/完全）影响；审批挂起期间 MUST 支持取消会话、断连中止且不执行工具。

#### Scenario: 一律需审批

- **WHEN** 模型调用任一外部 MCP 工具（即使命令审批模式为自动或完全）
- **THEN** 系统广播 `tool-call` 事件（`toolKind: 'mcp'`、服务名、工具名、参数 JSON）并挂起等待用户批准，批准前不调用外部工具

#### Scenario: 用户拒绝

- **WHEN** 用户在对话中拒绝一次外部工具调用
- **THEN** 系统不调用外部工具，发送 `tool-result { rejected: true }`，回填拒绝信息给模型并要求不要重复提交

#### Scenario: 批准后执行与错误回填

- **WHEN** 用户批准外部工具调用
- **THEN** 系统经独立 MCP 客户端调用该工具，结果（超过 50KB 截断）或错误作为 tool 消息回填，不中断对话；工具返回 `isError` 时在界面标注错误

#### Scenario: 审批期间取消

- **WHEN** 外部工具等待审批时用户取消会话或会话断开
- **THEN** 任务立即结束且不调用外部工具

### Requirement: 外部工具调用审计留痕

每次外部 MCP 工具调用尝试 MUST 写入审计记录（服务、工具、脱敏参数、决议、结果、耗时、摘要），审计记录落盘且可在应用内查看与清空。

#### Scenario: 记录批准与拒绝

- **WHEN** 外部工具调用被批准或拒绝（含参数非法、调用失败）
- **THEN** 审计存储追加一条记录，`decision` 为 `approved` 或 `rejected`，参数中的敏感键脱敏，结果摘要截断

#### Scenario: 查看与清空审计

- **WHEN** 用户打开 MCP 活动面板或调用审计接口
- **THEN** 可看到按时间倒序的外部工具调用审计，并可一键清空；清空不影响内置 MCP 审计

#### Scenario: 审计落盘异常不影响调用

- **WHEN** 审计文件写入失败
- **THEN** 工具调用流程继续，不向模型抛出审计写入错误

### Requirement: 对话界面展示外部工具调用

对话时间线 SHALL 为外部工具调用展示独立卡片，包含 MCP 标识、服务与工具名、参数、审批按钮、结果/错误与截断提示，并随对话历史持久化与回放。

#### Scenario: 渲染与持久化

- **WHEN** 一次外部工具调用完成并保存对话历史
- **THEN** 时间线显示 MCP 工具卡片与调用结果；重新加载该历史对话仍能完整回放服务、工具、参数与结果
