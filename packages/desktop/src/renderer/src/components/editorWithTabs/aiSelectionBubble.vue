<template>
  <Teleport to="body">
    <div
      v-if="visible"
      ref="bubbleRef"
      class="ai-selection-bubble"
      :class="{
        'ai-selection-bubble--result': previewOpen,
        'ai-selection-bubble--narrow': isNarrow,
        'ai-selection-bubble--dragging': dragging,
        'ai-selection-bubble--resizing': resizing
      }"
      :style="bubbleStyle"
      @mousedown="onRootMousedown"
    >
      <template v-if="!previewOpen">
        <div class="ai-bubble-actions">
          <button
            v-if="!isNarrow"
            type="button"
            class="ai-bubble-btn"
            :title="t('ai.copy')"
            @click="onCopy"
          >
            {{ t('ai.copy') }}
          </button>
          <span
            v-if="!isNarrow"
            class="ai-bubble-divider"
            aria-hidden="true"
          />
          <button
            v-for="item in visibleIntents"
            :key="item.id"
            type="button"
            class="ai-bubble-btn"
            :title="t(item.labelKey)"
            @click="onIntent(item.id)"
          >
            {{ t(item.labelKey) }}
          </button>
          <template v-if="!isNarrow">
            <span
              class="ai-bubble-divider"
              aria-hidden="true"
            />
            <button
              type="button"
              class="ai-bubble-btn ai-bubble-btn--agent"
              :title="t('ai.agent')"
              @click="onAgent"
            >
              ⚡ {{ t('ai.agent') }}
            </button>
            <select
              v-if="agents.length"
              class="ai-bubble-agent"
              :value="agentId"
              :title="t('aiPref.defaultAgent')"
              @mousedown.prevent.stop="openAgentPicker"
              @change="onAgentChange"
            >
              <option
                v-for="agent in agents"
                :key="agent.id"
                :value="agent.id"
                :disabled="!agent.available"
              >
                {{ agent.label || agent.id }}
              </option>
            </select>
          </template>
          <button
            type="button"
            class="ai-bubble-btn ai-bubble-btn--icon"
            :title="t('ai.close')"
            @click="$emit('close')"
          >
            ✕
          </button>
        </div>
        <div
          v-if="customOpen"
          class="ai-bubble-custom"
        >
          <el-input
            v-model="customText"
            size="mini"
            :placeholder="t('ai.customPlaceholder')"
            @keyup.enter="onCustomConfirm"
          />
          <button
            type="button"
            class="ai-bubble-btn"
            @click="onCustomConfirm"
          >
            {{ t('common.ok') }}
          </button>
        </div>
      </template>

      <div
        v-else
        class="ai-bubble-result"
      >
        <div
          class="ai-bubble-result-head"
          :title="t('ai.bubbleDragTip')"
          @mousedown="onDragStart"
        >
          <span class="ai-bubble-result-title">{{ resultTitle }}</span>
          <span
            class="ai-bubble-grip"
            aria-hidden="true"
          />
          <div class="ai-bubble-result-tools">
            <button
              v-if="previewIntent === 'lookup'"
              type="button"
              class="ai-bubble-icon ai-bubble-icon--vocab"
              :disabled="!lookupEntries.length || lookupLoading"
              :title="t('vocab.saveAll')"
              @mousedown.stop
              @click="onSaveAll"
            >
              ★
            </button>
            <button
              v-if="previewIntent === 'translate'"
              type="button"
              class="ai-bubble-icon"
              :title="speaking ? t('ai.bubbleStopSpeak') : t('ai.bubbleSpeak')"
              @mousedown.stop
              @click="onSpeak"
            >
              {{ speaking ? '■' : '🔊' }}
            </button>
            <button
              type="button"
              class="ai-bubble-icon"
              :title="t('ai.copy')"
              @mousedown.stop
              @click="onCopyAnswer"
            >
              ⧉
            </button>
            <button
              type="button"
              class="ai-bubble-icon"
              :title="t('ai.bubbleRegenerate')"
              @mousedown.stop
              @click="onRegenerate"
            >
              ↻
            </button>
            <button
              type="button"
              class="ai-bubble-icon"
              :title="t('ai.close')"
              @mousedown.stop
              @click="closePreview"
            >
              ✕
            </button>
          </div>
        </div>
        <div class="ai-bubble-result-body">
          <!-- 查词结果：标准词典词条（英文词 + 音标 + 词性 + 义项）。 -->
          <template v-if="previewIntent === 'lookup'">
            <!-- 英文选区含多个词：先让用户点选要查的词，再一次批量查。 -->
            <div
              v-if="selectionPick"
              class="ai-bubble-wordpick"
            >
              <div class="ai-bubble-wordpick-tip">
                {{ t('vocab.pickWords') }}
              </div>
              <div class="ai-bubble-chips">
                <button
                  v-for="word in selectionCandidates"
                  :key="word"
                  type="button"
                  class="ai-bubble-chip"
                  :class="{ 'ai-bubble-chip--selected': selectedCandidates.includes(word) }"
                  @mousedown.stop
                  @click="toggleCandidate(word)"
                >
                  {{ selectedCandidates.includes(word) ? '✓' : '+' }} {{ word }}
                </button>
              </div>
              <button
                type="button"
                class="ai-bubble-lookup-btn"
                :disabled="!selectedCandidates.length"
                @mousedown.stop
                @click="startLookup(selectedCandidates)"
              >
                {{ t('vocab.lookupSelected', { n: selectedCandidates.length }) }}
              </button>
            </div>
            <div
              v-else-if="lookupLoading"
              class="ai-bubble-thinking"
            >
              {{ t('ai.bubbleThinking') }}
            </div>
            <div
              v-else-if="lookupError"
              class="ai-bubble-answer ai-bubble-answer--failed"
            >
              {{ lookupError }}
            </div>
            <template v-else>
              <div
                v-for="entry in lookupEntries"
                :key="entry.word"
                class="ai-bubble-dict-entry"
              >
                <div class="ai-bubble-dict-head">
                  <span class="ai-bubble-dict-word">{{ entry.word }}</span>
                  <span
                    v-if="entry.phonetic"
                    class="ai-bubble-dict-phonetic"
                  >{{ entry.phonetic }}</span>
                  <span
                    v-if="entry.pos"
                    class="ai-bubble-dict-pos"
                  >{{ entry.pos }}</span>
                  <button
                    type="button"
                    class="ai-bubble-dict-save"
                    :class="{ 'ai-bubble-icon--saved': vocabulary.hasWord(entry.word) }"
                    :title="vocabulary.hasWord(entry.word) ? t('vocab.saved') : t('vocab.save')"
                    @mousedown.stop
                    @click="onSaveDefinition(entry)"
                  >
                    {{ vocabulary.hasWord(entry.word) ? '★' : '☆' }}
                  </button>
                </div>
                <div
                  v-for="(sense, index) in entry.senses"
                  :key="index"
                  class="ai-bubble-dict-sense"
                >
                  <span class="ai-bubble-dict-index">{{ index + 1 }}.</span>
                  <span class="ai-bubble-dict-def">{{ sense.def }}</span>
                  <div
                    v-if="sense.example"
                    class="ai-bubble-dict-example"
                  >
                    {{ sense.example }}
                  </div>
                </div>
              </div>
              <p
                v-if="lookupMissing.length"
                class="ai-bubble-dict-missing"
              >
                {{ t('vocab.lookupPartial', { words: lookupMissing.join('、') }) }}
              </p>
            </template>
          </template>
          <div
            v-else-if="resultAnswer && !resultAnswer.failed"
            class="ai-bubble-answer"
            v-html="renderMiniMarkdown(resultAnswer.content)"
          />
          <div
            v-else-if="resultAnswer && resultAnswer.failed"
            class="ai-bubble-answer ai-bubble-answer--failed"
          >
            {{ resultAnswer.content }}
          </div>
          <div
            v-else
            class="ai-bubble-thinking"
          >
            {{ t('ai.bubbleThinking') }}
          </div>
          <!-- 中文选区：从英文译文里挑出可收藏的英文词，多选后一次批量查词。 -->
          <div
            v-if="previewIntent === 'translate' && candidateWords.length"
            class="ai-bubble-wordpick"
          >
            <div class="ai-bubble-wordpick-tip">
              {{ t('vocab.pickWords') }}
            </div>
            <div class="ai-bubble-chips">
              <button
                v-for="word in candidateWords"
                :key="word"
                type="button"
                class="ai-bubble-chip"
                :class="{ 'ai-bubble-chip--selected': selectedCandidates.includes(word) }"
                @mousedown.stop
                @click="toggleCandidate(word)"
              >
                {{ selectedCandidates.includes(word) ? '✓' : '+' }} {{ word }}
              </button>
            </div>
            <button
              type="button"
              class="ai-bubble-lookup-btn"
              :disabled="!selectedCandidates.length || lookupLoading"
              @mousedown.stop
              @click="startLookup(selectedCandidates)"
            >
              {{ t('vocab.lookupSelected', { n: selectedCandidates.length }) }}
            </button>
          </div>
        </div>
        <p
          v-if="previewIntent !== 'lookup'"
          class="ai-bubble-context-tip"
        >
          {{ t('ai.bubbleContextTip') }}
        </p>
        <div
          v-if="previewIntent !== 'lookup'"
          class="ai-bubble-followups"
        >
          <button
            v-for="(question, index) in followups"
            :key="`${question}-${index}`"
            type="button"
            class="ai-bubble-followup"
            @click="onContinue(question)"
          >
            {{ question }}<span aria-hidden="true">→</span>
          </button>
          <span
            v-if="followupsLoading"
            class="ai-bubble-followups-loading"
          >
            {{ t('ai.bubbleSuggesting') }}
          </span>
        </div>
        <div
          v-if="previewIntent !== 'lookup'"
          class="ai-bubble-continue"
        >
          <input
            v-model="followDraft"
            type="text"
            class="ai-bubble-continue-input"
            :placeholder="t('ai.bubbleContinuePlaceholder')"
            @keydown.enter.prevent="onContinue(followDraft)"
          >
          <button
            type="button"
            class="ai-bubble-continue-send"
            :disabled="!followDraft.trim()"
            :title="t('ai.chatSend')"
            @click="onContinue(followDraft)"
          >
            ↑
          </button>
        </div>
        <div
          class="ai-bubble-resize"
          :title="t('ai.bubbleResizeTip')"
          @mousedown="onResizeStart"
        />
      </div>
    </div>
  </Teleport>
