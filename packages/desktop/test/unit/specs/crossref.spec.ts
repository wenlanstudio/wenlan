import path from 'path'
import { describe, expect, it } from 'vitest'
import type { PandocReaderExtensions } from 'main_renderer/utils/pandoc'
import {
  crossrefInstallGuide,
  crossrefOverrideCandidates,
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

describe('docx reader 对齐 gfm 默认扩展（有 --list-extensions 时）', () => {
  // 与 pandoc 3.8.3 实测同形：gfm 不列 header_attributes 等，markdown 默认全开。
  const EXTENSIONS: PandocReaderExtensions = {
    gfm: new Map<string, boolean>([
      ['pipe_tables', true],
      ['strikeout', true],
      ['footnotes', true],
      ['tex_math_dollars', true],
      ['tex_math_gfm', true],
      ['emoji', true],
      ['gfm_auto_identifiers', true],
      ['smart', false],
      ['fenced_divs', false],
      ['superscript', false],
      ['subscript', false],
      ['attributes', false]
    ]),
    markdown: new Map<string, boolean>([
      ['pipe_tables', true],
      ['strikeout', true],
      ['footnotes', true],
      ['tex_math_dollars', true],
      ['tex_math_single_backslash', false],
      ['tex_math_double_backslash', false],
      ['emoji', false],
      ['gfm_auto_identifiers', false],
      ['auto_identifiers', true],
      ['smart', true],
      ['fenced_divs', true],
      ['definition_lists', true],
      ['raw_tex', true],
      ['superscript', true],
      ['subscript', true],
      ['header_attributes', true],
      ['table_attributes', true],
      ['table_captions', true],
      ['fenced_code_attributes', true],
      ['fenced_code_blocks', true],
      ['backtick_code_blocks', true],
      ['link_attributes', true],
      ['inline_code_attributes', true],
      ['implicit_figures', true],
      ['citations', true],
      ['intraword_underscores', true],
      ['escaped_line_breaks', true]
    ])
  }

  it('gfm → gfm 形态的 markdown，且强制开启论文/交叉引用语法', () => {
    const reader = docxReaderFrom('gfm', EXTENSIONS)
    expect(reader.startsWith('markdown')).toBe(true)
    // gfm 关掉、markdown 默认开的，逐项关掉
    expect(reader).toContain('-smart')
    expect(reader).toContain('-fenced_divs')
    expect(reader).toContain('-definition_lists')
    expect(reader).toContain('-raw_tex')
    expect(reader).toContain('-superscript')
    expect(reader).toContain('-subscript')
    expect(reader).toContain('-auto_identifiers')
    // gfm 开、markdown 默认关的，逐项打开
    expect(reader).toContain('+emoji')
    expect(reader).toContain('+gfm_auto_identifiers')
    // 论文需要、gfm 不认的 pandoc-markdown 语法一律钉成开：markdown 默认已开着，
    // 所以不该出现任何反向旗标
    for (const name of [
      'header_attributes',
      'table_attributes',
      'table_captions',
      'fenced_code_attributes',
      'fenced_code_blocks',
      'backtick_code_blocks',
      'link_attributes',
      'inline_code_attributes',
      'implicit_figures',
      'citations',
      'intraword_underscores',
      'escaped_line_breaks'
    ]) {
      expect(reader).not.toContain(`-${name}`)
      expect(reader).not.toContain(`+${name}`)
    }
    // 两边默认一致的项不加旗标；markdown 不认的 gfm 专属名不能出现
    expect(reader).not.toMatch(/[+-]pipe_tables/)
    expect(reader).not.toMatch(/tex_math_gfm|[+]attributes|[+]alerts|sourcepos/)
  })

  it('用户显式开关优先于 gfm 默认', () => {
    const reader = docxReaderFrom('gfm+superscript+subscript-footnotes', EXTENSIONS)
    expect(reader).not.toContain('superscript')
    expect(reader).not.toContain('subscript')
    expect(reader).toContain('-footnotes')
  })

  it('反斜杠数学支路产出的 markdown（gfm 形态负旗标）被重新打开论文语法', () => {
    const backslash =
      'markdown-smart-fenced_divs-superscript-subscript-header_attributes-table_captions' +
      '-implicit_figures-fenced_code_blocks-citations-link_attributes+tex_math_single_backslash'
    const reader = docxReaderFrom(backslash, EXTENSIONS)
    // markdown 默认已开着的，冲掉反向旗标后无需再写 +，等于默认开启
    for (const name of [
      'header_attributes',
      'table_attributes',
      'table_captions',
      'implicit_figures',
      'fenced_code_blocks',
      'citations',
      'link_attributes'
    ]) {
      expect(reader).not.toContain(`-${name}`)
    }
    expect(reader).toContain('+tex_math_single_backslash')
    expect(reader).toContain('-smart')
    expect(reader).toContain('-fenced_divs')
    expect(reader).not.toContain('tex_math_gfm')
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

describe('crossref override 路径归一（真机实测：env 常填成安装目录）', () => {
  const asDir = () => ({ isDirectory: () => true })
  const asFile = () => ({ isDirectory: () => false })

  it('填 pandoc 安装目录 → 补出 pandoc-crossref(.exe) 两个候选', () => {
    const dir = 'D:\\Program Files\\pandoc-3.8.3'
    expect(crossrefOverrideCandidates(dir, asDir)).toEqual([
      path.join(dir, 'pandoc-crossref.exe'),
      path.join(dir, 'pandoc-crossref')
    ])
  })

  it('填完整 exe 路径 → 原样返回，不追加候选', () => {
    const exe = 'D:\\tools\\pandoc-crossref.exe'
    expect(crossrefOverrideCandidates(exe, asFile)).toEqual([exe])
  })

  it('去首尾空白与成对引号', () => {
    expect(crossrefOverrideCandidates('  "D:\\tools\\pandoc-crossref.exe"  ', asFile)).toEqual([
      'D:\\tools\\pandoc-crossref.exe'
    ])
  })

  it('路径不存在（stat 抛错）→ 原样交给校验判定，不擅自回退', () => {
    expect(
      crossrefOverrideCandidates('D:\\nope', () => {
        throw new Error('ENOENT')
      })
    ).toEqual(['D:\\nope'])
  })

  it('空串 → 无候选', () => {
    expect(crossrefOverrideCandidates('', asDir)).toEqual([])
  })
})

describe('crossref 安装指引', () => {
  it('未找到：给出下载链接、匹配版本、放置目录与设置页入口', () => {
    const guide = crossrefInstallGuide(
      '3.8.3',
      { crossrefVersion: null, builtWithPandoc: null },
      'win32'
    )
    expect(guide).toContain('pandoc-crossref')
    expect(guide).toContain('https://github.com/lierdakil/pandoc-crossref/releases')
    expect(guide).toContain('built with Pandoc v3.8')
    expect(guide).toContain('pandoc.exe 同目录')
    expect(guide).toContain('设置 → 常规 → Pandoc 转换')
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
