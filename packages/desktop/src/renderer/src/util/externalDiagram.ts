import type { IMuyaOptions } from '@muyajs/core'
import type { NormalizedSvg } from './svgFence'
import { normalizeSvgSize, PREVIEW_DOMPURIFY_CONFIG } from '@muyajs/core'
import { renderGraphvizWithExe } from './graphvizRender'
import { renderPlantumlLocally } from './plantumlRender'
import { sanitize } from './dompurify'
import { normalizeSvgFence } from './svgFence'

/**
 * Result cache for the remaining out-of-process renderers — matplotlib (spawns
 * the document's Python) and svg fences (canvas rasterisation). Graphviz has
 * its own cache in graphvizRender.ts; without this one, every engine rebuild
 * (readOnly lens flips, editor remounts, paperProjection's mount sequence)
 * re-spawned Python for identical source.
 *
 * Same contract as graphvizRender: in-flight requests are shared, successful
 * results are cached by (type, source), failures are not — fixing the Python
 * path takes effect on the next render without a restart.
 */
interface ExternalRenderResult {
  ok: boolean
  error?: string
  mime?: string
  data?: string
}

const MAX_EXTERNAL_CACHE = 64

/** Tiny promise-sharing LRU: identical keys collapse into one in-flight call. */
class PromiseLru<T> {
  private readonly cache = new Map<string, Promise<T>>()

  run(key: string, task: () => Promise<T>, keep: (value: T) => boolean): Promise<T> {
    const pending = this.cache.get(key)
    if (pending) return pending

    const request = task().then((value) => {
      // Failures are deliberately not cached (mirrors graphvizRender).
      if (!keep(value)) this.cache.delete(key)
      return value
    })
    this.cache.set(key, request)
    if (this.cache.size > MAX_EXTERNAL_CACHE) {
      const oldest = this.cache.keys().next().value
      if (oldest !== undefined) this.cache.delete(oldest)
    }
    return request
  }

  clear(): void {
    this.cache.clear()
  }
}

const externalRenders = new PromiseLru<ExternalRenderResult>()
const svgNormalizations = new PromiseLru<NormalizedSvg>()

/** FNV-1a over type and source: results are keyed by content, not block identity. */
const hashExternalSource = (type: string, code: string): string => {
  let hash = 2166136261
  const text = `${type}\u0000${code}`
  for (let i = 0; i < text.length; i++) {
    hash ^= text.charCodeAt(i)
    hash = Math.imul(hash, 16777619)
  }
  return (hash >>> 0).toString(36)
}

const renderExternalCached = (type: string, code: string): Promise<ExternalRenderResult> =>
  externalRenders.run(
    hashExternalSource(type, code),
    () => window.diagram.renderExternal(type, code),
    (result) => result.ok
  )

const normalizeSvgFenceCached = (code: string): Promise<NormalizedSvg> =>
  svgNormalizations.run(
    hashExternalSource('svg', code),
    async() => normalizeSvgFence(code),
    () => true
  )

/**
 * 围栏 markup → 矢量 `<svg>` 元素。走 muya 同一份 DOMPurify 白名单**配置**（与
 * HTML 块预览同口径），但必须用 `./dompurify` 的裸 sanitizer，不能走 muya
 * `sanitize` 包装——那层会先过 `escapeInBlockHtml`，把 `<style>`/`<script>`/
 * `<title>` 的开闭标签转义成文本（HTML 块预览的防注入化石），svg 围栏里的
 * `<style>` 样式表是合法 SVG 内容，被转义后 CSS 整体失效（黑块、文字跑位）。
 * 同理 `style=""` 属性也必须放行（drawio/Visio 导出的 SVG 大量用它）。
 * 再钉固有尺寸（normalizeSvgFence 已设 width/height，缺 viewBox 的在这里回填，
 * 纸面钳制才能按比例缩）。校验失败在 normalizeSvgFence 就抛——错误卡由 muya
 * 的 diagramPreview 统一画，与其它图引擎同一条路。
 */
