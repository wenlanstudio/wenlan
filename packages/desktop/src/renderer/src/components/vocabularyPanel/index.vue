<template>
  <div
    v-show="layoutStore.aiChatAvailable && layoutStore.showAiChat && layoutStore.rightPanel === 'vocab' && !hidden"
    ref="panelEl"
    class="vocab-bar"
    :style="{ width: `${finalWidth}px`, paddingTop: topInset }"
  >
    <div class="vocab-head">
      <span class="vocab-title">{{ t('vocab.title') }}</span>
      <span class="vocab-count">{{ store.count }}</span>
      <span class="vocab-actions">
        <button
          type="button"
          class="vocab-icon"
          :title="t('ai.chatToggle')"
          :aria-label="t('ai.chatToggle')"
          @click="layoutStore.OPEN_RIGHT_PANEL('chat')"
        >
          ⚡
        </button>
        <button
          type="button"
          class="vocab-icon"
          :title="t('vocab.import')"
          :aria-label="t('vocab.import')"
          @click="onImportClick"
        >
          ↓
        </button>
        <button
          type="button"
          class="vocab-icon"
          :title="t('vocab.export')"
          :aria-label="t('vocab.export')"
          @click="onExport"
        >
          ↑
        </button>
      </span>
      <input
        ref="fileInput"
        type="file"
        accept="application/json,.json"
        class="vocab-file-input"
        @change="onImportFile"
      >
    </div>

    <!-- 复习视图：闪卡 + 三档反馈，独立栈，随时退出。 -->
    <template v-if="reviewing">
      <div class="vocab-review-head">
        <button
          type="button"
          class="vocab-icon"
          :title="t('vocab.reviewExit')"
          @click="exitReview"
        >
          ←
        </button>
        <span class="vocab-review-progress">{{ reviewIndex + 1 }} / {{ reviewQueue.length }}</span>
        <span class="vocab-review-stats">{{ reviewStats.know }}·{{ reviewStats.fuzzy }}·{{ reviewStats.forgot }}</span>
      </div>
      <template v-if="reviewQueue.length">
        <div
          class="vocab-card"
          :class="{ 'vocab-card--flipped': cardFlipped }"
          role="button"
          :title="t('vocab.flip')"
          @click="cardFlipped = !cardFlipped"
        >
          <template v-if="!cardFlipped">
            <div class="vocab-card-face">
              {{ currentCard?.word }}
            </div>
            <div
              v-if="currentCard?.phonetic"
              class="vocab-card-phonetic"
            >
              {{ currentCard.phonetic }}
            </div>
            <div class="vocab-card-hint">
              {{ t('vocab.flip') }}
            </div>
          </template>
          <template v-else>
            <div class="vocab-card-word">
              {{ currentCard?.word }}
              <span
                v-if="currentCard?.phonetic"
                class="vocab-card-phonetic"
              >{{ currentCard.phonetic }}</span>
            </div>
            <div class="vocab-card-back">
              <div
                v-for="(sense, index) in currentCard?.senses || []"
                :key="index"
                class="vocab-card-sense"
              >
                <span>{{ index + 1 }}. {{ sense.def }}</span>
                <em
                  v-if="sense.example"
                  class="vocab-card-example"
                >{{ sense.example }}</em>
              </div>
            </div>
            <div
              v-if="currentCard?.note"
              class="vocab-card-note"
            >
              {{ currentCard.note }}
            </div>
          </template>
        </div>
        <div
          v-if="cardFlipped"
          class="vocab-feedback"
        >
          <button
            v-for="fb in feedbackOptions"
            :key="fb.id"
            type="button"
            class="vocab-fb-btn"
            :class="`vocab-fb-btn--${fb.id}`"
            @click="onFeedback(fb.id)"
          >
            {{ t(fb.labelKey) }}<span class="vocab-fb-key">{{ fb.key }}</span>
          </button>
        </div>
        <p class="vocab-review-tip">
          {{ t('vocab.reviewTip') }}
        </p>
      </template>
      <div
        v-else
        class="vocab-empty"
      >
        <p>{{ t('vocab.reviewEmpty') }}</p>
        <button
          type="button"
          class="vocab-primary"
          @click="startReview(true)"
        >
          {{ t('vocab.reviewAll') }}
        </button>
      </div>
    </template>

    <!-- 列表视图 -->
    <template v-else>
      <div class="vocab-toolbar">
        <input
          v-model="search"
          type="text"
          class="vocab-search"
          :placeholder="t('vocab.search')"
        >
        <select
          v-model="masteryFilter"
          class="vocab-filter"
          :aria-label="t('vocab.masteryFilter')"
        >
          <option value="all">
            {{ t('vocab.filterAll') }}
          </option>
          <option value="due">
            {{ t('vocab.filterDue') }}
          </option>
          <option value="0">
            {{ t('vocab.mastery0') }}
          </option>
          <option value="1">
            {{ t('vocab.mastery1') }}
          </option>
          <option value="2">
            {{ t('vocab.mastery2') }}
          </option>
          <option value="3">
            {{ t('vocab.mastery3') }}
          </option>
        </select>
      </div>
      <div class="vocab-list mt-scroll-area">
        <template v-if="visibleEntries.length">
          <div
            v-for="entry in visibleEntries"
            :key="entry.id"
            class="vocab-row"
            :class="{ 'vocab-row--due': isDue(entry) }"
          >
            <div class="vocab-row-main">
              <span
                class="vocab-mastery"
                :class="`vocab-mastery--${entry.mastery}`"
                :title="t(`vocab.mastery${entry.mastery}`)"
              />
              <div class="vocab-row-text">
                <div class="vocab-word-line">
                  <button
                    type="button"
                    class="vocab-word"
                    :title="t('vocab.showSenses')"
                    @click="toggleExpand(entry.id)"
                  >
                    {{ entry.word }}
                  </button>
                  <span
                    v-if="entry.phonetic"
                    class="vocab-phonetic"
                  >{{ entry.phonetic }}</span>
                  <span
                    v-if="entry.pos"
                    class="vocab-pos"
                  >{{ entry.pos }}</span>
                </div>
                <div class="vocab-translation">
                  {{ primaryDef(entry) }}
                </div>
                <div
                  v-if="expandedId === entry.id"
                  class="vocab-senses"
                >
                  <div
                    v-for="(sense, index) in entry.senses"
                    :key="index"
                    class="vocab-sense"
                  >
                    <span class="vocab-sense-index">{{ index + 1 }}.</span>
                    <span class="vocab-sense-def">{{ sense.def }}</span>
                    <em
                      v-if="sense.example"
                      class="vocab-sense-example"
                    >{{ sense.example }}</em>
                  </div>
                </div>
                <div
                  v-if="entry.note"
                  class="vocab-note"
                >
                  {{ entry.note }}
                </div>
                <div class="vocab-meta">
                  <span v-if="entry.sourceTitle">{{ entry.sourceTitle }}</span>
                  <span
                    v-if="isDue(entry)"
                    class="vocab-due-tag"
                  >{{ t('vocab.due') }}</span>
                </div>
              </div>
            </div>
            <div class="vocab-row-actions">
              <button
                v-if="entry.source"
                type="button"
                class="vocab-icon"
                :title="t('vocab.openSource')"
                @click="onOpenSource(entry)"
              >
                ↗
              </button>
              <button
                type="button"
                class="vocab-icon"
                :title="t('vocab.speak')"
                @click="onSpeak(entry)"
              >
                🔊
              </button>
              <button
                type="button"
                class="vocab-icon"
                :title="t('vocab.editNote')"
                @click="onEditNote(entry)"
              >
                ✎
              </button>
              <button
                type="button"
                class="vocab-icon"
                :title="t('vocab.remove')"
                @click="store.remove(entry.id)"
              >
                ✕
              </button>
            </div>
          </div>
        </template>
        <div
          v-else
          class="vocab-empty"
        >
          <p>{{ store.count ? t('vocab.noMatch') : t('vocab.empty') }}</p>
          <p class="vocab-empty-sub">
            {{ t('vocab.emptyHint') }}
          </p>
        </div>
      </div>
      <div class="vocab-footer">
        <button
          type="button"
          class="vocab-primary"
          :disabled="!store.count"
          @click="startReview(false)"
        >
          {{ t('vocab.review') }}
        </button>
        <span class="vocab-footer-count">{{ t('vocab.dueCount', { n: dueCount }) }}</span>
      </div>
    </template>
    <div
      class="vocab-resize"
      @mousedown="onResizeStart"
    />
  </div>
