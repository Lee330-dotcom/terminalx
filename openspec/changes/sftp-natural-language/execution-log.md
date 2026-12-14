# 执行日志（execution-log.md）

## 2026-12-14

- 创建 change `sftp-natural-language`（proposal / design / tasks / specs），`openspec validate --strict` 通过。
- 实现：
  - 主进程：抽出 `src/main/ai/modelConfig.ts`（`resolveModelConfig`，`agentService` 改用）；新增 `src/main/ai/sftpAgentService.ts`——计划解析（JSON 围栏）、两阶段运行循环（计划确认后最多 6 步工具循环 + 流式总结）、四工具执行器（sftp_list / upload / download / exec_command）、删除类命令强制确认（`DELETE_PATTERN`，full 档下仍挂起）、上传/下载覆盖强制确认、`evaluateCommand` 拒绝短路、审批挂起、取消。
  - 提示词：`prompts.ts` 新增 `sftpAiMeta` / `sftpAiPlanPrompt` / `sftpAiExecPrompt`，注入当前目录与本地下载目录（`app.getPath('downloads')`）。
  - 装配：`appContext` 注册 `SftpAgentService` 并广播 `ev:sftp-ai`；`ipc.ts` 新增 start/approve/cancel 通道；`preload` 暴露 4 个方法；`shared/types.ts` 新增 `SftpAiStartRequest` / `SftpAiPlanStep` / `SftpAiStepInfo` / `SftpAiEvent`。
  - 渲染层：新增 `SftpAiBar.vue`（输入、计划卡片、步骤时间线内联批准/拒绝、总结、错误态、取消）；`SftpPanel.vue` 工具栏「✦ AI 助理」常驻入口与挂载，切换连接/卸载时取消在途任务；i18n 中英各 +24 键（`sftpAi.*`）。
- 验证：
  - `npm run typecheck` 通过（node + web）。
  - `npx vitest run`：56 文件 / 555 用例全部通过（新增 sftpAgentService 16 例：计划解析、full 档删除强制确认、覆盖检测、拒绝后继续总结、步数上限、取消等）。
  - `npx openspec validate sftp-natural-language --strict` 通过。
- 用户预览：确认通过（2026-12-14），期间按反馈将输入框 placeholder 精简为「描述要完成的文件任务 / Describe a file task」。
