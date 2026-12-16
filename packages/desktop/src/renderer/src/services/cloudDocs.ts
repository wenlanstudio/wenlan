/**
 * 本地版「云文档」服务（cloud-docs-local §4.1）：把 web 版 bridge.ts 的
 * CloudDocsAPI 九方法移植到桌面凭证通道（window.auth.request，token 留 main、
 * 401 自动刷新），主进程与 preload 零改动。
 *
 * 不是 Pinia store：cloudTree.vue 只认 window.cloudDocs，本模块在 main.ts
 * createApp 之前注入（cloudTree 在 setup 期一次性捕获，注入晚了就永久拿不到）。
 * editor / auth / preferences store 都在方法体内懒取——与 store/editor 相互
 * import 只发生在函数层，ESM 循环在运行期解析，无初始化顺序问题。
 *
 * 保存语义（cloud-docs-local §4.1）：只提交 { id, content }，永不提交 title——
 * 标题变更唯一入口是 rename，规避「标签页文件名回写覆盖服务端标题」整类坑。
 */
import { useEditorStore } from '@/store/editor'
import { useAuthStore } from '@/store/auth'
import { usePreferencesStore } from '@/store/preferences'
import type { IFileState } from '@shared/types/files'
import type { AuthRequestOptions } from '@shared/types/auth'

/** 服务端 DocumentRespVO（wenshu DocumentController，省略正文） */
interface CloudNodeVo {
  id: number
  parentId?: number | null
  sort?: number | null
  isDir?: boolean | null
  title: string
  createTime?: string
  updateTime?: string
}

/** 服务端 DocumentDetailRespVO（get/create 返回，带正文） */
interface CloudDetailVo extends CloudNodeVo {
  content?: string | null
}

const toInfo = (node: CloudNodeVo): CloudDocInfo => ({
  id: String(node.id),
  title: node.title,
  parentId: node.parentId == null ? '0' : String(node.parentId),
  sort: node.sort ?? 0,
  isDir: Boolean(node.isDir),
  updatedAt: node.updateTime
})

/** 统一走 auth::request：res.ok 判定，失败抛 Error（cloudTree 会显示 error 文案） */
async function api<T>(url: string, opts: {
  method?: AuthRequestOptions['method']
  data?: unknown
  params?: AuthRequestOptions['params']
} = {}): Promise<T> {
  const res = await window.auth.request<T>({ url, method: opts.method, data: opts.data, params: opts.params })
  if (!res.ok) throw new Error(res.error ?? `HTTP ${res.status}`)
  return res.data
}

/** 云端写操作的前置门：未登录时明确报错，不静默 */
function requireLogin(): void {
  if (!useAuthStore().state.loggedIn) {
    throw new Error('未登录：请先登录再使用云文档')
  }
}

const listeners = new Set<() => void>()
const notify = (): void => {
  for (const listener of listeners) listener()
}

/** 当前云端 tab（单文档模型：至多一个；从 store 现取，永不落陈旧引用） */
function currentCloudTab(): IFileState | undefined {
  return useEditorStore().tabs.find((tab) => tab.cloudId)
}

/**
 * 落库一篇云端 tab：以 fire 时刻的 store 正文为准（调用前先 flushActiveEditor）。
 * 成功 → MARK_TAB_SAVED（脏点清除）；失败 → MARK_TAB_SAVE_FAILURE（横幅报错）。
 */
async function saveTab(tab: IFileState): Promise<boolean> {
  const store = useEditorStore()
  if (tab.isSaved) return true
  const fresh = store.tabs.find((t) => t.id === tab.id)
  if (!fresh?.cloudId) return true // tab 已被关闭：无需保存
  try {
    await api('/document/save', { method: 'PUT', data: { id: Number(fresh.cloudId), content: fresh.markdown } })
    store.MARK_TAB_SAVED(fresh.id)
    return true
  } catch (error) {
    store.MARK_TAB_SAVE_FAILURE(fresh.id, String((error as Error).message ?? error))
    return false
  }
}

/** 手动保存（FILE_SAVE 分流）：flush 编辑器 → 立即落库当前云端 tab */
async function saveNow(): Promise<boolean> {
  const store = useEditorStore()
  store.flushActiveEditor()
  const tab = store.currentFile
  if (!tab?.cloudId) return false
  return saveTab(tab)
}

// ── 自动保存：复用 autoSaveDelay 防抖；云端没有磁盘兜底，恒开、不跟随本地偏好 ──
const pendingTimers = new Map<string, ReturnType<typeof setTimeout>>()
const inFlight = new Set<string>()

