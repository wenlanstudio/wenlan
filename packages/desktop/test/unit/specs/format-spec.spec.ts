import { readFileSync } from 'fs'
import { resolve } from 'path'
import { describe, expect, it } from 'vitest'
import {
  FORMAT_PRESETS,
  FORMAT_SLOTS,
  THESIS_PRESET,
  applyFormatVars,
  formatToCssVars,
  formatToJson,
  formatVars,
  parseFormatSpec,
  splitFontFamily
} from '@/util/formatSpec'

describe('format spec 解析器', () => {
  it('无 frontmatter / 无 format 声明 → null（走原始样式，不套论文排版）', () => {
    for (const md of ['正文', '---\ntitle: X\n---\n正文']) {
      expect(parseFormatSpec(md)).toBeNull()
    }
  })

  it('format 块只写覆盖项、不写 preset → 仍以 thesis 为底', () => {
    const spec = parseFormatSpec('---\nformat:\n  body:\n    font-size: 13pt\n---\n正文')!
    expect(spec.name).toBe('thesis')
    expect(spec.styles.body['font-size']).toBe('13pt')
    expect(spec.styles.body['line-height']).toBe('1.5')
  })

  it('format: thesis 简写 → thesis 预设', () => {
    const spec = parseFormatSpec('---\nformat: thesis\n---\n正文')!
    expect(spec.name).toBe('thesis')
    expect(spec.styles.table['border-top']).toContain('1.5pt')
  })

  it('多行块：preset + 逐 slot 覆盖，未覆盖项继承预设', () => {
    const md = `---
format:
  preset: thesis
  body:
    font-size: 14pt
    text-indent: 2ch
  h1:
    text-align: left
---
正文`
    const spec = parseFormatSpec(md)!
    expect(spec.name).toBe('thesis')
    expect(spec.styles.body['font-size']).toBe('14pt')
    expect(spec.styles.body['font-family']).toBe(THESIS_PRESET.body['font-family']) // 继承
    expect(spec.styles.body['line-height']).toBe('1.5') // 继承
    expect(spec.styles.h1['text-align']).toBe('left')
    expect(spec.styles.h1['font-size']).toBe('16pt') // 继承
  })

  it('覆盖不会污染预设（每次返回新对象）', () => {
    parseFormatSpec('---\nformat:\n  body:\n    font-size: 99pt\n---\n正文')
    expect(THESIS_PRESET.body['font-size']).toBe('12pt')
    expect(FORMAT_PRESETS.thesis.body['font-size']).toBe('12pt')
  })

  it('未知 preset 名 → 回退 thesis', () => {
    const spec = parseFormatSpec('---\nformat: nonexistent\n---\n正文')!
    expect(spec.name).toBe('thesis')
    expect(spec.styles.body['font-size']).toBe('12pt')
  })

  it('带引号的值与 slot 外同级键不误吃', () => {
    const md = `---
title: 论文
format:
  h1:
    font-family: "SimHei"
---
正文`
    const spec = parseFormatSpec(md)!
    expect(spec.styles.h1['font-family']).toBe('SimHei')
    expect((spec.styles.body as Record<string, string>)['title']).toBeUndefined()
  })

  it('未知槽名 h5 不把属性错挂到上一个槽', () => {
    const md = `---
format:
  body:
    font-size: 12pt
  h5:
    font-size: 13pt
---
正文`
    const spec = parseFormatSpec(md)!
    expect(spec.styles.body['font-size']).toBe('12pt')
    expect((spec.styles.body as Record<string, string>)['h5']).toBeUndefined()
    expect((spec.styles as Record<string, unknown>)['h5']).toBeUndefined()
  })
})