</template>

<script setup lang="ts">
import { computed, ref, watch, nextTick, onBeforeUnmount, toRaw } from 'vue'
import { useI18n } from 'vue-i18n'
import { ElMessage } from 'element-plus'
import type { AiChatIntent, AiDocMeta, AiExecContext, AiTaskIntent } from '@shared/types/ai'
import { CANDIDATE_LIMIT, WORD_LIMIT, type DictionaryDefinition } from '@shared/types/vocabulary'
import { useProjectStore } from '@/store/project'
import { usePreferencesStore } from '@/store/preferences'
import { useAiChatStore, type AiChatSession } from '@/store/aiChat'
import { useVocabularyStore } from '@/store/vocabulary'
import { useLayoutStore } from '@/store/layout'
import { renderMiniMarkdown } from '@/util/miniMarkdown'
import { computeAiResultPanelPosition, clampBubblePanelPosition, clampBubblePanelSize } from '@/util/aiBubblePosition'

const props = defineProps<{
  visible: boolean
  x: number
  y: number
  selection: string
  source: string
  dir: string
  /** 默认拉起的 agent id；由父组件按 defaultAgentId 优先计算。 */
  agentId: string
  /** 可用 agent 列表（含 label），供浮层直接切换默认。 */
  agents: Array<{ id: string; label: string; available: boolean }>
  /** 从控制台发起时带上产生输出的源代码块。 */
  codeBlock?: string
  /** 从控制台发起时带上块位置与输出摘录。 */
  execContext?: AiExecContext
  /** 文档 front-matter 元数据：站内问答读者立场的领域锚点。 */
  docMeta?: AiDocMeta
}>()

const emit = defineEmits<{
  (e: 'close'): void
  (e: 'agent-change', id: string): void
}>()

const { t } = useI18n()
const bubbleRef = ref<HTMLElement | null>(null)
const customOpen = ref(false)
const customText = ref('')
const busy = ref(false)
const projectStore = useProjectStore()
const preferencesStore = usePreferencesStore()
const aiChat = useAiChatStore()
const vocabulary = useVocabularyStore()
const layoutStore = useLayoutStore()

const intents: Array<{ id: AiTaskIntent; labelKey: string }> = [
  { id: 'ask', labelKey: 'ai.ask' },
  { id: 'rewrite', labelKey: 'ai.rewrite' },
  { id: 'explain', labelKey: 'ai.explain' },
  { id: 'translate', labelKey: 'ai.translate' },
  { id: 'lookup', labelKey: 'vocab.lookup' },
  { id: 'custom', labelKey: 'ai.custom' }
]

