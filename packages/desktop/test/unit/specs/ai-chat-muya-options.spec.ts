/**
 * AI 聊天消息只读 muya 配置的安全裁剪断言。
 *
 * 消息内容是 AI 输出（不可信），buildAiChatMuyaOptions 必须在复用正文
 * 渲染配置的同时，砍掉三处攻击面：HTML 解析、▶ 运行按钮、外部图渲染
 * （matplotlib 会在主进程跑 AI 写的 Python）。这些是回归护栏——一旦有人
 * 图省事改成直接返回 buildMuyaViewOptions()，测试立刻失败。
 */
import { describe, it, expect, vi } from 'vitest'

const hoisted = vi.hoisted(() => ({
  renderExternalDiagram: vi.fn()
}))

vi.mock('@/store/preferences', () => ({
  usePreferencesStore: () => ({
    fontSize: 16,
    lineHeight: 1.6,
    editorFontFamily: 'Test Font',
    codeFontSize: 14,
    codeFontFamily: 'Test Mono',
    wrapCodeBlocks: false,
    codeBlockLineNumbers: true, // 正文开行号——裁剪必须覆盖为 false
    tabSize: 4,
    listIndentation: 2,
    bulletListMarker: '-',
    orderListDelimiter: '.',
    trimUnnecessaryCodeBlockEmptyLines: false,
    preferLooseListItem: false,
    frontmatterType: '-',
    superSubScript: true,
    footnote: false,
    texMathDollars: true,
    texMathGfm: false,
    texMathSingleBackslash: false,
    texMathDoubleBackslash: false,
    highlightSyntax: true,
    inlineDiff: false,
    multilineBlockquote: false,
    isHtmlEnabled: true,
    softNewlineAsSpace: false,
    sequenceTheme: 'hand',
    theme: 'dark',
    drawioServer: 'https://drawio.test'
  })
}))

vi.mock('@/store/editor', () => ({
  useEditorStore: () => ({ readOnly: false })
}))

vi.mock('./externalDiagram', () => ({
  renderExternalDiagram: hoisted.renderExternalDiagram
}))

vi.mock('@/config', () => ({
  DEFAULT_CODE_FONT_FAMILY: 'monospace',
  DEFAULT_EDITOR_FONT_FAMILY: 'sans-serif'
}))

vi.mock('@shared/types/preferences', () => ({
  DEFAULT_PLANTUML_SERVER: 'https://plantuml.test'
}))

import { buildAiChatMuyaOptions } from '@/util/muyaViewOptions'

describe('buildAiChatMuyaOptions (AI 聊天消息安全裁剪)', () => {
  it('强制 readOnly 与 disableHtml', () => {
    const opts = buildAiChatMuyaOptions()
    expect(opts.readOnly).toBe(true)
    expect(opts.disableHtml).toBe(true)
  })

  it('关闭代码块行号', () => {
    // 正文配置里 codeBlockLineNumbers 为 true，裁剪必须覆盖掉。
    expect(buildAiChatMuyaOptions().codeBlockLineNumbers).toBe(false)
  })

  it('不注入外部图渲染回调（杜绝 matplotlib 跑 AI 写的 Python）', () => {
    expect(buildAiChatMuyaOptions().renderExternalDiagram).toBeUndefined()
  })

  it('沿用正文的高亮/主题等渲染旗标，保证与正文观感一致', () => {
    const opts = buildAiChatMuyaOptions()
    expect(opts.highlightSyntax).toBe(true)
    expect(opts.mermaidTheme).toBe('dark') // 正文 theme=dark
  })

  it('字号收敛到气泡档位（正文与代码块分别收小）', () => {
    const opts = buildAiChatMuyaOptions()
    expect(opts.fontSize).toBe(12.5)
    expect(opts.lineHeight).toBe(1.7)
    // 正文偏好 codeFontSize=14 会撑破气泡，裁剪必须覆盖。
    expect(opts.codeFontSize).toBe(12)
  })
})
