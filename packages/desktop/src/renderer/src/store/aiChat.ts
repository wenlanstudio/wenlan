import { computed, ref, watch } from 'vue'
import { defineStore } from 'pinia'
import type { AiChatIntent, AiDocMeta } from '@shared/types/ai'

export interface AiChatMessage {
  role: 'user' | 'assistant'
  content: string
  /** main 错误帧（[AI error] 前缀）标记失败态，仅展示不重试。 */
  failed?: boolean
}

/** 会话（CodeBuddy 式多标签）：标签即历史，localStorage 持久化。 */
export interface AiChatSession {
  id: string
  /** 首问自动命名；标签双击可改（CLI /rename 同款）。 */
  title: string
  messages: AiChatMessage[]
  /** 上下文芯片：浮层发起时带入的选区；可清除，清除后仅自由提问。 */
  contextSelection: string
  contextSource: string
  /** 选区所属文档的 front-matter（领域锚点），随选区一起清除。 */
  contextDocMeta?: AiDocMeta
  /** 单槽排队：该会话流式期间发出的下一条消息，done 帧后自动发出。 */
  pendingAsk: string
  streamingRequestId: string
}

/** 多轮上下文带最近 N 轮；选区原文不进历史，只随当次请求附给 main。 */
const HISTORY_LIMIT = 12
/** 持久化上限：先逐出最旧空会话，再逐出最旧会话。 */
export const SESSION_LIMIT = 20
const TITLE_LIMIT = 24
const RENAME_LIMIT = 50
const STORAGE_KEY = 'ai-chat-sessions'

const genId = (): string =>
  typeof crypto !== 'undefined' && 'randomUUID' in crypto
    ? crypto.randomUUID()
    : `s-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`

const createSession = (): AiChatSession => ({
  id: genId(),
  title: '',
  messages: [],
  contextSelection: '',
  contextSource: '',
  pendingAsk: '',
  streamingRequestId: ''
})

/** 恢复时剥离运行态（流式/排队在重启后无意义），并裁剪到上限。 */
const sanitizeDocMeta = (raw: unknown): AiDocMeta | undefined => {
  if (!raw || typeof raw !== 'object') return undefined
  const out: Record<string, string> = {}
  for (const key of ['title', 'subtitle', 'book', 'keywords'] as const) {
    const value = (raw as Record<string, unknown>)[key]
    if (typeof value === 'string' && value) out[key] = value.slice(0, 200)
  }
  return Object.keys(out).length ? (out as AiDocMeta) : undefined
}

const sanitizeSessions = (raw: unknown): AiChatSession[] => {
  if (!Array.isArray(raw)) return []
  const sessions: AiChatSession[] = []
  for (const item of raw) {
    const s = item as Partial<AiChatSession>
    if (!s || typeof s.id !== 'string' || !Array.isArray(s.messages)) continue
    const messages = s.messages
      .filter(m => m && (m.role === 'user' || m.role === 'assistant') && typeof m.content === 'string')
      .map(m => ({ role: m.role as 'user' | 'assistant', content: m.content, failed: m.failed }))
    sessions.push({
      id: s.id,
      title: typeof s.title === 'string' ? s.title : '',
      messages,
      contextSelection: typeof s.contextSelection === 'string' ? s.contextSelection : '',
      contextSource: typeof s.contextSource === 'string' ? s.contextSource : '',
      contextDocMeta: sanitizeDocMeta(s.contextDocMeta),
      pendingAsk: '',
      streamingRequestId: ''
    })
  }
  const trimmed = sessions.slice(-SESSION_LIMIT)
  // 先丢最旧空会话再裁最旧，尽量保住有内容的历史。
  while (trimmed.length > SESSION_LIMIT) {
    const emptyIdx = trimmed.findIndex(s => !s.messages.length)
    trimmed.splice(emptyIdx === -1 ? 0 : emptyIdx, 1)
  }
  return trimmed
}

