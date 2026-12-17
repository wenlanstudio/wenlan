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
  'code'
] as const

export type FormatSlot = (typeof FORMAT_SLOTS)[number]

/** slot → CSS 属性名 → 值。属性名保留 CSS 拼写，两个后端各自翻译。 */
export type FormatStyles = Record<FormatSlot, Record<string, string>>

export interface FormatSpec {
  /** 预设名（thesis 等），无预设声明时也是 'thesis'（默认）。 */
  name: string
  styles: FormatStyles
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
    'text-indent': '0',
    margin: '12pt 0 6pt'
  },
  table: {
    'font-size': '10.5pt',
    'text-align': 'center',
    'border-top': '1.5pt solid #000',
    'border-bottom': '0.75pt solid #000'
  },
  caption: {
    'font-size': '10.5pt',
    'text-align': 'center',
    'text-indent': '0'
  },
  blockquote: {
    margin: '0 2em',
    'text-indent': '0',
    'border-left': 'none'
  },
  code: {
    'font-size': '10.5pt'
  }
}

/** 已知预设表。未来加 academic/liber 时在此注册，解析器不认未知名则回退 thesis。 */
export const FORMAT_PRESETS: Readonly<Record<string, FormatStyles>> = Object.freeze({
  thesis: THESIS_PRESET
})

const isSlot = (key: string): key is FormatSlot =>
  (FORMAT_SLOTS as readonly string[]).includes(key)

/** 解析 `format:` 起始的多行块，返回预设名 + 逐 slot 覆盖项。 */
const parseFormatBlock = (
  lines: string[],
  start: number,
  baseIndent: number
): { preset: string | null; overrides: Partial<FormatStyles> } => {
  const overrides: Partial<FormatStyles> = {}
  let preset: string | null = null
  let currentSlot: FormatSlot | null = null
  let slotIndent = -1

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

    // slot 行（值为空，或比属性行浅）：只认已知 slot 名
    if (isSlot(key) && (!value || indent <= slotIndent || slotIndent === -1)) {
      currentSlot = key
      slotIndent = indent
      overrides[key] = {}
      continue
    }
    if (key === 'preset' && value) {
      preset = value.toLowerCase()
      continue
    }
    // 与 slot 同级的未知键（h5: 这类未登记槽）：断开上一个槽。
    // 否则它下面的属性行会静默错挂到前一个已知槽（h5.font-size 覆盖 body）。
    if (currentSlot && indent <= slotIndent) {
      currentSlot = null
      slotIndent = -1
      continue
    }
    // 属性行：缩进必须比 slot 行深；挂在最近的已知 slot 上。
    // slot 外的一律忽略（防止误吃 title 等同级键）。
    if (currentSlot && value && indent > slotIndent) {
      overrides[currentSlot]![key] = value
    }
  }
  return { preset, overrides }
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

    if (inline) {
      // format: thesis —— 纯预设简写
      name = inline.toLowerCase()
    } else {
      const block = parseFormatBlock(lines, i, indent)
      if (block.preset) name = block.preset
      overrides = block.overrides
    }

    const base = FORMAT_PRESETS[name] ?? THESIS_PRESET
    if (name !== 'thesis' && !FORMAT_PRESETS[name]) name = 'thesis'
    const styles = cloneStyles(base)
    for (const slot of FORMAT_SLOTS) {
      const patch = overrides[slot]
      if (patch) Object.assign(styles[slot], patch)
    }
    const spec: FormatSpec = { name, styles }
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
export const formatToJson = (spec: FormatSpec): string => JSON.stringify(spec, null, 2)

/** 字体列表：fm 里的逗号串 → 数组（Times New Roman, SimSun → ['Times New Roman','SimSun']）。 */
export const splitFontFamily = (value: string | undefined): string[] =>
  (value ?? '')
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean)
