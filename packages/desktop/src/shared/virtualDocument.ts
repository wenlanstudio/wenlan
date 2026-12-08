/**
 * 内存型考试卷的合成 URI 与判定（ASSESSMENT-DELIVERY §4.3）。
 *
 * 合成 URI `wenlan-exam://<sessionId>/<materialId>` 标识一份考卷：
 * 无盘路径、不落盘、整链排除（会话恢复 / 文件树 / watcher / 全文搜索 /
 * quick open / 最近文件 / 另存为与 Word/PDF/PPTX 导出 / 自动保存）。
 * 崩溃恢复不靠本地，靠服务端草稿重拉（设计 §八）。
 *
 * 本模块零依赖、跨进程共用（主进程闸门与渲染层短路都从这里判定），
 * 保证"是不是内存文档"只有一处语义。
 */

export const VIRTUAL_EXAM_SCHEME = 'wenlan-exam://'

/** 拼合成 URI（sessionId / materialId 做 URL 编码，防路径注入与歧义）。 */
export const makeExamUri = (sessionId: string | number, materialId: string | number): string =>
  `${VIRTUAL_EXAM_SCHEME}${encodeURIComponent(String(sessionId))}/${encodeURIComponent(String(materialId))}`

/** 是不是内存型合成 URI（按 scheme 判定，不依赖 virtual 标记）。 */
export const isExamUri = (pathname: unknown): boolean =>
  typeof pathname === 'string' && pathname.startsWith(VIRTUAL_EXAM_SCHEME)

/**
 * 文档是不是内存型（跨进程唯一判定）。
 * virtual 标记与合成 URI 任一命中即为真——标记是显式声明，URI 是兜底
 * （IPC 裸 payload 没带标记时仍认得出）。
 */
export const isVirtualDocument = (doc: { pathname?: string | null; virtual?: boolean } | null | undefined): boolean =>
  !!doc && (doc.virtual === true || isExamUri(doc.pathname))

/** 解析合成 URI；非法形态返回 null。 */
export const parseExamUri = (uri: string): { sessionId: string; materialId: string } | null => {
  if (!isExamUri(uri)) return null
  const rest = uri.slice(VIRTUAL_EXAM_SCHEME.length)
  const slash = rest.indexOf('/')
  if (slash <= 0 || slash === rest.length - 1) return null
  try {
    return {
      sessionId: decodeURIComponent(rest.slice(0, slash)),
      materialId: decodeURIComponent(rest.slice(slash + 1))
    }
  } catch {
    return null
  }
}
