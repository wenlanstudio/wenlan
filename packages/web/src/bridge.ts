/**
 * 浏览器版桥接：桌面版通过 preload 暴露 window.electron / fileUtils / path 等对象，
 * 浏览器版在这里提供同形实现。共享的渲染层源码不用改动。
 *
 * 文档读写遵守 ADR-29 ⑩ 的三个操作；运行代码、原生窗口、文件对话框在这里明确不可用。
 */
import {
  createDocument, createFolder as createCloudFolder, deleteDocument, idFromVirtualPath, listDocuments,
  moveDocument, openDocument, saveDocument, virtualPath, webPath, type DocumentContent, type DocumentInfo,
} from './documents'
import { hostNotify, hostRequest, initHost, isEmbedded, onHostCommand } from './host'
// 浏览器版界面语言固定中文：渲染层只内置 en，其它语言包经 i18nUtils 现取
import zhCN from '../../desktop/static/locales/zh-CN.json'

initHost()

/** 浏览器本地出片后的下载出口（图片型 PPTX 走这里，不经服务器） */
function downloadBlob(blob: Blob, filename: string): void {
  const url = URL.createObjectURL(blob)
  const link = document.createElement('a')
  link.href = url
  link.download = filename
  link.click()
  window.setTimeout(() => URL.revokeObjectURL(url), 10000)
}

/**
 * 设置浮层必须懒加载：它会连带加载渲染层源码，而渲染层模块在 import 期就要读
 * window.electron / window.path——那些全局由本文件末尾装上，静态 import 会抢在前面。
 */
const openPreferences = async (): Promise<void> => {
  const { openPreferences: open } = await import('./preferences')
  await open()
}
const closePreferences = async (): Promise<void> => {
  const { closePreferences: close } = await import('./preferences')
  close()
}

/**
 * 偏好持久化：桌面版写 preferences.json，浏览器版写 localStorage。
 * 渲染层每次改设置都会发 mt::set-user-preference，这里合并进去；启动与设置页打开时回放。
 */
const PREFERENCE_STORAGE_KEY = 'wenlan-web:preferences'
const readStoredPreferences = (): Record<string, unknown> => {
  try {
    const raw = window.localStorage.getItem(PREFERENCE_STORAGE_KEY)
    const parsed = raw ? JSON.parse(raw) : null
    return parsed && typeof parsed === 'object' ? parsed as Record<string, unknown> : {}
  } catch {
    return {}
  }
}
const writeStoredPreferences = (patch: Record<string, unknown>): void => {
  try {
    window.localStorage.setItem(
      PREFERENCE_STORAGE_KEY,
      JSON.stringify({ ...readStoredPreferences(), ...patch })
    )
  } catch { /* 存不了（隐私模式等）就只在本次会话内生效 */ }
}

/** 文枢网页发来的命令：手动保存、改标题（标题由文枢网页持有，保存时一并提交） */
onHostCommand((command, payload) => {
  if (command === 'save') {
    void requestManualSave()
    return
  }
  if (command === 'title') {
    const title = (payload as { title?: unknown } | undefined)?.title
    if (typeof title === 'string') currentTitle = title
  }
})


type Listener = (...args: unknown[]) => void
const listeners = new Map<string, Set<Listener>>()

const emit = (channel: string, ...args: unknown[]): void => {
  for (const fn of listeners.get(channel) ?? []) fn(...args)
}

const on = (channel: string, fn: Listener) => {
  if (!listeners.has(channel)) listeners.set(channel, new Set())
  listeners.get(channel)!.add(fn)
  return () => listeners.get(channel)?.delete(fn)
}

/** 渲染层「先 send 再挂监听」的通道：延到下一个宏任务再应答，监听才收得到 */
const respondLater = (fn: () => void): void => {
  setTimeout(fn, 0)
}

const notAvailable = (feature: string) => async () => {
  throw new Error(`${feature} 在浏览器版不可用，请使用本地版文览`)
}

const fallback = <T extends object>(impl: T): T => new Proxy(impl, {
  get(target, prop) {
    if (prop in target) return Reflect.get(target, prop)
    return async () => undefined
  },
}) as T