describe('format spec 编译输出', () => {
  it('CSS 变量：text-indent 2ch → 2em（语义字符 → CSS em）', () => {
    const css = formatToCssVars(parseFormatSpec('---\nformat: thesis\n---\n正文')!)
    expect(css).toContain('--fmt-body-text-indent: 2em;')
    expect(css).toContain('--fmt-body-font-size: 12pt;')
    expect(css).toContain('--fmt-h1-text-align: center;')
  })

  it('CSS 变量：非 ch 的 text-indent 原样', () => {
    const spec = parseFormatSpec('---\nformat:\n  body:\n    text-indent: 24pt\n---\n正文')!
    expect(formatToCssVars(spec)).toContain('--fmt-body-text-indent: 24pt;')
  })

  it('JSON 序列化含全部 slot 与 name', () => {
    const json = JSON.parse(formatToJson(parseFormatSpec('---\nformat: thesis\n---\n正文')!))
    expect(json.name).toBe('thesis')
    for (const slot of FORMAT_SLOTS) expect(json.styles[slot]).toBeDefined()
  })

  it('cover 块：解析顶层缩进映射（去引号、未知名保留），未声明时无 cover 字段', () => {
    const md = `---
title: 论文
format: thesis
cover:
  school: 信阳师范大学
  college: "计算机与信息技术学院"
  advisor: '李四 教授'
  custom-key: 自定义
---
正文`
    const spec = parseFormatSpec(md)!
    expect(spec.cover).toEqual({
      school: '信阳师范大学',
      college: '计算机与信息技术学院',
      advisor: '李四 教授',
      'custom-key': '自定义'
    })
    expect(parseFormatSpec('---\nformat: thesis\n---\n正文')!.cover).toBeUndefined()
  })

  it('空 cover 块（无缩进子项）不产生 cover 字段', () => {
    const spec = parseFormatSpec('---\nformat: thesis\ncover:\n---\n正文')!
    expect(spec.cover).toBeUndefined()
  })

  it('paper 只认顶层键：letter / a4 归一，未写为 undefined（docx 侧兜底 a4）', () => {
    expect(parseFormatSpec('---\npaper: Letter\nformat: thesis\n---\n正文')!.paper).toBe('letter')
    expect(parseFormatSpec('---\npaper: a4\nformat: thesis\n---\n正文')!.paper).toBe('a4')
    expect(parseFormatSpec('---\nformat: thesis\n---\n正文')!.paper).toBeUndefined()
  })

  it('formatToJson 带上 cover 与 paper，供 finish_docx.py 消费', () => {
    const md = '---\npaper: a4\nformat: thesis\ncover:\n  school: X大学\n---\n正文'
    const json = JSON.parse(formatToJson(parseFormatSpec(md)!))
    expect(json.paper).toBe('a4')
    expect(json.cover).toEqual({ school: 'X大学' })
    expect(json.styles.body['font-size']).toBe('12pt')
  })

  it('splitFontFamily 拆分并去空', () => {
    expect(splitFontFamily('Times New Roman, SimSun')).toEqual(['Times New Roman', 'SimSun'])
    expect(splitFontFamily('  SimHei  ')).toEqual(['SimHei'])
    expect(splitFontFamily(undefined)).toEqual([])
  })

  it('formatVars 返回变量表，覆盖项落在最终值上', () => {
    const vars = formatVars(
      parseFormatSpec('---\nformat:\n  body:\n    font-size: 14pt\n---\n正文')!
    )
    expect(vars['--fmt-body-font-size']).toBe('14pt')
    expect(vars['--fmt-body-text-indent']).toBe('2em') // 2ch → 2em
    expect(vars['--fmt-h1-font-size']).toBe('16pt') // 继承预设
  })

  it('formatToCssVars 支持自定义选择器（PDF 用 .markdown-body 作用域）', () => {
    const css = formatToCssVars(parseFormatSpec('---\nformat: thesis\n---\n正文')!, '.markdown-body')
    expect(css.startsWith('.markdown-body {')).toBe(true)
  })

  it('applyFormatVars 幂等：删掉的覆盖项不残留', () => {
    const store: Record<string, string> = {}
    const el = {
      style: {
        setProperty: (k: string, v: string) => {
          store[k] = v
        },
        removeProperty: (k: string) => {
          delete store[k]
        }
      }
    }
    const withOverride = '---\nformat:\n  body:\n    font-size: 14pt\n---\n正文'
    applyFormatVars(el as unknown as HTMLElement, withOverride)
    expect(store['--fmt-body-font-size']).toBe('14pt')
    applyFormatVars(el as unknown as HTMLElement, '---\nformat:\n  h1:\n    text-align: left\n---\n正文')
    expect(store['--fmt-body-font-size']).toBe('12pt')
    expect(store['--fmt-h1-text-align']).toBe('left')
  })
})

/**
 * 契约测试：THESIS_PRESET 的每个键都必须在 thesis.theme.css 里有对应的
 * var(--fmt-<slot>-<prop>, …) 消费点——防「fm 写了、CSS 没读」的静默空转
 * （审计清单的核心指控），新增预设键而忘了改主题 CSS 会在此直接红。
 */
describe('thesis.theme.css 与 THESIS_PRESET 契约', () => {
  const cssPath = resolve(
    process.cwd(),
    'src/renderer/src/assets/themes/export/thesis.theme.css'
  )
  const css = readFileSync(cssPath, 'utf8')

  it('预设每个键都有 --fmt-* 变量消费点（带默认值回落）', () => {
    const missing: string[] = []
    for (const slot of FORMAT_SLOTS) {
      for (const prop of Object.keys(THESIS_PRESET[slot])) {
        const token = `var(--fmt-${slot}-${prop},`
        if (!css.includes(token)) missing.push(token)
      }
    }
    expect(missing).toEqual([])
  })

  it('关键预设值以 fallback 形式保留（未注入变量时视觉不变）', () => {
    expect(css).toContain('var(--fmt-body-font-size, 12pt)')
    expect(css).toContain('var(--fmt-h1-font-size, 16pt)')
    expect(css).toContain('var(--fmt-table-border-top, 1.5pt solid #000)')
  })
})
