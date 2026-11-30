#!/usr/bin/env node
/**
 * sync-md2slides.mjs — 把 md2slides 的 marktext 资产包同步进 desktop 的资源目录。
 *
 * ```sh
 * # 先在 md2slides 仓产包（build:host + pack 一步到位）
 * cd ../md2slides && npm run pack:marktext
 * # 再同步（本仓根目录）
 * node scripts/sync-md2slides.mjs
 * ```
 *
 * 产物 packages/desktop/resources/md2slides/ 不进 git（.gitignore）；main 进程的
 * md2slides IPC（src/main/ipc/md2slides.ts）按这份布局 require server.js 并把整包
 * 挂到本地服务的 `/` 下。deck 页面（deck.html + dist/deck-full.js）、主题、KaTeX
 * 字体、图表运行时全从这里出。
 *
 * CI 里源目录不在兄弟仓、而是 checkout 到工作区的子目录，用环境变量指过去：
 *   MD2SLIDES_ASSETS=.ci-md2slides/out/marktext node scripts/sync-md2slides.mjs
 * 同步结束会跑 scripts/check-md2slides-assets.mjs 做完整性闸门（缺件直接失败）。
 */
import { spawnSync } from 'node:child_process'
import { copyFileSync, cpSync, existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { dirname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const here = dirname(fileURLToPath(import.meta.url))
// 默认布局：本仓与 md2slides 仓是兄弟目录；CI 用 MD2SLIDES_ASSETS 覆盖（相对工作区根）。
const src = process.env.MD2SLIDES_ASSETS
  ? resolve(process.env.MD2SLIDES_ASSETS)
  : resolve(here, '..', '..', 'md2slides', 'out', 'marktext')
const dest = resolve(here, '..', 'packages', 'desktop', 'resources', 'md2slides')

if (!existsSync(resolve(src, 'deck.html')) || !existsSync(resolve(src, 'server.js'))) {
  console.error(`资产包不完整：${src}`)
  console.error('先在 md2slides 仓跑 npm run pack:marktext（会先 build:host 再打包）')
  process.exit(1)
}

rmSync(dest, { recursive: true, force: true })
mkdirSync(dest, { recursive: true })
cpSync(src, dest, { recursive: true })
console.log(`md2slides 资产包已同步：${src} → ${dest}`)

// M4.2：分页决策内核（md2slides 产包 lib/layout-core.js，纯函数零 DOM）
// vendor 进 renderer 源树——单源在 md2slides，本仓只读；纸叶 v2 块内切分
// 与 deck 共用同一份策略合同（view-model §5 / M4）。改动内核 → 在 md2slides
// 跑 npm run pack:marktext → 重跑本脚本，vendor 文件随包再生。
const vendorSrc = resolve(src, 'lib', 'layout-core.js')
if (!existsSync(vendorSrc)) {
  console.error('资产包缺 lib/layout-core.js——md2slides 侧 pack:marktext 太旧，请重新产包')
  process.exit(1)
}
const vendorDestDir = resolve(
  here, '..', 'packages', 'desktop', 'src', 'renderer', 'src', 'vendor', 'md2slides'
)
mkdirSync(vendorDestDir, { recursive: true })
const banner =
  '// VENDORED — source: md2slides core/paginate/layout-core.js（勿手改；\n' +
  '// 在 md2slides 跑 `npm run pack:marktext` 后重跑 scripts/sync-md2slides.mjs 再生）\n'
// CJS → ESM：单源仓保持 CJS（deck 打包链吃它），vendored 副本必须转 ESM——
// dev 下 vite 对源码文件不做 CJS 互操（生产构建有 rollup 互操），具名导入
// 一个 module.exports 形态的源文件会让整个渲染器模块图在加载期炸掉（纯白）。
const body = readFileSync(vendorSrc, 'utf-8')
const esmBody = body.replace(/module\.exports\s*=\s*\{/, 'export {')
if (esmBody === body || /module\.exports/.test(esmBody)) {
  console.error('layout-core 的导出形态变了（非 module.exports = { … } 或转换后仍有残留）——')
  console.error('请相应更新本脚本的 CJS→ESM 转换与 renderer 侧消费方式')
  process.exit(1)
}
writeFileSync(resolve(vendorDestDir, 'layout-core.js'), banner + esmBody)
console.log(`layout-core 已 vendor（CJS→ESM）→ ${vendorDestDir}`)

// 「示」视图放映执行桥：本仓自有的页面内脚本（不是 md2slides 上游产物）。
// 放在 resources-src/ 里进 git，随着每次全量覆盖重新拷入 + 重新注入，避免手改
// gitignored 的 resources/ 副本被下一次 sync 抹掉。脚本与 deck.html 同源，能直调
// window.deckFull.getPlayer()，也绕开了跨源 iframe 不能从宿主写 DOM 的限制。
const execSrc = resolve(
  here, '..', 'packages', 'desktop', 'resources-src', 'md2slides', 'exec-present.js'
)
if (!existsSync(execSrc)) {
  console.error('缺 resources-src/md2slides/exec-present.js——放映执行桥源文件不见了')
  process.exit(1)
}
copyFileSync(execSrc, resolve(dest, 'exec-present.js'))

const deckHtmlPath = resolve(dest, 'deck.html')
const execTag = '<script src="/exec-present.js"></script>'
const deckHtml = readFileSync(deckHtmlPath, 'utf-8')
if (!deckHtml.includes(execTag)) {
  if (!deckHtml.includes('</body>')) {
    console.error('deck.html 结构变了（找不到 </body>）——注入执行桥需要人工核对')
    process.exit(1)
  }
  writeFileSync(deckHtmlPath, deckHtml.replace('</body>', `  ${execTag}\n</body>`))
}
console.log('放映执行桥已注入 → resources/md2slides/exec-present.js + deck.html')

// 放映发题浮层唯一 UI（md2slides kit 产物，文览 Electron 与文枢 Web 共用）：
// deck.html 引用 /quiz-deck.js，而本脚本整目录 rmSync 会把它抹掉——此前靠
// 「sync 之后再手动跑 md2slides 的 sync-deck-overlay.mjs」的时序约定，漏跑即出
// 残包（v1.1.x 装机版发题浮层全灭就是这个坑）。改为本脚本直接代拷，时序约定退役；
// sync-deck-overlay.mjs 仍负责 dist 与文枢两个目标。
// kit 源文件按布局探测：本地是仓外兄弟目录；CI 上 md2slides 被 action 克隆到
// .ci-md2slides（v1.1.0 mdcode2run link: 悬空同款教训——仓外路径必须给 CI 布局
// 一个出口）。action 已把包目录放进 MD2SLIDES_ASSETS，kit 相对同一克隆根。
const quizDeckCandidates = [
  resolve(here, '..', '..', 'md2slides', 'kit', 'quiz', 'deck-overlay.js'),
  resolve(here, '..', '..', '.ci-md2slides', 'kit', 'quiz', 'deck-overlay.js')
]
const quizDeckSrc = quizDeckCandidates.find(p => existsSync(p))
if (!quizDeckSrc) {
  console.error('缺 md2slides/kit/quiz/deck-overlay.js（本地兄弟目录与 CI .ci-md2slides 都没有）')
  process.exit(1)
}
copyFileSync(quizDeckSrc, resolve(dest, 'quiz-deck.js'))
const quizTag = '<script src="/quiz-deck.js"></script>'
const deckHtmlForQuiz = readFileSync(deckHtmlPath, 'utf-8')
if (!deckHtmlForQuiz.includes(quizTag)) {
  if (!deckHtmlForQuiz.includes('</body>')) {
    console.error('deck.html 结构变了（找不到 </body>）——注入发题浮层需要人工核对')
    process.exit(1)
  }
  writeFileSync(deckHtmlPath, deckHtmlForQuiz.replace('</body>', `  ${quizTag}\n</body>`))
}
console.log('发题浮层模块已注入 → resources/md2slides/quiz-deck.js + deck.html')

// 打包前的最后一道闸门：这份目录是 extraResources 的唯一来源，缺件会让安装包
// 静默残废（装得上、点「览/示」才炸）。宁可在这里失败，也不要出残包。
const check = spawnSync(process.execPath, [resolve(here, 'check-md2slides-assets.mjs')], {
  stdio: 'inherit'
})
if (check.status !== 0) process.exit(check.status ?? 1)
