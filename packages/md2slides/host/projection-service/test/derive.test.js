"use strict"

/** derive 两变体的行区间回归：秘密不残留、正文与代码块不误伤、removed 可交叉验证 */

const test = require("node:test")
const assert = require("node:assert/strict")
const fs = require("node:fs")
const path = require("node:path")

const ROOT = require("../src/config").MD2SLIDES_ROOT

const { parseDocument } = require("../src/core")
const { deriveDocument, VARIANTS } = require("../src/derive")

const FIXTURE = path.join(__dirname, "../fixtures/derive-demo.md")
const PUBLISH = path.join(__dirname, "../fixtures/publish-demo.md")
const SECRET = "SECRET_PAYLOAD_2026"

test("语料本身零 problem（保证派生不是在坏讲义上跑）", () => {
  const parsed = parseDocument(fs.readFileSync(FIXTURE, "utf8"), {}, ROOT)
  assert.equal(parsed.problems.length, 0, JSON.stringify(parsed.problems))
  assert.equal(parsed.quizzes.length, 1)
  assert.equal(parsed.fences.length, 1)
})

test("reading：整题换插槽，答案/题干/选项/载荷全不进产物", () => {
  const md = fs.readFileSync(FIXTURE, "utf8")
  const { md: out, removed } = deriveDocument(md, "reading", ROOT)

  assert.match(out, /<!--quiz-slot id="q1"-->/)
  assert.ok(!out.includes("answer"), "答案键不能残留")
  assert.ok(!out.includes("数据可视化最早可以追溯至哪个世纪？"), "题干不能残留")
  assert.ok(!out.includes("10 世纪") && !out.includes("18 世纪"), "选项不能残留")
  assert.ok(!out.includes(SECRET), "载荷正文不能残留")
  assert.ok(!out.includes("check-code"), "载荷围栏标记不能残留")
  assert.ok(!out.includes("\n```\n\n```java"),
    "载荷围栏的闭合行也要一起删；留一个孤立 ``` 会吃掉下一个代码块的开栏")

  assert.ok(out.includes("这是题前正文，派生时不能被删。"))
  assert.ok(out.includes("这是题后正文，整题替换不能把它一起吃掉。"), "题块边界不能吃正文")
  assert.ok(out.includes("System.out.println"), "普通 java 代码块必须保留")
  assert.ok(out.includes("<!--step"), "step 标记保留")
  assert.ok(out.includes("结尾正文。"))
  const fence = parseDocument(md, {}, ROOT).fences[0]
  assert.deepEqual(removed,
    [{ verb: "check-code", lineStart: fence.lineStart, lineEnd: fence.lineEnd }])
})

test("assignable：JSON 删 answer 键重建围栏，题干选项保留供作答", () => {
  const md = fs.readFileSync(FIXTURE, "utf8")
  const { md: out, removed } = deriveDocument(md, "assignable", ROOT)

  assert.match(out, /```quiz-single/)
  assert.ok(!/"answer"/.test(out), "答案键结构性不存在")
  assert.ok(!out.includes("answer"), "答案不能离开 wenshu")
  assert.ok(out.includes("数据可视化最早可以追溯至哪个世纪？"), "题干要留给学生")
  assert.ok(out.includes("10 世纪") && out.includes("18 世纪"), "选项要留给学生")
  assert.ok(!out.includes(SECRET))
  assert.ok(out.includes("System.out.println"))
  const fence = parseDocument(md, {}, ROOT).fences[0]
  assert.deepEqual(removed,
    [{ verb: "check-code", lineStart: fence.lineStart, lineEnd: fence.lineEnd }])
})

test("真讲义 12 题派生：reading 出 12 个插槽、assignable 出 12 个锚点", () => {
  const md = fs.readFileSync(PUBLISH, "utf8")
  const reading = deriveDocument(md, "reading", ROOT)
  const assignable = deriveDocument(md, "assignable", ROOT)
  assert.equal((reading.md.match(/<!--quiz-slot id=/g) || []).length, 12)
  assert.equal((assignable.md.match(/```quiz-single/g) || []).length, 12)
  assert.ok(!/"answer"/.test(assignable.md))
  assert.ok(!reading.md.includes("数据可视化最早可以追溯至哪个世纪？"))
  assert.equal(deriveDocument(md, "reading", ROOT).md, reading.md, "同一输入结果一致")
})

