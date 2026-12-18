/**
 * pandoc-crossref 探测与版本校验。
 *
 * crossref 直接调 pandoc 内部 API，**必须与 pandoc 主版本精确匹配**，否则
 * 导出时给出莫名其妙的报错。本机 pandoc 3.8.3 就得配 built-with-3.8.3 的
 * crossref（v0.3.23）；装错版本在这里就挡住，而不是等到导出中途崩。
 *
 * crossref 是 GPL 工具，随文览（MIT）分发有合规义务——所以不内置二进制，
 * 复用 pandoc 的「用户自装 + 探测」模式：PATH / 安装目录 / 用户覆盖路径。
 */

import { execFile } from 'child_process'
import fs from 'fs'
import path from 'path'
import { promisify } from 'util'
import { resolveCommand } from './resolveCommand'
import type { PandocReaderExtensions } from './pandoc'
import type { CrossrefCheckInfo } from '@shared/types/crossref'

const execFileAsync = promisify(execFile)

/** crossref --version 首行，形如 `pandoc-crossref v0.3.23 git commit … built with Pandoc v3.8.3, …` */
export interface CrossrefInfo {
  crossrefVersion: string | null
  builtWithPandoc: string | null
}

/** 从 --version 文本里解析版本。纯函数，好单测。 */
export const parseCrossrefVersion = (output: string): CrossrefInfo => {
  const first = String(output || '')
    .split(/\r?\n/)
    .find((line) => /pandoc-crossref/i.test(line)) ?? ''
  const crossrefVersion = /\bv?(\d+\.\d+(?:\.\d+)?[a-z]?)\b/i.exec(first)?.[1] ?? null
  const builtWithPandoc = /\bbuilt with Pandoc\s+v?(\d+\.\d+(?:\.\d+)?)/i.exec(first)?.[1] ?? null
  return { crossrefVersion, builtWithPandoc }
}

/** 从 pandoc --version 首行解析主版本，形如 `pandoc 3.8.3`。 */
export const parsePandocVersion = (output: string): string | null =>
  /^pandoc\s+v?(\d+\.\d+(?:\.\d+)?)/i.exec(String(output || '').trim())?.[1] ?? null

/**
 * 版本是否匹配。一律比「主版本.次版本」，忽略补丁号——crossref 的 built-with
 * 标到补丁（3.8.3），pandoc 实际可能 3.8.3.x 或同次版本的小升级，比到次版本
 * 足够稳，过严会误伤。
 */
export const versionsMatch = (pandocVersion: string | null, builtWith: string | null): boolean => {
  if (!pandocVersion || !builtWith) return false
  const majorMinor = (v: string): string => v.split('.').slice(0, 2).join('.')
  return majorMinor(pandocVersion) === majorMinor(builtWith)
}

let found: Promise<string | null> | undefined

/** 设置页配置的路径懒读 source（与 graphviz/plantuml 同款 DI，改完不必重启）。 */
let pathSource: (() => string) | null = null

export const setCrossrefPathSource = (source: () => string): void => {
  pathSource = source
}

/** 用户在设置页填的路径，空串表示没有配置。 */
export const configuredCrossrefPath = (): string => String(pathSource?.() ?? '')

/**
 * 用户把 override（设置页路径 / WENLAN_PANDOC_CROSSREF）填成 pandoc 安装目录是
 * 很自然的写法——WENLAN_PANDOC 填的是 pandoc.exe，crossref 却常被写成「它所在的
 * 目录」。resolveCommand 只认可执行文件，目录会被判成「未找到」并回退到让用户
 * 重装。这里在目录内补全 pandoc-crossref(.exe)，把 override 归一成候选列表。
 *
 * 纯函数：stat 可注入，好单测；stat 失败（不存在/无权限）时按原路径走，让
 * resolveCommand 给出「不可用」的结论，不擅自回退自动探测。
 */
