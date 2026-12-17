// Core file/tab/document shapes shared between main and renderer.
//
// Concrete fields are populated as call-sites convert to TS in subsequent
// commits. Until then, these are intentionally open structures — better an
// imperfect surface than a placeholder that's wrong.

export type LineEnding = 'lf' | 'crlf'

export interface SerializedStat {
  size: number
  mtimeMs: number
  isFile: boolean
  isDirectory: boolean
  isSymbolicLink?: boolean
}

export interface MarkdownDocument {
  isPendingCreation?: boolean
  /**
   * 内存型 tab 标识：考试卷（ASSESSMENT-DELIVERY §4.3，合成 URI）/ 云端文档
   * （cloud-docs-local §4，pathname 恒空）。主进程 MarkdownDocumentRaw 早已
   * 携带这些字段过 IPC，渲染层类型此前缺声明。
   */
  virtual?: boolean
  examReleaseId?: number
  examSessionId?: string
  /** 云端文档编号（cloud-docs-local §4）：云端 tab 定位键，与 virtual 同现 */
  cloudId?: string
  markdown: string
  filename: string
  pathname: string | null
  encoding?: string
  lineEnding?: LineEnding
  adjustLineEndingOnSave?: boolean
  trimTrailingNewline?: number
  isMixedLineEndings?: boolean
}

export interface FileHistory {
  stack: HistoryStackEntry[]
  index: number
  // Tracked by Muya to know which history frame represents the last edit
  // and the initial document. -1 when undefined.
  lastEditIndex?: number
  lastInitIndex?: number
}

// Individual frames pushed by Muya's history. Shape is opaque to the
// renderer store; we only key off the id for the saved-snapshot check.
export interface HistoryStackEntry {
  id: number | string
  [key: string]: unknown
}

export interface FileEncoding {
  encoding: string
  isBom: boolean
}

export interface FileWordCount {
  paragraph: number
  word: number
  character: number
  all: number
}

export interface FileSearchMatches {
  index: number
  matches: unknown[]
  value: string
}

/**
 * Per-tab editor state — the canonical document state shape shared between
 * the renderer Pinia store, the buffered-state persistence layer, and
 * cross-process IPC payloads. Mirrors `defaultFileState` in
 * `src/renderer/src/store/help.ts`.
 */
export interface IFileState {
  // A named CLI buffer can be unmodified while its target does not exist yet.
  isPendingCreation?: boolean
  id: string
  filename: string
  // Falsy (`''`) for untitled buffers; pre-migration this was sometimes
  // missing entirely. Always a string at runtime now.
  pathname: string
  markdown: string
  /** 文档种类：'md'=讲义（默认，缺省即 md），'code'=代码/文本文件（CM6 视图）。 */
  kind?: 'md' | 'code'
  /**
   * 内存型考试卷（ASSESSMENT-DELIVERY §4.3）：true = 无盘路径，pathname 是合成 URI
   * `wenlan-exam://<sessionId>/<materialId>`。整链排除：会话恢复/文件树/watcher/
   * 搜索/quick open/最近文件/另存为与导出/自动保存。判定的唯一来源是
   * `isVirtualDocument()`（store/help.ts）。
   */
  virtual?: boolean
  /** 内存卷对应的服务端发布物编号（草稿上行/判分提交的定位键） */
  examReleaseId?: number
  /** 内存卷对应的课堂会话编号（审计/审计日志用） */
  examSessionId?: string
  /**
   * 云端文档编号（cloud-docs-local §4）：云端 tab 的定位键。存在时 pathname 恒为空
   * （磁盘链靠 virtual 短路，云端行为以本键显式分支）；另存为成功后剥离，
   * 本地副本恢复磁盘自动保存。判定见 `isCloudTab()`（shared/virtualDocument）。
   */
  cloudId?: string
  isSaved: boolean
  encoding: FileEncoding
  lineEnding: LineEnding | string
  adjustLineEndingOnSave: boolean
  trimTrailingNewline: number
  history: FileHistory
  cursor: unknown
  wordCount: FileWordCount
  searchMatches: FileSearchMatches
  scrollTop: number
  muyaIndexCursor: unknown
  notifications: FileNotification[]
  lastSavedHistoryId?: number
  // Muya block tree; only populated for the actively edited tab.
  blocks?: unknown
  isMixedLineEndings?: boolean
}

