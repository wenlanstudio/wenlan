import { describe, expect, it } from 'vitest'
import {
  crossrefInstallGuide,
  docxReaderFrom,
  parseCrossrefVersion,
  parsePandocVersion,
  versionsMatch
} from 'main_renderer/utils/crossref'

describe('docx reader 转换（crossref 依赖 markdown reader 的 {#fig:id}）', () => {
  it('gfm → markdown，保留用户扩展开关', () => {
    expect(docxReaderFrom('gfm')).toBe('markdown')
    expect(docxReaderFrom('gfm-superscript+subscript-footnotes')).toBe(
      'markdown-superscript+subscript-footnotes'
    )
  })

  it('剥掉 markdown reader 不认识的 tex_math_gfm', () => {
    expect(docxReaderFrom('gfm+tex_math_gfm')).toBe('markdown')
    expect(docxReaderFrom('gfm-tex_math_gfm')).toBe('markdown')
    expect(docxReaderFrom('gfm-tex_math_dollars+tex_math_gfm')).toBe(
      'markdown-tex_math_dollars'
    )
  })

  it('非 gfm reader 原样返回', () => {
    expect(docxReaderFrom('markdown+footnotes')).toBe('markdown+footnotes')
    expect(docxReaderFrom('commonmark')).toBe('commonmark')
  })
})

describe('crossref 版本解析', () => {
  it('解析 crossref --version 首行', () => {
    const out =
      'pandoc-crossref v0.3.23 git commit 8cd17e93 (HEAD) built with Pandoc v3.8.3, pandoc-types v1.23.1 and GHC 9.8.4'
    expect(parseCrossrefVersion(out)).toEqual({
      crossrefVersion: '0.3.23',
      builtWithPandoc: '3.8.3'
    })
  })

  it('解析带后缀的 crossref 版本', () => {
    const out = 'pandoc-crossref v0.3.26b built with Pandoc v3.14, pandoc-types v1.23.1.2'
    expect(parseCrossrefVersion(out).crossrefVersion).toBe('0.3.26b')
    expect(parseCrossrefVersion(out).builtWithPandoc).toBe('3.14')
  })

  it('输出为空或格式不对 → null，不抛', () => {
    expect(parseCrossrefVersion('')).toEqual({ crossrefVersion: null, builtWithPandoc: null })
    expect(parseCrossrefVersion('random junk')).toEqual({
      crossrefVersion: null,
      builtWithPandoc: null
    })
  })
})

describe('pandoc 主版本解析', () => {
  it('解析 pandoc --version 首行', () => {
    expect(parsePandocVersion('pandoc 3.8.3\nFeatures: +server +lua')).toBe('3.8.3')
    expect(parsePandocVersion('pandoc 3.14')).toBe('3.14')
  })

  it('解析失败返回 null', () => {
    expect(parsePandocVersion('')).toBeNull()
    expect(parsePandocVersion('garbage')).toBeNull()
  })
})

describe('版本匹配（比到主.次，忽略补丁）', () => {
  it('精确匹配', () => {
    expect(versionsMatch('3.8.3', '3.8.3')).toBe(true)
  })

  it('同次版本不同补丁 → 匹配', () => {
    expect(versionsMatch('3.8.4', '3.8.3')).toBe(true)
    expect(versionsMatch('3.8.1', '3.8.2')).toBe(true)
  })

  it('跨次版本 → 不匹配（装错版本当场挡住）', () => {
    expect(versionsMatch('3.8.3', '3.14')).toBe(false)
    expect(versionsMatch('3.9.0', '3.8.3')).toBe(false)
  })

  it('任一未知 → 不匹配', () => {
    expect(versionsMatch(null, '3.8.3')).toBe(false)
    expect(versionsMatch('3.8.3', null)).toBe(false)
    expect(versionsMatch(null, null)).toBe(false)
  })
})

describe('crossref 安装指引', () => {
  it('未找到：给出下载链接、匹配版本、放置目录与环境变量', () => {
    const guide = crossrefInstallGuide(
      '3.8.3',
      { crossrefVersion: null, builtWithPandoc: null },
      'win32'
    )
    expect(guide).toContain('pandoc-crossref')
    expect(guide).toContain('https://github.com/lierdakil/pandoc-crossref/releases')
    expect(guide).toContain('built with Pandoc v3.8')
    expect(guide).toContain('pandoc.exe 同目录')
    expect(guide).toContain('WENLAN_PANDOC_CROSSREF')
    // 通知摘要只展示前 5 行，指引不能超
    expect(guide.split('\n').length).toBeLessThanOrEqual(4)
  })

  it('已找到但版本不匹配：说明现状再给指引', () => {
    const guide = crossrefInstallGuide(
      '3.8.3',
      { crossrefVersion: '0.3.26b', builtWithPandoc: '3.14' },
      'linux'
    )
    expect(guide).toContain('v0.3.26b')
    expect(guide).toContain('built with Pandoc v3.14')
    expect(guide).toContain('不匹配')
    expect(guide).toContain('/usr/local/bin')
    expect(guide).not.toContain('pandoc.exe 同目录')
    expect(guide).toContain('不匹配')
  })
})
