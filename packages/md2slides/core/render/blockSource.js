"use strict"

/**
 * blockSource.js — chart/wavedrom 块体的宽松 JSON 解析，与 muya 的
 * src/utils/diagram/blockSource.ts 同源（deck 出图与编辑器预览同规格）。
 *
 * 块体是 JS 片段而不是 JSON：注释、`config = { ... }` 赋值、单引号、尾逗号。
 * 实现已落到 @wenlanstudio/quiz-spec，本模块只保留 md2slides 的历史导出名。
 *
 * 第三方插件的 `// ==BlockCodeConfig==` 头（@width/@height/@align/…）刻意
 * 不支持——那不是 Typora 官方语法，产品里已整体移除。渲染器各自管尺寸，
 * 本模块只解析值。
 */

const {
  parseJsonBlock,
  stripAssignment,
  relaxJson,
} = require("@wenlanstudio/quiz-spec")

module.exports = { parseJsonBlock, stripAssignment, relaxJson }
