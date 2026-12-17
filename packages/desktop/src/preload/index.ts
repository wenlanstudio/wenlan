// Sandboxed preload: only `electron` can be required, and only a tiny subset of
// `process` is available (platform, versions, env). Everything else lives in
// the main process and is reached via IPC.
//
// All IPC traffic is funneled through the typed generics in
// `@shared/types/ipc` so channel names, argument tuples and return shapes
// are checked at the call site.

import { contextBridge, ipcRenderer, webFrame, webUtils } from 'electron'
import type { IpcRendererEvent } from 'electron'
import pathe from 'pathe'
import { createPlatformPath } from 'common/filesystem/platformPath'

import type {
  IpcInvokeChannels,
  IpcSendChannels,
  IpcSyncChannels,
  IpcMainEventChannels,
  BootInfo,
  OpenDialogRequest,
  SaveDialogRequest
} from '@shared/types/ipc'
import type {
  Md2rEngineConfigPatch,
  Md2rEvent,
  Md2rFillTodosOpts,
  Md2rGuardOpts,
  Md2rLabReportOpts,
  Md2rSetTeacherTraceOpts,
  Md2rStepsOpts,
  Md2rTraceStateOpts
} from '@shared/types/mdcode2run'
import type {
  AuthActionResult,
  AuthLoginParams,
  CaptchaVerifyParams,
  CaptchaVerifyResult,
  AuthRequestOptions,
  AuthProfileView,
  AuthResetPasswordParams,
  AuthSmsLoginParams,
  AuthSmsRegisterParams,
  AuthSmsSendParams,
  AuthState,
  TenantInfo
} from '@shared/types/auth'
import type { AiAskPayload, AiLookupPayload, AiWriteTaskPayload } from '@shared/types/ai'
import type { InitCourseOptions } from '@shared/types/project'

type RendererEventListener<K extends keyof IpcMainEventChannels> = (
  event: IpcRendererEvent,
  ...args: IpcMainEventChannels[K]
) => void

const invoke = <K extends keyof IpcInvokeChannels>(
  channel: K,
  ...args: IpcInvokeChannels[K]['args']
): Promise<IpcInvokeChannels[K]['ret']> => ipcRenderer.invoke(channel, ...args)

const send = <K extends keyof IpcSendChannels>(channel: K, ...args: IpcSendChannels[K]): void =>
  ipcRenderer.send(channel, ...args)

// One synchronous handshake at startup so the renderer can read platform/env
// without an `await` from inside Vue computed properties etc.
const bootInfo = ipcRenderer.sendSync('mt::boot-info') as BootInfo | undefined

const ipcWrapper = {
  send,
  sendSync: <K extends keyof IpcSyncChannels>(
    channel: K,
    ...args: IpcSyncChannels[K]['args']
  ): IpcSyncChannels[K]['ret'] => ipcRenderer.sendSync(channel, ...args),
  invoke,
  on: <K extends keyof IpcMainEventChannels>(
    channel: K,
    listener: RendererEventListener<K>
  ): (() => void) => {
    const subscription = (event: IpcRendererEvent, ...args: unknown[]): void => {
      listener(event, ...(args as IpcMainEventChannels[K]))
    }
    ipcRenderer.on(channel, subscription)
    return () => ipcRenderer.removeListener(channel, subscription)
  },
  once: <K extends keyof IpcMainEventChannels>(
    channel: K,
    listener: RendererEventListener<K>
  ): (() => void) => {
    const subscription = (event: IpcRendererEvent, ...args: unknown[]): void => {
      listener(event, ...(args as IpcMainEventChannels[K]))
    }
    ipcRenderer.once(channel, subscription)
    return () => ipcRenderer.removeListener(channel, subscription)
  },
  removeAllListeners: (channel: keyof IpcMainEventChannels | string): void => {
    ipcRenderer.removeAllListeners(channel as string)
  }
}