</template>

<script setup lang="ts">
import { computed, ref, watch, onBeforeUnmount } from 'vue'
import { useI18n } from 'vue-i18n'
import { ElMessage, ElMessageBox } from 'element-plus'
import { useLayoutStore } from '@/store/layout'
import { useVocabularyStore } from '@/store/vocabulary'
import {
  MASTERY_INTERVAL_MS, type Mastery, type VocabularyEntry, type VocabularyFeedback
} from '@shared/types/vocabulary'

defineProps<{ hidden?: boolean }>()

const { t } = useI18n()
const layoutStore = useLayoutStore()
const store = useVocabularyStore()
const panelEl = ref<HTMLElement | null>(null)
const fileInput = ref<HTMLInputElement | null>(null)

const topInset = computed<string>(() => 'var(--titleBarHeight)')
const finalWidth = computed<number>(() => {
  const live = layoutStore.aiChatWidthLive
  return live != null ? live : Number(layoutStore.aiChatWidth)
})

// --- 列表筛选 ---------------------------------------------------------------
const search = ref('')
const masteryFilter = ref<'all' | 'due' | Mastery>('all')
const expandedId = ref('')
const primaryDef = (entry: VocabularyEntry): string => entry.senses[0]?.def || '—'
const toggleExpand = (id: string): void => { expandedId.value = expandedId.value === id ? '' : id }
const now = ref(Date.now())
const dueCount = computed(() => store.dueEntries(now.value).length)
const isDue = (entry: VocabularyEntry): boolean =>
  now.value >= entry.lastReviewedAt + MASTERY_INTERVAL_MS[entry.mastery]

