"use strict"

const { test } = require("node:test")
const assert = require("node:assert/strict")
const { JSDOM } = require("jsdom")

const OVERLAY_PATH = require.resolve("../../kit/quiz/deck-overlay.js")

function loadOverlay() {
  const dom = new JSDOM("<!doctype html><html><head></head><body></body></html>")
  globalThis.window = dom.window
  globalThis.document = dom.window.document
  delete require.cache[OVERLAY_PATH]
  require(OVERLAY_PATH)
  return dom.window
}

test("deck-overlay 支持多选答案串与本地预览揭晓态", () => {
  const win = loadOverlay()
  const deck = win.Md2sQuizDeck
  assert.ok(deck && typeof deck.mount === "function")

  const root = deck.mount({
    phase: "revealed",
    questionKey: "q2",
    stem: "多选题干",
    options: ["甲", "乙", "丙"],
    limitSec: 30,
    remainingSec: 0,
    reveal: { answer: "AC", answerLabel: "AC", distribution: [], leaderboard: [] },
    showControls: true,
    localPreview: true,
  }, {})

  const correct = [...root.querySelectorAll(".md2s-quiz-opt.md2s-quiz-correct")]
  assert.deepEqual(correct.map(el => el.textContent.trim()), ["A.甲", "C.丙"])
  assert.match(root.querySelector(".md2s-quiz-answer").textContent, /AC/)
  assert.match(root.querySelector(".md2s-quiz-stat").textContent, /作答回传待接入/)
  assert.ok(root.querySelector('[data-md2s-quiz-action="next"]'), "揭晓态有下一题按钮")

  deck.destroy(root)
  delete globalThis.Md2sQuizDeck
  delete globalThis.window
  delete globalThis.document
})
