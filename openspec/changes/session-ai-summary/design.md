# 设计（design.md）

## D1 摘要服务与依赖

```ts
interface RecordingSummaryDeps {
  settings: SettingsStore
  vault: CredentialVault
  connections: ConnectionStore
  recordings: Pick<SessionRecorder, 'read'>
}
```

- `start(request: RecordingAiStartRequest)`：校验 recordingId → `recordings.read` → `extractRecordingText` → `resolveModelConfig`（复用 B3 抽出的 `modelConfig.ts`）→ 组装提示 → 后台流式运行。
- `cancel(requestId)`：AbortController 中断；`done(cancelled)` 收尾。
- 同一 recordingId 已有在途任务时先取消旧任务，避免双流交错。
- 模型调用复用 `AgentSseParser`（无 tools），超时 120s。

## D2 录制文本抽取与预算

- 事件 `d` 为 base64 输出块；用 `StringDecoder('utf8')` 跨块解码，`stripAnsi` 去转义，`\r` 归一为换行，压缩连续空行。
- 预算 `RECORDING_CONTEXT_MAX_CHARS = 60_000` 字符：超限时保留开头 20_000 + 结尾 40_000，中间插入「… [中间约 N 字符已省略] …」标记；空内容直接报错。

## D3 提示词结构

- 输出固定 Markdown 四节：`## 概览` / `## 关键命令` / `## 配置文件变更` / `## 风险点`，无内容写「未发现」。
- 规则：只依据录制内容、不编造；区分命令回显与普通输出；敏感值用 `***` 代替；中文 ≤600 字。

## D4 导出

- 渲染层拿完整摘要文本调用 `exportRecordingSummary(content)`；主进程弹保存对话框（`.md`，默认名 `session-summary-<stamp>.md`）并写盘。
- 内容上限 2MB，空内容拒绝。

## D5 渲染层

- `RecordingsDialog.vue` 回放页头部新增「✦ AI 摘要」按钮；摘要卡片位于控制条下方，`renderMarkdown` 渲染（DOMPurify 净化，复用 `utils/markdown.ts`）。
- 运行中显示停止按钮；完成后显示重新生成 / 导出 Markdown；失败显示错误行。
- 切换录制 / 返回列表 / 关闭对话框 / 组件卸载时调用 `recordingAiCancel`。
