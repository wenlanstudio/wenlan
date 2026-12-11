"use strict"

/**
 * 渲染：teacher-deck / student-deck（M2a 第 2、3 刀）。
 *
 * 唯一正确的做法是复用 md2slides 的共享管线段
 * buildPage → injectRuntime → settleDeck（e2e/runner.js）——
 * 「预览什么样，导出就什么样」的天敌是管线副本，投影服务只是又一个宿主。
 *
 * 与 e2e 的两点差异，都由宿主承担，不改引擎：
 * - 页面不落盘：buildPage({writeFile:false}) 拿 HTML，用请求拦截喂给同源 URL；
 * - 教学规则由宿主注入 transformDeck：teacher-deck 剥 quiz 答案，student-deck
 *   把课堂题整块换恒占位。载荷围栏的删除是 M1.5 的通用 fencePolicy，
 *   compose 产物天然不含，两投影共享这一层。
 */

const DECK_PROJECTIONS = ["teacher-deck", "student-deck"]
const PPTX_PROJECTIONS = ["teacher-pptx", "student-pptx"]
const SUPPORTED_PROJECTIONS = [...DECK_PROJECTIONS, ...PPTX_PROJECTIONS]

/** 恒占位样式：md2slides 主题没有插槽规则，宿主在钩子里追加同一份 CSS */
const SLOT_CSS = `
div[data-slot]{display:flex;align-items:center;justify-content:center;box-sizing:border-box;
  min-width:0;margin:0;padding:.4em 1em;border:2px dashed #8a97a5;border-radius:12px;
  background:#f4f7fb;color:#5b6b7c;font-size:var(--fs-body,42px);letter-spacing:.05em}
`

const path = require("node:path")
const crypto = require("node:crypto")
const { requireRoot } = require("./core")

const VIRTUAL_PATH = "/__wenshu_deck__.html"

// 整 deck 渲染结果缓存（Node 侧，跨放映生效）。
// key = projection + root + md 内容 sha1。命中即短路整条 render 流水线
// （含 diagram 绘制 + 物理分页），反复放映同一讲义秒开；首次仍走完整渲染。
// diagram 级页内缓存因每次 render 新建浏览器 page 而跨放映失效，故缓存落在此处。
const deckCache = new Map()
const DECK_CACHE_MAX = 64
function deckCacheKey(md, projection, root) {
  const h = crypto.createHash("sha1").update(md).digest("hex")
  return `${projection}|${root || "default"}|${h}`
}
function deckCacheSet(key, result) {
  if (deckCache.has(key)) deckCache.delete(key)
  deckCache.set(key, result)
  while (deckCache.size > DECK_CACHE_MAX) {
    const oldest = deckCache.keys().next().value
    if (oldest == null) break
    deckCache.delete(oldest)
  }
}

let contextPromise = null

/** 懒加载且常驻：静态服务 + 无头 Chromium，进程内只起一次 */
function getContext(root) {
  if (contextPromise) return contextPromise
  contextPromise = (async () => {
    const base = requireRoot(root, "渲染管线")
    const runner = require(path.join(base, "e2e/runner.js"))
    const { serve } = require(path.join(base, "e2e/serve.js"))
    const { launch } = require(path.join(base, "e2e/browser.js"))
    const server = await serve(base)
    let browser
    try {
      browser = await launch({})
    } catch (err) {
      await server.close()
      throw err
    }
    return { runner, server, browser }
  })().catch(err => {
    contextPromise = null
    throw err
  })
  return contextPromise
}

/**
 * 通用钩子里的教学规则：quiz 的 answer 只存在教师版 md、题库与教师版 PPTX 备注。
 * 放映页是大屏/公用机可见的产物，answer 不能出现在 DOM 属性里（ARCHITECTURE §5.2）。
 * id 与 limit 保留——发题与倒计时要用。
 */
function stripQuizAnswers(deck) {
  const nodes = deck.doc.querySelectorAll("[data-md2s-quiz-meta]")
  for (const el of nodes) {
    try {
      const meta = JSON.parse(el.getAttribute("data-md2s-quiz-meta"))
      delete meta.answer
      el.setAttribute("data-md2s-quiz-meta", JSON.stringify(meta))
    } catch (err) {
      // 读不懂的属性原样留着：宁可让出口断言拦下，也不静默吞
    }
  }
  return nodes.length
}

