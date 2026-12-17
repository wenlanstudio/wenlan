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
import path from 'path'
import { promisify } from 'util'
import { resolveCommand } from './resolveCommand'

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

/**
 * 解析 crossref 可执行文件路径。命中记忆，未命中不记忆（用户装了立刻能探测到）。
 * override 走 WENLAN_PANDOC_CROSSREF，与 pandoc 的 WENLAN_PANDOC 同构。
 */
export const findCrossref = async(
  override?: string,
  pandocCommand?: string | null
): Promise<string | null> => {
  if (override) {
    found = resolveCommand('pandoc-crossref', { override })
  } else {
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
  }
  const command = await found
  if (!command && !override) found = undefined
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
 * docx 导出必须用的 reader：crossref 的 `{#fig:id}` 只有 pandoc 的 `markdown`
 * reader 解析成带 id 的 Figure，gfm reader 把它当字面文本（3.8.3 实测，
 * `gfm+attr_list` 也不行）。保留用户偏好的 +/- 扩展，剥掉 gfm 特有的
 * `tex_math_gfm`（markdown reader 不认这个名字）。
 */
export const docxReaderFrom = (reader: string): string => {
  if (!/^gfm/.test(reader)) return reader
  // gfm 列出的是 `+tex_math_gfm`（默认开）/ `-tex_math_gfm`（用户关），两种都要剥；
  // markdown reader 根本没有这个扩展名，留下任何一个 pandoc 都会拒绝整个 reader。
  const flags = reader.slice(3).replace(/[+-]?tex_math_gfm/g, '')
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
  lines.push('3) 或设环境变量 WENLAN_PANDOC_CROSSREF 指向 pandoc-crossref 完整路径，然后重启文览再导出。')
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
