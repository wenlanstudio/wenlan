import { defineStore } from 'pinia'
import bus from '../bus'
import { setLanguage } from '../i18n'
import { DEFAULT_AGENTS, DEFAULT_AI_PROVIDER, type AiProviderConfig, type ExternalAgent } from '@shared/types/ai'

// Finite-value unions where the runtime currently constrains the field.
// We keep these as plain strings everywhere else to avoid forcing prematurely
// narrow casts on consumers that read raw values from disk.
export type EndOfLine = 'default' | 'lf' | 'crlf'
export type TitleBarStyle = 'custom' | 'native'
export type InterfaceMode = 'normal' | 'geek'
export type StartUpAction = 'restoreAll' | 'lastSession' | 'blank'
export type TextDirection = 'ltr' | 'rtl'
export type BulletListMarker = '*' | '+' | '-'
export type OrderListDelimiter = '.' | ')'
export type PreferHeadingStyle = 'atx' | 'setext'
export type FrontmatterType = '-' | ';' | '{' | '+'
export type SequenceTheme = 'hand' | 'simple'
export type ImageInsertAction = 'folder' | 'path' | 'upload'
export type ImageRelativeDirectoryBase = 'file' | 'root'
export type FileSortBy = 'created' | 'modified' | 'title'
export type FileSortOrder = 'asc' | 'desc'

export interface PreferencesState {
  // ----- General -----
  autoSave: boolean
  telemetryEnabled: boolean
  autoSaveDelay: number
  titleBarStyle: TitleBarStyle | string
  openFilesInNewWindow: boolean
  openFolderInNewWindow: boolean
  zoom: number
  hideScrollbar: boolean
  /** Interface layout mode. Overrides titleBarStyle/topInset/menu-bar behavior. */
  interfaceMode: InterfaceMode
  /** Normal mode only: hide the in-app menu bar until the pointer enters its area. */
  menuBarAutoHide: boolean
  /** 开发模式总开关：非 md 文件进目录树 + 多标签页 + 代码文件默认可编辑。 */
  devMode: boolean
  wordWrapInToc: boolean
  fileSortBy: FileSortBy | string
  fileSortOrder: FileSortOrder | string
  startUpAction: StartUpAction | string
  restoreLayoutState: boolean
  defaultDirectoryToOpen: string
  projectsRootsByProfile: Record<string, string>
  /** 迁移来源：P3 前的全局课程工作区根，教育身份首次继承后清空。 */
  projectsRoot: string
  lastOpenedFolder: string
  treePathExcludePatterns: string[]
  language: string
  showPandocConvert: boolean
  /** pandoc-crossref 可执行文件路径；留空 = 自动探测。 */
  crossrefPath: string

  // ----- Page (docx export defaults; frontmatter overrides) -----
  docxPaper: string
  docxMarginTop: string
  docxMarginRight: string
  docxMarginBottom: string
  docxMarginLeft: string
  docxGutter: string
  docxHeaderDistance: string
  docxFooterDistance: string
  docxHeaderText: string
  docxAbstractPageNumber: string
  docxTocContinueAbstract: boolean
  docxAlternateHeader: boolean

  // ----- Editor / typography -----
  editorFontFamily: string
  fontSize: number
  lineHeight: number
  codeFontSize: number
  /** 0 表示放映运行面板字号跟随幻灯片；其余为显式 px 档位。 */
  execOutputFontSize: number
  codeFontFamily: string
  codeBlockLineNumbers: boolean
  sourceCodeLineNumbers: boolean
  trimUnnecessaryCodeBlockEmptyLines: boolean
  wrapCodeBlocks: boolean
  editorLineWidth: string

  // ----- Markdown editing -----
  autoPairBracket: boolean
  autoPairMarkdownSyntax: boolean
  autoPairQuote: boolean
  endOfLine: EndOfLine | string
  defaultEncoding: string
  autoGuessEncoding: boolean
  autoNormalizeLineEndings: boolean