let currentId: string | null = null
let currentTitle = '欢迎使用文览'
let currentContent: string | null = null
let liveMarkdown: string | null = null
let currentTabId: string | null = null
let lastAutoSaved: string | null = null
let autoSaveTimer: ReturnType<typeof setTimeout> | null = null
let flushWaiter: ((markdown: string | null) => void) | null = null

/**
 * 账号态（ADR-29 ⑤）：文览页面只显示脱敏身份，登录凭证始终在文枢网页。
 * 状态由父页面经 `auth` 操作下发，退出由父页面执行。
 */
interface WebAuthState {
  loggedIn: boolean
  tenantId: string | null
  user: { id?: number, username?: string, nickname?: string, avatar?: string } | null
  roles: string[]
}
const loggedOutState = (): WebAuthState => ({ loggedIn: false, tenantId: null, user: null, roles: [] })
let authState: WebAuthState = loggedOutState()
const authListeners = new Set<(state: WebAuthState) => void>()
interface WebTenantInfo {
  id: number
  name: string
}
const setAuthState = (next: WebAuthState): void => {
  authState = next
  for (const listener of authListeners) listener(next)
}

/** 云文档面板的数据源：渲染层侧栏「云文档」tab 只认这个接口，不碰本地文件树 */
interface CloudDocInfo {
  id: string
  title: string
  parentId: string
  sort: number
  isDir: boolean
  updatedAt?: string
}
const toCloudInfo = (node: DocumentInfo): CloudDocInfo => ({
  id: String(node.id),
  title: node.title,
  parentId: String(node.parentId ?? '0'),
  sort: node.sort ?? 0,
  isDir: Boolean(node.isDir),
  updatedAt: node.updatedAt,
})
const cloudListeners = new Set<() => void>()
const notifyCloud = (): void => {
  for (const listener of cloudListeners) listener()
}

/**
 * 让渲染层 flush 编辑器并等它回传最新正文。
 *
 * 渲染层的缓冲状态是 1 秒防抖的（store/bufferedState），导出与手动保存都不能等它：
 * 走与桌面版「保存」菜单同一条路（mt::editor-ask-file-save → mt::response-file-save）。
 */
function flushEditor(timeoutMs = 3000): Promise<string | null> {
  return new Promise(resolve => {
    flushWaiter = resolve
    emit('mt::editor-ask-file-save', null)
    setTimeout(() => {
      if (flushWaiter === resolve) {
        flushWaiter = null
        resolve(null)
      }
    }, timeoutMs)
  })
}

async function ensureDocument(): Promise<string> {
  if (currentId) return currentId
  // 目录不是文档：回落时只能在文档里挑
  const docs = (await listDocuments()).filter(doc => !doc.isDir)
  if (docs.length) {
    currentId = docs[0].id
    currentTitle = docs[0].title
  } else {
    const doc = await createDocument()
    currentId = doc.id
    currentTitle = doc.title
  }
  return currentId
}

const saveStatus = (state: 'saving' | 'saved' | 'error', detail = ''): void => {
  window.dispatchEvent(new CustomEvent('wenlan-web-save-status', { detail: { state, detail } }))
  // 嵌入时由文枢网页显示保存状态（文览页面不持有文枢登录凭证，状态经页面消息回传）
  hostNotify('save-status', { state, detail })
}

/** 保存渲染层发来的脏标签页；自动保存由渲染层自己的 autoSave 定时器触发 */
async function handleSaveTabs(files: Array<{ id: string, filename?: string, pathname?: string, markdown: string }>): Promise<void> {
  for (const file of files) {
    currentTabId = file.id
    const id = idFromVirtualPath(file.pathname || '') || await ensureDocument()
    saveStatus('saving')
    try {
      // 标题由文枢网页持有（ADR-29 ⑩：只保存标题与正文），不用标签页文件名——
      // 标签页名是「标题.md」，拿它当标题会把文枢网页改过的标题覆盖回去
      await saveDocument(id, { title: currentTitle, content: file.markdown })
      currentId = id
      currentContent = file.markdown
      lastAutoSaved = file.markdown
      // 首次保存后给标签页绑定文档路径，渲染层自己的自动保存才有目标
      if (!file.pathname) {
        emit('mt::set-pathname', null, {
          id: file.id,
          pathname: virtualPath(id),
          filename: file.filename || currentTitle,
        })
      }
      emit('mt::tab-saved', file.id)
      saveStatus('saved', new Date().toLocaleTimeString())
      if (flushWaiter) {
        const waiter = flushWaiter
        flushWaiter = null
        waiter(file.markdown)
      }
    } catch (error) {
      emit('mt::tab-save-failure', file.id, String(error))
      saveStatus('error', String(error))
    }
  }
}

