# 设计（design.md）

## D1. 独立 SftpAgentService（不绑定终端会话）

SFTP 面板可在没有终端会话的连接上工作（SFTP 服务自建/复用连接池，exec 通道无活跃连接时临时建连），因此不复用 `AgentService` 的 sessionId 绑定，新增 `SftpAgentService`：

```ts
interface SftpAgentDeps {
  settings: SettingsStore
  vault: CredentialVault
  connections: ConnectionStore
  sftp: SftpService
  exec(connectionId: string, command: string, timeoutMs: number): Promise<ExecCommandResult>
  /** 本地下载默认目录，供模型生成合法的本地绝对路径 */
  localDownloadDir(): string
}
```

复用件：`AgentSseParser`（流式 Chat Completions 解析）、`truncateExecOutput`（50KB 截断）、`evaluateCommand`（命令策略）、`resolveModelConfig`（从 agentService 抽出的模型配置读取）。

## D2. 两阶段：计划先行 → 确认 → 执行循环 → 总结

- **计划阶段**：模型请求不带 `tools`，系统提示要求输出 ```json 围栏块 `{summary, steps:[{tool, args, purpose}]}`；解析失败视为「无法生成计划」错误，不执行任何操作。步骤数 2~6。
- **计划确认**：发出 `plan` 事件，挂起等待 `sftp-ai:approve`（callId=`plan`）。拒绝即 `done(cancelled)`。
- **执行阶段**：工具循环（最多 6 次工具执行，同 AgentService 的步数语义），把通过的计划作为 assistant 消息入历史；模型可在执行中根据工具结果微调（如路径不存在时先 list 再重试）。每次工具调用先发 `step(pending)`，按门控可能等待批准，再执行并更新状态。
- **总结阶段**：循环结束（模型给出文本或达到步数上限）后，若已有执行结果且模型未给最终答复，再发一次无工具请求流式生成总结。步数上限到达时先注入系统消息提示停止调用工具。

历史仅保留单次任务（start 时新建），不跨任务复用，避免上一条指令的上下文污染计划。

## D3. 工具集与参数校验

| 工具 | 参数 | 校验 |
| --- | --- | --- |
| `sftp_list` | `path` | 远程绝对路径（`/` 开头） |
| `sftp_upload` | `local_path`, `remote_path` | 本地 `path.isAbsolute`；远程绝对路径 |
| `sftp_download` | `remote_path`, `local_path` | 同上 |
| `exec_command` | `command`, `purpose` | 单行、经 `evaluateCommand` |

- `exec_command` 超时 60s（`AGENT_EXEC_TIMEOUT_MS`），输出经 `truncateExecOutput` 截断后回填模型与 `step` 事件。
- 上传/下载复用 `SftpService.uploadAndWait/downloadAndWait`（传输队列，含大小上限、`.part` 原子改名、并发控制）。
- 工具名不在表内 → 该步失败并回填模型，不中断整个任务。

## D4. 安全门（独立于全局审批档）

1. **删除类强制确认**：`DELETE_PATTERN = /(?:^|[;&|]\s*)(rm|unlink|rmdir|shred)\b|\s-delete\b/` 命中的 `exec_command`，无论 `commandApprovalMode` 为 auto/full，均要求人工批准。模式只做「抬升确认」不做「拒绝」，高危命令仍由 `evaluateCommand` 判 reject。
2. **覆盖类强制确认**：`sftp_upload` 在远程父目录 list 中发现同名文件、`sftp_download` 在本地 `fs.access` 命中目标 → 强制确认，理由标注「将覆盖已存在文件」。
3. `evaluateCommand` verdict=confirm（且未命中上述强制项）→ 沿用命令策略确认；verdict=reject（含高危模式）→ 直接失败。
4. 批准请求统一经 `SftpAgentService.approve(requestId, callId, approved)` 解析；任务取消/超时把未决批准置为拒绝。

## D5. 事件模型

```ts
type SftpAiEvent =
  | { type: 'delta'; requestId; delta }
  | { type: 'plan'; requestId; summary; steps: SftpAiPlanStep[] }
  | { type: 'step'; requestId; callId; tool; label; purpose; status:
      'pending' | 'running' | 'ok' | 'failed' | 'rejected';
      requiresApproval?: boolean; reason?: string; risk?: CommandRiskLevel;
      detail?: string; output?: string }
  | { type: 'done'; requestId; error?: string; cancelled?: boolean }
```

- `label`：给用户看的一行操作描述（如「下载 /tmp/logs.tar.gz → ~/Downloads/logs.tar.gz」）。
- `detail`：执行结果摘要（列表条数、传输字节、退出码）；`output`：截断后的 stdout/stderr（仅失败或有限长度时携带，UI 折叠展示）。
- 审批复用 `sftp-ai:approve`，`callId` 区分计划（`plan`）与步骤。

## D6. UI：SftpPanel 内嵌助理条

- 工具栏右侧常驻「AI 助理」按钮（sparkle 图标 + 文案，遵循「功能入口要可见」）。
- 展开后为面板内嵌条（类似搜索条）：输入框 + 发送/停止；执行中禁用输入。
- 时间线：
  - 用户指令（右对齐小卡片）；
  - 计划卡片：summary + 步骤列表 + 「执行计划」/「取消」；
  - 步骤行：状态点（待确认/执行中/成功/失败/拒绝）+ label + 原因；`requiresApproval` 时显示「批准/拒绝」按钮；
  - 总结文本（流式 append）。
- 面板状态完全在组件内，`connectionId` 变化即取消在途任务并清空。
- 全部使用 `--tx-*` 令牌与既有扁平视觉；i18n 双语键。

## D7. 限制

- 不做多任务并行（每个 SFTP 面板同时只有一个任务）。
- 不做对话历史持久化（结果不落库；需要留档走 A8 录制之外的文件）。
- 模型输出计划必须是合法 JSON；解析失败给出可操作错误文案，不降级猜测。