function scheduleSave(tabId: string): void {
  const store = useEditorStore()
  const delay = Number(usePreferencesStore().autoSaveDelay) || 8000
  const existing = pendingTimers.get(tabId)
  if (existing) clearTimeout(existing)
  const timer = setTimeout(() => {
    pendingTimers.delete(tabId)
    if (inFlight.has(tabId)) return // 在途保存不叠发；下次内容变化会再排
    const tab = store.tabs.find((t) => t.id === tabId)
    if (!tab?.cloudId || tab.isSaved) return
    inFlight.add(tabId)
    void saveTab(tab).finally(() => inFlight.delete(tabId))
  }, delay)
  pendingTimers.set(tabId, timer)
}

/**
 * 关窗 / 关全部 / 保存全部前把脏云端 tab 落库（cloud-docs-local §4.5）。
 * interactive=true：保存失败逐篇询问「放弃更改」，拒绝则返回 false 中止关闭；
 * false：尽力而为不询问（纯保存场景，磁盘保存不该被云端失败卡住）。
 */
async function flushCloudTabs(interactive: boolean): Promise<boolean> {
  const store = useEditorStore()
  const dirty = store.tabs.filter((tab) => tab.cloudId && !tab.isSaved)
  for (const tab of dirty) {
    if (await saveTab(tab)) continue
    if (!interactive) continue
    // 保存失败：云端 tab 绝不能落入主进程的磁盘保存对话框（cloud-docs-local §4.5）
    const discard = window.confirm(`云文档「${tab.filename}」保存失败。\n\n放弃更改并关闭？`)
    if (!discard) return false
    const fresh = store.tabs.find((t) => t.id === tab.id)
    if (fresh) store.MARK_TAB_SAVED(fresh.id) // 用户裁决丢弃：不再阻塞关闭链
  }
  return true
}

/** 单关云端脏 tab（CLOSE_TAB 分流）：先落库，失败询问丢弃，绝不进磁盘保存链 */
async function closeCloudTab(tab: IFileState): Promise<void> {
  const store = useEditorStore()
  if (await saveTab(tab)) {
    const fresh = store.tabs.find((t) => t.id === tab.id)
    if (fresh) store.FORCE_CLOSE_TAB(fresh)
    return
  }
  const discard = window.confirm(`云文档「${tab.filename}」保存失败。\n\n放弃更改并关闭？`)
  if (!discard) return
  const fresh = store.tabs.find((t) => t.id === tab.id)
  if (fresh) store.FORCE_CLOSE_TAB(fresh)
}

/**
 * 单文档模型切换（照搬 web switchDocument）：flush 当前 → 成功才关旧开新。
 * 宁可不切，也不丢未保存正文。
 */
async function switchTo(id: string, preloaded?: CloudDetailVo): Promise<void> {
  const store = useEditorStore()
  const current = currentCloudTab()
  if (current) {
    if (current.cloudId === id) return
    store.flushActiveEditor()
    if (!(await saveTab(current))) {
      throw new Error('当前文档保存失败，已取消切换')
    }
    store.FORCE_CLOSE_TAB(current)
  }
  const doc = preloaded ?? await api<CloudDetailVo>('/document/get', { params: { id } })
  // 云端 tab：virtual 短路磁盘链、pathname 恒空（cloud-docs-local §4 原则 2）。
  // isSaved 不传：createDocumentState 默认即 true（服务端内容是干净基线）。
  store.NEW_TAB_WITH_CONTENT({
    markdownDocument: {
      markdown: doc.content ?? '',
      filename: `${doc.title}.md`,
      pathname: '',
      lineEnding: 'lf',
      virtual: true,
      cloudId: String(doc.id)
    },
    selected: true
  })
  notify()
}

/**
 * 登出前置（cloud-docs-local §4.3）：token 尚有效时尽力落库未保存正文，
 * 再关掉云端 tab——不留一个后续必然 401 的 tab。失败不阻塞登出（用户意图明确）。
 */
async function prepareLogout(): Promise<void> {
  const store = useEditorStore()
  const cloud = store.tabs.filter((tab) => tab.cloudId)
  if (!cloud.length) return
  for (const tab of cloud) {
    if (!tab.isSaved) {
      store.flushActiveEditor()
      await saveTab(tab)
    }
  }
  for (const tab of cloud) {
    const fresh = store.tabs.find((t) => t.id === tab.id)
    if (fresh?.cloudId) store.FORCE_CLOSE_TAB(fresh)
  }
}

