import { beforeEach, describe, expect, it, vi } from 'vitest'
import { isCloudTab } from '@shared/virtualDocument'

/**
 * 本地版云文档服务（cloud-docs-local §4.1）的行为契约。
 * editor/auth/preferences store 全部 mock 成可变轻量桩——真实 store 的接线
 * 由 cloud-docs-contract.spec.ts 以源码契约钉住；这里只测服务自身的载荷与流程。
 */

const { editorStub, authStub, prefsStub } = vi.hoisted(() => {
  type StubTab = {
    id: string
    cloudId?: string
    isSaved: boolean
    markdown: string
    filename: string
  }
  const editorStub = {
    tabs: [] as StubTab[],
    currentFile: null as StubTab | null,
    flushActiveEditor: (): void => {},
    MARK_TAB_SAVED: (id: string): void => {
      const tab = editorStub.tabs.find((t) => t.id === id)
      if (tab) tab.isSaved = true
    },
    MARK_TAB_SAVE_FAILURE: (id: string): void => {
      const tab = editorStub.tabs.find((t) => t.id === id)
      if (tab) tab.isSaved = false
    },
    FORCE_CLOSE_TAB: (file: StubTab): void => {
      const index = editorStub.tabs.indexOf(file)
      if (index >= 0) editorStub.tabs.splice(index, 1)
      if (editorStub.currentFile === file) editorStub.currentFile = editorStub.tabs[0] ?? null
    },
    NEW_TAB_WITH_CONTENT: (payload: { markdownDocument: Record<string, unknown> }): void => {
      const doc = payload.markdownDocument
      const tab: StubTab = {
        id: `tab-${editorStub.tabs.length + 1}`,
        cloudId: doc.cloudId as string | undefined,
        // 镜像 createDocumentState 的默认（不传即 true：服务端内容是干净基线）
        isSaved: doc.isSaved !== false,
        markdown: String(doc.markdown ?? ''),
        filename: String(doc.filename ?? '')
      }
      editorStub.tabs.push(tab)
      editorStub.currentFile = tab
    }
  }
  return {
    editorStub,
    authStub: { state: { loggedIn: true } },
    prefsStub: { autoSaveDelay: 1 }
  }
})

vi.mock('@/store/editor', () => ({ useEditorStore: () => editorStub }))
vi.mock('@/store/auth', () => ({ useAuthStore: () => authStub }))
vi.mock('@/store/preferences', () => ({ usePreferencesStore: () => prefsStub }))

// 服务全走 auth::request；mock window.auth 而非真实 preload
const authRequest = vi.fn()

import { cloudDocsApi } from '@/services/cloudDocs'

const ok = <T>(data: T): unknown => ({ ok: true, status: 200, data })
const cloudTab = (over: Partial<typeof editorStub.tabs[number]> = {}) => ({
  id: 't1',
  cloudId: '7',
  isSaved: false,
  markdown: '# hi',
  filename: 'a.md',
  ...over
})

beforeEach(() => {
  editorStub.tabs = []
  editorStub.currentFile = null
  authStub.state.loggedIn = true
  authRequest.mockReset()
  authRequest.mockImplementation(async() => ok(null as never))
  Object.defineProperty(window, 'auth', {
    value: { request: authRequest },
    configurable: true
  })
})

describe('isCloudTab 判定（@shared 唯一语义）', () => {
  it('cloudId 非空字符串才算云端 tab', () => {
    expect(isCloudTab({ cloudId: '7' })).toBe(true)
    expect(isCloudTab({ cloudId: '' })).toBe(false)
    expect(isCloudTab({})).toBe(false)
    expect(isCloudTab(null)).toBe(false)
    expect(isCloudTab(undefined)).toBe(false)
  })
})