  trimTrailingNewline: number
  textDirection: TextDirection | string
  hideQuickInsertHint: boolean
  imageInsertAction: ImageInsertAction | string
  imagePreferRelativeDirectory: boolean
  imageRelativeDirectoryBase: ImageRelativeDirectoryBase | string
  imageRelativeDirectoryName: string
  hideLinkPopup: boolean
  autoCheck: boolean

  preferLooseListItem: boolean
  bulletListMarker: BulletListMarker | string
  orderListDelimiter: OrderListDelimiter | string
  preferHeadingStyle: PreferHeadingStyle | string
  tabSize: number
  listIndentation: number
  frontmatterType: FrontmatterType | string
  superSubScript: boolean
  footnote: boolean
  texMathDollars: boolean
  texMathGfm: boolean
  texMathSingleBackslash: boolean
  texMathDoubleBackslash: boolean
  highlightSyntax: boolean
  inlineDiff: boolean
  multilineBlockquote: boolean
  isHtmlEnabled: boolean
  softNewlineAsSpace: boolean
  sequenceTheme: SequenceTheme | string
  drawioServer: string
  /** 图表渲染器路径（设置 → 图片 → 图表渲染）；留空 = 自动探测。 */
  graphvizDotPath: string
  plantumlJarPath: string
  plantumlJavaPath: string

  // ----- Theme -----
  theme: string
  followSystemTheme: boolean
  lightModeTheme: string
  darkModeTheme: string
  customCss: string

  // ----- Spellchecker -----
  spellcheckerEnabled: boolean
  spellcheckerNoUnderline: boolean
  spellcheckerLanguage: string

  // ----- Side bar visibility (persisted) -----
  sideBarVisibility: boolean
  sourceCodeModeEnabled: boolean
  openedFilesInSidebar: boolean
  autoRevealInSidebar: boolean

  watcherUsePolling: boolean

  // ----- Edit modes (per-window, not persisted) -----
  typewriter: boolean
  focus: boolean
  sourceCode: boolean

  // ----- User config -----
  imageFolderPath: string
  webImages: unknown[]
  cloudImages: unknown[]
  currentUploader: string
  cliScript: string

  // ----- External AI bridge (P2) -----
  externalAgents: ExternalAgent[]
  /** Selection bubble / command palette 的默认 agent；不可用时回退第一个可用项。 */
  defaultAgentId: string
  aiAutoSpec: boolean
  /** 站内问答 provider（非秘密字段）；key 由 main 存 keytar。 */
  aiProvider: AiProviderConfig
}

interface SingleSetPreferencePayload {
  type: keyof PreferencesState | string
  value: unknown
}

interface SetUserDataPayload {
  type: string
  value: unknown
}

interface ModeTogglePayload {
  type: keyof PreferencesState | 'typewriter' | 'focus' | 'sourceCode'
  checked: boolean
}

