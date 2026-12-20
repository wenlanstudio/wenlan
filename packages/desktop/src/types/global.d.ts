// Renderer-side global declarations: build-time defines (electron-vite
// `define` block in electron.vite.config.ts), the contextBridge surface
// exposed by src/preload/index.ts, and a handful of legacy globals that
// survived the sandbox migration.

import type {
  IpcInvokeChannels,
  IpcSendChannels,
  IpcSyncChannels,
  IpcMainEventChannels,
  BootInfo,
  PlantumlFetchResult,
  ExternalDiagramResult,
  DiagramDetection,
  OpenDialogRequest,
  SaveDialogRequest
} from '@shared/types/ipc'
import type { MenuTemplate, MenuPopupPosition, MenuStructureItem } from '@shared/types/menu'
import type { SerializedStat } from '@shared/types/files'
import type {
  AiAskPayload,
  AiAskResult,
  AiCapabilities,
  AiLaunchResult,
  AiLookupPayload,
  AiLookupResult,
  AiProviderConfig,
  AiProviderResult,
  AiQuotaInfo,

  AiSpecResult,
  AiWriteTaskPayload,
  AiWriteTaskResult,
  ExternalAgentDetection
} from '@shared/types/ai'
import type {
  Md2rEngineConfigPatch,
  Md2rEvent,
  Md2rGetEngineConfigResult,
  Md2rJournalEntry,
  Md2rParseResult,
  Md2rPrefetchMavenResult,
  Md2rRunReport,
  Md2rRunResult,
  Md2rReloadEngineConfigResult,
  Md2rSetEngineConfigResult
} from '@shared/types/mdcode2run'
import type {
  AuthActionAck,
  AuthActionResult,
  AuthLoginParams,
  CaptchaVerifyParams,
  CaptchaVerifyResult,
  AuthRequestOptions,
  AuthRequestResult,
  AuthProfileView,
  AuthResetPasswordParams,
  AuthSmsLoginParams,
  AuthSmsRegisterParams,
  AuthSmsSendParams,
  AuthState,
  TenantInfo
} from '@shared/types/auth'
import type {
  InitCourseOptions,
  ProjectActionResult,
  ProjectInfo,
  RegisteredProject
} from '@shared/types/project'

