"use strict"

/**
 * 双 PPTX 回归：真浏览器逐页截屏 → pptxgenjs，解 zip 验备注与秘密流向。
 * 需要本机 Chrome，跑一次约数秒。
 */

const test = require("node:test")
const assert = require("node:assert/strict")
const fs = require("node:fs")
const path = require("node:path")

const ROOT = require("../src/config").MD2SLIDES_ROOT

// md2slides 已并入 wenlan 仓。pnpm 工作区里 jszip 是 pptxgenjs 的间接依赖，不在
// md2slides 包自己那层 node_modules，按 Node 的解析规则从 pptxgenjs 的真实位置去找。
const JSZip = require(require.resolve("jszip", {
  paths: [path.dirname(require.resolve("pptxgenjs", { paths: [ROOT] }))]
}))
const { renderPptx } = require("../src/pptx")
const { renderDeck, closeContext } = require("../src/render")

const FIXTURE = path.join(__dirname, "../fixtures/derive-demo.md")
const PUBLISH = path.join(__dirname, "../fixtures/publish-demo.md")

async function unzip(buffer) {
  const zip = await JSZip.loadAsync(buffer)
  const xml = {}
  for (const name of Object.keys(zip.files)) {
    if (name.endsWith(".xml") || name.endsWith(".rels")) {
      xml[name] = await zip.files[name].async("string")
    }
  }
  return xml
}

test("teacher-pptx：ZIP 产物、页数、答案与载荷进备注", async t => {
  const md = fs.readFileSync(FIXTURE, "utf8")
  const result = await renderPptx(md, { projection: "teacher-pptx" }, ROOT)
  t.after(() => closeContext())

  assert.ok(result.buffer.length > 10000, "产物非空")
  assert.equal(result.buffer.slice(0, 2).toString(), "PK", "是 zip 容器")
  assert.ok(result.slideCount > 0)
  assert.ok(result.notesCount > 0, "教师版必须写备注")

  const xml = await unzip(result.buffer)
  const notes = Object.entries(xml).filter(([name]) => name.startsWith("ppt/notesSlides/"))
  assert.ok(notes.length > 0, "应生成 notesSlide XML")
  const allNotes = notes.map(([, text]) => text).join("\n")
  assert.match(allNotes, /q1/, "备注里要有题号")
  assert.match(allNotes, /SECRET_PAYLOAD_2026/, "载荷正文要进教师备注")
  assert.match(allNotes, /答案/, "答案要进教师备注")
  process.stdout.write(`[pptx] teacher pages=${result.slideCount} notes=${result.notesCount}` +
    ` bytes=${result.buffer.length} renderMs=${result.renderMs}\n`)
})

test("student-pptx：无备注、无答案、无载荷，页数与教师版一致", async t => {
  const md = fs.readFileSync(FIXTURE, "utf8")
  const teacher = await renderPptx(md, { projection: "teacher-pptx" }, ROOT)
  const student = await renderPptx(md, { projection: "student-pptx" }, ROOT)
  t.after(() => closeContext())

  assert.equal(student.slideCount, teacher.slideCount, "两投影共用物理分页")
  assert.equal(student.notesCount, 0, "学生版不调用 addNotes")
  const xml = await unzip(student.buffer)
  // pptxgenjs 4 会给每页生成空 notesSlide 骨架，判据是「里面没有秘密」而非「没有文件」
  const notesXml = Object.entries(xml)
    .filter(([name]) => name.startsWith("ppt/notesSlides/") && name.endsWith(".xml"))
    .map(([, text]) => text).join("\n")
  const all = Object.values(xml).join("\n")
  assert.ok(!notesXml.includes("SECRET_PAYLOAD_2026") && !/答案/.test(notesXml),
    "学生版备注页不能有载荷或答案")
  assert.ok(!all.includes("SECRET_PAYLOAD_2026"), "XML 面不能有载荷")
  assert.ok(!/答案/.test(all), "XML 面不能有答案字样")
})

test("真讲义 14 页：pptx 页数与 deck 一致", async t => {
  const md = fs.readFileSync(PUBLISH, "utf8")
  const deck = await renderDeck(md, { projection: "student-deck" }, ROOT)
  const pptx = await renderPptx(md, { projection: "student-pptx" }, ROOT)
  t.after(() => closeContext())
  assert.equal(deck.slideCount, 14)
  assert.equal(pptx.slideCount, deck.slideCount)
  process.stdout.write(`[pptx] publish pages=${pptx.slideCount} bytes=${pptx.buffer.length}\n`)
})

test("非法 PPTX 投影明确报错", async () => {
  await assert.rejects(
    () => renderPptx("# t\n", { projection: "teacher-deck" }, ROOT),
    err => err.code === "ENGINE_PROJECTION_UNSUPPORTED"
  )
})
