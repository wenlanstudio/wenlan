"use strict"

/**
 * teacher-deck / student-deck 渲染回归：复用真管线、真浏览器，
 * 验「不含答案」「课堂题恒占位」「两投影页码一致」与「不落盘」。
 * 需要本机 Chrome；跑一次约数秒。
 */

const test = require("node:test")
const assert = require("node:assert/strict")
const fs = require("node:fs")
const path = require("node:path")

const ROOT = require("../src/config").MD2SLIDES_ROOT

const { renderDeck, closeContext, stripQuizAnswers, replaceQuizzesWithSlots,
  SUPPORTED_PROJECTIONS } = require("../src/render")
const { readConfig } = require("../src/config")
const { buildPage } = require(path.join(ROOT, "e2e/runner.js"))

const FIXTURE = path.join(__dirname, "../fixtures/publish-demo.md")
const CACHE = path.join(ROOT, "e2e/.cache")

// 真讲义第一题的题干与选项：学生版一个字都不能留
const SECRET_STEM = "数据可视化最早可以追溯至哪个世纪？"
const SECRET_OPTION = "10 世纪"

function cacheHtmlCount() {
  if (!fs.existsSync(CACHE)) return 0
  return fs.readdirSync(CACHE).filter(f => f.endsWith(".html")).length
}

test("transformDeck 钩子：teacher 剥答案、student 整题换恒占位", async () => {
  const md = fs.readFileSync(FIXTURE, "utf8")
  const before = await buildPage(md, { name: "test-before", writeFile: false })
  let cleaned = 0
  const teacher = await buildPage(md, {
    name: "test-teacher", writeFile: false,
    transformDeck: deck => { cleaned = stripQuizAnswers(deck) },
  })
  let slots = 0
  const student = await buildPage(md, {
    name: "test-student", writeFile: false,
    transformDeck: deck => { slots = replaceQuizzesWithSlots(deck) },
  })

  assert.equal(cleaned, 12)
  assert.match(before.html, /answer/)
  assert.doesNotMatch(teacher.html, /answer/)
  assert.match(teacher.html, /dv_ch1_q01/)
  assert.equal(teacher.file, null)

  assert.equal(slots, 12)
  assert.equal((student.html.match(/data-slot=/g) || []).length, 12)
  assert.match(student.html, /data-slot="dv_ch1_q01"/)
  assert.doesNotMatch(student.html, /data-md2s-quiz-meta/)
  assert.doesNotMatch(student.html, /answer/i)
  assert.ok(!student.html.includes(SECRET_STEM), "题干不能进学生版")
  assert.ok(!student.html.includes(SECRET_OPTION), "选项不能进学生版")
  assert.match(student.deck.css, /div\[data-slot\]/, "占位样式随产物下发")
  assert.equal(student.file, null)
})

test("能力清单与投影注册表不漂移", () => {
  const config = readConfig({})
  assert.deepEqual(config.projections, SUPPORTED_PROJECTIONS)
  assert.ok(config.projections.includes("student-deck"))
})

test("render 两投影：真分页、无答案、恒占位、页码一致、不落盘", async t => {
  const md = fs.readFileSync(FIXTURE, "utf8")
  const before = cacheHtmlCount()
  const teacher = await renderDeck(md, { projection: "teacher-deck" }, ROOT)
  t.after(() => closeContext())

  assert.ok(teacher.renderMs > 0, "首渲耗时应可测")
  assert.ok(teacher.slideCount > 0, "应切出物理页")
  assert.ok(teacher.html.includes("data-slide"), "产物应是 section 序列")
  assert.ok(teacher.css.length > 100, "主题 CSS 不能丢")
  assert.equal(teacher.projection, "teacher-deck")
  assert.equal(teacher.quizCount, 12)
  assert.equal(teacher.slotCount, 0)
  assert.doesNotMatch(teacher.html, /answer/i, "放映页不能带 quiz 答案")
  assert.equal(teacher.slideWidth, 1920)
  assert.equal(teacher.slideHeight, 1080)

  const student = await renderDeck(md, { projection: "student-deck" }, ROOT)
  assert.equal(student.projection, "student-deck")
  assert.equal(student.slotCount, 12, "12 道课堂题全换恒占位")
  assert.equal(student.quizCount, 0, "学生版不能残留 quiz 元数据")
  assert.doesNotMatch(student.html, /answer/i)
  assert.doesNotMatch(student.html, /data-md2s-quiz-meta/)
  assert.ok(!student.html.includes(SECRET_STEM), "题干不能进学生版")
  assert.ok(!student.html.includes(SECRET_OPTION), "选项不能进学生版")
  assert.match(student.html, /data-slot="dv_ch1_q01"/)
  assert.equal(student.slideCount, teacher.slideCount, "两投影共用物理分页，页码不能分叉")
  assert.equal(cacheHtmlCount(), before, "渲染不能写 e2e/.cache")
  process.stdout.write(`[render] teacher=${teacher.slideCount}p/${teacher.renderMs}ms ` +
    `student=${student.slideCount}p/${student.renderMs}ms theme=${teacher.theme}\n`)
})

test("不支持的投影明确报错", async () => {
  await assert.rejects(
    () => renderDeck("# t\n", { projection: "reading" }, ROOT),
    err => err.code === "ENGINE_PROJECTION_UNSUPPORTED"
  )
})