const RESULT_PANEL_WIDTH = 420
const RESULT_PANEL_HEIGHT = 520
const PANEL_MARGIN = 12
/** 窄屏只保留翻译/解释；结果卡片占满视口宽度，仍保留标题栏拖动。 */
const isNarrow = computed<boolean>(() => layoutStore.windowWidth < 768)
const visibleIntents = computed(() => isNarrow.value
  ? intents.filter(item => item.id === 'explain' || item.id === 'translate' || item.id === 'lookup')
  : intents)

/** 操作态保持选区；结果态和输入控件要能聚焦，不能全局 prevent。 */
const onRootMousedown = (event: MouseEvent): void => {
  if (previewOpen.value) return
  const target = event.target as HTMLElement | null
  // 输入框必须保留 mousedown 默认行为才能拿到焦点，否则焦点留在 muya
  // contenteditable 上，键入会替换/删除已选文本，而自定义输入框始终为空。
  if (target?.closest('input, textarea, select, [contenteditable="true"], .ai-bubble-custom')) return
  event.preventDefault()
}

/** 纯复制选区：不写任务文件、不拉起外部 AI，也不依赖工作目录与 agent。 */
const onCopy = async () => {
  if (busy.value || !props.selection) return
  busy.value = true
  try {
    await window.electron.clipboard.writeText(props.selection)
    ElMessage.success(t('ai.copied'))
    emit('close')
  } catch {
    ElMessage.warning(t('ai.copyFailed'))
  } finally {
    busy.value = false
  }
}

const outsideHandler = (event: MouseEvent) => {
  if (!props.visible || !bubbleRef.value) return
  if (bubbleRef.value.contains(event.target as Node)) return
  emit('close')
}

let unmounted = false

/**
 * 站内轨（v0.5）：意图按钮默认走右栏流式问答，不落任务文件、不拉起外部 app。
 * 未启用站内问答时提示去设置页配置；外部轨收敛到 Agent 按钮。
 * 翻译/解释是例外：先留在浮窗出结果，用户追问时才开右栏。
 */
const chatEnabled = computed(() => Boolean(preferencesStore.aiProvider?.enabled))

type PreviewIntent = Extract<AiChatIntent, 'explain' | 'translate' | 'lookup'>

const previewOpen = ref(false)
const previewSessionId = ref('')
const previewStartIndex = ref(0)
const previewIntent = ref<PreviewIntent>('explain')
const previewLabel = ref('')
const followDraft = ref('')
const followups = ref<string[]>([])
const followupsLoading = ref(false)
const followupRaw = ref('')
const speaking = ref(false)
const dragging = ref(false)
const resizing = ref(false)
const panelPosition = ref<{ x: number; y: number } | null>(null)
const panelSize = ref<{ width: number; height: number } | null>(null)

// 查词态（与流式 ask 完全分开）：一次请求、严格 JSON、不落会话。
const lookupWords = ref<string[]>([])
const lookupEntries = ref<DictionaryDefinition[]>([])
const lookupMissing = ref<string[]>([])
const lookupLoading = ref(false)
const lookupError = ref('')
const selectedCandidates = ref<string[]>([])
/** 英文选区含多个词时，先停在「点选词条」态，不把整句当成一个词。 */
const selectionPick = ref(false)

let followupUnsubscribe: (() => void) | null = null
let dragCleanup: (() => void) | null = null
let resizeCleanup: (() => void) | null = null
let activeFollowupId = ''

const previewSession = computed<AiChatSession | undefined>(() =>
  aiChat.sessions.find(session => session.id === previewSessionId.value))
const resultAnswer = computed(() => {
  const messages = previewSession.value?.messages ?? []
  return messages.slice(previewStartIndex.value).find(message => message.role === 'assistant')
})
const resultTitle = computed(() => {
  if (previewIntent.value === 'lookup') return t('vocab.lookup')
  return t(previewIntent.value === 'translate' ? 'ai.translate' : 'ai.explain')
})

const sourceTitle = computed(() =>
  props.source ? props.source.split(/[\\/]/).pop() || undefined : undefined)

/** 中文选区：译文里的英文单词是收藏候选，由用户点选，不做自动收藏。 */
const isChineseSelection = computed(() => {
  const text = props.selection
  const cjk = (text.match(/[\u4e00-\u9fff]/g) || []).length
  const latin = (text.match(/[A-Za-z]/g) || []).length
  return cjk > latin
})

