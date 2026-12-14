<template>
  <div
    v-show="layoutStore.aiChatAvailable && layoutStore.showAiChat && layoutStore.rightPanel === 'chat' && !hidden"
    ref="chatBarEl"
    class="ai-chat-bar"
    :style="{ width: `${finalWidth}px`, paddingTop: topInset }"
  >
    <div class="ai-chat-head">
      <span class="ai-chat-title">{{ t('aiPref.chatTitle') }}</span>
      <span
        v-if="isWenshu && quotaText"
        class="ai-chat-quota"
        :title="t('aiPref.wenshuQuota')"
        @click="refreshQuota"
      >{{ quotaText }}</span>
      <span class="ai-chat-actions">
        <!-- 右栏互斥切换：AI 问答 ⇄ 生词本，共用标题栏显隐开关。 -->
        <button
          type="button"
          class="ai-chat-icon"
          :title="t('vocab.openPanel')"
          :aria-label="t('vocab.openPanel')"
          @click="layoutStore.OPEN_RIGHT_PANEL('vocab')"
        >
          ☆
        </button>
        <!-- 显隐由标题栏开关管（与左栏同范式），面板内不放关闭钮。 -->
        <button
          type="button"
          class="ai-chat-icon"
          :title="t('ai.chatClear')"
          :aria-label="t('ai.chatClear')"
          @click="onNewChat"
        >
          +
        </button>
        <button
          type="button"
          class="ai-chat-icon"
          :title="t('ai.chatOpenSettings')"
          :aria-label="t('ai.chatOpenSettings')"
          @click="openAiSettings('ai-chat')"
        >
          ⚙
        </button>
        <button
          type="button"
          class="ai-chat-icon"
          :title="t('ai.chatUpgrade')"
          :aria-label="t('ai.chatUpgrade')"
          @click="onUpgrade"
        >
          ⚡
        </button>
      </span>
    </div>

    <!-- 会话标签页（CodeBuddy 同款）：首问自动命名，双击改名，✕ 关闭，
         流式中的会话亮小圆点。单空会话时整行隐藏（英雄区即空态）。 -->
    <div
      v-if="showTabs"
      class="ai-chat-tabs mt-scroll-area"
    >
      <div
        v-for="s in aiChat.sessions"
        :key="s.id"
        class="ai-chat-tab"
        :class="{ 'ai-chat-tab--active': s.id === aiChat.activeSessionId }"
        :title="s.title || t('ai.chatClear')"
        @click="aiChat.switchSession(s.id)"
        @dblclick="onTabDblClick(s, $event)"
      >
        <template v-if="renamingId === s.id">
          <input
            v-model="renameDraft"
            class="ai-chat-tab-rename"
            :aria-label="t('ai.chatRename')"
            @keydown.enter.prevent="commitRename(s.id)"
            @keydown.esc.prevent="renamingId = ''"
            @blur="commitRename(s.id)"
            @click.stop
            @dblclick.stop
          >
        </template>
        <template v-else>
          <span
            v-if="s.streamingRequestId"
            class="ai-chat-tab-dot"
          />
          <span class="ai-chat-tab-title">{{ s.title || t('ai.chatClear') }}</span>
          <button
            type="button"
            class="ai-chat-icon ai-chat-tab-close"
            :title="t('ai.chatCloseSession')"
            :aria-label="t('ai.chatCloseSession')"
            @click.stop="aiChat.closeSession(s.id)"
          >
            ✕
          </button>
        </template>
      </div>
    </div>

    <div
      ref="bodyEl"
      class="ai-chat-body mt-scroll-area"
      @scroll="onBodyScroll"
    >
      <template v-if="session.messages.length">
        <div
          v-for="(msg, index) in session.messages"
          :key="index"
          class="ai-chat-msg"
          :class="`ai-chat-msg--${msg.role}`"
        >
          <div
            class="ai-chat-bubble"
            :class="{ 'ai-chat-bubble--failed': msg.failed }"
          >
            <AiChatMessageView
              :role="msg.role"
              :content="msg.content"
              :streaming="isStreaming(msg, index, session.messages.length)"
              :failed="msg.failed"
            />
          </div>
        </div>
      </template>
      <div
        v-else
        class="ai-chat-hero"
      >
        <div class="ai-chat-hero-glow" />
        <img
          class="ai-chat-hero-logo"
          :src="logoUrl"
          alt=""
        >
        <h3 class="ai-chat-hero-title">
          {{ t('ai.chatHeroTitle') }}
        </h3>
        <p class="ai-chat-hero-sub">
          {{ t('ai.chatHeroSubtitle') }}
        </p>
        <div class="ai-chat-welcome">
          <p class="ai-chat-welcome-title">
            ⚡ {{ t('ai.chatWelcomeTitle') }}
          </p>
          <ul>
            <li>{{ t('ai.chatWelcomeSelection') }}</li>
            <li>{{ t('ai.chatWelcomeAsk') }}</li>
            <li>{{ t('ai.chatWelcomeUpgrade') }}</li>
          </ul>
        </div>
      </div>
    </div>

    <!-- 输入卡（CodeBuddy composer 同款）：圆角描边卡，芯片行 + textarea +
         控件行都在卡内；`/` 快捷命令菜单浮在卡上方。 -->
    <div class="ai-chat-composer">
      <div
        v-if="session.contextSelection"
        class="ai-chat-ctx"
        :title="session.contextSelection"
      >
        <span class="ai-chat-ctx-tag">{{ t('ai.chatContext') }}</span>
        <span class="ai-chat-ctx-text">{{ ctxExcerpt }}</span>
        <button
          type="button"
          class="ai-chat-icon"
          :title="t('ai.chatClearContext')"
          :aria-label="t('ai.chatClearContext')"
          @click="aiChat.clearContext()"
        >
          ✕
        </button>
      </div>
      <textarea
        ref="inputEl"
        v-model="draft"
        class="ai-chat-input"
        rows="1"
        :placeholder="t('ai.chatPlaceholder')"
        @keydown="onKeydown"
      />
      <div class="ai-chat-controls">
        <!-- 模型芯片：BYOK 轨就地弹出候选列表（CodeBuddy composer 同款交互），
             文枢轨模型由服务端定，仍回供给设置。 -->
        <div
          ref="modelPickerEl"
          class="ai-chat-model-picker"
        >
          <button
            type="button"
            class="ai-chat-chip"
            :title="isWenshu ? t('ai.chatWenshuTip') : t('ai.chatModelSwitchTip')"
            :aria-expanded="modelMenuOpen"
            @click="toggleModelMenu"
          >
            <span class="ai-chat-chip-dot" />{{ isWenshu ? t('ai.chatWenshuChip') : (modelName || t('ai.chatOpenSettings')) }}
            <span
              v-if="!isWenshu"
              class="ai-chat-chip-caret"
              aria-hidden="true"
            >⌄</span>
          </button>
          <div
            v-if="modelMenuOpen && !isWenshu"
            class="ai-chat-model-menu"
          >
            <div class="ai-chat-model-menu-head">
              {{ t('aiPref.model') }}
            </div>
            <button
              v-for="option in modelOptions"
              :key="option"
              type="button"
              class="ai-chat-model-menu-item"
              :class="{ 'ai-chat-model-menu-item--active': option === modelName }"
              @click="onPickModel(option)"
            >
              <span class="ai-chat-model-menu-check">{{ option === modelName ? '✓' : '' }}</span>
              <span class="ai-chat-model-menu-label">{{ option }}</span>
            </button>
            <button
              type="button"
              class="ai-chat-model-menu-item ai-chat-model-menu-item--custom"
              @click="onCustomModel"
            >
              <span class="ai-chat-model-menu-check">+</span>
              <span class="ai-chat-model-menu-label">{{ t('ai.custom') }}</span>
            </button>
          </div>
        </div>
        <span class="ai-chat-controls-spring" />
        <!-- 流式期间发送=排队下一问（store 单槽），停止随时可点。 -->
        <button
          v-if="session.streamingRequestId"
          type="button"
          class="ai-chat-icon ai-chat-stop"
          :title="t('ai.chatStop')"
          :aria-label="t('ai.chatStop')"
          @click="aiChat.cancel()"
        >
          ⏹
        </button>
        <button
          type="button"
          class="ai-chat-send"
          :disabled="!canSend"
          :title="session.streamingRequestId ? t('ai.chatQueueTip') : undefined"
          :aria-label="t('ai.chatSend')"
          @click="onSend"
        >
          ➤
        </button>
      </div>
      <div
        v-if="slashVisible"
        class="ai-chat-menu"
      >
        <button
          v-for="(item, i) in slashItems"
          :key="item.id"
          type="button"
          class="ai-chat-menu-item"
          :class="{ 'ai-chat-menu-item--active': i === slashIndex }"
          @mouseenter="slashIndex = i"
          @mousedown.prevent="pickSlash(item)"
        >
          {{ item.label }}
        </button>
        <p
          v-if="!slashItems.length"
          class="ai-chat-menu-empty"
        >
          {{ t('ai.chatSlashTip') }}
        </p>
      </div>
    </div>
    <p class="ai-chat-disclaimer">
      {{ t('ai.chatDisclaimer') }}
    </p>

    <!-- 拖拽手柄：模板直绑（onMounted querySelector 在 v-if/v-show 时序下不稳），
         命中区 8px 覆盖边界，hover 提示可拖。 -->
    <div
      class="ai-chat-drag"
      :title="t('ai.chatDragResize')"
      @mousedown="onDragStart"
    />
  </div>
