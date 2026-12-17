/**
 * 外部 AI 桥接（external-ai-bridge.md §9 P0）——renderer 沙箱起不了子进程，
 * spawn 统一收口在 main。
 *
 * invoke（renderer → main）：
 *   mt::ai::detect-agents       {} → 各 agent 的探测状态（command 是否落地）
 *   mt::ai::launch-external     { agentId } → { ok, message? }
 *
 * 门控（external-ai-bridge.md §6，v0.2.1）：教学窗按 BrowserWindow.type 在
 * main 入口直接拒绝；学生身份在 renderer 命令面板侧按 roles 隐藏（软门控），
 * main 侧无 roles 上下文，双保险以窗口类型为硬边界。
 *
 * 探测（v0.2.1 实测）：桌面 AI 不在 PATH，只有 codebuddy CLI 在 npm-global。
 * 顺序：安装目录 → 注册表卸载项 → PATH（仅兜底）。配置里显式填的 command
 * 优先于探测结果——用户手填即活。
 */

import { spawn, execFileSync, type ExecException } from 'child_process'
import crypto from 'crypto'
import keytar from 'keytar'
import fs from 'fs'
import path from 'path'
import { app, BrowserWindow, dialog, ipcMain, shell, type IpcMainInvokeEvent } from 'electron'
import log from 'electron-log'
import {
  isForbiddenSpecRoot,
  readProjectManifest,
  resolveRootForAi,
  writeProjectManifest
} from '../project'

import { WindowType } from '../windows/base'
import { samplesFile } from '../samples'
import { t } from '../i18n'
import { getAuthManager, isLoggedIn } from '../auth'
import {
  DEFAULT_AGENTS,
  DEFAULT_AI_PROVIDER,
  type ExternalAgent,
  type ExternalAgentDetection,
  type AiAskChunk,
  type AiAskPayload,
  type AiAskResult,
  type AiCapabilities,
  type AiChatIntent,
  type AiDocMeta,
  type AiLaunchResult,
  type AiLookupPayload,
  type AiLookupResult,
  type AiProviderConfig,
  type AiProviderResult,
  type AiQuotaInfo,
  type AiWriteTaskPayload,
  type AiWriteTaskResult,
  type AiSpecResult,
  type AiTaskIntent
} from '@shared/types/ai'
import { SPEC_TEMPLATE_VERSION } from '@shared/types/project'
import {
  CANDIDATE_LIMIT, DEF_LIMIT, EXAMPLE_LIMIT, PHONETIC_LIMIT, POS_LIMIT,
  SENSES_LIMIT, WORD_LIMIT,
  type DictionaryDefinition, type DictionarySense
} from '@shared/types/vocabulary'

// 兼容既有单测/调用方从 IPC 模块取默认列表；唯一真源在 @shared/types/ai。
export { DEFAULT_AGENTS }

// 固定安装目录名 → exe 名（v0.2.1 实测命中：DeepSeek Harness / CodeBuddy CN）
const KNOWN_DESKTOP_APPS: Record<string, { dir: string; exe: string }> = {
  zcode: { dir: 'ZCode', exe: 'ZCode.exe' },
  dsh: { dir: 'DeepSeek Harness', exe: 'DeepSeek Harness.exe' },
  codebuddy: { dir: 'CodeBuddy CN', exe: 'CodeBuddy CN.exe' }
}

// 已运行实例改深链；协议名与 agent id 同名，仅白名单内的 agent 走这条路。
const PROTOCOL_SCHEMES = new Set(['zcode'])

const PATH_FALLBACK: Record<string, string[]> = {
  zcode: ['zcode.exe', 'zcode'],
  codebuddy: ['codebuddy']
}

/**
 * 已运行实例改走 OS 协议深链的 agent（external-ai-bridge.md §5 修正）。
 *
 * ZCode 冷启动认 `--open-workspace <dir>`，但实例已运行时第 2 实例的 argv
 * 路由实测无反应（文览侧表现就是「点了完全没反应」）；协议深链由 OS 交给
 * 运行实例并置前。未运行仍走原 spawn，冷启动行为不变。
 */
const WORKSPACE_DEEP_LINK: Record<string, (dir: string) => string> = {
  zcode: dir => `zcode://workspace/open?path=${encodeURIComponent(dir)}`
}

/**
 * 探测桌面 app 进程是否已在运行。任何探测失败都按「未运行」处理——探测
 * 只是选启动通道的优化，绝不能反过来阻断既有 spawn 路径。
 */
const isAgentProcessRunning = (procName: string): boolean => {
  if (!procName) return false
  try {
    if (process.platform === 'win32') {
      const out = execFileSync(
        'tasklist.exe',
        ['/FI', `IMAGENAME eq ${procName}`, '/FO', 'CSV'],
        { stdio: 'pipe', timeout: 3000, windowsHide: true }
      )
      // 未命中时 tasklist 输出 "INFO: No tasks are running..."，不含进程名。
      return String(out ?? '').toLowerCase().includes(procName.toLowerCase())
    }
    const out = execFileSync('pgrep', ['-f', procName], { stdio: 'pipe', timeout: 3000 })
    return String(out ?? '').trim().length > 0
  } catch (err) {
    log.debug('ai.processProbe failed:', err)
    return false
  }
}

const readAgents = (): ExternalAgent[] => {
  // Preference 类用 conf Store 写 userData/preferences.json；这里只读同一份
  // 文件，避免为一条配置把 AppAccessor 单例引进 IPC 模块（循环依赖风险）。
  try {
    const prefsPath = path.join(app.getPath('userData'), 'preferences.json')
    if (!fs.existsSync(prefsPath)) return DEFAULT_AGENTS.map(a => ({ ...a }))
    const all = JSON.parse(fs.readFileSync(prefsPath, 'utf8')) as Record<string, unknown>
    const saved = all.externalAgents
    if (Array.isArray(saved) && saved.length > 0) return saved as ExternalAgent[]
  } catch (err) {
    log.debug('ai.readAgents failed, using defaults:', err)
  }
  return DEFAULT_AGENTS.map(a => ({ ...a }))
}

const readConciseReplies = (): boolean => {
  try {
    const prefsPath = path.join(app.getPath('userData'), 'preferences.json')
    if (!fs.existsSync(prefsPath)) return true
    const all = JSON.parse(fs.readFileSync(prefsPath, 'utf8')) as Record<string, unknown>
    return typeof all.aiConciseReplies === 'boolean' ? all.aiConciseReplies : true
  } catch (err) {
    log.debug('ai.readConciseReplies failed, using defaults:', err)
    return true
  }
}

const fileExists = (p: string): boolean => {
  try {
    return fs.statSync(p).isFile()
  } catch {
    return false
  }
}

const isDirectory = (dir: string): boolean => {
  try {
    return fs.existsSync(dir) && fs.statSync(dir).isDirectory()
  } catch {
    return false
  }
}

/**
 * 兼容旧导出名；语义已按 project-model.md 收口：只有 course 标记向上归并，
 * 普通工程互不归属，AGENTS.md/CLAUDE.md 不再隐式定根。
 */
export const resolveProjectRoot = resolveRootForAi

