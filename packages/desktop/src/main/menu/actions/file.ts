import { rename as fsRename } from 'fs-extra'
import { execFile } from 'child_process'
import { promisify } from 'util'
import fs from 'fs'
import os from 'os'
import path from 'path'
import {
  BrowserWindow,
  app,
  dialog,
  shell,
  ipcMain,
  type IpcMainEvent,
  type MenuItem
} from 'electron'
import log from 'electron-log'
import { isDirectory, isFile, exists } from 'common/filesystem'
import { MARKDOWN_EXTENSIONS, HTML_SLIDE_EXTENSIONS, isDangerousExecutableFile, isMarkdownFile } from 'common/filesystem/paths'
import { checkUpdates, userSetting } from './marktext'
import { COMMANDS } from '../../commands'
import type { CommandManager } from '../../commands'
import { EXTENSION_HASN, PANDOC_EXTENSIONS, URL_REG } from '../../config'
import { normalizeAndResolvePath, resolveLocalLinkTarget, writeFile } from '../../filesystem'
import { writeMarkdownFile } from '../../filesystem/markdown'
import { getPath, getRecommendTitleFromMarkdownString } from '../../utils'
import pandoc, {
  PANDOC_EXPORT_FORMATS,
  formatLinksMedia,
  getPandocLanguage,
  getPandocReader,
  getReaderExtensions,
  listLinkedMedia,
  resolvePandocCommand,
  shouldMirrorMedia
} from '../../utils/pandoc'
import { t, getCurrentLanguage } from '../../i18n'
import {
  checkCrossref,
  configuredCrossrefPath,
  crossrefInstallGuide,
  docxReaderFrom,
  parsePandocVersion
} from '../../utils/crossref'
import type { PandocExportPayload, TabOptions, UnsavedFile } from '@shared/types/files'

const execFileAsync = promisify(execFile)

type Win = BrowserWindow | null | undefined

/**
 * docx 导出的资源目录。`static/` 受版本控制且由 electron-builder extraResources
 * 拷到 <resources>/static/；不能放 `resources/docx`——那个目录被 .gitignore 整体
 * 排除，是 md2slides 构建产物的位置，源文件放进去既进不了 git 也会被清掉。
 * base reference.docx 从 pandoc --print-default-data-file 现场生成（不内置，
 * 避免分发 GPL 资产）。
 */
const DOCX_RESOURCE_DIR = path.join(
  app.isPackaged ? process.resourcesPath : app.getAppPath(),
  'static',
  'docx'
)

interface DocxPipeline {
  referencePath: string
  extraArgs: string[]
  /** pandoc 写出成品后的收尾（分节页码 / TOC 位置 / 封面字段 / 域更新），原地改。 */
  finish: (outPath: string) => Promise<void>
  cleanup: () => void
}

/** Windows 的 Microsoft Store stub `python.exe` 只会弹商店，不会真跑；按
 * matplotlib 探测链的同款顺序试候选，第一个能跑通的才用它。 */
const pythonCandidates = (): Array<{ command: string; args: string[] }> =>
  process.platform === 'win32'
    ? [{ command: 'py', args: ['-3'] }, { command: 'python3', args: [] }, { command: 'python', args: [] }]
    : [{ command: 'python3', args: [] }, { command: 'python', args: [] }]

const runPythonScript = async(scriptArgs: string[], timeout = 30000): Promise<void> => {
  let lastError = ''
  for (const candidate of pythonCandidates()) {
    try {
      await execFileAsync(candidate.command, [...candidate.args, ...scriptArgs], { timeout })
      return
    } catch (error) {
      lastError = error instanceof Error ? error.message : String(error)
    }
  }
  throw new Error(lastError)
}

/**
 * 组装 docx 专用 pandoc 参数：FormatSpec → reference.docx + crossref 校验。
 * 缺 python / crossref / pandoc 时用明确报错挡住，不静默降级成裸 docx。
 * 只在文档声明了 `format` 时调用（未声明走 pandoc 默认模板 = 原始样式）。
 */