export const usePreferencesStore = defineStore('preferences', {
  state: (): PreferencesState => ({
    // Typora 习惯：编辑即保存，不弹未保存提示。
    autoSave: true,
    telemetryEnabled: true,
    autoSaveDelay: 5000,
    titleBarStyle: 'custom',
    // Typora 式一文件一窗口（#30）：单实例锁防多进程，多窗口由本开关承接；
    // 教学开副本与侧栏文件树点击走 mt::open-file，不读本开关、恒开本窗 tab。
    openFilesInNewWindow: true,
    openFolderInNewWindow: false,
    zoom: 1.0,
    hideScrollbar: false,
    interfaceMode: 'normal',
    // 常规模式的菜单栏默认常显；开启后悬停标题栏左侧菜单区才展开。
    menuBarAutoHide: false,
    devMode: false,
    wordWrapInToc: false,
    // 与文件系统默认一致：按名称自然序（文件夹恒在前，treeCtrl 结构保证）。
    fileSortBy: 'title',
    fileSortOrder: 'asc',
    startUpAction: 'restoreAll',
    // 与 main / 设置页共用 DEFAULT_AGENTS；用户改动写入 preferences.json。
    externalAgents: DEFAULT_AGENTS.map(a => ({ ...a, args: [...a.args] })),
    defaultAgentId: 'zcode',
    aiAutoSpec: false,
    aiProvider: { ...DEFAULT_AI_PROVIDER },
    restoreLayoutState: true,
    defaultDirectoryToOpen: '',
    // 课程工作区根按文枢身份隔离，由 main 侧按 profile key 读写。
    projectsRootsByProfile: {},
    // 迁移来源：P3 前的全局根，教育身份首次继承后由 main 侧清空。
    projectsRoot: '',
    lastOpenedFolder: '',
    // Keep the file-tree walker off generated/noise directories by default.
    // Users can override this list in Preferences → General → Side bar.
    treePathExcludePatterns: [
      '**/node_modules/**',
      '**/.git/**',
      '**/.svn/**',
      '**/dist/**',
      '**/build/**',
      '**/target/**',
      '**/out/**',
      '**/.cache/**',
      '**/.idea/**',
      '**/.wenlan/**',
      '**/venv/**',
      '**/.venv/**',
      '**/__pycache__/**'
    ],
    language: 'en',
    showPandocConvert: true,
    crossrefPath: '',

    docxPaper: 'a4',
    docxMarginTop: '2.5cm',
    docxMarginRight: '2.5cm',
    docxMarginBottom: '2.5cm',
    docxMarginLeft: '3.0cm',
    docxGutter: '0cm',
    docxHeaderDistance: '1.5cm',
    docxFooterDistance: '1.75cm',
    docxHeaderText: '',
    docxAbstractPageNumber: 'none',
    docxTocContinueAbstract: true,
    docxAlternateHeader: false,

    editorFontFamily: 'Open Sans',
    fontSize: 16,
    lineHeight: 1.6,
    codeFontSize: 14,
    execOutputFontSize: 0,
    codeFontFamily: 'DejaVu Sans Mono',
    codeBlockLineNumbers: false,
    sourceCodeLineNumbers: true,
    trimUnnecessaryCodeBlockEmptyLines: true,
    wrapCodeBlocks: false,
    editorLineWidth: '',

    autoPairBracket: true,
    autoPairMarkdownSyntax: true,
    autoPairQuote: true,
    endOfLine: 'default',
    defaultEncoding: 'utf8',
    autoGuessEncoding: true,
    autoNormalizeLineEndings: false,

    trimTrailingNewline: 2,
    textDirection: 'ltr',
    hideQuickInsertHint: false,
    imageInsertAction: 'folder',
    imagePreferRelativeDirectory: true,
    imageRelativeDirectoryBase: 'file',
    imageRelativeDirectoryName: 'assets',
    hideLinkPopup: false,
    autoCheck: false,

    preferLooseListItem: true,
    bulletListMarker: '-',
    orderListDelimiter: '.',
    preferHeadingStyle: 'atx',
    tabSize: 4,
    listIndentation: 1,
    frontmatterType: '-',
    superSubScript: false,
    footnote: false,
    texMathDollars: true,
    texMathGfm: false,
    texMathSingleBackslash: false,
    texMathDoubleBackslash: false,
    highlightSyntax: false,
    inlineDiff: false,
    multilineBlockquote: false,
    isHtmlEnabled: true,
    softNewlineAsSpace: false,
    sequenceTheme: 'hand',
    drawioServer: 'https://embed.diagrams.net',
    graphvizDotPath: '',
    plantumlJarPath: '',
    plantumlJavaPath: '',

    theme: 'wenlan',
    followSystemTheme: false,
    lightModeTheme: 'wenlan',
    darkModeTheme: 'dark',
    customCss: '',

    spellcheckerEnabled: false,
    spellcheckerNoUnderline: false,
    spellcheckerLanguage: 'en-US',

    // Default values that are overwritten with the entries below.
    sideBarVisibility: false,
    sourceCodeModeEnabled: false,
    openedFilesInSidebar: true,
    autoRevealInSidebar: true,

    watcherUsePolling: false,

    // --------------------------------------------------------------------------

    // Edit modes of the current window (not part of persistent settings)
    typewriter: false, // typewriter mode
    focus: false,
    sourceCode: false, // source code mode

    // user configration
    imageFolderPath: '',
    webImages: [],
    cloudImages: [],
    currentUploader: 'picgo',
    cliScript: ''
  }),

  getters: {
    getAll: (state): PreferencesState => state
  },

  actions: {
    SET_USER_PREFERENCE(preference: Partial<PreferencesState> | Record<string, unknown>): void {
      const oldLanguage = this.language

      Object.keys(preference).forEach((key) => {
        const incoming = (preference as Record<string, unknown>)[key]
        if (
          typeof incoming !== 'undefined' &&
          typeof (this as unknown as Record<string, unknown>)[key] !== 'undefined'
        ) {
          ;(this as unknown as Record<string, unknown>)[key] = incoming
        }
      })

      // Update i18n language if language preference changed
      const lang = (preference as { language?: string }).language
      if (lang && lang !== oldLanguage) {
        setLanguage(lang)
      }
    },

    SET_MODE({ type, checked }: ModeTogglePayload): void {
      ;(this as unknown as Record<string, unknown>)[type as string] = checked
    },

    TOGGLE_VIEW_MODE(entryName: keyof PreferencesState | string): void {
      const target = this as unknown as Record<string, unknown>
      target[entryName as string] = !target[entryName as string]
    },

    ASK_FOR_USER_PREFERENCE(): void {
      window.electron.ipcRenderer.send('mt::ask-for-user-preference')
      window.electron.ipcRenderer.send('mt::ask-for-user-data')

      window.electron.ipcRenderer.on('mt::user-preference', (_e, preferences) => {
        this.SET_USER_PREFERENCE(preferences as Partial<PreferencesState>)
      })
    },

    SET_SINGLE_PREFERENCE({ type, value }: SingleSetPreferencePayload): void {
      // Update local state
      ;(this as unknown as Record<string, unknown>)[type as string] = value

      // Update i18n language if language preference changed
      if (type === 'language' && typeof value === 'string') {
        setLanguage(value)
      }

      // save to electron-store
      window.electron.ipcRenderer.send('mt::set-user-preference', { [type as string]: value })
    },

    SET_USER_DATA({ type, value }: SetUserDataPayload): void {
      window.electron.ipcRenderer.send('mt::set-user-data', { [type]: value })
    },

    SET_IMAGE_FOLDER_PATH(value?: string): void {
      window.electron.ipcRenderer.send('mt::ask-for-modify-image-folder-path', value)
    },

    SELECT_DEFAULT_DIRECTORY_TO_OPEN(): void {
      window.electron.ipcRenderer.send('mt::select-default-directory-to-open')
    },

    LISTEN_FOR_VIEW(): void {
      window.electron.ipcRenderer.on('mt::show-command-palette', () => {
        bus.emit('show-command-palette')
      })
      window.electron.ipcRenderer.on('mt::toggle-view-mode-entry', (_event, entryName) => {
        this.TOGGLE_VIEW_MODE(entryName)
        const target = this as unknown as Record<string, unknown>
        this.DISPATCH_EDITOR_VIEW_STATE({ [entryName]: target[entryName] })
      })
    },

    // Toggle a view option and notify main process to toggle menu item.
    LISTEN_TOGGLE_VIEW(): void {
      bus.on('view:toggle-view-entry', (entryName) => {
        const name = entryName as string
        this.TOGGLE_VIEW_MODE(name)
        const target = this as unknown as Record<string, unknown>
        this.DISPATCH_EDITOR_VIEW_STATE({ [name]: target[name] })
      })
    },

    DISPATCH_EDITOR_VIEW_STATE(viewState: Record<string, unknown>): void {
      const { windowId } = window.marktext?.env ?? { windowId: -1 }
      window.electron.ipcRenderer.send('mt::view-layout-changed', windowId, viewState)
    }
  }
})
