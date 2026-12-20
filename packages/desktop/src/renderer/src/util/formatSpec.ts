/**
 * 文档格式 spec（docx 导出 + 纸面排版双后端的单一真相源）。
 *
 * frontmatter 的 `format:` 声明排版意图，键名走 CSS 属性名（不自造名词）：
 *
 *   format: thesis
 *
 *   format:
 *     preset: thesis
 *     body:
 *       font-family: Times New Roman, SimSun
 *       font-size: 12pt
 *       line-height: 1.5
 *       text-indent: 2ch        // 语义「2 字符」，CSS→2em，docx→w:firstLineChars=200
 *     h1:
 *       font-family: SimHei
 *       font-size: 16pt
 *       text-align: center
 *
 * 未声明 format：不走论文排版，页视图与 docx 都用文览原始（MarkText 时代）
 * 样式。显式写 `format: thesis` 或 `format:` 块才套预设，视觉不变。
 * 解析器只读缩进映射，不引 yaml 依赖（与 docMeta.ts / paperPagination.ts 同约定）。
 */

export const FORMAT_SLOTS = [
  'body',
  'h1',
  'h2',
  'h3',
  'h4',
  'table',
  'caption',
  'blockquote',
  'code',
  'bibliography',
  'keyword'
] as const

export type FormatSlot = (typeof FORMAT_SLOTS)[number]

/** slot → CSS 属性名 → 值。属性名保留 CSS 拼写，两个后端各自翻译。 */
export type FormatStyles = Record<FormatSlot, Record<string, string>>

/**
 * 页面几何（`format:` 块下的 `page:` 子块）。属性名沿用 CSS 拼写，值带单位
 * （cm/mm/pt/in），docx 收尾换算成 twips 写进 w:pgMar；header-text 由收尾
 * 写进正文节页眉。只服务 docx 链——纸面视图/PDF 仍按 paper 声明与各自
 * 默认边距，不在本次接线范围（见 view-model §5 的已知裂缝）。
 */
export interface PageSpec {
  'margin-top'?: string
  'margin-right'?: string
  'margin-bottom'?: string
  'margin-left'?: string
  gutter?: string
  'header-distance'?: string
  'footer-distance'?: string
  'header-text'?: string
  /**
   * 摘要节页码：none（默认，不显示页码）/ upperRoman（大写罗马，从 I 起）。
   * 摘要节始终写 pgNumType，便于目录节在其后连续编号——只是 none 不放页码域。
   */
  'abstract-page-number'?: 'none' | 'upperRoman'
  /**
   * 目录节是否继承摘要节的罗马页码（'true' 默认 / 'false' 从 I 重起）。
   * 摘要未启用页码时该开关无意义，目录一律从 I 起。字符串值与 page 块其它键一致。
   */
  'toc-continue-abstract'?: string
  /**
   * 是否启用 Word 的「奇偶页不同」页眉（'true' / 'false' 默认关）。
   * 开启后节从页码 1 重起时 Word 会插空白页来对齐奇偶，默认改由同一条
   * 页眉同时显示题目与章名，保证前置页无页眉且正文无空白页。
   */
  'alternate-header'?: string
}

/** 中文与西文之间空格的处理（`format:` 块下的 `typography:` 子块）。 */
export interface TypographySpec {
  /** keep（默认）= 原样保留；remove = 删除中文与英文/数字块之间的空格。 */
  'cjk-latin-space'?: 'keep' | 'remove'
}

/** 图/表题注编号（`format:` 块下的 `crossref:` 子块）。 */
export interface CrossrefSpec {
  /** chapter = 每章独立编号（图 3-2）；global = 全文顺序编号（图 2）。默认 chapter。 */
  numbering?: 'chapter' | 'global'
  /** 章标题对应的 markdown 级别，默认 2（模板里 `#` 是题目、`##` 是章）。 */
  'chapter-level'?: number
}