const prepareDocxPipeline = async(formatSpec: string): Promise<DocxPipeline> => {
  const pandocCommand = (await resolvePandocCommand()).command
  if (!pandocCommand) throw new Error('docx 导出需要 pandoc，请先在设置页安装/指定 pandoc')
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'wenlan-docx-'))
  const cleanup = (): void => {
    try {
      fs.rmSync(tmpDir, { recursive: true, force: true })
    } catch {
      // best effort
    }
  }
  const fail = (message: string): never => {
    cleanup()
    throw new Error(message)
  }

  const buildScript = path.join(DOCX_RESOURCE_DIR, 'build_reference.py')
  const finishScript = path.join(DOCX_RESOURCE_DIR, 'finish_docx.py')
  const cslPath = path.join(DOCX_RESOURCE_DIR, 'gb7714-2015-numeric.csl')
  const crossrefYaml = path.join(DOCX_RESOURCE_DIR, 'crossref-zh.yaml')
  const tocFilter = path.join(DOCX_RESOURCE_DIR, 'strip-toc-placeholder.lua')
  const numberingFilter = path.join(DOCX_RESOURCE_DIR, 'auto-heading-number.lua')
  const captionFilter = path.join(DOCX_RESOURCE_DIR, 'auto-caption-number.lua')
  const spaceFilter = path.join(DOCX_RESOURCE_DIR, 'normalize-cjk-space.lua')
  if (
    !fs.existsSync(buildScript) ||
    !fs.existsSync(finishScript) ||
    !fs.existsSync(cslPath) ||
    !fs.existsSync(crossrefYaml) ||
    !fs.existsSync(tocFilter) ||
    !fs.existsSync(numberingFilter) ||
    !fs.existsSync(captionFilter) ||
    !fs.existsSync(spaceFilter)
  ) {
    fail('docx 导出资源缺失（build_reference.py / finish_docx.py / CSL / crossref 配置 / TOC filter / 编号 filter / 题注编号 filter / 混排空格 filter）')
  }

  // 图/表编号：默认每章（第3章→图 3-2），frontmatter 可切 global（图 2）。
  // crossrefYaml 是静态文件，numberBySection 只能靠文件内容改，metadata 覆盖不了。
  let captionNumbering = 'chapter'
  let captionChapterLevel = 2
  let cjkLatinSpace = 'keep'
  try {
    const parsed = JSON.parse(formatSpec) as {
      crossref?: { numbering?: string; 'chapter-level'?: number }
      typography?: { 'cjk-latin-space'?: string }
    }
    if (parsed.crossref?.numbering === 'global') captionNumbering = 'global'
    if (parsed.crossref && typeof parsed.crossref['chapter-level'] === 'number') {
      captionChapterLevel = parsed.crossref['chapter-level']
    }
    if (parsed.typography?.['cjk-latin-space'] === 'remove') cjkLatinSpace = 'remove'
  } catch {
    // formatSpec 由 renderer 序列化，解析失败就走默认值。
  }
  const crossrefYamlPath = path.join(tmpDir, 'crossref.yaml')
  fs.writeFileSync(
    crossrefYamlPath,
    fs.readFileSync(crossrefYaml, 'utf-8').replace(
      /^numberBySection:\s*.*$/m,
      `numberBySection: ${captionNumbering === 'chapter' ? 1 : 0}`
    ),
    'utf-8'
  )

  // 1. pandoc 版本 → 生成默认 reference.docx → 用 FormatSpec 改样式
  const { stdout: pandocVersionOut } = await execFileAsync(pandocCommand, ['--version'])
  const pandocVersion = parsePandocVersion(pandocVersionOut)
  const basePath = path.join(tmpDir, 'reference.docx')
  await execFileAsync(pandocCommand, ['-o', basePath, '--print-default-data-file', 'reference.docx'])

  const spec = formatSpec
  const specPath = path.join(tmpDir, 'format.json')
  fs.writeFileSync(specPath, spec, 'utf-8')
  const referencePath = path.join(tmpDir, 'reference-built.docx')
  try {
    await runPythonScript([buildScript, '--format', specPath, '--base', basePath, '--out', referencePath])
  } catch (error) {
    const lastError = error instanceof Error ? error.message : String(error)
    fail(`docx 排版需要 Python 3 与 python-docx（pip install python-docx）：${lastError}`)
  }

  // 2. crossref 探测 + 版本校验。优先设置页配置的路径，其次环境变量；
  // 都不给则自动探测（PATH / pandoc 同目录 / 安装目录）。不内置二进制（GPL 合规）。
  const crossref = await checkCrossref(
    pandocVersion,
    configuredCrossrefPath() || process.env.WENLAN_PANDOC_CROSSREF,
    pandocCommand
  )
  if (!crossref.command || !crossref.matched) {
    fail(crossrefInstallGuide(pandocVersion, crossref.info))
  }

  const extraArgs = [
    '--number-sections',
    '-M', 'chapters',
    '--filter', crossref.command!,
    '-M', `crossrefYaml=${crossrefYamlPath}`,
    '--lua-filter', tocFilter,
    // 手写编号标题标 unnumbered、其余仍自动编号（见 auto-heading-number.lua）
    '--lua-filter', numberingFilter,
    // 普通题注缺号时自动补；手写编号原样保留（见 auto-caption-number.lua）
    '--lua-filter', captionFilter,
    '-M', `caption-numbering=${captionNumbering}`,
    '-M', `captionNumbering=${captionNumbering}`,
    '-M', `caption-chapter-level=${captionChapterLevel}`,
    '-M', `captionChapterLevel=${captionChapterLevel}`,
    // 可选：清除中文与英文/数字块之间的空格（默认 keep，见 normalize-cjk-space.lua）
    '--lua-filter', spaceFilter,
    '-M', `cjk-latin-space=${cjkLatinSpace}`,
    '-M', `cjkLatinSpace=${cjkLatinSpace}`,
    '--toc',
    '--citeproc',
    '--csl', cslPath,
    '--reference-doc', referencePath
  ]
  // 3. 收尾：pandoc 不管版式结构（分节页码、TOC 位置、封面字段、域更新），
  // 在成品上原地补。specPath 仍在 tmpDir 里（cleanup 之前有效）。
  const finish = async(outPath: string): Promise<void> => {
    try {
      await runPythonScript([finishScript, '--docx', outPath, '--format', specPath])
    } catch (error) {
      const detail = error instanceof Error ? error.message : String(error)
      throw new Error(`docx 收尾处理失败（分节页码 / 目录 / 封面）：${detail}`, {
        cause: error
      })
    }
  }
  return { referencePath, extraArgs, finish, cleanup }
}

interface PageOptions {
  pageSize?: string
  pageSizeWidth?: number
  pageSizeHeight?: number
  isLandscape?: boolean
}

