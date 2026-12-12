/**
 * 站内问答 store（CodeBuddy 式多会话）：chunk 按 requestId 归位到所属会话、
 * 单槽排队、标签页生命周期（新建/关闭/改名/自动命名）、localStorage 持久化
 * round-trip（恢复时剥离流式态）、升级通道写任务文件后拉起外部 agent。
 */
import { describe, it, expect, vi, beforeEach } from 'vitest'
import { createPinia, setActivePinia } from 'pinia'
import { isReactive } from 'vue'

const hoisted = vi.hoisted(() => {
  return {
    ipcOn: vi.fn(),
    askMock: vi.fn(),
    askCancelMock: vi.fn(),
    writeTaskMock: vi.fn(),
    launchExternalMock: vi.fn(),
    toggleAiChatMock: vi.fn(),
    chunks: [] as Array<{ requestId: string; text: string; done: boolean }>
  }
})

// openWithIntent 动态 import('./layout')；mock 斩断 layout → preferences →
// i18n/config 的 window.* 依赖链，本片只测 store 自身语义。
vi.mock('../../../src/renderer/src/store/layout', () => ({
  useLayoutStore: () => ({
    aiChatAvailable: true,
    showAiChat: false,
    TOGGLE_AI_CHAT: (...args: unknown[]) => hoisted.toggleAiChatMock(...args)
  })
}))

type ChunkListener = (_e: unknown, chunk: { requestId: string; text: string; done: boolean }) => void
let chunkListener: ChunkListener | null = null

const flushChunks = async(): Promise<void> => {
  await Promise.resolve()
  for (const chunk of hoisted.chunks) chunkListener?.(null, chunk)
  hoisted.chunks = []
  await Promise.resolve()
}

const STORAGE_KEY = 'ai-chat-sessions'

