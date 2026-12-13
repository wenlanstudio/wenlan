/**
 * 生词本 store（v2 词典版）：localStorage 持久化 + 300ms 防抖落盘，
 * 逐字段 sanitize + 上限 2000 + 按 normalizeWordKey 去重。
 *
 * 与 aiChat store 同构，但不经任何 IPC：生词本是用户个人创作侧数据，
 * 不写工程根、不落任务文件、不参与判分；教学窗由右栏能力标志统一门控。
 * v1 的「原文 + 一句译文」数据不迁移：首次加载清掉旧 key，清空重建。
 * v3 云同步只需在 persist/load 处加适配层，字段（updatedAt/remoteId）已预留。
 */
import { computed, ref, watch } from 'vue'
import { defineStore } from 'pinia'
import {
  DEF_LIMIT, ENTRY_LIMIT, EXAMPLE_LIMIT, LEGACY_VOCAB_STORAGE_KEYS,
  MASTERY_INTERVAL_MS, NOTE_LIMIT, PHONETIC_LIMIT, POS_LIMIT, SENSES_LIMIT,
  VOCAB_FORMAT_VERSION, VOCAB_STORAGE_KEY, WORD_LIMIT, normalizeWordKey,
  type DictionaryDefinition, type DictionarySense,
  type Mastery, type VocabularyEntry, type VocabularyFeedback
} from '@shared/types/vocabulary'

const genId = (): string =>
  typeof crypto !== 'undefined' && 'randomUUID' in crypto
    ? crypto.randomUUID()
    : `v-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`

const asText = (value: unknown, limit: number): string =>
  typeof value === 'string' ? value.trim().slice(0, limit) : ''

const asMastery = (value: unknown): Mastery => {
  const n = Number(value)
  return n === 0 || n === 1 || n === 2 || n === 3 ? n : 0
}

const asTimestamp = (value: unknown, fallback: number): number => {
  const n = Number(value)
  return Number.isFinite(n) && n > 0 ? Math.floor(n) : fallback
}

const asSenses = (raw: unknown): DictionarySense[] => {
  if (!Array.isArray(raw)) return []
  const senses: DictionarySense[] = []
  for (const item of raw.slice(0, SENSES_LIMIT)) {
    if (!item || typeof item !== 'object') continue
    const sense = item as Partial<DictionarySense>
    const def = asText(sense.def, DEF_LIMIT)
    if (!def) continue
    senses.push({ def, example: asText(sense.example, EXAMPLE_LIMIT) })
  }
  return senses
}

/** 恢复时逐字段校验：防脏数据撑爆列表 / 触发渲染异常。重复词取最新一条。 */
export const sanitizeEntries = (raw: unknown): VocabularyEntry[] => {
  if (!Array.isArray(raw)) return []
  const now = Date.now()
  const byKey = new Map<string, VocabularyEntry>()
  for (const item of raw) {
    if (!item || typeof item !== 'object') continue
    const e = item as Partial<VocabularyEntry>
    const word = asText(e.word, WORD_LIMIT)
    const senses = asSenses(e.senses)
    // 词典词条没有中文义项就没有复习价值，视为脏数据丢弃。
    if (!word || !senses.length) continue
    const key = normalizeWordKey(word)
    const createdAt = asTimestamp(e.createdAt, now)
    const entry: VocabularyEntry = {
      id: typeof e.id === 'string' && e.id ? e.id : genId(),
      word,
      phonetic: asText(e.phonetic, PHONETIC_LIMIT),
      pos: asText(e.pos, POS_LIMIT),
      senses,
      source: typeof e.source === 'string' ? e.source.slice(0, 1000) : undefined,
      sourceTitle: typeof e.sourceTitle === 'string' ? e.sourceTitle.slice(0, 200) : undefined,
      note: typeof e.note === 'string' ? e.note.slice(0, NOTE_LIMIT) : undefined,
      mastery: asMastery(e.mastery),
      createdAt,
      lastReviewedAt: asTimestamp(e.lastReviewedAt, createdAt),
      reviewCount: Math.max(0, Math.floor(Number(e.reviewCount) || 0)),
      updatedAt: asTimestamp(e.updatedAt, createdAt),
      remoteId: typeof e.remoteId === 'string' ? e.remoteId : undefined
    }
    const prev = byKey.get(key)
    // 同词保留较新的一条（按 updatedAt），但留住已积累的复习进度与备注。
    if (prev) {
      entry.reviewCount = Math.max(prev.reviewCount, entry.reviewCount)
      entry.mastery = Math.max(prev.mastery, entry.mastery) as Mastery
      entry.note = entry.note || prev.note
      if (entry.updatedAt < prev.updatedAt) continue
    }
    byKey.set(key, entry)
  }
  return Array.from(byKey.values()).slice(-ENTRY_LIMIT)
}

