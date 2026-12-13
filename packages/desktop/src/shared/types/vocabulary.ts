/**
 * 生词本数据模型（v2 词典版）。
 *
 * v1 是「原文 + 一句译文」的翻译收藏列表，不像词典；v2 只收英文词条，
 * 字段由「查词」意图的结构化 LLM 输出产生：英文词 + 音标 + 词性 + 义项。
 * 数据只存渲染端 localStorage，不经 main、不写工程根、不参与判分。
 * v1 数据不迁移，清空重建（用户 2026-12-14 裁决）。
 */

export type Mastery = 0 | 1 | 2 | 3

/** 一条义项：中文释义 + 体现该义项的英文例句。 */
export interface DictionarySense {
  def: string
  example: string
}

/** 查词返回的词条核心字段（核心版，字段越少查词越快）。 */
export interface DictionaryDefinition {
  /** 永远英文单词或短语，中文选区译出的多个英文词也按英文 storing。 */
  word: string
  /** 国际音标，含斜杠；不确定时为空串。 */
  phonetic: string
  /** 词性缩写，多个用 " / " 分隔。 */
  pos: string
  senses: DictionarySense[]
}

/** 落在生词本里的词条 = 词典核心字段 + 用户私有复习进度与来源。 */
export interface VocabularyEntry extends DictionaryDefinition {
  id: string
  /** 选区所在文档绝对路径，点击可跳回。 */
  source?: string
  /** 文档名，列表里显示。 */
  sourceTitle?: string
  /** 用户备注。 */
  note?: string
  mastery: Mastery
  createdAt: number
  lastReviewedAt: number
  reviewCount: number
  /**
   * v3 云同步预留：本地变更时间戳与服务端 id。
   * v2 只写入 updatedAt（=createdAt），remoteId 恒空，UI 不暴露。
   */
  updatedAt: number
  remoteId?: string
}

export type VocabularyFeedback = 'know' | 'fuzzy' | 'forgot'

/** v1 数据不迁移：新 key 隔离旧格式，并在首次加载时清掉旧 key。 */
export const VOCAB_STORAGE_KEY = 'wenlan-vocabulary-v2'
export const LEGACY_VOCAB_STORAGE_KEYS = ['wenlan-vocabulary-v1'] as const
export const VOCAB_FORMAT_VERSION = 2

export const ENTRY_LIMIT = 2000
export const WORD_LIMIT = 120
export const PHONETIC_LIMIT = 120
export const POS_LIMIT = 120
export const DEF_LIMIT = 500
export const EXAMPLE_LIMIT = 500
export const SENSES_LIMIT = 4
export const NOTE_LIMIT = 500
/** 中文译文里一次最多提取多少个英文查词候选，防批量请求过长。 */
export const CANDIDATE_LIMIT = 12

/** Leitner 到期间隔（毫秒）：mastery 0→10min，1→1d，2→3d，3→7d。 */
export const MASTERY_INTERVAL_MS: Record<Mastery, number> = {
  0: 10 * 60 * 1000,
  1: 24 * 60 * 60 * 1000,
  2: 3 * 24 * 60 * 60 * 1000,
  3: 7 * 24 * 60 * 60 * 1000
}

/** 词条去重键：英文忽略大小写、首尾空白。 */
export const normalizeWordKey = (word: string): string =>
  String(word ?? '').trim().toLowerCase()