describe('aiChat store (multi-session)', () => {
  beforeEach(async() => {
    setActivePinia(createPinia())
    vi.resetModules()
    localStorage.clear()
    hoisted.askMock.mockReset()
    hoisted.askCancelMock.mockReset()
    hoisted.writeTaskMock.mockReset()
    hoisted.launchExternalMock.mockReset()
    hoisted.toggleAiChatMock.mockReset()
    hoisted.chunks = []
    chunkListener = null
    hoisted.ipcOn.mockImplementation((_channel: string, listener: ChunkListener) => {
      chunkListener = listener
    })
    ;(window as unknown as { electron: unknown }).electron = {
      ipcRenderer: { on: hoisted.ipcOn, send: vi.fn(), invoke: vi.fn(async() => ({ ok: true })) },
      ai: {
        ask: hoisted.askMock,
        askCancel: hoisted.askCancelMock,
        writeTask: hoisted.writeTaskMock,
        launchExternal: hoisted.launchExternalMock
      }
    }
  })

  const loadStore = async() => {
    const { useAiChatStore } = await import('../../../src/renderer/src/store/aiChat')
    return useAiChatStore()
  }

  const active = (store: Awaited<ReturnType<typeof loadStore>>) => store.activeSession

  it('streams chunks into the active session bubble by requestId', async() => {
    const store = await loadStore()
    hoisted.askMock.mockResolvedValue({ ok: true, requestId: 'r1' })
    hoisted.chunks = [
      { requestId: 'r1', text: 'Hel', done: false },
      { requestId: 'r1', text: 'lo', done: false },
      { requestId: 'r1', text: '', done: true }
    ]
    await store.ask('hi')
    await flushChunks()
    expect(active(store).messages.map(m => `${m.role}:${m.content}`)).toEqual([
      'user:hi',
      'assistant:Hello'
    ])
    expect(active(store).streamingRequestId).toBe('')
  })

  it('routes chunks to the owning session even after switching tabs', async() => {
    const store = await loadStore()
    hoisted.askMock
      .mockResolvedValueOnce({ ok: true, requestId: 'r1' })
      .mockResolvedValueOnce({ ok: true, requestId: 'r2' })
    await store.ask('第一问')
    const first = active(store)
    // 切到新会话再发问：两个会话并行流式，chunk 各回各家。
    store.newChat()
    await store.ask('第二问')
    expect(first.id).not.toBe(active(store).id)
    hoisted.chunks = [
      { requestId: 'r2', text: '答二', done: false },
      { requestId: 'r2', text: '', done: true },
      { requestId: 'r1', text: '答一', done: false },
      { requestId: 'r1', text: '', done: true }
    ]
    await flushChunks()
    expect(first.messages.map(m => m.content)).toEqual(['第一问', '答一'])
    expect(store.sessions.find(s => s.id === active(store).id)?.messages.map(m => m.content))
      .toEqual(['第二问', '答二'])
  })

  it('auto-titles the session from the first user message', async() => {
    const store = await loadStore()
    hoisted.askMock.mockResolvedValue({ ok: true, requestId: 'r1' })
    await store.ask(`Hadoop YARN MiniYarnClient 出错${'很长的后续'.repeat(10)}`)
    expect(active(store).title).toBe('Hadoop YARN MiniYarnClient 出错很长的后续'.slice(0, 24))
    expect(active(store).title.length).toBeLessThanOrEqual(24)
  })

  it('openWithIntent synthesizes a user bubble from the intent label', async() => {
    const store = await loadStore()
    hoisted.askMock.mockResolvedValue({ ok: true, requestId: 'r1' })
    await store.openWithIntent({ intent: 'explain', selection: '选区', source: 'd/a.md', label: '解释' })
    expect(active(store).messages[0]).toEqual({ role: 'user', content: '解释' })
    const payload = hoisted.askMock.mock.calls[0][0] as { text: string; history: Array<{ role: string; content: string }> }
    expect(payload.text).toBe('')
    // 空文本意图问句不进 payload.text，合成的气泡就是唯一的问句载体，
    // 必须留在 history 里模型才看得到问过什么。
    expect(payload.history).toEqual([{ role: 'user', content: '解释' }])
  })

  it('preview stays in the bubble until openChat resumes the same session', async() => {
    const store = await loadStore()
    hoisted.askMock.mockResolvedValue({ ok: true, requestId: 'r1' })
    await store.openWithIntent({
      intent: 'translate',
      selection: '选区',
      source: 'd/a.md',
      label: '翻译',
      openChat: false
    })
    const sessionId = active(store).id
    expect(hoisted.toggleAiChatMock).not.toHaveBeenCalled()
    expect(hoisted.askMock).toHaveBeenCalledTimes(1)

    await store.openChat(sessionId)
    expect(hoisted.toggleAiChatMock).toHaveBeenCalledTimes(1)
    expect(active(store).id).toBe(sessionId)

    hoisted.chunks = [{ requestId: 'r1', text: '译文', done: true }]
    await flushChunks()
    await store.ask('再译得更口语一点')
    const payload = hoisted.askMock.mock.calls[1][0] as { text: string }
    expect(payload.text).toBe('再译得更口语一点')
  })

  it('openWithIntent rides docMeta onto the session and every follow-up ask', async() => {
    const store = await loadStore()
    hoisted.askMock.mockResolvedValue({ ok: true, requestId: 'r1' })
    await store.openWithIntent({
      intent: 'explain',
      selection: 'Follower',
      source: 'd/8-1.md',
      label: '解释',
      docMeta: { book: '大数据技术原理与应用', title: '8.1 ZooKeeper 集群安装与启动' }
    })
    // 元数据挂会话，后续自由提问也带上。
    expect(active(store).contextDocMeta?.book).toBe('大数据技术原理与应用')
    // 上一轮流式未结束（无 done 帧会排队），先收束再追问。
    hoisted.chunks = [{ requestId: 'r1', text: '', done: true }]
    await flushChunks()
    await store.ask('再讲细一点')
    const second = hoisted.askMock.mock.calls[1][0] as { docMeta?: { book?: string } }
    expect(second.docMeta?.book).toBe('大数据技术原理与应用')
    // 跨进程 payload 必须是纯对象：会话是响应式的，直接传 Proxy 会抛
    // "An object could not be cloned"（#46 同款陷阱）。
    expect(isReactive(second.docMeta)).toBe(false)
    // 清上下文 = 选区与元数据一起清。
    store.clearContext()
    expect(active(store).contextDocMeta).toBeUndefined()
    hoisted.chunks = [{ requestId: 'r1', text: '', done: true }]
    await flushChunks()
    await store.ask('第三个问题')
    const third = hoisted.askMock.mock.calls[2][0] as { docMeta?: unknown }
    expect(third.docMeta).toBeUndefined()
  })

  it('queues the next question during streaming and auto-sends on done', async() => {
    const store = await loadStore()
    hoisted.askMock
      .mockResolvedValueOnce({ ok: true, requestId: 'r1' })
      .mockResolvedValueOnce({ ok: true, requestId: 'r2' })
    await store.ask('第一问')
    expect(active(store).streamingRequestId).toBe('r1')
    // 流式期间再发问 → 入队（气泡立即上屏，IPC 不重复发）。
    await store.ask('第二问')
    expect(active(store).pendingAsk).toBe('第二问')
    expect(hoisted.askMock).toHaveBeenCalledTimes(1)
    expect(active(store).messages.map(m => m.content)).toEqual(['第一问', '第二问'])
    // done 帧触发续跑；history 只带此前轮次（当前问题由 payload.text 承载）。
    hoisted.chunks = [
      { requestId: 'r1', text: '答一', done: false },
      { requestId: 'r1', text: '', done: true }
    ]
    await flushChunks()
    await vi.waitFor(() => expect(hoisted.askMock).toHaveBeenCalledTimes(2))
    const second = hoisted.askMock.mock.calls[1][0] as { text: string; history: Array<{ role: string; content: string }> }
    expect(second.text).toBe('第二问')
    expect(second.history).toEqual([
      { role: 'user', content: '第一问' },
      { role: 'assistant', content: '答一' }
    ])
    expect(active(store).pendingAsk).toBe('')
  })

  it('keeps only one queued slot while streaming', async() => {
    const store = await loadStore()
    hoisted.askMock.mockResolvedValue({ ok: true, requestId: 'r1' })
    await store.ask('q1')
    await store.ask('q2')
    await store.ask('q3')
    expect(active(store).pendingAsk).toBe('q2')
    expect(active(store).messages.filter(m => m.role === 'user')).toHaveLength(2)
  })

  it('cancel flushes the queued question immediately', async() => {
    const store = await loadStore()
    hoisted.askMock
      .mockResolvedValueOnce({ ok: true, requestId: 'r1' })
      .mockResolvedValueOnce({ ok: true, requestId: 'r2' })
    await store.ask('q1')
    await store.ask('q2')
    store.cancel()
    expect(active(store).pendingAsk).toBe('')
    await vi.waitFor(() => expect(hoisted.askMock).toHaveBeenCalledTimes(2))
    expect(active(store).streamingRequestId).toBe('r2')
  })

  it('newChat reuses the empty active session instead of stacking tabs', async() => {
    const store = await loadStore()
    const first = active(store)
    expect(store.newChat().id).toBe(first.id)
    expect(store.sessions).toHaveLength(1)
    await store.ask('q1')
    const second = store.newChat()
    expect(second.id).not.toBe(first.id)
    expect(store.sessions).toHaveLength(2)
    expect(active(store).id).toBe(second.id)
  })

  it('closeSession activates a neighbor and recreates a fresh session when empty', async() => {
    const store = await loadStore()
    await store.ask('q1')
    const a = active(store)
    const b = store.newChat()
    await store.ask('q2')
    const c = store.newChat()
    // 关中间的 b：激活权移交右侧邻位 c。
    store.closeSession(b.id)
    expect(store.sessions.map(s => s.id)).toEqual([a.id, c.id])
    expect(active(store).id).toBe(c.id)
    // 全关：自动补一个空会话，右栏永远有落点。
    store.closeSession(c.id)
    store.closeSession(a.id)
    expect(store.sessions).toHaveLength(1)
    expect(store.sessions[0].messages).toHaveLength(0)
    expect(active(store).id).toBe(store.sessions[0].id)
  })

  it('renameSession overrides the auto title', async() => {
    const store = await loadStore()
    await store.ask('自动命名的问题')
    const id = active(store).id
    store.renameSession(id, '  自定义标题  ')
    expect(active(store).title).toBe('自定义标题')
    // 再发问不改名（首问命名只发生一次）。
    hoisted.askMock.mockResolvedValue({ ok: true, requestId: 'r9' })
    await store.ask('第二问')
    expect(active(store).title).toBe('自定义标题')
  })

  it('persists sessions and strips streaming state on restore', async() => {
    const first = await loadStore()
    hoisted.askMock.mockResolvedValue({ ok: true, requestId: 'r1' })
    await first.ask('q1')
    first.newChat()
    await first.ask('q2')
    first.renameSession(first.sessions[0].id, '改名会话')
    // 元数据随会话持久化；运行态（流式/排队）模拟未完成的重启。
    first.sessions[0].contextDocMeta = { book: '大数据技术原理与应用' }
    first.sessions[0].streamingRequestId = 'ghost'
    first.sessions[0].pendingAsk = '幽灵排队'
    // 落盘是防抖的，直接手动等待。
    await new Promise(r => setTimeout(r, 400))
    expect(localStorage.getItem(STORAGE_KEY)).toBeTruthy()

    // 模拟重启：新模块 + 新 pinia（同 id store 会被旧 pinia 缓存返回旧实例）。
    vi.resetModules()
    setActivePinia(createPinia())
    const second = await loadStore()
    expect(second.sessions.map(s => s.title)).toEqual(['改名会话', 'q2'])
    expect(second.sessions[0].messages.map(m => m.content)).toEqual(['q1'])
    // 运行态被剥离；元数据保留。
    expect(second.sessions[0].streamingRequestId).toBe('')
    expect(second.sessions[0].pendingAsk).toBe('')
    expect(second.sessions[0].contextDocMeta?.book).toBe('大数据技术原理与应用')
    expect(second.activeSessionId).toBe(first.activeSessionId)
  })

  it('caps in-memory sessions and evicts empty ones first', async() => {
    const { SESSION_LIMIT } = await import('../../../src/renderer/src/store/aiChat')
    const store = await loadStore()
    hoisted.askMock.mockResolvedValue({ ok: true, requestId: 'r1' })
    // SESSION_LIMIT + 1 个会话，其中一半是空的：先逐空。
    for (let i = 0; i <= SESSION_LIMIT; i++) {
      await store.ask(`q${i}`)
      store.newChat()
    }
    expect(store.sessions.length).toBeLessThanOrEqual(SESSION_LIMIT)
    // 逐出后：末位是刚建的空会话（下轮 newChat 会复用它），其余全有内容。
    expect(store.sessions[store.sessions.length - 1].messages.length).toBe(0)
    expect(store.sessions.slice(0, -1).every(s => s.messages.length > 0)).toBe(true)
  })

  it('upgrade writes a custom task with transcript then launches default agent', async() => {
    const store = await loadStore()
    hoisted.askMock.mockResolvedValue({ ok: true, requestId: 'r9' })
    await store.openWithIntent({ intent: 'ask', selection: '选区', source: 'd/a.md', text: '问题' })
    hoisted.writeTaskMock.mockResolvedValue({ ok: true, path: 'd/.wenlan/ai-task.md' })
    hoisted.launchExternalMock.mockResolvedValue({ ok: true })
    const result = await store.upgradeToExternal('d', 'zcode')
    expect(result.ok).toBe(true)
    const taskPayload = hoisted.writeTaskMock.mock.calls[0][0] as {
      intent: string; customText: string; selection: string
    }
    expect(taskPayload.intent).toBe('custom')
    expect(taskPayload.selection).toBe('选区')
    expect(taskPayload.customText).toContain('站内 AI')
    expect(taskPayload.customText).toContain('问题')
    expect(hoisted.launchExternalMock).toHaveBeenCalledWith('zcode', 'd', true)
  })
})
