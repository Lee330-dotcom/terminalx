/**
 * Markdown → 纯文本。
 *
 * AI 输出是 Markdown，渲染成 HTML 后取 textContent 会丢掉代码块缩进与列表结构，
 * 而用户最需要原样带走的恰恰是命令和日志片段，所以这里做一次保留结构的降级转换。
 */
export function markdownToPlainText(markdown: string): string {
  if (!markdown) return ''
  const lines = markdown.replace(/\r\n/g, '\n').split('\n')
  const out: string[] = []
  let inCode = false

  for (const raw of lines) {
    const line = raw.replace(/\s+$/, '')

    // 代码块围栏：保留内容原样，仅去掉围栏行
    if (/^\s*```/.test(line)) {
      inCode = !inCode
      continue
    }
    if (inCode) {
      out.push(raw)
      continue
    }

    if (/^\s*(-{3,}|\*{3,}|_{3,})\s*$/.test(line)) continue // 水平线
    if (/^\s*>\s?/.test(line)) {
      out.push(line.replace(/^\s*>\s?/, ''))
      continue
    }

    let text = line
    // 标题
    text = text.replace(/^\s*#{1,6}\s+/, '')
    // 列表项：保留缩进，去掉标记符号
    text = text.replace(/^(\s*)([-*+]|\d+[.)])\s+/, '$1')
    // 图片：退化为 alt 文本
    text = text.replace(/!\[([^\]]*)\]\([^)]*\)/g, '$1')
    // 链接：保留文字并追加地址
    text = text.replace(/\[([^\]]*)\]\(([^)]*)\)/g, (_m, label: string, url: string) =>
      url ? `${label} (${url})` : label
    )
    // 行内代码
    text = text.replace(/`([^`]+)`/g, '$1')
    // 加粗 / 斜体 / 删除线
    text = text.replace(/\*\*\*([^*]+)\*\*\*/g, '$1')
    text = text.replace(/\*\*([^*]+)\*\*/g, '$1')
    text = text.replace(/\*([^*]+)\*/g, '$1')
    text = text.replace(/__([^_]+)__/g, '$1')
    text = text.replace(/~~([^~]+)~~/g, '$1')
    // 表格分隔行
    if (/^\s*\|?[\s:|-]+\|[\s:|-]*$/.test(text) && text.includes('-')) continue

    out.push(decodeEntities(text))
  }

  return out
    .join('\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim()
}

/** 常见 HTML 实体解码。 */
function decodeEntities(text: string): string {
  return text
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&#0?39;/g, "'")
    .replace(/&apos;/g, "'")
    .replace(/&nbsp;/g, ' ')
    .replace(/&amp;/g, '&')
}
