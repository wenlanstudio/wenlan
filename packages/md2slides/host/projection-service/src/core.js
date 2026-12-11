"use strict"

/**
 * 文档解析：把 md2slides 的教学语法（唯一实现 core/teaching-fences）与
 * frontmatter 拼成 ENGINE-API §3 的响应。这里不写任何语法、不排版、不落盘。
 *
 * 边界：scan() 只返回教学结构，fm 由薄壳补；教学字段 course/chapter 原样透传，
 * 语义与校验全在 wenshu（Java 端零 md 解析，ADR-6）。
 */

const path = require("node:path")

function requireRoot(root, label) {
  if (!root) {
    throw new Error(
      `md2slides 根目录未解析：${label} 需要它来定位引擎模块。`
    )
  }
  return root
}

function loadCore(root) {
  const base = requireRoot(root, "解析模块")
  return {
    scan: require(path.join(base, "core/teaching-fences/index.js")).scan,
    frontMatterPairs: require(path.join(base, "core/parse/frontMatter.js")).frontMatterPairs,
  }
}

/**
 * @param {string} md 全量原文（含 frontmatter）
 * @param {object} [_opts] 保留位（曾经的 requireIds 开关已退役——ADR-26 后 quiz 缺省
 *   id 改内容寻址、step/fill 走顺序号，发布不再强制 id，调用方无须也不该再传）
 * @returns {{fm: object, marks: Array, fences: Array, quizzes: Array,
 *            steps: Array, fills: Array, problems: Array, warnings: Array}}
 */
function parseDocument(md, _opts = {}, root = null) {
  if (typeof md !== "string") {
    throw new TypeError("md 必须是字符串")
  }
  const core = loadCore(root)
  // 内容问题（problems）不是错误：parse 正常返回，拒发判断在 wenshu
  const scanned = core.scan(md)
  return { fm: core.frontMatterPairs(md), ...scanned }
}

module.exports = { parseDocument, loadCore, requireRoot }
