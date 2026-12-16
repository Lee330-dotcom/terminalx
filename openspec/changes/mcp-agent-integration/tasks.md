# 实施任务（tasks.md）

## 1. 共享类型与 IPC 通道

- [x] 1.1 `src/shared/types.ts`：新增 `McpAgentToolId` / `McpAgentToolMethod` / `McpAgentToolInfo` / `McpAgentConflict` / `McpAgentPreview` / `McpAgentApplyResult`，`IpcChannels` 增加 `mcpAgentTools` / `mcpAgentPreview` / `mcpAgentApply`，`RendererApi` 增加三个方法
- [x] 1.2 `src/preload/index.ts`：暴露 `listMcpAgentTools` / `previewMcpAgentTool` / `applyMcpAgentTool`

## 2. 主进程纯模块

- [x] 2.1 新增 `src/main/mcp/agentIntegration.ts`：entry / 完整配置 JSON / Qoder、Cursor、VS Code deeplink 构造
- [x] 2.2 `mergeMcpJsonEntry` / `mergeMcpJson`（保留其他字段、稳定比较、冲突判定、类型可选、Gemini `httpUrl` 与 Antigravity/Windsurf `serverUrl` 条目）
- [x] 2.3 `mergeCodexToml`（替换同名段及子表、追加、冲突判定）
- [x] 2.4 `detectAgentTools` + `agentConfigPaths`（依赖注入、跨平台路径、自动扫描 10 种 Agent 工具）

## 3. 宿主层与 IPC

- [x] 3.1 新增 `src/main/mcp/agentIntegrationHost.ts`：检测、预览、执行（白名单工具与路径，读取/合并/写入配置文件，deeplink 经 `shell.openExternal`）
- [x] 3.2 `src/main/ipc.ts`：注册 3 个 handler，从 `ctx.settings.get()` 取端口与 token

## 4. 渲染层

- [x] 4.1 `SettingsPanel.vue`：完整配置行 + `copyConfig`（含豆包提示的复制入口与专用成功文案）
- [x] 4.2 `SettingsPanel.vue`：添加到 Agent 工具行（工具按钮、deeplink 唤起、文件类确认对话框、冲突警告、loading）
- [x] 4.3 样式：工具按钮行、确认框内容区（路径、代码片段、警告）
- [x] 4.4 `i18n.ts`：中英键对齐（从简）

## 5. 测试与验证

- [x] 5.1 `src/main/mcp/__tests__/agentIntegration.test.ts`：构造、编码往返、JSON/TOML 合并与冲突、检测与路径
- [x] 5.2 `SettingsPanel.test.ts`：复制完整配置、deeplink 点击、文件类确认框/冲突/相同跳过/预览报错
- [x] 5.3 `npm run typecheck`、`npm test` 全过；触碰文件 `prettier --write`
- [x] 5.4 启动 `npm run dev` 供用户预览确认