declare global {
  // ---- Build-time defines (electron-vite `define`) ----
  const MARKTEXT_VERSION: string
  const MARKTEXT_VERSION_STRING: string
  const WENSHU_BASE_URL_DEFAULT: string
  const __static: string

  // ---- contextBridge surface ----

  interface ElectronIpcRenderer {
    send<K extends keyof IpcSendChannels>(channel: K, ...args: IpcSendChannels[K]): void
    sendSync<K extends keyof IpcSyncChannels>(
      channel: K,
      ...args: IpcSyncChannels[K]['args']
    ): IpcSyncChannels[K]['ret']
    invoke<K extends keyof IpcInvokeChannels>(
      channel: K,
      ...args: IpcInvokeChannels[K]['args']
    ): Promise<IpcInvokeChannels[K]['ret']>
    on<K extends keyof IpcMainEventChannels>(
      channel: K,
      listener: (event: unknown, ...args: IpcMainEventChannels[K]) => void
    ): () => void
    once<K extends keyof IpcMainEventChannels>(
      channel: K,
      listener: (event: unknown, ...args: IpcMainEventChannels[K]) => void
    ): () => void
    removeAllListeners(channel: keyof IpcMainEventChannels | string): void
  }

  interface ElectronShellAPI {
    openExternal(url: string): Promise<void>
    showItemInFolder(fullPath: string): void
    openPath(fullPath: string): Promise<string>
  }

  interface ElectronClipboardAPI {
    writeText(text: string): void
    readText(): Promise<string>
    guessFilePath(): Promise<string | null>
    writeImage(png: Uint8Array): Promise<boolean>
  }

  interface ElectronDialogAPI {
    showSave(request: SaveDialogRequest): Promise<string | null>
    showOpen(request: OpenDialogRequest): Promise<string | null>
  }

  interface ElectronWebFrameAPI {
    setZoomFactor(factor: number): void
    setZoomLevel(level: number): void
  }

  interface ElectronWebUtilsAPI {
    getPathForFile(file: File): string
  }

  interface ElectronWindowControlAPI {
    minimize(): void
    maximize(): void
    unmaximize(): void
    toggleMaximize(): void
    close(): void
    setFullScreen(flag: boolean): void
    toggleFullScreen(): void
    isMaximized(): Promise<boolean>
    isFullScreen(): Promise<boolean>
    popupMenu(template: MenuTemplate, position?: MenuPopupPosition): void
    popupApplicationMenu(position?: MenuPopupPosition): void
    getMenuStructure(): Promise<MenuStructureItem[]>
    executeMenuItem(id: string): void
  }

  interface ElectronAIAPI {
    detectAgents(): Promise<ExternalAgentDetection[]>
    launchExternal(agentId: string, requestedDir: string, ensureSpec?: boolean): Promise<AiLaunchResult>
    writeTask(payload: AiWriteTaskPayload): Promise<AiWriteTaskResult>
    generateSpec(dir: string, upgrade?: boolean): Promise<AiSpecResult>
    capabilities(): Promise<AiCapabilities>
    ask(payload: AiAskPayload): Promise<AiAskResult>
    askCancel(requestId: string): Promise<AiAskResult>
    lookup(payload: AiLookupPayload): Promise<AiLookupResult>
    getProvider(): Promise<AiProviderConfig>
    setApiKey(key: string): Promise<AiProviderResult>
    hasApiKey(): Promise<AiProviderResult>
    testProvider(): Promise<AiProviderResult>
    quota(): Promise<AiQuotaInfo | null>
  }

  interface ElectronAPI {
    ipcRenderer: ElectronIpcRenderer
    shell: ElectronShellAPI
    ai: ElectronAIAPI
    clipboard: ElectronClipboardAPI
    fetchLinkHtml(url: string): Promise<string>
    webFrame: ElectronWebFrameAPI
    webUtils: ElectronWebUtilsAPI
    process: {
      platform: NodeJS.Platform
      arch?: string
      versions: Record<string, string>
      env: Record<string, string>
      resourcesPath?: string
      cwd?: string
    }
    paths: Partial<BootInfo['paths']>
    isUpdatable: boolean
    windowControl: ElectronWindowControlAPI
    dialog: ElectronDialogAPI
  }

  interface DiagramAPI {
    fetchPlantuml(
      server: string,
      encoded: string,
      format: 'svg' | 'png'
    ): Promise<PlantumlFetchResult>
    renderExternal(
      type: string,
      code: string,
      opts?: { format?: 'svg' | 'png' }
    ): Promise<ExternalDiagramResult>
    /** Which local renderers main would use (Image → Diagram rendering status). */
    detect(): Promise<DiagramDetection>
  }

  interface FileUtilsAPI {
    isFile(p: string): Promise<boolean>
    isDirectory(p: string): Promise<boolean>
    emptyDir(p: string): Promise<void>
    copy(src: string, dest: string): Promise<void>
    copyWithContentHash(src: string, outputDir: string): Promise<string>
    ensureDir(p: string): Promise<void>
    outputFile(p: string, data: string | Uint8Array): Promise<void>
    move(src: string, dest: string): Promise<void>
    stat(p: string): Promise<SerializedStat>
    writeFile(p: string, data: string | Uint8Array): Promise<void>
    readFile(p: string, encoding?: string): Promise<string | Uint8Array>
    pathExists(p: string): Promise<boolean>
    unlink(p: string): Promise<void>
    readdir(p: string): Promise<string[]>
    isExecutable(p: string): Promise<boolean>
    isChildOfDirectory(dir: string, child: string): boolean
    hasMarkdownExtension(filename: string): boolean
    hasCodeFileExtension(filename: string): boolean
    isSamePathSync(a: string, b: string, isNormalized?: boolean): boolean
    isImageFile(p: string): Promise<boolean>
    MARKDOWN_INCLUSIONS: string[]
    CODE_FILE_EXTENSIONS: readonly string[]
  }

  interface PathAPI {
    basename(path: string, ext?: string): string
    dirname(path: string): string
    extname(path: string): string
    join(...paths: string[]): string
    resolve(...paths: string[]): string
    relative(from: string, to: string): string
    isAbsolute(path: string): boolean
    normalize(path: string): string
    parse(path: string): { root: string; dir: string; base: string; ext: string; name: string }
    format(pathObject: {
      root?: string
      dir?: string
      base?: string
      ext?: string
      name?: string
    }): string
    sep: string
    delimiter: string
  }

  interface CommandExistsAPI {
    exists(name: string): Promise<boolean>
  }

  interface I18nUtilsAPI {
    loadTranslations(language: string): Promise<Record<string, unknown>>
  }

  interface RipgrepAPI {
    start(req: unknown): Promise<{ searchId: string }>
    cancel(searchId: string): void
    onMatch(handler: (payload: unknown) => void): () => void
    onProgress(handler: (payload: unknown) => void): () => void
    onDone(handler: (payload: unknown) => void): () => void
    onError(handler: (payload: unknown) => void): () => void
    onCancelled(handler: (payload: unknown) => void): () => void
  }

  interface UploaderAPI {
    uploadImage(req: unknown): Promise<unknown>
  }

  interface FontsAPI {
    list(): Promise<string[]>
  }

  interface AuthAPI {
    request<T = unknown>(opts: AuthRequestOptions): Promise<AuthRequestResult<T>>
    login(params: AuthLoginParams): Promise<AuthActionResult>
    sendSmsCode(params: AuthSmsSendParams): Promise<AuthActionAck>
    verifyCaptcha(params: CaptchaVerifyParams): Promise<CaptchaVerifyResult>
    smsLogin(params: AuthSmsLoginParams): Promise<AuthActionResult>
    smsRegister(params: AuthSmsRegisterParams): Promise<AuthActionResult>
    resetPassword(params: AuthResetPasswordParams): Promise<AuthActionAck>
    logout(): Promise<void>
    refreshProfile(): Promise<AuthActionResult>
    getState(): Promise<AuthState>
    listTenants(): Promise<TenantInfo[]>
    listProfiles(): Promise<AuthProfileView[]>
    switchProfile(key: string): Promise<AuthActionResult>
    removeProfile(key: string): Promise<void>
    openTeaching(): Promise<void>
    onStateChanged(listener: (state: AuthState) => void): () => void
  }

  interface QuizAPI {
    connect(): Promise<void>
    send(type: string, content: string): Promise<void>
    onMessage(listener: (frame: { type: string; content: string }) => void): () => void
  }

  interface ProjectAPI {
    getInfo(dir: string): Promise<ProjectInfo>
    becomeProject(dir: string): Promise<ProjectInfo>
    listRegistered(): Promise<RegisteredProject[]>
    initCourse(dir: string, options?: InitCourseOptions): Promise<ProjectActionResult>
    deinitCourse(dir: string): Promise<ProjectActionResult>
    openRoot(root: string): Promise<string>
  }

  interface TeachingWorkspaceAPI {
    getProjectsRoot(): Promise<string>
    openProjectsRoot(options?: { activateTab?: boolean }): Promise<string>
    chooseProjectsRoot(): Promise<string | null>
    /** 课程文档副本落盘：同 releaseId 保留本地笔记，换发布物整篇重写。 */
    labCopyPut(opts: {
      courseKey: string
      fileName: string
      content: string
      releaseId: number
      force?: boolean
      confirmOverwrite?: boolean
    }): Promise<{ docPath: string; kept: boolean; conflict: boolean }>
  }

  /** 浏览器版云文档（packages/web 桥接提供；桌面版没有这个对象）。 */
  interface CloudDocInfo {
    id: string
    title: string
    /** 父目录编号（'0' = 根目录） */
    parentId: string
    /** 同级排序 */
    sort: number
    /** 是否目录 */
    isDir: boolean
    updatedAt?: string
  }

  interface CloudDocsAPI {
    /** 我的全部节点（文档 + 目录），按 (parentId, 目录在前, sort, id) 排序 */
    list(): Promise<CloudDocInfo[]>
    open(id: string): Promise<void>
    /** 新建文档并打开；parentId 缺省 = 根目录 */
    create(parentId?: string): Promise<CloudDocInfo>
    /** 新建目录（不切换当前文档） */
    createFolder(name: string, parentId?: string): Promise<CloudDocInfo>
    rename(id: string, title: string): Promise<void>
    /** 移动到另一目录；sort 缺省 = 排到目标目录末尾 */
    move(id: string, parentId: string, sort?: number): Promise<void>
    remove(id: string): Promise<void>
    currentId(): string | null
    onChange(listener: () => void): () => void
  }

  interface ProcessShim {
    platform: NodeJS.Platform
    arch?: string
    versions: Record<string, string>
    env: Record<string, string>
    resourcesPath?: string
    cwd: () => string | undefined
    nextTick: (fn: (...args: unknown[]) => void, ...args: unknown[]) => void
  }

  interface Window {
    electron: ElectronAPI
    fileUtils: FileUtilsAPI
    path: PathAPI
    commandExists: CommandExistsAPI
    i18nUtils: I18nUtilsAPI
    ripgrep: RipgrepAPI
    uploader: UploaderAPI
    fonts: FontsAPI
    diagram: DiagramAPI
    auth: AuthAPI
    quiz: QuizAPI
    project: ProjectAPI
    teachingWorkspace: TeachingWorkspaceAPI
    /** 仅浏览器版存在：侧栏「云文档」tab 的数据源。 */
    cloudDocs?: CloudDocsAPI
    md2slides: {
      server(opts: { action: 'start' | 'stop'; allowRoots?: string[] }): Promise<
        { running: boolean; origin: string | null }
      >
      exportPptx(opts: {
        kind: 'image' | 'editable'
        out: string
        images?: string[]
        imagesDir?: string
        pages?: number
        ir?: unknown
        media?: Array<{ name: string, dataUrl: string }>
        mediaDir?: string
        issues?: string[]
      }): Promise<
        | { ok: true; pages?: number; warnings?: string[] }
        | { ok: false; error: string }
      >
    }
    mdcode2run: {
      parse(opts: {
        docPath: string
        md: string
      }): Promise<Md2rParseResult>
      run(opts: {
        docPath: string
        md: string
        line: number
        /** 逐行执行（放映态会话族）：块内 0 基行号；不传则整块执行。 */
        lineOffset?: number
        replay?: boolean
        timeout?: number
        src?: 'run' | 'replay' | 'trace' | 'present'
      }): Promise<Md2rRunResult>
      runDocument(opts: {
        docPath: string
        md: string
        timeoutMs?: number
        compileOnly?: boolean
      }): Promise<Md2rRunReport>
      runFile(opts: { path: string }): Promise<Md2rRunResult>
      resetSession(opts: { docPath: string; md: string; line: number }): Promise<boolean>
      journal(opts: {
        docPath: string
      }): Promise<Md2rJournalEntry[]>
      dispose(opts: { docPath: string }): Promise<boolean>
      stopJob(opts: { docPath: string; jobId: string }): Promise<boolean>
      // ── 引擎层配置（设置面板读写 ~/.wenlan/mdcode2run.json）──
      getEngineConfig(): Promise<Md2rGetEngineConfigResult>
      setEngineConfig(patch: Md2rEngineConfigPatch): Promise<Md2rSetEngineConfigResult>
      reloadEngineConfig(): Promise<Md2rReloadEngineConfigResult>
      prefetchMaven(): Promise<Md2rPrefetchMavenResult>
      onEvent(listener: (event: Md2rEvent) => void): () => void
    }
    process: ProcessShim
    rgPath: string
    // Set by the legacy editor store at runtime; consumed by muya internals.
    DIRNAME: string
    marktext?: {
      env?: { windowId: number; [key: string]: unknown }
      initialState?: {
        codeFontFamily?: string | null
        codeFontSize?: string | null
        hideScrollbar?: boolean
        theme?: string | null
        titleBarStyle?: string | null
        [key: string]: unknown
      }
      paths?: { ripgrepBinaryPath?: string; [key: string]: unknown }
      [key: string]: unknown
    }
  }
}

export {}
