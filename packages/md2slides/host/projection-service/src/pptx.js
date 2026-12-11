"use strict"

/**
 * 双 PPTX 投影（ENGINE-API §4，M2a 第 4 刀）。
 *
 * 图片型路线：逐页真屏栅格 → pptxgenjs 铺满。选它而不是 IR + Python sidecar 的理由：
 *   1. 投影服务是纯 Node 进程，不该为一个导出端点绑 python-pptx/lxml；
 *   2. 与放映页像素一致（本来就是同一个 page 上的 section 截图），零二次排版；
 *   3. 物理分页复用 withDeckPage —— 没有任何管线副本。
 *
 * 教师版把「quiz 答案 + 载荷正文」写进所在页备注（slide.addNotes），学生版一律不写。
 * 备注数据来自对原始 md 的 scan()，不能从 transformDeck 之后的 DOM 取：
 * teacher 钩子已经剥掉 answer、fencePolicy 已经在 token 流删掉载荷围栏。
 *
 * 图片型 PPTX 的幻灯片正文是位图，XML 里没有文字；wenshu 的解 zip 扫描覆盖的是
 * notesSlide / slide / docProps 等 XML 文本面（拦「学生版误带教师备注」），
 * 正文秘密靠服务端派生保证（学生版 DOM 用 replaceQuizzesWithSlots + fencePolicy）。
 */

const path = require("node:path")
const { requireRoot, loadCore } = require("./core")
const {
  withDeckPage, stripQuizAnswers, PPTX_PROJECTIONS,
} = require("./render")

const EMU_W = 13.333
const EMU_H = 7.5
const PAYLOAD_VERBS = new Set(["check-code", "match-output", "sql-result"])

/** 把秘密按源码行号落到物理页：优先页码内 data-src-* 覆盖区间，其次最近的前驱页 */
function pageForLine(pageMap, line) {
  let best = 0
  for (const item of pageMap) {
    if (item.min != null && item.min <= line && line <= item.max) return item.idx
    if (item.max != null && item.max <= line) best = item.idx
  }
  return best
}

/** 构造教师版每页备注：答案 + 载荷正文，带可定位的 id/行号 */
function buildNotes(md, pageMap, root) {
  const core = loadCore(root)
  const scanned = core.scan(md)
  const notes = Array.from({ length: Math.max(pageMap.length, 1) }, () => [])

  const put = (index, text) => {
    const i = Math.max(0, Math.min(notes.length - 1, index))
    notes[i].push(text)
  }
  for (const quiz of scanned.quizzes) {
    const byQid = pageMap.find(item => item.qids.includes(quiz.id))
    const index = byQid ? byQid.idx : pageForLine(pageMap, quiz.line)
    const answer = quiz.answer == null ? "（无）" : JSON.stringify(quiz.answer)
    put(index, `【课堂题 ${quiz.id}】答案：${answer}｜分值：${quiz.point}｜题干：${quiz.stem || ""}`)
  }
  for (const fence of scanned.fences) {
    if (!PAYLOAD_VERBS.has(fence.verb)) continue
    const index = pageForLine(pageMap, fence.lineStart)
    put(index, `【载荷 ${fence.verb}｜源行 ${fence.lineStart}-${fence.lineEnd - 1}】\n${fence.body}`)
  }
  return notes.map(lines => lines.join("\n"))
}

/**
 * @param {string} md 教师版原文
 * @param {object} opts projection：teacher-pptx / student-pptx
 * @param {string} root md2slides 工作树根目录
 * @returns {{buffer: Buffer, slideCount: number, notesCount: number, renderMs: number}}
 */
async function renderPptx(md, opts = {}, root = null) {
  const projection = opts.projection || "teacher-pptx"
  if (!PPTX_PROJECTIONS.includes(projection)) {
    throw Object.assign(new Error(`投影【${projection}】不是 PPTX 投影`),
      { code: "ENGINE_PROJECTION_UNSUPPORTED", status: 400 })
  }
  const base = requireRoot(root, "PPTX 导出")
  const PptxGen = require(path.join(base, "node_modules/pptxgenjs"))
  const isStudent = projection === "student-pptx"
  const started = Date.now()

  return withDeckPage(md, {
    projection,
    transformDeck: stripQuizAnswers,
    postPaginate: isStudent,
  }, root, async ({ page, counts }) => {
    // 每页覆盖的源码行区间 + 该页出现的 quiz id，供备注按页归属
    const pageMap = await page.evaluate(() =>
      [...document.querySelectorAll("section[data-slide]")].map((sec, idx) => {
        const qids = [...sec.querySelectorAll("[data-md2s-quiz]")]
          .map(el => el.getAttribute("data-md2s-quiz"))
        let min = null
        let max = null
        for (const el of sec.querySelectorAll("[data-src-start]")) {
          const start = Number(el.getAttribute("data-src-start"))
          const end = Number(el.getAttribute("data-src-end"))
          if (Number.isFinite(start)) min = min == null ? start : Math.min(min, start)
          if (Number.isFinite(end)) max = max == null ? end : Math.max(max, end)
        }
        return { idx, qids, min, max }
      }))

    const notes = isStudent ? [] : buildNotes(md, pageMap, root)
    const handles = await page.$$("section[data-slide]")
    const pptx = new PptxGen()
    pptx.defineLayout({ name: "MD2S_16x9", width: EMU_W, height: EMU_H })
    pptx.layout = "MD2S_16x9"

    let notesCount = 0
    for (let i = 0; i < handles.length; i++) {
      const shot = Buffer.from(await handles[i].screenshot())
      const slide = pptx.addSlide()
      slide.addImage({
        data: "image/png;base64," + shot.toString("base64"),
        x: 0, y: 0, w: EMU_W, h: EMU_H,
      })
      if (!isStudent && notes[i]) {
        slide.addNotes(notes[i])
        notesCount++
      }
    }
    const buffer = await pptx.write({ outputType: "nodebuffer" })
    return {
      buffer: Buffer.from(buffer),
      slideCount: handles.length || counts.slideCount,
      notesCount,
      renderMs: Date.now() - started,
    }
  })
}

module.exports = { renderPptx, buildNotes, pageForLine }
