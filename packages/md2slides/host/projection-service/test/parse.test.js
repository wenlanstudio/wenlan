"use strict"

/**
 * 引擎薄壳契约回归：真讲义 12 题、语料一致性、三端点与错误结构。
 * 引擎根目录由 src/config.js 按自身位置推出，不依赖环境变量。
 */

const test = require("node:test")
const assert = require("node:assert/strict")
const fs = require("node:fs")
const path = require("node:path")
const http = require("node:http")

const ROOT = require("../src/config").MD2SLIDES_ROOT

const { parseDocument } = require("../src/core")
const { createServer } = require("../src/server")

const FIXTURE = path.join(__dirname, "../fixtures/publish-demo.md")
const TOKEN = "test-token"
const config = {
  host: "127.0.0.1", port: 0, token: TOKEN, md2slidesRoot: ROOT,
  maxBodyBytes: 2 * 1024 * 1024, engineVersion: "1.0.0-test", contract: "1",
  capabilities: ["parse"],
}

test("发布态真讲义：12 道题、零 problem、fm 教学字段透传", () => {
  const md = fs.readFileSync(FIXTURE, "utf8")
  const result = parseDocument(md, {}, ROOT)
  assert.equal(result.quizzes.length, 12)
  assert.equal(result.problems.length, 0)
  assert.equal(result.fm.course, "BD101")
  // frontMatterPairs 把纯数字标量转成 number，wenshu 侧按字符串解释（契约实现注记）
  assert.equal(String(result.fm.chapter), "3")
  assert.deepEqual(result.quizzes.map(q => q.id).slice(0, 2), ["dv_ch1_q01", "dv_ch1_q02"])
  assert.equal(result.quizzes[0].options.length, 4)
})

test("内容问题走 problems 而不是抛错：缺答案的抢答讲义", () => {
  const md = fs.readFileSync(path.join(__dirname, "../fixtures/quiz-demo.md"), "utf8")
  const result = parseDocument(md, {}, ROOT)
  assert.ok(result.problems.some(p => p.code === "QUIZ_NO_ANSWER"))
  assert.equal(result.quizzes.length, 3)
})

test("md2slides 一致性语料：每份都能解析出完整结构", () => {
  const dir = path.join(ROOT, "core/teaching-fences/corpus/cases")
  const files = fs.readdirSync(dir).filter(f => f.endsWith(".md"))
  assert.ok(files.length >= 10)
  for (const file of files) {
    const md = fs.readFileSync(path.join(dir, file), "utf8")
    const result = parseDocument(md, {}, ROOT)
    for (const key of ["marks", "fences", "quizzes", "steps", "fills", "problems", "warnings"]) {
      assert.ok(Array.isArray(result[key]), `${file} 缺 ${key}`)
    }
    assert.ok(result.fm && typeof result.fm === "object", `${file} 缺 fm`)
  }
})

function request(port, method, pathname, body, token = TOKEN) {
  return new Promise((resolve, reject) => {
    const payload = body === undefined ? null : JSON.stringify(body)
    const req = http.request({
      host: "127.0.0.1", port, method, path: pathname,
      headers: {
        ...(payload ? { "Content-Type": "application/json", "Content-Length": Buffer.byteLength(payload) } : {}),
        ...(token ? { Authorization: `Bearer ${token}` } : {}),
      },
    }, res => {
      let data = ""
      res.on("data", c => { data += c })
      res.on("end", () => resolve({ status: res.statusCode, body: JSON.parse(data) }))
    })
    req.on("error", reject)
    if (payload) req.write(payload)
    req.end()
  })
}

test("HTTP：health / version / parse 与错误结构", async t => {
  const server = createServer(config)
  await new Promise(resolve => server.listen(0, "127.0.0.1", resolve))
  const port = server.address().port
  t.after(() => new Promise(resolve => server.close(resolve)))

  const health = await request(port, "GET", "/v1/health")
  assert.equal(health.status, 200)
  assert.equal(health.body.ok, true)
  assert.deepEqual(health.body.capabilities, ["parse"])

  const version = await request(port, "GET", "/v1/version")
  assert.equal(version.body.contract, "1")
  assert.equal(version.body.engineVersion, "1.0.0-test")

  const md = fs.readFileSync(FIXTURE, "utf8")
  const parsed = await request(port, "POST", "/v1/parse", { md })
  assert.equal(parsed.status, 200)
  assert.equal(parsed.body.quizzes.length, 12)
  assert.equal(parsed.body.fm.course, "BD101")

  const unauthorized = await request(port, "GET", "/v1/health", undefined, "wrong")
  assert.equal(unauthorized.status, 401)
  assert.equal(unauthorized.body.code, "CONTRACT_UNAUTHORIZED")

  const missing = await request(port, "POST", "/v1/parse", { noMd: true })
  assert.equal(missing.status, 400)
  assert.equal(missing.body.code, "CONTRACT_MISSING_MD")

  const unknown = await request(port, "GET", "/v1/nope")
  assert.equal(unknown.status, 404)
})
