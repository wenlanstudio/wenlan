"use strict"

/**
 * check-diagram-libs.js — host/lib 的图表运行时是否仍与编辑器（muya）同库同版本。
 *
 * host/lib 是提交进仓库的产物（见 build-diagram-libs.js 头注）：muya 升级某个库之后，
 * 这里不会自动跟着变，文视图与览/示视图就会用不同版本画同一张图。本检查把直接拷贝的
 * 那批库与 muya 当前安装的文件逐字节比较，不同就报 STALE，并提示重跑构建脚本。
 *
 * 只比较 build-diagram-libs.js 的 COPY_LIBS。flowchart / sequence 是 esbuild 打包产物，
 * 同一份源码换一个打包工具版本，产物的变量名就不一样，逐字节比较会误报，所以不在这里
 * 比较；host/lib 里的 plantuml.jar、pptxgen.bundle.js 另有来源，也不在范围内。
 *
 * muya 的依赖没装时无从比较（md2slides 可以脱离 muya 单独使用），报 SKIP 并以 0 退出。
 *
 * Usage:  node tools/check-diagram-libs.js
 */

const fs = require("fs")
const path = require("path")
const { COPY_LIBS, MUYA_NM } = require("./build-diagram-libs")

const ROOT = path.resolve(__dirname, "..")
const LIB = path.join(ROOT, "host", "lib")

const main = () => {
  if (!fs.existsSync(MUYA_NM)) {
    console.log(`SKIP  host/lib: muya node_modules 不在 ${MUYA_NM}，无法比较（可用 MUYA_NODE_MODULES 指路）`)
    return
  }

  const stale = []
  const noSource = []
  for (const [name, rel] of COPY_LIBS) {
    const committed = path.join(LIB, name)
    const source = path.join(MUYA_NM, rel)
    if (!fs.existsSync(source)) {
      noSource.push(`${name}  ← muya:${rel}`)
    } else if (!fs.existsSync(committed) || !fs.readFileSync(committed).equals(fs.readFileSync(source))) {
      stale.push(`${name}  ← muya:${rel}`)
    }
  }

  if (noSource.length) {
    for (const line of noSource) console.error(`NOSOURCE  host/lib/${line}（muya 里已没有这个文件，清单或来源需要调整）`)
  }
  if (stale.length) {
    for (const line of stale) console.error(`STALE  host/lib/${line}`)
    console.error(
      `\n${stale.length} 个文件与 muya 当前安装的版本不一致。` +
        "在 wenlan/packages/md2slides 下重跑 `node tools/build-diagram-libs.js` 并提交产物。"
    )
  }
  if (stale.length || noSource.length) process.exit(1)
  console.log(`OK  host/lib 的 ${COPY_LIBS.length} 个直接拷贝的图表库均与 muya 当前安装的版本一致。`)
}

main()
