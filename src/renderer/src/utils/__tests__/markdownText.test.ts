import { describe, expect, it } from 'vitest'
import { markdownToPlainText } from '../markdownText'

describe('markdownToPlainText', () => {
  it('空输入返回空字符串', () => {
    expect(markdownToPlainText('')).toBe('')
  })

  it('保留代码块内容与缩进，仅去掉围栏', () => {
    const md = ['```bash', 'ls -la', '  cd /data', '```'].join('\n')
    expect(markdownToPlainText(md)).toBe('ls -la\n  cd /data')
  })

  it('去掉列表标记但保留缩进', () => {
    const md = ['- 第一项', '  - 第二项', '1. 第三项'].join('\n')
    expect(markdownToPlainText(md)).toBe('第一项\n  第二项\n第三项')
  })

  it('去掉标题标记', () => {
    expect(markdownToPlainText('## 分析结论')).toBe('分析结论')
  })

  it('链接保留文字并追加地址', () => {
    expect(markdownToPlainText('参见 [文档](https://example.com/a)')).toBe(
      '参见 文档 (https://example.com/a)'
    )
  })

  it('图片退化为替代文本', () => {
    expect(markdownToPlainText('![架构图](/tmp/a.png)')).toBe('架构图')
  })

  it('去掉加粗与斜体标记', () => {
    expect(markdownToPlainText('**重点** 与 *强调*')).toBe('重点 与 强调')
  })

  it('去掉行内代码的反引号', () => {
    expect(markdownToPlainText('执行 `ls -la` 查看')).toBe('执行 ls -la 查看')
  })

  it('解码常见 HTML 实体', () => {
    expect(markdownToPlainText('&lt;a&gt; &amp; &quot;b&quot;')).toBe('<a> & "b"')
  })

  it('引用块去掉引用符号', () => {
    expect(markdownToPlainText('> 风险提示')).toBe('风险提示')
  })

  it('去掉围栏式水平线', () => {
    expect(markdownToPlainText('上\n\n---\n\n下')).toBe('上\n\n下')
  })
})
