# 实施任务（tasks.md）

## 1. 共享层与策略引擎

- [x] 1.1 `src/shared/types.ts`：新增 `CommandAllowlistEntry`、`Settings.commandAllowlist`；新增 `src/shared/commandAllowlist.ts`（阈值、禁止命令族、`normalizeAllowlistPattern`）
- [x] 1.2 `commandPolicy.ts`：`evaluateCommand` 支持策略上下文（allowlist 升级 + `learned` 信息与可解释原因）；`deriveAllowlistPattern`、`recordCommandApproval`、`recordCommandRejection`、`normalizeCommandAllowlist`、`learnFromApproval/Rejection`；高危模式补充 fork bomb 与 sudo/doas/su；SFTP `decideExecGate` 接收 allowlist
- [x] 1.3 `settingsStore.ts`：默认值 / 读取 / 更新 / 恢复时清洗 `commandAllowlist`

## 2. 审批点接入

- [x] 2.1 `agentService.ts`：判定传 allowlist；tool-call 透传学习放行原因；批准/拒绝后记录学习结果
- [x] 2.2 `sftpAgentService.ts`：`decideExecGate` 传 allowlist；自动放行原因透传步骤；runExec 批准/拒绝后记录
- [x] 2.3 `mcpService.ts`：判定传 allowlist；确认闸门结果后记录学习结果

## 3. 渲染层

- [x] 3.1 `SettingsPanel.vue` MCP 分组新增「自动放行规则」：列表（模式/来源/次数/示例）、启用开关、删除、手动添加、清空（确认）
- [x] 3.2 `i18n.ts` 中英键对齐（`mcp.allowlist*`）

## 4. 测试与验证

- [x] 4.1 `commandPolicy.test.ts` 新增自学习/上下文/高危/fork bomb/拒绝重置/模式校验用例；同步服务与设置面板测试 mock
- [x] 4.2 `npm run typecheck` + `npx vitest run` 全绿；prettier 触碰文件
- [x] 4.3 `npx openspec validate command-policy-learning --strict`
- [x] 4.4 `npm run dev` 用户预览（触发审批 3 次 → 自动放行提示 → 设置中查看/开关/删除/清空；高危仍确认）
- [x] 4.5 提交并更新 `execution-log.md`