</template>

<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import { useI18n } from 'vue-i18n'
import { ElMessage } from 'element-plus'
import { useLayoutStore } from '@/store/layout'
import { usePreferencesStore } from '@/store/preferences'
import { useAiChatStore, type AiChatSession, type AiChatMessage } from '@/store/aiChat'
import { useProjectStore } from '@/store/project'
import AiChatMessageView from './AiChatMessage.vue'
import {
  AI_MODEL_PRESETS, DEFAULT_AI_PROVIDER, VISIBLE_EXTERNAL_AGENT_IDS,
  isExternalAgentVisible, type AiQuotaInfo
} from '@shared/types/ai'
// 官网页头同款篆书「文」印章（wenlan-site/wen-seal.png，红底象形篆书）。
import logoUrl from '../../assets/images/wen-seal.png'

defineProps<{ hidden?: boolean }>()
const { t } = useI18n()
const layoutStore = useLayoutStore()
const preferencesStore = usePreferencesStore()
const aiChat = useAiChatStore()
const projectStore = useProjectStore()
const session = computed<AiChatSession>(() => aiChat.activeSession)
const chatBarEl = ref<HTMLElement | null>(null)
const bodyEl = ref<HTMLElement | null>(null)
const inputEl = ref<HTMLTextAreaElement | null>(null)
const draft = ref('')
/** 粘底：距底不足阈值才自动跟随流式输出；用户上滚即停，不抢滚动条。 */
const stickBottom = ref(true)