const visibleEntries = computed(() => {
  const term = search.value.trim().toLowerCase()
  return store.entries
    .filter(entry => {
      if (term) {
        const haystack = [
          entry.word, entry.phonetic, entry.pos, entry.note || '',
          ...entry.senses.flatMap(sense => [sense.def, sense.example])
        ].join(' ').toLowerCase()
        if (!haystack.includes(term)) return false
      }
      if (masteryFilter.value === 'due') return isDue(entry)
      if (masteryFilter.value === 'all') return true
      return entry.mastery === masteryFilter.value
    })
    .slice()
    .sort((a, b) => b.updatedAt - a.updatedAt)
})

// 每分钟刷新「到期」标记，不需要重排 store。
const clock = setInterval(() => { now.value = Date.now() }, 60_000)

// --- 朗读 / 跳回原文 / 备注 -------------------------------------------------
const stopSpeaking = (): void => { window.speechSynthesis?.cancel() }

const onSpeak = (entry: VocabularyEntry): void => {
  const synth = window.speechSynthesis
  if (!synth) return
  stopSpeaking()
  const utterance = new SpeechSynthesisUtterance(entry.word)
  synth.speak(utterance)
}

const onOpenSource = (entry: VocabularyEntry): void => {
  if (!entry.source) return
  try {
    window.electron.ipcRenderer.send('mt::open-file', entry.source)
  } catch {
    ElMessage.warning(t('vocab.openSourceFailed'))
  }
}

const onEditNote = async(entry: VocabularyEntry): Promise<void> => {
  try {
    const { value } = await ElMessageBox.prompt(t('vocab.note'), t('vocab.editNote'), {
      inputValue: entry.note || '',
      inputPlaceholder: t('vocab.notePlaceholder'),
      confirmButtonText: t('common.ok'),
      cancelButtonText: t('common.cancel')
    })
    store.updateNote(entry.id, value || '')
  } catch { /* 用户取消 */ }
}

// --- 复习闪卡 ---------------------------------------------------------------
const reviewing = ref(false)
const reviewQueue = ref<VocabularyEntry[]>([])
const reviewIndex = ref(0)
const cardFlipped = ref(false)
const reviewStats = ref({ know: 0, fuzzy: 0, forgot: 0 })
const currentCard = computed<VocabularyEntry | undefined>(() => reviewQueue.value[reviewIndex.value])