/** 写 v2 工程标记；course 身份只升不降，id 与规范版本沿用已有值。 */
const writeProjectMarker = (root: string, specTemplate: number): void => {
  const existing = readProjectManifest(root)
  writeProjectManifest(root, {
    kind: existing?.kind ?? 'generic',
    name: existing?.name,
    specTemplate
  })
}

/** 扫描工程根以下的旧规则文件，只用于提示，不删除、不改写。 */
const findNestedSpecFiles = (root: string): string[] => {
  const ignored = new Set(['.git', '.wenlan', 'node_modules', 'dist', 'out'])
  const found: string[] = []
  const walk = (dir: string, depth: number): void => {
    if (depth > 8 || found.length >= 20) return
    let entries: fs.Dirent[]
    try {
      entries = fs.readdirSync(dir, { withFileTypes: true })
    } catch {
      return
    }
    for (const entry of entries) {
      if (entry.isDirectory()) {
        if (!ignored.has(entry.name)) walk(path.join(dir, entry.name), depth + 1)
        continue
      }
      if (!entry.isFile()) continue
      if (entry.name !== 'AGENTS.md' && entry.name !== 'CLAUDE.md') continue
      const full = path.join(dir, entry.name)
      if (path.dirname(full) === root) continue
      found.push(path.relative(root, full))
      if (found.length >= 20) return
    }
  }
  walk(root, 0)
  return found
}

const probeCommand = (cmd: string): boolean => {
  if (!cmd) return false
  try {
    // shell=false 避免注入；which 在 win32 走 where.exe
    const out = execFileSync(
      process.platform === 'win32' ? 'where.exe' : 'which',
      [cmd],
      { stdio: 'pipe', timeout: 3000, windowsHide: true }
    ).toString().trim()
    return out.length > 0
  } catch {
    return false
  }
}

/** 展开注册表里常见的 %ProgramFiles%\... 形态。 */
const expandEnvVars = (value: string): string => value.replace(/%([^%]+)%/g, (_all, name: string) => {
  const key = Object.keys(process.env).find(k => k.toUpperCase() === name.toUpperCase())
  return (key ? process.env[key] : '') || ''
})

/** 从 `"...\ZCode.exe" -- "%1"` 这类命令里取可执行文件路径。 */
const commandPathFrom = (value: string): string => {
  const raw = value.trim()
  if (!raw) return ''
  if (raw.startsWith('"')) {
    const end = raw.indexOf('"', 1)
    return end > 1 ? raw.slice(1, end) : raw.slice(1)
  }
  return raw.split(/\s+/)[0] ?? ''
}

/** 注册表给的可能是目录、exe 路径或整条命令；统一收敛成真实 exe。 */
const resolveExeCandidate = (value: string, exe: string): string => {
  const candidate = expandEnvVars(commandPathFrom(value))
  if (!candidate) return ''
  if (path.basename(candidate).toLowerCase() === exe.toLowerCase() && fileExists(candidate)) {
    return candidate
  }
  const nested = path.join(candidate, exe)
  return fileExists(nested) ? nested : ''
}

/** Windows 常见安装根；ProgramW6432 覆盖 32 位进程视角下的 64 位目录。 */
const windowsInstallRoots = (): string[] => {
  const roots: string[] = []
  for (const key of ['LOCALAPPDATA', 'ProgramFiles', 'ProgramFiles(x86)', 'ProgramW6432']) {
    const base = process.env[key]
    if (!base) continue
    roots.push(key === 'LOCALAPPDATA' ? path.join(base, 'Programs') : base)
  }
  return roots
}

/**
 * 一次 PowerShell 调用收集三类注册表线索：卸载项（名称/位置/卸载串任一含
 *  agent 名）、App Paths、协议 handler。安装到 Program Files 且没写卸载项
 *  的绿色版，往往还能从 zcode:// 协议命令里找回 exe。
 */
const registryCandidates = (known: { dir: string; exe: string }, id: string): string[] => {
  if (process.platform !== 'win32') return []
  const lines = [
    `$needle = '${known.dir.toLowerCase()}'`,
    '$roots = @("HKCU:\\Software\\Microsoft\\Windows\\CurrentVersion\\Uninstall\\*",',
    '          "HKLM:\\Software\\Microsoft\\Windows\\CurrentVersion\\Uninstall\\*",',
    '          "HKLM:\\Software\\WOW6432Node\\Microsoft\\Windows\\CurrentVersion\\Uninstall\\*")',
    'foreach ($r in $roots) {',
    '  Get-ItemProperty $r -ErrorAction SilentlyContinue | ForEach-Object {',
    "    $hay = (@($_.DisplayName, $_.InstallLocation, $_.UninstallString, $_.PSChildName) -join ' ').ToLowerInvariant()",
    '    if ($hay -like "*$needle*" -and ($_.InstallLocation -or $_.UninstallString)) {',
    '      if ($_.InstallLocation) { Write-Output $_.InstallLocation }',
    '      if ($_.UninstallString) { Write-Output $_.UninstallString }',
    '    }',
    '  }',
    '}',
    `$appPaths = "HKLM:\\Software\\Microsoft\\Windows\\CurrentVersion\\App Paths\\${known.exe}"`,
    '$value = Get-ItemProperty $appPaths -ErrorAction SilentlyContinue',
    'if ($value) { $d = $value.\'(default)\'; if ($d) { Write-Output $d } }'
  ]
  if (PROTOCOL_SCHEMES.has(id)) {
    lines.push(
      `foreach ($protoRoot in @("HKCU:\\Software\\Classes", "HKLM:\\Software\\Classes")) {`,
      `  $p = Join-Path $protoRoot '${id}\\shell\\open\\command'`,
      '  $v = Get-ItemProperty $p -ErrorAction SilentlyContinue',
      "  if ($v) { $d = $v.'(default)'; if ($d) { Write-Output $d } }",
      '}'
    )
  }
  let out = ''
  try {
    out = execFileSync(
      'powershell.exe',
      ['-NoProfile', '-NonInteractive', '-Command', lines.join('\n')],
      { stdio: 'pipe', timeout: 5000, windowsHide: true }
    ).toString()
  } catch (err) {
    // PowerShell 5.1 在部分注册表键不存在时会以退出码 1 结束，但 stdout 里
    // 仍可能包含已找到的安装目录或协议命令；直接丢弃会导致 ZCode 等桌面
    // Agent 探测失败。
    const stdout = (err as { stdout?: Buffer | string } | null)?.stdout
    out = stdout == null ? '' : String(stdout)
    if (!out.trim()) {
      log.debug('ai.detect: registry probe failed', err)
      return []
    }
  }
  return out.split(/\r?\n/).map(line => line.trim()).filter(Boolean)
}