export const crossrefOverrideCandidates = (
  override: string,
  stat: (p: string) => { isDirectory(): boolean } = fs.statSync
): string[] => {
  const value = override.trim().replace(/^["']+|["']+$/g, '')
  if (!value) return []
  try {
    if (stat(value).isDirectory()) {
      return [
        path.join(value, 'pandoc-crossref.exe'),
        path.join(value, 'pandoc-crossref')
      ]
    }
  } catch {
    // 不是目录（或不可 stat）：按原值交给 resolveCommand 判定
  }
  return [value]
}

/**
 * 解析 crossref 可执行文件路径。命中记忆，未命中不记忆（用户装了立刻能探测到）。
 *
 * override（设置页路径 → WENLAN_PANDOC_CROSSREF）每次现算且不写自动探测的
 * 缓存：用户改了路径要立刻生效，清空后要回到自动探测，不能被上一次的
 * override 结果钉住。override 仍然是指令——只在它指向的路径（含目录内的
 * crossref）里找，找不到就报缺失，不会偷偷用 PATH 里的另一个二进制。
 */
export const findCrossref = async(
  override?: string,
  pandocCommand?: string | null
): Promise<string | null> => {
  if (override) {
    for (const candidate of crossrefOverrideCandidates(override)) {
      const command = await resolveCommand('pandoc-crossref', { override: candidate })
      if (command) return command
    }
    return null
  }

  // 除了固定安装目录，也查「当前实际使用的 pandoc.exe 同目录」——用户把
  // crossref 放到 pandoc 旁边是最自然的位置，而 pandoc 可能来自 conda 等
  // 非默认目录（PATH 顺序决定的），固定目录兜不住。
  const beside =
    pandocCommand && path.isAbsolute(pandocCommand)
      ? [
        path.join(path.dirname(pandocCommand), 'pandoc-crossref.exe'),
        path.join(path.dirname(pandocCommand), 'pandoc-crossref')
      ]
      : []
  found ??= resolveCommand('pandoc-crossref', {
    preferred: [
      ...beside,
      'C:\\Program Files\\pandoc-crossref\\pandoc-crossref.exe',
      'C:\\Program Files\\Pandoc\\pandoc-crossref.exe'
    ]
  })
  const command = await found
  if (!command) found = undefined
  return command
}

/** 读 crossref 的 --version 输出；失败返回空串（调用方按「版本未知」处理）。 */
export const readCrossrefVersion = async(command: string): Promise<string> => {
  try {
    const { stdout, stderr } = await execFileAsync(command, ['--version'], { timeout: 10000 })
    return String(stdout || stderr || '')
  } catch {
    return ''
  }
}

/**
 * 论文与 crossref 写作依赖的 pandoc-markdown 扩展：`{.unnumbered}`、`{#fig:id}`、
 * `Table: 题注 {#tbl:id}`、带属性的围栏代码、隐式图（Figure 节点）、文献引用。gfm
 * 默认一个都不开，`markdown` 默认全开；从 gfm 切到 markdown 时若只换 reader 名，
 * 这些会被 markdown 自己的默认保留，但 getPandocReader 的反斜杠数学支路会按 gfm
 * 默认把它们逐个 `-` 掉，所以这里显式钉成开。
 */
const DOCX_MARKDOWN_ON = [
  'header_attributes',
  'table_attributes',
  'table_captions',
  'fenced_code_attributes',
  'fenced_code_blocks',
  'backtick_code_blocks',
  'link_attributes',
  'inline_code_attributes',
  'implicit_figures',
  'citations',
  'intraword_underscores',
  'escaped_line_breaks'
] as const

/** gfm reader 有、而 markdown reader 根本没有的扩展名——留在 reader 上 pandoc 会拒收。 */
const GFM_ONLY_EXTENSIONS = new Set(['tex_math_gfm', 'attributes', 'alerts', 'sourcepos'])

/**
 * docx 导出必须用的 reader：crossref 的 `{#fig:id}`、`{.unnumbered}` 只有 pandoc 的
 * `markdown` reader 解析成带 id 的 Figure / unnumbered Header，gfm reader 把它们当
 * 字面文本（3.8.3 实测，`gfm+attr_list` 也不行）。
 *
 * 难点在于把 gfm（或已是 gfm 形态的 markdown）上的「扩展开关」原样搬过来：gfm 的
 * 默认值与 markdown 的默认值几十项不同（smart、fenced_divs、footnotes 之外还有
 * 表格/引用/列表语法），直接裸 `markdown` 或直接改前缀都会悄悄改变解析结果，进而
 * 让 `{.unnumbered}` 失效、标题被编号、分节全错。给了两份 `--list-extensions` 时
 * 就逐项对齐：显式旗标优先，否则用原 reader 的默认，再叠加 DOCX_MARKDOWN_ON 的
 * 强制开启；没给（pandoc 列不出来）则保守处理，只剥 gfm 专属名。
 */
export const docxReaderFrom = (
  reader: string,
  extensions?: PandocReaderExtensions | null
): string => {
  const match = /^(gfm|markdown)(?![a-z_])/.exec(reader)
  if (!match) return reader
  const base = match[1] as 'gfm' | 'markdown'
  const explicit = new Map<string, boolean>()
  for (const flag of reader.slice(base.length).matchAll(/([+-])([a-z0-9_]+)/g)) {
    explicit.set(flag[2], flag[1] === '+')
  }

  if (!extensions) {
    if (base === 'markdown') return reader
    let flags = ''
    for (const [name, on] of explicit) {
      if (!GFM_ONLY_EXTENSIONS.has(name)) flags += `${on ? '+' : '-'}${name}`
    }
    return `markdown${flags}`
  }

  const forced = new Set<string>(DOCX_MARKDOWN_ON)
  const baseDefaults = base === 'gfm' ? extensions.gfm : extensions.markdown
  let flags = ''
  for (const [name, markdownDefault] of extensions.markdown) {
    let want: boolean
    if (forced.has(name)) want = true
    else if (explicit.has(name)) want = explicit.get(name)!
    else want = baseDefaults.get(name) ?? false
    if (want && !markdownDefault) flags += `+${name}`
    if (!want && markdownDefault) flags += `-${name}`
  }
  return `markdown${flags}`
}

export interface CrossrefCheck {
  command: string | null
  info: CrossrefInfo
  /** 与本机 pandoc 主版本是否匹配；pandoc 版本未知时为 false。 */
  matched: boolean
}

/**
 * 缺 crossref / 版本不匹配时给用户看的安装指引（最多 4 行——通知摘要只展示前
 * 5 行）。尽量给出可直接照做的步骤：去哪下、下哪个版本、放哪、或怎么指定路径。
 * 纯函数，好单测。
 */
export const crossrefInstallGuide = (
  pandocVersion: string | null,
  info: CrossrefInfo,
  platform: NodeJS.Platform = process.platform
): string => {
  const required = pandocVersion ? pandocVersion.split('.').slice(0, 2).join('.') : null
  const lines: string[] = []
  if (!info.crossrefVersion) {
    lines.push(
      `论文的图表编号与交叉引用需要 pandoc-crossref，当前未找到（须匹配本机 pandoc ${pandocVersion ?? '（未知）'}）。`
    )
  } else {
    lines.push(
      `已找到 pandoc-crossref v${info.crossrefVersion}（built with Pandoc v${info.builtWithPandoc ?? '?'}），与本机 pandoc ${pandocVersion ?? '?'} 不匹配，请更换匹配版本。`
    )
  }
  lines.push(
    `1) 下载：https://github.com/lierdakil/pandoc-crossref/releases` +
      (required ? `，选标题带 built with Pandoc v${required}.x 的版本` : '')
  )
  if (platform === 'win32') {
    lines.push('2) 解压出 pandoc-crossref.exe，放到 pandoc.exe 同目录或 PATH 中')
  } else {
    lines.push('2) 解压出 pandoc-crossref，放到 PATH（如 /usr/local/bin）中')
  }
  lines.push('3) 或在「设置 → 常规 → Pandoc 转换」中指定 pandoc-crossref 完整路径。')
  return lines.join('\n')
}

/**
 * 完整体检：探测路径 → 读版本 → 与 pandoc 版本比对。
 * pandocVersion 由调用方从 pandoc --version 解析传入（避免重复 spawn）。
 */
export const checkCrossref = async(
  pandocVersion: string | null,
  override?: string,
  pandocCommand?: string | null
): Promise<CrossrefCheck> => {
  const command = await findCrossref(override, pandocCommand)
  if (!command) return { command: null, info: { crossrefVersion: null, builtWithPandoc: null }, matched: false }
  const info = parseCrossrefVersion(await readCrossrefVersion(command))
  return { command, info, matched: versionsMatch(pandocVersion, info.builtWithPandoc) }
}

/**
 * 设置页「重新检测」的完整结果：pandoc 版本 + crossref 探测 + 匹配结论 +
 * 失败时的安装指引，一次 IPC 拿齐。UI 不用自己拼版本/指引逻辑。
 */
export const checkCrossrefFull = async(
  pandocCommand: string | null,
  override?: string
): Promise<CrossrefCheckInfo> => {
  let pandocVersion: string | null = null
  if (pandocCommand) {
    try {
      const { stdout, stderr } = await execFileAsync(pandocCommand, ['--version'], { timeout: 10000 })
      pandocVersion = parsePandocVersion(String(stdout || stderr || ''))
    } catch {
      pandocVersion = null
    }
  }
  const check = await checkCrossref(pandocVersion, override, pandocCommand)
  return {
    command: check.command,
    crossrefVersion: check.info.crossrefVersion,
    builtWithPandoc: check.info.builtWithPandoc,
    matched: check.matched,
    pandocVersion,
    guide: check.command && check.matched ? '' : crossrefInstallGuide(pandocVersion, check.info)
  }
}
