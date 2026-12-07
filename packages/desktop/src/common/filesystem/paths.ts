import fs from 'fs'
import path from 'path'
import { isFile, isFile2, isSymbolicLink } from './index'
import { minimatch } from 'minimatch'

export const MARKDOWN_EXTENSIONS: readonly string[] = Object.freeze([
  'markdown',
  'mdown',
  'mkdn',
  'md',
  'mkd',
  'mdwn',
  'mdtxt',
  'mdtext',
  'mdx',
  'text',
  'txt'
])

export const MARKDOWN_INCLUSIONS: readonly string[] = Object.freeze(
  MARKDOWN_EXTENSIONS.map((x) => '*.' + x)
)

export const IMAGE_EXTENSIONS: readonly string[] = Object.freeze([
  'jpeg',
  'jpg',
  'png',
  'gif',
  'svg',
  'webp'
])

// 第三方 HTML 放映稿（映视图可直接播放，见 docs/design/html-slide.md）：每页须是
// <section data-slide>，按固定画布排版。文览「打开文件」与路径归一化都接纳它。
export const HTML_SLIDE_EXTENSIONS: readonly string[] = Object.freeze(['html', 'htm'])

// Extensions the OS shell will execute rather than open in an application.
// Opening one of these via shell.openPath runs code, so a markdown link
// pointing at a co-located script/executable must be confirmed first (#3575).
// The vulnerable path is cross-platform, so the list covers Windows, macOS and
// Linux launchers — not just Windows.
export const DANGEROUS_EXECUTABLE_EXTENSIONS: readonly string[] = Object.freeze([
  // Windows — native executables, installers and control-panel items
  'exe',
  'com',
  'scr',
  'pif',
  'cpl',
  'msi',
  'msp',
  'msc',
  'gadget',
  'application',
  // Windows — shell / batch
  'bat',
  'cmd',
  // Windows Script Host
  'js',
  'jse',
  'vbs',
  'vbe',
  'wsf',
  'wsh',
  'ws',
  'wsc',
  'hta',
  // PowerShell
  'ps1',
  'ps1xml',
  'ps2',
  'ps2xml',
  'psc1',
  'psc2',
  'psd1',
  'psm1',
  // Windows — shortcuts, registry and JVM launchers
  'lnk',
  'inf',
  'reg',
  'scf',
  'jar',
  'jnlp',
  // macOS — Terminal scripts and app bundles
  'command',
  'app',
  // Linux — desktop entries and self-contained executables
  'desktop',
  'appimage',
  'run'
])

/**
 * Returns true if the path's extension is one the OS will execute as code
 * (script or binary), so opening it warrants a confirmation prompt.
 */
export const isDangerousExecutableFile = (filepath: string): boolean => {
  if (!filepath || typeof filepath !== 'string') return false
  // Windows strips trailing dots/spaces during ShellExecute canonicalization,
  // so `update.js.` / `<./update.js >` still run `update.js` — strip them
  // before reading the extension or the guard is trivially bypassed.
  const ext = path.extname(filepath.replace(/[ .]+$/, '')).slice(1).toLowerCase()
  return !!ext && DANGEROUS_EXECUTABLE_EXTENSIONS.includes(ext)
}

/**
 * Returns true if the filename matches one of the markdown extensions.
 */
export const hasMarkdownExtension = (filename: string): boolean => {
  if (!filename || typeof filename !== 'string') return false
  return MARKDOWN_EXTENSIONS.some((ext) => filename.toLowerCase().endsWith(`.${ext}`))
}

/**
 * Returns true if the filename matches one of the HTML slide deck extensions
 * (html/htm). 文览可打开这类文件，交由映视图按 md2slides player.js 契约放映。
 */
export const hasHtmlSlideExtension = (filename: string): boolean => {
  if (!filename || typeof filename !== 'string') return false
  return HTML_SLIDE_EXTENSIONS.some((ext) => filename.toLowerCase().endsWith(`.${ext}`))
}

// 代码/文本源文件（「显示全部文件」开关的落点）：讲义配套的 .py/.json 等以
// CM6 代码视图打开（只读默认，可解锁编辑）。不含 md（已有专门处理）与
// html/htm（归 HTML 放映稿）；.ipynb 首期按普通 JSON 文本诚实呈现。
export const CODE_FILE_EXTENSIONS: readonly string[] = Object.freeze([
  'py',
  'js',
  'mjs',
  'cjs',
  'ts',
  'tsx',
  'jsx',
  'json',
  'css',
  'scss',
  'less',
  'java',
  'kt',
  'c',
  'h',
  'cpp',
  'hpp',
  'cs',
  'go',
  'rs',
  'rb',
  'php',
  'sh',
  'bat',
  'ps1',
  'sql',
  'xml',
  'yml',
  'yaml',
  'toml',
  'ini',
  'cfg',
  'csv',
  'tsv',
  'txt',
  'log',
  'env',
  'ipynb',
  'vue',
  'gradle',
  'properties'
])