const detectOne = (agent: ExternalAgent): ExternalAgentDetection => {
  // 1) 用户手填：最高优先级，不探测
  if (agent.command && fileExists(agent.command)) {
    return { id: agent.id, command: agent.command, available: true, source: 'configured' }
  }
  const known = KNOWN_DESKTOP_APPS[agent.id]
  // 2) 常见安装根：本地用户 + Program Files(x86/6432)
  if (known && process.platform === 'win32') {
    for (const root of windowsInstallRoots()) {
      const exe = resolveExeCandidate(path.join(root, known.dir, known.exe), known.exe)
      if (exe) return { id: agent.id, command: exe, available: true, source: 'install-dir' }
    }
    // 3) 注册表：卸载项 / App Paths / 协议 handler
    for (const raw of registryCandidates(known, agent.id)) {
      const exe = resolveExeCandidate(raw, known.exe)
      if (exe) return { id: agent.id, command: exe, available: true, source: 'registry' }
    }
  }
  // 4) PATH 兜底（CLI）
  for (const fallback of PATH_FALLBACK[agent.id] ?? []) {
    if (probeCommand(fallback)) {
      return { id: agent.id, command: fallback, available: true, source: 'path' }
    }
  }
  return { id: agent.id, command: agent.command || '', available: false, source: 'none' }
}

const detectAgents = (): ExternalAgentDetection[] => readAgents().map(detectOne)

/* ------------------------------------------------------------------ *
 * P1：任务文件 + 规范文件（external-ai-bridge.md §4.2 / §4.3）
 * ------------------------------------------------------------------ */

/** 意图 → 写进任务文件的指令正文（§4.1 表格）。 */
const INTENT_INSTRUCTIONS: Record<AiTaskIntent, string> = {
  ask: '解释并回答所选内容；若涉及文览语法，按 AGENTS.md 的规范说明。',
  rewrite: '按 AGENTS.md 的文览写作规范改写所选段落，保持原意，输出可直接替换的 markdown。',
  explain: '面向学生的口径解释所选内容：先给结论，再分步说明，术语首次出现给出定义。',
  translate: '根据选区语言决定翻译方向：以英文为主则译成中文，以中文为主则译成英文；保留 markdown 结构与代码块，只输出译文，不要解释。',
  lookup: '把选区中的英文词查成标准词典词条：英文词、音标、词性、中文释义与英文例句；只输出结构化词条，不写作文、不解释语法。',
  custom: ''
}

/** 全局精简回答开关（偏好 aiConciseReplies，默认开启）：只给核心要点、通俗易懂、不写长篇。 */
const CHAT_CONCISE_INSTRUCTION =
  '回答要求：每次回复只给核心要点，用简短、通俗易懂的话直接作答；不要长篇大论、铺垫或重复，能用少量要点说清就不写长段落。'

/**
 * 站内问答意图 → system 指令。立场契约：立场由意图决定，不由模型猜——
 * 解释/回答/翻译=读者视角（选区是课文内容，语法鉴别不是任务）；
 * 改写=作者视角（按规范输出可替换 markdown）；
 * 语法提问走 custom，由 SYNTAX_HINT_RE 路由后附规范。
 * 外部轨（writeTask→INTENT_INSTRUCTIONS）语义不变，只改站内问答这一层。
 */
const CHAT_STANCE_READER =
  '选区默认是用户文档的正文内容，按内容本身的含义处理；不要分析它是不是文览语法' +
  '——仅当选区明显是文览语法标记（代码围栏行、front-matter 键值、<!-- --> 注释指令、quiz 标记行等）时，' +
  '先简述其语法作用再处理内容含义。'

const CHAT_INTENT_INSTRUCTIONS: Record<AiChatIntent, string> = {
  ask: `解释并回答所选内容。${CHAT_STANCE_READER}`,
  rewrite: INTENT_INSTRUCTIONS.rewrite,
  explain: `面向学生的口径解释所选内容：先给结论，再分步说明，术语首次出现给出定义。${CHAT_STANCE_READER}` +
    '若按内容和按语法两种理解都成立且无法判定，先按内容解释，末尾补一句「若你想问的是文览语法，告诉我」。',
  translate: `${INTENT_INSTRUCTIONS.translate}选区默认是文档正文内容；仅当选区明显是文览语法标记（注释指令、quiz 标记行等）时，说明其作用而不是硬翻标记文本。`,
  lookup: INTENT_INSTRUCTIONS.lookup,
  custom: '按用户最后一句提问作答。',
  followups: '根据选区和最近一轮回答，生成 3 个用户最可能继续追问的问题。' +
    '严格只输出 JSON 数组：["问题一","问题二","问题三"]，不要 markdown 围栏、编号、解释或额外文字。' +
    '每个问题用用户提问的语言，20 字以内，必须具体且与刚才的回答直接相关。'
}

/** custom 意图的语法路由：问题命中才附 AUTHORING-SPEC（读者问题省 28KB token）。 */
const SYNTAX_HINT_RE =
  /(语法|格式|文览|写法|标记|围栏|quiz|front.?matter|注释指令|pagebreak|分页|markdown)/i

/**
 * AI 写作规范：直接读 samples/AUTHORING-SPEC.md 原文（唯一源）。
 * 用户端 AI 读的 AGENTS.md 与用户帮助菜单打开的 samples 是同一份内容；
 * 打包版走 <resources>/samples，dev 走源码仓根 samples。读取失败返回空串，
 * 由 generateSpecFiles 统一报错，不静默写一份过期的硬编码规范。
 */
export const buildSpecTemplate = (): string => {
  try {
    return fs.readFileSync(samplesFile('AUTHORING-SPEC.md'), 'utf8')
  } catch (err) {
    log.error('ai.readSpec failed:', err)
    return ''
  }
}

/** 控制台输出可能很长；任务文件只带尾部，并显式标注截断。 */
const EXEC_OUTPUT_TAIL_LIMIT = 20000

const tailOf = (text: string, limit = EXEC_OUTPUT_TAIL_LIMIT): { text: string; truncated: boolean } => {
  const value = String(text ?? '')
  return value.length > limit
    ? { text: value.slice(-limit), truncated: true }
    : { text: value, truncated: false }
}

const fenceLangOf = (lang?: string): string =>
  lang && /^[A-Za-z0-9_+-]+$/.test(lang) ? lang : 'text'