/** JSON 围栏题 + 载荷围栏 + 普通代码块（旧双轨已退役） */
const DUAL = [
  "---", "course: DV101", "---", "",
  "题前正文。", "",
  "```quiz-single",
  '{ "id": "qf1", "stem": "求和公式？", "options": ["一", "二"], "answer": "B", "point": 3 }',
  "```", "",
  "题后正文。", "",
  "<!--step id=s1-->", "",
  "```check-code path=a.py", "SECRET", "```", "",
  "```java", "System.out.println(1);", "```", "",
].join("\n")

test("reading：JSON 围栏整块换插槽（含闭合行），正文与代码块不误伤", () => {
  const { md: out } = deriveDocument(DUAL, "reading", ROOT)
  assert.match(out, /<!--quiz-slot id="qf1"-->/)
  assert.ok(!/"answer"/.test(out), "答案键不能残留")
  assert.ok(!out.includes("求和公式"), "题干/选项整题不下发")
  assert.ok(!out.includes("SECRET") && !out.includes("check-code"))
  assert.ok(out.includes("题前正文。") && out.includes("题后正文。"), "题块边界不能吃正文")
  assert.ok(out.includes("System.out.println(1);"), "普通代码块保留")
})

test("assignable：学生版重建围栏仍能被同一套语法解析（锚点没坏）", () => {
  const { md: out } = deriveDocument(DUAL, "assignable", ROOT)
  assert.match(out, /```quiz-single/)
  assert.ok(out.includes("求和公式？"), "题面要留给学生")
  assert.ok(!/"answer"/.test(out), "答案不离开 wenshu")
  assert.ok(!out.includes("SECRET"))
  assert.ok(out.includes("System.out.println(1);"))
  const parsed = parseDocument(out, {}, ROOT)
  assert.deepEqual(parsed.quizzes.map(q => q.id), ["qf1"])
  assert.deepEqual(parsed.quizzes.map(q => q.source), ["json"])
})

test("非法变体明确报错", () => {
  assert.throws(() => deriveDocument("# t\n", "exam", ROOT),
    err => err.code === "ENGINE_DERIVE_VARIANT_UNSUPPORTED")
  assert.deepEqual(VARIANTS, ["reading", "assignable"])
})

test("HTTP /v1/derive：两变体与错误结构", async t => {
  const http = require("node:http")
  const { createServer } = require("../src/server")
  const TOKEN = "test-token"
  const config = {
    host: "127.0.0.1", port: 0, token: TOKEN, md2slidesRoot: ROOT,
    maxBodyBytes: 2 * 1024 * 1024, engineVersion: "1.0.0-test", contract: "1",
    capabilities: ["parse", "render", "derive"], projections: ["teacher-deck", "student-deck"],
  }
  const server = createServer(config)
  await new Promise(resolve => server.listen(0, "127.0.0.1", resolve))
  const port = server.address().port
  t.after(() => new Promise(resolve => server.close(resolve)))

  const call = (pathname, body, token = TOKEN) => new Promise((resolve, reject) => {
    const payload = body === undefined ? null : JSON.stringify(body)
    const req = http.request({
      host: "127.0.0.1", port, path: pathname, method: payload ? "POST" : "GET",
      headers: {
        Authorization: "Bearer " + token,
        ...(payload ? { "Content-Type": "application/json", "Content-Length": Buffer.byteLength(payload) } : {}),
      },
    }, res => {
      let raw = ""
      res.on("data", c => { raw += c })
      res.on("end", () => {
        try { resolve({ status: res.statusCode, body: JSON.parse(raw) }) }
        catch (err) { reject(err) }
      })
    })
    req.on("error", reject)
    if (payload) req.write(payload)
    req.end()
  })

  const md = fs.readFileSync(FIXTURE, "utf8")
  const reading = await call("/v1/derive", { md, variant: "reading" })
  assert.equal(reading.status, 200)
  assert.match(reading.body.md, /<!--quiz-slot id="q1"-->/)
  assert.ok(!reading.body.md.includes(SECRET))
  assert.equal(reading.body.removed.length, 1)

  const assignable = await call("/v1/derive", { md, variant: "assignable" })
  assert.equal(assignable.status, 200)
  assert.match(assignable.body.md, /```quiz-single/)
  assert.ok(!assignable.body.md.includes("answer"))

  const bad = await call("/v1/derive", { md, variant: "exam" })
  assert.equal(bad.status, 400)
  assert.equal(bad.body.code, "ENGINE_DERIVE_VARIANT_UNSUPPORTED")
  const unauthorized = await call("/v1/derive", { md }, "wrong")
  assert.equal(unauthorized.status, 401)
})