// 右栏永远让出 in-app title bar：geek 模式顶部 32px 是透明标题栏的拖拽热区 +
// 窗口控制按钮（右上角），头部按钮放那里点不到——这与左栏不同（左栏头部在
// 左上角，不在窗口控件带里，geek 通顶无碍）。
const topInset = computed<string>(() => 'var(--titleBarHeight)')

const finalWidth = computed<number>(() => {
  const live = layoutStore.aiChatWidthLive
  if (live != null) return Math.min(Math.max(live, 320), 620)
  return Number(layoutStore.aiChatWidth)
})

/**
 * 该消息是否正在流式追加：仅会话有在途请求时的最后一条 assistant 消息
 * 处于 streaming。流式期间用轻量渲染、done 后由消息组件挂只读 muya。
 */
const isStreaming = (msg: AiChatMessage, index: number, count: number): boolean =>
  Boolean(session.value.streamingRequestId) &&
  msg.role === 'assistant' && index === count - 1

const ctxExcerpt = computed<string>(() => {
  const text = session.value.contextSelection.replace(/\s+/g, ' ').trim()
  return text.length > 80 ? `${text.slice(0, 80)}…` : text
})

const modelName = computed<string>(() => preferencesStore.aiProvider?.model || '')

// ---------------------------------------------------------------------------
// 模型芯片下拉（CodeBuddy composer 同款交互）：就地列出可切换的 model。
// 只改 model 字段——baseURL / key 属用户自配，换别家模型却沿用旧 key + 旧地址
// 必然请求失败；任意其它模型仍在设置页手填，并置顶显示避免看不到已生效项。
const modelPickerEl = ref<HTMLElement | null>(null)
const modelMenuOpen = ref(false)
const modelOptions = computed<string[]>(() => {
  const current = modelName.value
  const extras = current && !AI_MODEL_PRESETS.includes(current) ? [current] : []
  return [...extras, ...AI_MODEL_PRESETS]
})

const toggleModelMenu = (): void => {
  if (isWenshu.value) {
    openAiSettings('ai-mode')
    return
  }
  modelMenuOpen.value = !modelMenuOpen.value
}

const onPickModel = (model: string): void => {
  modelMenuOpen.value = false
  if (!model || model === modelName.value) return
  preferencesStore.SET_SINGLE_PREFERENCE({
    type: 'aiProvider',
    value: { ...(preferencesStore.aiProvider ?? DEFAULT_AI_PROVIDER), model }
  })
  ElMessage.success(`${t('aiPref.model')}: ${model}`)
}

const onCustomModel = (): void => {
  modelMenuOpen.value = false
  openAiSettings('ai-model')
}