const shellAPI = {
  openExternal: (url: string) => invoke('mt::shell::open-external', url),
  showItemInFolder: (fullPath: string) => send('mt::shell::show-item', fullPath),
  openPath: (fullPath: string) => invoke('mt::shell::open-path', fullPath)
}

// 外部 AI 桥接（P0）：spawn 收到 main；教学窗在 main 入口拒绝。
const aiAPI = {
  detectAgents: () => invoke('mt::ai::detect-agents'),
  launchExternal: (agentId: string, requestedDir: string, ensureSpec?: boolean) =>
    invoke('mt::ai::launch-external', agentId, requestedDir, ensureSpec),
  writeTask: (payload: AiWriteTaskPayload) => invoke('mt::ai::write-task', payload),
  generateSpec: (dir: string, upgrade?: boolean) =>
    invoke('mt::ai::generate-spec', dir, upgrade),
  // 简单轨 v0.5：答案帧走 ipcRenderer.on('mt::ai::ask-chunk')，key 不进渲染端。
  capabilities: () => invoke('mt::ai::capabilities'),
  ask: (payload: AiAskPayload) => invoke('mt::ai::ask', payload),
  askCancel: (requestId: string) => invoke('mt::ai::ask-cancel', requestId),
  // 查词（词典版）：非流式严格 JSON，支持一次批量查多个英文词。
  lookup: (payload: AiLookupPayload) => invoke('mt::ai::lookup', payload),
  getProvider: () => invoke('mt::ai::get-provider'),
  setApiKey: (key: string) => invoke('mt::ai::set-api-key', key),
  hasApiKey: () => invoke('mt::ai::has-api-key'),
  testProvider: () => invoke('mt::ai::test-provider'),
  // 文枢供给轨（P1）：查额度；byok / 未登录返回 null
  quota: () => invoke('mt::ai::quota')
}

// 工程模型 v1.0：课程工程初始化/解除、registry 查询与打开已登记工程。
const projectAPI = {
  getInfo: (dir: string) => invoke('project::get-info', dir),
  becomeProject: (dir: string) => invoke('project::become-project', dir),
  listRegistered: () => invoke('project::list-registered'),
  initCourse: (dir: string, options?: InitCourseOptions) =>
    invoke('project::init-course', dir, options),
  deinitCourse: (dir: string) => invoke('project::deinit-course', dir),
  openRoot: (root: string) => invoke('project::open-root', root)
}

const clipboardAPI = {
  writeText: (text: string) => send('mt::clipboard::write-text', text),
  readText: () => invoke('mt::clipboard::read-text'),
  guessFilePath: () => invoke('mt::clipboard::guess-file-path'),
  writeImage: (png: Uint8Array) => invoke('mt::clipboard::write-image', png)
}

const webFrameAPI = {
  setZoomFactor: (factor: number): void => {
    if (typeof factor === 'number' && factor > 0) webFrame.setZoomFactor(factor)
  },
  setZoomLevel: (level: number): void => {
    if (typeof level === 'number') webFrame.setZoomLevel(level)
  }
}

const webUtilsAPI = {
  getPathForFile: (file: File): string => webUtils.getPathForFile(file)
}

const windowControlAPI = {
  minimize: () => send('mt::win::minimize'),
  maximize: () => send('mt::win::maximize'),
  unmaximize: () => send('mt::win::unmaximize'),
  toggleMaximize: () => send('mt::win::toggle-maximize'),
  close: () => send('mt::win::close'),
  setFullScreen: (flag: boolean) => send('mt::win::set-fullscreen', flag),
  toggleFullScreen: () => send('mt::win::toggle-fullscreen'),
  isMaximized: () => invoke('mt::win::is-maximized'),
  isFullScreen: () => invoke('mt::win::is-fullscreen'),
  popupMenu: (template: unknown, position?: { x: number; y: number }) =>
    send('mt::menu::popup', template as never, position),
  popupApplicationMenu: (position?: { x: number; y: number }) =>
    send('mt::menu::popup-application', position),
  getMenuStructure: () => invoke('mt::menu::get-structure'),
  executeMenuItem: (id: string) => send('mt::menu::execute', id)
}