// ---- JSON 题面围栏（C′，2026-11-30）：reading 换插槽，assignable 删键 ----

const JSON_QUIZ_MD = [
  "# JSON 题库片段",
  "",
  "```quiz-single",
  '{ "id": "CH2-001", "stem": "不启动任何守护进程的是哪一种？",',
  '  "options": ["单机模式", "伪分布式", "完全分布式"],',
  '  "answer": 0, "point": 2,',
  '  "difficulty": 2, "kp": ["部署模式"],',
  '  "explain": "单机模式无守护进程，这是解析秘密。" }',
  "```",
  "",
  "题后正文不能被吃。",
].join("\n")

test("JSON 围栏 reading：整块换插槽，秘密与题面都不残留", () => {
  const { md: out, removed } = deriveDocument(JSON_QUIZ_MD, "reading", ROOT)
  assert.match(out, /<!--quiz-slot id="CH2-001"-->/)
  assert.ok(!out.includes("不启动任何守护进程"), "题干不残留")
  assert.ok(!out.includes("单机模式"), "选项不残留")
  assert.ok(!out.includes("解析秘密"), "解析不残留")
  assert.ok(out.includes("题后正文不能被吃。"), "题块边界不吃正文")
  assert.deepEqual(removed, [], "题面不是载荷，不进 removed")
})

test("JSON 围栏 assignable：删 answer/explain 键，题面字段保留供作答", () => {
  const { md: out } = deriveDocument(JSON_QUIZ_MD, "assignable", ROOT)
  assert.ok(out.includes("```quiz-single"), "围栏语言保留")
  assert.ok(!/"answer"/.test(out), "answer 键结构性不存在")
  assert.ok(!/"explain"/.test(out), "explain 键结构性不存在")
  assert.ok(!out.includes("解析秘密"), "解析正文不残留")
  assert.ok(out.includes("不启动任何守护进程的是哪一种？"), "题干保留供作答")
  assert.ok(out.includes("单机模式"), "选项保留供作答")
  assert.ok(out.includes('"difficulty": 2') && out.includes('"kp"'), "公开教学元数据保留")
  assert.ok(out.includes("题后正文不能被吃。"), "题块边界不吃正文")

  // 学生版是合法的 quiz-single 围栏，scan 能重解析且不含秘密
  const reparsed = parseDocument(out, {}, ROOT)
  assert.equal(reparsed.problems.filter(p => p.code !== "QUIZ_NO_ANSWER").length, 0,
    JSON.stringify(reparsed.problems))
  assert.equal(reparsed.quizzes[0].stem, "不启动任何守护进程的是哪一种？")
})

test("JSON 围栏 judge assignable：归一后的单选重建，正确/错误由字段带出", () => {
  const md = [
    "```quiz-single",
    '{ "id": "CH2-025", "type": "judge", "stem": "单机模式需要 SSH 免密。",',
    '  "answer": "F", "explain": "伪分布式才需要。" }',
    "```",
  ].join("\n")
  const { md: out } = deriveDocument(md, "assignable", ROOT)
  assert.ok(!/"answer"/.test(out) && !out.includes("伪分布式才需要"), "秘密全不残留")
  const reparsed = parseDocument(out, {}, ROOT)
  assert.equal(reparsed.quizzes[0].type, "single")
  assert.deepEqual(reparsed.quizzes[0].options.map(o => o.text), ["正确", "错误"])
})
