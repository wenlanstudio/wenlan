"use strict"

/**
 * jsonQuiz.js — md2slides 发布门/deck 展开接入共享题卡 spec。
 *
 * 语义实现已移到 @wenlanstudio/quiz-spec：题型、题干、选项、答案、元数据、
 * 错误码都在那里唯一归一。本文件只保留 md2slides 的历史导出名，避免把
 * scan/fence 的调用面一并搬动。
 */

const {
  parseQuizSpec,
  QUIZ_JSON_FENCE_TYPE,
  normalizeDifficulty,
} = require("@wenlanstudio/quiz-spec")

function parseJsonQuizBody(bodyText, fenceVerb) {
  return parseQuizSpec(bodyText, fenceVerb)
}

module.exports = { parseJsonQuizBody, QUIZ_JSON_FENCE_TYPE, normalizeDifficulty }