/**
 * 兜底网（auth store 状态回调用）：token 被服务端吊销等被动登出时，
 * 云端 tab 已无可用保存通道——直接关闭，避免用户编辑在一个必然失败的 tab 上。
 */
function closeAfterAuthLoss(): void {
  const store = useEditorStore()
  const cloud = store.tabs.filter((tab) => tab.cloudId)
  for (const tab of cloud) {
    const fresh = store.tabs.find((t) => t.id === tab.id)
    if (fresh?.cloudId) store.FORCE_CLOSE_TAB(fresh)
  }
}

export interface CloudDocsService extends CloudDocsAPI {
  /** 手动保存当前云端 tab（editor store FILE_SAVE 分流入口） */
  saveNow(): Promise<boolean>
  /** 排一次防抖自动保存（editor store 脏检查分流入口，tabId = 编辑器 tab id） */
  scheduleSave(tabId: string): void
  /** 关窗 / 关全部 / 保存全部前置：脏云端 tab 落库；interactive=false 时尽力而为 */
  flushCloudTabs(interactive: boolean): Promise<boolean>
  /** 关单篇云端 tab（CLOSE_TAB 分流入口） */
  closeCloudTab(tab: IFileState): Promise<void>
  /** 用户登出前置（accountBar）：尽力保存并关掉云端 tab */
  prepareLogout(): Promise<void>
  /** 被动登出兜底：无保存通道，直接关云端 tab */
  closeAfterAuthLoss(): void
}

/** 侧栏 cloudTree 的数据源；main.ts 注入 window.cloudDocs（仅 9 方法对外） */
export const cloudDocsApi: CloudDocsService = {
  async list(): Promise<CloudDocInfo[]> {
    requireLogin()
    const nodes = await api<CloudNodeVo[]>('/document/list')
    return nodes.map(toInfo)
  },

  async open(id: string): Promise<void> {
    requireLogin()
    await switchTo(id)
  },

  async create(parentId?: string): Promise<CloudDocInfo> {
    requireLogin()
    const doc = await api<CloudDetailVo>('/document/create', {
      method: 'POST',
      params: parentId ? { parentId } : undefined
    })
    await switchTo(String(doc.id), doc)
    return toInfo(doc)
  },

  async createFolder(name: string, parentId?: string): Promise<CloudDocInfo> {
    requireLogin()
    const folder = await api<CloudNodeVo>('/document/create-folder', {
      method: 'POST',
      data: { name, parentId: parentId ? Number(parentId) : undefined }
    })
    notify()
    return toInfo(folder)
  },

  async rename(id: string, title: string): Promise<void> {
    requireLogin()
    const next = title.trim()
    if (!next) throw new Error('标题不能为空')
    await api('/document/save', { method: 'PUT', data: { id: Number(id), title: next } })
    // 当前云端 tab 同步改名：pathname 恒空，不走 mt::set-pathname
    const store = useEditorStore()
    const tab = store.tabs.find((t) => t.cloudId === id)
    if (tab) tab.filename = `${next}.md`
    notify()
  },

  async move(id: string, parentId: string, sort?: number): Promise<void> {
    requireLogin()
    await api('/document/move', {
      method: 'PUT',
      data: { id: Number(id), parentId: Number(parentId), sort }
    })
    notify()
  },

  async remove(id: string): Promise<void> {
    requireLogin()
    const store = useEditorStore()
    const tab = store.tabs.find((t) => t.cloudId === id)
    // 删的是当前文档：先落库再删，未保存正文不随删除丢失（web 同款语义）
    if (tab && !tab.isSaved) {
      store.flushActiveEditor()
      if (!(await saveTab(tab))) throw new Error('当前文档保存失败，已取消删除')
    }
    await api('/document/delete', { method: 'DELETE', params: { id } })
    if (tab) {
      const fresh = store.tabs.find((t) => t.id === tab.id)
      if (fresh) store.FORCE_CLOSE_TAB(fresh)
    }
    notify()
  },

  currentId(): string | null {
    return currentCloudTab()?.cloudId ?? null
  },

  onChange(listener: () => void): () => void {
    listeners.add(listener)
    return () => listeners.delete(listener)
  },

  saveNow,
  scheduleSave,
  flushCloudTabs,
  closeCloudTab,
  prepareLogout,
  closeAfterAuthLoss
}