/**
 * 落库当前文档并等回执。失败或超时返回 false：切换/删除前必须先保存成功，
 * 否则未保存的改动会随标签页关闭丢失。
 */
async function saveCurrentDocument(): Promise<boolean> {
  if (!currentId) return true
  const saved = await flushEditor(10000)
  return saved !== null
}

/**
 * 在同一个编辑器里换一篇文档（浏览器版单文档，不 stacking 标签页）：
 * 先落库当前文档 → 关掉当前标签页 → 带虚拟路径打开新文档。
 */
async function switchDocument(id: string, preloaded?: DocumentContent): Promise<void> {
  if (id === currentId) return
  if (!(await saveCurrentDocument())) {
    throw new Error('当前文档保存失败，已取消切换')
  }
  emit('mt::editor-close-tab', null)
  const doc = preloaded ?? await openDocument(id)
  if (autoSaveTimer) {
    clearTimeout(autoSaveTimer)
    autoSaveTimer = null
  }
  currentId = id
  currentTitle = doc.title
  currentContent = doc.content
  liveMarkdown = doc.content
  lastAutoSaved = doc.content
  currentTabId = null
  emit('mt::open-new-tab', null, {
    markdown: doc.content,
    filename: `${doc.title}.md`,
    pathname: virtualPath(id),
    lineEnding: 'lf',
  }, {}, true)
  notifyCloud()
}

/** 渲染层「云文档」tab 的数据源：列出 / 打开 / 新建 / 新建目录 / 改标题 / 移动 / 删除 */
const cloudDocs = {
  async list(): Promise<CloudDocInfo[]> {
    const nodes = await listDocuments()
    return nodes.map(toCloudInfo)
  },
  async open(id: string): Promise<void> {
    await switchDocument(id)
  },
  async create(parentId?: string): Promise<CloudDocInfo> {
    const doc = await createDocument(parentId)
    const id = String(doc.id)
    await switchDocument(id, doc)
    return toCloudInfo(doc)
  },
  async createFolder(name: string, parentId?: string): Promise<CloudDocInfo> {
    const folder = await createCloudFolder(name, parentId)
    notifyCloud()
    return toCloudInfo(folder)
  },
  async rename(id: string, title: string): Promise<void> {
    const next = title.trim()
    if (!next) throw new Error('标题不能为空')
    if (id === currentId) {
      // 先落库：mt::set-pathname 会把标签页标成已保存，此刻必须真的已保存
      if (!(await saveCurrentDocument())) throw new Error('当前文档保存失败，标题未修改')
      await saveDocument(id, { title: next })
      currentTitle = next
      if (currentTabId) {
        emit('mt::set-pathname', null, { id: currentTabId, pathname: virtualPath(id), filename: `${next}.md` })
      }
    } else {
      // 目录改名也走这里：只提交标题，不带正文
      await saveDocument(id, { title: next })
    }
    notifyCloud()
  },
  async move(id: string, parentId: string, sort?: number): Promise<void> {
    await moveDocument(id, parentId, sort)
    notifyCloud()
  },
  async remove(id: string): Promise<void> {
    if (id === currentId && !(await saveCurrentDocument())) {
      throw new Error('当前文档保存失败，已取消删除')
    }
    await deleteDocument(id)
    if (id === currentId) {
      emit('mt::editor-close-tab', null)
      if (autoSaveTimer) {
        clearTimeout(autoSaveTimer)
        autoSaveTimer = null
      }
      currentId = null
      currentTitle = ''
      currentContent = null
      liveMarkdown = null
      lastAutoSaved = null
      currentTabId = null
      // 删掉当前文档后回落到第一篇文档（目录不算），一篇都没有就新建
      const docs = (await listDocuments()).filter(doc => !doc.isDir)
      if (docs.length) {
        await switchDocument(String(docs[0].id))
      } else {
        const doc = await createDocument()
        await switchDocument(String(doc.id), doc)
      }
    }
    notifyCloud()
  },
  currentId: (): string | null => currentId,
  onChange: (listener: () => void): (() => void) => {
    cloudListeners.add(listener)
    return () => cloudListeners.delete(listener)
  },
}

