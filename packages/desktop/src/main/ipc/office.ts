/**
 * Office 模式（导出工作台）的主进程侧。
 *
 * 页叶薄壳把当前文档导出成临时 docx，交给系统默认 Office（Word / WPS）打开；
 * 用户在外部窗口里的改动不回写 md——docx 是一次性交付副本，md 仍是唯一真相源。
 *
 * 避让说明：本模块不修改 `menu/actions/file.ts`（另一处排版任务正在改），
 * 而是复用抽出的 `utils/docxPipeline.ts` 组同一套 docx 参数；IPC 通道暂不写进
 * `shared/types/ipc.ts`（同一任务的 M 文件），renderer 侧用局部类型逃逸调用。
 * 待排版任务收敛后补齐通道声明并合并 pipeline 即可。
 */
import fs from 'fs'
import os from 'os'
import path from 'path'
import { createHash } from 'crypto'
import {
  BrowserWindow,
  dialog,
  ipcMain,
  shell
} from 'electron'
import log from 'electron-log'
import pandoc, {
  getPandocLanguage,
  getPandocReader,
  getReaderExtensions
} from '../utils/pandoc'
import { docxReaderFrom } from '../utils/crossref'
import { getPath } from '../utils'
import { prepareDocxPipeline } from '../utils/docxPipeline'
import { convertDocxToPdf, type PdfEngine } from '../utils/docxToPdf'
import { getCurrentLanguage } from '../i18n'

interface PreviousCopy {
  path: string
  mtimeMs: number
  size: number
}

interface OfficeExportRequest {
  markdown: string
  formatSpec?: string
  /** true = formatSpec 是合成的 thesis-lite 默认（文档未声明 format）。 */
  formatLite?: boolean
  sourceDir?: string
  title?: string
  superSubScript?: boolean
  footnote?: boolean
  texMathDollars?: boolean
  texMathGfm?: boolean
  texMathSingleBackslash?: boolean
  texMathDoubleBackslash?: boolean
}

export interface OfficeExportResult {
  ok: boolean
  filePath?: string
  /** 本次副本的基线，供下次刷新比较。 */
  mtimeMs?: number
  size?: number
  /** shell.openPath 的错误文本；'' 或 undefined = 已成功交给默认 Office。 */
  openError?: string
  /** 非致命降级说明（如 lite 缺 python 回退默认样式），成功时也可能有值。 */
  warning?: string
  error?: string
}

/** 页内 PDF 预览通道结果：PDF 字节直接回传 sandbox renderer，无需 file:// 读盘。 */
export interface OfficePreviewResult {
  ok: boolean
  docxPath?: string
  pdfPath?: string
  pdfBytes?: Uint8Array
  engine?: PdfEngine
  mtimeMs?: number
  size?: number
  /** 非致命降级说明，成功时也可能有值。 */
  warning?: string
  error?: string
}

const OFFICE_TMP_ROOT = path.join(os.tmpdir(), 'wenlan-office')
const MAX_KEPT_COPIES = 3