// These three predicates are pure path-string operations: implementing them
// in the preload keeps them synchronous so existing call sites like
// `tabs.find(t => isSamePathSync(t.pathname, ...))` keep returning the right
// item instead of a truthy Promise.
const MARKDOWN_EXTENSIONS = [
  'markdown',
  'mdown',
  'mkdn',
  'md',
  'mkd',
  'mdwn',
  'mdtxt',
  'mdtext',
  'mdx',
  'text',
  'txt'
] as const

const hasMarkdownExtension = (filename: string): boolean => {
  if (!filename || typeof filename !== 'string') return false
  return MARKDOWN_EXTENSIONS.some((ext) => filename.toLowerCase().endsWith(`.${ext}`))
}

// 代码/文本文件（「显示全部文件」开关放行入树，CM6 代码视图打开）。与主进程
// common/filesystem/paths.ts 的 CODE_FILE_EXTENSIONS 保持一致（渲染层/preload
// 不能引 common 模块——会拖进 node fs，故本地副本；deckPane 的 isHtmlSlidePath 同款先例）。
const CODE_FILE_EXTENSIONS = [
  'py', 'js', 'mjs', 'cjs', 'ts', 'tsx', 'jsx', 'json', 'css', 'scss', 'less',
  'java', 'kt', 'c', 'h', 'cpp', 'hpp', 'cs', 'go', 'rs', 'rb', 'php', 'sh',
  'bat', 'ps1', 'sql', 'xml', 'yml', 'yaml', 'toml', 'ini', 'cfg', 'csv',
  'tsv', 'txt', 'log', 'env', 'ipynb', 'vue', 'gradle', 'properties'
] as const

const hasCodeFileExtension = (filename: string): boolean => {
  if (!filename || typeof filename !== 'string') return false
  return CODE_FILE_EXTENSIONS.some((ext) => filename.toLowerCase().endsWith(`.${ext}`))
}

const isChildOfDirectory = (dir: string, child: string): boolean => {
  if (!dir || !child) return false
  const relative = pathe.relative(dir, child)
  return !!relative && !relative.startsWith('..') && !pathe.isAbsolute(relative)
}

const isSamePathSync = (pathA: string, pathB: string, isNormalized: boolean = false): boolean => {
  if (!pathA || !pathB) return false
  const a = isNormalized ? pathA : pathe.normalize(pathA)
  const b = isNormalized ? pathB : pathe.normalize(pathB)
  if (a.length !== b.length) return false
  if (a === b) return true
  if (a.toLowerCase() === b.toLowerCase()) {
    // Case-insensitive filesystem fallback — block briefly on a sync IPC
    // because callers (tab matching) need a boolean answer right now.
    try {
      return ipcRenderer.sendSync('mt::paths::is-same-sync', a, b)
    } catch {
      return false
    }
  }
  return false
}