const ipcRenderer = fallback({
  on,
  once(channel: string, fn: Listener) {
    const off = on(channel, (...args) => { off(); fn(...args) })
    return off
  },
  off(channel: string, fn: Listener) { listeners.get(channel)?.delete(fn) },
  removeListener(channel: string, fn: Listener) { listeners.get(channel)?.delete(fn) },
  removeAllListeners(channel: string) { listeners.delete(channel) },
  send(channel: string, ...args: unknown[]) {
    switch (channel) {
      case 'mt::save-tabs':
      case 'mt::save-and-close-tabs':
        void handleSaveTabs(args[0] as Array<{ id: string, filename?: string, pathname?: string, markdown: string }>)
        break
      case 'mt::response-file-save':
        void handleSaveTabs([{
          id: String(args[0]),
          filename: String(args[1] ?? ''),
          pathname: args[2] as string | undefined,
          markdown: String(args[3] ?? ''),
        }])
        break
      case 'mt::get-current-language':
        // 这三个是「请求 → 应答」通道：渲染层先 send 再注册监听，
        // 桌面版由主进程异步回，桥接必须同样异步应答，否则监听还没挂上就丢了。
        respondLater(() => emit('mt::current-language', null, 'zh-CN'))
        break
      case 'mt::ask-for-user-preference':
        // 浏览器版固定走极客布局：本来就没有菜单栏，直接复用本地极客模式
        // （标题栏透明、两栏通顶、侧栏顶部不再被标题栏压住），不再另做一套裁剪。
        // 语言只有中文、自动保存由桥接自己兜底、标题栏样式沿用外壳的 custom。
        respondLater(() => emit('mt::user-preference', null, {
          ...readStoredPreferences(),
          autoSave: true,
          language: 'zh-CN',
          interfaceMode: 'geek',
          titleBarStyle: 'custom'
        }))
        break
      case 'mt::set-user-preference':
        writeStoredPreferences((args[0] ?? {}) as Record<string, unknown>)
        break
      case 'mt::open-setting-window':
        // 桌面版开独立设置窗；浏览器版开同页浮层（编辑器不卸载）
        void openPreferences()
        break
      case 'mt::ask-for-user-data':
        respondLater(() => emit('mt::user-data', null, {}))
        break
      case 'mt::window-initialized':
        break
      default:
        break
    }
  },
  sendSync(channel: string) {
    if (channel === 'mt::boot-info') return { paths: {}, env: {} }
    return undefined
  },
  invoke: async (channel: string, ...args: unknown[]) => {
    if (channel === 'update-buffer-state') {
      // 渲染层每次编辑后都会同步一次缓冲状态；网页版据此实现自动保存与手动保存
      const snapshot = args[0] as { currentFileId?: string, tabs?: Array<{ id: string, markdown?: string }> }
      const tab = snapshot?.tabs?.find(t => t.id === snapshot.currentFileId)
      if (tab?.markdown != null) {
        const changed = tab.markdown !== liveMarkdown
        liveMarkdown = tab.markdown
        currentTabId = tab.id
        if (changed && currentId) {
          if (autoSaveTimer) clearTimeout(autoSaveTimer)
          autoSaveTimer = setTimeout(() => {
            void (async () => {
              if (liveMarkdown == null || liveMarkdown === lastAutoSaved || !currentId) return
              saveStatus('saving')
              try {
                await saveDocument(currentId, { title: currentTitle, content: liveMarkdown })
                lastAutoSaved = liveMarkdown
                currentContent = liveMarkdown
                if (currentTabId) emit('mt::tab-saved', currentTabId)
                saveStatus('saved', new Date().toLocaleTimeString())
              } catch (error) {
                saveStatus('error', String(error))
              }
            })()
          }, 600)
        }
      }
      return true
    }
    if (channel === 'mt::list-documents') return listDocuments()
    if (channel === 'mt::open-document') return openDocument(String(args[0]))
    if (channel === 'mt::save-document') return saveDocument(String(args[0]), args[1] as object)
    return undefined
  },
})