const onModelMenuOutside = (event: MouseEvent): void => {
  if (!modelMenuOpen.value) return
  if (modelPickerEl.value?.contains(event.target as Node)) return
  modelMenuOpen.value = false
}
const onModelMenuKeydown = (event: KeyboardEvent): void => {
  if (event.key === 'Escape') modelMenuOpen.value = false
}
onMounted(() => {
  document.addEventListener('mousedown', onModelMenuOutside, true)
  document.addEventListener('keydown', onModelMenuKeydown, true)
})
onBeforeUnmount(() => {
  document.removeEventListener('mousedown', onModelMenuOutside, true)
  document.removeEventListener('keydown', onModelMenuKeydown, true)
})

// 文枢纽额度展示（P1）：仅 wenshu 模式显示，进入时拉一次；点击可刷新。
const isWenshu = computed<boolean>(() => preferencesStore.aiProvider?.mode === 'wenshu')
const quota = ref<AiQuotaInfo | null>(null)
const quotaText = computed<string>(() => {
  if (!quota.value) return ''
  const p = quota.value.personal
  return `${(p.granted - p.used).toLocaleString()} ${t('aiPref.personalRemaining')}`
})
const refreshQuota = async (): Promise<void> => {
  if (!isWenshu.value) return
  try { quota.value = await window.electron.ai.quota() } catch { quota.value = null }
}
void refreshQuota()

/** 排队只收一个槽：已有排队时按钮禁用，避免多连发打满列表。 */
const canSend = computed<boolean>(() =>
  Boolean(draft.value.trim()) && !session.value.pendingAsk
)

const scrollToBottom = (smooth = false): void => {
  const el = bodyEl.value
  if (!el) return
  el.scrollTo({ top: el.scrollHeight, behavior: smooth ? 'smooth' : 'auto' })
}

const onBodyScroll = (): void => {
  const el = bodyEl.value
  if (!el) return
  stickBottom.value = el.scrollHeight - el.scrollTop - el.clientHeight < 48
}

const onNewChat = (): void => {
  aiChat.newChat()
  renamingId.value = ''
  stickBottom.value = true
}

// ---------------------------------------------------------------------------
// 会话标签页：双击改名（CLI /rename 同款），Enter/blur 提交。
const showTabs = computed<boolean>(() =>
  aiChat.sessions.length > 1 || Boolean(session.value?.title)
)
const renamingId = ref('')
const renameDraft = ref('')

const onTabDblClick = async (s: AiChatSession, event: MouseEvent): Promise<void> => {
  renamingId.value = s.id
  renameDraft.value = s.title
  await nextTick()
  const input = (event.currentTarget as HTMLElement | null)?.querySelector('input')
  input?.focus()
  input?.select()
}

const commitRename = (id: string): void => {
  if (renamingId.value !== id) return
  aiChat.renameSession(id, renameDraft.value)
  renamingId.value = ''
}

// ---------------------------------------------------------------------------
// `/` 快捷命令菜单（CodeBuddy composer-menu 同款）：以 `/` 开头弹出，
// 输入过滤，↑↓ 选、Enter 确认、Esc 关闭。
interface SlashItem { id: string; label: string; run: () => void }
const slashOpen = ref(false)
const slashDismissed = ref(false)
const slashIndex = ref(0)

const copyLastAnswer = (): void => {
  const last = [...session.value.messages].reverse().find(m => m.role === 'assistant' && !m.failed)
  if (!last) return
  void window.electron.clipboard.writeText(last.content)
}

const openAiSettings = (anchor?: string): void => {
  window.electron.ipcRenderer.send('mt::open-setting-window', 'ai', anchor)
}

const slashItems = computed<SlashItem[]>(() => {
  const items: SlashItem[] = [
    { id: 'new', label: t('ai.chatClear'), run: onNewChat },
    { id: 'ctx', label: t('ai.chatClearContext'), run: () => aiChat.clearContext() },
    { id: 'copy', label: t('ai.chatCopyAnswer'), run: copyLastAnswer },
    { id: 'upgrade', label: t('ai.chatUpgrade'), run: onUpgrade },
    { id: 'settings', label: t('ai.chatOpenSettings'), run: () => openAiSettings('ai-chat') }
  ]
  const query = draft.value.slice(1).trim().toLowerCase()
  return query ? items.filter(item => item.label.toLowerCase().includes(query)) : items
})

const slashVisible = computed<boolean>(() =>
  slashOpen.value && !slashDismissed.value && slashItems.value.length > 0
)

watch(() => draft.value, value => {
  slashDismissed.value = false
  if (value.trim().startsWith('/')) {
    if (!slashOpen.value) slashIndex.value = 0
    slashOpen.value = true
  } else {
    slashOpen.value = false
  }
  if (slashIndex.value >= slashItems.value.length) slashIndex.value = 0
})