const fileUtilsAPI = {
  isFile: (p: string) => invoke('mt::fs::is-file', p),
  isDirectory: (p: string) => invoke('mt::fs::is-directory', p),
  emptyDir: (p: string) => invoke('mt::fs::empty-dir', p),
  copy: (src: string, dest: string) => invoke('mt::fs::copy', src, dest),
  copyWithContentHash: (src: string, outputDir: string) =>
    invoke('mt::fs::copy-with-content-hash', src, outputDir),
  ensureDir: (p: string) => invoke('mt::fs::ensure-dir', p),
  outputFile: (p: string, data: string | Uint8Array) => invoke('mt::fs::output-file', p, data),
  move: (src: string, dest: string) => invoke('mt::fs::move', src, dest),
  stat: (p: string) => invoke('mt::fs::stat', p),
  writeFile: (p: string, data: string | Uint8Array) => invoke('mt::fs::write-file', p, data),
  readFile: (p: string, encoding?: string) => invoke('mt::fs::read-file', p, encoding),
  pathExists: (p: string) => invoke('mt::fs::path-exists', p),
  unlink: (p: string) => invoke('mt::fs::unlink', p),
  readdir: (p: string) => invoke('mt::fs::readdir', p),
  isExecutable: (p: string) => invoke('mt::fs::is-executable', p),
  // Pure-string predicates — synchronous, no IPC for the common case.
  isChildOfDirectory,
  hasMarkdownExtension,
  hasCodeFileExtension,
  isSamePathSync,
  // isImageFile needs an fs.statSync; keep it async via IPC.
  isImageFile: (p: string) => invoke('mt::paths::is-image', p),
  MARKDOWN_INCLUSIONS: bootInfo?.MARKDOWN_INCLUSIONS || [],
  CODE_FILE_EXTENSIONS
}

const commandAPI = {
  exists: (name: string) => invoke('mt::cmd::exists', name)
}

const i18nAPI = {
  loadTranslations: (language: string) => invoke('mt::i18n::load', language)
}

type RipgrepHandler = (payload: unknown) => void
const ripgrepAPI = {
  start: (req: unknown) => invoke('mt::rg::start', req),
  cancel: (searchId: string) => send('mt::rg::cancel', searchId),
  onMatch: (handler: RipgrepHandler) => {
    const sub = (_e: IpcRendererEvent, payload: unknown) => handler(payload)
    ipcRenderer.on('mt::rg::match', sub)
    return () => ipcRenderer.removeListener('mt::rg::match', sub)
  },
  onProgress: (handler: RipgrepHandler) => {
    const sub = (_e: IpcRendererEvent, payload: unknown) => handler(payload)
    ipcRenderer.on('mt::rg::progress', sub)
    return () => ipcRenderer.removeListener('mt::rg::progress', sub)
  },
  onDone: (handler: RipgrepHandler) => {
    const sub = (_e: IpcRendererEvent, payload: unknown) => handler(payload)
    ipcRenderer.on('mt::rg::done', sub)
    return () => ipcRenderer.removeListener('mt::rg::done', sub)
  },
  onError: (handler: RipgrepHandler) => {
    const sub = (_e: IpcRendererEvent, payload: unknown) => handler(payload)
    ipcRenderer.on('mt::rg::error', sub)
    return () => ipcRenderer.removeListener('mt::rg::error', sub)
  },
  onCancelled: (handler: RipgrepHandler) => {
    const sub = (_e: IpcRendererEvent, payload: unknown) => handler(payload)
    ipcRenderer.on('mt::rg::cancelled', sub)
    return () => ipcRenderer.removeListener('mt::rg::cancelled', sub)
  }
}

const uploaderAPI = {
  uploadImage: (req: unknown) => invoke('mt::uploader::upload', req)
}

const fontsAPI = {
  list: () => invoke('mt::fonts::list')
}

const dialogAPI = {
  showSave: (request: SaveDialogRequest) => invoke('mt::dialog::show-save', request),
  showOpen: (request: OpenDialogRequest) => invoke('mt::dialog::show-open', request)
}

const diagramAPI = {
  fetchPlantuml: (server: string, encoded: string, format: 'svg' | 'png') =>
    invoke('mt::diagram::fetch-plantuml', server, encoded, format),
  renderExternal: (type: string, code: string, opts?: { format?: 'svg' | 'png' }) =>
    invoke('mt::diagram::render-external', type, code, opts),
  detect: () => invoke('mt::diagram::detect')
}