/** 覆盖写任务文件（单发，不留历史）；.wenlan/ 建在工作目录内。 */
const writeTaskFile = (payload: AiWriteTaskPayload): AiWriteTaskResult => {
  const requestedDir = payload.dir
  if (!requestedDir || !isDirectory(requestedDir)) {
    return { ok: false, message: 'Invalid workspace directory.' }
  }
  const dir = resolveRootForAi(requestedDir)
  const wenlanDir = path.join(dir, '.wenlan')
  const taskPath = path.join(wenlanDir, 'ai-task.md')
  let instruction = payload.intent === 'custom'
    ? (payload.customText || '（用户未填写自定义意图）')
    : INTENT_INSTRUCTIONS[payload.intent]
  if (
    readConciseReplies() &&
    (payload.intent === 'explain' || payload.intent === 'ask' || payload.intent === 'custom')
  ) {
    instruction = `${instruction}\n\n${CHAT_CONCISE_INSTRUCTION}`
  }
  const now = new Date()
  const execContext = payload.execContext
  const frontmatter = [
    '---',
    `task-id: ${now.getTime()}`,
    `created: ${now.toISOString()}`,
    `intent: ${payload.intent}`,
    `source: ${payload.source || ''}`,
    'anchor: ',
    'spec: AGENTS.md'
  ]
  if (Number.isFinite(execContext?.line)) frontmatter.push(`line: ${execContext?.line}`)
  if (Number.isFinite(execContext?.end)) frontmatter.push(`end: ${execContext?.end}`)
  if (execContext?.lang) frontmatter.push(`lang: ${execContext.lang}`)

  const content = [
    ...frontmatter,
    '---',
    '',
    '## 选区',
    '',
    '```markdown',
    payload.selection || '',
    '```',
    ''
  ]
  if (payload.codeBlock) {
    content.push(
      '## 对应代码块',
      '',
      '```' + fenceLangOf(execContext?.lang),
      payload.codeBlock,
      '```',
      ''
    )
  }
  if (execContext?.output) {
    const tail = tailOf(execContext.output)
    content.push('## 运行输出', '')
    if (tail.truncated) {
      content.push(`（输出过长，仅保留尾部 ${EXEC_OUTPUT_TAIL_LIMIT} 字符）`, '')
    }
    content.push('```text', tail.text, '```', '')
  }
  content.push('## 任务', '', instruction, '')
  const taskContent = content.join('\n')
  try {
    fs.mkdirSync(wenlanDir, { recursive: true })
    fs.writeFileSync(taskPath, taskContent, 'utf8')
    return { ok: true, path: taskPath }
  } catch (err) {
    log.error('ai.writeTask failed:', err)
    return { ok: false, message: String(err instanceof Error ? err.message : err) }
  }
}

/** AUTHORING-SPEC.md 头部的 spec-version 即模板版本（project-model.md §3.1）。 */
export const specTemplateVersion = (template: string): number => {
  const found = template.match(/^spec-version:\s*(\d+)/m)
  return found ? Number(found[1]) : SPEC_TEMPLATE_VERSION
}

/** 生成规范文件：工程根唯一一份 AGENTS.md + CLAUDE.md，内容相同（§4.3）。 */
const generateSpecFiles = (requestedDir: string, upgrade = false): AiSpecResult => {
  const empty = (root: string, message?: string): AiSpecResult => ({
    ok: false,
    root,
    written: [],
    skipped: [],
    duplicates: [],
    specVersion: SPEC_TEMPLATE_VERSION,
    outdated: false,
    message
  })
  if (!requestedDir || !isDirectory(requestedDir)) {
    return empty('', 'Invalid workspace directory.')
  }
  const root = resolveRootForAi(requestedDir)
  if (isForbiddenSpecRoot(root, app.getPath('userData'))) {
    return empty(root, 'Spec files are not allowed in this directory.')
  }
  const template = buildSpecTemplate()
  if (!template) {
    return empty(root, `规范源缺失：${samplesFile('AUTHORING-SPEC.md')}\n请重新安装文览。`)
  }
  const version = specTemplateVersion(template)
  const manifest = readProjectManifest(root)
  const outdated = Boolean(manifest && manifest.specTemplate < version)
  const written: string[] = []
  const skipped: string[] = []
  let duplicates: string[] = []
  try {
    writeProjectMarker(root, version)
    for (const name of ['AGENTS.md', 'CLAUDE.md']) {
      const target = path.join(root, name)
      if (fs.existsSync(target) && !upgrade) {
        skipped.push(target)
        continue
      }
      fs.writeFileSync(target, template, 'utf8')
      written.push(target)
    }
    duplicates = findNestedSpecFiles(root)
    const message = outdated
      ? `AI spec template v${version} is available. Update AGENTS.md / CLAUDE.md from the Project menu.`
      : undefined
    return { ok: true, root, written, skipped, duplicates, specVersion: version, outdated, message }
  } catch (err) {
    log.error('ai.generateSpec failed:', err)
    return {
      ...empty(root, String(err instanceof Error ? err.message : err)),
      written,
      skipped,
      duplicates,
      specVersion: version,
      outdated
    }
  }
}

/**
 * 首次 AI 对话的一次性确认（project-model.md §5）：写任务文件 / 启动外部 AI 前，
 * 若工程尚无规范或版本落后，弹原生确认框；勾选后写偏好 aiAutoSpec，之后不再问。
 * 无 dialog 的单测环境静默跳过，不阻塞任务文件写入。
 * project::become-project 也复用它（工程菜单「更新 AI 规范」之外的第二生成口）。
 */
export const ensureSpecForAi = async(requestedDir: string): Promise<void> => {
  if (!requestedDir || typeof dialog.showMessageBox !== 'function') return
  const root = resolveRootForAi(requestedDir)
  if (isForbiddenSpecRoot(root, app.getPath('userData'))) return
  const manifest = readProjectManifest(root)
  const template = buildSpecTemplate()
  if (!template) return
  const version = specTemplateVersion(template)
  if (
    manifest &&
    manifest.specTemplate >= version &&
    isFile(root, 'AGENTS.md') &&
    isFile(root, 'CLAUDE.md')
  ) {
    return
  }
  try {
    let prefs: Record<string, unknown> = {}
    const prefsPath = path.join(app.getPath('userData'), 'preferences.json')
    if (fs.existsSync(prefsPath)) {
      prefs = JSON.parse(fs.readFileSync(prefsPath, 'utf8')) as Record<string, unknown>
    }
    if (prefs.aiAutoSpec === true) {
      await generateSpecFiles(root, manifest ? manifest.specTemplate < version : false)
      return
    }
    const isUpgrade = Boolean(manifest && manifest.specTemplate < version)
    const result = await dialog.showMessageBox({
      type: 'question',
      buttons: [t('project.specSkip'), t('project.specCreate')],
      defaultId: 1,
      cancelId: 0,
      title: t('project.specConfirmTitle'),
      message: isUpgrade
        ? t('project.specUpgradeMessage', { name: manifest?.name || path.basename(root) })
        : t('project.specConfirmMessage', { name: manifest?.name || path.basename(root), dir: root }),
      detail: t('project.specConfirmDetail'),
      checkboxLabel: t('project.specConfirmRemember'),
      checkboxChecked: false
    })
    if (result.response !== 1) return
    if (result.checkboxChecked) {
      ipcMain.emit('set-user-preference', { aiAutoSpec: true })
    }
    await generateSpecFiles(root, isUpgrade)
  } catch (err) {
    log.debug('ai.ensureSpec failed:', err)
  }
}

const isFile = (dir: string, name: string): boolean => fileExists(path.join(dir, name))

const isTeachingWindow = (e: IpcMainInvokeEvent): boolean => {
  const win = BrowserWindow.fromWebContents(e.sender)
  return Boolean(win && (win as unknown as { type?: string }).type === WindowType.TEACHING)
}

/* ------------------------------------------------------------------ *
 * 简单轨 v0.5（§4.5）：main 唯一出网点 + SSE 逐帧广播 + keytar 密钥
 * ------------------------------------------------------------------ */

const KEYTAR_SERVICE = 'marktext'
const KEYTAR_ACCOUNT = 'ai-provider-api-key'
/** 单请求中断器：requestId → AbortController；窗口关闭时统一清理。 */
const askControllers = new Map<string, AbortController>()