const pickSlash = (item: SlashItem): void => {
  draft.value = ''
  slashOpen.value = false
  item.run()
}

// ---------------------------------------------------------------------------
// 发送 / 滚动跟随
const scrollToSessionBottom = (): void => {
  if (!stickBottom.value) return
  nextTick(() => scrollToBottom())
}

// 流式追加不改 messages.length，最后一条的 content 也要盯，否则视图停原地。
const lastContent = computed<string>(() => {
  const messages = session.value.messages
  return messages[messages.length - 1]?.content ?? ''
})
watch([() => session.value.messages.length, lastContent], scrollToSessionBottom)

// 切换会话：恢复粘底并落到底部（每个会话各自的阅读位置不追溯）。
watch(() => aiChat.activeSessionId, () => {
  stickBottom.value = true
  nextTick(() => scrollToBottom())
})

// 打开（含浮窗意图入口拉起）即聚焦输入框，省一次点击。
watch(() => layoutStore.showAiChat, async visible => {
  if (!visible) return
  stickBottom.value = true
  await nextTick()
  inputEl.value?.focus()
})

const onUpgrade = async (): Promise<void> => {
  const dir = projectStore.GET_ROOT_DIRECTORY()
  // 存量 defaultAgentId 可能指向已隐藏的 agent：回落到第一个可见项。
  const agentId = isExternalAgentVisible(preferencesStore.defaultAgentId)
    ? preferencesStore.defaultAgentId
    : (VISIBLE_EXTERNAL_AGENT_IDS[0] || '')
  const result = await aiChat.upgradeToExternal(dir, agentId)
  if (!result.ok) {
    ElMessage.warning(result.message || t('ai.launchFailed'))
  }
}

const onKeydown = (event: KeyboardEvent): void => {
  // 中文输入法选词确认也走 keydown Enter，误守卫会发半截拼音。
  if (event.isComposing) return
  if (slashVisible.value) {
    const count = slashItems.value.length
    if (event.key === 'ArrowDown') {
      event.preventDefault()
      slashIndex.value = (slashIndex.value + 1) % count
      return
    }
    if (event.key === 'ArrowUp') {
      event.preventDefault()
      slashIndex.value = (slashIndex.value - 1 + count) % count
      return
    }
    if (event.key === 'Enter') {
      event.preventDefault()
      pickSlash(slashItems.value[slashIndex.value])
      return
    }
    if (event.key === 'Escape') {
      event.preventDefault()
      slashDismissed.value = true
      return
    }
  }
  if (event.key === 'Enter') {
    if (event.shiftKey) return
    event.preventDefault()
    onSend()
  }
}

const onSend = (): void => {
  const text = draft.value.trim()
  if (!text || session.value.pendingAsk || slashVisible.value) return
  draft.value = ''
  stickBottom.value = true
  void aiChat.ask(text)
}

const onDragStart = (event: MouseEvent): void => {
  // 右栏在窗口右侧：向左拖（clientX 减小）变宽。
  // 手柄是透明 div，mousedown 不拦截默认行为就会在下面的右栏内容里起一次
  // 原生文本选区——拖完一片文字被选中。拦掉默认 + 拖拽期间禁选，松手恢复。
  event.preventDefault()
  const dragEl = event.currentTarget as HTMLElement
  const startX = event.clientX
  const startWidth = Number(layoutStore.aiChatWidth)
  let currentWidth = startWidth

  const onMouseMove = (moveEvent: MouseEvent): void => {
    currentWidth = startWidth + (startX - moveEvent.clientX)
    layoutStore.aiChatWidthLive = currentWidth
  }
  const onMouseUp = (): void => {
    document.removeEventListener('mousemove', onMouseMove, false)
    document.removeEventListener('mouseup', onMouseUp, false)
    document.body.style.cursor = ''
    document.body.style.userSelect = ''
    dragEl.classList.remove('dragging')
    layoutStore.SET_AI_CHAT_WIDTH(currentWidth)
  }
  document.body.style.cursor = 'col-resize'
  document.body.style.userSelect = 'none'
  dragEl.classList.add('dragging')
  document.addEventListener('mousemove', onMouseMove, false)
  document.addEventListener('mouseup', onMouseUp, false)
}
</script>

<style scoped>
.ai-chat-bar {
  display: flex;
  flex-direction: column;
  flex-shrink: 0;
  flex-grow: 0;
  min-width: 320px;
  max-width: 620px;
  color: var(--editorColor);
  background: var(--sideBarBgColor);
  border-left: 1px solid var(--itemBgColor);
  position: relative;
  min-height: 0;
}

