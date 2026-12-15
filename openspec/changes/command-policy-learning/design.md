# 设计（design.md）

## D1 数据模型

```ts
interface CommandAllowlistEntry {
  id: string
  /** 规范化模式：`exe *` 或 `exe verb *` */
  pattern: string
  /** 最近一次被批准的命令示例（限长） */
  sample: string
  /** 累计批准次数 */
  approvedCount: number
  source: 'learned' | 'manual'
  enabled: boolean
  createdAt: number
  updatedAt: number
}
```

- 存于 `Settings.commandAllowlist`，读写时经 `normalizeCommandAllowlist` 清洗：非法模式丢弃、模式去重、非法字段回落、缺省 `id` 补齐。
- `LEARN_APPROVAL_THRESHOLD = 3`：学习条目累计批准 3 次后 `enabled = true`。

## D2 可学习模式推导

`deriveAllowlistPattern(raw)` 的前提（任一不满足返回 `null`）：
1. `evaluateStrict(raw)` 为 `confirm` 且 `risk === 'medium'`（高危、敏感路径、环境变量赋值均为 `high`，不学习）；
2. 单条命令（`scanShellSyntax` 无 unsafe；`segments.length === 1`，无管道/重定向/命令替换/子 shell/后台）；
3. 可执行名是纯命令名（不含 `/`），不在禁止自动放行的命令族中。

模式规则：
- 可执行名不在只读白名单：多动词工具（`git/kubectl/docker/apt/pip/npm/...`）取第一个词作为动词，模式 `exe verb *`；否则 `exe *`。
- 可执行名在只读白名单：仅当确认原因为「不在只读范围」（多动词工具的写动词，如 `git push`、`kubectl apply`、`docker compose`）时学习为 `exe verb *`；其余参数级确认（`tail -f`、`find -delete`、`git branch -D`、`kubectl config ...`、`docker logs -f` 等）不学习，保留原防护。

禁止自动放行的命令族（`UNLEARNABLE_COMMANDS`，同时用于手动模式校验）：破坏性系统命令（`rm/dd/mkfs/shutdown/kill/iptables/passwd/userdel/crontab/mount/chmod/chown/...`）、提权（`sudo/doas/su`）、解释器与包装器（`sh/bash/zsh/python/python3/perl/ruby/node/php/awk/env/xargs/eval/exec/...`）、网络工具（`ssh/scp/rsync/curl/wget/nc/...`）。

## D3 策略上下文判定

```ts
evaluateCommand(raw, mode = 'auto', context: { allowlist?: CommandAllowlistEntry[] } = {})
```

- `evaluateStrict(raw)` 的 `reject` 不变；`ask` / `full` 档的变换与既有逻辑一致，不参与 allowlist 升级。
- 仅 `mode === 'auto'` 且严格判定为 `confirm`：用 `deriveAllowlistPattern(raw)` 求出当前命令模式；若存在 `enabled === true` 且 `pattern` 相等的条目，返回 `auto`，附带：
  - `learned: { pattern, approvedCount }`
  - 原因：学习规则「已学习放行：因为过去 {N} 次你批准了 {pattern}」；手动规则「已手动放行：匹配规则 {pattern}」。
- 高危模式列表补充 fork bomb（`:\s*\(\s*\)\s*\{`）与 `sudo/doas/su`，使其 `risk === 'high'`，从而永不进入学习与自动放行。
- SFTP `decideExecGate` 的删除类 `forced` 确认优先于自动判定：即使命中规则仍返回 `confirm`。

## D4 学习与拒绝记录

- `recordCommandApproval(entries, raw)`：模式可学习时，已有同模式条目 `approvedCount + 1`、更新 `sample/updatedAt`，学习条目达到阈值后启用；否则新建 `learned` 条目（`approvedCount: 1`，未达阈值时 `enabled: false`）。不可学习命令返回 `null`。
- `recordCommandRejection(entries, raw)`：同模式的学习条目重置 `approvedCount = 0` 并禁用；手动条目不变。
- 服务侧通过 `learnFromApproval(settings, raw)` / `learnFromRejection(settings, raw)` 写回；写回失败只记日志，不阻断命令执行或拒绝流程。

## D5 审批点接入与透明展示

- `agentService`：`evaluateCommand(..., { allowlist })`；`tool-call` 事件在 `confirm` 或 `learned` 时带 `reason`，AiPanel 现有 reason 行直接展示可解释文案；批准/拒绝后调用学习记录。
- `sftpAgentService`：`decideExecGate(command, mode, allowlist)`；`auto` 且命中规则时把 `reason` 透传到步骤信息；`runExec` 在 `gate.requiresApproval` 时记录批准/拒绝。
- `mcpService`：`evaluateCommand(..., { allowlist })`；确认闸门返回后记录批准/拒绝；审计按既有 `decision` 记录（学习放行为 `auto`，原因写入 summary 前缀可选）。

## D6 设置面板

- 设置 → MCP 新增「自动放行规则」分组：
  - 列表：`pattern`、来源（学习 · 过去 N 次批准 / 手动添加）、示例命令、启用开关、删除；
  - 输入框 + 添加按钮（`normalizeAllowlistPattern` 校验，重复给出提示）；
  - 清空全部（`ElMessageBox.confirm` 二次确认）；
  - 空态文案与说明携带阈值 `{n}`。
- 修改统一经现有 `save({ commandAllowlist })` → `settingsStore.update`，主进程清洗后回写并刷新设置。

## D7 兼容与测试

- 旧设置文件无 `commandAllowlist` 时回落空数组；`SettingsPanel.test` 等 fixture 补字段。
- 单测覆盖：模式推导（不可学习/多动词/只读白名单动词/高危/解释器）、阈值升级、拒绝重置、手动条目开关、上下文升级与 `ask` 不升级、高危与 fork bomb 永不升级、手动模式校验、设置读写清洗。