describe('cloudDocs 适配层载荷', () => {
  it('list：DocumentRespVO → CloudDocInfo（字符串化 id/parentId，updateTime → updatedAt）', async() => {
    authRequest.mockResolvedValue(ok([{
      id: 5, parentId: 0, sort: 2, isDir: false, title: '第一篇', updateTime: '2026-12-16T10:00:00'
    }]))
    const nodes = await cloudDocsApi.list()
    expect(nodes).toEqual([{
      id: '5', title: '第一篇', parentId: '0', sort: 2, isDir: false, updatedAt: '2026-12-16T10:00:00'
    }])
    expect(authRequest).toHaveBeenCalledWith(expect.objectContaining({ url: '/document/list' }))
  })

  it('未登录时写/读操作明确报错，不静默', async() => {
    authStub.state.loggedIn = false
    await expect(cloudDocsApi.list()).rejects.toThrow('未登录')
    expect(authRequest).not.toHaveBeenCalled()
  })

  it('保存只提交 {id, content}，永不提交 title（标题变更唯一入口是 rename）', async() => {
    const tab = cloudTab({ cloudId: '7', markdown: '# hi' })
    editorStub.currentFile = tab
    editorStub.tabs.push(tab)
    authRequest.mockResolvedValue(ok({ id: 7, title: 'a', savedAt: '2026-12-16' }))

    expect(await cloudDocsApi.saveNow()).toBe(true)
    const opts = authRequest.mock.calls[0][0] as Record<string, unknown>
    expect(opts.url).toBe('/document/save')
    expect(opts.method).toBe('PUT')
    expect(opts.data).toEqual({ id: 7, content: '# hi' })
    expect(Object.keys(opts.data as object).sort()).toEqual(['content', 'id'])
    expect(tab.isSaved).toBe(true) // MARK_TAB_SAVED 置净
  })

  it('保存失败：返回 false、tab 保持脏点（MARK_TAB_SAVE_FAILURE）', async() => {
    const tab = cloudTab({ cloudId: '7' })
    editorStub.currentFile = tab
    editorStub.tabs.push(tab)
    authRequest.mockResolvedValue({ ok: false, status: 500, data: null, error: 'boom' })

    expect(await cloudDocsApi.saveNow()).toBe(false)
    expect(tab.isSaved).toBe(false)
  })

  it('rename 只提交 {id, title}；当前云端 tab 同步改名', async() => {
    const tab = cloudTab({ cloudId: '7', filename: '旧.md' })
    editorStub.tabs.push(tab)
    await cloudDocsApi.rename('7', '新标题')
    const opts = authRequest.mock.calls[0][0] as Record<string, unknown>
    expect(opts.data).toEqual({ id: 7, title: '新标题' })
    expect(tab.filename).toBe('新标题.md')
  })

  it('create 带 parentId 参数并切换到新文档', async() => {
    authRequest.mockResolvedValue(ok({ id: 11, title: '无标题', parentId: 2, content: '' }))
    const info = await cloudDocsApi.create('2')
    expect(authRequest.mock.calls[0][0]).toMatchObject({
      url: '/document/create', method: 'POST', params: { parentId: '2' }
    })
    expect(info.id).toBe('11')
    expect(editorStub.currentFile?.cloudId).toBe('11')
    expect(editorStub.currentFile?.isSaved).toBe(true)
  })

  it('createFolder/move 的载荷形态', async() => {
    authRequest.mockResolvedValue(ok({ id: 4, title: '新建文件夹', parentId: 0, isDir: true }))
    await cloudDocsApi.createFolder('新建文件夹', '4')
    expect(authRequest.mock.calls[0][0]).toMatchObject({ url: '/document/create-folder' })
    expect((authRequest.mock.calls[0][0] as { data: unknown }).data)
      .toEqual({ name: '新建文件夹', parentId: 4 })

    authRequest.mockResolvedValue(ok({ id: 7, parentId: 4, sort: 3, isDir: false, title: 'x' }))
    await cloudDocsApi.move('7', '4', 3)
    expect((authRequest.mock.calls[1][0] as { data: unknown }).data)
      .toEqual({ id: 7, parentId: 4, sort: 3 })
  })
})