export const buildVectorSvg = (markup: string): SVGSVGElement | null => {
  const html = sanitize(markup, PREVIEW_DOMPURIFY_CONFIG)
  const doc = new DOMParser().parseFromString(html, 'text/html')
  const svg = doc.querySelector('svg')
  if (!svg) return null
  normalizeSvgSize(svg)
  svg.setAttribute('role', 'img')
  const title = svg.querySelector('title')?.textContent?.trim()
  if (title) svg.setAttribute('aria-label', title)
  svg.dataset.diagramEngine = 'svg'
  return svg
}

/** Test helper: forget cached external renders. */
export const clearExternalDiagramCache = (): void => {
  externalRenders.clear()
  svgNormalizations.clear()
}

/**
 * Out-of-process diagram rendering, shared by every Muya instance through
 * `buildMuyaViewOptions`. Matplotlib runs the document's Python; Graphviz
 * prefers the installed `dot.exe` over the bundled WASM compiler; PlantUML
 * prefers the local jar over the public render server; an `svg` fence is
 * validated here and injected as vector markup (2026-11-29 拍板：视图里一切
 * 矢量，栅格化只在导出边界).
 *
 * A Graphviz or PlantUML failure throws on purpose: muya catches it and draws
 * the same diagram with the fallback engine (WASM / public server), so a
 * machine without the tool never shows an error card.
 */
export const renderExternalDiagram: NonNullable<IMuyaOptions['renderExternalDiagram']> = async(
  type,
  code,
  target
) => {
  // An `svg` fence carries the whole drawing as markup. Freeze it to a 2x PNG
  // here so every Muya instance (文 / 栏 / 页) measures real pixels, and the
  // export chain receives a media file python-pptx can actually insert.
  if (type === 'svg') {
    // 2026-11-29 拍板：视图里一切矢量。围栏进 DOM 前只做校验+规范化
    // （normalizeSvgFence 单源，与 md2slides svgHost 同一份校验规则），渲染成
    // 真 <svg>——缩放/字号下永远锐，暗色主题无白疤。栅格化退役到导出边界
    // （diagramExport 的 PNG 链仍走 rasterizeSvgFence；deck 的 python-pptx 链
    // 由 md2slides svgHost 自管）。尺寸：声明值即显示值（viewBox 单位 = CSS px），
    // 编辑视图真实大小 + 横滚，纸面由 mu-paper-layout 钳进版心。
    const { markup } = await normalizeSvgFenceCached(code)
    target.innerHTML = ''
    const svg = buildVectorSvg(markup)
    if (!svg) throw new Error('SVG 注入失败：白名单过滤后拿不到 <svg> 根元素')
    target.appendChild(svg)
    return
  }

  if (type === 'graphviz') {
    // SVG for the editor preview: vector output, scales without pixelation,
    // display size follows the SVG viewBox instead of a 192× pixel blow-up.
    const result = await renderGraphvizWithExe(code, 'svg')
    if (!result.ok) throw new Error(result.error)

    target.innerHTML = ''
    const img = document.createElement('img')
    img.src = result.dataUrl
    img.alt = type
    // Export and the media viewer use this to tell a dot.exe bitmap apart from
    // the WASM `<svg>` that takes its place on machines without Graphviz.
    img.dataset.graphvizEngine = 'exe'
    target.appendChild(img)
    return
  }

  if (type === 'plantuml') {
    // The local jar draws it (SVG for the preview, vector like dot.exe's).
    // Throwing here is deliberate: muya catches it and draws the same diagram
    // through the public server, marking the block as a remote fallback.
    const result = await renderPlantumlLocally(code, 'svg')
    if (!result.ok) throw new Error(result.error)

    target.innerHTML = ''
    const img = document.createElement('img')
    img.src = result.dataUrl
    img.alt = type
    img.dataset.plantumlEngine = 'local'
    target.appendChild(img)
    return
  }

  // matplotlib（等宿主外渲染）：走缓存，视图切换的引擎重建不再重复 spawn Python。
  const result = await renderExternalCached(type, code)
  if (!result.ok) throw new Error(result.error)

  target.innerHTML = ''
  const img = document.createElement('img')
  img.src = `data:${result.mime};base64,${result.data}`
  img.alt = type
  target.appendChild(img)
}
