import { computed, ref } from 'vue'
import { defineStore } from 'pinia'
import bus from '../bus'
import { usePreferencesStore } from './preferences'
import { debouncedSendBufferedState } from './bufferedState'

export type SidebarTab = 'files' | 'toc' | 'teaching' | 'cloud'

/** 右侧栏当前挂载的面板：AI 问答与生词本互斥，共用 showAiChat 总开关与宽度。 */
export type RightPanel = 'chat' | 'vocab'

export interface LayoutPartial {
  sidebarTab?: SidebarTab
  showSideBar?: boolean
  sideBarWidth?: number | string
  showAiChat?: boolean
  aiChatWidth?: number | string
}

interface SetLayoutOptions {
  scheduleBufferUpdate?: boolean
}

// 侧栏宽度域（用户裁决对齐 zcode/workbuddy：有最小也有最大）。
const SIDEBAR_MIN_WIDTH = 220
const SIDEBAR_MAX_WIDTH = 480

const normalizeSideBarWidth = (width: unknown): number => {
  const numericWidth = Number(width)
  if (!Number.isFinite(numericWidth)) return 280
  return Math.min(Math.max(numericWidth, SIDEBAR_MIN_WIDTH), SIDEBAR_MAX_WIDTH)
}

// 右栏宽度域（对齐左栏：有上下限，localStorage 单独键，不进 buffered layout）。
const AI_CHAT_MIN_WIDTH = 320
const AI_CHAT_MAX_WIDTH = 620
const normalizeAiChatWidth = (width: unknown): number => {
  const numericWidth = Number(width)
  if (!Number.isFinite(numericWidth)) return 380
  return Math.min(Math.max(numericWidth, AI_CHAT_MIN_WIDTH), AI_CHAT_MAX_WIDTH)
}

// Legacy buffered states may still carry the pre-rename tab names ('search'
// panel is gone, and the empty string meant the old icon strip).
const normalizeSidebarTab = (tab: unknown): SidebarTab => {
  if (tab === 'toc') return 'toc'
  // 教学 tab 必须显式放行：默认落到 'files' 会让持久化后的选中态在重开时丢失。
  if (tab === 'teaching') return 'teaching'
  // 「云文档」只在浏览器版存在（桥接提供 window.cloudDocs）：桌面版即使读到也回落。
  if (tab === 'cloud' && typeof window !== 'undefined' && window.cloudDocs) return 'cloud'
  return 'files'
}

interface BufferedLayout {
  sidebarTab: SidebarTab
  showSideBar: boolean
  sideBarWidth: number
  // v0.5：老 buffered state 没有这两键，restore 时按默认值处理。
  showAiChat?: boolean
  aiChatWidth?: number
}

const createBufferedLayoutState = (state: unknown): BufferedLayout | null => {
  if (!state || typeof state !== 'object') return null
  const s = state as LayoutPartial

  return {
    sidebarTab: normalizeSidebarTab(s.sidebarTab),
    showSideBar: !!s.showSideBar,
    sideBarWidth: normalizeSideBarWidth(s.sideBarWidth),
    showAiChat: s.showAiChat === undefined ? undefined : !!s.showAiChat,
    aiChatWidth: s.aiChatWidth === undefined ? undefined : normalizeAiChatWidth(s.aiChatWidth)
  }
}

const initialWidth = localStorage.getItem('side-bar-width')
const initialSideBarWidth = normalizeSideBarWidth(initialWidth)
const initialAiChatWidth = normalizeAiChatWidth(localStorage.getItem('ai-chat-width'))