const readProvider = (): AiProviderConfig => {
  try {
    const prefsPath = path.join(app.getPath('userData'), 'preferences.json')
    if (!fs.existsSync(prefsPath)) return { ...DEFAULT_AI_PROVIDER }
    const all = JSON.parse(fs.readFileSync(prefsPath, 'utf8')) as Record<string, unknown>
    const saved = all.aiProvider as Partial<AiProviderConfig> | undefined
    if (!saved || typeof saved !== 'object') return { ...DEFAULT_AI_PROVIDER }
    return {
      enabled: typeof saved.enabled === 'boolean' ? saved.enabled : DEFAULT_AI_PROVIDER.enabled,
      baseURL: typeof saved.baseURL === 'string' ? saved.baseURL : DEFAULT_AI_PROVIDER.baseURL,
      model: typeof saved.model === 'string' ? saved.model : DEFAULT_AI_PROVIDER.model,
      // 老配置没有 mode：默认 byok，不破坏既有用户
      mode: saved.mode === 'wenshu' || saved.mode === 'byok' ? saved.mode : 'byok'
    }
  } catch (err) {
    log.debug('ai.readProvider failed, using defaults:', err)
    return { ...DEFAULT_AI_PROVIDER }
  }
}

const getApiKey = async(): Promise<string> => {
  try {
    const stored = await keytar.getPassword(KEYTAR_SERVICE, KEYTAR_ACCOUNT)
    if (stored) return stored
  } catch (err) {
    log.debug('ai.getApiKey keytar read failed:', err)
  }
  // 环境变量回退（用户拍板 2026-12-11）：本机已导出 DEEPSEEK_API_KEY 时直接
  // 复用，免重复粘贴；keytar 手填值优先于 env。只读不写，不落任何文件。
  return process.env.DEEPSEEK_API_KEY || ''
}

const setApiKey = async(key: string): Promise<AiProviderResult> => {
  try {
    await keytar.setPassword(KEYTAR_SERVICE, KEYTAR_ACCOUNT, key)
    return { ok: true, hasKey: true }
  } catch (err) {
    log.error('ai.setApiKey failed:', err)
    return { ok: false, message: String(err instanceof Error ? err.message : err), hasKey: false }
  }
}

/** 统一拼 chat/completions 地址：容忍 baseURL 末尾斜杠与已含端点的写法。 */
const chatCompletionsUrl = (baseURL: string): string => {
  const base = baseURL.trim().replace(/\/+$/, '')
  if (/\/chat\/completions$/.test(base)) return base
  return `${base}/chat/completions`
}

/**
 * 组装站内问答 messages。规范全文按意图分档注入：改写=作者立场必附；
 * custom 命中语法关键词才附；读者类（解释/回答/翻译）不附——28KB 规范
 * 每问必附是「解释先排查语法」偏置的根源，也是无谓的 token 开销。
 * 选区包裹同样分立场：读者用裸围栏（去掉 ```markdown 的源码暗示），
 * 作者保留 markdown 围栏。
 */
export const buildAskMessages = (
  payload: AiAskPayload,
  spec: string,
  conciseAnswers: boolean = readConciseReplies()
): Array<{ role: 'system' | 'user' | 'assistant'; content: string }> => {
  const intent = payload.intent || 'ask'
  const instruction = CHAT_INTENT_INSTRUCTIONS[intent]
  const system = [
    '你是文览（MarkText 衍生 Markdown 编辑器）内置的写作助手。回答使用用户提问的语言，',
    '使用简洁的 markdown，必要时给代码块；不要声称能写回文档。',
    instruction
  ]
  if (conciseAnswers && (intent === 'explain' || intent === 'ask' || intent === 'custom')) {
    system.push('', CHAT_CONCISE_INSTRUCTION)
  }
  const needsSpec =
    intent === 'rewrite' ||
    (intent === 'custom' && SYNTAX_HINT_RE.test(String(payload.text || '')))
  if (needsSpec) {
    system.push(
      '',
      '以下是文览的 AUTHORING-SPEC（唯一规范源），回答涉及文览语法时按它说明：',
      spec || '（规范源暂不可用，按通用 markdown 回答。）'
    )
  }
  const parts: string[] = []
  // 文档信息（front-matter 元数据）：读者立场的领域锚点——「Follower」配上
  // book=大数据技术原理与应用，才不会当英文单词查词典。放选区之前。
  const meta = payload.docMeta
  if (meta && typeof meta === 'object') {
    const metaLines: string[] = []
    if (meta.book) metaLines.push(`- 书名：${meta.book}`)
    if (meta.title) metaLines.push(`- 标题：${meta.title}`)
    if (meta.subtitle) metaLines.push(`- 副标题：${meta.subtitle}`)
    if (meta.keywords) metaLines.push(`- 关键词：${meta.keywords}`)
    if (metaLines.length) {
      parts.push('## 文档信息（选区所在文档的 front-matter，理解选区领域时优先参考）', '', ...metaLines, '')
    }
  }
  if (payload.selection) {
    if (intent === 'rewrite') {
      parts.push('## 选区（markdown 源码）', '', '```markdown', payload.selection, '```', '')
    } else {
      parts.push('## 选区（文档正文原文）', '', '```', payload.selection, '```', '')
    }
  }
  if (payload.text) parts.push(payload.text)
  else if (payload.selection) parts.push(instruction)
  const history = (payload.history || []).slice(-12).map(item => ({
    role: item.role === 'assistant' ? 'assistant' as const : 'user' as const,
    content: String(item.content ?? '').slice(0, 8000)
  }))
  return [
    { role: 'system', content: system.join('\n') },
    ...history,
    { role: 'user', content: parts.join('\n').slice(0, 20000) }
  ]
}

/* ------------------------------------------------------------------ *
 * 查词（v2 词典版）：严格 JSON 结构化输出，与流式问答完全分开
 * ------------------------------------------------------------------ */

/** 查词 system 指令：字段少、约束硬，让「一条输入 → 一条词条」可校验。 */
export const LOOKUP_JSON_HINT = [
  '你是英汉词典编纂助手。为输入的每个英文词生成一条标准词典词条。',
  '严格只输出 JSON 数组，不要 markdown 围栏、编号、解释或额外文字。',
  '数组每项固定为 {"word":"...","phonetic":"/.../","pos":"n. / v.","senses":[{"def":"中文释义","example":"English example sentence"}]}',
  `word 必须是输入词的标准英文形式（小写、保留短语中的空格）；phonetic 是国际音标并带斜杠，不确定时填空串；pos 是词性缩写，多个用 " / " 分隔。`,
  `senses 最多 ${SENSES_LIMIT} 项：def 为中文释义，example 为体现该义项的完整英文例句，不要把例句翻译成中文。`,
  '按输入顺序输出，一项不多一项不少；不要添加未输入的词。',
  '输出必须是合法 JSON，双引号转义正确。'
].join('\n')