/**
 * student-deck 的教学规则：课堂题整块换恒占位（契约 §4、TEACHING-SPEC §七）。
 *
 * quiz 在 DOM 里不是一个容器，而是「题干 p[data-md2s-quiz]」+「选项
 * ul/ol[data-md2s-quiz-options=qid]」两个兄弟节点；答案藏在题干的 meta 属性里。
 * 三者一起清掉才叫服务端派生——前端隐藏一翻源码就露，不算。
 *
 * 占位块按「题干 1 行 + 每个选项 1 行」锁定最小高度：jsdom 量不到真实行高，
 * 但两投影必须共用同一套物理分页结果（契约 §4「一版讲义只分一次页」），
 * 盒子塌了页数就会分叉。M2b 按班填充时替换的是这块 div，不改版面。
 */
function replaceQuizzesWithSlots(deck) {
  const optionsByQid = new Map()
  for (const el of deck.doc.querySelectorAll("[data-md2s-quiz-options]")) {
    optionsByQid.set(el.getAttribute("data-md2s-quiz-options"), el)
  }

  const stems = [...deck.doc.querySelectorAll("[data-md2s-quiz]")]
  for (const stem of stems) {
    const qid = stem.getAttribute("data-md2s-quiz")
    const options = optionsByQid.get(qid)
    const lines = 1 + (options ? options.children.length : 0)

    const slot = deck.doc.createElement("div")
    slot.setAttribute("data-slot", qid)
    slot.setAttribute("data-slot-state", "placeholder")
    slot.style.setProperty("min-height", `calc(var(--fs-body, 42px) * 1.55 * ${lines})`)
    slot.textContent = "课堂题"

    stem.replaceWith(slot)
    if (options) options.remove()
  }
  if (stems.length > 0) {
    deck.css += SLOT_CSS
  }
  return stems.length
}

/**
 * 浏览器内的整题换占位（分页**之后**执行）。
 *
 * 第 3 刀在 jsdom 里用 min-height 估算插槽高度，紧凑讲义会与教师版差 1 页。
 * 契约 §4「一版讲义只分一次页」要求两投影页码严格一致，所以改为：
 * 两投影都按教师版 DOM 分页，收敛完之后再在真浏览器里换占位——此时
 * getBoundingClientRect 能量到原题块的真实高度，插槽按实测高度撑住，
 * 几何不再分叉。quiz 的题干/选项/meta 三个节点整块清掉，不是前端隐藏。
 *
 * 这段函数在 page.evaluate 里跑，必须自包含，不能引用 Node 侧变量。
 */
async function replaceQuizDomWithSlots(page) {
  await page.evaluate(() => {
    const optionsByQid = new Map()
    for (const el of document.querySelectorAll("[data-md2s-quiz-options]")) {
      optionsByQid.set(el.getAttribute("data-md2s-quiz-options"), el)
    }
    for (const stem of [...document.querySelectorAll("[data-md2s-quiz]")]) {
      const qid = stem.getAttribute("data-md2s-quiz")
      const options = optionsByQid.get(qid)
      const height = stem.getBoundingClientRect().height
        + (options ? options.getBoundingClientRect().height : 0)
      const slot = document.createElement("div")
      slot.setAttribute("data-slot", qid)
      slot.setAttribute("data-slot-state", "placeholder")
      slot.style.cssText = "display:flex;align-items:center;justify-content:center;" +
        "box-sizing:border-box;min-height:" + Math.max(120, Math.round(height)) + "px;" +
        "border:2px dashed #8a97a5;border-radius:12px;background:#f4f7fb;color:#5b6b7c;" +
        "font-size:var(--fs-body,42px);letter-spacing:.05em"
      slot.textContent = "课堂题"
      stem.replaceWith(slot)
      if (options) options.remove()
    }
  })
}

/**
 * 唯一的物理分页管线段：buildPage → injectRuntime → settleDeck。
 *
 * deck 族（出 HTML）与 pptx 族（逐页截屏）都从这里过，「预览什么样、导出就什么样」
 * 才不是口号。handler 拿到已分页的 page 自行消费，page 由本函数负责关闭；
 * 调用方不要复制这段管线（本目录 README「render 的实现要点」的硬约束）。
 */