// TODO(refactor): "save" and "save as" should be moved to the editor window (editor.js) and
// the renderer should communicate only with the editor window for file relevant stuff.
// E.g. "mt::save-tabs" --> "mt::window-save-tabs$wid:<windowId>"

const getExportExtensionFilter = (type: string): Electron.FileFilter[] | undefined => {
  if (type === 'pdf') {
    return [
      {
        name: 'Portable Document Format',
        extensions: ['pdf']
      }
    ]
  } else if (type === 'styledHtml') {
    return [
      {
        name: 'Hypertext Markup Language',
        extensions: ['html']
      }
    ]
  }

  // Allow all extensions.
  return undefined
}

const getPdfPageOptions = (options?: PageOptions): Record<string, unknown> => {
  if (!options) {
    return {}
  }

  const { pageSize, pageSizeWidth, pageSizeHeight, isLandscape } = options
  if (pageSize === 'custom' && pageSizeWidth && pageSizeHeight) {
    return {
      // Note: mm to microns
      pageSize: { height: pageSizeHeight * 1000, width: pageSizeWidth * 1000 },
      landscape: !!isLandscape
    }
  } else {
    return { pageSize, landscape: !!isLandscape }
  }
}

interface ExportPayload {
  type: string
  content?: string
  pathname?: string
  title?: string
  pageOptions?: PageOptions
}

