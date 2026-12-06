import { describe, expect, it } from 'vitest'

import { buildVectorSvg } from '@/util/externalDiagram'

/**
 * svg 围栏矢量注入的样式回归（真机缺陷复现，2026-12-06）：
 *
 * `buildVectorSvg` 曾走 muya 的 `sanitize` 包装——那层先过 `escapeInBlockHtml`，
 * 把 `<style>`/`<script>`/`<title>` 的开闭标签转义成文本（HTML 块预览的防注入
 * 化石逻辑）。svg 围栏里合法的 `<style>` 样式表被转义后，DOMParser 解析出的是
 * 文本节点而非样式元素 → CSS 整体失效 → rect 无 fill 属性按 SVG 默认渲染成
 * 黑块、`text-anchor: middle` 丢失导致文字跑位（真机截图见 12-06 会话）。
 *
 * 本 spec 钉住三件事：`<style>` 元素活着、class 与 `style=""` 属性活着、
 * 注入元数据（role/data-diagram-engine）照旧。样式表内容是否能真正级联到
 * computed style 属于 jsdom 的 CSS 能力边界，由真机 e2e 覆盖。
 */
const styled = [
  '<svg xmlns="http://www.w3.org/2000/svg" width="300" height="90" viewBox="0 0 300 90">',
  '  <style>',
  '    .box { fill: #e8f0fe; stroke: #4a6fa5; stroke-width: 2; }',
  '    text { fill: #333; text-anchor: middle; font-size: 16px; }',
  '  </style>',
  '  <rect class="box" x="70" y="20" width="160" height="50" rx="4" />',
  '  <text class="box" x="150" y="50">样式测试</text>',
  '</svg>',
].join('\n')

const styleAttr = [
  '<svg xmlns="http://www.w3.org/2000/svg" width="300" height="90" viewBox="0 0 300 90">',
  '  <rect style="fill: #e8f0fe; stroke: #4a6fa5;" x="70" y="20" width="160" height="50" />',
  '  <text style="text-anchor: middle" x="150" y="50">样式测试</text>',
  '</svg>',
].join('\n')

describe('buildVectorSvg — svg 围栏样式存活（escapeInBlockHtml 回归）', () => {
  it('<style> 样式表原样注入，不被转义成文本', () => {
    const svg = buildVectorSvg(styled)
    expect(svg).not.toBeNull()
    expect(svg!.querySelectorAll('style')).toHaveLength(1)
    expect(svg!.querySelector('style')?.textContent).toContain('.box')
  })

  it('class 属性存活（样式表选择器还要靠它命中）', () => {
    const svg = buildVectorSvg(styled)
    expect(svg!.querySelector('rect')?.getAttribute('class')).toBe('box')
    expect(svg!.getAttribute('viewBox')).toBe('0 0 300 90')
  })

  it('style="" 属性存活（drawio/Visio 导出的主流写法）', () => {
    const svg = buildVectorSvg(styleAttr)
    expect(svg!.querySelector('rect')?.getAttribute('style')).toContain('fill: #e8f0fe')
  })

  it('注入元数据照旧：role=img + data-diagram-engine=svg', () => {
    const svg = buildVectorSvg(styled)
    expect(svg?.getAttribute('role')).toBe('img')
    expect(svg?.dataset.diagramEngine).toBe('svg')
  })

  it('危险内容依旧拦：script 标签被剥（foreignObject 由 normalizeSvgFence 层硬失败，见 svgFence.spec）', () => {
    const withScript = buildVectorSvg(
      '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 10 10"><script>alert(1)</script><rect width="10" height="10"/></svg>'
    )
    expect(withScript?.querySelectorAll('script')).toHaveLength(0)
    expect(withScript?.querySelector('rect')).not.toBeNull()
  })
})