const electronAPI = {
  ipcRenderer: ipcWrapper,
  shell: shellAPI,
  ai: aiAPI,
  clipboard: clipboardAPI,
  fetchLinkHtml: (url: string) => invoke('mt::link::fetch-html', url),
  webFrame: webFrameAPI,
  webUtils: webUtilsAPI,
  process: {
    platform: bootInfo?.platform || process.platform,
    arch: bootInfo?.arch,
    versions: bootInfo?.versions || {},
    env: bootInfo?.env || {},
    resourcesPath: bootInfo?.paths?.resources,
    cwd: bootInfo?.paths?.cwd
  },
  paths: bootInfo?.paths || {},
  isUpdatable: !!bootInfo?.isUpdatable,
  windowControl: windowControlAPI,
  dialog: dialogAPI
}

// The sandboxed renderer cannot load node's `path`, so the bridge supplies a
// platform-correct one (POSIX-only `pathe` would make the renderer build `/`
// paths while the watcher/main/OS use `\` on Windows, #5683).
// `pathe.posix` / `pathe.win32` stay unexposed: each self-references
// (`pathe.posix.posix === pathe.posix`), which breaks `contextBridge` cloning.
const pathAPI = createPlatformPath((bootInfo?.platform || process.platform) === 'win32')

// Bundled third-party packages occasionally read `process.platform` at module
// load time (e.g. @hfelix/electron-localshortcut/src/utils.js). Expose a
// minimal browser-safe `process` global so those imports don't throw before
// the Vue app can mount.
const processShim = {
  platform: bootInfo?.platform || process.platform,
  arch: bootInfo?.arch,
  versions: bootInfo?.versions || {},
  env: bootInfo?.env || {},
  resourcesPath: bootInfo?.paths?.resources,
  cwd: () => bootInfo?.paths?.cwd,
  // Some libraries call `process.nextTick`; map it to the microtask queue.
  nextTick: (fn: (...args: unknown[]) => void, ...args: unknown[]) =>
    Promise.resolve().then(() => fn(...args))
}

const md2slidesAPI = {
  // slides/present 视图用：main 托管的本地 deck 服务（起停 + 图片白名单）。
  server: (opts: { action: 'start' | 'stop'; allowRoots?: string[] }) =>
    invoke('mt::md2slides::server', opts),
  // M2 一键导出的出片半边（pptxgenjs / Python sidecar 只在 main 能跑）。
  exportPptx: (opts: {
    kind: 'image' | 'editable'
    out: string
    imagesDir?: string
    pages?: number
    ir?: unknown
    mediaDir?: string
    issues?: string[]
  }) => invoke('mt::md2slides::export', opts)
}

// mdcode2run 讲义代码执行引擎（main 托管，渲染进程沙箱起不了子进程）。
// 实时输出不走 invoke 返回值（没法流式），走 onEvent 的 started/chunk/done 推送。
const mdcode2runAPI = {
  parse: (opts: { docPath: string; md: string }) => invoke('mt::mdcode2run::parse', opts),
  run: (opts: {
    docPath: string
    md: string
    line: number
    replay?: boolean
    timeout?: number
    src?: 'run' | 'replay' | 'trace' | 'present'
  }) => invoke('mt::mdcode2run::run', opts),
  runDocument: (opts: {
    docPath: string
    md: string
    timeoutMs?: number
    compileOnly?: boolean
    mavenHome?: string
  }) => invoke('mt::mdcode2run::run-document', opts),
  // 代码文件 tab ▶：单文件执行（main 读文件合成单围栏走既有引擎链路）。
  runFile: (opts: { path: string }) => invoke('mt::mdcode2run::run-file', opts),
  resetSession: (opts: { docPath: string; md: string; line: number }) =>
    invoke('mt::mdcode2run::reset-session', opts),
  journal: (opts: { docPath: string }) =>
    invoke('mt::mdcode2run::journal', opts),
  dispose: (opts: { docPath: string }) => invoke('mt::mdcode2run::dispose', opts),
  stopJob: (opts: { docPath: string; jobId: string }) =>
    invoke('mt::mdcode2run::job-stop', opts),
  // ── P1 教学接线：教师录制 trace 定序，学生执行记录给事实（两源绝不混）──
  setTeacherTrace: (opts: Md2rSetTeacherTraceOpts) =>
    invoke('mt::mdcode2run::set-teacher-trace', opts),
  traceState: (opts: Md2rTraceStateOpts) => invoke('mt::mdcode2run::trace-state', opts),
  steps: (opts: Md2rStepsOpts) => invoke('mt::mdcode2run::steps', opts),
  guard: (opts: Md2rGuardOpts) => invoke('mt::mdcode2run::guard', opts),
  fillTodos: (opts: Md2rFillTodosOpts) => invoke('mt::mdcode2run::fill-todos', opts),
  labReport: (opts: Md2rLabReportOpts) => invoke('mt::mdcode2run::lab-report', opts),
  // ── 引擎层配置（设置面板读写 ~/.wenlan/mdcode2run.json）──
  getEngineConfig: () => invoke('mt::mdcode2run::get-engine-config'),
  setEngineConfig: (patch: Md2rEngineConfigPatch) =>
    invoke('mt::mdcode2run::set-engine-config', patch),
  reloadEngineConfig: () => invoke('mt::mdcode2run::reload-engine-config'),
  // 预拉取 Maven 依赖组（备课阶段下载 jar）；Maven 输出经 onEvent 推送。
  prefetchMaven: () => invoke('mt::mdcode2run::prefetch-maven'),
  onEvent: (listener: (event: Md2rEvent) => void): (() => void) =>
    ipcWrapper.on('mt::mdcode2run::event', (_event, payload) => listener(payload))
}

