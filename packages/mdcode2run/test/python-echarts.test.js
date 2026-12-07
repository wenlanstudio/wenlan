/**
 * pyecharts shim 验收——「可运行讲义」的交互图表契约（两个 runner 都盖）。
 * `node python-echarts.test.js`。解释器取 MDX_PYTHON（默认 anaconda 路径），没有就跳过；
 * pyecharts 未安装时同样整段跳过（1–8 章 matplotlib 机器不受影响）。
 */
const assert = require("assert")
const fs = require("fs")
const os = require("os")
const path = require("path")
const { runPython } = require("../lib/runners/python")
const { createPythonSession } = require("../lib/runners/python-session")

let passed = 0
const failures = []
const evaluate = async (name, fn) => {
  try {
    await fn()
    passed += 1
    console.log(`  ✓ ${name}`)
  } catch (e) {
    failures.push(`${name}\n    ${e.message}`)
    console.log(`  ✗ ${name}\n    ${e.message}`)
  }
}

const PYTHON = process.env.MDX_PYTHON || "D:/ProgramData/anaconda3/python.exe"
if (!fs.existsSync(PYTHON)) {
  console.log(`跳过：解释器不存在 ${PYTHON}（可用 MDX_PYTHON 覆盖）`)
  process.exit(0)
}

const TIMEOUT = 90000

;(async () => {
  console.log(`python: ${PYTHON}`)
  const probe = await runPython(PYTHON, "import pyecharts", { timeout: TIMEOUT })
  if (!probe.ok) {
    console.log("跳过：pyecharts 未安装（pip install pyecharts 后重跑）")
    process.exit(0)
  }

  console.log("== 一次性 runner ==")
  await evaluate("显式 render_notebook：kind=echarts，载荷含 w/h 与可 parse 的 option", async () => {
    const r = await runPython(PYTHON, [
      "from pyecharts import options as opts",
      "from pyecharts.charts import Bar",
      "bar = Bar(init_opts=opts.InitOpts(width='600px', height='300px'))",
      "bar.add_xaxis(['a', 'b'])",
      "bar.add_yaxis('系列', [1, 2])",
      "bar.render_notebook()",
    ].join("\n"), { timeout: TIMEOUT })
    assert.equal(r.ok, true, r.error)
    assert.equal(r.kind, "echarts", r.kind)
    assert.equal(r.echarts.length, 1)
    assert.equal(r.echarts[0].w, "600px")
    assert.equal(r.echarts[0].h, "300px")
    const option = JSON.parse(r.echarts[0].option)
    assert.ok(Array.isArray(option.series) && option.series.length >= 1, "option 应含 series")
  })

  await evaluate("无 render 调用：块尾清扫仍补发（对应 matplotlib 收尾收图）", async () => {
    const r = await runPython(PYTHON, [
      "from pyecharts.charts import Pie",
      "pie = Pie()",
      "pie.add('系列', [('a', 1), ('b', 2)])",
    ].join("\n"), { timeout: TIMEOUT })
    assert.equal(r.ok, true, r.error)
    assert.equal(r.kind, "echarts", r.kind)
    assert.equal(r.echarts.length, 1)
    const option = JSON.parse(r.echarts[0].option)
    assert.ok(option.series && option.series[0].type === "pie")
  })

  await evaluate("空图显式 render 静默：无 series 不显示、不写盘不报错", async () => {
    const r = await runPython(PYTHON, [
      "from pyecharts.charts import Bar",
      "bar = Bar()",
      "bar.render()",
    ].join("\n"), { timeout: TIMEOUT })
    assert.equal(r.ok, true, r.error)
    assert.notEqual(r.kind, "echarts", "空图不应触发 echarts 显示")
  })

  await evaluate("matplotlib 回归：仍走 figure 通道，echarts 字段为空", async () => {
    const r = await runPython(PYTHON, "import matplotlib.pyplot as plt\nplt.plot([1, 2])\nplt.show()", { timeout: TIMEOUT })
    assert.equal(r.ok, true, r.error)
    assert.equal(r.kind, "figure", r.kind)
    assert.equal(r.images.length, 1)
    assert.equal(r.echarts.length, 0)
  })

  console.log("== 会话 runner ==")
  const session = createPythonSession({ pythonPath: PYTHON })
  try {
    await evaluate("跨块：显式显示 → 尾表达式改动重显示（Jupyter 语义）", async () => {
      const a = await session.eval([
        "from pyecharts import options as opts",
        "from pyecharts.charts import Bar",
        "bar = Bar(init_opts=opts.InitOpts(width='600px', height='300px'))",
        "bar.add_xaxis(['a', 'b'])",
        "bar.add_yaxis('A', [1, 2])",
        "bar.render_notebook()",
      ].join("\n"), { timeout: TIMEOUT })
      assert.equal(a.ok, true, a.error)
      assert.equal(a.kind, "echarts", a.kind)
      const b = await session.eval("bar.add_yaxis('B', [3, 4])", { timeout: TIMEOUT })
      assert.equal(b.ok, true, b.error)
      assert.equal(b.kind, "echarts", "尾表达式是图表实例应重显示")
      assert.equal(b.echarts.length, 1)
      const option = JSON.parse(b.echarts[0].option)
      assert.equal(option.series.length, 2, "应带两个系列")
    })

    await evaluate("互不污染：matplotlib 块仍 figure，echarts 不跨块泄漏", async () => {
      const r = await session.eval("import matplotlib.pyplot as plt\nplt.plot([2, 1])\nplt.show()", { timeout: TIMEOUT })
      assert.equal(r.ok, true, r.error)
      assert.equal(r.kind, "figure", r.kind)
      assert.equal(r.echarts.length, 0, "echarts 不应跨块泄漏")
      const r2 = await session.eval("1 + 1", { timeout: TIMEOUT })
      assert.equal(r2.echarts.length, 0)
    })

    await evaluate("错误路径：echarts 字段恒在（空列表），会话仍可用", async () => {
      const r = await session.eval("1 / 0", { timeout: TIMEOUT })
      assert.equal(r.ok, false)
      assert.deepEqual(r.echarts, [])
      const r2 = await session.eval("print('still-alive')", { timeout: TIMEOUT })
      assert.equal(r2.ok, true, r2.error)
    })
  } finally {
    session.destroy("test-done")
  }

  console.log(`\n通过 ${passed} 项${failures.length ? `，失败 ${failures.length} 项` : ""}`)
  for (const f of failures) console.log(`  ✗ ${f}`)
  process.exit(failures.length ? 1 : 0)
})().catch(e => { console.error("脚本自身失败:", e); process.exit(1) })