const fileUtils = fallback({
  MARKDOWN_INCLUSIONS: ['.md', '.markdown'],
  CODE_FILE_EXTENSIONS: ['.js', '.ts', '.py', 'java', '.sql'],
  async readFile(pathname: string) {
    const id = idFromVirtualPath(pathname)
    if (!id) throw new Error(`浏览器版只读写文枢文档：${pathname}`)
    const doc = await openDocument(id)
    currentId = id
    currentContent = doc.content
    return doc.content
  },
  async writeFile(pathname: string, content: string) {
    const id = idFromVirtualPath(pathname) || await ensureDocument()
    await saveDocument(id, { content })
    currentContent = content
    saveStatus('saved', new Date().toLocaleTimeString())
  },
  async outputFile(pathname: string, content: string) {
    return this.writeFile(pathname, content)
  },
  async pathExists(pathname: string) {
    return Boolean(idFromVirtualPath(pathname)) || pathname.startsWith('/documents/')
  },
  async isFile(pathname: string) { return Boolean(idFromVirtualPath(pathname)) },
  async isDirectory(pathname: string) { return pathname === '/documents' },
  isSamePathSync(a: string, b: string) { return a === b },
  hasMarkdownExtension(pathname: string) { return /\.md$/.test(pathname) },
  hasCodeFileExtension(pathname: string) { return /\.[a-z]+$/i.test(pathname) },
  isImageFile(pathname: string) { return /\.(png|jpe?g|gif|svg|webp)$/i.test(pathname) },
  isExecutable: async () => false,
  async readdir() { return (await listDocuments()).filter(d => !d.isDir).map(d => virtualPath(d.id)) },
  async stat() { return { isFile: () => true, isDirectory: () => false, size: currentContent?.length ?? 0 } },
  async ensureDir() {},
  async emptyDir() {},
  async copy() {},
  async copyWithContentHash() { return '' },
  async move() {},
  async unlink() {},
})