/**
 * Returns true if the filename matches one of the code/text file extensions.
 * 判定顺序约定：md > html-slide > code（互斥清单已各自排除彼此）。
 */
export const hasCodeFileExtension = (filename: string): boolean => {
  if (!filename || typeof filename !== 'string') return false
  return CODE_FILE_EXTENSIONS.some((ext) => filename.toLowerCase().endsWith(`.${ext}`))
}

/**
 * Returns true if the path is an image file.
 */
export const isImageFile = (filepath: string): boolean => {
  const ext = path.extname(filepath).slice(1).toLowerCase()
  return !!ext && IMAGE_EXTENSIONS.includes(ext) && isFile(filepath)
}

/**
 * Returns true if the path is a markdown file or symbolic link to one.
 */
export const isMarkdownFile = (filepath: string): boolean => {
  if (!isFile2(filepath)) return false

  if (isSymbolicLink(filepath)) {
    const targetPath = path.resolve(path.dirname(filepath), fs.readlinkSync(filepath))
    return isFile(targetPath) && hasMarkdownExtension(targetPath)
  }
  return hasMarkdownExtension(filepath)
}

/**
 * Check if the both paths point to the same file.
 */
export const isSamePathSync = (
  pathA: string,
  pathB: string,
  isNormalized: boolean = false
): boolean => {
  if (!pathA || !pathB) return false
  const a = isNormalized ? pathA : path.normalize(pathA)
  const b = isNormalized ? pathB : path.normalize(pathB)
  if (a.length !== b.length) {
    return false
  } else if (a === b) {
    return true
  } else if (a.toLowerCase() === b.toLowerCase()) {
    try {
      const fiA = fs.statSync(a)
      const fiB = fs.statSync(b)
      return fiA.ino === fiB.ino
    } catch {
      // Ignore stat errors and fall through.
    }
  }
  return false
}

/**
 * Check whether a file or directory is a child of the given directory.
 */
export const isChildOfDirectory = (dir: string, child: string): boolean => {
  if (!dir || !child) return false
  const relative = path.relative(dir, child)
  return !!relative && !relative.startsWith('..') && !path.isAbsolute(relative)
}

/**
 * Returns true if the pathname matches one of the exclude patterns.
 */
export const checkPathExcludePattern = (pathname: string, patterns: readonly string[]): boolean => {
  if (!pathname || typeof pathname !== 'string') return false
  for (const pattern of patterns) {
    if (minimatch(pathname, pattern, { matchBase: true })) {
      return true
    }
    // A trailing `/**` matches descendants but not the directory node itself:
    // chokidar reports `D:/proj/.git` (no trailing separator), so `**/.git/**`
    // alone left an empty `.git` folder in the tree. Strip the suffix for a
    // second test — this fixes every default and user-defined pattern at once.
    if (pattern.endsWith('/**') && minimatch(pathname, pattern.slice(0, -3), { matchBase: true })) {
      return true
    }
  }
  return false
}

/**
 * Patterns that must stay hidden even when a user's stored exclude list
 * predates them. Purely additive: anything the user configured is preserved.
 */
export const REQUIRED_TREE_EXCLUDES = ['**/.wenlan/**'] as const

export const withRequiredTreeExcludes = (patterns: readonly string[]): string[] => {
  const result = [...patterns]
  for (const pattern of REQUIRED_TREE_EXCLUDES) {
    if (!result.includes(pattern)) result.push(pattern)
  }
  return result
}

/**
 * True for a volume root: `D:\`, `D:/`, `C:\` on Windows, `/` on POSIX, and a
 * UNC share root such as `\\server\share`. A path with a segment after the
 * drive (`D:\Projects`) is a normal directory, not a root.
 *
 * Using a volume root as the file-tree root makes chokidar enumerate and watch
 * the whole volume recursively, which freezes the sidebar on large disks.
 */
export const isDriveRoot = (pathname: string): boolean => {
  if (typeof pathname !== 'string') return false
  const trimmed = pathname.trim()
  if (!trimmed) return false
  const normalized = trimmed.replace(/[\\/]+$/, '')
  // "D:\", "D:/", "D:" → "D:" ; "/" → ""
  if (/^[A-Za-z]:$/.test(normalized) || normalized === '') return true
  // UNC share root with no segment below the share
  return /^(?:\\\\|\/\/)[^\\/]+[\\/][^\\/]+$/.test(normalized)
}