const ENGLISH_CANDIDATE_RE = /\b[A-Za-z][A-Za-z'-]{2,}\b/g
const CANDIDATE_STOPWORDS = new Set([
  'the', 'and', 'for', 'with', 'that', 'this', 'from', 'are', 'was', 'were', 'has',
  'have', 'had', 'its', 'their', 'they', 'them', 'which', 'what', 'when', 'where',
  'who', 'will', 'would', 'can', 'could', 'should', 'may', 'might', 'must', 'been',
  'being', 'into', 'onto', 'about', 'used', 'uses', 'use', 'also', 'more', 'most',
  'other', 'some', 'such', 'than', 'then', 'there', 'these', 'those', 'through',
  'between', 'during', 'each', 'every', 'both', 'many', 'much', 'only', 'over',
  'under', 'after', 'before', 'not', 'but', 'all', 'any', 'one', 'two'
])

const extractEnglishCandidates = (text: string): string[] => {
  const found = new Map<string, string>()
  for (const raw of String(text).match(ENGLISH_CANDIDATE_RE) || []) {
    const word = raw.replace(/^[^A-Za-z]+|[^A-Za-z]+$/g, '').slice(0, WORD_LIMIT)
    const key = word.toLowerCase()
    if (key.length < 3 || CANDIDATE_STOPWORDS.has(key) || found.has(key)) continue
    found.set(key, word)
    if (found.size >= CANDIDATE_LIMIT) break
  }
  return Array.from(found.values())
}

const candidateWords = computed<string[]>(() => {
  if (previewIntent.value !== 'translate' || !isChineseSelection.value) return []
  const answer = resultAnswer.value
  if (!answer || answer.failed || !answer.content.trim()) return []
  return extractEnglishCandidates(answer.content)
})

/** 英文选区本身的多词候选：整句/短语不能当一个词查。 */
const selectionCandidates = computed<string[]>(() =>
  extractEnglishCandidates(props.selection))

const toggleCandidate = (word: string): void => {
  const index = selectedCandidates.value.indexOf(word)
  if (index >= 0) selectedCandidates.value.splice(index, 1)
  else selectedCandidates.value.push(word)
}

/** 查词：一次请求批量词条，结果与 ask 会话隔离；中文选区的词来自译文多选。 */
const startLookup = async(words: string[]): Promise<void> => {
  if (!chatEnabled.value) {
    ElMessage.warning(t('ai.chatNeedEnable'))
    return
  }
  const cleaned: string[] = []
  const seen = new Set<string>()
  for (const word of words) {
    const value = String(word ?? '').trim().slice(0, WORD_LIMIT)
    const key = value.toLowerCase()
    if (!key || seen.has(key)) continue
    seen.add(key)
    cleaned.push(value)
    if (cleaned.length >= CANDIDATE_LIMIT) break
  }
  if (!cleaned.length) return
  resetPreview()
  lookupWords.value = cleaned
  lookupLoading.value = true
  lookupError.value = ''
  lookupEntries.value = []
  lookupMissing.value = []
  previewIntent.value = 'lookup'
  previewLabel.value = t('vocab.lookup')
  previewOpen.value = true
  void syncPanelPosition()
  try {
    const result = await window.electron.ai.lookup({
      words: cleaned,
      docMeta: props.docMeta
    })
    if (!result.ok) {
      lookupError.value = result.message || t('vocab.lookupFailed')
      return
    }
    lookupEntries.value = result.entries
    lookupMissing.value = result.missing || []
    if (result.missing?.length && result.message) ElMessage.warning(result.message)
  } catch (err) {
    lookupError.value = err instanceof Error ? err.message : String(err)
  } finally {
    lookupLoading.value = false
  }
}

const onSaveDefinition = (entry: DictionaryDefinition): void => {
  const saved = vocabulary.add({
    ...entry,
    source: props.source || undefined,
    sourceTitle: sourceTitle.value
  })
  if (saved) ElMessage.success(t('vocab.saveDone'))
}

const onSaveAll = (): void => {
  if (!lookupEntries.value.length) return
  const result = vocabulary.addMany(lookupEntries.value.map(entry => ({
    ...entry,
    source: props.source || undefined,
    sourceTitle: sourceTitle.value
  })))
  ElMessage.success(t('vocab.saveAllDone', { added: result.added, updated: result.updated }))
}

/** 顶栏是 fixed z-index:2 的 OS 拖动热区；卡片必须永远从它下方开始。 */
const getTopInset = (): number => {
  if (typeof window === 'undefined') return 32
  const raw = window.getComputedStyle(document.documentElement).getPropertyValue('--titleBarHeight')
  const parsed = Number.parseFloat(raw)
  return Number.isFinite(parsed) ? parsed : 32
}
const viewportSize = (): { width: number; height: number } => ({
  width: typeof window === 'undefined' ? 1280 : window.innerWidth,
  height: typeof window === 'undefined' ? 800 : window.innerHeight
})
const clampPanel = (position: { x: number; y: number }, width: number, height: number) =>
  clampBubblePanelPosition(position, { width, height }, viewportSize(), getTopInset(), PANEL_MARGIN)
const clampSize = (size: { width: number; height: number }, position: { x: number; y: number }) =>
  clampBubblePanelSize(size, position, viewportSize(), getTopInset(), PANEL_MARGIN)

const bubbleStyle = computed<Record<string, string>>(() => {
  if (!previewOpen.value) return { left: `${props.x}px`, top: `${props.y}px` } as Record<string, string>
  const viewport = viewportSize()
  const baseSize = isNarrow.value
    ? {
      width: Math.max(viewport.width - PANEL_MARGIN * 2, 240),
      height: viewport.height - getTopInset() - PANEL_MARGIN * 2
    }
    : { width: RESULT_PANEL_WIDTH, height: RESULT_PANEL_HEIGHT }
  const pos = panelPosition.value ?? (isNarrow.value
    ? { x: PANEL_MARGIN, y: getTopInset() + PANEL_MARGIN }
    : computeAiResultPanelPosition(
      { x: props.x, y: props.y },
      baseSize,
      viewport,
      PANEL_MARGIN
    ))
  const size = clampSize(panelSize.value ?? baseSize, pos)
  const clamped = clampPanel(pos, size.width, size.height)
  return {
    left: `${clamped.x}px`,
    top: `${clamped.y}px`,
    width: `${size.width}px`,
    height: `${size.height}px`
  }
})

const syncPanelPosition = async (): Promise<void> => {
  await nextTick()
  const rect = bubbleRef.value?.getBoundingClientRect()
  if (!rect) return
  const position = { x: rect.left, y: rect.top }
  panelSize.value = clampSize({ width: rect.width, height: rect.height }, position)
  panelPosition.value = clampPanel(position, panelSize.value.width, panelSize.value.height)
}

/** 标题栏拖拽：mousedown 抓起当前左上角，move 时实时钳位到安全视口。 */
const onDragStart = (event: MouseEvent): void => {
  if ((event.target as HTMLElement | null)?.closest('button')) return
  const rect = bubbleRef.value?.getBoundingClientRect()
  if (!rect) return
  event.preventDefault()
  const startX = event.clientX
  const startY = event.clientY
  const originX = rect.left
  const originY = rect.top
  const onMove = (moveEvent: MouseEvent): void => {
    panelPosition.value = clampPanel(
      { x: originX + moveEvent.clientX - startX, y: originY + moveEvent.clientY - startY },
      rect.width,
      rect.height
    )
  }
  const onUp = (): void => {
    document.removeEventListener('mousemove', onMove)
    document.removeEventListener('mouseup', onUp)
    document.body.style.cursor = ''
    document.body.style.userSelect = ''
    dragging.value = false
    dragCleanup = null
  }
  resizeCleanup?.()
  dragCleanup?.()
  dragCleanup = onUp
  dragging.value = true
  document.body.style.cursor = 'grabbing'
  document.body.style.userSelect = 'none'
  document.addEventListener('mousemove', onMove)
  document.addEventListener('mouseup', onUp)
}

/** 右下角缩放：只向右/下扩展，左上角保持不动；宽高与位置都实时钳位。 */
const onResizeStart = (event: MouseEvent): void => {
  const rect = bubbleRef.value?.getBoundingClientRect()
  if (!rect) return
  event.preventDefault()
  event.stopPropagation()
  const startX = event.clientX
  const startY = event.clientY
  const origin = { x: rect.left, y: rect.top }
  const originSize = { width: rect.width, height: rect.height }
  const onMove = (moveEvent: MouseEvent): void => {
    const size = clampSize({
      width: originSize.width + moveEvent.clientX - startX,
      height: originSize.height + moveEvent.clientY - startY
    }, origin)
    panelSize.value = size
    panelPosition.value = clampPanel(origin, size.width, size.height)
  }
  const onUp = (): void => {
    document.removeEventListener('mousemove', onMove)
    document.removeEventListener('mouseup', onUp)
    document.body.style.cursor = ''
    document.body.style.userSelect = ''
    resizing.value = false
    resizeCleanup = null
  }
  dragCleanup?.()
  resizeCleanup?.()
  resizeCleanup = onUp
  resizing.value = true
  document.body.style.cursor = 'nwse-resize'
  document.body.style.userSelect = 'none'
  document.addEventListener('mousemove', onMove)
  document.addEventListener('mouseup', onUp)
}

const onViewportResize = (): void => {
  if (!previewOpen.value || !panelPosition.value) return
  const rect = bubbleRef.value?.getBoundingClientRect()
  const requested = rect
    ? { width: rect.width, height: rect.height }
    : { width: RESULT_PANEL_WIDTH, height: RESULT_PANEL_HEIGHT }
  const size = clampSize(requested, panelPosition.value)
  panelSize.value = size
  panelPosition.value = clampPanel(panelPosition.value, size.width, size.height)
}
window.addEventListener('resize', onViewportResize)

const stopSpeaking = (): void => {
  if (!speaking.value) return
  window.speechSynthesis?.cancel()
  speaking.value = false
}

const cleanupFollowup = (): void => {
  if (followupUnsubscribe) {
    followupUnsubscribe()
    followupUnsubscribe = null
  }
  if (activeFollowupId) {
    void window.electron.ai.askCancel(activeFollowupId).catch(() => {})
    activeFollowupId = ''
  }
  followupsLoading.value = false
}

const resetPreview = (): void => {
  dragCleanup?.()
  resizeCleanup?.()
  cleanupFollowup()
  stopSpeaking()
  previewOpen.value = false
  previewSessionId.value = ''
  lookupWords.value = []
  lookupEntries.value = []
  lookupMissing.value = []
  lookupError.value = ''
  lookupLoading.value = false
  selectedCandidates.value = []
  selectionPick.value = false
  followDraft.value = ''
  followups.value = []
  followupRaw.value = ''
  panelPosition.value = null
  panelSize.value = null
  dragging.value = false
  resizing.value = false
  document.body.style.cursor = ''
  document.body.style.userSelect = ''
}

watch(() => props.visible, async visible => {
  if (visible) {
    customOpen.value = false
    customText.value = ''
    await nextTick()
    if (!unmounted && props.visible) {
      document.addEventListener('mousedown', outsideHandler, true)
    }
  } else {
    document.removeEventListener('mousedown', outsideHandler, true)
    resetPreview()
  }
}, { immediate: true })

onBeforeUnmount(() => {
  unmounted = true
  document.removeEventListener('mousedown', outsideHandler, true)
  window.removeEventListener('resize', onViewportResize)
  dragCleanup?.()
  resizeCleanup?.()
  cleanupFollowup()
  stopSpeaking()
  document.body.style.cursor = ''
  document.body.style.userSelect = ''
})

const closePreview = (): void => {
  resetPreview()
  emit('close')
}

const parseFollowups = (raw: string): string[] => {
  const cleaned = raw.trim().replace(/^```(?:json)?\s*/i, '').replace(/\s*```$/, '')
  try {
    const parsed = JSON.parse(cleaned) as unknown
    if (Array.isArray(parsed)) {
      return parsed
        .filter((item): item is string => typeof item === 'string' && Boolean(item.trim()))
        .slice(0, 3)
        .map(item => item.trim().slice(0, 40))
    }
  } catch { /* 落到逐行解析，模型偶尔会带前后缀 */ }
  return cleaned
    .split(/\r?\n/)
    .map(line => line.replace(/^\s*(?:[-*]|\d+[.)、])\s*/, '').replace(/^["']|["']$/g, '').trim())
    .filter(Boolean)
    .slice(0, 3)
}

const fallbackFollowups = (): string[] => [
  t('ai.bubbleFollowupDetail'),
  t('ai.bubbleFollowupExample'),
  t('ai.bubbleFollowupDiff')
]

const requestFollowups = async(answer: string): Promise<void> => {
  if (!chatEnabled.value || !answer.trim()) return
  cleanupFollowup()
  followupRaw.value = ''
  followupsLoading.value = true
  try {
    const result = await window.electron.ai.ask({
      intent: 'followups',
      selection: props.selection,
      source: props.source,
      docMeta: props.docMeta,
      history: [
        { role: 'user', content: previewLabel.value },
        { role: 'assistant', content: answer.slice(0, 4000) }
      ]
    })
    if (!result.ok || !result.requestId) {
      followups.value = fallbackFollowups()
      followupsLoading.value = false
      return
    }
    activeFollowupId = result.requestId
    followupUnsubscribe = window.electron.ipcRenderer.on('mt::ai::ask-chunk', (_e, chunk) => {
      if (chunk.requestId !== activeFollowupId) return
      followupRaw.value += chunk.text
      if (chunk.done) {
        const parsed = parseFollowups(followupRaw.value)
        followups.value = parsed.length ? parsed : fallbackFollowups()
        cleanupFollowup()
      }
    })
  } catch {
    followups.value = fallbackFollowups()
    followupsLoading.value = false
  }
}

/** 监听本轮流式收尾，再让模型生成后续追问（不污染会话气泡）。 */
watch(() => previewSession.value?.streamingRequestId ?? '', (requestId, previousId) => {
  if (!previewOpen.value || !previousId || requestId) return
  const answer = resultAnswer.value
  if (answer && !answer.failed && answer.content.trim()) {
    void requestFollowups(answer.content)
  }
})

const startPreview = (intent: PreviewIntent): void => {
  if (!chatEnabled.value) {
    ElMessage.warning(t('ai.chatNeedEnable'))
    return
  }
  const session = aiChat.activeSession
  resetPreview()
  previewSessionId.value = session.id
  previewStartIndex.value = session.messages.length
  previewIntent.value = intent
  previewLabel.value = t(`ai.${intent}`)
  previewOpen.value = true
  void syncPanelPosition()
  void aiChat.openWithIntent({
    intent,
    selection: props.selection,
    source: props.source,
    label: previewLabel.value,
    docMeta: props.docMeta,
    openChat: false
  })
}

const onCopyAnswer = async (): Promise<void> => {
  const text = previewIntent.value === 'lookup'
    ? lookupEntries.value.map(entry => [
      `${entry.word} ${entry.phonetic} ${entry.pos}`.trim(),
      ...entry.senses.map(sense => `${sense.def}\n  ${sense.example}`.trim())
    ].join('\n')).join('\n\n')
    : resultAnswer.value?.content || ''
  if (!text) return
  try {
    await window.electron.clipboard.writeText(text)
    ElMessage.success(t('ai.copiedAnswer'))
  } catch {
    ElMessage.warning(t('ai.copyFailed'))
  }
}

const onRegenerate = (): void => {
  if (previewIntent.value === 'lookup') {
    void startLookup(lookupWords.value)
    return
  }
  const session = previewSession.value
  if (!session) return
  if (session.streamingRequestId) aiChat.cancel(session)
  session.messages.splice(previewStartIndex.value)
  startPreview(previewIntent.value)
}

const onSpeak = (): void => {
  if (previewIntent.value !== 'translate' && previewIntent.value !== 'lookup') return
  if (speaking.value) {
    stopSpeaking()
    return
  }
  const text = previewIntent.value === 'lookup'
    ? lookupEntries.value.map(entry => entry.word).join(', ')
    : resultAnswer.value?.content || ''
  const synth = window.speechSynthesis
  if (!text || !synth) return
  const utterance = new SpeechSynthesisUtterance(text.replace(/[`*_#>]/g, ''))
  utterance.onend = () => { speaking.value = false }
  utterance.onerror = () => { speaking.value = false }
  synth.speak(utterance)
  speaking.value = true
}

const onContinue = async(text: string): Promise<void> => {
  const question = text.trim()
  if (!question) return
  const sessionId = previewSessionId.value
  cleanupFollowup()
  stopSpeaking()
  resetPreview()
  await aiChat.openChat(sessionId)
  await aiChat.ask(question)
  emit('close')
}

const runInApp = (intent: AiChatIntent, customTextValue?: string, label?: string) => {
  if (!chatEnabled.value) {
    ElMessage.warning(t('ai.chatNeedEnable'))
    return
  }
  emit('close')
  aiChat.openWithIntent({
    intent,
    selection: props.selection,
    source: props.source,
    text: customTextValue,
    label,
    docMeta: props.docMeta
  })
}

const run = async(intent: AiTaskIntent, customTextValue?: string) => {
  if (busy.value) return
  if (!props.dir) {
    ElMessage.warning(t('ai.noWorkspace'))
    return
  }
  if (!props.agentId) {
    ElMessage.warning(t('ai.noAgent'))
    return
  }
  busy.value = true
  try {
    // Tier 0：选区进剪贴板（兜底通道，AI 不读任务文件时用户可直接粘贴）。
    await window.electron.clipboard.writeText(props.selection)
    // Tier 1：任务文件（契约通道）。
    const result = await window.electron.ai.writeTask({
      dir: props.dir,
      intent,
      selection: props.selection,
      source: props.source,
      customText: customTextValue,
      codeBlock: props.codeBlock,
      // #46：execContext 来自父组件的 ref，是 Vue reactive Proxy；IPC 的
      // 结构化克隆不接受 Proxy，直接传会让 writeTask 抛
      // "An object could not be cloned"，浮窗的 AI 按钮全部静默失效。
      // 跨进程前 toRaw + 展开成纯对象（字段都是原始值，未来加字段自动跟随）。
      execContext: props.execContext ? { ...toRaw(props.execContext) } : undefined,
      ensureSpec: projectStore.IS_WORKSPACE_ROOT()
    })
    if (!result.ok) {
      ElMessage.warning(result.message || t('ai.taskFailed'))
      return
    }
    // 拉起外部桌面 AI（cwd = 工作目录，任务文件就在其中）。
    const launch = await window.electron.ai.launchExternal(
      props.agentId,
      props.dir,
      projectStore.IS_WORKSPACE_ROOT()
    )
    if (!launch.ok) {
      ElMessage.warning(launch.message || t('ai.launchFailed'))
      return
    }
    emit('close')
  } catch (err) {
    // 任何 IPC / 剪贴板异常都要露头：run() 以前只有 finally，异常会变成
    // unhandled rejection，用户看到的就是「点了按钮没反应」。
    console.error('[ai] task failed:', err)
    const detail = err instanceof Error ? err.message : String(err)
    ElMessage.error(detail ? `${t('ai.taskFailed')}: ${detail}` : t('ai.taskFailed'))
  } finally {
    busy.value = false
  }
}

const onIntent = (id: AiTaskIntent) => {
  if (id === 'custom') {
    customOpen.value = true
    void nextTick(() => {
      bubbleRef.value?.querySelector<HTMLInputElement>('.ai-bubble-custom input')?.focus()
    })
    return
  }
  // 查词：中文选区先翻译再挑英文词；英文选区只有单个词才直接查，
  // 短语/整句先进入点选态，绝不把一句话当成「一个词」送去查词典。
  if (id === 'lookup') {
    if (isChineseSelection.value) {
      startPreview('translate')
      return
    }
    const words = selectionCandidates.value
    if (words.length === 1) {
      void startLookup(words)
      return
    }
    if (words.length > 1) {
      resetPreview()
      selectionPick.value = true
      previewIntent.value = 'lookup'
      previewLabel.value = t('vocab.lookup')
      previewOpen.value = true
      void syncPanelPosition()
      return
    }
    ElMessage.warning(t('vocab.lookupFailed'))
    return
  }
  // 翻译/解释先在浮窗出结果；其余意图保持原样直接进右栏。
  if (id === 'explain' || id === 'translate') {
    startPreview(id)
    return
  }
  // label：无自定义文本时右栏合成用户气泡，历史里能看出问的是什么。
  runInApp(id, undefined, t(`ai.${id}`))
}

/** 外部轨入口（v0.5）：Agent 按钮复用原任务文件 + spawn 链路。 */
const onAgent = () => {
  void run('ask')
}

const onAgentChange = (event: Event): void => {
  const id = (event.target as HTMLSelectElement).value
  if (id && id !== props.agentId) emit('agent-change', id)
}

/**
 * 浮层根节点用 @mousedown.prevent 保住编辑器选区，但 preventDefault 会同时
 * 吃掉原生 <select> 展开下拉所依赖的 mousedown 默认行为 ⇒ 点在下拉上没反应。
 * 这里 .stop 阻止冒泡到根节点，保留 prevent 不让焦点离开编辑器，再显式调用
 * showPicker() 打开下拉（Chromium 121+，Electron 42 自带）。
 */
const openAgentPicker = (event: MouseEvent): void => {
  const select = event.currentTarget as HTMLSelectElement | null
  if (!select) return
  try {
    select.showPicker?.()
  } catch { /* 平台不支持时保持静默，不阻断其它操作 */ }
}

const onCustomConfirm = () => {
  const text = customText.value.trim()
  if (!text) return
  customOpen.value = false
  runInApp('custom', text)
}
</script>

<style scoped>
.ai-selection-bubble {
  position: fixed;
  /* Teleport 到 body，跳出 editor-wrapper 的 isolation 层，不与 fixed 标题栏比高低。 */
  z-index: 10000;
  -webkit-app-region: no-drag;
  transform: translate(-50%, -100%);
  padding: 4px;
  color: var(--editorColor, var(--el-text-color-primary, #303133));
  /* 右栏同款侧栏底色；color-mix 做半透明，backdrop-filter 出毛玻璃。 */
  background: var(--sideBarBgColor, var(--el-bg-color-overlay, #fff));
  background: color-mix(in srgb, var(--sideBarBgColor, var(--el-bg-color-overlay, #fff)) 88%, transparent);
  backdrop-filter: blur(18px) saturate(140%);
  -webkit-backdrop-filter: blur(18px) saturate(140%);
  border: 1px solid var(--itemBgColor, var(--el-border-color-light, #e4e7ed));
  border-radius: 8px;
  box-shadow: 0 8px 30px rgba(0, 0, 0, 0.16);
  font-size: 12px;
  white-space: nowrap;
}

.ai-selection-bubble--result {
  transform: none;
  padding: 0;
  white-space: normal;
  overflow: hidden;
  border-radius: 12px;
  box-shadow: 0 18px 48px rgba(0, 0, 0, 0.22), 0 2px 8px rgba(0, 0, 0, 0.08);
  transition: box-shadow 0.18s ease;
}

.ai-selection-bubble--dragging {
  box-shadow: 0 24px 60px rgba(0, 0, 0, 0.28);
}

.ai-bubble-actions {
  display: flex;
  align-items: center;
  gap: 2px;
}

.ai-bubble-btn {
  border: 0;
  background: transparent;
  color: var(--el-text-color-primary, #303133);
  padding: 4px 8px;
  border-radius: 4px;
  cursor: pointer;
  font-size: 12px;
}

.ai-bubble-btn:hover,
.ai-bubble-icon:hover,
.ai-bubble-followup:hover {
  background: var(--itemBgColor, var(--el-fill-color-light, #f5f7fa));
}

.ai-bubble-divider {
  width: 1px;
  align-self: stretch;
  margin: 2px 3px;
  background: var(--el-border-color-light, #e4e7ed);
}

.ai-bubble-btn--icon {
  color: var(--el-text-color-secondary, #909399);
}

.ai-bubble-btn--agent {
  color: var(--themeColor, #409eff);
}

.ai-bubble-agent {
  max-width: 110px;
  border: 1px solid var(--el-border-color-light, #e4e7ed);
  border-radius: 4px;
  background: var(--el-bg-color-overlay, #fff);
  color: var(--el-text-color-primary, #303133);
  padding: 3px 2px;
  font-size: 12px;
  cursor: pointer;
}

.ai-bubble-custom {
  display: flex;
  align-items: center;
  gap: 4px;
  margin-top: 4px;
  padding-top: 4px;
  border-top: 1px solid var(--el-border-color-lighter, #ebeef5);
}

/* 结果卡片：豆包式结构（标题/正文/追问建议/输入框），不严格复刻视觉。 */
.ai-bubble-result {
  display: flex;
  flex-direction: column;
  position: relative;
  width: 100%;
  height: 100%;
  color: var(--editorColor, var(--el-text-color-primary, #303133));
}

.ai-bubble-result-head {
  /* 左右等宽，抓手落在整条标题栏的水平中心（豆包同款位置）。 */
  display: grid;
  grid-template-columns: minmax(0, 1fr) auto minmax(0, 1fr);
  align-items: center;
  gap: 8px;
  height: 40px;
  flex-shrink: 0;
  padding: 0 10px 0 12px;
  border-bottom: 1px solid var(--itemBgColor, var(--el-border-color-lighter, #ebeef5));
  cursor: grab;
  user-select: none;
  -webkit-app-region: no-drag;
}

.ai-selection-bubble--dragging .ai-bubble-result-head {
  cursor: grabbing;
}

/* 豆包式双横线抓手：纯 CSS，不额外加图标依赖。 */
.ai-bubble-grip {
  justify-self: center;
  width: 14px;
  height: 8px;
  opacity: 0.45;
  background:
    linear-gradient(currentColor, currentColor) left 1px / 100% 1px no-repeat,
    linear-gradient(currentColor, currentColor) left 6px / 100% 1px no-repeat;
}

.ai-bubble-result-title {
  justify-self: start;
  min-width: 0;
  overflow: hidden;
  font-size: 13px;
  font-weight: 600;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.ai-bubble-result-tools {
  display: flex;
  align-items: center;
  justify-self: end;
  gap: 2px;
  flex-shrink: 0;
}

.ai-bubble-icon {
  min-width: 24px;
  height: 24px;
  border: 0;
  border-radius: 4px;
  background: transparent;
  color: var(--editorColor50, var(--el-text-color-secondary, #909399));
  cursor: pointer;
  font-size: 12px;
}

.ai-bubble-icon--vocab {
  color: var(--themeColor, #409eff);
  font-size: 14px;
}

.ai-bubble-icon--saved {
  color: var(--el-color-warning, #e6a23c);
}

.ai-bubble-icon:disabled {
  opacity: 0.45;
  cursor: not-allowed;
}

.ai-bubble-result-body {
  flex: 1 1 auto;
  min-height: 80px;
  overflow-y: auto;
  padding: 10px 12px 4px;
  font-size: 13px;
  line-height: 1.6;
}

.ai-bubble-answer :deep(p) {
  margin: 0 0 8px;
}

.ai-bubble-answer--failed {
  color: var(--el-color-danger, #f56c6c);
}

/* 查词结果：一条词条一块，释义与例句按传统词典的层级排。 */
.ai-bubble-dict-entry {
  margin-bottom: 12px;
  padding-bottom: 10px;
  border-bottom: 1px solid var(--itemBgColor, var(--el-border-color-lighter, #ebeef5));
}

.ai-bubble-dict-entry:last-of-type {
  margin-bottom: 0;
  border-bottom: 0;
}

.ai-bubble-dict-head {
  display: flex;
  align-items: baseline;
  gap: 8px;
  flex-wrap: wrap;
}

.ai-bubble-dict-word {
  font-size: 16px;
  font-weight: 700;
}

.ai-bubble-dict-phonetic {
  color: var(--editorColor50, var(--el-text-color-secondary, #909399));
  font-size: 12px;
}

.ai-bubble-dict-pos {
  padding: 0 5px;
  border-radius: 4px;
  background: var(--itemBgColor, var(--el-fill-color-light, #f5f7fa));
  color: var(--editorColor50, var(--el-text-color-secondary, #909399));
  font-size: 11px;
  font-style: italic;
}

.ai-bubble-dict-save {
  margin-left: auto;
  border: 0;
  background: transparent;
  color: var(--themeColor, #409eff);
  cursor: pointer;
  font-size: 15px;
}

.ai-bubble-dict-sense {
  display: grid;
  grid-template-columns: 16px 1fr;
  gap: 2px 4px;
  margin-top: 6px;
  line-height: 1.55;
}

.ai-bubble-dict-index {
  color: var(--editorColor50, var(--el-text-color-secondary, #909399));
  font-size: 11px;
}

.ai-bubble-dict-def { font-size: 13px; }

.ai-bubble-dict-example {
  grid-column: 2;
  color: var(--editorColor50, var(--el-text-color-secondary, #909399));
  font-size: 12px;
  font-style: italic;
}

.ai-bubble-dict-missing {
  margin: 8px 0 0;
  color: var(--el-color-warning, #e6a23c);
  font-size: 11px;
}

/* 中文选区译文里的英文词候选：用户点选，一次批量查词。 */
.ai-bubble-wordpick {
  margin-top: 10px;
  padding-top: 8px;
  border-top: 1px solid var(--itemBgColor, var(--el-border-color-lighter, #ebeef5));
}

.ai-bubble-wordpick-tip {
  margin-bottom: 6px;
  color: var(--editorColor50, var(--el-text-color-secondary, #909399));
  font-size: 11px;
}

.ai-bubble-chips {
  display: flex;
  flex-wrap: wrap;
  gap: 5px;
}

.ai-bubble-chip {
  border: 1px solid var(--el-border-color-light, #e4e7ed);
  border-radius: 12px;
  background: var(--el-fill-color-blank, #fff);
  color: var(--editorColor, var(--el-text-color-primary, #303133));
  cursor: pointer;
  font-size: 11px;
  padding: 3px 8px;
}

.ai-bubble-chip--selected {
  border-color: var(--themeColor, #409eff);
  background: var(--themeColor, #409eff);
  color: #fff;
}

.ai-bubble-lookup-btn {
  margin-top: 8px;
  border: 0;
  border-radius: 4px;
  background: var(--themeColor, #409eff);
  color: #fff;
  cursor: pointer;
  font-size: 11px;
  padding: 4px 10px;
}

.ai-bubble-lookup-btn:disabled {
  opacity: 0.5;
  cursor: not-allowed;
}

.ai-bubble-thinking,
.ai-bubble-followups-loading {
  color: var(--editorColor50, var(--el-text-color-secondary, #909399));
}

.ai-bubble-context-tip {
  margin: 0;
  padding: 0 12px 6px;
  color: var(--editorColor50, var(--el-text-color-secondary, #909399));
  font-size: 11px;
}

.ai-bubble-followups {
  display: flex;
  flex-direction: column;
  gap: 4px;
  padding: 4px 12px;
  border-top: 1px solid var(--itemBgColor, var(--el-border-color-lighter, #ebeef5));
}

.ai-bubble-followup {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  width: 100%;
  padding: 6px 8px;
  border: 1px solid var(--itemBgColor, var(--el-border-color-light, #e4e7ed));
  border-radius: 12px;
  background: var(--el-fill-color-blank, #fff);
  color: var(--editorColor, var(--el-text-color-primary, #303133));
  cursor: pointer;
  text-align: left;
}

.ai-bubble-followup span {
  flex-shrink: 0;
  color: var(--themeColor, #409eff);
}

.ai-bubble-continue {
  display: flex;
  align-items: center;
  gap: 6px;
  /* 右下留出缩放手柄的安全区，避免和发送按钮抢点击。 */
  padding: 8px 22px 18px 12px;
  border-top: 1px solid var(--el-border-color-lighter, #ebeef5);
}

.ai-bubble-continue-input {
  flex: 1 1 auto;
  min-width: 0;
  height: 30px;
  padding: 0 10px;
  border: 1px solid var(--el-border-color-light, #e4e7ed);
  border-radius: 15px;
  background: var(--el-fill-color-blank, #fff);
  color: var(--el-text-color-primary, #303133);
  font-size: 12px;
  outline: none;
}

.ai-bubble-continue-input:focus {
  border-color: var(--themeColor, #409eff);
}

.ai-bubble-continue-send {
  flex: 0 0 30px;
  height: 30px;
  border: 0;
  border-radius: 50%;
  background: var(--themeColor, #409eff);
  color: #fff;
  cursor: pointer;
}

.ai-bubble-continue-send:disabled {
  background: var(--el-fill-color-light, #f5f7fa);
  color: var(--el-text-color-placeholder, #a8abb2);
  cursor: not-allowed;
}

/* 右下角缩放手柄：只放大右下方向，左上角锚点不动。 */
.ai-bubble-resize {
  position: absolute;
  right: 0;
  bottom: 0;
  width: 18px;
  height: 18px;
  z-index: 1;
  cursor: nwse-resize;
  -webkit-app-region: no-drag;
}

.ai-bubble-resize::after {
  content: '';
  position: absolute;
  right: 3px;
  bottom: 3px;
  width: 8px;
  height: 8px;
  border-right: 2px solid var(--editorColor50, var(--el-text-color-secondary, #909399));
  border-bottom: 2px solid var(--editorColor50, var(--el-text-color-secondary, #909399));
  border-radius: 0 0 3px 0;
  opacity: 0.6;
}

.ai-bubble-resize:hover::after,
.ai-selection-bubble--resizing .ai-bubble-resize::after {
  border-color: var(--themeColor, #409eff);
  opacity: 1;
}

/* 手机屏：卡片占满视口宽度，位置仍由 clampPanel 钳在标题栏以下。 */
.ai-selection-bubble--narrow.ai-selection-bubble--result {
  max-width: none;
}
</style>