export const useLayoutStore = defineStore('layout', () => {
  const sidebarTab = ref<SidebarTab>('files')
  const showSideBar = ref(false)
  const sideBarWidth = ref<number>(initialSideBarWidth)
  // 右栏三件套（v0.5）：能力标志由 main 按窗口类型判定，渲染端只展示。
  const aiChatAvailable = ref(false)
  const showAiChat = ref(false)
  /** v1 生词本：'chat'=AI 问答，'vocab'=生词本；与 showAiChat 一起决定右栏内容。 */
  const rightPanel = ref<RightPanel>('chat')
  const aiChatWidth = ref<number>(initialAiChatWidth)
  const aiChatWidthLive = ref<number | null>(null)

  // 拖拽侧栏时的逐帧实时宽度；null=未在拖拽。`sideBarWidth` 只在 mouseUp 提交，
  // 拖拽期间若不暴露实时值，浮层/标题栏等跟随者会僵在旧宽、松手才跳变。
  const sideBarWidthLive = ref<number | null>(null)

  // 视口宽度（状态栏/底部 UI 的窄窗收纳阈值用）。store 与窗口同生命周期，
  // 监听器不摘——渲染进程只有一个 layout store 实例。
  const windowWidth = ref(typeof window !== 'undefined' ? window.innerWidth : 1280)
  if (typeof window !== 'undefined') {
    window.addEventListener('resize', () => {
      windowWidth.value = window.innerWidth
    })
  }

  // Actual rendered sidebar width. `sideBarWidth` is the user-chosen width
  // (clamped to ≥220 by `normalizeSideBarWidth`). Consumers that need to
  // subtract the sidebar from viewport space must use this, not the raw ref.
  const effectiveSideBarWidth = computed<number>(() => {
    if (!showSideBar.value) return 0
    const live = sideBarWidthLive.value
    if (live != null) return Math.min(Math.max(live, SIDEBAR_MIN_WIDTH), SIDEBAR_MAX_WIDTH)
    return Number(sideBarWidth.value)
  })

  // 右栏渲染宽度：未挂载 / 隐藏时归零，拖拽期间取逐帧值（v0.5）。
  const effectiveAiChatWidth = computed<number>(() => {
    if (!aiChatAvailable.value || !showAiChat.value) return 0
    const live = aiChatWidthLive.value
    if (live != null) return Math.min(Math.max(live, AI_CHAT_MIN_WIDTH), AI_CHAT_MAX_WIDTH)
    return Number(aiChatWidth.value)
  })

  function SET_LAYOUT(
    layout: LayoutPartial,
    { scheduleBufferUpdate = true }: SetLayoutOptions = {}
  ): void {
    if (layout.showSideBar !== undefined) {
      const { windowId } = window.marktext?.env ?? {}
      window.electron.ipcRenderer.send(
        'mt::update-sidebar-menu',
        Number(windowId),
        !!layout.showSideBar
      )
      const preferencesStore = usePreferencesStore()
      preferencesStore.SET_SINGLE_PREFERENCE({
        type: 'sideBarVisibility',
        value: !!layout.showSideBar
      })
    }
    // Match the pre-migration `Object.assign(this, layout)` semantics: assign
    // each known field as-is (no normalization here; SET_SIDE_BAR_WIDTH owns
    // sideBarWidth's normalization), and skip unknown keys silently.
    if (layout.sidebarTab !== undefined) sidebarTab.value = layout.sidebarTab
    if (layout.showSideBar !== undefined) showSideBar.value = !!layout.showSideBar
    if (layout.sideBarWidth !== undefined) sideBarWidth.value = layout.sideBarWidth as number
    if (layout.showAiChat !== undefined) showAiChat.value = !!layout.showAiChat
    if (layout.aiChatWidth !== undefined) aiChatWidth.value = layout.aiChatWidth as number
    if (scheduleBufferUpdate) {
      debouncedSendBufferedState()
    }
  }

  function CREATE_BUFFERED_STATE(): BufferedLayout | null {
    return createBufferedLayoutState({
      sidebarTab: sidebarTab.value,
      showSideBar: showSideBar.value,
      sideBarWidth: sideBarWidth.value,
      showAiChat: showAiChat.value,
      aiChatWidth: aiChatWidth.value
    })
  }

  function RESTORE_BUFFERED_STATE(state: unknown): void {
    const layout = createBufferedLayoutState(state)
    if (!layout) return

    SET_SIDE_BAR_WIDTH(layout.sideBarWidth, { scheduleBufferUpdate: false })
    SET_LAYOUT(
      {
        sidebarTab: layout.sidebarTab,
        showSideBar: layout.showSideBar,
        showAiChat: layout.showAiChat,
        aiChatWidth: layout.aiChatWidth
      },
      { scheduleBufferUpdate: false }
    )
    DISPATCH_LAYOUT_MENU_ITEMS()
  }

  function TOGGLE_SIDE_BAR(): void {
    showSideBar.value = !showSideBar.value
    const preferencesStore = usePreferencesStore()
    preferencesStore.SET_SINGLE_PREFERENCE({
      type: 'sideBarVisibility',
      value: !!showSideBar.value
    })
    debouncedSendBufferedState()
  }

  function SET_SIDE_BAR_WIDTH(
    width: number | string,
    { scheduleBufferUpdate = true }: SetLayoutOptions = {}
  ): void {
    const normalizedWidth = normalizeSideBarWidth(width)
    localStorage.setItem('side-bar-width', String(normalizedWidth))
    sideBarWidth.value = normalizedWidth
    // 提交即收敛实时值：拖拽结束/程序化改宽后跟随者与落盘值严格一致。
    sideBarWidthLive.value = normalizedWidth
    if (scheduleBufferUpdate) {
      debouncedSendBufferedState()
    }
  }

  function LISTEN_FOR_LAYOUT(): void {
    window.electron.ipcRenderer.on('mt::set-view-layout', (_e, layout) => {
      const l = layout as unknown as LayoutPartial
      SET_LAYOUT(l)
      DISPATCH_LAYOUT_MENU_ITEMS()
    })

    // Only the side bar is left in the layout channel: the tab bar used to be
    // the second entry and is gone. The channel names stay put because they are
    // the transport contract with the main process menu actions.
    window.electron.ipcRenderer.on('mt::toggle-view-layout-entry', (_e, entryName) => {
      if (entryName === 'showSideBar') {
        TOGGLE_SIDE_BAR()
      }
      if (entryName === 'showAiChat') {
        TOGGLE_AI_CHAT()
      }
      DISPATCH_LAYOUT_MENU_ITEMS()
    })

    bus.on('view:toggle-layout-entry', (entryName: unknown) => {
      if (entryName === 'showSideBar') {
        TOGGLE_SIDE_BAR()
      }
      if (entryName === 'showAiChat') {
        TOGGLE_AI_CHAT()
      }
      DISPATCH_LAYOUT_MENU_ITEMS()
    })
  }

  function DISPATCH_LAYOUT_MENU_ITEMS(): void {
    const { windowId } = window.marktext?.env ?? {}
    window.electron.ipcRenderer.send('mt::view-layout-changed', Number(windowId), {
      showSideBar: showSideBar.value
    })
  }

  function CHANGE_SIDE_BAR_WIDTH(width: number | string): void {
    SET_SIDE_BAR_WIDTH(width)
  }

  function TOGGLE_AI_CHAT(): void {
    if (!aiChatAvailable.value) return
    showAiChat.value = !showAiChat.value
    debouncedSendBufferedState()
  }

  /** 切到右栏指定面板；教学窗无右栏能力，静默忽略。 */
  function OPEN_RIGHT_PANEL(panel: RightPanel): void {
    if (!aiChatAvailable.value) return
    rightPanel.value = panel
    showAiChat.value = true
    debouncedSendBufferedState()
  }

  function SET_AI_CHAT_WIDTH(width: number | string): void {
    const normalizedWidth = normalizeAiChatWidth(width)
    localStorage.setItem('ai-chat-width', String(normalizedWidth))
    aiChatWidth.value = normalizedWidth
    aiChatWidthLive.value = normalizedWidth
    debouncedSendBufferedState()
  }

  /** main 按窗口类型判定的能力标志；教学窗返回 false，渲染端不挂载右栏。 */
  function INIT_AI_CHAT_AVAILABILITY(): void {
    window.electron.ai.capabilities()
      .then(result => { aiChatAvailable.value = Boolean(result.chatAvailable) })
      .catch(() => { aiChatAvailable.value = false })
  }

  return {
    sidebarTab,
    showSideBar,
    sideBarWidth,
    sideBarWidthLive,
    effectiveSideBarWidth,
    aiChatAvailable,
    showAiChat,
    rightPanel,
    aiChatWidth,
    aiChatWidthLive,
    effectiveAiChatWidth,
    windowWidth,
    SET_LAYOUT,
    CREATE_BUFFERED_STATE,
    RESTORE_BUFFERED_STATE,
    TOGGLE_SIDE_BAR,
    SET_SIDE_BAR_WIDTH,
    LISTEN_FOR_LAYOUT,
    DISPATCH_LAYOUT_MENU_ITEMS,
    CHANGE_SIDE_BAR_WIDTH,
    TOGGLE_AI_CHAT,
    OPEN_RIGHT_PANEL,
    SET_AI_CHAT_WIDTH,
    INIT_AI_CHAT_AVAILABILITY
  }
})