export interface FormatSpec {
  /** 预设名（thesis 等），无预设声明时也是 'thesis'（默认）。 */
  name: string
  styles: FormatStyles
  /** 图/表自动编号配置；未声明时按每章编号。 */
  crossref?: CrossrefSpec
  /** 中英混排空格处理；未声明时保留原样。 */
  typography?: TypographySpec
  /** thesis-lite 默认标记（页视图对未声明 format 文档的合成 spec）；finish_docx
   *  据此跳过论文结构分节（首个 h1 不再独占封面节）。 */
  lite?: boolean
  /** 页面几何覆盖项；未声明时 finish_docx.py 用 Word 常规值兜底。 */
  page?: PageSpec
  /**
   * 封面附加字段（frontmatter 顶层 `cover:` 块，键值均字符串）。仅 docx 收尾用：
   * `school` 置顶成校名大字，其余按 COVER_LABELS 译成「标签：值」排在作者与日期之间。
   */
  cover?: Record<string, string>
  /** 纸型（frontmatter 顶层的 `paper:`；docx 收尾据此设 w:pgSz，未写按 a4）。 */
  paper?: 'a4' | 'letter'
}

/**
 * 封面字段键 → 中文标签（与 AUTHORING-SPEC §1.1 的表一致）。
 * `school` 不在此表：它单独作封面上方校名大字，不打「标签：」。
 */
export const COVER_LABELS: Readonly<Record<string, string>> = Object.freeze({
  college: '学院',
  major: '专业',
  class: '班级',
  'student-id': '学号',
  advisor: '指导教师'
})

const FRONT_REG = /^---\r?\n([\s\S]*?)\r?\n---(?:\r?\n|$)/

const indentOf = (line: string): number => /^\s*/.exec(line)?.[0].length ?? 0

const unquote = (value: string): string => {
  const v = value.trim()
  // 纯行内注释（`page:  # 说明`）按空值处理，让容器行仍被识别。
  // 必须放在引号分支前：带引号的 `'#000'` 是颜色值，不是注释；
  // `1.5pt solid #000` 这类值以非 # 开头，也不会命中这里。
  if (v.startsWith('#')) return ''
  if (v.length >= 2 && ((v[0] === '"' && v.at(-1) === '"') || (v[0] === "'" && v.at(-1) === "'"))) {
    return v.slice(1, -1)
  }
  return v
}

const emptyStyles = (): FormatStyles => {
  const styles = {} as FormatStyles
  for (const slot of FORMAT_SLOTS) styles[slot] = {}
  return styles
}

const cloneStyles = (src: FormatStyles): FormatStyles => {
  const out = emptyStyles()
  for (const slot of FORMAT_SLOTS) out[slot] = { ...src[slot] }
  return out
}

/**
 * thesis 预设：本科毕业论文常见规范的最小公倍数，值搬自
 * assets/themes/export/thesis.theme.css 的 --thesis-* 变量与规则。
 * 纸型/页边距不在此（属 `paper:` 与导出对话框），这里只管排版层。
 */
export const THESIS_PRESET: FormatStyles = {
  body: {
    'font-family': 'Times New Roman, SimSun',
    'font-size': '12pt',
    'line-height': '1.5',
    'text-indent': '2ch',
    'text-align': 'justify',
    color: '#000',
    margin: '0'
  },
  h1: {
    'font-family': 'SimHei',
    'font-size': '16pt',
    'font-weight': 'bold',
    'text-align': 'center',
    'text-indent': '0',
    margin: '24pt 0 18pt'
  },
  h2: {
    'font-family': 'SimHei',
    'font-size': '14pt',
    'font-weight': 'bold',
    'text-align': 'center',
    'text-indent': '0',
    margin: '18pt 0 12pt'
  },
  h3: {
    'font-family': 'SimHei',
    'font-size': '12pt',
    'font-weight': 'bold',
    'text-indent': '0',
    margin: '12pt 0 6pt'
  },
  h4: {
    'font-family': 'SimHei',
    'font-size': '12pt',
    'font-weight': 'bold',
    // pandoc 默认 reference.docx 的 Heading 4 带斜体，四级标题必须正体
    'font-style': 'normal',
    'text-indent': '0',
    margin: '12pt 0 6pt'
  },
  table: {
    'font-size': '10.5pt',
    'text-align': 'center',
    'width': '100%',
    'border-top': '1.5pt solid #000',
    'border-bottom': '0.75pt solid #000'
  },
  caption: {
    'font-size': '10.5pt',
    'text-align': 'center',
    'text-indent': '0',
    // pandoc 默认 Caption 是斜体，论文图题/表题要正体
    'font-style': 'normal'
  },
  blockquote: {
    margin: '0 2em',
    'text-indent': '0',
    'border-left': 'none'
  },
  code: {
    'font-size': '10.5pt'
  },
  // citeproc 已在 [n] 后插入制表符（CSL second-field-align="flush"），但
  // pandoc 默认 Bibliography 样式是空的、继承 Normal 的首行缩进——这里显式
  // 用字符单位钉成悬挂，方向与正文相反；tab-stop 给制表符一个固定落点。
  bibliography: {
    'font-size': '10.5pt',
    'line-height': '1.25',
    'text-indent': '0',
    hanging: '2ch',
    'tab-stop': '2ch'
  },
  // 关键词段是摘要下的独立行，不吃正文首行缩进；标签黑体由 finish_docx.py
  // 对固定前缀 run 设置（pandoc 没有对应的官方 styleId）。
  keyword: {
    'text-indent': '0'
  }
}