describe('切换与删除流程（单文档模型）', () => {
  it('open：当前云端 tab 脏 → 先落库再关旧开新', async() => {
    const old = cloudTab({ id: 't1', cloudId: '3', markdown: 'old', filename: '旧.md' })
    editorStub.currentFile = old
    editorStub.tabs.push(old)
    authRequest.mockImplementation(async(opts: { url: string }) => {
      if (opts.url === '/document/get') return ok({ id: 9, title: '新篇', parentId: 0, content: '# new' })
      if (opts.url === '/document/save') return ok({ id: 3, savedAt: 'now' })
      return ok(null as never)
    })

    await cloudDocsApi.open('9')
    expect((authRequest.mock.calls[0][0] as { url: string }).url).toBe('/document/save') // 先保存旧文档
    expect(editorStub.tabs.length).toBe(1) // 关旧开新
    expect(editorStub.currentFile?.cloudId).toBe('9')
    expect(editorStub.currentFile?.markdown).toBe('# new')
    expect(cloudDocsApi.currentId()).toBe('9')
  })

  it('open：旧文档保存失败则取消切换（宁可不切，不丢正文）', async() => {
    const old = cloudTab({ id: 't1', cloudId: '3' })
    editorStub.currentFile = old
    editorStub.tabs.push(old)
    authRequest.mockResolvedValue({ ok: false, status: 500, data: null, error: '网络断了' })

    await expect(cloudDocsApi.open('9')).rejects.toThrow('取消切换')
    expect(editorStub.tabs.length).toBe(1)
    expect(editorStub.currentFile?.cloudId).toBe('3')
  })

  it('remove：删当前脏文档先落库；关闭对应云端 tab', async() => {
    const tab = cloudTab({ id: 't1', cloudId: '3', markdown: 'x' })
    editorStub.currentFile = tab
    editorStub.tabs.push(tab)
    authRequest.mockResolvedValue(ok(true))

    await cloudDocsApi.remove('3')
    expect((authRequest.mock.calls[0][0] as { url: string }).url).toBe('/document/save')
    expect(authRequest.mock.calls[1][0]).toMatchObject({ url: '/document/delete', method: 'DELETE' })
    expect(editorStub.tabs.length).toBe(0)
  })

  it('remove：保存失败则取消删除', async() => {
    const tab = cloudTab({ id: 't1', cloudId: '3' })
    editorStub.currentFile = tab
    editorStub.tabs.push(tab)
    authRequest.mockResolvedValue({ ok: false, status: 500, data: null, error: 'boom' })

    await expect(cloudDocsApi.remove('3')).rejects.toThrow('取消删除')
    expect(authRequest.mock.calls.some((c) => (c[0] as { url: string }).url === '/document/delete')).toBe(false)
  })
})

describe('自动保存与关闭链', () => {
  it('scheduleSave：防抖后落库（复用 autoSaveDelay）', async() => {
    const tab = cloudTab({ id: 't9', cloudId: '9' })
    editorStub.currentFile = tab
    editorStub.tabs.push(tab)
    authRequest.mockResolvedValue(ok({ id: 9, savedAt: 'now' }))

    cloudDocsApi.scheduleSave('t9')
    await new Promise((resolve) => setTimeout(resolve, 10))
    expect(authRequest.mock.calls.some((c) => (c[0] as { url: string }).url === '/document/save')).toBe(true)
    expect(tab.isSaved).toBe(true)
  })

  it('scheduleSave：tab 在防抖期已被保存则跳过', async() => {
    const tab = cloudTab({ id: 't9', cloudId: '9', isSaved: true })
    editorStub.currentFile = tab
    editorStub.tabs.push(tab)

    cloudDocsApi.scheduleSave('t9')
    await new Promise((resolve) => setTimeout(resolve, 10))
    expect(authRequest).not.toHaveBeenCalled()
  })

  it('flushCloudTabs(true)：保存失败 + 用户拒绝丢弃 → 中止关闭', async() => {
    const tab = cloudTab({ id: 't1', cloudId: '3', filename: 'f.md' })
    editorStub.tabs.push(tab)
    authRequest.mockResolvedValue({ ok: false, status: 500, data: null, error: 'boom' })
    vi.spyOn(window, 'confirm').mockReturnValue(false)

    expect(await cloudDocsApi.flushCloudTabs(true)).toBe(false)
    expect(editorStub.tabs.length).toBe(1) // tab 不动，等待用户处理
  })

  it('flushCloudTabs(true)：用户裁决丢弃 → 放行关闭链', async() => {
    const tab = cloudTab({ id: 't1', cloudId: '3', filename: 'f.md' })
    editorStub.tabs.push(tab)
    authRequest.mockResolvedValue({ ok: false, status: 500, data: null, error: 'boom' })
    vi.spyOn(window, 'confirm').mockReturnValue(true)

    expect(await cloudDocsApi.flushCloudTabs(true)).toBe(true)
    expect(tab.isSaved).toBe(true) // 丢弃裁决置净，不再阻塞关闭
  })

  it('flushCloudTabs(false)：纯保存场景尽力而为，不询问不阻塞', async() => {
    const tab = cloudTab({ id: 't1', cloudId: '3' })
    editorStub.tabs.push(tab)
    authRequest.mockResolvedValue({ ok: false, status: 500, data: null, error: 'boom' })
    const confirmSpy = vi.spyOn(window, 'confirm')

    expect(await cloudDocsApi.flushCloudTabs(false)).toBe(true)
    expect(confirmSpy).not.toHaveBeenCalled()
    expect(tab.isSaved).toBe(false)
  })
})
