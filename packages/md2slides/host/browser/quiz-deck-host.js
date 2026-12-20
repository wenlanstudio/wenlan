"use strict"

/**
 * quiz-deck-host.js — deck 页发题宿主适配器（C 阶段）。
 *
 * 分工：本题卡语义来自 @wenlanstudio/quiz-spec（经 core/quiz/parse 从 DOM 读回），
 * 发题 UI 唯一实现是 kit/quiz/deck-overlay.js（window.Md2sQuizDeck）。本模块只做
 * 两者之间的连接：给题干挂「发题」按钮、把题卡投影成 overlay state、处理教师动作，
 * 并把动作以 postMessage 事件抛给宿主。C 阶段不连 WS、不收学生作答——D 阶段接。
 *
 * 事件（页面 → 宿主）：
 *   md2s:quiz-publish { qid, spec }
 *   md2s:quiz-reveal  { qid, answer, answerLabel }
 *   md2s:quiz-void    { qid }
 *   md2s:quiz-next    { from, to }
 *   md2s:quiz-exit    { qid }
 */

const { readQuizzes } = require("../../core/quiz/parse")

const letterOf = i => String.fromCharCode(65 + i)

function createQuizDeckHost(options = {}) {
  const doc = options.document || (typeof document !== "undefined" ? document : null)
  const emit = typeof options.emit === "function" ? options.emit : () => {}
  const getDeck = typeof options.getDeck === "function"
    ? options.getDeck
    : () => globalThis.Md2sQuizDeck || (typeof window !== "undefined" ? window.Md2sQuizDeck : null)

  let questions = []
  let decorated = []
  let overlayRoot = null
  let currentIndex = -1
  let timer = null
  let deadline = 0
  let remaining = 0
  let voidArmed = false

  const send = (type, payload = {}) => emit({ type, ...payload })
  const current = () => (currentIndex >= 0 ? questions[currentIndex] : null)

  /** 抛给宿主/未来 quiz-h5 的题目语义；不把 DOM 节点带过桥。 */
  const publicSpec = q => ({
    id: q.qid,
    kind: q.kind,
    stem: q.stem,
    options: [...q.options],
    answer: q.answer,
    answerText: q.answerText,
    limitSec: q.limitSec,
  })

  const answerIndexes = q => {
    if (Array.isArray(q.answer)) return q.answer
    return Number.isInteger(q.answer) ? [q.answer] : []
  }

  const revealOf = q => {
    const indexes = answerIndexes(q)
    if (q.kind === "fill" || q.kind === "essay") {
      return {
        answer: "",
        answerLabel: q.answerText || "见讲义参考答案",
        distribution: [],
        leaderboard: [],
      }
    }
    const answer = indexes.map(letterOf).join("")
    const label = q.kind === "judge"
      ? indexes.map(i => (i === 0 ? "正确" : "错误")).join("、")
      : answer
    return { answer, answerLabel: label || "—", distribution: [], leaderboard: [] }
  }

  const stateFor = (q, phase, extra = {}) => ({
    phase,
    questionKey: q.qid,
    stem: q.stem,
    options: [...q.options],
    limitSec: q.limitSec,
    remainingSec: remaining,
    online: extra.online || 0,
    answered: extra.answered || 0,
    reveal: extra.reveal || (phase === "revealed" ? revealOf(q) : null),
    leaderboard: extra.leaderboard || [],
    showControls: true,
    voidArmed,
    localPreview: extra.localPreview !== false,
  })

  const stopTimer = () => {
    if (timer) clearInterval(timer)
    timer = null
  }

  const startTimer = q => {
    stopTimer()
    remaining = Math.max(1, Number(q.limitSec) || 30)
    deadline = Date.now() + remaining * 1000
    timer = setInterval(() => {
      remaining = Math.max(0, Math.ceil((deadline - Date.now()) / 1000))
      const deck = getDeck()
      if (overlayRoot && deck && typeof deck.render === "function") {
        deck.render(overlayRoot, stateFor(q, "running"))
      }
      if (remaining === 0) stopTimer()
    }, 1000)
  }

  const removeOverlay = () => {
    stopTimer()
    if (overlayRoot) {
      const deck = getDeck()
      if (deck && typeof deck.destroy === "function") deck.destroy(overlayRoot)
      else if (overlayRoot.remove) overlayRoot.remove()
    }
    overlayRoot = null
    currentIndex = -1
    voidArmed = false
  }

  const renderRunning = q => {
    const deck = getDeck()
    if (!deck) return
    const state = stateFor(q, "running")
    if (overlayRoot && typeof deck.render === "function") {
      deck.render(overlayRoot, state)
      return
    }
    if (typeof deck.mount !== "function") return
    overlayRoot = deck.mount(state, {
      onClose: () => {
        const qid = current()?.qid
        removeOverlay()
        send("md2s:quiz-exit", { qid })
      },
      onAction: handleAction,
    })
  }

  const renderRevealed = q => {
    const deck = getDeck()
    if (!overlayRoot || !deck || typeof deck.render !== "function") return
    stopTimer()
    deck.render(overlayRoot, stateFor(q, "revealed"))
  }

  function handleAction(action) {
    const q = current()
    if (!q) return
    if (action === "close") {
      voidArmed = false
      const reveal = revealOf(q)
      renderRevealed(q)
      send("md2s:quiz-reveal", { qid: q.qid, answer: reveal.answer, answerLabel: reveal.answerLabel })
      return
    }
    if (action === "reopen") {
      voidArmed = false
      startTimer(q)
      renderRunning(q)
      send("md2s:quiz-publish", { qid: q.qid, spec: publicSpec(q) })
      return
    }
    if (action === "void") {
      if (!voidArmed) {
        voidArmed = true
        renderRunning(q)
        return
      }
      voidArmed = false
      removeOverlay()
      send("md2s:quiz-void", { qid: q.qid })
      return
    }
    if (action === "next") {
      const from = q.qid
      const nextIndex = currentIndex + 1
      const to = questions[nextIndex]
      removeOverlay()
      send("md2s:quiz-next", { from, to: to ? to.qid : null })
      if (to) launch(nextIndex)
      return
    }
    if (action === "exit") {
      removeOverlay()
      send("md2s:quiz-exit", { qid: q.qid })
    }
  }

  function launch(index) {
    const q = questions[index]
    if (!q) return
    currentIndex = index
    voidArmed = false
    startTimer(q)
    renderRunning(q)
    send("md2s:quiz-publish", { qid: q.qid, spec: publicSpec(q) })
  }

  const undecorate = () => {
    for (const item of decorated) {
      if (item.button && item.button.parentNode === item.stemEl) item.button.remove()
      if (item.textWrap && item.textWrap.parentNode === item.stemEl) {
        while (item.textWrap.firstChild) item.stemEl.insertBefore(item.textWrap.firstChild, item.textWrap)
        item.textWrap.remove()
      }
      if (item.stemEl) item.stemEl.classList.remove("md2s-quiz-with-launch")
    }
    decorated = []
  }

  const decorate = () => {
    undecorate()
    if (!doc) return 0
    questions = readQuizzes(doc)
    questions.forEach((q, index) => {
      if (!q.stemEl) return
      const textWrap = doc.createElement("div")
      textWrap.className = "md2s-quiz-inline-text"
      while (q.stemEl.firstChild) textWrap.appendChild(q.stemEl.firstChild)
      const button = doc.createElement("button")
      button.type = "button"
      button.className = "md2s-quiz-launch"
      button.setAttribute("data-md2s-quiz-launch", "")
      button.textContent = "发题"
      button.title = "发放本题到学生端（C 阶段为本地预览）"
      button.addEventListener("click", ev => {
        ev.preventDefault()
        ev.stopPropagation()
        launch(index)
      })
      q.stemEl.classList.add("md2s-quiz-with-launch")
      q.stemEl.appendChild(textWrap)
      q.stemEl.appendChild(button)
      decorated.push({ stemEl: q.stemEl, textWrap, button })
    })
    return questions.length
  }

  const destroy = () => {
    removeOverlay()
    undecorate()
    questions = []
  }

  /** 文枢 WS 统计回灌：教师浮层显示真实在线/已答，不再是本地 0。 */
  const applyStats = stats => {
    const q = current()
    const deck = getDeck()
    if (!q || !overlayRoot || !deck || typeof deck.render !== "function") return
    const phase = overlayRoot.__quizDeck?.state?.phase === "revealed" ? "revealed" : "running"
    const reveal = phase === "revealed" ? (overlayRoot.__quizDeck.state.reveal || revealOf(q)) : null
    deck.render(overlayRoot, stateFor(q, phase, {
      online: stats?.online || 0,
      answered: stats?.answered || 0,
      reveal,
      localPreview: false,
    }))
  }

  /** 文枢 WS 揭晓回灌：答案与分布以服务端归一结果为准。 */
  const applyRemoteReveal = payload => {
    const q = current()
    const deck = getDeck()
    if (!q || !overlayRoot || !deck || typeof deck.render !== "function") return
    stopTimer()
    const reveal = revealOf(q)
    if (payload?.answer) {
      reveal.answer = String(payload.answer)
      reveal.answerLabel = String(payload.answer)
    }
    if (Array.isArray(payload?.distribution)) reveal.distribution = payload.distribution
    if (Array.isArray(payload?.leaderboard)) reveal.leaderboard = payload.leaderboard
    deck.render(overlayRoot, stateFor(q, "revealed", {
      online: payload?.online || 0,
      answered: payload?.answered || 0,
      reveal,
      localPreview: false,
    }))
  }

  return {
    decorate,
    destroy,
    launch,
    applyStats,
    applyRemoteReveal,
    questions: () => questions.map(q => publicSpec(q)),
    current: () => {
      const q = current()
      return q ? publicSpec(q) : null
    },
    debug: () => ({
      count: questions.length,
      currentIndex,
      overlay: !!overlayRoot,
      remaining,
      voidArmed,
    }),
  }
}

module.exports = { createQuizDeckHost }