/** 已知预设表。未来加 academic/liber 时在此注册，解析器不认未知名则回退 thesis。 */
export const FORMAT_PRESETS: Readonly<Record<string, FormatStyles>> = Object.freeze({
  thesis: THESIS_PRESET
})

const isSlot = (key: string): key is FormatSlot =>
  (FORMAT_SLOTS as readonly string[]).includes(key)

interface ParsedFormatBlock {
  preset: string | null
  overrides: Partial<FormatStyles>
  page?: PageSpec
  crossref?: CrossrefSpec
  typography?: TypographySpec
}

/** 解析 `format:` 起始的多行块，返回预设名、逐 slot 覆盖项与 page 几何。 */
const parseFormatBlock = (
  lines: string[],
  start: number,
  baseIndent: number
): ParsedFormatBlock => {
  const overrides: Partial<FormatStyles> = {}
  const page: PageSpec = {}
  let preset: string | null = null
  let currentSlot: FormatSlot | null = null
  let inPage = false
  let inCrossref = false
  let inTypography = false
  const crossref: CrossrefSpec = {}
  const typography: TypographySpec = {}
  let containerIndent = -1

  for (let i = start + 1; i < lines.length; i++) {
    const raw = lines[i]
    if (!raw.trim()) continue
    const indent = indentOf(raw)
    // 回到 format 块同级或更浅 → 块结束
    if (indent <= baseIndent) break
    const match = /^([A-Za-z][\w-]*)\s*:\s*(.*)$/.exec(raw.trim())
    if (!match) continue
    const key = match[1]
    const value = unquote(match[2])

    // 容器行：`page:` / `crossref:` / `typography:` 或已登记的 slot（值为空，作为父级）。
    // 新容器会顶掉上一个；同级未知键（h5: 这类未登记槽）同样断开，防止
    // 它的属性行静默错挂到前一个已知槽（h5.font-size 覆盖 body）。
    if (
      !value &&
      (key === 'page' || key === 'crossref' || key === 'typography' || isSlot(key))
    ) {
      inPage = key === 'page'
      inCrossref = key === 'crossref'
      inTypography = key === 'typography'
      currentSlot = inPage || inCrossref || inTypography ? null : (key as FormatSlot)
      if (currentSlot) overrides[currentSlot] = {}
      containerIndent = indent
      continue
    }
    if (key === 'preset' && value) {
      preset = value.toLowerCase()
      continue
    }
    if ((inPage || inCrossref || inTypography || currentSlot) && indent <= containerIndent) {
      inPage = false
      inCrossref = false
      inTypography = false
      currentSlot = null
      containerIndent = -1
      continue
    }
    // 属性行：缩进必须比容器行深；page/crossref/typography 外的一律忽略。
    if (value && indent > containerIndent) {
      if (inPage) {
        if (key === 'abstract-page-number') {
          page[key] = value === 'upperRoman' ? 'upperRoman' : 'none'
        } else if (key === 'toc-continue-abstract' || key === 'alternate-header') {
          page[key] = value === 'false' ? 'false' : 'true'
        } else {
          ;(page as Record<string, string>)[key] = value
        }
      } else if (inCrossref) {
        if (key === 'numbering') {
          crossref.numbering = value === 'global' ? 'global' : 'chapter'
        } else if (key === 'chapter-level') {
          const n = Number(value)
          if (Number.isInteger(n) && n >= 1 && n <= 6) crossref['chapter-level'] = n
        }
      } else if (inTypography) {
        if (key === 'cjk-latin-space') {
          typography['cjk-latin-space'] = value === 'remove' ? 'remove' : 'keep'
        }
      } else if (currentSlot) overrides[currentSlot]![key] = value
    }
  }
  return {
    preset,
    overrides,
    page: Object.keys(page).length ? page : undefined,
    crossref: Object.keys(crossref).length ? crossref : undefined,
    typography: Object.keys(typography).length ? typography : undefined
  }
}