export const buildLookupMessages = (
  words: string[],
  docMeta?: AiDocMeta
): Array<{ role: 'system' | 'user'; content: string }> => {
  const parts: string[] = []
  if (docMeta && typeof docMeta === 'object') {
    const metaLines: string[] = []
    if (docMeta.book) metaLines.push(`- 书名：${docMeta.book}`)
    if (docMeta.title) metaLines.push(`- 标题：${docMeta.title}`)
    if (docMeta.keywords) metaLines.push(`- 关键词：${docMeta.keywords}`)
    if (metaLines.length) {
      parts.push('## 文档信息（多义词取义时优先参考）', '', ...metaLines, '')
    }
  }
  parts.push('## 待查英文词', JSON.stringify(words.slice(0, CANDIDATE_LIMIT)))
  return [
    { role: 'system', content: LOOKUP_JSON_HINT },
    { role: 'user', content: parts.join('\n') }
  ]
}

const asLookupText = (value: unknown, limit: number): string =>
  typeof value === 'string' ? value.trim().slice(0, limit) : ''

/** 把模型常见的围栏、前后缀、尾逗号修掉后再 JSON.parse。 */
const parseLooseJson = (raw: string): unknown => {
  const text = String(raw ?? '').trim()
    .replace(/^```(?:json)?\s*/i, '').replace(/\s*```$/, '')
    .replace(/^[^{[]+/, '').replace(/[}\]][^{}[\]]+$/, '')
  try {
    return JSON.parse(text)
  } catch { /* 落到尾逗号修复 */ }
  try {
    return JSON.parse(text.replace(/,\s*([}\]])/g, '$1'))
  } catch {
    return null
  }
}

/**
 * 校验并对齐输入顺序：模型漏词时记入 missing，多个结果只认第一次命中，
 * 避免同义词反复出现把生词本灌满。任一条没有有效中文义项即视为未生成。
 */
export const parseLookupResponse = (
  raw: string,
  requestedWords: string[]
): { entries: DictionaryDefinition[]; missing: string[] } => {
  const parsed = parseLooseJson(raw)
  const rows: unknown[] = Array.isArray(parsed)
    ? parsed
    : parsed && typeof parsed === 'object'
      ? (() => {
        const obj = parsed as Record<string, unknown>
        for (const key of ['entries', 'results', 'words']) {
          if (Array.isArray(obj[key])) return obj[key]
        }
        return Object.values(obj).filter(item => item && typeof item === 'object')
      })()
      : []
  const keyOf = (word: string): string => word.trim().toLowerCase()
  const used = new Set<number>()
  const seen = new Set<string>()
  const entries: DictionaryDefinition[] = []
  const missing: string[] = []
  for (const requested of requestedWords) {
    const key = keyOf(requested)
    if (!key || seen.has(key)) continue
    seen.add(key)
    let index = rows.findIndex((row, i) =>
      !used.has(i) && row && typeof row === 'object' &&
      keyOf(asLookupText((row as Record<string, unknown>).word, WORD_LIMIT)) === key)
    if (index < 0) {
      // 模型偶尔把词格式化为大写/带序号，退一步做包含匹配。
      index = rows.findIndex((row, i) => {
        if (used.has(i) || !row || typeof row !== 'object') return false
        const candidate = keyOf(asLookupText((row as Record<string, unknown>).word, WORD_LIMIT))
        return Boolean(candidate) && (candidate.includes(key) || key.includes(candidate))
      })
    }
    if (index < 0) { missing.push(requested); continue }
    used.add(index)
    const row = rows[index] as Record<string, unknown>
    const senses: DictionarySense[] = Array.isArray(row.senses)
      ? row.senses.slice(0, SENSES_LIMIT).map(item => {
        const sense = item && typeof item === 'object' ? item as Record<string, unknown> : {}
        return {
          def: asLookupText(sense.def, DEF_LIMIT),
          example: asLookupText(sense.example, EXAMPLE_LIMIT)
        }
      }).filter(sense => Boolean(sense.def))
      : []
    if (!senses.length) { missing.push(requested); continue }
    entries.push({
      word: requested.trim().slice(0, WORD_LIMIT),
      phonetic: asLookupText(row.phonetic, PHONETIC_LIMIT),
      pos: asLookupText(row.pos, POS_LIMIT),
      senses
    })
  }
  return { entries, missing }
}

/** 非流式补全（查词专用）：byok 走 OpenAI-compatible，文枢轨复用 SSE 累加。 */
const completeLookupText = async(
  provider: AiProviderConfig,
  apiKey: string,
  messages: ReturnType<typeof buildLookupMessages>
): Promise<string> => {
  const mode = provider.mode || 'byok'
  if (mode === 'wenshu') {
    if (!isLoggedIn()) throw new Error('未登录文枢，请先登录后再使用。')
    let raw = ''
    const controller = new AbortController()
    const timer = setTimeout(() => controller.abort(), 90_000)
    try {
      await streamWenshuChat(messages, controller.signal, text => { raw += text }, () => {})
    } finally {
      clearTimeout(timer)
    }
    if (!raw.trim()) throw new Error('文枢未返回词条内容。')
    return raw
  }
  const res = await fetch(chatCompletionsUrl(provider.baseURL), {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      ...(apiKey ? { Authorization: `Bearer ${apiKey}` } : {})
    },
    body: JSON.stringify({
      model: provider.model, messages, stream: false, max_tokens: 3000
    }),
    signal: AbortSignal.timeout(90_000)
  })
  if (!res.ok) {
    const detail = await res.text().catch(() => '')
    throw new Error(`HTTP ${res.status}: ${detail.slice(0, 500)}`)
  }
  const payload = await res.json() as {
    choices?: Array<{ message?: { content?: string } }>
  }
  const text = payload.choices?.[0]?.message?.content
  if (!text) throw new Error('AI 返回内容为空。')
  return text
}

/** OpenAI-compatible SSE 逐帧读：按行取 `data:`，忽略非 JSON 的心跳帧。 */
const streamChat = async(
  provider: AiProviderConfig,
  apiKey: string,
  messages: ReturnType<typeof buildAskMessages>,
  signal: AbortSignal,
  onDelta: (text: string) => void
): Promise<void> => {
  const res = await fetch(chatCompletionsUrl(provider.baseURL), {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      ...(apiKey ? { Authorization: `Bearer ${apiKey}` } : {})
    },
    body: JSON.stringify({ model: provider.model, messages, stream: true }),
    signal
  })
  if (!res.ok) {
    const detail = await res.text().catch(() => '')
    throw new Error(`HTTP ${res.status}: ${detail.slice(0, 500)}`)
  }
  if (!res.body) throw new Error('Empty response stream.')
  const reader = res.body.getReader()
  const decoder = new TextDecoder('utf-8')
  let buffer = ''
  while (true) {
    const { value, done } = await reader.read()
    if (done) break
    buffer += decoder.decode(value, { stream: true })
    const lines = buffer.split('\n')
    buffer = lines.pop() || ''
    for (const line of lines) {
      const trimmed = line.trim()
      if (!trimmed.startsWith('data:')) continue
      const data = trimmed.slice(5).trim()
      if (!data || data === '[DONE]') continue
      try {
        const payload = JSON.parse(data) as { choices?: Array<{ delta?: { content?: string } }> }
        const text = payload.choices?.[0]?.delta?.content
        if (text) onDelta(text)
      } catch {
        log.debug('ai.stream: skip non-json frame')
      }
    }
  }
}

