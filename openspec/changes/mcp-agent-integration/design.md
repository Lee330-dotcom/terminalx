# 设计（design.md）

## D1 共享类型与 IPC

`src/shared/types.ts` 新增：

```ts
export type McpAgentToolId =
  | 'qoder'
  | 'cursor'
  | 'vscode'
  | 'trae'
  | 'claude-code'
  | 'codex'
  | 'workbuddy'
  | 'gemini'
  | 'antigravity'
  | 'windsurf'

export type McpAgentToolMethod = 'deeplink' | 'file'

export interface McpAgentToolInfo {
  id: McpAgentToolId
  name: string
  method: McpAgentToolMethod
}

export type McpAgentConflict = 'none' | 'same' | 'different'

export interface McpAgentPreview {
  toolId: McpAgentToolId
  name: string
  method: McpAgentToolMethod
  /** 文件类：目标配置文件路径 */
  targetPath?: string
  /** 文件类：将写入的配置片段 */
  snippet?: string
  /** 文件类：同名条目冲突状态；deeplink 类固定 none */
  conflict: McpAgentConflict
  /** 预览失败原因（如现有 JSON 解析失败） */
  error?: string
}

export interface McpAgentApplyResult {
  ok: boolean
  error?: string
}
```

IPC 通道：`mcpAgentTools: 'mcp-agent:tools'`、`mcpAgentPreview: 'mcp-agent:preview'`、`mcpAgentApply: 'mcp-agent:apply'`。`RendererApi` 增加 `listMcpAgentTools()` / `previewMcpAgentTool(toolId)` / `applyMcpAgentTool(toolId)`，preload 对应转发。

主进程 handler（`ipc.ts`）从 `ctx.settings.get()` 读取 `mcpPort` / `mcpToken` 交给宿主层，渲染层不传地址、token 或路径。

## D2 纯模块（`src/main/mcp/agentIntegration.ts`）

无 electron 运行时依赖（可在 node 环境 vitest 直接导入），常量 `AGENT_MCP_NAME = 'terminalx'`、`buildEndpoint(port, token)` 生成 `http://127.0.0.1:<port>/mcp`。

- `buildHttpEntry({ port, token })` → `{ type: 'http', url, headers: { Authorization: 'Bearer <token>' } }`
- `buildFullConfigJson(endpoint)` → `JSON.stringify({ mcpServers: { terminalx: entry } }, null, 2)`（一键复制内容）
- deeplink：
  - Qoder：`<scheme>://aicoding.aicoding-deeplink/mcp/add?name=terminalx&config=<encodeURIComponent(base64(JSON(entry)))>`，`scheme` 为 `qoder-cn`（已检测到）或 `qoder`；严格 2 个参数，百分号编码避免原始 `+`（Qoder 解析器要求）。
  - Cursor：`cursor://anysphere.cursor-deeplink/mcp/install?name=terminalx&config=<encodeURIComponent(base64(JSON({ url, headers })))>`。
  - VS Code：`vscode:mcp/install?<encodeURIComponent(JSON.stringify({ name, type: 'http', url, headers }))>`。
- JSON 合并 `mergeMcpJsonEntry(existing, entry)`：核心合并逻辑，返回 `{ content, snippet, conflict }`；`mergeMcpJson(existing, endpoint, { includeType })` 构造 `{ type:'http', url, headers }`（或省略 type）后委托给它。
  - `existing` 为空/不存在 → 新建 `{ "mcpServers": { "terminalx": entry } }`，`conflict: 'none'`。
  - 保留根对象其他字段与 `mcpServers` 内其他条目；仅替换 `terminalx`（Trae 使用 `includeType: false` 的 `{ url, headers }`；Claude Code / WorkBuddy 使用标准 entry；Gemini CLI 使用 `buildGeminiEntry` 的 `{ httpUrl, headers }`；Antigravity / Windsurf 使用 `buildServerUrlEntry` 的 `{ serverUrl, headers }`）。
  - 比较采用键排序后的稳定序列化：与现有同名条目相同 → `conflict: 'same'` 且不修改内容；不同 → `'different'`；无同名 → `'none'`。
  - 输出 2 空格缩进 + 末尾换行；现有 JSON 解析失败或 `mcpServers` 非对象时抛错，由宿主层转为 `error`。
- TOML 合并 `mergeCodexToml(existing, endpoint)`：写入/替换 `[mcp_servers.terminalx]` 段：

  ```toml
  [mcp_servers.terminalx]
  url = "http://127.0.0.1:8080/mcp"
  http_headers = { Authorization = "Bearer <token>" }
  ```

  - 扫描表头行 `[...]`，移除已有的 `[mcp_servers.terminalx]` 及其子表（`mcp_servers.terminalx.*`）范围；其余内容原样保留，末尾追加新段。
  - 同名冲突：已有段去除首尾空白后与新段一致 → `'same'`（不改动）；否则 `'different'`；无 → `'none'`。
