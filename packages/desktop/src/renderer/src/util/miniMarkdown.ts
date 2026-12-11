import DOMPurify from 'dompurify'

/**
 * 站内问答气泡的轻量 markdown 渲染（§4.5 v0.5）。
 *
 * 为什么不用 muya / marked：muya 是编辑器实例（重、单实例架构约束）；
 * 引 marked 要动 pnpm-lock（与并行开发冲突）。这里覆盖 AI 回答的常见语法
 * （代码块 / 行内代码 / 粗斜删 / 标题 / 列表 / 引用 / 链接 / 表格 / 分隔线），
 * 全文先 HTML 转义再做语法替换，最后 DOMPurify 兜底，AI 输出不可信。
 */

const escapeHtml = (s: string): string =>
  s
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')

/** 行内语法：在已转义文本上替换；行内代码先占位，避免内部再被格式化。 */
const renderInline = (input: string): string => {
  let s = input
  const codes: string[] = []
  s = s.replace(/`([^`]+)`/g, (_, code: string) => {
    codes.push(`<code>${code}</code>`)
    return `\uE000${codes.length - 1}\uE000`
  })
  s = s.replace(/\*\*([^*]+)\*\*/g, '<strong>$1</strong>')
  s = s.replace(/(^|[^*\w])\*([^*\n]+)\*/g, '$1<em>$2</em>')
  s = s.replace(/~~([^~]+)~~/g, '<del>$1</del>')
  s = s.replace(/\[([^\]]+)\]\((https?:\/\/[^)\s]+)\)/g,
    '<a href="$2" target="_blank" rel="noopener noreferrer">$1</a>')
  s = s.replace(/\uE000(\d+)\uE000/g, (_, i: string) => codes[Number(i)] ?? '')
  return s
}

const renderTable = (lines: string[]): string => {
  const cells = (line: string): string[] =>
    line.replace(/^\||\|\s*$/g, '').split('|').map(c => c.trim())
  const rows = lines.map(cells).filter(cells => cells.some(c => c !== ''))
  if (rows.length < 2) return ''
  const header = rows[0]
  // 第二行是分隔行（---），跳过；不校验严格对齐。
  const bodyRows = rows.slice(1).filter(row => !row.every(c => /^:?-{2,}:?$/.test(c)))
  const thead = `<thead><tr>${header.map(c => `<th>${renderInline(c)}</th>`).join('')}</tr></thead>`
  const tbody = `<tbody>${bodyRows.map(row =>
    `<tr>${row.map(c => `<td>${renderInline(c)}</td>`).join('')}</tr>`).join('')}</tbody>`
  return `<table>${thead}${tbody}</table>`
}

export const renderMiniMarkdown = (source: string): string => {
  const lines = escapeHtml(String(source || '')).split(/\r?\n/)
  const out: string[] = []
  let i = 0
  let listType: 'ul' | 'ol' | null = null
  let paragraph: string[] = []

  const closeList = (): void => {
    if (listType) {
      out.push(`</${listType}>`)
      listType = null
    }
  }
  const flushParagraph = (): void => {
    if (paragraph.length) {
      out.push(`<p>${renderInline(paragraph.join('<br>'))}</p>`)
      paragraph = []
    }
  }
  const listItemRe = /^\s*(?:[-*+]|\d+[.)])\s+(.*)$/

  while (i < lines.length) {
    const line = lines[i]

    // 围栏代码块
    const fence = /^(\s*)(`{3,}|~{3,})\s*(\S*)\s*$/.exec(line)
    if (fence) {
      flushParagraph()
      closeList()
      const marker = fence[2][0].repeat(3)
      const block: string[] = []
      i += 1
      while (i < lines.length && !new RegExp(`^\\s*${marker}`).test(lines[i])) {
        block.push(lines[i])
        i += 1
      }
      i += 1
      out.push(`<pre><code>${block.join('\n')}</code></pre>`)
      continue
    }

    // 表格：当前行含 | 且下一行是分隔行
    if (
      line.includes('|') && lines[i + 1] &&
      /^\s*\|?[\s:|-]+\|[\s:|-]*$/.test(lines[i + 1])
    ) {
      flushParagraph()
      closeList()
      const tableLines: string[] = []
      while (i < lines.length && lines[i].includes('|')) {
        tableLines.push(lines[i])
        i += 1
      }
      const table = renderTable(tableLines)
      out.push(table || `<p>${renderInline(tableLines.join(' '))}</p>`)
      continue
    }

    // 标题
    const heading = /^(#{1,6})\s+(.*)$/.exec(line)
    if (heading) {
      flushParagraph()
      closeList()
      const level = heading[1].length
      out.push(`<h${level}>${renderInline(heading[2])}</h${level}>`)
      i += 1
      continue
    }

    // 引用
    if (/^\s*&gt;\s?/.test(line)) {
      flushParagraph()
      closeList()
      const quote: string[] = []
      while (i < lines.length && /^\s*&gt;\s?/.test(lines[i])) {
        quote.push(lines[i].replace(/^\s*&gt;\s?/, ''))
        i += 1
      }
      out.push(`<blockquote>${renderInline(quote.join('<br>'))}</blockquote>`)
      continue
    }

    // 分隔线
    if (/^\s*([-*_])\s*(?:\1\s*){2,}$/.test(line)) {
      flushParagraph()
      closeList()
      out.push('<hr>')
      i += 1
      continue
    }

    // 列表
    const item = listItemRe.exec(line)
    if (item) {
      flushParagraph()
      const ordered = /^\s*\d+[.)]\s/.test(line)
      const want: 'ul' | 'ol' = ordered ? 'ol' : 'ul'
      if (listType !== want) {
        closeList()
        out.push(`<${want}>`)
        listType = want
      }
      out.push(`<li>${renderInline(item[1])}</li>`)
      i += 1
      continue
    }

    // 空行
    if (!line.trim()) {
      flushParagraph()
      closeList()
      i += 1
      continue
    }

    closeList()
    paragraph.push(line.trim())
    i += 1
  }
  flushParagraph()
  closeList()

  return DOMPurify.sanitize(out.join('\n'), {
    ALLOWED_TAGS: [
      'p', 'br', 'strong', 'em', 'del', 'code', 'pre',
      'h1', 'h2', 'h3', 'h4', 'h5', 'h6',
      'ul', 'ol', 'li', 'blockquote', 'hr', 'table', 'thead',
      'tbody', 'tr', 'th', 'td', 'a', 'span'
    ],
    ALLOWED_ATTR: ['href', 'target', 'rel']
  })
}
