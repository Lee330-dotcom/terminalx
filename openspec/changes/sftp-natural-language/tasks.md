# 实施任务（tasks.md）

## 1. 主进程：SFTP 助理服务

- [x] 1.1 抽出 `src/main/ai/modelConfig.ts`（`resolveModelConfig`），`agentService.ts` 改用
- [x] 1.2 新增 `src/main/ai/sftpAgentService.ts`：计划解析（JSON 围栏）、两阶段运行循环、步骤执行器（sftp_list/upload/download/exec）、审批挂起、步数上限、取消
- [x] 1.3 安全门：删除类命令强制确认（无视审批档）、上传/下载覆盖强制确认、`evaluateCommand` 拒绝短路
- [x] 1.4 单测：计划解析、删除强制确认（full 模式下 rm 仍需批准）、覆盖检测、拒绝后状态、步数上限、取消
- [x] 1.5 `appContext.ts` 装配；`ipc.ts` start/approve/cancel 通道与 `ev:sftp-ai` 广播；preload 暴露

## 2. 共享层

- [x] 2.1 `shared/types.ts`：`SftpAiStartRequest` / `SftpAiPlanStep` / `SftpAiStepInfo` / `SftpAiEvent`；IPC 通道与 `RendererApi` 方法

## 3. 渲染层：助理条

- [x] 3.1 新增 `SftpAiBar.vue`：输入、计划卡片、步骤时间线（内联批准/拒绝）、总结、错误态、取消
- [x] 3.2 `SftpPanel.vue` 工具栏常驻入口与挂载；连接切换/卸载取消在途任务
- [x] 3.3 i18n 中英键对齐（`sftpAi.*`）

## 4. 验证

- [x] 4.1 `npm run typecheck` + `npx vitest run` 全绿；prettier 触碰文件
- [x] 4.2 `npx openspec validate sftp-natural-language --strict`
- [x] 4.3 `npm run dev` 用户预览（自然语言任务、计划确认、删除/覆盖确认、取消）
- [x] 4.4 提交并更新 `execution-log.md`
