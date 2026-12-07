"use strict"
// 行级 DOM 包装（kit/codeLines.js）回归：文本节点值必须转义后才能进行片段。
// 背景（2026-12-06 SVG.md 讲义，stepLines: true）：wrapCodeLines 把 hljs 转义
// 文本（裸 `<`、`</` 字符）直接拼进行 HTML 再 innerHTML 回解析——闭合标签的
// `</` 在 "end tag open" 态撞上重开的 hljs span，被 bogus comment 整段吞掉，
// 放映里 `</text>` 只剩 `text>`（开标签的裸 `<` 侥幸回落为文本才没露馅）。

const test = require("node:test")
const assert = require("node:assert/strict")
const { JSDOM } = require("jsdom")

const { compose } = require("../../core/compose")
const { highlightCode } = require("../../core/render/highlight")
const { wrapCodeLines, splitIntoLines, CODE_LINE_CLASS } = require("../../kit/codeLines")

const docOf = () => new JSDOM("<!doctype html><html><body></body></html>").window.document

/** 走完整生产链（compose → 染色 → 行包装），返回包装后的 code 元素。 */
const wrappedCodeOf = md => {
  const doc = docOf()
  const { html } = compose(md, { document: doc })
  doc.body.innerHTML = html
  highlightCode(doc)
  const code = doc.querySelector("pre > code")
  const lineEls = wrapCodeLines(code)
  return { code, lineEls, doc }
}

test("```html 围栏的闭合标签在行包装后逐字保留（SVG.md 实测回归）", () => {
  const md = `\`\`\`html
<svg width="1200" height="200">
        <text x="0" y="200" fill="red" font-size="200" text-anchor="start">
 I love SVG!!!
        </text>
    </svg>
\`\`\`
`
  const { code } = wrappedCodeOf(md)
  assert.ok(code.textContent.includes("</text>"), "</text> 被吞了")
  assert.ok(code.textContent.includes("</svg>"), "</svg> 被吞了")
  assert.ok(!code.textContent.includes("text>\n    svg>"), "闭合标签只剩残骸")
})

test("行包装前后 textContent 逐字一致（含比较符/泛型/实体字符）", () => {
  const md = `\`\`\`java
List<String> a = list.stream().filter(x -> x < 10 && x > 0).toList();
if (a.isEmpty()) System.out.println("&amp; not an entity");
\`\`\`
`
  const doc = docOf()
  const { html } = compose(md, { document: doc })
  doc.body.innerHTML = html
  highlightCode(doc)
  const code = doc.querySelector("pre > code")
  const before = code.textContent
  const lineEls = wrapCodeLines(code)
  // splitIntoLines 弹掉尾随空行（尾随 \n 不重建）——除这一条既有约定外逐字不变
  assert.equal(code.textContent, before.replace(/\n$/, ""), "包装破坏了 textContent")
  assert.equal(lineEls.length, before.replace(/\n$/, "").split("\n").length, "行数与换行数不一致")
  assert.ok(before.includes("List<String>"), "泛型尖括号丢失")
})

test("跨行 span 的行片段每行都是闭合 HTML（标签栈闭合/重开不串行）", () => {
  // 多行字符串让 hljs 产出跨行的 hljs-string span
  const md = `\`\`\`python
text = """
line one
line two
"""
\`\`\`
`
  const { lineEls, doc } = wrappedCodeOf(md)
  assert.ok(lineEls.length > 1, "多行字符串应切出多行")
  for (const el of lineEls) {
    const probe = doc.createElement("div")
    probe.innerHTML = el.innerHTML // 只在解析无异常时成立；textContent 相等见上
    assert.equal(probe.textContent, el.textContent, "行片段回解析后文本漂移")
  }
})

test("纯文本行不因转义引入实体字面量", () => {
  const md = `\`\`\`shell
echo "a & b < c > d"
\`\`\`
`
  const { code } = wrappedCodeOf(md)
  assert.ok(code.textContent.includes(`echo "a & b < c > d"`), "实体转义泄漏成字面量")
})

test("wrapCodeLines 幂等：重复调用返回既有行元素，不叠加包装", () => {
  const md = `\`\`\`js
const a = 1;
const b = 2;
\`\`\`
`
  const { code, lineEls } = wrappedCodeOf(md)
  const again = wrapCodeLines(code)
  assert.equal(again.length, lineEls.length)
  assert.equal(code.querySelectorAll(`.${CODE_LINE_CLASS}`).length, lineEls.length)
  assert.deepEqual(again, lineEls)
})

test("splitIntoLines：空块至少一行，尾随换行的空行不算内容", () => {
  const doc = docOf()
  const code = doc.createElement("code")
  code.textContent = ""
  assert.deepEqual(splitIntoLines(code), [""])
  const code2 = doc.createElement("code")
  code2.textContent = "x\n"
  assert.deepEqual(splitIntoLines(code2), ["x"])
})
