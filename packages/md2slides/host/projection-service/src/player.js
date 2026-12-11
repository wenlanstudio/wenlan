"use strict"

/**
 * 放映器静态资源（M2a 第 4 刀，M2a D 线）。
 *
 * kit/player 是 CommonJS，不能直接 <script src>；`e2e/bundle.js` 的 bundleScript
 * 会把它和 core/section、kit/steps、kit/swipe 收成一个自执行浏览器脚本。
 * 引擎只负责产出这段脚本，对外下发由 wenshu 做（契约 §1：引擎不暴露给学生/教师）。
 *
 * 不引 host/marktext/dist/deck-full.js：那是 marktext 形态的整条渲染管线 bundle，
 * 会重跑 compose、还要 /assets.json 等路由；而 wenshu 手里已经是分页收敛后的
 * section 序列，只需要一个播放器。
 */

const path = require("node:path")
const { requireRoot } = require("./core")

let cached = null

function playerBundle(root) {
  if (cached) return cached
  const base = requireRoot(root, "放映器脚本")
  const { bundleScript } = require(path.join(base, "e2e/bundle.js"))
  const { PLAYER_CSS } = require(path.join(base, "kit/player.js"))
  cached = {
    script: bundleScript(path.join(base, "kit/player.js")),
    css: PLAYER_CSS,
  }
  return cached
}

module.exports = { playerBundle }