const feedbackOptions: Array<{ id: VocabularyFeedback; labelKey: string; key: string }> = [
  { id: 'forgot', labelKey: 'vocab.forgot', key: '1' },
  { id: 'fuzzy', labelKey: 'vocab.fuzzy', key: '2' },
  { id: 'know', labelKey: 'vocab.know', key: '3' }
]

const startReview = (all: boolean): void => {
  if (!store.count) return
  const queued = all
    ? store.entries.slice().sort((a, b) => a.mastery - b.mastery || a.createdAt - b.createdAt)
    : store.dueEntries()
  // 无到期项也进入复习态，由空态的「Review all」兜底——否则该按钮永远不可达。
  reviewQueue.value = queued.map(entry => ({ ...entry }))
  reviewIndex.value = 0
  cardFlipped.value = false
  reviewStats.value = { know: 0, fuzzy: 0, forgot: 0 }
  reviewing.value = true
}

const exitReview = (): void => {
  reviewing.value = false
  reviewQueue.value = []
  cardFlipped.value = false
  stopSpeaking()
}

const onFeedback = (feedback: VocabularyFeedback): void => {
  const card = currentCard.value
  if (!card) return
  store.applyFeedback(card.id, feedback)
  reviewStats.value[feedback] += 1
  reviewIndex.value += 1
  cardFlipped.value = false
  if (reviewIndex.value >= reviewQueue.value.length) {
    const { know, fuzzy, forgot } = reviewStats.value
    ElMessage.success(t('vocab.reviewDone', { know, fuzzy, forgot }))
    exitReview()
  }
}

const onReviewKey = (event: KeyboardEvent): void => {
  if (!reviewing.value || !layoutStore.showAiChat || layoutStore.rightPanel !== 'vocab') return
  const target = event.target as HTMLElement | null
  if (target?.closest('input, textarea, [contenteditable="true"]')) return
  if (event.key === 'Escape') { exitReview(); return }
  if (event.key === ' ' || event.key === 'Enter') {
    event.preventDefault()
    cardFlipped.value = !cardFlipped.value
    return
  }
  if (!cardFlipped.value) return
  const hit = feedbackOptions.find(item => item.key === event.key)
  if (hit) { event.preventDefault(); onFeedback(hit.id) }
}
window.addEventListener('keydown', onReviewKey)

// 面板不可见时退出复习，避免键盘事件在后台抢键。
watch(
  () => `${layoutStore.showAiChat}:${layoutStore.rightPanel}`,
  value => { if (value !== 'true:vocab' && reviewing.value) exitReview() }
)

// --- 导入 / 导出 ------------------------------------------------------------
const onExport = (): void => {
  if (!store.count) return
  const blob = new Blob([store.exportJson()], { type: 'application/json' })
  const url = URL.createObjectURL(blob)
  const link = document.createElement('a')
  link.href = url
  link.download = `wenlan-vocabulary-${new Date().toISOString().slice(0, 10)}.json`
  link.click()
  setTimeout(() => URL.revokeObjectURL(url), 1000)
}

const onImportClick = (): void => { fileInput.value?.click() }

const onImportFile = async(event: Event): Promise<void> => {
  const input = event.target as HTMLInputElement
  const file = input.files?.[0]
  if (!file) return
  try {
    const result = store.importJson(await file.text())
    ElMessage.success(t('vocab.importDone', { added: result.added, skipped: result.skipped }))
  } catch {
    ElMessage.warning(t('vocab.importFailed'))
  } finally {
    input.value = ''
  }
}

// --- 右栏宽度拖拽（与 aiChatBar 同款）--------------------------------------
const onResizeStart = (event: MouseEvent): void => {
  event.preventDefault()
  const dragEl = event.currentTarget as HTMLElement
  const startX = event.clientX
  const startWidth = Number(layoutStore.aiChatWidth)
  let currentWidth = startWidth
  const onMove = (moveEvent: MouseEvent): void => {
    currentWidth = startWidth + (startX - moveEvent.clientX)
    layoutStore.aiChatWidthLive = currentWidth
  }
  const onUp = (): void => {
    document.removeEventListener('mousemove', onMove, false)
    document.removeEventListener('mouseup', onUp, false)
    document.body.style.cursor = ''
    document.body.style.userSelect = ''
    dragEl.classList.remove('dragging')
    layoutStore.SET_AI_CHAT_WIDTH(currentWidth)
  }
  document.body.style.cursor = 'col-resize'
  document.body.style.userSelect = 'none'
  dragEl.classList.add('dragging')
  document.addEventListener('mousemove', onMove, false)
  document.addEventListener('mouseup', onUp, false)
}