const safeStem = (title?: string): string => {
  const base = (title || 'untitled')
    .replace(/[\\/:*?"<>|]/g, '_')
    .replace(/\s+/g, '_')
    .slice(0, 60)
  return base || 'untitled'
}

/** 同文档只保留最近几份副本；Word 正占用的文件删不掉就跳过。 */
const pruneOldCopies = (stem: string): void => {
  try {
    const entries = fs.readdirSync(OFFICE_TMP_ROOT)
      .filter(name => name.startsWith(`${stem}-`) && name.endsWith('.docx'))
      .map(name => {
        const full = path.join(OFFICE_TMP_ROOT, name)
        try {
          return { full, mtimeMs: fs.statSync(full).mtimeMs }
        } catch {
          return null
        }
      })
      .filter((x): x is { full: string; mtimeMs: number } => x !== null)
      .sort((a, b) => b.mtimeMs - a.mtimeMs)
    for (const entry of entries.slice(MAX_KEPT_COPIES)) {
      try {
        fs.rmSync(entry.full, { force: true })
      } catch {
        // Word/WPS 仍持有句柄时保留，下次再试。
      }
    }
  } catch {
    // 临时目录不存在等，无需处理。
  }
}

const previousWasChanged = (previous?: PreviousCopy | null): boolean => {
  if (!previous?.path) return false
  try {
    const stat = fs.statSync(previous.path)
    return stat.mtimeMs !== previous.mtimeMs || stat.size !== previous.size
  } catch {
    return false
  }
}

/**
 * 另存对话框的默认文件名：剥掉内部防冲突用的 `-<8位hex>` nonce 后缀，
 * 用户带走的是干净名字（`论文.docx` 而非 `论文-1a2b3c4d.docx`）。
 * 仅对本模块临时目录里的产物生效，外部传入的路径原样返回。
 */
const userFacingName = (filePath: string): string => {
  if (path.dirname(filePath) !== OFFICE_TMP_ROOT) return path.basename(filePath)
  return path.basename(filePath).replace(/-[0-9a-f]{8}(\.[A-Za-z0-9]+)$/i, '$1')
}

interface ExportedDocx {
  outPath: string
  stem: string
  mtimeMs: number
  size: number
  /** 非致命降级说明（lite 回退裸 pandoc），转发给 renderer 提示。 */
  warning?: string
}

/**
 * 导出 docx 内核：Office 外部打开与页内 PDF 预览共用同一套 pandoc + 排版参数。
 * 每次写新文件名，避开 Word/WPS 持有句柄或 ~$ 锁文件时的覆盖冲突。
 */
const exportDocxCore = async(req: OfficeExportRequest): Promise<ExportedDocx> => {
  fs.mkdirSync(OFFICE_TMP_ROOT, { recursive: true })
  const stem = safeStem(req.title)
  const nonce = createHash('sha1')
    .update(`${req.sourceDir ?? ''}|${req.title ?? ''}|${Date.now()}|${Math.random()}`)
    .digest('hex')
    .slice(0, 8)
  const outPath = path.join(OFFICE_TMP_ROOT, `${stem}-${nonce}.docx`)

  const extensions = await getReaderExtensions()
  const reader = getPandocReader({
    superSubScript: req.superSubScript === true,
    footnotes: req.footnote === true,
    texMathDollars: req.texMathDollars === true,
    texMathGfm: req.texMathGfm === true,
    texMathSingleBackslash: req.texMathSingleBackslash === true,
    texMathDoubleBackslash: req.texMathDoubleBackslash === true
  }, extensions)
  // crossref 的 `{#fig:id}` / `{.unnumbered}` 只有 markdown reader 解析。
  // lite = 文档未声明 format 的合成默认（thesis 外观，不编号不目录）；python
  // 缺失时返回 null，回退裸 pandoc 并带上提示，不挡导出。
  const docx = req.formatSpec
    ? await prepareDocxPipeline(req.formatSpec, { lite: req.formatLite === true })
    : null
  const warning = !docx && req.formatSpec
    ? '未检测到 Python / python-docx，本次导出回退默认样式（未应用论文排版）'
    : undefined
  const effectiveReader = docx ? docxReaderFrom(reader, extensions) : reader
  try {
    await pandoc.toFile('docx', outPath, req.markdown, {
      cwd: req.sourceDir,
      resourcePath: req.sourceDir,
      reader: effectiveReader,
      metadata: { lang: getPandocLanguage(getCurrentLanguage()) },
      extraArgs: docx?.extraArgs
    })
    if (docx) await docx.finish(outPath)
  } finally {
    docx?.cleanup()
  }

  const stat = fs.statSync(outPath)
  return { outPath, stem, mtimeMs: stat.mtimeMs, size: stat.size, warning }
}

export const registerOfficeHandlers = (): void => {
  /** 刷新前先问：上一副本相对其基线有变化 = 用户在 Office 里改过。 */
  ipcMain.handle('mt::office::check-changed', (
    _e,
    previous: PreviousCopy | null
  ): boolean => previousWasChanged(previous))

  /** 导出到新文件名 → 交给系统默认 Office 打开。一次调用完成「刷新」。 */
  ipcMain.handle('mt::office::export-temp', async(
    _e,
    req: OfficeExportRequest
  ): Promise<OfficeExportResult> => {
    try {
      const { outPath, stem, mtimeMs, size, warning } = await exportDocxCore(req)
      const openError = await shell.openPath(outPath)
      pruneOldCopies(stem)
      return {
        ok: true,
        filePath: outPath,
        mtimeMs,
        size,
        openError: openError || '',
        warning
      }
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err)
      log.error('Office temp export failed:', err)
      return { ok: false, error: message }
    }
  })

  /**
   * 页内 PDF 预览：导出 docx → 本机 Word COM 静默转 PDF → 字节回传。
   * 与 export-temp 共用导出内核，只是不弹外部窗口；Word 不可用 / 转换失败
   * 时仍回传 docx 路径，让 renderer 提示装 Office 并保留「在 Word 中打开」
   * 与「回退纸面」兜底，不静默降级到别的排版引擎。
   */
  ipcMain.handle('mt::office::export-preview', async(
    event,
    req: OfficeExportRequest
  ): Promise<OfficePreviewResult> => {
    const reportStage = (stage: 'docx' | 'word' | 'pdf'): void => {
      try {
        event.sender.send('mt::office::preview-progress', stage)
      } catch {
        // Renderer may have been torn down by a view switch; the result still returns.
      }
    }
    try {
      reportStage('docx')
      const { outPath, stem, mtimeMs, size, warning } = await exportDocxCore(req)
      pruneOldCopies(stem)
      reportStage('word')
      const converted = await convertDocxToPdf(outPath)
      reportStage('pdf')
      if (!converted.ok || !converted.pdfBytes) {
        return {
          ok: false,
          docxPath: outPath,
          mtimeMs,
          size,
          warning,
          error: converted.error || 'PDF 转换失败'
        }
      }
      return {
        ok: true,
        docxPath: outPath,
        pdfPath: converted.pdfPath,
        pdfBytes: converted.pdfBytes,
        engine: converted.engine,
        mtimeMs,
        size,
        warning
      }
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err)
      log.error('Office preview export failed:', err)
      return { ok: false, error: message }
    }
  })

  /** 在外部默认 Office 中打开已有 docx（页内预览失败时的显式兜底）。 */
  ipcMain.handle('mt::office::open-path', async(
    _e,
    docxPath: string
  ): Promise<{ ok: boolean; error?: string }> => {
    try {
      const error = await shell.openPath(docxPath)
      return error ? { ok: false, error } : { ok: true }
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err)
      return { ok: false, error: message }
    }
  })

  /** 另存副本：Office 里的改动不回写 md，但需要能把定稿带走。 */
  ipcMain.handle('mt::office::save-copy', async(
    event,
    sourcePath: string
  ): Promise<{ ok: boolean; filePath?: string; error?: string }> => {
    try {
      // 对话框挂发起调用的窗口：教学窗多窗下不能落到焦点之外的窗。
      const win = BrowserWindow.fromWebContents(event.sender)
        ?? BrowserWindow.getFocusedWindow()
        ?? BrowserWindow.getAllWindows()[0]
      const saveOptions = {
        defaultPath: path.join(getPath('documents'), userFacingName(sourcePath)),
        filters: [{ name: 'Word 文档', extensions: ['docx'] }]
      }
      const { filePath, canceled } = win
        ? await dialog.showSaveDialog(win, saveOptions)
        : await dialog.showSaveDialog(saveOptions)
      if (canceled || !filePath) return { ok: false }
      fs.copyFileSync(sourcePath, filePath)
      return { ok: true, filePath }
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err)
      log.error('Office save-copy failed:', err)
      return { ok: false, error: message }
    }
  })

  /** 另存 PDF：预览已在 docx 同目录产出同名 PDF，直接复制给用户。 */
  ipcMain.handle('mt::office::save-pdf', async(
    event,
    docxPath: string
  ): Promise<{ ok: boolean; filePath?: string; error?: string }> => {
    try {
      const ext = path.extname(docxPath) || '.docx'
      const pdfPath = `${docxPath.slice(0, -ext.length)}.pdf`
      if (!fs.existsSync(pdfPath)) {
        return { ok: false, error: 'PDF 不存在，请先生成预览' }
      }
      const win = BrowserWindow.fromWebContents(event.sender)
        ?? BrowserWindow.getFocusedWindow()
        ?? BrowserWindow.getAllWindows()[0]
      const saveOptions = {
        defaultPath: path.join(getPath('documents'), userFacingName(pdfPath)),
        filters: [{ name: 'PDF 文档', extensions: ['pdf'] }]
      }
      const { filePath, canceled } = win
        ? await dialog.showSaveDialog(win, saveOptions)
        : await dialog.showSaveDialog(saveOptions)
      if (canceled || !filePath) return { ok: false }
      fs.copyFileSync(pdfPath, filePath)
      return { ok: true, filePath }
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err)
      log.error('Office save-pdf failed:', err)
      return { ok: false, error: message }
    }
  })
}

