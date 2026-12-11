import type { AiDocMeta } from '@shared/types/ai'

/**
 * 从文档全文提取 front-matter 元数据（title/subtitle/book/keywords），
 * 供站内问答的读者立场做领域锚点——「Follower」配上 book=大数据技术原理
 * 与应用，模型才不会当英文单词查词典。无 front-matter 或字段全空返回
 * undefined，调用方零成本跳过。数据走结构化克隆，只留纯字符串字段。
 */

const FIELD_LIMIT = 200

const FRONT_REG = /^---\r?\n([\s\S]*?)\r?\n---(?:\r?\n|$)/

const pickFields = (block: string): AiDocMeta | undefined => {
  const meta: AiDocMeta = {}
  for (const line of block.split(/\r?\n/)) {
    const match = /^([A-Za-z][\w-]*)\s*:\s*(.*)$/.exec(line)
    if (!match) continue
    const key = match[1].toLowerCase()
    const value = match[2].trim()
    if (!value) continue
    if (key === 'title') meta.title = value.slice(0, FIELD_LIMIT)
    else if (key === 'subtitle') meta.subtitle = value.slice(0, FIELD_LIMIT)
    else if (key === 'book') meta.book = value.slice(0, FIELD_LIMIT)
    else if (key === 'keywords') meta.keywords = value.slice(0, FIELD_LIMIT)
  }
  return Object.values(meta).some(Boolean) ? meta : undefined
}

export const parseDocMeta = (markdown: string): AiDocMeta | undefined => {
  const match = FRONT_REG.exec(String(markdown || ''))
  return match ? pickFields(match[1]) : undefined
}
