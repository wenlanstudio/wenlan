"use strict"

/**
 * answers.js — 答案归一（SPEC §2.1）。
 *
 * 归一目标统一为「讲义书写顺序的 0 基序号」：
 *   single：字母 A–F（忽略大小写）或 0 基序号 → 整数
 *   multi ：字母串 "AC" → 0 基序号数组（判集合相等，顺序无关）
 *   fill  ：文本原样（trim，调用方精确匹配）
 *   essay ：可省（人工批改）
 *
 * 认不出返回 null——宁可发布门报「没设答案」，也不能猜错把分判反。
 * 0 基是程序内部口径（发布门与放映 DOM 一致）；`answer` 永远指
 * 书写顺序，与选项乱序无关（SPEC §2.4：显示字母按当前顺序生成）。
 */

/**
 * @param {string|number|null} value answer 原文
 * @param {"single"|"multi"|"fill"|"essay"} [type] 题型（缺省按 single 处理）
 * @returns {number|number[]|string|null}
 */
function normalizeAnswer(value, type = "single") {
  if (value == null) return null
  if (type === "fill") return String(value).trim()
  if (type === "essay") return value == null ? null : String(value).trim() || null

  if (type === "multi") {
    const text = String(value).trim().toUpperCase()
    if (!/^[A-F]+$/.test(text)) return null
    return [...text].map(ch => ch.charCodeAt(0) - 65)
  }

  // single：字母或 0 基序号
  if (typeof value === "number") {
    return Number.isInteger(value) && value >= 0 ? value : null
  }
  const text = String(value).trim()
  if (/^[A-Fa-f]$/.test(text)) return text.toUpperCase().charCodeAt(0) - 65
  if (/^\d+$/.test(text)) return Number(text)
  return null
}

/**
 * JSON 题面围栏（quiz-single 一族）的答案规范：只认一种写法，不再收糖。
 *
 *   single ：单个大写字母 "A"–"F"
 *   multi  ：大写字母串 "AB"（无空格、无重复、长度 ≤ 6）
 *   judge  ：布尔 true / false
 *   fill   ：答案文本字符串
 *   essay  ：可省；写了只认文本字符串
 *
 * 输出仍是程序内部的 0 基序号 / 序号数组 / 文本（与 normalizeAnswer 同口径），
 * 但输入侧严格。数字、数字串、数字数组、小写字母、"T"/"正确" 一律拒收——
 * 发布门给出明确错误，比猜错判反便宜。
 */
const JSON_ANSWER_HINT = {
  single: 'single 只认单个大写字母 "A"–"F"',
  multi: 'multi 只认大写字母串 "AB"（不收数组、数字或数字串）',
  judge: 'judge 只认布尔 true / false',
  fill: 'fill 只认答案文本字符串',
  essay: 'essay 可省；写了只认文本字符串',
}

function jsonAnswerHint(type) {
  return JSON_ANSWER_HINT[type] ?? JSON_ANSWER_HINT.single
}

function normalizeJsonAnswer(value, type = "single") {
  if (value == null) return null

  if (type === "judge") {
    return typeof value === "boolean" ? (value ? 0 : 1) : null
  }

  if (type === "fill" || type === "essay") {
    return typeof value === "string" ? (value.trim() || null) : null
  }

  if (type === "multi") {
    if (typeof value !== "string" || !/^[A-F]{1,6}$/.test(value)) return null
    const indexes = [...value].map(ch => ch.charCodeAt(0) - 65)
    return new Set(indexes).size === indexes.length ? indexes : null
  }

  if (typeof value !== "string" || !/^[A-F]$/.test(value)) return null
  return value.charCodeAt(0) - 65
}

module.exports = { normalizeAnswer, normalizeJsonAnswer, jsonAnswerHint }
