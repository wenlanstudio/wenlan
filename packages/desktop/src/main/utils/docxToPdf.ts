/**
 * docxToPdf — Office 模式「页内预览」的渲染后端。
 *
 * 把 pandoc 导出的 docx 交给本机 Word 静默转成 PDF（保真 = Word 所见即所得），
 * 把 PDF 路径与字节回传 renderer 渲染。只有 Word 一条路：Word 不可用即返回
 * 明确错误，renderer 提示「请检查或安装 Office 软件」并给「回退纸面」按钮——
 * 不静默降级到 LibreOffice，避免给出保真度不同却看似正常的 PDF 误导用户。
 */
import { execFile } from 'child_process'
import { promisify } from 'util'
import fs from 'fs'
import path from 'path'
import { app } from 'electron'
import log from 'electron-log'

const execFileAsync = promisify(execFile)

const DOCX_RESOURCE_DIR = path.join(
  app.isPackaged ? process.resourcesPath : app.getAppPath(),
  'static',
  'docx'
)
const WORD_TO_PDF_SCRIPT = path.join(DOCX_RESOURCE_DIR, 'word-to-pdf.ps1')

export type PdfEngine = 'word'

export interface DocxToPdfResult {
  ok: boolean
  pdfPath?: string
  /** PDF 字节，供 sandbox renderer 直接渲染（不依赖 file:// 读盘）。 */
  pdfBytes?: Uint8Array
  engine?: PdfEngine
  error?: string
}

/** Word COM 首次启动较慢，给足超时。 */
const CONVERT_TIMEOUT_MS = 90_000

const runCommand = async(command: string, args: string[]): Promise<string> => {
  const { stdout } = await execFileAsync(command, args, {
    timeout: CONVERT_TIMEOUT_MS,
    windowsHide: true,
    maxBuffer: 2 * 1024 * 1024
  })
  return stdout
}

/** Windows 上系统自带 powershell.exe；PowerShell 7 (pwsh) 为可选备选。 */
const powershellCandidates = (): string[] =>
  process.platform === 'win32' ? ['powershell.exe', 'pwsh.exe'] : []

const convertWithWord = async(docxPath: string, pdfPath: string): Promise<void> => {
  if (!fs.existsSync(WORD_TO_PDF_SCRIPT)) {
    throw new Error('Word 转换脚本缺失（word-to-pdf.ps1）')
  }
  let lastError = ''
  for (const ps of powershellCandidates()) {
    try {
      await runCommand(ps, [
        '-NoProfile',
        '-NonInteractive',
        '-ExecutionPolicy',
        'Bypass',
        '-File',
        WORD_TO_PDF_SCRIPT,
        docxPath,
        pdfPath
      ])
      return
    } catch (error) {
      lastError = error instanceof Error ? error.message : String(error)
    }
  }
  throw new Error(lastError || '未找到 PowerShell')
}

/** 把一个已存在的 docx 用本机 Word 转成 PDF。失败返回明确错误。 */
export const convertDocxToPdf = async(docxPath: string): Promise<DocxToPdfResult> => {
  try {
    if (!fs.existsSync(docxPath)) {
      return { ok: false, error: `docx 不存在：${docxPath}` }
    }
    if (process.platform !== 'win32') {
      return { ok: false, error: '页内预览需要 Windows + Microsoft Word' }
    }
    const pdfPath = `${docxPath.slice(0, -path.extname(docxPath).length)}.pdf`
    await convertWithWord(docxPath, pdfPath)
    if (!fs.existsSync(pdfPath) || fs.statSync(pdfPath).size === 0) {
      throw new Error('Word 未产出有效 PDF')
    }
    const bytes = new Uint8Array(fs.readFileSync(pdfPath))
    return { ok: true, pdfPath, pdfBytes: bytes, engine: 'word' }
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error)
    log.error('docx→pdf failed:', error)
    return { ok: false, error: message }
  }
}
