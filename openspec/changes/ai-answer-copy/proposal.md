## Why

AI 给出的答案（只读分析结论、助手对话回复）目前**没有办法拿走**：

- 只读分析页签底部只有一个「复制」按钮，复制的是 `aiStore.text` 原始文本——这确实能复制，但用户往往是在回答已经滚动出视线、或者在助手对话里才想起要复制，此时没有按钮可用。
- 助手对话里的每条回复**完全没有复制入口**，用户只能拿鼠标去框选，而 `base.css` 里 `body { user-select: none }` 会让整段文本**无法被选中**，最终只能靠肉眼手打。
- Markdown 渲染后的正文（`v-html`）即使能选中，复制出来的也会带上富文本格式，粘到终端/工单/笔记里全是乱码。

也就是说，AI 产出的结论在当前实现下几乎无法复用。

## What Changes

- **AI 输出区域可被选中文本**：给 `.markdown-body` / `.ai-text` / `.chat-bubble` 等 AI 正文容器显式设置 `user-select: text`，覆盖全局 `user-select: none`，用户可以像普通网页一样框选、Ctrl+C。
- **助手每条回复带复制按钮**：助手消息右上角提供常驻可见的「复制」按钮，点击后复制该条回复的**纯文本**（去掉 Markdown 标记），并给出「已复制」反馈。
- **只读分析结果可复制纯文本**：分析页签的复制按钮改为复制渲染后的纯文本（代码块保留缩进、列表保留换行），不再复制 Markdown 源码。
- **范围界定**：本变更不做「导出为文件」「多轮对话整段复制」「复制到终端输入区」，也不改动 AI 请求/响应协议与提示词。

## Capabilities

### New Capabilities
- `ai-answer-copy`: AI 产出的答案必须可被用户取走——正文可选中、每条助手回复可一键复制纯文本、分析结论复制纯文本而非源码。

### Modified Capabilities
（无：现有 `openspec/specs/` 下没有涉及 AI 答案复制的既有能力，本变更只新增能力。）

## Impact

- **渲染层**
  - 修改 `src/renderer/src/assets/base.css`：AI 正文区域放开 `user-select`
  - 修改 `src/renderer/src/components/AiPanel.vue`：助手回复复制按钮、分析页签复制纯文本、Markdown → 纯文本转换
  - 新增 `src/renderer/src/utils/markdownText.ts`：Markdown → 纯文本转换工具
  - 修改 `src/renderer/src/i18n.ts`：新增文案（中英）
- **测试**
  - 新增 `src/renderer/src/utils/__tests__/markdownText.test.ts`：纯文本转换单测
