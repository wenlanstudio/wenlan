/**
 * 简单轨 v0.5 布局隔离契约：右栏必须与左栏平级、测量脚本零改动、
 * 组件样式不泄漏。防止后续改动把右栏塞进 workspace 或写回视口常量。
 */
import { describe, it, expect } from 'vitest'
import { readFileSync } from 'node:fs'
import { dirname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const rendererRoot = resolve(
  dirname(fileURLToPath(import.meta.url)),
  '../../../src/renderer/src'
)
const read = (p: string): string => readFileSync(resolve(rendererRoot, p), 'utf8')
const stripComments = (s: string): string =>
  s.replace(/\/\*[\s\S]*?\*\//g, '').replace(/<!--[\s\S]*?-->/g, '')

describe('AI chat bar layout isolation (v0.5)', () => {
  const app = stripComments(read('pages/app.vue'))

  it('mounts the chat bar as a sibling of side-bar inside .body-row', () => {
    const bodyRow = app.match(/<div class="body-row">([\s\S]*?)<\/div>\s*<\/div>\s*<\/template>/)
    expect(bodyRow).not.toBeNull()
    const region = bodyRow?.[1] || ''
    expect(region).toContain('<side-bar')
    expect(region).toContain('<div class="main-col">')
    expect(region).toContain('<ai-chat-bar')
    // 右栏必须在 main-col 关闭之后出现（平级，而非嵌套在 workspace 内）。
    expect(region.indexOf('<ai-chat-bar')).toBeGreaterThan(region.indexOf('</div>\n    </div>'))
  })

  it('drives width via the shared CSS variable without touching measureLayout', () => {
    expect(app).toContain("'--aiChatWidth': `${layoutStore.effectiveAiChatWidth}px`")
    const script = app.slice(app.indexOf('const measureLayout'), app.indexOf('</script>'))
    expect(script).toContain('const measureLayout')
    expect(script).toContain('getBoundingClientRect().height')
    expect(script).not.toContain('aiChat')
    expect(script).not.toContain('100vh')
  })

  it('keeps chat bar styles scoped and free of global selectors', () => {
    const bar = read('components/aiChatBar/index.vue')
    expect(bar).toContain('<style scoped>')
    const style = bar.match(/<style scoped>([\s\S]*?)<\/style>/)?.[1] || ''
    expect(style).not.toMatch(/(^|\n)\s*(html|body|\*)\s*\{/)
    expect(style).toContain('flex-shrink: 0')
  })

  it('gates availability from main and hides bar in immersive presentation', () => {
    expect(app).toContain('layoutStore.INIT_AI_CHAT_AVAILABILITY()')
    expect(app).toContain(':hidden="presentImmersive"')
    const store = read('store/layout.ts')
    expect(store).toContain('window.electron.ai.capabilities()')
    expect(store).toContain('chatAvailable')
  })
})