async function withDeckPage(md, opts, root, handler) {
  if (typeof md !== "string") {
    throw new TypeError("md 必须是字符串")
  }
  const projection = opts.projection || "teacher-deck"
  const { runner, server, browser } = await getContext(root)
  const { deck, html } = await runner.buildPage(md, {
    name: projection,
    baseUrl: server.url,
    writeFile: false,
    transformDeck: opts.transformDeck,
  })

  const page = await browser.newPage()
  try {
    await page.setViewport({ width: deck.slideWidth, height: deck.slideHeight })
    // 同源虚拟页：KaTeX 字体走 server 的 HTTP，XHR 不会被 file:// 拒；md 与产物都不落盘
    const virtualUrl = `${server.url}${VIRTUAL_PATH}`
    await page.setRequestInterception(true)
    page.on("request", req => {
      if (req.url() === virtualUrl) {
        req.respond({ status: 200, contentType: "text/html; charset=utf-8", body: html })
      } else {
        req.continue()
      }
    })
    await page.goto(virtualUrl, { waitUntil: "load" })

    const deferred = deck.diagram && deck.diagram.deferred ? deck.diagram.deferred : []
    await runner.injectRuntime(page, deferred)
    // runner 的 injectRuntime 末尾那句 fonts.ready 在 return 之后不可达，宿主这里补上：
    // 字体没就位就量，中文字体高度全是错的，物理分页跟着全错。
    await page.evaluate(() => document.fonts.ready.then(() => true))

    const paginateOpts = {
      slideWidth: deck.slideWidth,
      slideHeight: deck.slideHeight,
      contMarker: "（续）",
      margin: 1,
      meta: deck.meta || null,
    }
    await runner.settleDeck(page, paginateOpts)
    // 学生系投影：分页收敛完之后再换占位，几何与教师版完全一致
    if (opts.postPaginate) {
      await replaceQuizDomWithSlots(page)
    }

    const finalHtml = await page.evaluate(() => window.md2slides.deckHtml())
    const counts = await page.evaluate(() => ({
      slideCount: document.querySelectorAll("section[data-slide]").length,
      quizCount: document.querySelectorAll("[data-md2s-quiz-meta]").length,
      slotCount: document.querySelectorAll("div[data-slot]").length,
    }))
    return await handler({ page, deck, runner, finalHtml, counts, projection })
  } finally {
    await page.close()
  }
}

/**
 * @param {string} md 教师版原文（含 frontmatter）
 * @param {object} [opts] projection：teacher-deck / student-deck
 * @param {string} root md2slides 工作树根目录
 * @returns {{html, css, slideCount, slideWidth, slideHeight, theme, themeWarning,
 *            renderMs, quizCount, slotCount}}
 */
async function renderDeck(md, opts = {}, root = null) {
  const projection = opts.projection || "teacher-deck"
  if (!DECK_PROJECTIONS.includes(projection)) {
    throw Object.assign(new Error(`投影【${projection}】尚未实现（当前支持 ${SUPPORTED_PROJECTIONS.join(" / ")}）`),
      { code: "ENGINE_PROJECTION_UNSUPPORTED", status: 400 })
  }
  const isStudent = projection === "student-deck"
  // 命中整 deck 缓存：跳过 diagram 绘制 + 物理分页，反复放映同一讲义秒开
  const cacheKey = deckCacheKey(md, projection, root)
  const hit = deckCache.get(cacheKey)
  if (hit) {
    return { ...hit, cached: true }
  }
  const started = Date.now()
  const result = await withDeckPage(md, {
    projection,
    transformDeck: stripQuizAnswers,
    postPaginate: isStudent,
  }, root, ({ deck, finalHtml, counts }) => ({
    html: finalHtml,
    css: deck.css,
    projection,
    ...counts,
    slideWidth: deck.slideWidth,
    slideHeight: deck.slideHeight,
    theme: deck.theme || null,
    themeWarning: deck.themeWarning || null,
    renderMs: Date.now() - started,
  }))
  result.cached = false
  deckCacheSet(cacheKey, result)
  return result
}

async function closeContext() {
  if (!contextPromise) return
  const pending = contextPromise
  contextPromise = null
  const { server, browser } = await pending
  await browser.close()
  await server.close()
}

module.exports = {
  renderDeck, withDeckPage, getContext, closeContext,
  stripQuizAnswers, replaceQuizzesWithSlots,
  SUPPORTED_PROJECTIONS, DECK_PROJECTIONS, PPTX_PROJECTIONS,
}