// 教学客户端身份：token 只在 main，renderer 经 request 代理发请求。
const authAPI = {
  request: (opts: AuthRequestOptions) => invoke('auth::request', opts),
  login: (params: AuthLoginParams) => invoke('auth::login', params),
  sendSmsCode: (params: AuthSmsSendParams) => invoke('auth::send-sms-code', params),
  verifyCaptcha: (params: CaptchaVerifyParams): Promise<CaptchaVerifyResult> =>
    invoke('auth::verify-captcha', params),
  smsLogin: (params: AuthSmsLoginParams) => invoke('auth::sms-login', params),
  smsRegister: (params: AuthSmsRegisterParams) => invoke('auth::sms-register', params),
  resetPassword: (params: AuthResetPasswordParams) => invoke('auth::reset-password', params),
  logout: () => invoke('auth::logout'),
  refreshProfile: (): Promise<AuthActionResult> => invoke('auth::refresh-profile'),
  getState: () => invoke('auth::get-state'),
  listTenants: (): Promise<TenantInfo[]> => invoke('auth::list-tenants'),
  listProfiles: (): Promise<AuthProfileView[]> => invoke('auth::list-profiles'),
  switchProfile: (key: string) => invoke('auth::switch-profile', key),
  removeProfile: (key: string): Promise<void> => invoke('auth::remove-profile', key),
  // 机房启动壳专用（命令面板 teaching.openWindow）；日常教学走侧栏教学 tab。
  openTeaching: (): Promise<void> => invoke('auth::open-teaching-window'),
  onStateChanged: (listener: (state: AuthState) => void): (() => void) => {
    const sub = (_e: IpcRendererEvent, state: AuthState): void => listener(state)
    ipcRenderer.on('auth::state-changed', sub)
    return () => ipcRenderer.removeListener('auth::state-changed', sub)
  }
}

type WsMessage = { type: string; content: Record<string, unknown> }
type WsStatus = { connected: boolean; sessionId: number | null }

