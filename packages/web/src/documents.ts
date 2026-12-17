import { createPlatformPath } from '../../desktop/src/common/filesystem/platformPath'
import { hostRequest, isEmbedded } from './host'
import { GUEST_DOC_CONTENT, GUEST_DOC_ID, GUEST_DOC_TITLE, guestMode, readGuestDraft, writeGuestDraft } from './demo-doc'

/** ADR-29 ⑩：浏览器版只通过打开 / 保存 / 列出三个操作使用文档；W3b 起带目录树字段 */
export interface DocumentInfo {
  id: string
  title: string
  /** 父目录编号（'0' = 根目录） */
  parentId: string
  /** 同级排序 */
  sort: number
  /** 是否目录 */
  isDir: boolean
  updatedAt?: string
}

export interface DocumentContent extends DocumentInfo {
  content: string
}

export interface ExportOutcome {
  ok: boolean
  error?: string
  warnings?: string[]
}

/** 开发态 /api 没有目录树：独立打开时一律按根目录下的文档处理 */
const flat = (doc: { id: string | number, title: string, updatedAt?: string }): DocumentInfo => ({
  id: String(doc.id),
  title: doc.title,
  parentId: '0',
  sort: 0,
  isDir: false,
  updatedAt: doc.updatedAt,
})

/**
 * 两种传输：
 * - 被文枢网页嵌入 → 页面消息（文览页面不持有文枢登录凭证，ADR-29 ⑤）
 * - 独立打开 → 同源 /api（W2 开发态接口，W3 后由文枢提供同形接口）
 */
const useHost = isEmbedded()

/** 游客态文档（2026-12-17）：独立打开 + ?guest=1。单文档、零后端，
 *  改动写 localStorage 草稿（demo-doc.ts），清数据或「重置示例」才回原稿。 */
const guestInfo = (): DocumentInfo => ({
  id: GUEST_DOC_ID,
  title: GUEST_DOC_TITLE,
  parentId: '0',
  sort: 0,
  isDir: false,
  updatedAt: readGuestDraft()?.savedAt,
})
const guestContent = (): DocumentContent => ({
  ...guestInfo(),
  content: readGuestDraft()?.content ?? GUEST_DOC_CONTENT,
})

export async function listDocuments(): Promise<DocumentInfo[]> {
  if (guestMode()) return [guestInfo()]
  if (useHost) return await hostRequest<DocumentInfo[]>('list')
  const response = await fetch('/api/documents')
  if (!response.ok) throw new Error(`列出文档失败：${response.status}`)
  const data = await response.json() as { documents: Array<{ id: string, title: string, updatedAt?: string }> }
  return data.documents.map(flat)
}

export async function openDocument(id: string): Promise<DocumentContent> {
  // 游客态不认文档号：任何 id 都落到演示稿（防 ?doc= 越权也顺手成立）
  if (guestMode()) return guestContent()
  if (useHost) return await hostRequest<DocumentContent>('open', { id })
  const response = await fetch(`/api/documents/${encodeURIComponent(id)}`)
  if (!response.ok) throw new Error(`打开文档失败：${response.status}`)
  const doc = await response.json() as { id: string, title: string, content: string, updatedAt?: string }
  return { ...flat(doc), content: doc.content }
}

export async function saveDocument(id: string, patch: { title?: string, content?: string }): Promise<string> {
  if (guestMode()) return writeGuestDraft(patch.content ?? guestContent().content)
  if (useHost) {
    const data = await hostRequest<{ savedAt: string }>('save', { id, ...patch })
    return data.savedAt
  }
  const response = await fetch(`/api/documents/${encodeURIComponent(id)}`, {
    method: 'PUT',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(patch),
  })
  if (!response.ok) throw new Error(`保存文档失败：${response.status}`)
  const data = await response.json() as { savedAt: string }
  return data.savedAt
}

export async function createDocument(parentId?: string): Promise<DocumentContent> {
  if (guestMode()) return guestContent() // 游客态没有「新建」：保守回落演示稿
  if (useHost) return await hostRequest<DocumentContent>('create', { parentId })
  const response = await fetch('/api/documents', { method: 'POST' })
  if (!response.ok) throw new Error(`新建文档失败：${response.status}`)
  const doc = await response.json() as { id: string, title: string, content: string, updatedAt?: string }
  return { ...flat(doc), content: doc.content }
}

/** 新建目录（W3b）：只有文枢网页宿主提供，独立打开的开发态接口不支持 */
export async function createFolder(name: string, parentId?: string): Promise<DocumentInfo> {
  if (guestMode() || !useHost) throw new Error('目录树只在文枢网页中可用')
  return await hostRequest<DocumentInfo>('create-folder', { name, parentId })
}

/** 移动文档或目录（W3b）：环检测与归属校验在文枢服务端 */
export async function moveDocument(id: string, parentId: string, sort?: number): Promise<DocumentInfo> {
  if (guestMode() || !useHost) throw new Error('目录树只在文枢网页中可用')
  return await hostRequest<DocumentInfo>('move', { id, parentId, sort })
}

/** 删除文档：嵌入时由文枢网页代调（开发态 /api 不提供删除，独立打开时按失败处理） */
export async function deleteDocument(id: string): Promise<void> {
  if (guestMode()) throw new Error('游客模式只有一篇演示稿，删不得')
  if (useHost) {
    await hostRequest<boolean>('delete', { id })
    return
  }
  const response = await fetch(`/api/documents/${encodeURIComponent(id)}`, { method: 'DELETE' })
  if (!response.ok) throw new Error(`删除文档失败：${response.status}`)
}

/**
 * 导出图片型 PPTX（网页版当前不调用：桥接一律拒绝导出，界面也不出导出按钮）。
 * 保留实现与宿主 `export` 协议，等网页版导出重新开放时直接接回。
 */
export async function exportPptx(md: string, filename: string): Promise<ExportOutcome> {
  if (useHost) return await hostRequest<ExportOutcome>('export', { md, projection: 'teacher-pptx', filename })
  const response = await fetch('/api/export/pptx', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ md, projection: 'teacher-pptx' }),
  })
  if (!response.ok) return { ok: false, error: `服务端导出失败：${response.status}` }
  const blob = await response.blob()
  const url = URL.createObjectURL(blob)
  const link = document.createElement('a')
  link.href = url
  link.download = filename
  link.click()
  window.setTimeout(() => URL.revokeObjectURL(url), 10000)
  return { ok: true, warnings: [] }
}

export function idFromVirtualPath(pathname: string): string | null {
  const match = /^\/documents\/([^/]+)\.md$/.exec(pathname.replace(/\\/g, '/'))
  return match ? decodeURIComponent(match[1]) : null
}

export function virtualPath(id: string): string {
  return `/documents/${encodeURIComponent(id)}.md`
}

/** 浏览器版的窗口路径体系：文枢文档虚拟路径，统一用 POSIX 分隔符 */
export const webPath = createPlatformPath(false)