/** v1 数据不迁移：只清旧 key，不读旧格式，避免把翻译列表误当词典词条。 */
const clearLegacy = (): void => {
  try {
    for (const key of LEGACY_VOCAB_STORAGE_KEYS) localStorage.removeItem(key)
  } catch {
    // SSR / 隐私模式：没有 localStorage 时静默跳过。
  }
}

const loadPersisted = (): VocabularyEntry[] => {
  clearLegacy()
  try {
    const raw = JSON.parse(localStorage.getItem(VOCAB_STORAGE_KEY) || 'null') as
      | { entries?: unknown }
      | unknown[]
      | null
    return sanitizeEntries(Array.isArray(raw) ? raw : raw?.entries)
  } catch {
    return []
  }
}

export interface VocabularyAddPayload extends DictionaryDefinition {
  source?: string
  sourceTitle?: string
}

const sourceOf = (payload: VocabularyAddPayload): Pick<VocabularyAddPayload, 'source' | 'sourceTitle'> => ({
  source: payload.source,
  sourceTitle: payload.sourceTitle
})

export const useVocabularyStore = defineStore('vocabulary', () => {
  const entries = ref<VocabularyEntry[]>(loadPersisted())
  const count = computed(() => entries.value.length)

  // 与 aiChat 同款防抖落盘：chunk/逐条编辑不必每次写盘。
  let saveTimer: ReturnType<typeof setTimeout> | undefined
  const persist = (): void => {
    if (saveTimer) clearTimeout(saveTimer)
    saveTimer = setTimeout(() => {
      try {
        localStorage.setItem(VOCAB_STORAGE_KEY, JSON.stringify({
          version: VOCAB_FORMAT_VERSION,
          entries: entries.value.slice(-ENTRY_LIMIT)
        }))
      } catch {
        // 配额满 / 隐私模式：内存态照常可用，不打断收藏。
      }
    }, 300)
  }
  watch(entries, persist, { deep: true })

  /** 浮窗按钮的已收藏态：同一英文词（忽略大小写/空白）已存在即 true。 */
  const hasWord = (word: string): boolean => {
    const key = normalizeWordKey(word)
    return Boolean(key) && entries.value.some(entry => normalizeWordKey(entry.word) === key)
  }

  const upsert = (payload: VocabularyAddPayload): VocabularyEntry | null => {
    const word = asText(payload.word, WORD_LIMIT)
    const senses = asSenses(payload.senses)
    if (!word || !senses.length) return null
    const phonetic = asText(payload.phonetic, PHONETIC_LIMIT)
    const pos = asText(payload.pos, POS_LIMIT)
    const now = Date.now()
    const existing = entries.value.find(entry => normalizeWordKey(entry.word) === normalizeWordKey(word))
    if (existing) {
      existing.word = word
      existing.phonetic = phonetic
      existing.pos = pos
      existing.senses = senses
      if (payload.source) existing.source = payload.source
      if (payload.sourceTitle) existing.sourceTitle = payload.sourceTitle
      existing.updatedAt = now
      return existing
    }
    const entry: VocabularyEntry = {
      id: genId(),
      word,
      phonetic,
      pos,
      senses,
      ...sourceOf(payload),
      mastery: 0,
      createdAt: now,
      lastReviewedAt: now,
      reviewCount: 0,
      updatedAt: now
    }
    entries.value.push(entry)
    if (entries.value.length > ENTRY_LIMIT) {
      entries.value.splice(0, entries.value.length - ENTRY_LIMIT)
    }
    return entry
  }

  /**
   * 单条收藏与批量查词收藏共用 upsert：批量结果一次写入、一次落盘。
   * 同批重复词只记一次，避免模型重复输出灌满列表。
   */
  const add = (payload: VocabularyAddPayload): VocabularyEntry | null => upsert(payload)
  const addMany = (payloads: VocabularyAddPayload[]): { added: number; updated: number } => {
    let added = 0
    let updated = 0
    const seen = new Set<string>()
    for (const payload of payloads) {
      const key = normalizeWordKey(asText(payload?.word, WORD_LIMIT))
      if (!key || seen.has(key)) continue
      seen.add(key)
      const existed = entries.value.some(entry => normalizeWordKey(entry.word) === key)
      if (upsert(payload)) {
        if (existed) updated += 1
        else added += 1
      }
    }
    return { added, updated }
  }

  const remove = (id: string): void => {
    const index = entries.value.findIndex(entry => entry.id === id)
    if (index !== -1) entries.value.splice(index, 1)
  }

  const updateNote = (id: string, note: string): void => {
    const entry = entries.value.find(item => item.id === id)
    if (!entry) return
    entry.note = asText(note, NOTE_LIMIT)
    entry.updatedAt = Date.now()
  }

  /** 闪卡打分：认识 +1（封顶 3）；模糊不变；忘了归零。三者都重置到期时钟。 */
  const applyFeedback = (id: string, feedback: VocabularyFeedback): void => {
    const entry = entries.value.find(item => item.id === id)
    if (!entry) return
    if (feedback === 'know') entry.mastery = Math.min(3, entry.mastery + 1) as Mastery
    else if (feedback === 'forgot') entry.mastery = 0
    entry.lastReviewedAt = Date.now()
    entry.reviewCount += 1
    entry.updatedAt = entry.lastReviewedAt
  }

  /** 到期队列：先按到期时间、再按收藏时间，保证复习顺序稳定。 */
  const dueEntries = (now: number = Date.now()): VocabularyEntry[] =>
    entries.value
      .filter(entry => now >= entry.lastReviewedAt + MASTERY_INTERVAL_MS[entry.mastery])
      .sort((a, b) => a.lastReviewedAt - b.lastReviewedAt || a.createdAt - b.createdAt)

  const exportJson = (): string => JSON.stringify({
    version: VOCAB_FORMAT_VERSION, entries: entries.value
  }, null, 2)

  /** 导入：同词保留本地复习进度，只补词典字段/备注；返回新增与跳过数。 */
  const importJson = (text: string): { added: number; skipped: number } => {
    let parsed: unknown
    try {
      parsed = JSON.parse(text)
    } catch {
      return { added: 0, skipped: 0 }
    }
    const raw = Array.isArray(parsed) ? parsed : (parsed as { entries?: unknown } | null)?.entries
    const incoming = sanitizeEntries(raw)
    let added = 0
    for (const item of incoming) {
      const existing = entries.value.find(entry => normalizeWordKey(entry.word) === normalizeWordKey(item.word))
      if (!existing) {
        entries.value.push(item)
        added += 1
        continue
      }
      if (item.senses.length && !existing.senses.length) existing.senses = item.senses
      if (item.phonetic && !existing.phonetic) existing.phonetic = item.phonetic
      if (item.pos && !existing.pos) existing.pos = item.pos
      if (item.note && !existing.note) existing.note = item.note
      existing.updatedAt = Math.max(existing.updatedAt, item.updatedAt)
    }
    if (entries.value.length > ENTRY_LIMIT) {
      entries.value.splice(0, entries.value.length - ENTRY_LIMIT)
    }
    return { added, skipped: incoming.length - added }
  }

  return {
    entries,
    count,
    hasWord,
    add,
    addMany,
    remove,
    updateNote,
    applyFeedback,
    dueEntries,
    exportJson,
    importJson
  }
})
