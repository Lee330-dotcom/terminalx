# 提案（proposal.md）

## 背景

B3「自然语言 SFTP」要求：在 SFTP 面板提供自然语言输入框，AI 编排 `sftp_list` / `sftp_upload` / `sftp_download` / `exec_command` 工具完成文件类任务（如「把这个目录下 7 天前的 .log 打包下载到本地」）。执行计划先展示后执行，删除/覆盖类操作有独立确认关卡。依赖 B2 已落地的 AI 工具工作流框架（`agentService.ts` 的流式模型调用、命令策略、审批闸门）。

## 变更范围

1. **SFTP 助理服务（主进程）**
   - 新增 `SftpAgentService`：不绑定终端会话，以 SFTP 面板的 connectionId + 当前目录为上下文。
   - 两阶段流程：**计划阶段**（模型不持有工具，输出 JSON 执行计划）→ 用户确认 → **执行阶段**（工具循环，最多 6 步）→ **总结阶段**（基于步骤结果流式总结）。
   - 工具集与参数校验：`sftp_list(path)`、`sftp_upload(local_path, remote_path)`、`sftp_download(remote_path, local_path)`、`exec_command(command, purpose)`；远程路径必须绝对路径，本地路径必须为绝对路径。
   - 安全门：
     - `exec_command` 全部经 `evaluateCommand`；`reject` 直接拒绝。
     - **删除类命令强制确认**（rm/unlink/rmdir/shred、find -delete）：即使审批档为 auto/full 也挂起等待人工批准。
     - `sftp_upload` / `sftp_download` 目标已存在时强制确认（覆盖关卡）。
2. **事件与 IPC**
   - 通道 `sftp-ai:start` / `sftp-ai:approve` / `sftp-ai:cancel` + `ev:sftp-ai` 广播。
   - 事件：`delta`（计划/总结流式文本）、`plan`（目标摘要 + 步骤清单）、`step`（步骤状态：待确认/执行中/成功/失败/被拒，含原因与输出摘要）、`done`。
3. **SFTP 面板 UI（渲染层）**
   - 工具栏新增常驻「AI 助理」按钮，展开输入条：输入指令 → 计划卡片（步骤列表 + 执行计划/取消）→ 步骤时间线（删除/覆盖步骤内联批准/拒绝）→ 最终总结。
   - 切换连接或关闭面板时取消进行中的任务。
4. **共享层**
   - `IpcChannels` / `RendererApi` 新增方法；`SftpAiStartRequest`、`SftpAiEvent` 等类型；i18n 中英键。

## 安全边界

- 凭据不出主进程；AI 只看到连接名与路径，不接触任何密钥。
- 计划阶段模型不持有工具，任何文件/命令操作都发生在用户确认计划之后。
- 删除类命令与覆盖类传输强制人工确认，独立于全局审批档；高危模式（`rm -rf /` 等）仍被命令策略直接拒绝。
- 执行复用独立 SSH exec 通道与 SFTP 服务，不向用户终端注入内容。

## 影响

- 主进程：新增 `src/main/ai/sftpAgentService.ts`、`src/main/ai/modelConfig.ts`（模型配置复用）；`appContext.ts` 装配；`ipc.ts` 通道。
- 共享层：`shared/types.ts`。
- 渲染层：新增 `SftpAiBar.vue`；`SftpPanel.vue`（入口与挂载）；`i18n.ts`。