/**
 * 文枢供给轨（P1）：经登录态调 /admin-api/ai-chat/chat，读 SSE 逐帧。
 * token 只活在 main 的 auth 单例，renderer 全程不接触；服务端固定模型与关思考。
 *
 * 文枢帧：event: ack | delta | done | error，data 为 JSON。
 * 兼容裸 data（无 event 行）的 OpenAI 兼容格式，按 choices[0].delta.content 取文本。
 */
const streamWenshuChat = async(
  messages: ReturnType<typeof buildAskMessages>,
  signal: AbortSignal,
  onDelta: (text: string) => void,
  onDone: (quota?: AiQuotaInfo) => void
): Promise<void> => {
  if (!isLoggedIn()) throw new Error('未登录文枢，请先登录后再使用。')
  const auth = getAuthManager()
  const token = auth.getAccessToken()
  if (!token) throw new Error('登录态已失效，请重新登录文枢。')
  const base = auth.getBaseUrl().replace(/\/+$/, '')
  const url = `${base}/admin-api/ai-chat/chat`

  const res = await fetch(url, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${token}`,
      'tenant-id': String(auth.getState().tenantId ?? 1)
    },
    body: JSON.stringify({ requestId: crypto.randomUUID(), messages }),
    signal
  })
  if (!res.ok) {
    const detail = await res.text().catch(() => '')
    if (res.status === 401) throw new Error('登录态已失效，请重新登录文枢。')
    throw new Error(`文枢返回 HTTP ${res.status}: ${detail.slice(0, 300)}`)
  }
  if (!res.body) throw new Error('文枢响应流为空。')

  const reader = res.body.getReader()
  const decoder = new TextDecoder('utf-8')
  let buffer = ''
  let eventName = ''
  while (true) {
    const { value, done } = await reader.read()
    if (done) break
    buffer += decoder.decode(value, { stream: true })
    const lines = buffer.split('\n')
    buffer = lines.pop() || ''
    for (const raw of lines) {
      const line = raw.trim()
      if (line.startsWith('event:')) {
        eventName = line.slice(6).trim()
        continue
      }
      if (!line.startsWith('data:')) continue
      const data = line.slice(5).trim()
      if (!data || data === '[DONE]') continue
      let payload: {
        text?: string; quota?: AiQuotaInfo; message?: string
        choices?: Array<{ delta?: { content?: string } }>
      } | null = null
      try {
        payload = JSON.parse(data)
      } catch {
        log.debug('ai.wenshu: skip non-json frame')
      }
      if (payload) {
        if (eventName === 'delta' || (!eventName && payload.choices)) {
          const text = payload.text ?? payload.choices?.[0]?.delta?.content
          if (text) onDelta(text)
        } else if (eventName === 'done') {
          onDone(payload.quota)
        } else if (eventName === 'error') {
          throw new Error(payload.message || '文枢 AI 服务返回错误')
        }
      }
      eventName = ''
    }
  }
}

const testProvider = async(): Promise<AiProviderResult> => {
  const provider = readProvider()
  if (!provider.enabled) return { ok: false, message: 'In-app AI chat is disabled.' }
  const apiKey = await getApiKey()
  if (!apiKey) return { ok: false, message: 'API key is not configured.', hasKey: false }
  try {
    const res = await fetch(chatCompletionsUrl(provider.baseURL), {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${apiKey}` },
      body: JSON.stringify({ model: provider.model, messages: [{ role: 'user', content: 'ping' }], stream: false, max_tokens: 4 }),
      signal: AbortSignal.timeout(15000)
    })
    if (!res.ok) return { ok: false, message: `HTTP ${res.status}`, hasKey: true }
    return { ok: true, message: 'Connection OK.', hasKey: true }
  } catch (err) {
    return { ok: false, message: String(err instanceof Error ? err.message : err), hasKey: true }
  }
}

