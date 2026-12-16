# MCP 连接信息分享与 Agent 工具集成（mcp-agent-integration）

## ADDED Requirements

### Requirement: 一键复制完整 MCP 配置

系统 SHALL 在 MCP 基础配置中提供一键复制完整配置的入口，复制内容 MUST 为标准 `mcpServers` JSON，包含当前服务地址与 Bearer 鉴权请求头；原有 URL 与 token 单独复制入口 MUST 保留。

#### Scenario: 复制完整配置 JSON

- **WHEN** 用户在 MCP 基础配置中点击「复制 JSON」
- **THEN** 剪贴板内容为 `{ "mcpServers": { "terminalx": { "type": "http", "url": "http://127.0.0.1:<port>/mcp", "headers": { "Authorization": "Bearer <token>" } } } }`，其中端口与 token 为当前设置值
- **THEN** 界面提示配置已复制

#### Scenario: 复制失败提示

- **WHEN** 剪贴板写入失败
- **THEN** 界面提示复制失败，不显示成功提示

#### Scenario: 单独复制入口保留

- **WHEN** 用户点击服务地址或 token 行的「复制」按钮
- **THEN** 仍分别复制地址 URL 与 token 原文

### Requirement: 检测并展示已安装的 Agent 工具

系统 SHALL 检测本机已安装且支持一键添加的 Agent 工具，并 MUST 仅在「添加到 Agent 工具」区域展示已检测到的工具按钮；每个工具 MUST 按固定方式执行添加（deeplink 唤起或写入本地配置文件）。

#### Scenario: 仅展示已安装工具

- **WHEN** 用户进入 MCP 设置分区
- **THEN** 系统通过协议注册或配置目录/文件存在性检测工具，只渲染已安装工具（Qoder、Cursor、VS Code、Trae CN、Claude Code、Codex、WorkBuddy、Gemini CLI、Antigravity、Windsurf）的按钮
- **WHEN** 本机未安装 Cursor
- **THEN** 不显示 Cursor 按钮

#### Scenario: 自动扫描本机配置与协议

- **WHEN** 系统检测工具
- **THEN** Qoder、WorkBuddy、Windsurf 同时接受协议注册与用户目录存在性作为依据；Cursor、VS Code 接受协议注册或配置目录；Claude Code、Codex、Trae CN 接受配置目录或主配置文件；Gemini CLI 依据 `~/.gemini/settings.json` 存在；Antigravity 依据 `~/.gemini/config/mcp_config.json` 或 `~/.gemini/antigravity` 存在

#### Scenario: Qoder 使用 deeplink 导入

- **WHEN** 用户点击 Qoder 按钮
- **THEN** 主进程使用 `qoder-cn://`（或检测到国际版时的 `qoder://`）打开 `aicoding.aicoding-deeplink/mcp/add` deeplink，查询参数必须且仅包含 `name=terminalx` 与 `config=<base64(JSON entry)>`，base64 经 percent-encode 且原始查询串不含 `+`
- **THEN** 唤起成功提示用户在应用内确认，失败提示错误

#### Scenario: Cursor 与 VS Code 使用 deeplink 导入

- **WHEN** 用户点击 Cursor 按钮
- **THEN** 打开 `cursor://anysphere.cursor-deeplink/mcp/install?name=terminalx&config=<base64(JSON { url, headers })>`（percent-encode）
- **WHEN** 用户点击 VS Code 按钮
- **THEN** 打开 `vscode:mcp/install?<encodeURIComponent(JSON { name, type: 'http', url, headers }))>`

#### Scenario: 非白名单工具 id 被拒绝

- **WHEN** 渲染层传入非白名单工具 id
- **THEN** 主进程拒绝执行并返回错误，不打开外部协议、不写任何文件

### Requirement: 文件类工具确认后合并写入

对 Claude Code、Codex、WorkBuddy、Trae CN、Gemini CLI、Antigravity、Windsurf，系统 MUST 在写入前向用户展示确认框（目标文件路径、将写入的配置片段），用户确认后 MUST 以合并方式写入，保留文件中其他已有配置；解析失败时 MUST NOT 覆盖原文件。

#### Scenario: 确认框展示预览信息

- **WHEN** 用户点击文件类工具按钮且不存在同名条目
- **THEN** 弹出确认框，显示目标文件绝对路径与将写入的配置片段，提供取消与确认写入
- **WHEN** 用户取消
- **THEN** 不修改任何文件

