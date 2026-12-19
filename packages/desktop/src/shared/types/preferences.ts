// User preferences shape. The canonical schema lives in
// src/main/preferences/schema.json + src/main/preferences/index.js — this
// interface is the renderer-facing mirror that lets the preferences store
// (Commit 7) and the preferences pane (Commit 8) consume typed values.
//
// Kept intentionally open with `[key: string]: unknown` until the schema
// is mechanically derived from schema.json in a follow-up.

/**
 * PlantUML 公有渲染服务：只作为本地 jar 不可用时的兜底（需联网，源码外发第三方）。
 * 与 main 注入源、渲染层兜底链路共用这一处常量。
 */
export const DEFAULT_PLANTUML_SERVER = 'https://www.plantuml.com/plantuml'

import type { AiProviderConfig } from './ai'

export interface IUserPreferences {
  autoSave?: boolean
  telemetryEnabled?: boolean
  autoSaveDelay?: number
  titleBarStyle?: 'custom' | 'native'
  openFilesInNewWindow?: boolean
  openFolderInNewWindow?: boolean
  hideScrollbar?: boolean
  sidebarColumn?: number
  fileSortBy?: string
  fileSortOrder?: string
  startUpAction?: string
  defaultDirectoryToOpen?: string
  /** P3：课程工作区根按文枢 profile（`tenantId:userId`）分别记忆。 */
  projectsRootsByProfile?: Record<string, string>
  /** P3 之前的全局课程工作区根；仅作迁移来源，教育身份首次继承后清空。 */
  projectsRoot?: string
  /** 首次 AI 对话自动生成 AGENTS.md / CLAUDE.md，不再逐次确认。 */
  aiAutoSpec?: boolean
  /** 站内问答 provider 的非秘密配置；key 走 keytar，不在此结构中。 */
  aiProvider?: AiProviderConfig
  language?: string
  editorFontFamily?: string
  fontSize?: number
  lineHeight?: number
  codeFontSize?: number
  codeFontFamily?: string
  hideQuickInsertHint?: boolean
  hideLinkPopup?: boolean
  openedFilesInSidebar?: boolean
  autoRevealInSidebar?: boolean
  autoPairBracket?: boolean
  autoPairMarkdownSyntax?: boolean
  autoPairQuote?: boolean
  endOfLine?: 'default' | 'lf' | 'crlf'
  defaultEncoding?: string
  autoGuessEncoding?: boolean
  trimTrailingNewline?: number
  textDirection?: 'ltr' | 'rtl' | 'auto'
  preferLooseListItem?: boolean
  bulletListMarker?: '-' | '*' | '+'
  orderListDelimiter?: '.' | ')'
  preferHeadingStyle?: 'atx' | 'setext'
  tabSize?: number
  listIndentation?: number | string
  frontmatterType?: '-' | ';' | '+' | '{'
  superSubScript?: boolean
  footnote?: boolean
  texMathDollars?: boolean
  texMathGfm?: boolean
  texMathSingleBackslash?: boolean
  texMathDoubleBackslash?: boolean
  highlightSyntax?: boolean
  inlineDiff?: boolean
  multilineBlockquote?: boolean
  isHtmlEnabled?: boolean
  softNewlineAsSpace?: boolean
  /** 图表渲染器路径（设置 → 图片 → 图表渲染）；留空 = 自动探测。 */
  graphvizDotPath?: string
  plantumlJarPath?: string
  plantumlJavaPath?: string
  theme?: string
  spellcheckerEnabled?: boolean
  spellcheckerNoUnderline?: boolean
  spellcheckerLanguage?: string
  imageInsertAction?: 'upload' | 'folder' | 'path'
  imagePreferRelativePath?: boolean
  imageFolderPath?: string
  screenshotFolderPath?: string
  imageBed?: { selected?: string; [key: string]: unknown }
  imageBedAlias?: { [key: string]: unknown }
  watcher?: { usePolling?: boolean; [key: string]: unknown }
  followSystemTheme?: boolean
  lightModeTheme?: string
  darkModeTheme?: string
  lastOpenedFolder?: string
  autoNormalizeLineEndings?: boolean
  watcherUsePolling?: boolean
  treePathExcludePatterns?: string[]
  showPandocConvert?: boolean
  /** pandoc-crossref 可执行文件路径；留空 = 自动探测，env WENLAN_PANDOC_CROSSREF 仍可覆盖。 */
  crossrefPath?: string
  /** 页面设置 Tab 的导出默认值；文档 frontmatter format.page 优先。 */
  docxPaper?: string
  docxMarginTop?: string
  docxMarginRight?: string
  docxMarginBottom?: string
  docxMarginLeft?: string
  docxGutter?: string
  docxHeaderDistance?: string
  docxFooterDistance?: string
  docxHeaderText?: string
  docxAbstractPageNumber?: string
  docxTocContinueAbstract?: boolean
  docxAlternateHeader?: boolean
  [key: string]: unknown
}

export interface LayoutState {
  sidebarTab: 'files' | 'toc'
  showSideBar: boolean
  [key: string]: unknown
}
