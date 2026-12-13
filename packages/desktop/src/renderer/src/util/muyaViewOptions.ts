import type { IMuyaOptions } from '@muyajs/core'
import { DEFAULT_PLANTUML_SERVER } from '@shared/types/preferences'
import { DEFAULT_CODE_FONT_FAMILY, DEFAULT_EDITOR_FONT_FAMILY } from '@/config'
import { usePreferencesStore } from '@/store/preferences'
import { useEditorStore } from '@/store/editor'
import { renderExternalDiagram } from './externalDiagram'

export const resolveEditorFont = (family: string): string =>
  family ? `${family}, ${DEFAULT_EDITOR_FONT_FAMILY}` : DEFAULT_EDITOR_FONT_FAMILY

export const resolveCodeFont = (family: string): string =>
  `${family}, ${DEFAULT_CODE_FONT_FAMILY}`

/**
 * Every Muya option that changes how a document *looks*, shared by the live
 * editor and the Columns view.
 *
 * The Columns view is the same engine over the same document — it is the Page
 * view with `mu-columns-layout` toggled on the engine root — so it has to
 * resolve fonts, sizes and render flags exactly like the editor does (§4.4 #3),
 * otherwise the two lenses drift apart the moment a preference changes.
 * Editing-only options (auto-pairing, quick-insert hints, spellcheck, and the
 * clipboard / image callbacks) stay in `editor.vue`; the layout switch
 * (`columnsLayout`) is applied as that class by the lens, not as an engine
 * option.
 */
export function buildMuyaViewOptions(): Partial<IMuyaOptions> {
  const preferencesStore = usePreferencesStore()
  const editorStore = useEditorStore()
  const {
    fontSize,
    lineHeight,
    editorFontFamily,
    codeFontSize,
    codeFontFamily,
    wrapCodeBlocks,
    codeBlockLineNumbers,
    tabSize,
    listIndentation,
    bulletListMarker,
    orderListDelimiter,
    trimUnnecessaryCodeBlockEmptyLines,
    preferLooseListItem,
    frontmatterType,
    superSubScript,
    footnote,
    texMathDollars,
    texMathGfm,
    texMathSingleBackslash,
    texMathDoubleBackslash,
    highlightSyntax,
    inlineDiff,
    multilineBlockquote,
    isHtmlEnabled,
    softNewlineAsSpace,
    sequenceTheme,
    theme,
    drawioServer
  } = preferencesStore

  const isDark = /dark/i.test(theme)

  return {
    fontSize,
    lineHeight,
    // The global read-only lock is an engine concern (the old DOM beforeinput
    // guard could not stop IME composition — non-cancelable — nor the engine's
    // own keydown-driven structural edits).
    readOnly: editorStore.readOnly,
    editorFontFamily: resolveEditorFont(editorFontFamily),
    codeFontSize,
    codeFontFamily: resolveCodeFont(codeFontFamily),
    wrapCodeBlocks,
    codeBlockLineNumbers,
    tabSize,
    listIndentation,
    bulletListMarker,
    orderListDelimiter,
    trimUnnecessaryCodeBlockEmptyLines,
    preferLooseListItem,
    frontmatterType,
    superSubScript,
    footnote,
    texMathDollars,
    texMathGfm,
    texMathSingleBackslash,
    texMathDoubleBackslash,
    highlightSyntax,
    inlineDiff,
    multilineBlockquote,
    disableHtml: !isHtmlEnabled,
    softNewlineAsSpace,
    // Kept a free-form string in the store because it is read back from disk;
    // the engine accepts only its two known values.
    sequenceTheme: sequenceTheme as IMuyaOptions['sequenceTheme'],
    // These drive the live editor too, so they follow the current theme.
    mermaidTheme: isDark ? 'dark' : 'default',
    vegaTheme: isDark ? 'dark' : 'latimes',
    plantumlServer: DEFAULT_PLANTUML_SERVER,
    drawioServer,
    // Out-of-process diagram rendering (matplotlib runs the document's Python
    // in the main process). Shared here so every engine instance — the live
    // editor, the read-only projections and the teaching reader alike — draws
    // the same diagram instead of a "enable them in the preferences" error.
    renderExternalDiagram
  }
}

/**
 * AI 聊天消息的只读 muya 渲染配置（复用正文的字体/主题/渲染旗标，
 * 但把编辑器能力做减法——消息内容是 AI 输出，不可信）。
 *
 * 相对 buildMuyaViewOptions 砍掉三处，逐一对应一个真实攻击面：
 *   - disableHtml：AI 输出里的原始 HTML 不解析（默认 false，必须显式开）。
 *   - codeBlockLineNumbers: false：关掉代码块行号。
 *   - renderExternalDiagram: undefined：不注入外部图渲染回调。缺省时
 *     matplotlib 这类图退化为围栏源码，绝不在主进程跑 AI 写的 Python。
 * mermaid 等仍走 muya 内置 securityLevel:'strict' 渲染，安全。
 * 注：▶ 运行按钮由 state.name==='code-block' 控制（code.ts），不受行号
 * option 影响，在消息组件里用 CSS 隐藏（见 AiChatMessage.vue）。
 */
export function buildAiChatMuyaOptions(): Partial<IMuyaOptions> {
  const options = buildMuyaViewOptions()
  return {
    ...options,
    readOnly: true,
    disableHtml: true,
    codeBlockLineNumbers: false,
    renderExternalDiagram: undefined,
    // 气泡比正文窄，字号收敛到聊天档位（引擎据此写行内 CSS 变量）。
    fontSize: 12.5,
    lineHeight: 1.7,
    // 代码块单独收小：继承正文偏好字号时会大到撑破气泡。
    codeFontSize: 12
  }
}