export const registerAiHandlers = (): void => {
  ipcMain.handle('mt::ai::detect-agents', (e) => {
    if (isTeachingWindow(e)) return []
    return detectAgents()
  })

  ipcMain.handle('mt::ai::write-task', async(e, payload: AiWriteTaskPayload) => {
    if (isTeachingWindow(e)) {
      return { ok: false, message: 'Not available in teaching window.' }
    }
    if (payload.ensureSpec !== false) await ensureSpecForAi(payload.dir)
    return writeTaskFile(payload)
  })

  ipcMain.handle('mt::ai::generate-spec', (e, dir: string, upgrade?: boolean) => {
    if (isTeachingWindow(e)) {
      return {
        ok: false,
        root: '',
        written: [],
        skipped: [],
        duplicates: [],
        specVersion: SPEC_TEMPLATE_VERSION,
        outdated: false,
        message: 'Not available in teaching window.'
      }
    }
    return generateSpecFiles(dir, upgrade === true)
  })

  ipcMain.handle('mt::ai::launch-external', async(
    e,
    agentId: string,
    requestedDir: string,
    ensureSpec = true
  ): Promise<AiLaunchResult> => {
    if (isTeachingWindow(e)) {
      return { ok: false, message: 'Not available in teaching window.' }
    }
    const agent = readAgents().find(a => a.id === agentId)
    if (!agent || !agent.enabled) {
      return { ok: false, message: `Agent not configured: ${agentId}` }
    }
    const detection = detectOne(agent)
    if (!detection.command || !detection.available) {
      return { ok: false, message: `Agent executable not found: ${agent.label || agent.id}` }
    }

    // 工作目录由 renderer 传入，main 再向上归到唯一工程根；
    // 无项目时退回 home。
    const cwd = requestedDir && isDirectory(requestedDir)
      ? resolveRootForAi(requestedDir)
      : app.getPath('home')
    if (ensureSpec) await ensureSpecForAi(cwd)
    const args = (agent.args.length ? agent.args : ['{dir}']).map(a =>
      a === '{dir}' ? cwd : a
    )

    // ZCode 已运行时第 2 实例的 --open-workspace argv 路由无反应（用户实测
    // 「完全没反应」）；改走 OS 协议深链，交给运行实例打开目录并置前。
    // 深链未注册 / 被拒时回退原 spawn，冷启动路径保持不变。
    const known = KNOWN_DESKTOP_APPS[agentId]
    const deepLink = known && isAgentProcessRunning(known.exe)
      ? WORKSPACE_DEEP_LINK[agentId]?.(cwd)
      : undefined
    if (deepLink) {
      try {
        // Electron 的 openExternal 返回 void：失败以异常抛出，成功即视为已交给运行实例。
        await shell.openExternal(deepLink)
        return { ok: true }
      } catch (err) {
        log.error('ai.launch deep link failed, falling back to spawn:', err)
      }
    }

    try {
      const child = spawn(detection.command, args, {
        cwd,
        detached: true,
        stdio: 'ignore',
        windowsHide: false
      })
      child.on('error', (err: ExecException) => log.error('ai.launch failed:', err))
      child.unref()
      return { ok: true }
    } catch (err) {
      log.error('ai.launch failed:', err)
      return { ok: false, message: String(err instanceof Error ? err.message : err) }
    }
  })

  // —— 简单轨 v0.5：站内问答（§4.5）——
  ipcMain.handle('mt::ai::capabilities', (e): AiCapabilities => {
    if (isTeachingWindow(e)) return { chatAvailable: false, wenshuAvailable: false }
    const provider = readProvider()
    return {
      chatAvailable: !isTeachingWindow(e),
      // 文枢轨：已登录即可用（额度是否够由服务端在 ask 时判定并回错误帧）
      wenshuAvailable: provider.mode === 'wenshu' && isLoggedIn()
    }
  })

  ipcMain.handle('mt::ai::get-provider', (e) => {
    if (isTeachingWindow(e)) return { ...DEFAULT_AI_PROVIDER, enabled: false }
    return readProvider()
  })

  ipcMain.handle('mt::ai::set-api-key', async(e, key: string): Promise<AiProviderResult> => {
    if (isTeachingWindow(e)) return { ok: false, message: 'Not available in teaching window.' }
    const value = typeof key === 'string' ? key.trim() : ''
    if (!value) return { ok: false, message: 'API key is empty.', hasKey: false }
    return setApiKey(value)
  })

  ipcMain.handle('mt::ai::has-api-key', async(e): Promise<AiProviderResult> => {
    if (isTeachingWindow(e)) return { ok: false, hasKey: false }
    return { ok: true, hasKey: Boolean(await getApiKey()) }
  })

  ipcMain.handle('mt::ai::test-provider', async(e): Promise<AiProviderResult> => {
    if (isTeachingWindow(e)) return { ok: false, message: 'Not available in teaching window.' }
    return testProvider()
  })

  ipcMain.handle('mt::ai::ask', async(e, payload: AiAskPayload): Promise<AiAskResult> => {
    if (isTeachingWindow(e)) {
      return { ok: false, message: 'Not available in teaching window.' }
    }
    const provider = readProvider()
    if (!provider.enabled) return { ok: false, message: 'In-app AI chat is disabled.' }
    if (!payload || typeof payload !== 'object') return { ok: false, message: 'Invalid payload.' }
    // 文枢供给轨：不读本机 key，改用文枢登录态；BYOK 轨才要求 key（P1）
    const mode = provider.mode || 'byok'
    const apiKey = mode === 'wenshu' ? '' : await getApiKey()
    if (mode === 'byok' && !apiKey) return { ok: false, message: 'API key is not configured.' }

    const requestId = crypto.randomUUID()
    const controller = new AbortController()
    askControllers.set(requestId, controller)
    const sender = e.sender
    const sendChunk = (chunk: AiAskChunk): void => {
      if (!sender.isDestroyed()) sender.send('mt::ai::ask-chunk', chunk)
    }
    // 窗口关闭时清掉控制器，避免泄漏；正常结束也会 delete。
    const onDestroyed = (): void => {
      controller.abort()
      askControllers.delete(requestId)
    }
    sender.once('destroyed', onDestroyed)

    // invoke 立即返回 requestId，实际回答走 ask-chunk 逐帧推送。
    void (async() => {
      try {
        const messages = buildAskMessages(payload, buildSpecTemplate())
        if (mode === 'wenshu') {
          let doneSent = false
          await streamWenshuChat(messages, controller.signal,
            text => sendChunk({ requestId, text, done: false }),
            quota => { doneSent = true; sendChunk({ requestId, text: '', done: true, quota }) }
          )
          // 上游没给 done 帧（如老版本服务）时补发，保证会话不卡在 streaming
          if (!doneSent && !controller.signal.aborted) sendChunk({ requestId, text: '', done: true })
        } else {
          await streamChat(provider, apiKey, messages, controller.signal, text => {
            sendChunk({ requestId, text, done: false })
          })
          sendChunk({ requestId, text: '', done: true })
        }
      } catch (err) {
        if (!controller.signal.aborted) {
          const message = err instanceof Error ? err.message : String(err)
          log.error('ai.ask failed:', err)
          sendChunk({ requestId, text: `[AI error] ${message}`, done: true })
        }
      } finally {
        askControllers.delete(requestId)
        sender.removeListener('destroyed', onDestroyed)
      }
    })()

    return { ok: true, requestId }
  })

  /** 查询文枢额度（wenshu 模式用；未登录或 byok 模式返回 null） */
  ipcMain.handle('mt::ai::quota', async(e): Promise<AiQuotaInfo | null> => {
    if (isTeachingWindow(e)) return null
    if (readProvider().mode !== 'wenshu' || !isLoggedIn()) return null
    try {
      const auth = getAuthManager()
      const token = auth.getAccessToken()
      if (!token) return null
      const res = await fetch(`${auth.getBaseUrl().replace(/\/+$/, '')}/admin-api/ai-chat/quota`, {
        headers: {
          Authorization: `Bearer ${token}`,
          'tenant-id': String(auth.getState().tenantId ?? 1)
        },
        signal: AbortSignal.timeout(10000)
      })
      if (!res.ok) return null
      // 文枢接口统一 CommonResult 包装：{ code, data, msg }
      const wrapped = await res.json() as { code?: number; data?: AiQuotaInfo }
      return wrapped && wrapped.code === 0 && wrapped.data ? wrapped.data : null
    } catch (err) {
      log.debug('ai.quota failed:', err)
      return null
    }
  })

  ipcMain.handle('mt::ai::ask-cancel', (e, requestId: string): AiAskResult => {
    if (isTeachingWindow(e)) return { ok: false, message: 'Not available in teaching window.' }
    const controller = askControllers.get(String(requestId || ''))
    if (!controller) return { ok: false, message: 'Request not found or already finished.' }
    controller.abort()
    askControllers.delete(String(requestId))
    return { ok: true }
  })

  /** 查词：一次批量查多个英文词，严格 JSON 输出；不落会话、不推流。 */
  ipcMain.handle('mt::ai::lookup', async(e, payload: AiLookupPayload): Promise<AiLookupResult> => {
    const empty = (message: string, missing?: string[]): AiLookupResult =>
      ({ ok: false, entries: [], missing, message })
    if (isTeachingWindow(e)) return empty('Not available in teaching window.')
    const words = (Array.isArray(payload?.words) ? payload.words : [])
      .map(word => asLookupText(word, WORD_LIMIT))
      .filter(Boolean)
      .slice(0, CANDIDATE_LIMIT)
    if (!words.length) return empty('No English words to look up.')
    const provider = readProvider()
    if (!provider.enabled) return empty('In-app AI chat is disabled.')
    const mode = provider.mode || 'byok'
    const apiKey = mode === 'wenshu' ? '' : await getApiKey()
    if (mode === 'byok' && !apiKey) return empty('API key is not configured.')
    try {
      const messages = buildLookupMessages(words, payload.docMeta)
      const raw = await completeLookupText(provider, apiKey, messages)
      const { entries, missing } = parseLookupResponse(raw, words)
      if (!entries.length) return empty('AI 未返回可解析的词典词条。', missing)
      return {
        ok: true,
        entries,
        missing,
        message: missing.length ? `以下词未生成词条：${missing.join('、')}` : undefined
      }
    } catch (err) {
      log.error('ai.lookup failed:', err)
      return empty(err instanceof Error ? err.message : String(err))
    }
  })
}