/**
 * Per-tab notification banner. Pushed via the editor store's
 * `pushTabNotification` action; consumed by `notifications.vue`.
 */
export interface FileNotification {
  msg: string
  showConfirm: boolean
  style: string
  exclusiveType: string
  action: (status?: unknown) => void
}

export type ITab = IFileState

export interface FileChangeDetail {
  pathname: string
  type?: string
  [key: string]: unknown
}

export interface TabOptions {
  selected?: boolean
  /** Link fragment to reveal once the tab is active, e.g. `setup` from `other.md#setup`. */
  anchor?: string
  [key: string]: unknown
}

export interface SaveOptions {
  isPendingCreation?: boolean
  // Encoding is the `FileEncoding` object at runtime (`{ encoding, isBom }`).
  // String form is accepted for legacy callers that haven't been updated.
  encoding?: FileEncoding | string
  lineEnding?: LineEnding | string
  adjustLineEndingOnSave?: boolean
  trimTrailingNewline?: number
}

/**
 * Per-tab payload sent with `mt::close-window-confirm` / `mt::save-tabs` /
 * `mt::save-and-close-tabs` when the renderer asks main to surface a
 * "save unsaved changes?" dialog. Mirrors the runtime shape consumed by
 * `showUnsavedFilesMessage` in `src/main/menu/actions/file.ts`.
 */
export interface UnsavedFile {
  id: string
  filename: string
  pathname?: string
  markdown: string
  options: SaveOptions
  defaultPath?: string
}

export interface BootstrapEditorConfig {
  isNewWindow?: boolean
  addBlankTab?: boolean
  /**
   * Raw markdown contents used to seed new untitled tabs. Main fills this
   * from `_markdownToOpen` (e.g. stdin-piped launches and
   * `mt::new-tab-with-content`); empty when no seed content was supplied.
   */
  markdownList: string[]
  lineEnding: LineEnding
  sideBarVisibility: boolean
  sourceCodeModeEnabled: boolean
  preferences?: unknown
  userKeybindings?: unknown
  recentlyUsedFiles?: string[]
  windowId?: number
  [key: string]: unknown
}

export interface PageOptions {
  pageSize?: string
  pageSizeWidth?: number
  pageSizeHeight?: number
  isLandscape?: boolean
  printBackground?: boolean
  [key: string]: unknown
}

export type ExportType = 'pdf' | 'html' | 'styledHtml' | 'png' | 'jpeg'

/** Current document handed to the main process for a pandoc export. */
export interface PandocExportPayload {
  /** One of `PANDOC_EXPORT_FORMATS[].id`. */
  target: string
  markdown: string
  /** Names the output when the tab has no path yet. */
  title: string
  /** Folder pandoc resolves the document's relative links against. */
  pathname: string
  /** Reader preferences only the renderer knows; see `getPandocReader`. */
  superSubScript: boolean
  footnote: boolean
  texMathDollars: boolean
  texMathGfm: boolean
  texMathSingleBackslash: boolean
  texMathDoubleBackslash: boolean
        /**
         * docx 专用：frontmatter 的 FormatSpec JSON（renderer 侧 parseFormatSpec +
         * formatToJson 产出）。main 据此生成 reference.docx；未声明 format 时
         * 省略（走 pandoc 默认模板，原始样式）。其它 pandoc 目标无此字段。
         * crossref 由 main 侧探测（Node 进程），不占 payload。
         */
  formatSpec?: string
}
