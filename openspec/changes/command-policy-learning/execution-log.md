# 执行日志（execution-log.md）

## 2026-12-15

- 创建 change `command-policy-learning`（proposal / design / tasks / specs），`openspec validate --strict` 通过。
- 实现：
  - 共享层：新增 `src/shared/commandAllowlist.ts`——阈值 `LEARN_APPROVAL_THRESHOLD = 3`、禁止自动放行的命令族 `UNLEARNABLE_COMMANDS`（破坏性系统命令、提权、解释器/包装器、网络工具）、`normalizeAllowlistPattern`（仅接受 `exe *` / `exe verb *`）；`shared/types.ts` 新增 `CommandAllowlistEntry` 与 `Settings.commandAllowlist`。
  - 策略引擎 `commandPolicy.ts`：`evaluateCommand(raw, mode, context)` 支持 allowlist 策略上下文——仅 `auto` 档、严格判定为 `confirm`、风险 `medium` 且结构干净（单条、无重定向/管道/命令替换/子 shell/后台）时可升级 `auto`，附 `learned` 与原因「已学习放行：因为过去 N 次你批准了 X」（手动规则「已手动放行：匹配规则 X」）；`deriveAllowlistPattern`（非白名单命令 `exe *`，多动词工具 `exe verb *`，只读白名单仅学习「不在只读范围」动词）；`recordCommandApproval`（累计至 3 次启用）/ `recordCommandRejection`（重置并禁用学习条目，手动条目不变）/ `normalizeCommandAllowlist` / `learnFromApproval` / `learnFromRejection`（写回失败仅告警）；高危模式补充 fork bomb（`:\s*\(\s*\)\s*\{`）与 `sudo/doas/su`；`ask` 档与 SFTP 删除类 `forced` 确认优先于 allowlist。
  - 设置存储 `settingsStore.ts`：默认空数组，读取/更新/恢复均经 `normalizeCommandAllowlist` 清洗。
  - 审批点接入：`agentService`、`sftpAgentService`（`decideExecGate` 新增 allowlist 参数并透传学习放行原因）、`mcpService` 均传入 `settings.commandAllowlist`，批准/拒绝后写回学习结果并展示原因。
  - 渲染层：`SettingsPanel.vue` MCP 分组新增「自动放行规则」——列表展示模式/来源/批准次数/示例命令、启用开关、删除、手动添加（模式校验与重复提示）、清空全部（二次确认）；i18n 中英各 +15 键（`mcp.allowlist*`）。
- 验证：
  - `npm run typecheck` 通过（node + web）。
  - `npx vitest run`：57 文件 / 581 用例全部通过（`commandPolicy.test.ts` 新增 14 例覆盖模式推导、fork bomb/sudo 高危、阈值升级、拒绝重置、清洗、策略上下文、写回容错）。
  - `npx openspec validate command-policy-learning --strict` 通过。
- 用户预览确认通过（2026-12-15）。