onBeforeUnmount(() => {
  clearInterval(clock)
  window.removeEventListener('keydown', onReviewKey)
  stopSpeaking()
})
</script>

<style scoped>
.vocab-bar {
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

.vocab-head {
  display: flex;
  align-items: center;
  gap: 6px;
  height: 36px;
  flex-shrink: 0;
  padding: 0 10px 0 14px;
  border-bottom: 1px solid var(--itemBgColor);
}

.vocab-title {
  font-size: 13px;
  font-weight: 600;
}

.vocab-count {
  font-size: 11px;
  color: var(--secondaryTextColor);
}

.vocab-actions {
  display: flex;
  gap: 2px;
  margin-left: auto;
}

.vocab-file-input {
  display: none;
}

.vocab-icon {
  border: 0;
  background: transparent;
  color: var(--editorColor50);
  font-size: 12px;
  padding: 2px 6px;
  border-radius: 4px;
  cursor: pointer;
}

.vocab-icon:hover {
  background: var(--itemBgColor);
}

.vocab-toolbar {
  display: flex;
  gap: 6px;
  padding: 8px 12px;
  flex-shrink: 0;
}

.vocab-search,
.vocab-filter {
  height: 28px;
  min-width: 0;
  border: 1px solid var(--itemBgColor);
  border-radius: 4px;
  background: var(--editorBgColor, transparent);
  color: var(--editorColor);
  font-size: 12px;
  padding: 0 8px;
}

.vocab-search { flex: 1 1 auto; }
.vocab-filter { flex: 0 0 auto; }

.vocab-list {
  flex: 1 1 auto;
  min-height: 0;
  overflow-y: auto;
  padding: 0 8px 8px;
}

.vocab-row {
  display: flex;
  align-items: flex-start;
  gap: 4px;
  padding: 8px 6px;
  border-bottom: 1px solid var(--itemBgColor);
}

.vocab-row-main {
  display: flex;
  gap: 8px;
  flex: 1 1 auto;
  min-width: 0;
}

.vocab-mastery {
  flex: 0 0 8px;
  width: 8px;
  height: 8px;
  margin-top: 5px;
  border-radius: 50%;
  background: var(--editorColor50);
}

.vocab-mastery--0 { background: #f56c6c; }
.vocab-mastery--1 { background: #e6a23c; }
.vocab-mastery--2 { background: #409eff; }
.vocab-mastery--3 { background: #67c23a; }

.vocab-row-text { min-width: 0; flex: 1 1 auto; }

.vocab-word {
  display: block;
  max-width: 100%;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  border: 0;
  background: transparent;
  color: var(--editorColor);
  font-size: 13px;
  font-weight: 600;
  text-align: left;
  cursor: pointer;
  padding: 0;
}

.vocab-word-line {
  display: flex;
  align-items: baseline;
  gap: 6px;
  flex-wrap: wrap;
}

.vocab-phonetic {
  color: var(--editorColor50);
  font-size: 11px;
}

.vocab-pos {
  padding: 0 4px;
  border-radius: 3px;
  background: var(--itemBgColor);
  color: var(--secondaryTextColor);
  font-size: 10px;
  font-style: italic;
}

.vocab-translation {
  font-size: 12px;
  color: var(--secondaryTextColor);
  overflow-wrap: anywhere;
}

.vocab-senses {
  display: flex;
  flex-direction: column;
  gap: 4px;
  margin-top: 6px;
  padding: 6px 8px;
  border-radius: 6px;
  background: var(--itemBgColor);
}

.vocab-sense {
  display: grid;
  grid-template-columns: 14px 1fr;
  gap: 1px 4px;
  font-size: 11px;
  line-height: 1.5;
}

.vocab-sense-index { color: var(--editorColor50); }
.vocab-sense-def { overflow-wrap: anywhere; }

.vocab-sense-example {
  grid-column: 2;
  color: var(--editorColor50);
  font-size: 11px;
}

.vocab-note {
  font-size: 11px;
  color: var(--editorColor50);
  overflow-wrap: anywhere;
}

.vocab-meta {
  display: flex;
  gap: 8px;
  margin-top: 2px;
  font-size: 11px;
  color: var(--editorColor50);
}

.vocab-due-tag { color: var(--el-color-warning, #e6a23c); }

.vocab-row-actions {
  display: flex;
  flex: 0 0 auto;
}

.vocab-empty {
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  gap: 8px;
  flex: 1 1 auto;
  padding: 24px 16px;
  color: var(--secondaryTextColor);
  font-size: 12px;
  text-align: center;
}

.vocab-empty-sub { color: var(--editorColor50); }

.vocab-footer {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  padding: 8px 12px;
  border-top: 1px solid var(--itemBgColor);
  flex-shrink: 0;
}

.vocab-primary {
  border: 0;
  border-radius: 4px;
  background: var(--themeColor, #409eff);
  color: #fff;
  font-size: 12px;
  padding: 5px 12px;
  cursor: pointer;
}

.vocab-primary:disabled { opacity: 0.5; cursor: not-allowed; }

.vocab-footer-count {
  font-size: 11px;
  color: var(--secondaryTextColor);
}

.vocab-review-head {
  display: flex;
  align-items: center;
  gap: 8px;
  height: 32px;
  padding: 0 12px;
  flex-shrink: 0;
  font-size: 12px;
  color: var(--secondaryTextColor);
}

.vocab-review-progress { font-weight: 600; }
.vocab-review-stats { margin-left: auto; }

.vocab-card {
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  gap: 12px;
  flex: 1 1 auto;
  min-height: 180px;
  margin: 8px 12px;
  padding: 20px;
  border: 1px solid var(--itemBgColor);
  border-radius: 12px;
  background: var(--editorBgColor, transparent);
  cursor: pointer;
  text-align: center;
  overflow-wrap: anywhere;
}

.vocab-card-face {
  font-size: 20px;
  font-weight: 600;
}

.vocab-card-hint {
  font-size: 11px;
  color: var(--editorColor50);
}

.vocab-card-word {
  font-size: 13px;
  color: var(--secondaryTextColor);
}

.vocab-card-phonetic {
  margin-left: 6px;
  font-size: 12px;
  font-weight: 400;
}

.vocab-card-back {
  display: flex;
  flex-direction: column;
  gap: 8px;
  font-size: 15px;
  font-weight: 600;
}

.vocab-card-sense {
  display: flex;
  flex-direction: column;
  gap: 2px;
}

.vocab-card-example {
  color: var(--editorColor50);
  font-size: 12px;
  font-weight: 400;
}

.vocab-card-note {
  font-size: 12px;
  color: var(--editorColor50);
}

.vocab-feedback {
  display: flex;
  gap: 6px;
  padding: 0 12px;
  flex-shrink: 0;
}

.vocab-fb-btn {
  flex: 1 1 0;
  border: 1px solid var(--itemBgColor);
  border-radius: 6px;
  background: transparent;
  color: var(--editorColor);
  font-size: 12px;
  padding: 8px 4px;
  cursor: pointer;
}

.vocab-fb-key {
  margin-left: 4px;
  font-size: 10px;
  color: var(--editorColor50);
}

.vocab-fb-btn--forgot:hover { border-color: #f56c6c; }
.vocab-fb-btn--fuzzy:hover { border-color: #e6a23c; }
.vocab-fb-btn--know:hover { border-color: #67c23a; }

.vocab-review-tip {
  margin: 8px 12px 12px;
  font-size: 11px;
  color: var(--editorColor50);
  text-align: center;
  flex-shrink: 0;
}

.vocab-resize {
  position: absolute;
  left: 0;
  top: 0;
  bottom: 0;
  width: 4px;
  z-index: 1;
  cursor: col-resize;
}

/* 与左栏 sideBar / 右栏 aiChatBar 同款纺锤高亮：原来用整块半透明色块，
   现改为 2px 薄荷绿（#6ed2bc）渐变线，中段最粗最浓、两端沿椭圆曲线收细淡出。 */
.vocab-resize::after {
  content: '';
  position: absolute;
  left: 0;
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

.vocab-resize:hover::after,
.vocab-resize.dragging::after {
  opacity: 1;
}
</style>
