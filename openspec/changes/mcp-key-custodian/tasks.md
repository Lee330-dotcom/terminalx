# 实施任务（tasks.md）

## 1. 共享类型

- [x] 1.1 `src/shared/types.ts`：`ConnectionMeta` 新增 `mcpAccess: boolean`，`ConnectionInput` 新增 `mcpAccess?: boolean`
- [x] 1.2 `src/shared/types.ts`：新增 `McpAuditEntry`、`McpActivityEvent`（`exec-start | exec-output | exec-end`）
- [x] 1.3 `src/shared/types.ts`：`IpcChannels` 新增 `connSetMcpAccess`、`mcpAuditList`、`mcpAuditClear`、`mcpActivityList`、`evMcpActivity`
- [x] 1.4 `src/shared/types.ts`：`RendererApi` 新增 `setConnectionMcpAccess`、`listMcpAudit`、`clearMcpAudit`、`listMcpActivity`、`onMcpActivity`

## 2. 主进程：存储与连接

- [x] 2.1 新增 `src/main/store/mcpAuditStore.ts`：`append`（FIFO 上限 200）、`list`（倒序）、`clear`，复用 `jsonFile.ts`
- [x] 2.2 `src/main/store/connectionStore.ts`：`load()` 归一化 `mcpAccess == null → true`；`toMeta`/`updateConnection`/`cloneConnection` 写入 `mcpAccess`；新增 `setMcpAccess(id, enabled)`
- [x] 2.3 `src/main/ssh/connectionManager.ts`：`exec` 增加可选 `onOutput(chunk, channel)` 回调

## 3. 主进程：MCP 服务

- [x] 3.1 `src/main/mcp/mcpService.ts`：构造签名改为 `(ctx, emitActivity)`；从请求 `User-Agent` 提取 caller 传入工具注册
- [x] 3.2 授权校验：`list_connections` 过滤、`list_sessions` 按连接过滤、`exec_command`/`sftp_*`/`read_terminal` 拒绝并返回「该主机未对 MCP 开放」
- [x] 3.3 审计：`exec_command` 全路径（auto/approved/rejected/denied/失败）追加审计记录；写失败不阻塞执行
- [x] 3.4 活动事件：执行前发 `exec-start`、`onOutput` 120ms 节流发 `exec-output`（尾缓存 4KB）、结束发 `exec-end`；`listMcpActivity()` 返回进行中任务
- [x] 3.5 `src/main/appContext.ts`：装配 `mcpAudit` store、活动事件广播、`McpService` 新签名
- [x] 3.6 `src/main/ipc.ts`：注册 `connSetMcpAccess`、`mcpAuditList`、`mcpAuditClear`、`mcpActivityList`
- [x] 3.7 `src/preload/index.ts`：暴露新方法 + `onMcpActivity` 事件订阅

## 4. 渲染层

- [x] 4.1 新增 `src/renderer/src/stores/mcpActivity.ts`：订阅活动事件、维护进行中任务与输出尾、审计列表拉取/清空
- [x] 4.2 新增 `src/renderer/src/components/McpActivityPanel.vue`：进行中卡片（连接/命令/caller/时长/实时输出）+ 审计记录列表 + 清空
- [x] 4.3 `src/renderer/src/App.vue`：标题栏「MCP 活动」按钮（Cpu 图标 + 进行中数徽标）+ 面板挂载
- [x] 4.4 `src/renderer/src/components/SettingsPanel.vue`：MCP 区块新增「开放主机」分组（逐连接开关，说明默认开放）
- [x] 4.5 `src/renderer/src/i18n.ts`：新增中英文案（入口、徽标、面板、审计字段、开放主机等），双语键数对齐

## 5. 测试

- [x] 5.1 新增 `src/main/store/__tests__/mcpAuditStore.test.ts`：追加/倒序/上限裁剪/清空/持久化
- [x] 5.2 扩展 `src/main/mcp/__tests__/mcpService.test.ts`：mock ctx 适配新签名与 `mcpAudit`；授权过滤与拒绝、三种决议审计、活动事件顺序
- [x] 5.3 既有 connectionStore 测试补 `mcpAccess` 归一化与 `setMcpAccess`
- [x] 5.4 `npm run typecheck` + `npx vitest run` 全绿

## 6. 验收与交付

- [x] 6.1 `npx openspec validate mcp-key-custodian --strict` 通过
- [ ] 6.2 `npm run dev` 供用户预览：关闭某主机 MCP 授权后 `list_connections` 不可见、执行被拒；审计与活动面板实时刷新
- [ ] 6.3 用户确认后提交