const loadPersisted = (): { sessions: AiChatSession[]; activeId: string } => {
  try {
    const raw = JSON.parse(localStorage.getItem(STORAGE_KEY) || 'null') as
      | { sessions?: unknown; activeId?: string }
      | null
    const sessions = sanitizeSessions(raw?.sessions)
    if (!sessions.length) return { sessions: [createSession()], activeId: '' }
    const activeId =
      typeof raw?.activeId === 'string' && sessions.some(s => s.id === raw.activeId)
        ? raw.activeId
        : sessions[sessions.length - 1].id
    return { sessions, activeId }
  } catch {
    return { sessions: [createSession()], activeId: '' }
  }
}

/**
 * 站内问答会话（CodeBuddy 式多标签，§4.5）：持久化到 localStorage、上限 20。
 * 流式帧走 `mt::ai::ask-chunk`，按 requestId 归位到所属会话（多会话可并行流式）。
 */
export const useAiChatStore = defineStore('aiChat', () => {
  const restored = loadPersisted()
  const sessions = ref<AiChatSession[]>(restored.sessions)
  const activeSessionId = ref(restored.activeId || restored.sessions[0].id)
  /** requestId → 会话 id；非响应式，仅 chunk 归位用。 */
  const requestIdToSession = new Map<string, string>()
  let listening = false

  const activeSession = computed<AiChatSession>(() => {
    const found = sessions.value.find(s => s.id === activeSessionId.value)
    return found ?? sessions.value[sessions.value.length - 1]
  })

  // 变更防抖落盘；chunk 逐帧追加也走这里（300ms 合并，JSON 体量小）。
  let saveTimer: ReturnType<typeof setTimeout> | undefined
  const persist = (): void => {
    if (saveTimer) clearTimeout(saveTimer)
    saveTimer = setTimeout(() => {
      try {
        localStorage.setItem(STORAGE_KEY, JSON.stringify({
          activeId: activeSessionId.value,
          sessions: sessions.value.slice(-SESSION_LIMIT)
        }))
      } catch {
        // 配额满/隐私模式：持久化失败不碍内存态使用。
      }
    }, 300)
  }
  watch([sessions, activeSessionId], persist, { deep: true })

  const byRequest = (requestId: string): AiChatSession | undefined => {
    const id = requestIdToSession.get(requestId)
    return sessions.value.find(s => s.id === id)
  }

  const byId = (id: string): AiChatSession | undefined =>
    sessions.value.find(s => s.id === id)

  function ensureListener(): void {
    if (listening) return
    listening = true
    window.electron.ipcRenderer.on('mt::ai::ask-chunk', (_e, chunk) => {
      const frame = chunk as { requestId: string; text: string; done: boolean }
      const session = byRequest(frame.requestId)
      if (!session) return
      const last = session.messages[session.messages.length - 1]
      if (frame.text) {
        if (last && last.role === 'assistant') {
          last.content += frame.text
        } else {
          session.messages.push({ role: 'assistant', content: frame.text })
        }
      }
      if (frame.done) {
        session.streamingRequestId = ''
        requestIdToSession.delete(frame.requestId)
        const tail = session.messages[session.messages.length - 1]
        if (tail?.role === 'assistant' && tail.content.startsWith('[AI error]')) {
          tail.failed = true
        }
        // 排队的下一条立即续跑；失败帧不吞排队（用户的问题仍值得回答）。
        flushQueuedAsk(session)
        persist()
      }
    })
  }

  /** 首问自动命名（标签页标题），后续消息不改名。 */
  function autoTitle(session: AiChatSession): void {
    if (session.title) return
    const firstUser = session.messages.find(m => m.role === 'user')
    if (firstUser) session.title = firstUser.content.replace(/\s+/g, ' ').trim().slice(0, TITLE_LIMIT)
  }

  /** 把问题发出去（不 push 用户气泡）；空文本也允许（意图问答只有选区）。 */
  async function send(session: AiChatSession, text: string, intent: AiChatIntent = 'ask'): Promise<void> {
    const trimmed = String(text || '').trim()
    if (session.streamingRequestId) return
    ensureListener()
    // 当前问题不进 history：main 侧 buildAskMessages 会把 payload.text 单独
    // 放进末条 user 消息，history 再带一遍就重复。判定=末尾同文用户气泡
    // （直接发送时它就是最后一条；排队续跑时最后一条是助手回复，不受影响）。
    const recent = session.messages.slice(-HISTORY_LIMIT)
    const last = recent[recent.length - 1]
    if (last && last.role === 'user' && last.content === trimmed) recent.pop()
    const history = recent
      .map(item => ({ role: item.role, content: item.content }))
    try {
      const result = await window.electron.ai.ask({
        text: trimmed,
        selection: session.contextSelection || undefined,
        source: session.contextSource || undefined,
        // 会话是响应式对象，contextDocMeta 读出来是 Proxy；结构化克隆不收
        // Proxy，直接传会抛 "An object could not be cloned"（#46 execContext
        // 同款陷阱）。跨进程前展开成纯对象。
        docMeta: session.contextDocMeta ? { ...session.contextDocMeta } : undefined,
        intent,
        history
      })
      if (!result.ok || !result.requestId) {
        session.messages.push({
          role: 'assistant',
          content: result.message || 'Request failed.',
          failed: true
        })
        return
      }
      session.streamingRequestId = result.requestId
      requestIdToSession.set(result.requestId, session.id)
    } catch (err) {
      session.messages.push({
        role: 'assistant',
        content: String(err instanceof Error ? err.message : err),
        failed: true
      })
    }
  }

  /** 用户主动发送到当前会话：push 气泡；流式期间转单槽排队。 */
  async function ask(text: string, intent: AiChatIntent = 'ask'): Promise<void> {
    const session = activeSession.value
    const trimmed = String(text || '').trim()
    if (!trimmed) return
    if (session.streamingRequestId) {
      if (!session.pendingAsk) {
        session.pendingAsk = trimmed
        session.messages.push({ role: 'user', content: trimmed })
        autoTitle(session)
      }
      return
    }
    session.messages.push({ role: 'user', content: trimmed })
    autoTitle(session)
    await send(session, trimmed, intent)
  }

  /**
   * 续跑会话里排队中的问题（done 帧 / cancel 共用）。排队气泡入队时先上屏、
   * 位置在上一轮回答上方；续跑时挪到队尾——语义上它在上一轮回答之后，气泡
   * 位置与 history 顺序（trailing-pop 规则把它排除出 history）同时归位。
   */
  function flushQueuedAsk(session: AiChatSession): void {
    const queued = session.pendingAsk
    if (!queued) return
    session.pendingAsk = ''
    for (let i = session.messages.length - 1; i >= 0; i--) {
      const msg = session.messages[i]
      if (msg.role === 'user' && msg.content === queued) {
        session.messages.splice(i, 1)
        session.messages.push(msg)
        break
      }
    }
    void send(session, queued)
  }

  /** 浮层入口：带上下文在当前会话发起意图问答。 */
  async function openWithIntent(payload: {
    intent: AiChatIntent
    selection: string
    source: string
    text?: string
    /** 意图按钮的本地化标签；无自定义文本时合成用户气泡，让历史可读。 */
    label?: string
    /** 文档 front-matter（领域锚点），随选区挂在会话上下文上。 */
    docMeta?: AiDocMeta
    /**
     * 默认打开右栏；选区浮窗的「先出结果」预览设为 false，
     * 请求照常写入同一会话，追问时用 openChat() 再展开右栏续聊。
     */
    openChat?: boolean
  }): Promise<void> {
    const session = activeSession.value
    session.contextSelection = payload.selection || ''
    session.contextSource = payload.source || ''
    session.contextDocMeta = sanitizeDocMeta(payload.docMeta)
    const trimmed = String(payload.text || '').trim()
    if (!trimmed && payload.label) {
      session.messages.push({ role: 'user', content: payload.label })
      autoTitle(session)
    }
    if (payload.openChat !== false) await openChat(session.id)
    await send(session, trimmed, payload.intent)
  }

  /** 把指定会话切到前台并展开右栏（已在目标会话时是幂等操作）。 */
  async function openChat(sessionId?: string): Promise<void> {
    if (sessionId && sessionId !== activeSessionId.value) switchSession(sessionId)
    // 动态 import 斩断与 layout store 的静态依赖链（单测与懒加载都受益）。
    const { useLayoutStore } = await import('./layout')
    const layoutStore = useLayoutStore()
    if (layoutStore.aiChatAvailable && !layoutStore.showAiChat) {
      layoutStore.TOGGLE_AI_CHAT()
    }
  }

  function cancel(session: AiChatSession = activeSession.value): void {
    const requestId = session.streamingRequestId
    if (!requestId) return
    session.streamingRequestId = ''
    requestIdToSession.delete(requestId)
    void window.electron.ai.askCancel(requestId)
    // 中止不发 done 帧，排队中的消息在这里直接续跑。
    flushQueuedAsk(session)
    persist()
  }

  function clearContext(session: AiChatSession = activeSession.value): void {
    session.contextSelection = ''
    session.contextSource = ''
    session.contextDocMeta = undefined
  }

  /** 新对话（CodeBuddy + 同款）：当前会话为空则复用；超上限先逐最旧空会话。 */
  function newChat(): AiChatSession {
    const current = activeSession.value
    if (current && !current.messages.length && !current.contextSelection) return current
    if (sessions.value.length >= SESSION_LIMIT) {
      const emptyIdx = sessions.value.findIndex(s => !s.messages.length && s.id !== current.id)
      const victim = emptyIdx === -1 ? 0 : emptyIdx
      if (sessions.value[victim].streamingRequestId) cancel(sessions.value[victim])
      sessions.value.splice(victim, 1)
    }
    const session = createSession()
    sessions.value.push(session)
    activeSessionId.value = session.id
    return session
  }

  function switchSession(id: string): void {
    if (byId(id)) activeSessionId.value = id
  }

  function closeSession(id: string): void {
    const idx = sessions.value.findIndex(s => s.id === id)
    if (idx === -1) return
    const wasActive = activeSessionId.value === id
    const hadRequest = sessions.value[idx].streamingRequestId
    if (hadRequest) cancel(sessions.value[idx])
    sessions.value.splice(idx, 1)
    if (!sessions.value.length) {
      const fresh = createSession()
      sessions.value.push(fresh)
      activeSessionId.value = fresh.id
    } else if (wasActive) {
      activeSessionId.value = sessions.value[Math.min(idx, sessions.value.length - 1)].id
    }
    persist()
  }

  function renameSession(id: string, title: string): void {
    const session = byId(id)
    if (!session) return
    session.title = String(title || '').replace(/\s+/g, ' ').trim().slice(0, RENAME_LIMIT)
  }

  /** 升级通道（v0.5）：把当前会话选区 + 最近对话写进任务文件，拉起外部 agent。 */
  async function upgradeToExternal(
    dir: string,
    defaultAgentId: string
  ): Promise<{ ok: boolean; message?: string }> {
    if (!dir) return { ok: false, message: 'Open a folder first.' }
    const session = activeSession.value
    const transcript = session.messages
      .slice(-6)
      .map(item => `${item.role === 'user' ? '问' : '答'}: ${item.content.slice(0, 800)}`)
      .join('\n\n')
    const task = await window.electron.ai.writeTask({
      dir,
      intent: 'custom',
      selection: session.contextSelection || '',
      source: session.contextSource || '',
      customText: [
        '用户先在文览站内 AI 聊天，问题未解决，改用你继续处理。',
        transcript ? `最近对话：\n${transcript}` : '（无聊天记录）',
        '请基于任务文件里的规范与选区继续完成用户的诉求。'
      ].join('\n\n')
    })
    if (!task.ok) return { ok: false, message: task.message }
    return window.electron.ai.launchExternal(defaultAgentId, dir, true)
    // launchExternal 在 main 侧做 ensureSpec，无需在此重复。
  }

  return {
    sessions,
    activeSessionId,
    activeSession,
    ask,
    openWithIntent,
    openChat,
    cancel,
    clearContext,
    newChat,
    switchSession,
    closeSession,
    renameSession,
    upgradeToExternal
  }
})
