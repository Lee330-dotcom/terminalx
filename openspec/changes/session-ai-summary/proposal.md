# 提案（proposal.md）

## 背景

B4「会话 AI 摘要」要求：基于 A8 的会话录制（`.txrec` 加密输出流），一键生成「本次会话摘要」——做了什么、执行了哪些关键命令、改了哪些配置文件、风险点提示，并可导出为 Markdown 变更记录。验收：摘要基于本地录制数据、无需重放命令；导出文件可归档。

## 变更范围

1. **摘要服务（主进程）**
   - 新增 `RecordingSummaryService`：读取指定录制 → 解码事件流（base64 + 去 ANSI/控制符）→ 上下文截断（保留开头与结尾，中间标注省略）→ 调用模型流式生成 Markdown 摘要。
   - 单次运行超时与取消；同一录制重复发起时自动取消上一次。
   - 摘要不执行任何命令、不访问远端主机，纯本地数据 + 模型推理。
2. **事件与 IPC**
   - 通道 `recording-ai:start` / `recording-ai:cancel` + `ev:recording-ai` 广播；`recording-summary:export` 保存 Markdown 文件（系统保存对话框）。
   - 事件：`delta`（流式文本）、`done`（error/cancelled）。
3. **录制对话框 UI（渲染层）**
   - 回放详情页新增「✦ AI 摘要」按钮：流式渲染摘要（Markdown），提供停止 / 重新生成 / 导出 Markdown。
   - 切换录制、返回列表或关闭对话框时取消在途任务。
4. **共享层**
   - `IpcChannels` / `RendererApi` 新增方法；`RecordingAiStartRequest`、`RecordingAiEvent` 类型；i18n 中英键。

## 安全边界

- 摘要只读取本地加密录制（经 `recordings.key` 解密），不重放、不触碰远端会话。
- 提示词要求模型不得编造、不得复述敏感值；凭据不出主进程。

## 影响

- 主进程：新增 `src/main/ai/recordingSummaryService.ts`；`prompts.ts` 新增摘要提示；`appContext.ts` 装配；`ipc.ts` 通道。
- 共享层：`shared/types.ts`。
- 渲染层：`RecordingsDialog.vue`、`i18n.ts`。
