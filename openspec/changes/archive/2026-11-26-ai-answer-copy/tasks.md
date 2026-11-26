# 实施任务（tasks.md）

## 1. 工具层

- [x] 1.1 新增 `src/renderer/src/utils/markdownText.ts`：`markdownToPlainText`
- [x] 1.2 新增 `src/renderer/src/utils/clipboard.ts`：`copyToClipboard`（clipboard API + execCommand 兜底）
- [x] 1.3 新增 `src/renderer/src/utils/__tests__/markdownText.test.ts`：纯文本转换单测
- [x] 1.4 新增 `src/renderer/src/utils/__tests__/clipboard.test.ts`：复制兜底单测

## 2. AI 面板

- [x] 2.1 修改 `src/renderer/src/components/AiPanel.vue`：AI 正文区域放开 `user-select: text`
- [x] 2.2 修改 `src/renderer/src/components/AiPanel.vue`：助手每条回复增加常驻可见的复制按钮
- [x] 2.3 修改 `src/renderer/src/components/AiPanel.vue`：分析页签复制改为复制纯文本
- [x] 2.4 统一复制入口：AI 面板命令复制，以及 `SettingsPanel.vue`（MCP URL/token）、`ConnectionTable.vue`（复制地址）全部走 `copyToClipboard`
- [x] 2.5 修改 `src/renderer/src/i18n.ts`：新增文案（中英）

## 3. 验证与收尾

- [x] 3.1 `npm run typecheck` 通过
- [x] 3.2 `npm run test` 通过（含新增单测）
- [x] 3.3 `npm run test:e2e` 通过
- [x] 3.4 `npm run dev` 供用户预览：助手回复可复制、分析结论可复制纯文本
- [x] 3.5 `openspec validate ai-answer-copy --strict` 通过