const electron = fallback({
  ipcRenderer,
  paths: { userDataPath: '/web-user', ripgrepBinary: '' },
  process: {
    platform: 'browser',
    arch: 'x64',
    env: { NODE_ENV: 'development', MARKTEXT_VERSION_STRING: 'v1.6.1-web' },
    versions: {},
    resourcesPath: '',
    cwd: () => '/',
  },
  isUpdatable: false,
  shell: {
    // 设置页里的「了解更多」链接：浏览器版开新标签页，只放行 http(s)
    openExternal: async (url: string) => {
      if (/^https?:\/\//i.test(String(url))) window.open(String(url), '_blank', 'noopener,noreferrer')
    },
    showItemInFolder: notAvailable('打开文件位置'),
    openPath: notAvailable('打开本地文件'),
  },
  clipboard: {
    writeText: async (text: string) => { await navigator.clipboard.writeText(text) },
    readText: async () => navigator.clipboard.readText(),
    writeImage: notAvailable('写图片到剪贴板'),
  },
  windowControl: {
    minimize: notAvailable('窗口控制'),
    maximize: notAvailable('窗口控制'),
    // 设置浮层沿用桌面版设置窗的标题栏：它的关闭按钮就是「回到编辑器」
    close: async () => { closePreferences() },
    toggleFullScreen: notAvailable('窗口控制'),
  },
  dialog: {
    showSave: notAvailable('本地文件对话框'),
    showOpen: notAvailable('本地文件对话框'),
  },
  webFrame: { setZoomFactor() {}, setZoomLevel() {} },
  webUtils: { getPathForFile: () => '' },
  fetchLinkHtml: notAvailable('抓取网页'),
  md2slides: {
    server: async ({ action }: { action: string }) => {
      if (action === 'start') return { ok: true, origin: window.location.origin }
      return { ok: true }
    },
    // 图片型：浏览器本地出片，不碰服务器。可编辑型：把浏览器算好的 IR + media 交给
    // 文枢网页代调后端，后端只调 Python sidecar；教师角色由服务端硬校验。
    exportPptx: async (request: {
      kind: 'image' | 'editable'
      out: string
      images?: string[]
      imagesDir?: string
      pages?: number
      ir?: unknown
      media?: Array<{ name: string, dataUrl: string }>
      mediaDir?: string
      issues?: string[]
    }): Promise<{ ok: true, pages?: number, warnings?: string[] } | { ok: false, error: string }> => {
      const filename = String(request.out || '').split(/[\\/]/).pop() || '文档.pptx'
      try {
        if (request.kind === 'image') {
          const urls = request.images ?? []
          if (!urls.length) return { ok: false, error: '没有可导出的页（deck 渲染失败？）' }
          const { default: PptxGenJS } = await import('pptxgenjs')
          const pptx = new PptxGenJS()
          pptx.defineLayout({ name: 'MD2S_16x9', width: 13.333, height: 7.5 })
          pptx.layout = 'MD2S_16x9'
          for (const url of urls) {
            const b64 = String(url).split(',')[1] || ''
            const slide = pptx.addSlide()
            slide.addImage({ data: `image/png;base64,${b64}`, x: 0, y: 0, w: 13.333, h: 7.5 })
          }
          const blob = await pptx.write({ outputType: 'blob' } as never) as unknown as Blob
          downloadBlob(blob, filename)
          return { ok: true, pages: urls.length }
        }
        if (request.issues?.length) {
          return { ok: false, error: `导出前内容校验未通过：\n  ${request.issues.slice(0, 5).join('\n  ')}` }
        }
        if (!request.ir) return { ok: false, error: '缺少 IR（取数阶段失败？）' }
        if (!isEmbedded()) return { ok: false, error: '可编辑导出需从文枢网页登录进入文览 web' }
        await hostRequest('export-editable', {
          ir: request.ir,
          media: request.media,
          issues: request.issues,
          filename
        })
        return { ok: true, warnings: [] }
      } catch (error) {
        return { ok: false, error: error instanceof Error ? error.message : String(error) }
      }
    },
  },
  mdcode2run: fallback({
    onEvent: () => () => {},
    parse: async () => ({ blocks: [] }),
    run: notAvailable('运行代码'),
    runDocument: notAvailable('运行代码'),
    stopJob: async () => undefined,
    resetSession: async () => undefined,
  }),
  // 浏览器版不接 AI：AI 依赖主进程与本机 agent，渲染层启动时会问一次能力，
  // 必须给「不可用」而不是空对象（空对象会让 capabilities 不是函数、启动直接崩）。
  ai: fallback({
    capabilities: async () => ({ chatAvailable: false }),
    detectAgents: async () => [],
    hasApiKey: async () => false,
    getProvider: async () => ({ enabled: false })
  }),
  // 账号栏显示文枢登录用户；凭证与退出动作都在文枢网页（ADR-29 ⑤）
  auth: fallback({
    getState: async () => {
      if (isEmbedded()) {
        try {
          setAuthState(await hostRequest<WebAuthState>('auth'))
        } catch { /* 父页面尚未就绪：先按未登录显示，账号栏会在 onStateChanged 时更新 */ }
      }
      return authState
    },
    onStateChanged: (listener: (state: WebAuthState) => void) => {
      authListeners.add(listener)
      return () => authListeners.delete(listener)
    },
    request: async (req: { url: string, method?: string, data?: unknown, params?: Record<string, unknown> }) => {
      // 账户自助接口与教学只读查询（课程/讲义/发布物列表、讲义正文）都由文枢网页代发——
      // 凭证在父页面，白名单在 EditorView.vue。返回形状与桌面版一致：{ ok, data?, error? }。
      if (!isEmbedded()) return { ok: false, error: '请在文枢网页使用此功能' }
      try {
        return { ok: true, data: await hostRequest('auth-request', req) }
      } catch (error) {
        return { ok: false, error: error instanceof Error ? error.message : String(error) }
      }
    },
    // 浏览器版不持有文枢凭证：学校目录由父页面代查（host op），不再返回空数组。
    listTenants: async (): Promise<WebTenantInfo[]> => {
      if (!isEmbedded()) return []
      try {
        return await hostRequest<WebTenantInfo[]>('list-tenants')
      } catch {
        return []
      }
    },
    login: async () => ({ code: 1 }),
    // 短信登录/注册/找回在网页版由文枢网页承载，文览 iframe 不直接调用。
    // 账户页的绑定/换绑验证码（scene 22/23）是例外：经文枢网页代发（auth op 同源）。
    sendSmsCode: async (args?: { mobile?: string, scene?: number }) => {
      if (!isEmbedded()) return { ok: false, error: '请在文枢网页完成登录' }
      try {
        await hostRequest('send-sms', { mobile: args?.mobile, scene: args?.scene })
        return { ok: true }
      } catch (error) {
        return { ok: false, error: error instanceof Error ? error.message : String(error) }
      }
    },
    // 绑定/换绑成功后账户页刷新资料镜像（桌面版由 main 实现；web 版重拉 auth op）。
    refreshProfile: async () => {
      if (!isEmbedded()) return
      try {
        setAuthState(await hostRequest<WebAuthState>('auth'))
      } catch { /* 父页面尚未就绪：保持现态，账号栏会在下次 onStateChanged 更新 */ }
    },
    // 滑块校验同属登录流程，由文枢网页承载；给明确的不可用结果而非 undefined。
    verifyCaptcha: async () => ({ ok: false, error: '请在文枢网页完成登录' }),
    smsLogin: async () => ({ ok: false, error: '请在文枢网页完成登录' }),
    smsRegister: async () => ({ ok: false, error: '请在文枢网页完成注册' }),
    resetPassword: async () => ({ ok: false, error: '请在文枢网页找回密码' }),
    logout: async () => {
      try {
        if (isEmbedded()) await hostRequest('logout')
      } catch { /* 父页面已清凭证 */ }
      setAuthState(loggedOutState())
      return { code: 0 }
    },
    openTeaching: async () => undefined,
  }),
  project: fallback({}),
  teachingWorkspace: fallback({}),
  diagram: fallback({
    // 浏览器版没有主进程：本机渲染器一律不可用，图表走各自的兜底
    // （Graphviz → viz WASM；PlantUML → 公有服务），状态行如实显示。
    detect: async() => ({
      graphviz: { dot: '' },
      plantuml: { ok: false, jar: '', java: '', javaMajor: 0, error: '' }
    })
  }),
})

const globals: Record<string, unknown> = {
  electron,
  process: electron.process,
  fileUtils,
  path: webPath,
  cloudDocs,
  i18nUtils: {
    loadTranslations: async (locale: string) =>
      (locale === 'zh-CN' ? zhCN : {}) as Record<string, unknown>,
  },
  fonts: { list: async () => [] as string[] },
  commandExists: { exists: async () => false },
  ripgrep: {
    start: async () => undefined,
    cancel() {},
    onMatch: () => () => {},
    onProgress: () => () => {},
    onDone: () => () => {},
    onError: () => () => {},
    onCancelled: () => () => {},
  },
  uploader: { uploadImage: notAvailable('本地图片上传') },
  rgPath: '',
  md2slides: electron.md2slides,
  mdcode2run: electron.mdcode2run,
  auth: electron.auth,
  project: electron.project,
  teachingWorkspace: electron.teachingWorkspace,
  diagram: electron.diagram,
}

for (const [name, value] of Object.entries(globals)) {
  Object.defineProperty(window, name, { value, configurable: true, writable: true })
}

/**
 * 供网页版外壳使用：手动保存走渲染层自己的保存动作。
 *
 * 渲染层的缓冲状态是 1 秒防抖的（store/bufferedState），手动保存不能等它——
 * 让渲染层 flush 编辑器后回传最新正文，与桌面版「保存」菜单同一条路（mt::response-file-save）。
 */
export async function requestManualSave(): Promise<void> {
  await ensureDocument()
  emit('mt::editor-ask-file-save', null)
}

/** 启动时把文档内容交给渲染层：走它已有的 bootstrap-editor 通道 */
export async function bootstrapDocument(requestedId?: string | null): Promise<void> {
  const id = requestedId || await ensureDocument()
  const doc = await openDocument(id)
  currentId = id
  currentTitle = doc.title
  currentContent = doc.content
  liveMarkdown = doc.content
  lastAutoSaved = doc.content
  emit('mt::bootstrap-editor', null, {
    addBlankTab: false,
    markdownList: [],
    lineEnding: 'lf',
    sideBarVisibility: true,
    sourceCodeModeEnabled: false,
  })
  // 带 pathname 打开，渲染层自己的自动保存才会启动（ADR-29 ⑩）
  emit('mt::open-new-tab', null, {
    markdown: doc.content,
    filename: `${doc.title}.md`,
    pathname: virtualPath(id),
    lineEnding: 'lf',
  }, {}, true)
  // 浏览器版没有本地文件树：左栏默认停在「云文档」
  emit('mt::set-view-layout', null, { sidebarTab: 'cloud', showSideBar: true })
  notifyCloud()
}

export { emit }
