"use strict"

/**
 * 派生学生版 md（ENGINE-API §5、TEACHING-SPEC §七）。
 *
 * 与 render 的区别：这里出的是 **markdown 文本**，不是网页；按 scan() 给出的
 * 行区间整块删/换，不做字符串匹配（正文里长得像指令的内容不能被误伤）。
 * 语法实现仍只有一份 —— 结构识别全来自 core/teaching-fences 的 scan()；
 * 本文件只算「题块到哪一行结束」并应用行编辑，不解释任何教学参数。
 *
 * 载体唯一（2026-11-30，C′）：quiz 只认 JSON 题面围栏（source=json，
 * scan 给出 lineStart / lineEnd）。旧双轨（注释族 / ```quiz 围栏）已退役：
 * reading 整块换插槽；assignable 在 JSON 层删 `answer` / `explain` 两键后按
 * 公开字段重建围栏——删键比按行删段稳，JSON 重排不影响秘密剥离。
 */

const { loadCore } = require("./core")

const VARIANTS = ["reading", "assignable"]
/** 与 wenshu 的 PAYLOAD_VERBS / md2slides 的 FENCE_ACTIONS 同一组：判分秘密 */
const PAYLOAD_VERBS = new Set(["check-code", "match-output", "sql-result"])

const FENCE_BY_TYPE = {
  single: "quiz-single",
  multi: "quiz-multi",
  fill: "quiz-fill",
  essay: "quiz-essay",
}

function studentJsonFence(quiz) {
  const pub = { id: quiz.id, type: quiz.type, stem: quiz.stem }
  if (quiz.options.length) pub.options = quiz.options.map(o => o.text)
  pub.point = quiz.point
  if (quiz.min != null) pub.min = quiz.min
  if (quiz.max != null) pub.max = quiz.max
  if (quiz.limit != null && quiz.limit !== 30) pub.limit = quiz.limit
  if (quiz.shuffle !== "yes") pub.shuffle = quiz.shuffle
  if (quiz.difficulty != null) pub.difficulty = quiz.difficulty
  if (quiz.kp.length) pub.kp = quiz.kp
  const body = JSON.stringify(pub, null, 2)
  return `\`\`\`${FENCE_BY_TYPE[quiz.type]}\n${body}\n\`\`\``
}

/**
 * @param {string} md 教师版原文（含 frontmatter）
 * @param {string} variant reading | assignable
 * @param {string} root md2slides 工作树根目录
 * @returns {{md: string, removed: Array<{verb, lineStart, lineEnd}>}}
 */
function deriveDocument(md, variant = "reading", root = null) {
  if (typeof md !== "string") {
    throw new TypeError("md 必须是字符串")
  }
  if (!VARIANTS.includes(variant)) {
    throw Object.assign(new Error(`派生变体【${variant}】不存在（支持 ${VARIANTS.join(" / ")}）`),
      { code: "ENGINE_DERIVE_VARIANT_UNSUPPORTED", status: 400 })
  }

  const core = loadCore(root)
  const scanned = core.scan(md)
  const lines = String(md).replace(/\r\n?/g, "\n").split("\n")
  const edits = []
  const removed = []

  // 1. 载荷围栏：块体是判分秘密，按 [lineStart, lineEnd) 整块删（1 基 → 0 基）
  for (const fence of scanned.fences) {
    if (!PAYLOAD_VERBS.has(fence.verb)) continue
    const start = fence.lineStart - 1
    const end = fence.lineEnd - 1
    edits.push({ start, end, replacement: "" })
    removed.push({ verb: fence.verb, lineStart: fence.lineStart, lineEnd: fence.lineEnd })
  }

  // 2. 课堂题（唯一载体 = JSON 题面围栏）：reading 整块换插槽；
  //    assignable 删 answer/explain 键后按公开字段重建围栏（题面留给学生作答）。
  for (const quiz of scanned.quizzes) {
    if (quiz.source !== "json") continue // 防御：scan 已不产旧载体题，此分支不应到达
    if (variant === "reading") {
      edits.push({
        start: quiz.lineStart - 1,
        end: quiz.lineEnd - 1,
        replacement: `<!--quiz-slot id="${quiz.id}"-->`,
      })
    } else {
      edits.push({
        start: quiz.lineStart - 1,
        end: quiz.lineEnd - 1,
        replacement: studentJsonFence(quiz),
      })
    }
  }

  // 从后往前应用，前面的下标不受影响；重叠区间按 start 排序后天然不冲突
  edits.sort((a, b) => b.start - a.start)
  for (const edit of edits) {
    const payload = edit.replacement === "" ? [] : edit.replacement.split("\n")
    lines.splice(edit.start, edit.end - edit.start, ...payload)
  }
  return { md: lines.join("\n"), removed }
}

module.exports = { deriveDocument, VARIANTS }