/** A title or heading can carry a slash, a basename what the OS refuses; empty is `Untitled`. */
const sanitizeFilename = (name?: string): string =>
  (name || '').replace(/[/\\:*?"<>|]/g, '-').trim() || 'Untitled'

// Handle the export response from renderer process.
const handleResponseForExport = async(e: IpcMainEvent, payload: ExportPayload): Promise<void> => {
  const { type, content, pathname, title, pageOptions } = payload
  const win = BrowserWindow.fromWebContents(e.sender)
  if (!win) {
    return
  }
  const extension = (EXTENSION_HASN as Record<string, string>)[type]
  const dirname = pathname ? path.dirname(pathname) : getPath('documents')
  const nakedFilename = sanitizeFilename(pathname ? path.basename(pathname, '.md') : title)

  const defaultPath = path.join(dirname, `${nakedFilename}${extension}`)
  const { filePath, canceled } = await dialog.showSaveDialog(win, {
    defaultPath,
    filters: getExportExtensionFilter(type)
  })

  if (filePath && !canceled) {
    try {
      if (type === 'pdf') {
        // Build a clickable bookmark/outline tree from the document's h1-h6
        // headings so exported PDFs have a navigation pane (#2989). The outline
        // is derived from the tagged-PDF structure tree, so generateTaggedPDF is
        // required — generateDocumentOutline alone produces no outline.
        const options: Electron.PrintToPDFOptions = {
          printBackground: true,
          generateTaggedPDF: true,
          generateDocumentOutline: true
        }
        Object.assign(options, getPdfPageOptions(pageOptions))
        const data = await win.webContents.printToPDF(options)
        removePrintServiceFromWindow(win)
        await writeFile(filePath, data, extension!, 'binary')
      } else {
        if (!content) {
          throw new Error('No HTML content found.')
        }
        await writeFile(filePath, content, extension!, 'utf8')
      }
      win.webContents.send('mt::export-success', { type, filePath })
    } catch (err) {
      log.error('Error while exporting:', err)
      const ERROR_MSG =
        (err instanceof Error && err.message) || `Error happened when export ${filePath}`
      win.webContents.send('mt::show-notification', {
        title: 'Export failure',
        type: 'error',
        message: ERROR_MSG
      })
    }
  } else {
    // User canceled save dialog
    if (type === 'pdf') {
      removePrintServiceFromWindow(win)
    }
  }
}

/** Bodies are HTML and pandoc echoes document text into them, so escape first. */
const escapeNotificationText = (text: string): string =>
  text.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')

const MAX_PANDOC_WARNING_LINES = 5

// The first few warning lines plus a count of the rest — pandoc prints one per link.
const summarizePandocWarnings = (warnings: string): string => {
  const lines = warnings
    .split('\n')
    .map((line) => line.trim())
    .filter((line) => line.length > 0)
  const shown = lines.slice(0, MAX_PANDOC_WARNING_LINES).map(escapeNotificationText)
  const hidden = lines.length - MAX_PANDOC_WARNING_LINES
  if (hidden > 0) {
    shown.push(escapeNotificationText(t('dialog.exportWarningMore', { count: hidden })))
  }

  // The body is HTML, so pandoc's line-per-warning output needs explicit breaks.
  return shown.join('<br>')
}

const handlePandocExport = async(e: IpcMainEvent, payload: PandocExportPayload): Promise<void> => {
  const win = BrowserWindow.fromWebContents(e.sender)
  if (!win) return

  const format = PANDOC_EXPORT_FORMATS.find((f) => f.id === payload.target)
  if (!format) {
    log.error(`Unknown pandoc export target: ${payload.target}`)
    return
  }

  const {
    markdown,
    title,
    pathname,
    superSubScript,
    footnote,
    texMathDollars,
    texMathGfm,
    texMathSingleBackslash,
    texMathDoubleBackslash
  } = payload
  // The save dialog and pandoc's link resolution both need the document's folder.
  const sourceDir = pathname ? path.dirname(pathname) : undefined
  const stem = sanitizeFilename(pathname ? path.basename(pathname, path.extname(pathname)) : title)
  let filePath = ''
  // Awaited inside the try, so a save the OS refuses becomes a notification.
  try {
    const { filePath: chosen, canceled } = await dialog.showSaveDialog(win, {
      defaultPath: path.join(sourceDir ?? getPath('documents'), `${stem}${format.extension}`),
      filters: [{ name: format.label, extensions: [format.extension.slice(1)] }]
    })
    if (canceled || !chosen || win.isDestroyed()) return
    // What comes back is the user's answer, "replace this one" included.
    filePath = chosen
    // The reader is built once the export is certain: naming `tex_math_gfm` needs pandoc
    // to have answered `--list-extensions`, and a cancelled dialog should not pay for it.
    const extensions = await getReaderExtensions()
    const reader = getPandocReader(
      {
        superSubScript: superSubScript === true,
        footnotes: footnote === true,
        texMathDollars: texMathDollars === true,
        texMathGfm: texMathGfm === true,
        texMathSingleBackslash: texMathSingleBackslash === true,
        texMathDoubleBackslash: texMathDoubleBackslash === true
      },
      extensions
    )
    // The plain-text writers keep images as links, so the pictures are mirrored along.
    const linksMedia = formatLinksMedia(format.target)
    const media = linksMedia ? await listLinkedMedia(markdown, reader) : []

    // docx 且声明了 format：FormatSpec → reference.docx + crossref 全套参数。
    // 未声明 format 的普通文档不套论文排版——docx 走 pandoc 默认模板（原始样式，
    // 也不要求装 python-docx / crossref）。其它格式零改动。
    const docx =
      format.target === 'docx' && payload.formatSpec
        ? await prepareDocxPipeline(payload.formatSpec)
        : null
    // crossref 的 `{#fig:id}`、`{.unnumbered}` 只有 markdown reader 解析；gfm reader
    // 把它们当字面文本。只改 docx 的 reader，扩展开关仍按 gfm 的默认对齐（见 docxReaderFrom）。
    const effectiveReader = docx ? docxReaderFrom(reader, extensions) : reader
    let warnings = ''
    try {
      const result = await pandoc.toFile(format.target, filePath, markdown, {
        cwd: sourceDir,
        resourcePath: sourceDir,
        mirrorMedia: linksMedia && shouldMirrorMedia(media, sourceDir, filePath),
        reader: effectiveReader,
        // Only EPUB takes a title, for its title page; `lang` is the app's, not the spawn locale.
        metadata: {
          ...(format.target === 'epub3' ? { title: title || stem } : {}),
          lang: getPandocLanguage(getCurrentLanguage())
        },
        extraArgs: docx?.extraArgs
      })
      warnings = result.warnings
      if (docx) await docx.finish(filePath)
    } finally {
      docx?.cleanup()
    }

    // Exit code 0 is not a clean conversion: an image pandoc could not fetch becomes its
    // alt text with a warning. The summary is the guard — a lone newline is truthy but
    // shows nothing — and it goes first so one click dismisses it.
    const message = summarizePandocWarnings(warnings)
    if (message && !win.isDestroyed()) {
      log.warn(`pandoc export warnings for ${filePath}:`, warnings)
      win.webContents.send('mt::show-notification', {
        title: t('dialog.exportWarning'),
        type: 'warning',
        message
      })
    }
    // Whether or not the pictures could be mirrored, the notice has to say they are links.
    if (!win.isDestroyed()) {
      win.webContents.send('mt::export-success', { type: format.id, filePath, linksMedia })
    }
  } catch (err) {
    log.error('Error while exporting with pandoc:', err)
    if (win.isDestroyed()) return
    const ERROR_MSG =
      (err instanceof Error && err.message) || `Error happened when export ${filePath}`
    // pandoc errors run several lines and the body is HTML, so the raw text is the fallback.
    win.webContents.send('mt::show-notification', {
      title: t('editor.export.failed', { type: format.label }),
      type: 'error',
      message: summarizePandocWarnings(ERROR_MSG) || escapeNotificationText(ERROR_MSG),
      // 常驻：导出失败信息（如缺 pandoc-crossref / 版本不匹配）要留够时间照做，
      // 与映导出 PPTX 的通知同交互——用户主动关闭；且只能点 × 关，避免点正文误消。
      time: 0,
      dismissOnClick: false
    })
  }
}

const handleResponseForPrint = async(e: IpcMainEvent): Promise<void> => {
  const win = BrowserWindow.fromWebContents(e.sender)
  if (!win) {
    return
  }
  win.webContents.print({ printBackground: true }, () => {
    removePrintServiceFromWindow(win)
  })
}

const handleResponseForSave = async(
  e: IpcMainEvent,
  id: string,
  filename: string,
  pathname: string | undefined,
  markdown: string,
  options: UnsavedFile['options'],
  defaultPath?: string
): Promise<string | void> => {
  const win = BrowserWindow.fromWebContents(e.sender)
  if (!win) {
    return Promise.resolve()
  }
  let recommendFilename = getRecommendTitleFromMarkdownString(markdown)
  if (!recommendFilename) {
    recommendFilename = filename || 'Untitled'
  }

  // CLI buffers have a target pathname before their first disk write.
  const alreadyExistOnDisk = !!pathname && !options.isPendingCreation

  if (pathname && options.isPendingCreation && (await exists(pathname))) {
    const { response } = await dialog.showMessageBox(win, {
      type: 'warning',
      buttons: [t('dialog.replace'), t('dialog.cancel')],
      defaultId: 1,
      cancelId: 1,
      message: t('dialog.fileExists', { filename: pathname })
    })
    if (response !== 0) return
  }

  let filePath = pathname

  if (!filePath) {
    const { filePath: dialogPath, canceled } = await dialog.showSaveDialog(win, {
      defaultPath: path.join(defaultPath || getPath('documents'), `${recommendFilename}.md`)
    })

    if (dialogPath && !canceled) {
      filePath = dialogPath
    }
  }

  // Save dialog canceled by user - no error.
  if (!filePath) {
    return Promise.resolve()
  }

  filePath = path.resolve(filePath)
  const extension = path.extname(filePath) || '.md'
  filePath = !filePath.endsWith(extension) ? (filePath += extension) : filePath
  // The original JS passed `win` here; writeMarkdownFile only takes 3 args
  // (the 4th was silently ignored). Drop it explicitly under strict mode.
  // The IPC `SaveOptions` has every field optional, but writeMarkdownFile
  // requires the strict `MarkdownDocumentOptions` shape — the renderer always
  // populates every field for the unsaved-file dialog payload, so the cast
  // is safe at this seam.
  return writeMarkdownFile(filePath, markdown, options as Parameters<typeof writeMarkdownFile>[2])
    .then(() => {
      if (!alreadyExistOnDisk) {
        ipcMain.emit('window-add-file-path', win.id, filePath)
        ipcMain.emit('menu-add-recently-used', filePath)

        const newFilename = path.basename(filePath!)
        win.webContents.send('mt::set-pathname', { id, pathname: filePath, filename: newFilename })
      } else {
        ipcMain.emit('window-file-saved', win.id, filePath)
        win.webContents.send('mt::tab-saved', id)
      }
      return id
    })
    .catch((err: unknown) => {
      log.error('Error while saving:', err)
      const msg = err instanceof Error ? err.message : String(err)
      win.webContents.send('mt::tab-save-failure', id, msg)
    })
}

const showUnsavedFilesMessage = async(
  win: BrowserWindow,
  files: UnsavedFile[]
): Promise<{ needSave: boolean } | null> => {
  const { response } = await dialog.showMessageBox(win, {
    type: 'warning',
    buttons: [t('dialog.save'), t('dialog.dontSave'), t('dialog.cancel')],
    defaultId: 0,
    message: t('dialog.saveChanges', {
      count: files.length,
      type: files.length === 1 ? t('dialog.file') : t('dialog.files'),
      files: files.map((f) => f.filename).join('\n')
    }),
    detail: t('dialog.changesWillBeLost'),
    cancelId: 2,
    noLink: true
  })

  switch (response) {
    case 0:
      return new Promise((resolve) => {
        setTimeout(() => {
          resolve({ needSave: true })
        })
      })
    case 1:
      return { needSave: false }
    default:
      return null
  }
}

const noticePandocNotFound = (win: BrowserWindow, titleKey = 'dialog.importWarning'): void => {
  win.webContents.send('mt::pandoc-not-exists', {
    title: t(titleKey),
    type: 'warning',
    message: t('dialog.installPandoc'),
    time: 10000
  })
}

const openPandocFile = async(windowId: number, pathname: string): Promise<void> => {
  try {
    const data = await pandoc(pathname, 'markdown')
    ipcMain.emit('app-open-markdown-by-id', windowId, data)
  } catch (err) {
    log.error('Error while converting file:', err)
  }
}

const removePrintServiceFromWindow = (win: BrowserWindow): void => {
  // remove print service content and restore GUI
  win.webContents.send('mt::print-service-clearup')
}

// --- events -----------------------------------

ipcMain.on('mt::save-tabs', (e, unsavedFiles: UnsavedFile[]) => {
  Promise.all(
    unsavedFiles.map((file) =>
      handleResponseForSave(
        e,
        file.id,
        file.filename,
        file.pathname,
        file.markdown,
        file.options,
        file.defaultPath
      )
    )
  ).catch(log.error)
})

ipcMain.on('mt::save-and-close-tabs', async(e, unsavedFiles: UnsavedFile[]) => {
  const win = BrowserWindow.fromWebContents(e.sender)
  if (!win) {
    return
  }
  const userResult = await showUnsavedFilesMessage(win, unsavedFiles)
  if (!userResult) {
    return
  }

  const { needSave } = userResult
  if (needSave) {
    Promise.all(
      unsavedFiles.map((file) =>
        handleResponseForSave(
          e,
          file.id,
          file.filename,
          file.pathname,
          file.markdown,
          file.options,
          file.defaultPath
        )
      )
    )
      .then((arr) => {
        const tabIds = arr.filter((id): id is string => id != null)
        win.webContents.send('mt::force-close-tabs-by-id', tabIds)
      })
      .catch((err: unknown) => {
        log.error('Error while save all:', err)
      })
  } else {
    const tabIds = unsavedFiles.map((f) => f.id)
    win.webContents.send('mt::force-close-tabs-by-id', tabIds)
  }
})

ipcMain.on(
  'mt::response-file-save-as',
  async(
    e: IpcMainEvent,
    id: string,
    filename: string,
    pathname: string | undefined,
    markdown: string,
    options: UnsavedFile['options'],
    defaultPath?: string
  ) => {
    const win = BrowserWindow.fromWebContents(e.sender)
    if (!win) {
      return
    }
    let recommendFilename = getRecommendTitleFromMarkdownString(markdown)
    if (!recommendFilename) {
      recommendFilename = filename || 'Untitled'
    }

    const alreadyExistOnDisk = !!pathname && !options.isPendingCreation

    const { filePath: dialogFilePath, canceled } = await dialog.showSaveDialog(win, {
      defaultPath:
        pathname || path.join(defaultPath || getPath('documents'), `${recommendFilename}.md`)
    })
    let filePath = dialogFilePath

    if (filePath && !canceled) {
      filePath = path.resolve(filePath)
      writeMarkdownFile(filePath, markdown, options as Parameters<typeof writeMarkdownFile>[2])
        .then(() => {
          if (!alreadyExistOnDisk) {
            if (pathname && pathname !== filePath) {
              ipcMain.emit('window-change-file-path', win.id, filePath, pathname)
            } else {
              ipcMain.emit('window-add-file-path', win.id, filePath)
            }
            ipcMain.emit('menu-add-recently-used', filePath)

            const newFilename = path.basename(filePath!)
            win.webContents.send('mt::set-pathname', {
              id,
              pathname: filePath,
              filename: newFilename
            })
          } else if (pathname !== filePath) {
            // Update window file list and watcher.
            ipcMain.emit('window-change-file-path', win.id, filePath, pathname)

            const newFilename = path.basename(filePath!)
            win.webContents.send('mt::set-pathname', {
              id,
              pathname: filePath,
              filename: newFilename
            })
          } else {
            ipcMain.emit('window-file-saved', win.id, filePath)
            win.webContents.send('mt::tab-saved', id)
          }
        })
        .catch((err: unknown) => {
          log.error('Error while save as:', err)
          const msg = err instanceof Error ? err.message : String(err)
          win.webContents.send('mt::tab-save-failure', id, msg)
        })
    }
  }
)

ipcMain.on('mt::close-window-confirm', async(e, unsavedFiles: UnsavedFile[]) => {
  const win = BrowserWindow.fromWebContents(e.sender)
  if (!win) {
    return
  }
  const userResult = await showUnsavedFilesMessage(win, unsavedFiles)
  if (!userResult) {
    return
  }

  const { needSave } = userResult
  if (needSave) {
    Promise.all(
      unsavedFiles.map((file) =>
        handleResponseForSave(
          e,
          file.id,
          file.filename,
          file.pathname,
          file.markdown,
          file.options,
          file.defaultPath
        )
      )
    )
      .then((savedIds) => {
        if (savedIds.every((id) => typeof id === 'string')) {
          ipcMain.emit('window-close-by-id', win.id)
        }
      })
      .catch((err: unknown) => {
        log.error('Error while saving before quit:', err)

        const msg = err instanceof Error ? err.message : String(err)
        // Notify user about the problem.
        dialog
          .showMessageBox(win, {
            type: 'error',
            buttons: [t('dialog.close'), t('dialog.keepOpen')],
            message: t('dialog.saveFailure'),
            detail: msg
          })
          .then(({ response }) => {
            if (win.id && response === 0) {
              ipcMain.emit('window-close-by-id', win.id)
            }
          })
      })
  } else {
    ipcMain.emit('window-close-by-id', win.id)
  }
})

ipcMain.on('mt::response-file-save', handleResponseForSave as Parameters<typeof ipcMain.on>[1])

ipcMain.on('mt::response-export', handleResponseForExport as Parameters<typeof ipcMain.on>[1])

ipcMain.on('mt::response-pandoc-export', handlePandocExport as Parameters<typeof ipcMain.on>[1])

ipcMain.on('mt::response-print', handleResponseForPrint as Parameters<typeof ipcMain.on>[1])

ipcMain.on('mt::window::drop', async(e, fileList: string[]) => {
  const win = BrowserWindow.fromWebContents(e.sender)
  if (!win) {
    return
  }
  for (const file of fileList) {
    if (isMarkdownFile(file)) {
      openFileOrFolder(win, file)
      continue
    }

    // Try to import the file
    if (PANDOC_EXTENSIONS.some((ext: string) => file.endsWith(ext))) {
      const existsPandoc = await pandoc.exists()
      if (!existsPandoc) {
        noticePandocNotFound(win)
      } else {
        openPandocFile(win.id, file)
      }
      break
    }
  }
})

interface RenamePayload {
  id: string
  pathname: string
  newPathname: string
}

ipcMain.on('mt::rename', async(e, { id, pathname, newPathname }: RenamePayload) => {
  if (pathname === newPathname) return
  const win = BrowserWindow.fromWebContents(e.sender)
  if (!win) {
    return
  }

  const doRename = (): void => {
    fsRename(pathname, newPathname, (err: NodeJS.ErrnoException | null) => {
      if (err) {
        log.error(`mt::rename: Cannot rename "${pathname}" to "${newPathname}".\n${err.stack}`)
        return
      }

      ipcMain.emit('window-change-file-path', win.id, newPathname, pathname)
      e.sender.send('mt::set-pathname', {
        id,
        pathname: newPathname,
        filename: path.basename(newPathname)
      })
    })
  }

  if (!(await exists(newPathname))) {
    doRename()
  } else {
    const { response } = await dialog.showMessageBox(win, {
      type: 'warning',
      buttons: [t('dialog.replace'), t('dialog.cancel')],
      defaultId: 1,
      message: t('dialog.fileExists', { filename: path.basename(newPathname) }),
      cancelId: 1,
      noLink: true
    })

    if (response === 0) {
      doRename()
    }
  }
})

ipcMain.on(
  'mt::response-file-move-to',
  async(e, { id, pathname }: { id: string; pathname: string }) => {
    const win = BrowserWindow.fromWebContents(e.sender)
    if (!win) {
      return
    }
    const { filePath, canceled } = await dialog.showSaveDialog(win, {
      buttonLabel: 'Move to',
      nameFieldLabel: 'Filename:',
      defaultPath: pathname
    })

    if (filePath && !canceled) {
      fsRename(pathname, filePath, (err: NodeJS.ErrnoException | null) => {
        if (err) {
          log.error(`mt::rename: Cannot rename "${pathname}" to "${filePath}".\n${err.stack}`)
          return
        }

        ipcMain.emit('window-change-file-path', win.id, filePath, pathname)
        e.sender.send('mt::set-pathname', {
          id,
          pathname: filePath,
          filename: path.basename(filePath)
        })
      })
    }
  }
)

ipcMain.on('mt::ask-for-open-project-in-sidebar', async(e) => {
  const win = BrowserWindow.fromWebContents(e.sender)
  if (!win) {
    return
  }
  const { filePaths } = await dialog.showOpenDialog(win, {
    properties: ['openDirectory', 'createDirectory']
  })

  if (filePaths && filePaths[0]) {
    const resolvedPath = normalizeAndResolvePath(filePaths[0])
    ipcMain.emit('app-open-directory-by-id', win.id, resolvedPath, true)
  }
})

interface FormatLinkPayload {
  data: { href?: string; text?: string }
  dirname?: string
}

ipcMain.on('mt::format-link-click', async(e, { data, dirname }: FormatLinkPayload) => {
  if (!data || (!data.href && !data.text)) {
    return
  }
  const win = BrowserWindow.fromWebContents(e.sender)
  if (!win) {
    return
  }

  const rawUrl = data.href || data.text!
  const urlCandidate = rawUrl.replace(/^<(.+)>$/, '$1') // Replace any <> CommonMark #489
  if (urlCandidate === rawUrl) {
    // No <> found, no spaces should be allowed
    if (/\s/.test(rawUrl)) {
      win.webContents.send('mt::show-notification', {
        title: 'Links cannot contain spaces',
        type: 'error',
        message:
          'Either URI encode: <code>My%20Link.md</code> <br> or wrap it in brackets: <br> <code><./My Link.md></code>. <br> See CommonMark #488 for details.'
      })
      return
    }
  }

  if (URL_REG.test(urlCandidate)) {
    shell.openExternal(urlCandidate)
    return
  } else if (/^[a-z0-9]+:\/\//i.test(urlCandidate)) {
    // Prevent other URLs.
    return
  }

  const { pathname, anchor } = resolveLocalLinkTarget(urlCandidate, dirname ?? '')
  if (pathname) {
    if (isMarkdownFile(pathname)) {
      const innerWin = BrowserWindow.fromWebContents(e.sender)
      if (innerWin) {
        openFileOrFolder(innerWin, pathname, { anchor })
      }
    } else {
      // A link in an untrusted document could point at a co-located script or
      // executable; opening it via the OS shell would run code silently (#3575).
      if (isDangerousExecutableFile(pathname)) {
        const { response } = await dialog.showMessageBox(win, {
          type: 'warning',
          buttons: [t('dialog.cancel'), t('dialog.openAnyway')],
          defaultId: 0,
          cancelId: 0,
          noLink: true,
          title: t('dialog.unsafeFileTitle'),
          message: t('dialog.unsafeFileMessage'),
          detail: t('dialog.unsafeFileDetail', { name: path.basename(pathname) })
        })
        if (response !== 1) {
          return
        }
      }
      shell.openPath(pathname)
    }
  }
})

// --- commands -------------------------------------

ipcMain.on('mt::cmd-open-file', (e) => {
  const win = BrowserWindow.fromWebContents(e.sender)
  openFile(win)
})

ipcMain.on('mt::cmd-new-editor-window', () => {
  newEditorWindow()
})

ipcMain.on('mt::cmd-open-folder', (e) => {
  const win = BrowserWindow.fromWebContents(e.sender)
  openFolder(win)
})

ipcMain.on('mt::cmd-close-window', (e) => {
  const win = BrowserWindow.fromWebContents(e.sender)
  if (win) {
    win.close()
  }
})

ipcMain.on('mt::cmd-import-file', (e) => {
  const win = BrowserWindow.fromWebContents(e.sender)
  if (win) {
    importFile(win)
  }
})

// --- menu -------------------------------------

export const exportFile = (win: Win, type: string): void => {
  if (win && win.webContents) {
    win.webContents.send('mt::show-export-dialog', type)
  }
}

// Convert the current document with pandoc. Unlike `exportFile` (HTML/PDF in the renderer)
// this needs the markdown source and a file target, which the reply carries.
export const exportWithPandoc = async(win: Win, target: string): Promise<void> => {
  if (!win || !win.webContents) return
  if (!(await pandoc.exists())) return noticePandocNotFound(win, 'dialog.exportWarning')
  win.webContents.send('mt::export-with-pandoc', target)
}

export const importFile = async(win: BrowserWindow | null): Promise<void> => {
  if (!win) {
    return
  }
  const existsPandoc = await pandoc.exists()

  if (!existsPandoc) {
    noticePandocNotFound(win)
    return
  }

  const { filePaths } = await dialog.showOpenDialog(win, {
    properties: ['openFile'],
    filters: [
      {
        name: 'All Files',
        extensions: [...PANDOC_EXTENSIONS]
      }
    ]
  })

  if (filePaths && filePaths[0]) {
    openPandocFile(win.id, filePaths[0])
  }
}

export const printDocument = (win: Win): void => {
  if (win) {
    win.webContents.send('mt::show-export-dialog', 'print')
  }
}

export const openFile = async(win: BrowserWindow | null): Promise<void> => {
  if (!win) {
    return
  }
  const { filePaths } = await dialog.showOpenDialog(win, {
    properties: ['openFile', 'multiSelections'],
    filters: [
      {
        name: 'Markdown document',
        extensions: [...MARKDOWN_EXTENSIONS]
      },
      {
        // 第三方 HTML 放映稿：映视图按 md2slides player.js 契约直接播放（html/htm）。
        name: 'HTML slide deck',
        extensions: [...HTML_SLIDE_EXTENSIONS]
      }
    ]
  })

  if (Array.isArray(filePaths) && filePaths.length > 0) {
    ipcMain.emit('app-open-files-by-id', win.id, filePaths)
  }
}

export const openFolder = async(win: BrowserWindow | null): Promise<void> => {
  if (!win) {
    return
  }
  const { filePaths } = await dialog.showOpenDialog(win, {
    properties: ['openDirectory', 'createDirectory']
  })

  if (filePaths && filePaths[0]) {
    openFileOrFolder(win, filePaths[0])
  }
}

export const openFileOrFolder = (
  win: BrowserWindow,
  pathname: string,
  options: TabOptions = {}
): void => {
  const resolvedPath = normalizeAndResolvePath(pathname)
  if (isFile(resolvedPath)) {
    ipcMain.emit('app-open-file-by-id', win.id, resolvedPath, options)
  } else if (isDirectory(resolvedPath)) {
    ipcMain.emit('app-open-directory-by-id', win.id, resolvedPath)
  } else {
    console.error(`[ERROR] Cannot open unknown file: "${resolvedPath}"`)
  }
}

export const newBlankTab = (win: Win): void => {
  if (win && win.webContents) {
    win.webContents.send('mt::new-untitled-tab')
  }
}

// "New in Project" (File menu): forwards the requested template kind to the
// renderer, which routes it into the same sidebar create flow as the tree's
// context menu (kind '' = blank file). No-op when the window has no renderer.
export const newFileInProject = (win: Win, kind: string): void => {
  if (win && win.webContents) {
    win.webContents.send('mt::sidebar::new-file-in-project', kind)
  }
}

export const newEditorWindow = (): void => {
  ipcMain.emit('app-create-editor-window')
}

export const closeTab = (win: Win): void => {
  if (win && win.webContents) {
    win.webContents.send('mt::editor-close-tab')
  }
}

export const closeWindow = (win: Win): void => {
  if (win) {
    win.close()
  }
}

export const save = (win: Win): void => {
  if (win && win.webContents) {
    win.webContents.send('mt::editor-ask-file-save')
  }
}

export const saveAs = (win: Win): void => {
  if (win && win.webContents) {
    win.webContents.send('mt::editor-ask-file-save-as')
  }
}

export const exportPDF = (win: Win): void => {
  if (win && win.webContents) {
    exportFile(win, 'pdf')
  }
}

export const autoSave = (menuItem: MenuItem, _browserWindow: BrowserWindow | undefined): void => {
  const { checked } = menuItem
  ipcMain.emit('set-user-preference', { autoSave: checked })
}

export const moveTo = (win: Win): void => {
  if (win && win.webContents) {
    win.webContents.send('mt::editor-move-file')
  }
}

export const rename = (win: Win): void => {
  if (win && win.webContents) {
    win.webContents.send('mt::editor-rename-file')
  }
}

export const clearRecentlyUsed = (): void => {
  ipcMain.emit('menu-clear-recently-used')
}

// --- Commands -------------------------------------------------------------

export const loadFileCommands = (commandManager: CommandManager): void => {
  commandManager.add(COMMANDS.FILE_CHECK_UPDATE, checkUpdates)
  commandManager.add(COMMANDS.FILE_CLOSE_TAB, closeTab)
  commandManager.add(COMMANDS.FILE_CLOSE_WINDOW, closeWindow)
  commandManager.add(COMMANDS.FILE_EXPORT_FILE, exportFile)
  commandManager.add(COMMANDS.FILE_IMPORT_FILE, importFile)
  commandManager.add(COMMANDS.FILE_MOVE_FILE, moveTo)
  commandManager.add(COMMANDS.FILE_NEW_FILE, newEditorWindow)
  commandManager.add(COMMANDS.FILE_NEW_TAB, newBlankTab)
  commandManager.add(COMMANDS.FILE_OPEN_FILE, openFile)
  commandManager.add(COMMANDS.FILE_OPEN_FOLDER, openFolder)
  commandManager.add(COMMANDS.FILE_PREFERENCES, userSetting)
  commandManager.add(COMMANDS.FILE_PRINT, printDocument)
  commandManager.add(COMMANDS.FILE_QUIT, app.quit)
  commandManager.add(COMMANDS.FILE_RENAME_FILE, rename)
  commandManager.add(COMMANDS.FILE_SAVE, save)
  commandManager.add(COMMANDS.FILE_SAVE_AS, saveAs)
  commandManager.add(COMMANDS.FILE_EXPORT_FILE_PDF, exportPDF)
}
