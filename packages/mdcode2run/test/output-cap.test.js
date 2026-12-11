"use strict"
/**
 * 统一的输出上限口径（runners/output-cap.js）：
 * 默认不截断（如实反映真实输出），仅在显式配置 MAX_OUTPUT_CHARS 时保尾截断。
 * `node output-cap.test.js`
 */
const assert = require("assert")
const { DEFAULT_MAX_CHARS, resolveMaxChars, capTail } = require("../lib/runners/output-cap")

const failures = []
const test = (name, fn) => {
  try { fn(); console.log(`  ✓ ${name}`) }
  catch (err) { failures.push(name); console.error(`  ✗ ${name}\n    ${err.stack || err}`) }
}

console.log("\n── output-cap.test.js ──")

test("默认上限为 Infinity", () => {
  assert.strictEqual(DEFAULT_MAX_CHARS, Number.POSITIVE_INFINITY)
})

test("resolveMaxChars：缺省 / 空 / 非法值一律不截断", () => {
  assert.strictEqual(resolveMaxChars(), Number.POSITIVE_INFINITY)
  assert.strictEqual(resolveMaxChars({}), Number.POSITIVE_INFINITY)
  assert.strictEqual(resolveMaxChars({ maxChars: "" }), Number.POSITIVE_INFINITY)
  assert.strictEqual(resolveMaxChars({ maxChars: -1 }), Number.POSITIVE_INFINITY)
  assert.strictEqual(resolveMaxChars({ maxChars: "abc" }), Number.POSITIVE_INFINITY)
})

test("resolveMaxChars：opts.maxChars 优先于 config.MAX_OUTPUT_CHARS", () => {
  assert.strictEqual(resolveMaxChars({ maxChars: 100, config: { MAX_OUTPUT_CHARS: 50 } }), 100)
  assert.strictEqual(resolveMaxChars({ config: { MAX_OUTPUT_CHARS: "50" } }), 50)
})

test("capTail：默认不截断，原文原样返回", () => {
  const s = "a".repeat(50000)
  assert.strictEqual(capTail(s, Number.POSITIVE_INFINITY), s)
})

test("capTail：超限时保尾（尾部结果不被环境日志挤掉）", () => {
  const text = "HEAD".repeat(10) + "TAIL_RESULT"
  const capped = capTail(text, 20)
  assert.ok(capped.endsWith("...（已截断，保留尾部）"), capped.slice(-40))
  assert.ok(capped.includes("TAIL_RESULT"), "尾部结果必须保留")
  assert.ok(!capped.startsWith("HEAD"), "头部不应保留")
})

test("capTail：未超限不加标记", () => {
  assert.strictEqual(capTail("short", 10), "short")
})

console.log(failures.length ? `失败 ${failures.length} 项：${failures.join(", ")}` : "通过 6 项")
process.exitCode = failures.length ? 1 : 0