// 课堂 ws：renderer 只发语义动作，token 与连接句柄留在 main。
const teachingSocketAPI = {
  join: (releaseId: number) => invoke('teaching::ws-join', releaseId),
  host: (releaseId: number) => invoke('teaching::ws-host', releaseId),
  autoHost: (): Promise<TeachingAutoResult> => invoke('teaching::ws-auto'),
  page: (page: number): Promise<void> => invoke('teaching::ws-page', page),
  follow: (locked: boolean): Promise<void> => invoke('teaching::ws-follow', locked),
  end: (sessionId: number | null): Promise<void> => invoke('teaching::ws-end', sessionId),
  leave: (): Promise<void> => invoke('teaching::ws-leave'),
  raceQuestions: (): Promise<{ ok: boolean; error?: string }> =>
    invoke('teaching::ws-race-questions'),
  raceOpen: (questionId: number, limitSec: number): Promise<{ ok: boolean; error?: string }> =>
    invoke('teaching::ws-race-open', questionId, limitSec),
  raceClose: (openId: number): Promise<void> => invoke('teaching::ws-race-close', openId),
  raceVoid: (openId: number): Promise<void> => invoke('teaching::ws-race-void', openId),
  raceAnswer: (openId: number, choice: number): Promise<void> =>
    invoke('teaching::ws-race-answer', openId, choice),
  onMessage: (listener: (message: WsMessage) => void): (() => void) => {
    const sub = (_e: IpcRendererEvent, message: WsMessage): void => listener(message)
    ipcRenderer.on('teaching::ws-message', sub)
    return () => ipcRenderer.removeListener('teaching::ws-message', sub)
  },
  onStatus: (listener: (status: WsStatus) => void): (() => void) => {
    const sub = (_e: IpcRendererEvent, status: WsStatus): void => listener(status)
    ipcRenderer.on('teaching::ws-status', sub)
    return () => ipcRenderer.removeListener('teaching::ws-status', sub)
  }
}

// 课程工作区：根目录位置与目录选择都在 main（偏好 + 原生对话框）。
const teachingWorkspaceAPI = {
  getProjectsRoot: (): Promise<string> => invoke('teaching::get-projects-root'),
  openProjectsRoot: (options?: { activateTab?: boolean }): Promise<string> =>
    invoke('teaching::open-projects-root', options),
  chooseProjectsRoot: (): Promise<string | null> => invoke('teaching::choose-projects-root'),
  // E4 实验副本：落盘（同 releaseId 保留本地回填成果）/ 回填写回（sidecar 校验）。
  labCopyPut: (opts: {
    courseKey: string
    fileName: string
    content: string
    releaseId: number
    force?: boolean
    confirmOverwrite?: boolean
  }): Promise<{ docPath: string; kept: boolean; conflict: boolean }> =>
    invoke('teaching::lab-copy-put', opts),
  labDocWrite: (opts: { docPath: string; content: string }): Promise<boolean> =>
    invoke('teaching::lab-doc-write', opts)
}

try {
  contextBridge.exposeInMainWorld('electron', electronAPI)
  contextBridge.exposeInMainWorld('process', processShim)
  contextBridge.exposeInMainWorld('rgPath', bootInfo?.paths?.ripgrepBinary || '')
  contextBridge.exposeInMainWorld('fileUtils', fileUtilsAPI)
  contextBridge.exposeInMainWorld('path', pathAPI)
  contextBridge.exposeInMainWorld('commandExists', commandAPI)
  contextBridge.exposeInMainWorld('i18nUtils', i18nAPI)
  contextBridge.exposeInMainWorld('ripgrep', ripgrepAPI)
  contextBridge.exposeInMainWorld('uploader', uploaderAPI)
  contextBridge.exposeInMainWorld('fonts', fontsAPI)
  contextBridge.exposeInMainWorld('diagram', diagramAPI)
  contextBridge.exposeInMainWorld('md2slides', md2slidesAPI)
  contextBridge.exposeInMainWorld('mdcode2run', mdcode2runAPI)
  contextBridge.exposeInMainWorld('auth', authAPI)
  contextBridge.exposeInMainWorld('project', projectAPI)
  contextBridge.exposeInMainWorld('teachingSocket', teachingSocketAPI)
  contextBridge.exposeInMainWorld('teachingWorkspace', teachingWorkspaceAPI)
} catch (error) {
  console.error(error)
}
