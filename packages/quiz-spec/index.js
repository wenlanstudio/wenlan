'use strict'

/**
 * quiz-spec — JSON 题卡的纯数据语义内核。
 *
 * 这里只回答「这道题是什么」：题型、题干、选项、答案、教学元数据与问题码。
 * 不碰 DOM、不碰 markdown-it、不碰 WS；muya 显示层、md2slides 发布门、
 * 未来的 deck/quiz-h5 都从这一份结果投影自己的视图。
 */

const FENCE_DEFAULT_TYPE = Object.freeze({
  'quiz-single': 'single',
  'quiz-multi': 'multi',
  'quiz-fill': 'fill',
  'quiz-essay': 'essay',
})

const QUIZ_JSON_FENCE_TYPE = FENCE_DEFAULT_TYPE

const JSON_ANSWER_HINT = Object.freeze({
  single: 'single 只认单个大写字母 "A"–"F"',
  multi: 'multi 只认大写字母串 "AB"（不收数组、数字或数字串）',
  judge: 'judge 只认布尔 true / false',
  fill: 'fill 只认答案文本字符串',
  essay: 'essay 可省；写了只认文本字符串',
})

const ASSIGNMENT = /^\s*(?:(?:const|let|var)\s+[\w$]+|[\w$]+(?:\.[\w$]+)*)\s*=(?!=)/

function stripAssignment (src) {
  return String(src ?? '').replace(ASSIGNMENT, '').trim()
}

function skipString (src, start) {
  const quote = src[start]
  let i = start + 1
  while (i < src.length) {
    if (src[i] === '\\') {
      i += 2
      continue
    }
    if (src[i] === quote) return i + 1
    i++
  }
  return src.length
}

const SIMPLE_ESCAPES = Object.freeze({
  n: '\n',
  t: '\t',
  r: '\r',
  b: '\b',
  f: '\f',
  v: '\v',
  0: '\0',
})

function jsonFromSingleQuoted (run) {
  let value = ''
  let i = 1
  while (i < run.length - 1) {
    const ch = run[i]
    if (ch !== '\\') {
      value += ch
      i++
      continue
    }
    const next = run[i + 1]
    if (next === undefined) return run
    if (next in SIMPLE_ESCAPES) {
      value += SIMPLE_ESCAPES[next]
      i += 2
      continue
    }
    switch (next) {
      case 'x': {
        const hex = run.slice(i + 2, i + 4)
        if (!/^[0-9a-f]{2}$/i.test(hex)) return run
        value += String.fromCharCode(Number.parseInt(hex, 16))
        i += 4
        break
      }
      case 'u': {
        if (run[i + 2] === '{') {
          const end = run.indexOf('}', i + 3)
          const hex = end === -1 ? '' : run.slice(i + 3, end)
          if (!/^[0-9a-f]+$/i.test(hex)) return run
          const codePoint = Number.parseInt(hex, 16)
          if (codePoint > 0x10ffff) return run
          value += String.fromCodePoint(codePoint)
          i = end + 1
        } else {
          const hex = run.slice(i + 2, i + 6)
          if (!/^[0-9a-f]{4}$/i.test(hex)) return run
          value += String.fromCharCode(Number.parseInt(hex, 16))
          i += 6
        }
        break
      }
      case '\n':
      case '\r':
        i += next === '\r' && run[i + 2] === '\n' ? 3 : 2
        break
      default:
        value += next
        i += 2
    }
  }
  return JSON.stringify(value)
}

const IDENTIFIER = /^[A-Z_$][\w$]*/i

function trackStructure (ch, state, out) {
  switch (ch) {
    case '{':
      state.stack.push('object')
      state.expectKey = true
      state.comma = -1
      break
    case '[':
      state.stack.push('array')
      state.expectKey = false
      state.comma = -1
      break
    case '}':
    case ']':
      if (state.comma !== -1) {
        out.splice(state.comma, 1)
        state.comma = -1
      }
      state.stack.pop()
      state.expectKey = false
      break
    case ':':
      state.expectKey = false
      state.comma = -1
      break
    case ',':
      state.comma = out.length - 1
      state.expectKey = state.stack[state.stack.length - 1] === 'object'
      break
    default:
      if (!/\s/.test(ch)) state.comma = -1
  }
}

/**
 * 把 JS 对象字面量里合法而 JSON 不收的写法改写成 JSON：注释、尾逗号、
 * 无引号键、单引号字符串。逐字符扫描，URL 中的 `//` 不会被误删。
 */
