# 提案（proposal.md）

## 背景

B5「命令风险策略自学习」要求：从用户历史审批结果沉淀 allowlist（如“该用户总是批准 git push”），后续同类命令自动升级为 `auto`；allowlist 可在设置中查看 / 编辑 / 清空；学习规则透明可解释（展示“因为过去 N 次你批准了 X”）。

验收：
- `commandPolicy.ts` 扩展为策略上下文（含用户配置）驱动；
- 高危模式（`rm -rf`、`dd`、`:(){ :|:& };:` 等）永不自动放行。

## 变更范围

1. **策略引擎（`commandPolicy.ts`）**
   - `evaluateCommand(raw, mode, context?)` 新增策略上下文 `{ allowlist }`：仅 `auto` 档、严格判定为 `confirm` 且风险为 `medium`、结构干净（单条命令、无重定向/管道/命令替换/子 shell/后台、非敏感路径、非环境变量赋值）时，才允许按启用的 allowlist 规则升级为 `auto`。
   - `deriveAllowlistPattern(raw)`：从可学习命令推导规范化模式（`exe *` 或 `exe verb *`）。
   - 高危模式补充 fork bomb（`:(){ :|:& };:`）、`sudo/doas/su`；高危命令族与解释器/提权包装器（sh/bash/python/sudo/env/xargs 等）不可进入 allowlist。
   - 规则命中时返回可解释判定：`learned: { pattern, approvedCount }` 与原因「已学习放行：因为过去 N 次你批准了 X」（手动规则为「已手动放行：匹配规则 X」）。
2. **学习记录与持久化**
   - 共享类型 `CommandAllowlistEntry`；`Settings.commandAllowlist` 持久化到设置文件。
   - `recordCommandApproval` / `recordCommandRejection`：同一模式累计批准达到阈值（3 次）自动启用为学习规则；用户拒绝时重置计数并禁用学习规则（手动规则不受影响）。
   - `normalizeCommandAllowlist`：读取/写入设置时清洗条目。
3. **审批点接入**
   - AI 助手（`agentService`）、SFTP AI 助理 `exec_command`（`sftpAgentService`）、MCP `exec_command`（`mcpService`）三处：
     - 判定时传入 `settings.commandAllowlist`；
     - 用户批准/拒绝后写回学习结果（旁路失败不影响执行）。
   - 概览/MCP 审计保留 `decision: auto`，学习放行原因通过工具卡片 reason 展示给用户。
4. **设置面板 UI**
   - 设置 → MCP 新增「自动放行规则」分组：列出规则（模式、来源、过去 N 次批准、示例命令）、启用开关、单条删除、手动添加模式、清空全部（带确认）；中英 i18n 对齐。

## 安全边界

- 学习规则永远不覆盖 `reject`（空命令、多行、超长、引号不完整等结构非法命令）。
- 高危模式（含 `rm`、`dd`、`chmod 777`、fork bomb、`sudo/doas` 等）与解释器/提权/网络工具族永不自动放行，手动添加也会被拒绝。
- `ask` 档仍要求每条命令人工确认，不因 allowlist 升级；删除类强制确认（SFTP `decideExecGate` 的 `forced`）仍优先于学习放行。
- 仅对原本需人工批准的命令学习；只读白名单的读路径自动判定不受影响。

## 影响

- 主进程：`src/main/ai/commandPolicy.ts`、`src/main/ai/agentService.ts`、`src/main/ai/sftpAgentService.ts`、`src/main/mcp/mcpService.ts`、`src/main/store/settingsStore.ts`。
- 共享层：`src/shared/types.ts`、新增 `src/shared/commandAllowlist.ts`。
- 渲染层：`SettingsPanel.vue`、`i18n.ts`。
- 测试：`commandPolicy.test.ts` 新增学习/上下文/高危用例；同步各服务与设置面板测试 mock。
