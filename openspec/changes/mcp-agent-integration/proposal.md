# 提案（proposal.md）

## 背景

MCP 服务接入外部 AI 客户端时，用户需要分别复制服务地址与 Bearer token 再手动拼装配置；主流 Agent 工具（Qoder、Cursor、VS Code、Trae、Claude Code、Codex、WorkBuddy、Gemini CLI、Antigravity、Windsurf 等）各自要求不同的 deeplink 或本地配置文件格式，手动配置容易出错。本次为 MCP 基础配置增加「一键复制完整配置」与「自动扫描本机 Agent 工具并一键添加」。

## 变更范围

1. **主进程 Agent 集成模块（`src/main/mcp/agentIntegration.ts`、`agentIntegrationHost.ts`）**
   - 纯模块：HTTP entry 与完整 `mcpServers` JSON 构造、Qoder / Cursor / VS Code deeplink 构造（严格编码）、`mcp.json` 合并（含同名冲突判定）、Codex TOML `[mcp_servers.terminalx]` 段合并、本机工具检测（依赖注入 protocol / fs）。
   - 宿主层：读取设置中的 `mcpPort` / `mcpToken`，检测已安装工具，预览写入信息，执行 `shell.openExternal` 或合并写入白名单配置文件。
2. **IPC 与 preload（`src/shared/types.ts`、`src/main/ipc.ts`、`src/preload/index.ts`）**
   - 新增通道 `mcp-agent:tools` / `mcp-agent:preview` / `mcp-agent:apply` 与类型 `McpAgentToolInfo` / `McpAgentPreview` / `McpAgentApplyResult`；`window.api` 暴露 `listMcpAgentTools` / `previewMcpAgentTool` / `applyMcpAgentTool`。
3. **MCP 设置界面（`SettingsPanel.vue`、`i18n.ts`）**
   - 基础配置新增「完整配置」行：一键复制含地址与 Bearer 鉴权的 `mcpServers` JSON（保留原有 URL / token 单独复制）。
   - 新增「添加到 Agent 工具」行：自动扫描本机已安装的 10 种 Agent 工具并按检测结果显示按钮；deeplink 类点击直接唤起应用并提示在应用内确认；文件类先弹确认框（目标路径 + 待写入片段 + 同名覆盖警告），确认后写入；合并结果与现有相同直接提示已是最新配置。
   - 工具行末尾显示豆包工作与其他 Agent 的提示与「复制配置」按钮（无本地配置与 deeplink，复制后手动填写）。
   - 中英文案同步。
4. **测试（`src/main/mcp/__tests__/agentIntegration.test.ts`、`SettingsPanel.test.ts`）**
   - 覆盖 entry / 完整 JSON / 各 deeplink 编码往返、JSON 合并与冲突（保留其他条目、幂等）、TOML 段替换与追加、工具检测。
   - 覆盖设置面板：复制配置、deeplink 触发、文件类确认框与冲突提示、相同配置跳过弹窗。

## 安全边界

- 仅允许写入固定白名单路径（`~/.claude.json`、`~/.codex/config.toml`、`~/.workbuddy/mcp.json`、Trae CN 用户目录 `mcp.json`、`~/.gemini/settings.json`、`~/.gemini/config/mcp_config.json`、`~/.codeium/windsurf/mcp_config.json`），工具 id 白名单校验，不接受渲染层传入路径。
- 文件类写入必须先经用户确认；同名条目内容不同时确认框显式警告覆盖；JSON/TOML 解析失败不覆盖原文件并返回错误。
- `shell.openExternal` 仅打开由主进程按工具 id 构造的 deeplink，不接受渲染层任意 URL。
- 生成配置只含本机 `127.0.0.1` 地址与当前 token，不读取或外传其他凭据。

## 影响

- 主进程：`src/main/mcp/agentIntegration.ts`、`src/main/mcp/agentIntegrationHost.ts`、`src/main/ipc.ts`。
- 共享/预加载：`src/shared/types.ts`、`src/preload/index.ts`。
- 渲染层：`src/renderer/src/components/SettingsPanel.vue`、`src/renderer/src/i18n.ts`。
- 测试：`src/main/mcp/__tests__/agentIntegration.test.ts`、`src/renderer/src/components/__tests__/SettingsPanel.test.ts`。
