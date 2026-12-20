"use strict"

/**
 * core/quiz/parse.js — 从渲染后的 DOM 读出题卡（放映宿主用）。
 *
 * 题目唯一载体是 JSON 题面围栏；core/quiz/fence.js 在 token 流把题面展开成
 * data-md2s-quiz* 属性。这里只负责从 DOM 把题干/选项/答案读回结构化对象，
 * 不认任何作者侧标记，也不注册 markdown-it 规则。
 *
 * 选项字母前缀与 muya 显示层共用 @wenlanstudio/quiz-spec 剥除——放映浮层自带
 * A/B/C 字母，不能把讲义里生成的 "A. " 再显示一遍。
 *
 * 产出：{qid, kind, stem, options, answer, answerText, limitSec, stemEl, optionsEl}[]；
 * answer 是 scan 已归一的 0 基序号（或 null），与发布门同口径。
 */

const { stripOptionPrefix } = require("@wenlanstudio/quiz-spec")

const ATTR_QUIZ = "data-md2s-quiz"
const ATTR_META = "data-md2s-quiz-meta"
const ATTR_OPTIONS = "data-md2s-quiz-options"

/**
 * 元素的「人话文本」。
 *
 * KaTeX 渲染一个公式会输出三份内容（MathML 无障碍层 + katex-html 可见层 +
 * annotation 里的 TeX 原文），直接取 textContent 会把公式重复三遍——放映页
 * 看着正常，可题目发到学生手机上就成了 `n(n+1)n(n+1)n(n+1)`。把每个
 * .katex 节点换回 `$<annotation>$`，文本侧就恢复成作者写的 TeX。
 *
 * C 阶段放映宿主会在题干里插入 .md2s-quiz-launch 按钮；重复读取时按钮文字
 * 不能被当成题干的一部分，先摘掉。
 */
function textOf(el) {
  if (!el) return ""
  const clone = el.cloneNode(true)
  for (const node of [...clone.querySelectorAll(".md2s-quiz-launch")]) node.remove()
  if (!clone.querySelector(".katex")) {
    return (clone.textContent || "").trim()
  }
  for (const node of [...clone.querySelectorAll(".katex")]) {
    const tex = node.querySelector("annotation")?.textContent || ""
    node.replaceWith(clone.ownerDocument.createTextNode(tex ? `$${tex}$` : ""))
  }
  return (clone.textContent || "").trim()
}

/**
 * 从渲染产物（DOM）里读出一道题。
 *
 * @param {Document|Element} root
 * @returns {Array<{qid:string, kind:string, stem:string, options:string[], answer:number|number[]|null,
 *                  answerText:string|null, limitSec:number, stemEl:Element, optionsEl:Element}>}
 */
function readQuizzes(root) {
  if (!root?.querySelectorAll) return []
  // 题号是自造的小标识（q1/q2 或作者给的 id），但仍按 CSS 属性选择器的规矩转义一次，
  // 不然作者写个带引号的 id 就会把选择器拼坏（Node 侧没有 CSS.escape，不能依赖它）。
  const attrValue = s => String(s).replace(/["\\]/g, "\\$&")
  const out = []
  for (const stemEl of root.querySelectorAll(`[${ATTR_QUIZ}]`)) {
    const qid = stemEl.getAttribute(ATTR_QUIZ)
    const optionsEl = root.querySelector(`[${ATTR_OPTIONS}="${attrValue(qid)}"]`)
    let meta = {}
    try { meta = JSON.parse(stemEl.getAttribute(ATTR_META) || "{}") } catch { meta = {} }
    const options = optionsEl
      ? [...optionsEl.children]
        .filter(el => el.tagName === "LI")
        .map(el => stripOptionPrefix(textOf(el)).text)
        .filter(Boolean)
      : []
    out.push({
      qid,
      kind: meta.kind || meta.type || "single",
      stem: textOf(stemEl),
      options,
      answer: Number.isInteger(meta.answer) || Array.isArray(meta.answer) ? meta.answer : null,
      answerText: typeof meta.answerText === "string" ? meta.answerText : null,
      limitSec: Number(meta.limit) > 0 ? Number(meta.limit) : 30,
      stemEl,
      optionsEl,
    })
  }
  return out
}

module.exports = { readQuizzes, ATTR_QUIZ, ATTR_META, ATTR_OPTIONS }