.ai-chat-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  height: 36px;
  flex-shrink: 0;
  padding: 0 10px 0 14px;
  border-bottom: 1px solid var(--itemBgColor);
}

.ai-chat-title {
  font-size: 13px;
  font-weight: 600;
}

.ai-chat-quota {
  flex: 1;
  text-align: center;
  font-size: 11px;
  color: var(--secondaryTextColor);
  cursor: pointer;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.ai-chat-actions {
  display: flex;
  gap: 2px;
}

.ai-chat-icon {
  border: 0;
  background: transparent;
  color: var(--editorColor50);
  font-size: 12px;
  padding: 2px 6px;
  border-radius: 4px;
  cursor: pointer;
}

.ai-chat-icon:hover {
  background: var(--itemBgColor);
}

/* 会话标签页：30px 一行，横向滚动，active 底线用主题色。 */
.ai-chat-tabs {
  display: flex;
  align-items: stretch;
  flex-shrink: 0;
  gap: 2px;
  height: 30px;
  padding: 0 8px;
  border-bottom: 1px solid var(--itemBgColor);
  overflow-x: auto;
  overflow-y: hidden;
  scrollbar-width: none;
}

.ai-chat-tabs::-webkit-scrollbar {
  display: none;
}

.ai-chat-tab {
  display: flex;
  align-items: center;
  gap: 4px;
  max-width: 150px;
  min-width: 0;
  padding: 0 4px 0 10px;
  border-radius: 6px 6px 0 0;
  border-bottom: 2px solid transparent;
  color: var(--editorColor50);
  font-size: 12px;
  cursor: pointer;
  user-select: none;
  flex-shrink: 0;
}

.ai-chat-tab--active {
  color: var(--editorColor);
  background: var(--itemBgColor);
  border-bottom-color: var(--themeColor, #409eff);
}

.ai-chat-tab-title {
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.ai-chat-tab-dot {
  flex-shrink: 0;
  width: 6px;
  height: 6px;
  border-radius: 50%;
  background: var(--themeColor, #409eff);
  animation: ai-chat-pulse 1.2s ease-in-out infinite;
}

@keyframes ai-chat-pulse {
  50% {
    opacity: 0.35;
  }
}

.ai-chat-tab-close {
  flex-shrink: 0;
  font-size: 10px;
  padding: 1px 3px;
  opacity: 0;
}

.ai-chat-tab:hover .ai-chat-tab-close,
.ai-chat-tab--active .ai-chat-tab-close {
  opacity: 1;
}

.ai-chat-tab-rename {
  width: 100%;
  min-width: 0;
  border: 1px solid var(--themeColor, #409eff);
  border-radius: 3px;
  background: transparent;
  color: var(--editorColor);
  font-size: 12px;
  padding: 1px 4px;
  outline: none;
}

.ai-chat-body {
  flex: 1;
  min-height: 0;
  /* 只写 overflow-y:auto 时，浏览器会把默认 visible 的 overflow-x 计算成
     auto，空态辉光（.ai-chat-hero-glow，宽 130%）按比例左右各溢出 15%，
     于是恒定撑出一条水平滚动条——且按百分比溢出，与侧栏宽度无关。
     对话内容本就换行，代码块自带 overflow-x:auto，这里显式禁横向滚动。 */
  overflow-x: hidden;
  overflow-y: auto;
  padding: 12px 14px;
}

/* 空态英雄区（CodeBuddy stack-hero 同款）：辉光 + logo + 大标题 + 欢迎卡。 */
.ai-chat-hero {
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  height: 100%;
  position: relative;
  text-align: center;
  padding: 16px 8px;
}

.ai-chat-hero-glow {
  position: absolute;
  bottom: 15%;
  left: 50%;
  transform: translateX(-50%);
  width: 130%;
  height: 180px;
  background: radial-gradient(ellipse at center, var(--themeColor, #409eff), transparent 68%);
  opacity: 0.1;
  pointer-events: none;
}

.ai-chat-hero-logo {
  width: 44px;
  height: 44px;
  /* 印章 SVG 自带 rx=10 圆角，不再叠加 CSS 裁切。 */
  margin-bottom: 12px;
  opacity: 0.9;
}

.ai-chat-hero-title {
  margin: 0 0 6px;
  font-size: 19px;
  font-weight: 600;
}

.ai-chat-hero-sub {
  margin: 0 0 18px;
  color: var(--editorColor50);
  font-size: 12.5px;
  line-height: 1.7;
}

.ai-chat-welcome {
  position: relative;
  width: 100%;
  max-width: 300px;
  border: 1px solid var(--itemBgColor);
  border-radius: 10px;
  background: var(--floatBgColor, var(--itemBgColor));
  padding: 10px 14px;
  text-align: left;
}

.ai-chat-welcome-title {
  margin: 0 0 6px;
  font-size: 12.5px;
  font-weight: 600;
}

.ai-chat-welcome ul {
  margin: 0;
  padding-left: 18px;
}

.ai-chat-welcome li {
  color: var(--editorColor50);
  font-size: 12px;
  line-height: 1.9;
}

.ai-chat-placeholder {
  color: var(--editorColor50);
  font-size: 12px;
  line-height: 1.7;
}

.ai-chat-ctx {
  display: flex;
  align-items: center;
  gap: 6px;
  margin-bottom: 8px;
  padding: 6px 8px;
  border: 1px solid var(--itemBgColor);
  border-radius: 8px;
  background: var(--floatBgColor, transparent);
  font-size: 12px;
}

.ai-chat-ctx-tag {
  flex-shrink: 0;
  color: var(--themeColor, #409eff);
  font-size: 11px;
}

.ai-chat-ctx-text {
  flex: 1;
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  color: var(--editorColor50);
}

.ai-chat-msg {
  display: flex;
  margin-bottom: 10px;
}

.ai-chat-msg--user {
  justify-content: flex-end;
}

.ai-chat-msg--assistant {
  justify-content: flex-start;
}

/* CodeBuddy web-ui 气泡令牌：radius 16px。 */
.ai-chat-bubble {
  max-width: 88%;
  padding: 8px 12px;
  border-radius: 16px;
  font-size: 12.5px;
  line-height: 1.7;
  word-break: break-word;
}

.ai-chat-msg--user .ai-chat-bubble {
  background: var(--selectionBgColor, rgba(64, 158, 255, 0.12));
}

.ai-chat-msg--assistant .ai-chat-bubble {
  background: var(--itemBgColor);
}

/* 挂了只读 muya 的气泡：正文写作列需要稳定宽度，不能被 flex 挤成竖排。 */
.ai-chat-bubble:has(.ai-chat-muya) {
  width: 100%;
  max-width: 100%;
}

.ai-chat-bubble--failed {
  color: var(--deleteColor, #f56c6c);
}

/* 输入卡：圆角描边 + 软投影，芯片行/textarea/控件行都装卡内。 */
.ai-chat-composer {
  position: relative;
  flex-shrink: 0;
  margin: 10px 12px 0;
  padding: 8px 10px;
  border: 1px solid var(--itemBgColor);
  border-radius: 16px;
  background: var(--floatBgColor, var(--itemBgColor));
  box-shadow: 0 4px 16px rgba(0, 0, 0, 0.08);
  display: flex;
  flex-direction: column;
  gap: 8px;
}

.ai-chat-input {
  width: 100%;
  box-sizing: border-box;
  border: 0;
  background: transparent;
  color: var(--editorColor);
  font-size: 12.5px;
  padding: 2px 4px;
  outline: none;
  /* 自增高（field-sizing，Chromium 123+）：Enter 发送 / Shift+Enter 换行。 */
  resize: none;
  field-sizing: content;
  min-height: 22px;
  max-height: 120px;
  /* 同 .ai-chat-body：只写 overflow-y 会让 overflow-x 计算成 auto，
     长单行输入时冒出一条水平滚动条。横向一律禁，纵向长文仍可滚。 */
  overflow-x: hidden;
  overflow-y: auto;
  line-height: 1.5;
  font-family: inherit;
}

.ai-chat-controls {
  display: flex;
  align-items: center;
  gap: 6px;
}

.ai-chat-controls-spring {
  flex: 1;
}

/* 功能芯片（CodeBuddy composer-chip 同款）：低底色圆角小胶囊。 */
.ai-chat-chip {
  display: inline-flex;
  align-items: center;
  gap: 5px;
  max-width: 100%;
  border: 0;
  border-radius: 999px;
  background: var(--itemBgColor);
  color: var(--editorColor50);
  font-size: 11.5px;
  padding: 4px 10px;
  cursor: pointer;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.ai-chat-chip:hover {
  color: var(--editorColor);
}

.ai-chat-chip-dot {
  flex-shrink: 0;
  width: 6px;
  height: 6px;
  border-radius: 50%;
  background: var(--themeColor, #409eff);
}

.ai-chat-chip-caret {
  flex-shrink: 0;
  margin-left: 1px;
  font-size: 10px;
  line-height: 1;
  opacity: 0.65;
}

/* 模型选择器：浮层锚在芯片上方（与 `/` 菜单同侧），只占控件行左侧。 */
.ai-chat-model-picker {
  position: relative;
  display: inline-flex;
  max-width: 60%;
  min-width: 0;
}

.ai-chat-model-menu {
  position: absolute;
  left: 0;
  bottom: calc(100% + 8px);
  width: max-content;
  min-width: 190px;
  max-width: 260px;
  max-height: 280px;
  overflow-y: auto;
  border: 1px solid var(--itemBgColor);
  border-radius: 10px;
  background: var(--floatBgColor, var(--sideBarBgColor));
  box-shadow: 0 8px 24px rgba(0, 0, 0, 0.16);
  padding: 5px;
  z-index: 40;
}

.ai-chat-model-menu-head {
  padding: 4px 9px 6px;
  color: var(--editorColor50);
  font-size: 11px;
  border-bottom: 1px solid var(--itemBgColor);
  margin-bottom: 3px;
}

.ai-chat-model-menu-item {
  display: flex;
  align-items: center;
  gap: 6px;
  width: 100%;
  border: 0;
  border-radius: 6px;
  background: transparent;
  color: var(--editorColor);
  font-size: 12px;
  padding: 6px 9px;
  text-align: left;
  cursor: pointer;
}

.ai-chat-model-menu-item:hover {
  background: var(--itemBgColor);
}

.ai-chat-model-menu-item--active {
  color: var(--themeColor, #409eff);
}

.ai-chat-model-menu-check {
  flex-shrink: 0;
  width: 12px;
  color: var(--themeColor, #409eff);
  font-size: 11px;
}

.ai-chat-model-menu-label {
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.ai-chat-model-menu-item--custom {
  margin-top: 3px;
  border-top: 1px solid var(--itemBgColor);
  border-radius: 0 0 6px 6px;
  color: var(--editorColor50);
}

.ai-chat-stop {
  color: var(--deleteColor, #f56c6c);
}

.ai-chat-send {
  flex-shrink: 0;
  width: 28px;
  height: 28px;
  border: 0;
  border-radius: 8px;
  background: var(--themeColor, #409eff);
  color: #fff;
  font-size: 13px;
  cursor: pointer;
  line-height: 1;
  padding: 0;
}

.ai-chat-send:disabled {
  opacity: 0.4;
  cursor: not-allowed;
}

/* `/` 快捷命令菜单：浮在输入卡上方。 */
.ai-chat-menu {
  position: absolute;
  left: 8px;
  right: 8px;
  bottom: calc(100% + 6px);
  max-height: 220px;
  overflow-y: auto;
  border: 1px solid var(--itemBgColor);
  border-radius: 10px;
  background: var(--floatBgColor, var(--sideBarBgColor));
  box-shadow: 0 6px 20px rgba(0, 0, 0, 0.12);
  padding: 4px;
  z-index: 30;
}

.ai-chat-menu-item {
  display: block;
  width: 100%;
  border: 0;
  border-radius: 6px;
  background: transparent;
  color: var(--editorColor);
  font-size: 12px;
  padding: 6px 10px;
  text-align: left;
  cursor: pointer;
}

.ai-chat-menu-item--active {
  background: var(--itemBgColor);
}

.ai-chat-menu-empty {
  margin: 0;
  padding: 6px 10px;
  color: var(--editorColor50);
  font-size: 12px;
}

.ai-chat-disclaimer {
  flex-shrink: 0;
  margin: 0;
  padding: 4px 0 6px;
  text-align: center;
  color: var(--editorColor50);
  opacity: 0.75;
  font-size: 11px;
}

/* 拖拽手柄贴在左边缘，与左栏 drag-bar 对称；8px 命中区 + 纺锤形高亮线。
   高亮视觉与左栏 sideBar / 生词本 vocabularyPanel 完全一致：2px 薄荷绿
   （#6ed2bc），中段最粗最浓、两端沿椭圆曲线收细淡出，默认隐藏，
   hover/dragging 浮现。 */
.ai-chat-drag {
  position: absolute;
  top: 0;
  left: -4px;
  width: 8px;
  height: 100%;
  cursor: col-resize;
  z-index: 20;
}

.ai-chat-drag::after {
  content: '';
  position: absolute;
  left: 3px;
  top: 0;
  bottom: 0;
  width: 2px;
  background: linear-gradient(
    to bottom,
    rgba(110, 210, 188, 0.18) 0%,
    rgba(110, 210, 188, 1) 32%,
    rgba(110, 210, 188, 1) 68%,
    rgba(110, 210, 188, 0.18) 100%
  );
  clip-path: ellipse(50% 50% at 50% 50%);
  opacity: 0;
  transition: opacity 0.15s ease;
}

.ai-chat-drag:hover::after,
.ai-chat-drag.dragging::after {
  opacity: 1;
}
</style>
