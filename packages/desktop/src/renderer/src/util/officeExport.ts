/**
 * Office 模式的 renderer 侧封装：准备导出用的 markdown 与 FormatSpec，并调用
 * 主进程的临时 docx 导出通道。
 *
 * 与 `store/editor.ts` 的 pandoc 导出准备同款：图表围栏先由
 * `substituteDiagramFences` 换成 PNG（少了这步 pandoc 会导出成代码块），
 * `format` 声明经 `applyPageDefaults → formatToJson` 序列化给 reference.docx。
 *
 * 通道声明暂不写进 `shared/types/ipc.ts`（另一处排版任务正在改它），这里做一次
 * 局部类型逃逸；待任务收敛后把三个通道补进 IpcInvokeChannels 并删掉 cast。
 */
import { DEFAULT_PLANTUML_SERVER } from '@shared/types/preferences'
import { usePreferencesStore } from '@/store/preferences'
import { substituteDiagramFences } from '@/util/pandocDiagramExport'
import {
  THESIS_PRESET,
  applyPageDefaults,
  formatToJson,
  parseFormatSpec,
  type FormatSpec
} from '@/util/formatSpec'

export interface OfficeCopy {
  path: string
  mtimeMs: number
  size: number
}

export interface OfficeExportResult {
  ok: boolean
  filePath?: string
  mtimeMs?: number
  size?: number
  /** '' 或 undefined = 已交给系统默认 Office；非空 = 没有可用 Office，需回退纸面。 */
  openError?: string
  /** 非致命降级说明（lite 缺 python 回退默认样式），成功时也可能有值。 */
  warning?: string
  error?: string
}

/** 页内 PDF 预览结果：PDF 字节由主进程回传，renderer 直接喂给 pdfjs。 */
export interface OfficePreviewResult {
  ok: boolean
  docxPath?: string
  pdfBytes?: Uint8Array
  engine?: 'word'
  mtimeMs?: number
  size?: number
  /** 非致命降级说明，成功时也可能有值。 */
  warning?: string
  error?: string
}

const ipcInvoke = <T>(channel: string, ...args: unknown[]): Promise<T> => {
  const invoke = window.electron.ipcRenderer.invoke as unknown as (
    c: string,
    ...a: unknown[]
  ) => Promise<T>
  return invoke(channel, ...args)
}

/**
 * 页内预览的模块级缓存（跨组件实例共享）。
 *
 * 页视图有两个互斥挂载点（全屏 / 分屏右叶），切换视图组合会销毁重建
 * `pageLeafHost`。若把 PDF 结果留在组件 ref 里，每次切回都要重跑一次
 * pandoc + Word COM（十几秒）。这里按文档路径缓存「当时的 markdown → 结果」，
 * 命中且内容未变就直接复用，切视图零重排；只有手动刷新或文档内容真变了才重排。
 */
interface PreviewCacheEntry {
  markdown: string
  result: OfficePreviewResult
}
const previewCache = new Map<string, PreviewCacheEntry>()

export interface PreviewCacheOptions {
  pathname?: string
  title?: string
  /** 影响 docx 的偏好快照；偏好变化后不能复用旧 PDF。 */
  fingerprint?: string
}

/**
 * 排版偏好指纹：覆盖 `prepareOfficePayload` 里所有会影响 docx/PDF 的偏好。
 * 用 JSON 字符串而非引用相等——Pinia store 是响应式的，快照必须在生成时定格。
 */
export const previewFingerprint = (): string => {
  const prefs = usePreferencesStore()
  return JSON.stringify({
    docxPaper: prefs.docxPaper,
    docxMarginTop: prefs.docxMarginTop,
    docxMarginRight: prefs.docxMarginRight,
    docxMarginBottom: prefs.docxMarginBottom,
    docxMarginLeft: prefs.docxMarginLeft,
    docxGutter: prefs.docxGutter,
    docxHeaderDistance: prefs.docxHeaderDistance,
    docxFooterDistance: prefs.docxFooterDistance,
    docxHeaderText: prefs.docxHeaderText,
    docxAbstractPageNumber: prefs.docxAbstractPageNumber,
    docxTocContinueAbstract: prefs.docxTocContinueAbstract,
    docxAlternateHeader: prefs.docxAlternateHeader,
    sequenceTheme: prefs.sequenceTheme,
    drawioServer: prefs.drawioServer,
    superSubScript: prefs.superSubScript,
    footnote: prefs.footnote,
    texMathDollars: prefs.texMathDollars,
    texMathGfm: prefs.texMathGfm,
    texMathSingleBackslash: prefs.texMathSingleBackslash,
    texMathDoubleBackslash: prefs.texMathDoubleBackslash
  })
}

const previewCacheKey = (options: PreviewCacheOptions): string =>
  `${options.pathname || `title:${options.title ?? ''}`}|${options.fingerprint ?? ''}`

/** 命中缓存（同文档、markdown 与排版偏好均未变）返回上次结果，否则 null。 */
export const getCachedPreview = (
  markdown: string,
  options: PreviewCacheOptions
): OfficePreviewResult | null => {
  const hit = previewCache.get(previewCacheKey(options))
  return hit && hit.markdown === markdown ? hit.result : null
}