function relaxJson (src) {
  const text = String(src ?? '')
  const out = []
  const state = { stack: [], comma: -1, expectKey: false }
  let i = 0

  while (i < text.length) {
    const ch = text[i]
    if (ch === '"' || ch === "'") {
      const end = skipString(text, i)
      out.push(ch === '"' ? text.slice(i, end) : jsonFromSingleQuoted(text.slice(i, end)))
      i = end
      state.comma = -1
      continue
    }
    if (ch === '/' && text[i + 1] === '/') {
      while (i < text.length && text[i] !== '\n') i++
      continue
    }
    if (ch === '/' && text[i + 1] === '*') {
      const end = text.indexOf('*/', i + 2)
      i = end === -1 ? text.length : end + 2
      continue
    }
    const name = state.expectKey ? IDENTIFIER.exec(text.slice(i))?.[0] : undefined
    if (name) {
      out.push(`"${name}"`)
      i += name.length
      state.expectKey = false
      state.comma = -1
      continue
    }
    out.push(ch)
    i++
    trackStructure(ch, state, out)
  }
  return out.join('')
}

function parseJsonBlock (code) {
  return JSON.parse(stripAssignment(relaxJson(String(code ?? '').trim())))
}

const RE_PREFIX = /^\(?([A-Fa-f])[.、)）]\s*/

/** 手打字母前缀是纯展示；返回剥净后的文字与大写字母。 */
function stripOptionPrefix (text) {
  const raw = String(text ?? '')
  const m = RE_PREFIX.exec(raw)
  if (!m) return { text: raw.trim(), letter: null }
  const rest = raw.slice(m[0].length).trim()
  if (!rest) return { text: raw.trim(), letter: null }
  return { text: rest, letter: m[1].toUpperCase() }
}

function jsonAnswerHint (type) {
  return JSON_ANSWER_HINT[type] ?? JSON_ANSWER_HINT.single
}

/**
 * JSON 题面围栏答案归一：输出仍是书写顺序的 0 基序号/序号数组/文本。
 * single "A"–"F"、multi "AB"、judge true/false、fill/essay 文本；数字、
 * 数字串、数字数组、小写、"T"、"正确" 一律拒收。
 */
function normalizeJsonAnswer (value, type = 'single') {
  if (value == null) return null
  if (type === 'judge') return typeof value === 'boolean' ? (value ? 0 : 1) : null
  if (type === 'fill' || type === 'essay') {
    return typeof value === 'string' ? (value.trim() || null) : null
  }
  if (type === 'multi') {
    if (typeof value !== 'string' || !/^[A-F]{1,6}$/.test(value)) return null
    const indexes = [...value].map(ch => ch.charCodeAt(0) - 65)
    return new Set(indexes).size === indexes.length ? indexes : null
  }
  if (typeof value !== 'string' || !/^[A-F]$/.test(value)) return null
  return value.charCodeAt(0) - 65
}

function normalizeDifficulty (value) {
  if (typeof value === 'number' && Number.isInteger(value) && value >= 1 && value <= 5) {
    return value
  }
  if (typeof value === 'string' && /^\d+$/.test(value.trim())) {
    const n = Number(value.trim())
    return n >= 1 && n <= 5 ? n : null
  }
  return null
}

const isPlainObject = value => !!value && typeof value === 'object' && !Array.isArray(value)

const problem = (code, message, field) => (field ? { code, message, field } : { code, message })
const failure = (code, message, extra) => ({ ok: false, code, message, ...(extra || {}) })

/**
 * JSON 题面围栏块体 → 标准题卡 spec。
 *
 * `ok:false` 仅限结构坏到无法成题：JSON 读不出/非对象/缺 stem/单选多选缺 options。
 * 其余问题进 `problems`：题目照常成题，发布门据此拒发，显示层按自己的职责
 * 选择性 throw（答案/题型笔误必须让老师看见，难度越界之类只影响徽章）。
 */
