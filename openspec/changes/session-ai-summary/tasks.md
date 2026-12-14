# 实施任务（tasks.md）

## 1. 主进程：摘要服务

- [x] 1.1 新增 `src/main/ai/recordingSummaryService.ts`：文本抽取（base64 解码 + stripAnsi + \r 归一 + 空行压缩）、60k 字符首尾截断、流式模型调用（AgentSseParser、120s 超时）、取消、同录制重入取消
- [x] 1.2 `prompts.ts` 新增 `recordingSummaryMessages`（四节 Markdown、不编造、敏感值脱敏、≤600 字）
- [x] 1.3 单测：文本抽取/截断、空录制报错、流式增量与 done、取消、模型错误

## 2. 共享层与 IPC

- [x] 2.1 `shared/types.ts`：`RecordingAiStartRequest` / `RecordingAiEvent`；`recordingAiStart` / `recordingAiCancel` / `evRecordingAi` / `recordingSummaryExport` 通道与 `RendererApi`
- [x] 2.2 `ipc.ts` 通道（含导出保存对话框、2MB/空内容校验）；`appContext.ts` 装配；preload 暴露

## 3. 渲染层：录制对话框

- [x] 3.1 `RecordingsDialog.vue`：回放页「✦ AI 摘要」按钮、流式摘要卡片（Markdown 渲染）、停止/重新生成/导出 Markdown、错误态
- [x] 3.2 切换录制/返回列表/关闭/卸载时取消在途任务
- [x] 3.3 i18n 中英键对齐（`recording.aiSummary*`）

## 4. 验证

- [x] 4.1 `npm run typecheck` + `npx vitest run` 全绿；prettier 触碰文件
- [x] 4.2 `npx openspec validate session-ai-summary --strict`
- [x] 4.3 `npm run dev` 用户预览（生成摘要、取消、导出 Markdown）
- [x] 4.4 提交并更新 `execution-log.md`