/** 成功生成后写入缓存；失败不缓存，下次仍会重试。 */
export const setCachedPreview = (
  markdown: string,
  options: PreviewCacheOptions,
  result: OfficePreviewResult
): void => {
  if (!result.ok || !result.pdfBytes) return
  previewCache.set(previewCacheKey(options), { markdown, result })
}

/** 手动强制重排时清除当前文档 + 当前偏好的缓存。 */
export const clearCachedPreview = (options: PreviewCacheOptions): void => {
  previewCache.delete(previewCacheKey(options))
}

/** 两条导出通道（外部 Word / 页内 PDF）共用的请求体准备。 */
interface OfficeExportPayload {
  markdown: string
  formatSpec?: string
  /** true = formatSpec 是合成的 thesis-lite 默认（文档未声明 format）。 */
  formatLite?: boolean
  sourceDir?: string
  title?: string
  superSubScript: boolean
  footnote: boolean
  texMathDollars: boolean
  texMathGfm: boolean
  texMathSingleBackslash: boolean
  texMathDoubleBackslash: boolean
}

/**
 * 未声明 `format` 的文档在 Office 链的默认排版：thesis 外观（lite）——字体/
 * 字号/行距/三线表来自预设，页面几何吃设置页偏好；不注入章节编号、不插目录、
 * 不跑 crossref（见 docxPipeline 的 lite 分支），标题保持作者手写的样子。
 * `lite: true` 同时传给 finish_docx，跳过论文结构分节（首个 h1 不独占封面节）。
 */
const defaultLiteSpec = (): FormatSpec => ({
  name: 'thesis',
  lite: true,
  styles: Object.fromEntries(
    Object.entries(THESIS_PRESET).map(([slot, props]) => [slot, { ...props }])
  ) as FormatSpec['styles']
})

const prepareOfficePayload = async(
  markdown: string,
  options: { pathname?: string; title?: string }
): Promise<OfficeExportPayload> => {
  const preferencesStore = usePreferencesStore()
  // pandoc reads the document as text and cannot draw a diagram fence — it would
  // arrive as a code block. Render the fences here, where the drawing engines live.
  const exportMarkdown = await substituteDiagramFences(markdown, {
    mermaidTheme: 'default',
    vegaTheme: 'latimes',
    plantumlServer: DEFAULT_PLANTUML_SERVER,
    sequenceTheme: preferencesStore.sequenceTheme as 'hand' | 'simple',
    drawioServer: preferencesStore.drawioServer
  })
  const spec = parseFormatSpec(markdown)
  const formatSpec = formatToJson(
    applyPageDefaults(spec ?? defaultLiteSpec(), preferencesStore)
  )

  return {
    markdown: exportMarkdown,
    formatSpec,
    formatLite: !spec,
    sourceDir: options.pathname ? window.path.dirname(options.pathname) : undefined,
    title: options.title,
    superSubScript: preferencesStore.superSubScript === true,
    footnote: preferencesStore.footnote === true,
    texMathDollars: preferencesStore.texMathDollars === true,
    texMathGfm: preferencesStore.texMathGfm === true,
    texMathSingleBackslash: preferencesStore.texMathSingleBackslash === true,
    texMathDoubleBackslash: preferencesStore.texMathDoubleBackslash === true
  }
}

/** 导出 docx 并交给系统默认 Office 打开（外部窗口路径）。 */
export const exportOfficeDocx = async(
  markdown: string,
  options: { pathname?: string; title?: string }
): Promise<OfficeExportResult> => {
  const payload = await prepareOfficePayload(markdown, options)
  return ipcInvoke<OfficeExportResult>('mt::office::export-temp', payload)
}

/** 导出 docx → 本机 Word COM 静默转 PDF → 字节回传，供页内嵌预览。 */
export const exportOfficePreview = async(
  markdown: string,
  options: { pathname?: string; title?: string }
): Promise<OfficePreviewResult> => {
  const payload = await prepareOfficePayload(markdown, options)
  return ipcInvoke<OfficePreviewResult>('mt::office::export-preview', payload)
}

/** 刷新前询问：用户在外部 Office 里改过上一副本吗。 */
export const checkOfficeChanged = (previous: OfficeCopy | null): Promise<boolean> =>
  ipcInvoke<boolean>('mt::office::check-changed', previous)

export const saveOfficeCopy = (
  sourcePath: string
): Promise<{ ok: boolean; filePath?: string; error?: string }> =>
  ipcInvoke<{ ok: boolean; filePath?: string; error?: string }>('mt::office::save-copy', sourcePath)

/** 把当前预览对应的 PDF 另存到用户指定位置（不重排）。 */
export const saveOfficePdf = (
  docxPath: string
): Promise<{ ok: boolean; filePath?: string; error?: string }> =>
  ipcInvoke<{ ok: boolean; filePath?: string; error?: string }>('mt::office::save-pdf', docxPath)

/** 页内预览失败时，把已有 docx 交给系统默认 Office 打开。 */
export const openOfficeExternal = (
  docxPath: string
): Promise<{ ok: boolean; error?: string }> =>
  ipcInvoke<{ ok: boolean; error?: string }>('mt::office::open-path', docxPath)
