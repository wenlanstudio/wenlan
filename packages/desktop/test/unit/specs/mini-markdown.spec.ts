/**
 * miniMarkdown 渲染器：AI 回答气泡的轻量渲染（v0.5）。
 * 覆盖常用语法 + 转义优先 + DOMPurify 兜底（AI 输出不可信）。
 */
import { describe, it, expect } from 'vitest'
import { renderMiniMarkdown } from '../../../src/renderer/src/util/miniMarkdown'

describe('miniMarkdown', () => {
  it('renders headings, bold, inline code and lists', () => {
    const html = renderMiniMarkdown(
      '## 结论\n\n**重要**：先装 `zookeeper`，然后：\n\n1. 解压\n2. 配置 zoo.cfg\n'
    )
    expect(html).toContain('<h2>结论</h2>')
    expect(html).toContain('<strong>重要</strong>')
    expect(html).toContain('<code>zookeeper</code>')
    expect(html).toContain('<ol>')
    expect(html).toContain('<li>解压</li>')
  })

  it('renders fenced code blocks escaped without inline formatting inside', () => {
    const html = renderMiniMarkdown('```bash\nscp **not-bold** `x` <f>\n```')
    expect(html).toContain('<pre><code>')
    // 转义优先：代码块里的尖括号必须是实体，** 与 ` 保持字面。
    expect(html).toContain('&lt;f&gt;')
    expect(html).not.toContain('<strong>')
    expect(html).not.toContain('<code>x</code>')
  })

  it('renders tables', () => {
    const html = renderMiniMarkdown('| 端口 | 用途 |\n| --- | --- |\n| 2181 | 客户端 |\n')
    expect(html).toContain('<table>')
    expect(html).toContain('<th>端口</th>')
    expect(html).toContain('<td>2181</td>')
  })

  it('escapes html injection; javascript: links never become anchors', () => {
    const html = renderMiniMarkdown('<img src=x onerror=alert(1)> [x](javascript:alert(1))')
    // 转义优先：注入标签整段变纯文本实体，事件属性只以实体形式存在。
    expect(html).toContain('&lt;img src=x')
    expect(html).not.toContain('<img')
    expect(html).not.toContain('href="javascript:')
  })

  it('renders blockquotes and links safely', () => {
    const html = renderMiniMarkdown('> 引用一行\n\n[官网](https://example.com)')
    expect(html).toContain('<blockquote>')
    expect(html).toContain('href="https://example.com"')
    expect(html).toContain('rel="noopener noreferrer"')
  })
})
