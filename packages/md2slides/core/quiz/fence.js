"use strict"

/**
 * core/quiz/fence.js — JSON 题面围栏 → 题卡 DOM 属性（渲染侧唯一入口）。
 *
 * 题目唯一载体 = JSON 题面围栏（```quiz-single 一族，围栏语言即题型、info-string
 * 零参数、块体是题目 JSON）。本规则在 token 流上把 JSON 围栏展开成题干/选项
 * tokens，并直接挂 data-md2s-quiz* 属性；分页、切页续块、元素游走、IR、PPTX
 * 都从这些属性认题，不再经过任何中间标记。
 *
 * 判分口径来自 teaching-fences 的 scan()（id 内容寻址、0 基答案、judge 归一），
 * 与发布门同源；parseJsonQuizBody 负责字段归一，结构坏到无法成题时不展开，
 * 原样渲染成代码块（老师一眼看见没生效）。
 *
 * 与载荷围栏的分野（务必别混）：载荷围栏 = 块体即秘密，fencePolicy 默认 hide，
 * 学生版整块删；题面围栏 = 块体即题面，必须完整进放映/PPTX/学生版。本规则
 * 在 fencePolicy 之前把 fence token 换掉，因此 hide 表碰不到它。
 */

const { scan, QUIZ_JSON_FENCE_VERBS, parseJsonQuizBody } = require("../teaching-fences")
const { ATTR_QUIZ, ATTR_META, ATTR_OPTIONS } = require("./parse")

/** info-string：首词动词 + 参数体（JSON 围栏参数体必须为空，校验在 scan）。 */
const RE_INFO = /^\s*([A-Za-z][\w-]*)\b\s*([\s\S]*)$/

/**
 * 挂到 markdown-it 实例上。紧跟 block 规则：此时围栏已是 token，后面
 * sectionize 等规则还没搬 DOM，属性挂上去就能一路带到渲染产物。
 *
 * @param {object} instance markdown-it 实例
 * @returns {object} instance（链式）
 */
function registerQuizFence(instance) {
  instance.core.ruler.after("block", "quizFence", state => {
    // 二次解析会递归跑同一条 core 链；块体里再出现题面围栏不再展开，
    // 否则一份讲义里嵌语法示例就能把解析器带进递归。
    if (state.env && state.env.__quizFenceNested) return false

    const tokens = state.tokens
    // scan 是 id / answer / limit 的唯一权威（内容寻址、0 基口径）：
    // 按围栏开栏行反查记录，渲染侧不自带第二套编号。
    const records = new Map()
    for (const quiz of scan(state.src).quizzes) records.set(quiz.line, quiz)

    for (let i = 0; i < tokens.length; i++) {
      const token = tokens[i]
      if (token.type !== "fence") continue
      const m = RE_INFO.exec(String(token.info ?? "").trim())
      if (!m) continue
      const fenceVerb = m[1].toLowerCase()
      if (!QUIZ_JSON_FENCE_VERBS.has(fenceVerb)) continue

      const parsed = parseJsonQuizBody(String(token.content ?? ""), fenceVerb)
      if (!parsed.ok) continue
      const fields = parsed.fields
      // 选项合成带生成字母（A.–F.，与作者手写字母同观感；>6 个不编字母）。
      // 放映乱序的显示字母由平台按班生成，不取自这里的字母。
      const letterOf = idx => (idx < 6 ? `${String.fromCharCode(65 + idx)}. ` : "")
      const innerMd = fields.options.length
        ? `${fields.stem}\n\n${fields.options.map((o, idx) => `- ${letterOf(idx)}${o.text}`).join("\n")}`
        : fields.stem

      // 二次解析：同一个实例 ⇒ 同一套插件 / KaTeX / 行内规则。
      // env 是浅拷贝，避免把嵌套标记写回外层（footnote 等插件也吃 env）。
      const innerEnv = Object.assign({}, state.env || {}, { __quizFenceNested: true })
      const inner = instance.parse(innerMd, innerEnv)

      // 题干/选项在原文里没有逐行对应（源是 JSON），整块指回围栏行区间；
      // 渲染层的 data-src-* 与 IR 的 block.srcRange 据此「点击幻灯片跳源码围栏」。
      const fenceStart = token.map ? token.map[0] : 0
      const fenceEnd = token.map ? token.map[1] : fenceStart + 1
      for (const t of inner) {
        if (t.map) t.map = [fenceStart, fenceEnd]
      }
      // 内层整条 core 链已经把 inline 解析过一遍；这些 tokens 插回主流后，
      // 外层的 inline / text_join 还会再跑一次。清掉 children，把行内解析
      // 统一交给主链做一次——否则题干与每个选项的文字会渲染两遍。
      for (const t of inner) {
        if (t.type === "inline") t.children = []
      }

      // 直接挂题卡属性：题干拿 id/meta，选项列表拿同一个 id。
      // scan 不认（结构坏 / 缩进超限 / 围栏体内）时不挂，宁可当普通题面渲染。
      const rec = records.get(fenceStart + 1)
      if (rec) {
        const stemTok = inner.find(t => t.type === "paragraph_open")
        const optionsTok = inner.find(t => t.type === "bullet_list_open" || t.type === "ordered_list_open")
        // 放映抢答链只吃「题干 + 选项列表」成对出现的卡；fill/essay 没有选项，
        // 题面照常渲染但不挂题卡属性（与发布门/旧行为同口径）。
        if (stemTok && optionsTok) {
          stemTok.attrSet(ATTR_QUIZ, rec.id)
          stemTok.attrSet(ATTR_META, JSON.stringify({
            answer: rec.answer,
            answerText: typeof rec.answer === "string" ? rec.answer : null,
            limit: rec.limit,
            id: rec.id,
            kind: fields.kind,
            type: fields.type,
          }))
          optionsTok.attrSet(ATTR_OPTIONS, rec.id)
        }
      }

      tokens.splice(i, 1, ...inner)
      // Replace 1 token with inner.length tokens: the next unprocessed token
      // starts at i + inner.length; the for-loop's i++ closes that gap.
      i += inner.length - 1
    }
    return false
  })
  return instance
}

module.exports = { registerQuizFence }
