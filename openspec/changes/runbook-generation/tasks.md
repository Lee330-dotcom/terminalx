# 实施任务（tasks.md）

## 1. 主进程：Runbook 服务与提示词

- [x] 1.1 `src/shared/types.ts`：新增 `RunbookStartRequest` / `RunbookParameter` / `RunbookDraft` / `RunbookEvent`、`RUNBOOK_MAX_RECORDINGS`、IPC 通道与 `RendererApi` 方法
- [x] 1.2 `src/main/ai/prompts.ts`：新增 `runbookMessages` 与 JSON 输出约束提示词
- [x] 1.3 `src/main/ai/runbookService.ts`：录制筛选/读取决算/截断预算、流式调用、取消/超时/错误、JSON 解析与校验、兜底脚本生成
- [x] 1.4 单测 `src/main/ai/__tests__/runbookService.test.ts`：解析与兜底脚本、时间范围过滤/上限、提示词与上下文截断、流式结果、取消、模型错误、空录制拒绝

## 2. IPC 与装配

- [x] 2.1 `src/main/ipc.ts`：`runbook:start` / `runbook:cancel` / `runbook:export-script`（保存对话框、校验、可执行权限）
- [x] 2.2 `src/main/appContext.ts` 装配 `RunbookService`；`src/preload/index.ts` 暴露方法

## 3. 渲染层

- [x] 3.1 `src/renderer/src/components/RunbookPanel.vue`：范围/需求输入、生成/停止/重新生成、结果预览、保存 Snippet、导出 `.sh`、事件订阅与清理
- [x] 3.2 `src/renderer/src/components/RecordingsDialog.vue`：列表头部「生成 Runbook」入口、面板切换与关闭收尾
- [x] 3.3 `src/renderer/src/i18n.ts`：`runbook.*` 中英键对齐
- [x] 3.4 组件测试 `src/renderer/src/components/__tests__/RunbookPanel.test.ts`：范围计数、发起请求、结果渲染、保存 Snippet、导出脚本、取消与卸载清理

## 4. 验证

- [x] 4.1 prettier 触碰文件；`npm run typecheck` 通过
- [x] 4.2 `npx vitest run` 全绿
- [x] 4.3 `npx openspec validate runbook-generation --strict` 通过
- [x] 4.4 `npm run dev` 用户预览确认
- [x] 4.5 勾选任务、记录 `execution-log.md`，提交并推送
