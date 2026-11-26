## 设计说明（design.md）

## 目标

让 AI 的产出可以被用户直接拿走：能选中、能一键复制、复制出来是干净纯文本。

## 文本选中

`base.css` 里 `body { user-select: none }` 是为了让终端/工具栏这类界面元素不被误选，属于全局默认。AI 正文是需要复制的例外，因此在 AI 面板作用域内显式放开：

```css
.markdown-body,
.ai-text,
.chat-bubble {
  user-select: text;
}
```

放在 `AiPanel.vue` 的 scoped 样式里而不是全局 `base.css`，避免影响其他面板的不可选行为。`AiPanel.vue` 里同时有 `:deep()` 渲染的 `v-html` 内容，选中能力由外层容器继承，无需穿透。

## Markdown → 纯文本

新增 `src/renderer/src/utils/markdownText.ts`，导出 `markdownToPlainText(markdown: string): string`：

- 代码块（``` 围栏）内容按原样保留，保留缩进，仅去掉围栏标记；
- 行内代码 `` `x` `` 去掉反引号；
- 标题 `#` 标记去掉，保留文字；
- 列表项 `-` / `*` / `1.` 去掉标记符号，保留缩进层级；
- 引用 `>` 去掉；
- 加粗/斜体 `**` `*` `_` 去掉；
- 链接 `[文字](url)` 保留文字并追加 ` (url)`；
- 图片 `![alt](url)` 退化为 `alt`；
- 水平线 `---` 去掉；
- 表格保留为制表符分隔的简单文本；
- 其余 HTML 实体做基础解码（`&lt;` `&gt;` `&amp;` `&quot;` `&#39;`）。

实现用「逐行状态机 + 正则」，不引入额外依赖。DOMPurify/marked 已经在用，但渲染后的 HTML 取 `textContent` 会丢掉代码块缩进与列表结构，而用户最需要原样带走的恰恰是命令和日志片段——所以走独立转换函数。

## 复制入口

### 助手对话

每条 assistant 消息右上角放一个「复制」按钮（`el-button` + `DocumentCopy` 图标），点击复制该条消息的纯文本。

- 复制内容来源是 `chatStore.timeline` 里的 `item.text`（原始 Markdown），经 `markdownToPlainText` 转换。
- 按钮**常驻可见**，不依赖 hover 才出现——面板宽度窄，hover 出现的按钮在移开鼠标时就消失，用户容易找不到。
- 复制成功用 `ElMessage.success('已复制')` 反馈；剪贴板写入失败（权限/非安全上下文）时兜底用 `document.execCommand('copy')`，仍失败则提示「复制失败，请手动选中复制」。

### 只读分析

分析页签底部已有「复制」按钮，改为复制 `aiStore.text` 的纯文本版本，与助手侧行为一致。按钮禁用条件不变（没有结果时禁用）。

### 剪贴板工具

新增 `src/renderer/src/utils/clipboard.ts` 导出 `copyToClipboard(text: string): Promise<boolean>`：

1. 优先 `navigator.clipboard.writeText`；
2. 失败回退到隐藏 `textarea` + `document.execCommand('copy')`；
3. 两者都失败返回 `false`，由调用方提示。

现有代码在多处直接 `navigator.clipboard.writeText`（分析复制、命令复制、路径复制、MCP URL/token 复制），统一走这个工具，顺带修掉非安全上下文下的复制失败。

## 测试

`markdownText.test.ts` 覆盖：代码块保留缩进、列表去标记、链接保留文字与 URL、加粗去标记、实体解码、空串返回空串。

`clipboard` 在 jsdom 下没有 `navigator.clipboard` 时回退分支也要覆盖（`document.execCommand` 可能不存在，需要 stub）。