/**
 * 解析 frontmatter 顶层的 `cover:` 块（缩进一层的 key: value 映射）。
 * 只认显式缩进写法：`cover:` 行无行内值，下面的属性行缩进更深。
 * 空值/无内容返回 undefined；未知键也保留（docx 侧按「原键：值」原样输出，不报错）。
 */
const parseCoverBlock = (lines: string[]): Record<string, string> | undefined => {
  const out: Record<string, string> = {}
  for (let i = 0; i < lines.length; i++) {
    const raw = lines[i]
    if (!raw.trim() || indentOf(raw) !== 0) continue
    const m = /^cover\s*:\s*(.*)$/.exec(raw.trim())
    if (!m || unquote(m[1])) continue
    for (let j = i + 1; j < lines.length; j++) {
      const sub = lines[j]
      if (!sub.trim()) continue
      if (indentOf(sub) === 0) break
      const kv = /^([A-Za-z][\w-]*)\s*:\s*(.*)$/.exec(sub.trim())
      if (!kv) continue
      const value = unquote(kv[2])
      if (value) out[kv[1]] = value
    }
    break
  }
  return Object.keys(out).length ? out : undefined
}

/**
 * 从 markdown 全文解析出最终 FormatSpec；**未声明 `format` 返回 null**，表示走
 * 文览原始（MarkText 时代）样式：页视图不挂论文主题类、docx 用 pandoc 默认
 * reference.docx，不套论文排版。显式写了 `format:`（含未知预设）才套预设，
 * 未知预设回退 thesis。
 */
export const parseFormatSpec = (markdown: string): FormatSpec | null => {
  const fm = FRONT_REG.exec(String(markdown || ''))
  if (!fm) return null

  const lines = fm[1].split(/\r?\n/)
  for (let i = 0; i < lines.length; i++) {
    const raw = lines[i]
    if (!raw.trim()) continue
    const indent = indentOf(raw)
    const match = /^format\s*:\s*(.*)$/.exec(raw.trim())
    if (!match) continue

    const inline = unquote(match[1])
    let name = 'thesis'
    let overrides: Partial<FormatStyles> = {}
    let page: PageSpec | undefined
    let crossref: CrossrefSpec | undefined
    let typography: TypographySpec | undefined

    if (inline) {
      // format: thesis —— 纯预设简写
      name = inline.toLowerCase()
    } else {
      const block = parseFormatBlock(lines, i, indent)
      if (block.preset) name = block.preset
      overrides = block.overrides
      page = block.page
      crossref = block.crossref
      typography = block.typography
    }

    const base = FORMAT_PRESETS[name] ?? THESIS_PRESET
    if (name !== 'thesis' && !FORMAT_PRESETS[name]) name = 'thesis'
    const styles = cloneStyles(base)
    for (const slot of FORMAT_SLOTS) {
      const patch = overrides[slot]
      if (patch) Object.assign(styles[slot], patch)
    }
    const spec: FormatSpec = { name, styles }
    if (crossref) spec.crossref = crossref
    if (typography) spec.typography = typography
    if (page) spec.page = page
    const cover = parseCoverBlock(lines)
    if (cover) spec.cover = cover
    // 只认顶层的 paper 键（与 paperPagination 同口径：值不分大小写）
    const topPaper = lines.find((l) => indentOf(l) === 0 && /^paper\s*:/.test(l.trim()))
    if (topPaper) {
      const value = unquote(topPaper.trim().replace(/^paper\s*:\s*/, '')).toLowerCase()
      if (value) spec.paper = value === 'letter' ? 'letter' : 'a4'
    }
    return spec
  }
  return null
}

/** CSS 变量名 → 值表（纸面/打印双作用域共用；主题 CSS 用 var(--fmt-…) 消费）。 */
export const formatVars = (spec: FormatSpec): Record<string, string> => {
  const vars: Record<string, string> = {}
  for (const slot of FORMAT_SLOTS) {
    for (const [prop, value] of Object.entries(spec.styles[slot])) {
      const cssValue =
        prop === 'text-indent' && /^\d+(\.\d+)?ch$/.test(value)
          ? `${parseFloat(value)}em` // 2ch 语义「2 字符」→ CSS 用 em（中文字宽近似）
          : value
      vars[`--fmt-${slot}-${prop}`] = cssValue
    }
  }
  return vars
}