#### Scenario: Claude Code 写入

- **WHEN** 用户确认写入 Claude Code
- **THEN** 合并写入 `~/.claude.json` 顶层 `mcpServers.terminalx`，value 为 `{ type: 'http', url, headers: { Authorization: 'Bearer <token>' } }`，其他顶层字段与 `mcpServers` 其他条目保持不变

#### Scenario: WorkBuddy 写入

- **WHEN** 用户确认写入 WorkBuddy
- **THEN** 合并写入 `~/.workbuddy/mcp.json` 的 `mcpServers.terminalx`，格式与现有条目一致（含 `type: 'http'`）

#### Scenario: Trae CN 写入

- **WHEN** 用户确认写入 Trae CN
- **THEN** 合并写入 Trae CN 用户目录 `mcp.json` 的 `mcpServers.terminalx`，值为 `{ url, headers }`

#### Scenario: Codex 写入

- **WHEN** 用户确认写入 Codex
- **THEN** 在 `~/.codex/config.toml` 追加或替换 `[mcp_servers.terminalx]` 段（含 `url` 与内联 `http_headers = { Authorization = "Bearer <token>" }`），移除旧的同名段/子表，其他段落保持不变

#### Scenario: Gemini CLI 写入

- **WHEN** 用户确认写入 Gemini CLI
- **THEN** 合并写入 `~/.gemini/settings.json` 顶层 `mcpServers.terminalx`，value 为 `{ httpUrl, headers: { Authorization: 'Bearer <token>' } }`，其他顶层字段与 `mcpServers` 其他条目保持不变

#### Scenario: Antigravity 写入

- **WHEN** 用户确认写入 Antigravity
- **THEN** 合并写入 `~/.gemini/config/mcp_config.json` 的 `mcpServers.terminalx`，value 为 `{ serverUrl, headers: { Authorization: 'Bearer <token>' } }`，其他字段与其他条目保持不变

#### Scenario: Windsurf 写入

- **WHEN** 用户确认写入 Windsurf
- **THEN** 合并写入 `~/.codeium/windsurf/mcp_config.json` 的 `mcpServers.terminalx`，value 为 `{ serverUrl, headers: { Authorization: 'Bearer <token>' } }`，其他字段与其他条目保持不变

#### Scenario: 配置文件不存在或解析失败

- **WHEN** 目标文件或其父目录不存在
- **THEN** 创建所需目录与文件并写入
- **WHEN** 现有 JSON 无法解析或 `mcpServers` 不是对象
- **THEN** 预览/写入返回错误提示，原文件内容保持不变

### Requirement: 同名条目冲突与幂等处理

系统 MUST 比较合并结果与现有同名条目：内容一致时 MUST 提示已是最新配置且不弹确认框、不改写文件；内容不同时确认框 MUST 显式警告将覆盖已有 `terminalx` 配置，确认后再写入。

#### Scenario: 现有配置相同

- **WHEN** 目标配置中已存在与待写入内容等价的 `terminalx` 条目（键顺序不同视为等价）
- **THEN** 不显示确认框，界面提示已是最新配置，不写文件

#### Scenario: 现有配置不同

- **WHEN** 目标配置中已存在内容不同的 `terminalx` 条目
- **THEN** 确认框显示覆盖警告；用户确认后以新内容替换该条目，其他条目与字段保留

### Requirement: 手动配置入口（豆包工作与其他 Agent）

豆包工作及未列入自动写入清单的其他 Agent 没有本地 MCP 配置文件与 deeplink，界面 MUST 以静态提示说明需手动粘贴，并提供复用完整配置复制的按钮，不得提供无行为的占位按钮。

#### Scenario: 豆包工作提示与复制

- **WHEN** 用户查看「添加到 Agent 工具」区域
- **THEN** 显示豆包工作提示文案与「复制配置」按钮
- **WHEN** 用户点击「复制配置」
- **THEN** 剪贴板写入完整 `mcpServers` JSON，并提示复制成功及手动添加入口

#### Scenario: 其他 Agent 复制配置

- **WHEN** 用户查看「添加到 Agent 工具」区域
- **THEN** 显示「其他 Agent」提示文案与「复制配置」按钮
- **WHEN** 用户点击「复制配置」
- **THEN** 剪贴板写入完整 `mcpServers` JSON，并提示粘贴到 Agent 的 MCP 配置
