/**
 * docx 导出 pipeline：FormatSpec → reference.docx + crossref 全套参数。
 *
 * 与 `menu/actions/file.ts::prepareDocxPipeline` 同源。file.ts 正由另一处排版
 * 任务改动，本模块把同一套逻辑独立成可 import 的副本，使 Office 模式无需碰
 * 那个文件即可复用完整的论文排版链。待排版任务收敛后，删掉 file.ts 里的本地
 * 定义并改为 import 本模块即可，本模块即成为单一真相源。
 *
 * 两种形态（`opts.lite` 区分）：
 * - 完整链（声明了 `format` 的文档，如论文）：编号、目录、题注编号、文献、
 *   分节页码/页眉全套，缺 python / crossref / pandoc 时明确报错，不静默降级。
 * - lite（未声明 `format` 的文档，页视图默认）：thesis 外观（reference.docx）
 *   + finish 的分节页码/页眉，不注入章节编号、不插目录、不跑 crossref——标题
 *   保持作者手写的样子。只依赖 pandoc + python；python 缺失时返回 null，由
 *   调用方回退裸 pandoc（附 warning 提示），不挡导出。
 */
import { execFile } from 'child_process'
import { promisify } from 'util'
import fs from 'fs'
import os from 'os'
import path from 'path'
import { app } from 'electron'
import log from 'electron-log'
import { resolvePandocCommand } from './pandoc'
import {
  checkCrossref,
  configuredCrossrefPath,
  crossrefInstallGuide,
  parsePandocVersion
} from './crossref'

const execFileAsync = promisify(execFile)

const DOCX_RESOURCE_DIR = path.join(
  app.isPackaged ? process.resourcesPath : app.getAppPath(),
  'static',
  'docx'
)

export interface DocxPipeline {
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

export const prepareDocxPipeline = async(
  formatSpec: string,
  opts: { lite?: boolean } = {}
): Promise<DocxPipeline | null> => {
  const lite = opts.lite === true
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

  const specPath = path.join(tmpDir, 'format.json')
  fs.writeFileSync(specPath, formatSpec, 'utf-8')
  const referencePath = path.join(tmpDir, 'reference-built.docx')
  try {
    await runPythonScript([buildScript, '--format', specPath, '--base', basePath, '--out', referencePath])
  } catch (error) {
    const lastError = error instanceof Error ? error.message : String(error)
    if (lite) {
      // lite 只差一步样式：回退裸 pandoc（调用方拿 null 走默认模板并提示），
      // 不像完整链那样硬报错——文档没声明 format，不该为默认排版拦住导出。
      cleanup()
      log.warn(`[docx-lite] python/python-docx 不可用，回退 pandoc 默认样式：${lastError}`)
      return null
    }
    fail(`docx 排版需要 Python 3 与 python-docx（pip install python-docx）：${lastError}`)
  }

  // 2. crossref 探测 + 版本校验（仅完整链；lite 不编号题注，不需要二进制）。
  // 优先设置页配置的路径，其次环境变量；都不给则自动探测（PATH / pandoc 同
  // 目录 / 安装目录）。不内置二进制（GPL 合规）。
  let crossrefCommand: string | null | undefined
  if (!lite) {
    const crossref = await checkCrossref(
      pandocVersion,
      configuredCrossrefPath() || process.env.WENLAN_PANDOC_CROSSREF,
      pandocCommand
    )
    crossrefCommand = crossref.command
    if (!crossrefCommand || !crossref.matched) {
      cleanup()
      throw new Error(crossrefInstallGuide(pandocVersion, crossref.info))
    }
  }

  // lite 不注入编号/目录/题注/文献处理：标题保持作者手写的样子。
  const liteArgs = ['--reference-doc', referencePath]
  const fullArgs = [
    '--number-sections',
    '-M', 'chapters',
    '--filter', crossrefCommand!,
    '-M', `crossrefYaml=${crossrefYamlPath}`,
    '--lua-filter', tocFilter,
    '--lua-filter', numberingFilter,
    '--lua-filter', captionFilter,
    '-M', `caption-numbering=${captionNumbering}`,
    '-M', `captionNumbering=${captionNumbering}`,
    '-M', `caption-chapter-level=${captionChapterLevel}`,
    '-M', `captionChapterLevel=${captionChapterLevel}`,
    '--lua-filter', spaceFilter,
    '-M', `cjk-latin-space=${cjkLatinSpace}`,
    '-M', `cjkLatinSpace=${cjkLatinSpace}`,
    '--toc',
    '--citeproc',
    '--csl', cslPath,
    '--reference-doc', referencePath
  ]
  const extraArgs = lite ? liteArgs : fullArgs
  // 3. 收尾：pandoc 不管版式结构（分节页码、TOC 位置、封面字段、域更新）。
  const finish = async(outPath: string): Promise<void> => {
    try {
      await runPythonScript([finishScript, '--docx', outPath, '--format', specPath])
    } catch (error) {
      const detail = error instanceof Error ? error.message : String(error)
      throw new Error(`docx 收尾处理失败（分节页码 / 目录 / 封面）：${detail}`, { cause: error })
    }
  }
  return { referencePath, extraArgs, finish, cleanup }
}