/** CSS 后端：把 spec 编译成 CSS 变量声明文本（纸面/打印双作用域共用）。 */
export const formatToCssVars = (spec: FormatSpec, selector = ':root'): string => {
  const decls = Object.entries(formatVars(spec)).map(([k, v]) => `  ${k}: ${v};`)
  return `${selector} {\n${decls.join('\n')}\n}`
}

/** 已写进元素的内联变量键，重复应用时先清旧键（避免删掉的覆盖项残留）。 */
const appliedVars = new WeakMap<HTMLElement, string[]>()

/**
 * 把 format 变量内联挂到容器上（页视图/栏投影/主编辑器共用）。
 * 主题 CSS 的 `var(--fmt-…)` 从容器继承，改覆盖项即刻生效——与 docx 同一份 spec。
 * 未声明 format（spec=null）时清空旧变量，页面回到原始样式。
 */
export const applyFormatVars = (el: HTMLElement | null | undefined, markdown: string): void => {
  if (!el) return
  const prev = appliedVars.get(el)
  if (prev) {
    for (const key of prev) el.style.removeProperty(key)
  }
  const spec = parseFormatSpec(markdown ?? '')
  if (!spec) {
    appliedVars.delete(el)
    return
  }
  const vars = formatVars(spec)
  const keys = Object.keys(vars)
  for (const key of keys) el.style.setProperty(key, vars[key])
  appliedVars.set(el, keys)
}

/** docx 后端：把 spec 序列化成 JSON 文本，供 build_reference.py 读取。 */
/** 设置页「页面」Tab 落盘的键（与 PreferencesState 同名，结构子集）。 */
export interface DocxPagePrefs {
  docxPaper?: string
  docxMarginTop?: string
  docxMarginRight?: string
  docxMarginBottom?: string
  docxMarginLeft?: string
  docxGutter?: string
  docxHeaderDistance?: string
  docxFooterDistance?: string
  docxHeaderText?: string
  docxAbstractPageNumber?: string
  docxTocContinueAbstract?: boolean
  docxAlternateHeader?: boolean
}

/**
 * 合并导出默认：设置页 Tab 提供全局默认，文档 frontmatter 优先。
 * 返回值是新对象——spec 用于纸面视图时不能被导出默认值污染（纸面只读 styles）。
 */
export const applyPageDefaults = (spec: FormatSpec, prefs: DocxPagePrefs): FormatSpec => {
  const page: Record<string, string> = { ...(spec.page ?? {}) }
  const assign = (key: keyof PageSpec, value?: string): void => {
    if (value !== undefined && value !== '' && page[key] === undefined) page[key] = value
  }
  assign('margin-top', prefs.docxMarginTop)
  assign('margin-right', prefs.docxMarginRight)
  assign('margin-bottom', prefs.docxMarginBottom)
  assign('margin-left', prefs.docxMarginLeft)
  assign('gutter', prefs.docxGutter)
  assign('header-distance', prefs.docxHeaderDistance)
  assign('footer-distance', prefs.docxFooterDistance)
  assign('header-text', prefs.docxHeaderText)
  assign(
    'abstract-page-number',
    prefs.docxAbstractPageNumber === 'upperRoman' ? 'upperRoman' : prefs.docxAbstractPageNumber === 'none' ? 'none' : undefined
  )
  if (typeof prefs.docxTocContinueAbstract === 'boolean') {
    assign('toc-continue-abstract', String(prefs.docxTocContinueAbstract))
  }
  if (typeof prefs.docxAlternateHeader === 'boolean') {
    assign('alternate-header', String(prefs.docxAlternateHeader))
  }
  return {
    ...spec,
    page: page as PageSpec,
    paper: spec.paper ?? (prefs.docxPaper === 'letter' ? 'letter' : 'a4')
  }
}

export const formatToJson = (spec: FormatSpec): string => JSON.stringify(spec, null, 2)

/** 字体列表：fm 里的逗号串 → 数组（Times New Roman, SimSun → ['Times New Roman','SimSun']）。 */
export const splitFontFamily = (value: string | undefined): string[] =>
  (value ?? '')
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean)
