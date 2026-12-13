/**
 * 生词本 v2（词典版）store：英文词条去重/sanitize/上限/反馈/到期/
 * localStorage 往返/批量收藏/导入导出/旧格式清空重建。
 * 本 store 不依赖 window.electron，仅需 localStorage。
 */
import { describe, it, expect, vi, beforeEach } from 'vitest'
import { createPinia, setActivePinia } from 'pinia'
import {
  DEF_LIMIT, ENTRY_LIMIT, EXAMPLE_LIMIT, MASTERY_INTERVAL_MS, NOTE_LIMIT,
  VOCAB_FORMAT_VERSION, VOCAB_STORAGE_KEY, WORD_LIMIT,
  type DictionaryDefinition, type VocabularyEntry
} from '../../../src/shared/types/vocabulary'

const STORAGE_KEY = VOCAB_STORAGE_KEY
const LEGACY_KEY = 'wenlan-vocabulary-v1'
const def = (word: string, defText = '释义'): DictionaryDefinition => ({
  word,
  phonetic: '/wɜːd/',
  pos: 'n.',
  senses: [{ def: defText, example: `A sentence about ${word}.` }]
})

describe('vocabulary store', () => {
  beforeEach(() => {
    setActivePinia(createPinia())
    vi.resetModules()
    localStorage.clear()
  })

  const loadStore = async() => {
    const { useVocabularyStore, sanitizeEntries } = await import('../../../src/renderer/src/store/vocabulary')
    return { store: useVocabularyStore(), sanitizeEntries }
  }

  it('adds dictionary entries, dedupes by normalized word and keeps review progress', async() => {
    const { store } = await loadStore()
    const first = store.add({ ...def('  Follower ', '追随者'), source: 'd/a.md' })
    expect(first?.word).toBe('Follower')
    expect(first?.senses[0].def).toBe('追随者')
    expect(first?.mastery).toBe(0)

    store.applyFeedback(first!.id, 'know')
    expect(first!.mastery).toBe(1)

    const again = store.add(def('follower', '跟随者'))
    expect(store.count).toBe(1)
    expect(again?.id).toBe(first!.id)
    expect(again?.senses[0].def).toBe('跟随者')
    // 重复收藏不重置掌握度/复习次数。
    expect(again?.mastery).toBe(1)
    expect(again?.reviewCount).toBe(1)
    expect(store.hasWord(' FOLLOWER ')).toBe(true)
    expect(store.hasWord('别的词')).toBe(false)
  })

  it('adds a batch in one pass, skipping duplicates and invalid entries', async() => {
    const { store } = await loadStore()
    expect(store.addMany([
      def('leader', '领导者'),
      def('LEADER', '重复词'),
      { word: 'orphan', phonetic: '', pos: '', senses: [] },
      def('follower', '跟随者')
    ])).toEqual({ added: 2, updated: 0 })
    expect(store.entries.map(entry => entry.word)).toEqual(['leader', 'follower'])
    expect(store.addMany([def('leader', '领袖')])).toEqual({ added: 0, updated: 1 })
    expect(store.entries[0].senses[0].def).toBe('领袖')
  })

  it('applies Leitner feedback: know +1 (capped), fuzzy keeps, forgot resets', async() => {
    const { store } = await loadStore()
    const a = store.add(def('a'))!
    const b = store.add(def('b'))!
    const c = store.add(def('c'))!

    for (let i = 0; i < 4; i += 1) store.applyFeedback(a.id, 'know')
    expect(a.mastery).toBe(3)
    expect(a.reviewCount).toBe(4)

    store.applyFeedback(b.id, 'know')
    const before = b.mastery
    store.applyFeedback(b.id, 'fuzzy')
    expect(b.mastery).toBe(before)
    expect(b.reviewCount).toBe(2)

    store.applyFeedback(c.id, 'know')
    store.applyFeedback(c.id, 'know')
    store.applyFeedback(c.id, 'forgot')
    expect(c.mastery).toBe(0)
  })

  it('computes the due queue by mastery interval, preferring earliest due then oldest created', async() => {
    const { store } = await loadStore()
    const fresh = store.add(def('fresh'))!
    const old = store.add(def('old'))!
    const now = Date.now()
    old.lastReviewedAt = now - MASTERY_INTERVAL_MS[0] - 1000
    expect(store.dueEntries(now).map(entry => entry.id)).toEqual([old.id])
    expect(store.dueEntries(now).some(entry => entry.id === fresh.id)).toBe(false)

    store.applyFeedback(old.id, 'know')
    expect(store.dueEntries().some(entry => entry.id === old.id)).toBe(false)
  })

  it('sanitizes dirty payloads: trims, caps lengths, clamps mastery, dedupes, caps total', async() => {
    const { sanitizeEntries } = await loadStore()
    const dirty = [
      { id: 'x', word: '  hello  ', phonetic: '/hə/', pos: 'n.', senses: [{ def: '你好', example: 'Hello.' }], mastery: 9, createdAt: -1 },
      { id: 'y', word: 'HELLO', phonetic: '', pos: '', senses: [{ def: '重复', example: '' }], mastery: 2, createdAt: 2000, updatedAt: 3000 },
      { word: '', senses: [{ def: '空词应丢弃', example: '' }] },
      { word: 'no-sense', senses: [] },
      null,
      {
        id: 'z', word: 'w'.repeat(WORD_LIMIT + 50), phonetic: 'p'.repeat(500), pos: 'x'.repeat(500),
        senses: Array.from({ length: 9 }, (_, i) => ({
          def: 'd'.repeat(DEF_LIMIT + 20) + i, example: 'e'.repeat(EXAMPLE_LIMIT + 20)
        })),
        note: 'n'.repeat(999)
      }
    ]
    const clean = sanitizeEntries(dirty)
    expect(clean).toHaveLength(2)
    const hello = clean.find(entry => entry.word === 'hello')
    expect(hello).toBeDefined()
    expect(hello?.mastery).toBe(0) // 9 被钳到合法范围
    const long = clean.find(entry => entry.word.startsWith('w'))
    expect(long?.word).toBe('w'.repeat(WORD_LIMIT))
    expect(long?.phonetic.length).toBeLessThanOrEqual(120)
    expect(long?.pos.length).toBeLessThanOrEqual(120)
    expect(long?.senses).toHaveLength(4)
    expect(long?.senses[0].def.length).toBe(DEF_LIMIT)
    expect(long?.senses[0].example.length).toBe(EXAMPLE_LIMIT)
    expect(long?.note).toHaveLength(NOTE_LIMIT)

    const many = Array.from({ length: ENTRY_LIMIT + 20 }, (_, i) => def(`word-${i}`, `译-${i}`))
    expect(sanitizeEntries(many)).toHaveLength(ENTRY_LIMIT)
  })

  it('clears the v1 storage key instead of migrating the old translation list', async() => {
    localStorage.setItem(LEGACY_KEY, JSON.stringify({
      entries: [{ word: '旧词', translation: '旧译文', mastery: 3 }]
    }))
    const { store } = await loadStore()
    expect(store.count).toBe(0)
    expect(localStorage.getItem(LEGACY_KEY)).toBeNull()
  })

  it('persists to localStorage with debounce and restores on reload', async() => {
    const { store: first } = await loadStore()
    const entry = first.add({ ...def('persist', '持久化'), source: 'd/x.md' })!
    first.updateNote(entry.id, '  例句备注  ')
    expect(entry.note).toBe('例句备注')
    await new Promise(resolve => setTimeout(resolve, 400))
    const raw = localStorage.getItem(STORAGE_KEY)
    expect(raw).toBeTruthy()
    expect(JSON.parse(raw!).version).toBe(VOCAB_FORMAT_VERSION)

    vi.resetModules()
    setActivePinia(createPinia())
    const { store: second } = await loadStore()
    expect(second.entries).toHaveLength(1)
    expect(second.entries[0].word).toBe('persist')
    expect(second.entries[0].note).toBe('例句备注')
    expect(second.entries[0].source).toBe('d/x.md')
    expect(NOTE_LIMIT).toBeGreaterThan(0)
  })

  it('round-trips export/import, keeping local review progress on conflicts', async() => {
    const { store } = await loadStore()
    const local = store.add(def('shared', '本地释义'))!
    store.applyFeedback(local.id, 'know')
    const json = store.exportJson()
    expect(JSON.parse(json).version).toBe(VOCAB_FORMAT_VERSION)

    store.remove(local.id)
    expect(store.count).toBe(0)
    expect(store.importJson(json)).toEqual({ added: 1, skipped: 0 })
    expect(store.entries[0].senses[0].def).toBe('本地释义')
    expect(store.entries[0].mastery).toBe(1)

    store.importJson(JSON.stringify({ entries: [def('new', '新词')] }))
    expect(store.importJson('not json')).toEqual({ added: 0, skipped: 0 })
    expect(store.entries.map((entry: VocabularyEntry) => entry.word)).toEqual(['shared', 'new'])
  })
})
