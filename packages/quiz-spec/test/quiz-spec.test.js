'use strict'

const { test } = require('node:test')
const assert = require('node:assert/strict')

const {
  parseQuizSpec,
  normalizeJsonAnswer,
  stripOptionPrefix,
  parseJsonBlock,
} = require('../index.js')

test('strict JSON answers: one canonical spelling per type', () => {
  assert.equal(normalizeJsonAnswer('B', 'single'), 1)
  assert.equal(normalizeJsonAnswer(0, 'single'), null)
  assert.equal(normalizeJsonAnswer('b', 'single'), null)
  assert.deepStrictEqual(normalizeJsonAnswer('AC', 'multi'), [0, 2])
  assert.equal(normalizeJsonAnswer([0, 2], 'multi'), null)
  assert.equal(normalizeJsonAnswer('AA', 'multi'), null)
  assert.equal(normalizeJsonAnswer(true, 'judge'), 0)
  assert.equal(normalizeJsonAnswer('T', 'judge'), null)
  assert.equal(normalizeJsonAnswer('jps ', 'fill'), 'jps')
  assert.equal(normalizeJsonAnswer(null, 'essay'), null)
})

test('option prefixes are display-only', () => {
  assert.deepStrictEqual(stripOptionPrefix('A. 单机模式'), { text: '单机模式', letter: 'A' })
  assert.deepStrictEqual(stripOptionPrefix('(b) 伪分布式'), { text: '伪分布式', letter: 'B' })
  assert.deepStrictEqual(stripOptionPrefix('以上都对'), { text: '以上都对', letter: null })
})

test('parseQuizSpec normalizes a relaxed JSON fence into one shared spec', () => {
  const body = [
    '{',
    '  // 作者手写前缀只影响展示',
    "  stem: '哪一种不启动守护进程？',",
    "  options: ['A. 单机模式', '伪分布式', '完全分布式',],",
    "  answer: 'A',",
    '  difficulty: 2,',
    "  kp: ['部署模式'],",
    "  explain: '单机模式无守护进程。',",
    '}',
  ].join('\n')

  const parsed = parseQuizSpec(body, 'quiz-single')
  assert.equal(parsed.ok, true)
  assert.deepStrictEqual(parsed.problems, [])
  assert.equal(parsed.fields.kind, 'single')
  assert.equal(parsed.fields.type, 'single')
  assert.equal(parsed.fields.stem, '哪一种不启动守护进程？')
  assert.deepStrictEqual(parsed.fields.options[0], { text: '单机模式', letter: 'A' })
  assert.equal(parsed.fields.answer, 0)
  assert.equal(parsed.fields.difficulty, 2)
  assert.deepStrictEqual(parsed.fields.kp, ['部署模式'])
  assert.equal(parsed.spec, parsed.fields)
})

test('judge sugar keeps one storage type and one display kind', () => {
  const parsed = parseQuizSpec(JSON.stringify({
    type: 'judge',
    stem: '需要 SSH 免密。',
    answer: false,
  }), 'quiz-single')
  assert.equal(parsed.ok, true)
  assert.equal(parsed.fields.type, 'single')
  assert.equal(parsed.fields.kind, 'judge')
  assert.equal(parsed.fields.isJudge, true)
  assert.deepStrictEqual(parsed.fields.options.map(o => o.text), ['正确', '错误'])
  assert.equal(parsed.fields.answer, 1)
})

test('publish-grade problems stay on the shared result', () => {
  const cases = [
    [{ stem: '多选', options: ['甲', '乙'], answer: 'A' }, 'quiz-multi', 'QUIZ_JSON_FIELD'],
    [{ stem: '填空没有空位', answer: '答' }, 'quiz-fill', 'QUIZ_JSON_FIELD'],
    [{ stem: '题干', options: ['甲', '乙'], answer: 'A', difficulty: 9 }, 'quiz-single', 'BAD_ENUM'],
    [{ stem: '题干', options: ['甲', '乙'], answer: 'A', kp: '核心 配置' }, 'quiz-single', 'QUIZ_KP_PATH'],
    [{ stem: '题干', options: ['甲'], answer: '答' }, 'quiz-essay', 'QUIZ_JSON_FIELD'],
    [{ stem: '题干', options: ['甲', '乙'], answer: 'a' }, 'quiz-single', 'QUIZ_BAD_ANSWER'],
  ]
  for (const [raw, fence, code] of cases) {
    const parsed = parseQuizSpec(JSON.stringify(raw), fence)
    assert.equal(parsed.ok, true, `${fence} should still produce a quiz`)
    assert.ok(parsed.problems.some(p => p.code === code), `${fence} should report ${code}`)
  }
})

test('structural failures refuse to become a spec', () => {
  assert.equal(parseQuizSpec('这不是 JSON', 'quiz-single').code, 'QUIZ_JSON_UNREADABLE')
  assert.equal(parseQuizSpec('[1, 2]', 'quiz-single').reason, 'object')
  assert.equal(parseQuizSpec(JSON.stringify({ options: ['甲', '乙'] }), 'quiz-single').code, 'QUIZ_NO_STEM')
  assert.equal(parseQuizSpec(JSON.stringify({ stem: '题干' }), 'quiz-single').code, 'QUIZ_NO_OPTIONS')
})

test('JSON block leniency remains shared with diagram blocks', () => {
  const value = parseJsonBlock("// comment\noption = { a: 'x', b: [1, 2,], }")
  assert.deepStrictEqual(value, { a: 'x', b: [1, 2] })
})