- 检测 `detectAgentTools(deps)`（deps 注入 `protocolApp(scheme)`、`exists(path)`、`home`、`platform`、`env`，便于单测）：
  - Qoder：`protocolApp('qoder-cn://')` 或 `protocolApp('qoder://')`
  - Cursor：`protocolApp('cursor://')` 或 `~/.cursor` 存在
  - VS Code：`protocolApp('vscode://')` 或 `~/.vscode` 存在
  - Trae CN：`protocolApp('trae-cn://')` 或 Trae 用户目录存在（macOS `~/Library/Application Support/Trae CN/User`；Windows `%APPDATA%/Trae CN/User`；Linux `$XDG_CONFIG_HOME|~/.config/Trae CN/User`）
  - Claude Code：`~/.claude.json` 或 `~/.claude` 存在
  - Codex：`~/.codex/config.toml` 或 `~/.codex` 存在
  - WorkBuddy：`protocolApp('workbuddy://')` 或 `~/.workbuddy` 存在
  - Gemini CLI：`~/.gemini/settings.json` 存在
  - Antigravity：`~/.gemini/config/mcp_config.json` 或 `~/.gemini/antigravity` 存在
  - Windsurf：`protocolApp('windsurf://')` 或 `~/.codeium/windsurf` 存在
  - 返回顺序固定：qoder、cursor、vscode、trae、claude-code、codex、workbuddy、gemini、antigravity、windsurf。
- 路径解析 `agentConfigPaths(home, platform, env)` 返回各文件类工具的目标路径。

## D3 宿主层（`src/main/mcp/agentIntegrationHost.ts`）

- `listMcpAgentTools()` → 用 electron `app.getApplicationNameForProtocol` + `fs.existsSync` + `os.homedir()` 调 `detectAgentTools`。
- `previewMcpAgentTool(toolId, endpoint)`：
  - 文件类：读目标文件（ENOENT 视为空）→ 调合并函数 → 返回 `{ toolId, name, method: 'file', targetPath, snippet, conflict }`；解析异常返回 `error` 字段。
  - deeplink 类：返回 `{ toolId, name, method: 'deeplink', conflict: 'none' }`。
  - 非法 `toolId` 返回 `{ ..., conflict: 'none', error: '不支持的 Agent 工具' }`。
- `applyMcpAgentTool(toolId, endpoint)`：
  - deeplink 类：按工具构造 deeplink（Qoder 重新探测 `qoder-cn://` 选 scheme），`shell.openExternal` 唤起；异常返回 `{ ok: false, error }`。
  - 文件类：重新读取当前文件并合并，`conflict !== 'same'` 时 `mkdir(dirname, { recursive: true })` 后 `writeFile`；返回 `{ ok: true }` 或 `{ ok: false, error }`。
  - 仅接受 `McpAgentToolId` 白名单值与固定路径映射；路径不接受渲染层输入。

## D4 渲染层（`SettingsPanel.vue` + `i18n.ts`）

MCP「基础配置」分组内 token 行之后新增两行：

1. **完整配置**：label `mcp.fullConfig`，desc `mcp.fullConfigDesc`，右侧按钮「复制 JSON」（`copyConfig`）调用 `copyToClipboard(buildFullConfig)`；成功 toast「配置已复制」，失败沿用 `ai.copyFailed`。
2. **添加到 Agent 工具**：label `mcp.agentTools`，desc `mcp.agentToolsDesc`；内容区：
   - 已检测工具按钮列表（`mcpAgentTools`，进入 MCP 分区时加载）。deeplink 类点击 → `applyMcpAgentTool`，成功 toast `mcp.agentOpened`（带工具名），失败 `mcp.agentOpenFailed`；文件类点击 → `previewMcpAgentTool`：
     - `error` → toast 错误并结束；
     - `conflict === 'same'` → toast「已是最新配置」不弹窗；
     - 否则打开确认 `el-dialog`（标题含工具名）：显示目标路径、`<pre>` 片段、冲突警告（`conflict === 'different'` 时红字「将覆盖已有 terminalx 配置」），「取消 / 确认写入」；确认后 `applyMcpAgentTool`，成功 toast「已写入 <工具> 配置」并关闭。
   - 豆包工作提示行：静态文案 `mcp.agentDoubaoHint` +「复制配置」按钮（复用 `copyConfig`，成功后 toast 附带手动配置入口提示文案）。
   - 「其他 Agent」提示行：静态文案 `mcp.agentOtherHint` +「复制配置」按钮（复制完整 `mcpServers` JSON，提示粘贴到 Agent 配置中）。
   - 按钮 loading/disabled：按 `mcpAgentBusyId` 防止重复点击；未检测到任何工具时仅显示豆包提示行。
   - 文案从简、中英键对齐；样式沿用扁平极简（`.agent-tools-row` 横向 flex-wrap + gap）。

## D5 测试

- `src/main/mcp/__tests__/agentIntegration.test.ts`：完整配置 JSON、deeplink 编码（解码回 JSON 校验、无裸 `+`、参数个数）、JSON 合并（新建/保留其他条目/幂等 same/覆盖 different/非法 JSON 抛错）、TOML 合并（追加/替换已有段及子表/保留其他段/幂等）、检测（protocol 与路径两种来源、路径跨平台）、路径解析。
- `SettingsPanel.test.ts`：mock `listMcpAgentTools` / `previewMcpAgentTool` / `applyMcpAgentTool` 与剪贴板；验证复制完整配置内容、deeplink 点击调用与 toast、文件类确认框展示路径/片段/覆盖警告并确认写入、same 不弹窗、预览错误 toast。
- 验证门槛：`npm run typecheck` + `npm test` 全过，触碰文件 prettier。
