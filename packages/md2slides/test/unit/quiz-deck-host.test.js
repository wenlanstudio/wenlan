"use strict"

const { test } = require("node:test")
const assert = require("node:assert/strict")
const { JSDOM } = require("jsdom")

const { createQuizDeckHost } = require("../../host/browser/quiz-deck-host")

const docOf = () => {
  const dom = new JSDOM(`<!doctype html><html><body>
    <p data-md2s-quiz="q1" data-md2s-quiz-meta='{"id":"q1","kind":"single","answer":0,"limit":20}'>第一题题干</p>
    <ul data-md2s-quiz-options="q1"><li>A. 甲</li><li>B. 乙</li></ul>
    <p data-md2s-quiz="q2" data-md2s-quiz-meta='{"id":"q2","kind":"multi","answer":[0,2],"limit":30}'>第二题题干</p>
    <ul data-md2s-quiz-options="q2"><li>A. 丙</li><li>B. 丁</li><li>C. 戊</li></ul>
  </body></html>`)
  return dom.window.document
}

function deckStub() {
  const calls = { mount: [], render: [], destroy: [], state: null, opts: null }
  const root = { remove() { calls.destroy.push(root) } }
  globalThis.Md2sQuizDeck = {
    injectCss() {},
    mount(state, opts) {
      calls.mount.push(state)
      calls.state = state
      calls.opts = opts
      return root
    },
    render(_root, state) {
      calls.render.push(state)
      calls.state = state
    },
    destroy(target) {
      calls.destroy.push(target)
    },
  }
  return calls
}

test("decorate 挂发题按钮，destroy 还原题干 DOM", () => {
  const doc = docOf()
  const host = createQuizDeckHost({ document: doc })
  assert.equal(host.decorate(), 2)
  assert.equal(doc.querySelectorAll("[data-md2s-quiz-launch]").length, 2)
  assert.match(doc.querySelector('[data-md2s-quiz="q1"]').textContent, /发题/)
  host.destroy()
  assert.equal(doc.querySelectorAll("[data-md2s-quiz-launch]").length, 0)
  assert.equal(doc.querySelector('[data-md2s-quiz="q1"]').textContent.trim(), "第一题题干")
})

test("发题 → 揭晓 → 下一题走共享 spec 语义与 deck-overlay state", () => {
  const doc = docOf()
  const calls = deckStub()
  const emitted = []
  const host = createQuizDeckHost({ document: doc, emit: msg => emitted.push(msg) })
  host.decorate()

  const buttons = doc.querySelectorAll("[data-md2s-quiz-launch]")
  buttons[0].click()
  assert.equal(emitted[0].type, "md2s:quiz-publish")
  assert.equal(emitted[0].spec.id, "q1")
  assert.equal(emitted[0].spec.kind, "single")
  assert.deepEqual(emitted[0].spec.options, ["甲", "乙"])
  assert.equal(calls.state.phase, "running")
  assert.equal(calls.state.questionKey, "q1")

  calls.opts.onAction("close")
  assert.equal(calls.state.phase, "revealed")
  assert.equal(calls.state.reveal.answer, "A")
  assert.equal(calls.state.localPreview, true)
  assert.equal(emitted.filter(m => m.type === "md2s:quiz-reveal").length, 1)

  calls.opts.onAction("next")
  assert.ok(emitted.some(m => m.type === "md2s:quiz-next" && m.from === "q1" && m.to === "q2"))
  assert.equal(calls.mount.length, 2)
  assert.equal(calls.state.phase, "running")
  assert.equal(calls.state.questionKey, "q2")

  calls.opts.onAction("close")
  assert.equal(calls.state.reveal.answer, "AC", "多选揭晓保留字母串")
  assert.equal(calls.state.reveal.answerLabel, "AC")

  calls.opts.onAction("exit")
  assert.equal(emitted.filter(m => m.type === "md2s:quiz-exit").length, 1)
  host.destroy()
  delete globalThis.Md2sQuizDeck
})