function parseQuizSpec (bodyText, fenceVerb) {
  const fenceType = FENCE_DEFAULT_TYPE[fenceVerb]
  if (!fenceType) {
    return failure('BAD_ENUM', `未知题面围栏语言 ${fenceVerb}`, { field: 'fence' })
  }

  let source
  try {
    source = JSON.parse(relaxJson(String(bodyText ?? '').trim()))
  } catch (err) {
    return failure('QUIZ_JSON_UNREADABLE', `\`\`\`${fenceVerb} 块体不是合法 JSON（${err.message}）`, {
      reason: 'syntax',
    })
  }
  if (!isPlainObject(source)) {
    return failure('QUIZ_JSON_UNREADABLE', `\`\`\`${fenceVerb} 块体必须是 JSON 对象`, {
      reason: 'object',
    })
  }

  const problems = []

  let type = fenceType
  let isJudge = false
  if (source.type != null && source.type !== fenceType) {
    if (fenceType === 'single' && source.type === 'judge') {
      isJudge = true
    } else {
      problems.push(problem('BAD_ENUM',
        `${fenceVerb} 与 JSON type「${source.type}」冲突（围栏语言即题型，judge 只写进 quiz-single）`,
        'type'))
    }
  }
  type = isJudge ? 'single' : type
  const kind = isJudge ? 'judge' : type

  const stem = typeof source.stem === 'string' ? source.stem.trim() : ''
  if (!stem) {
    return failure('QUIZ_NO_STEM', `${fenceVerb} 缺 stem（题干字符串）`, { field: 'stem' })
  }

  const takesOptions = type === 'single' || type === 'multi'
  if (isJudge && source.options != null) {
    problems.push(problem('QUIZ_JSON_FIELD', 'quiz type=judge 不收 options（正确/错误由系统补）', 'options'))
  } else if (!takesOptions && source.options != null) {
    problems.push(problem('QUIZ_JSON_FIELD', `${fenceVerb} 不收 options（fill/essay 只有题干）`, 'options'))
  }
  const optionTexts = isJudge ? ['正确', '错误'] : Array.isArray(source.options) ? source.options : []
  const options = optionTexts.map(raw => stripOptionPrefix(String(raw)))
  if (takesOptions && options.length === 0) {
    return failure('QUIZ_NO_OPTIONS', `${fenceVerb} 缺 options（选项字符串数组）`, { field: 'options' })
  }
  if (takesOptions && options.length) {
    const atLeast = type === 'multi' ? 3 : 2
    if (options.length < atLeast) {
      problems.push(problem('QUIZ_JSON_FIELD',
        `${fenceVerb} 选项不足（${type} 至少 ${atLeast} 个）`, 'options'))
    }
  }
  if (type === 'fill' && !stem.includes('______')) {
    problems.push(problem('QUIZ_JSON_FIELD', `${fenceVerb} fill 题干缺空位 ______（空位写进题干句中）`, 'stem'))
  }

  const answerType = isJudge ? 'judge' : type
  const answer = normalizeJsonAnswer(source.answer, answerType)
  if (answer === null && type !== 'essay') {
    const hint = jsonAnswerHint(answerType)
    problems.push(problem(
      source.answer == null ? 'QUIZ_NO_ANSWER' : 'QUIZ_BAD_ANSWER',
      source.answer == null ? `${fenceVerb} 缺 answer（${hint}）` : `${fenceVerb} answer 写法不合规（${hint}）`,
      'answer'
    ))
  }

  const shuffle = typeof source.shuffle === 'boolean'
    ? (source.shuffle ? 'yes' : 'no')
    : source.shuffle ?? 'yes'

  const difficulty = source.difficulty != null ? normalizeDifficulty(source.difficulty) : null
  if (source.difficulty != null && difficulty === null) {
    problems.push(problem('BAD_ENUM',
      `${fenceVerb} difficulty 只收 1-5 整数星级（1 最易、5 最难；识记≈2 / 理解≈3 / 应用≈4）`,
      'difficulty'))
  }

  const kp = []
  if (source.kp != null) {
    const kps = Array.isArray(source.kp) ? source.kp : [source.kp]
    for (const item of kps) {
      if (typeof item !== 'string' || !item.trim()) {
        problems.push(problem('QUIZ_JSON_FIELD', 'kp 须是字符串路径', 'kp'))
        continue
      }
      const path = item.trim()
      if (/\s/.test(path) || path.includes('//')) {
        problems.push(problem('QUIZ_KP_PATH',
          `kp「${path}」须是章内相对路径（/ 分层，无空白、无连续 /）`, 'kp'))
        continue
      }
      if (!kp.includes(path)) kp.push(path)
    }
  }

  let explanation = null
  if (source.explain != null) {
    if (typeof source.explain === 'string') explanation = source.explain.trim() || null
    else problems.push(problem('QUIZ_JSON_FIELD', 'explain 须是字符串', 'explain'))
  }

  const fields = {
    id: source.id == null ? null : String(source.id),
    type,
    kind,
    isJudge,
    stem,
    options,
    answer,
    point: source.point,
    limit: source.limit,
    min: source.min,
    max: source.max,
    shuffle,
    difficulty,
    kp,
    explanation,
  }

  return { ok: true, fields, spec: fields, problems }
}

module.exports = {
  FENCE_DEFAULT_TYPE,
  QUIZ_JSON_FENCE_TYPE,
  relaxJson,
  stripAssignment,
  parseJsonBlock,
  stripOptionPrefix,
  normalizeJsonAnswer,
  jsonAnswerHint,
  normalizeDifficulty,
  parseQuizSpec,
}
