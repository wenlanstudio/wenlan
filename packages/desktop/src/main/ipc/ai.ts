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
import fs from 'fs'
import path from 'path'
import { app, BrowserWindow, ipcMain, type IpcMainInvokeEvent } from 'electron'
import log from 'electron-log'

import { WindowType } from '../windows/base'
import { samplesFile } from '../samples'
import {
  DEFAULT_AGENTS,
  type ExternalAgent,
  type ExternalAgentDetection,
  type AiLaunchResult,
  type AiWriteTaskPayload,
  type AiWriteTaskResult,
  type AiSpecResult,
  type AiTaskIntent
} from '@shared/types/ai'

// 兼容既有单测/调用方从 IPC 模块取默认列表；唯一真源在 @shared/types/ai。
export { DEFAULT_AGENTS }

// 固定安装目录名 → exe 名（v0.2.1 实测命中：DeepSeek Harness / CodeBuddy CN）
const KNOWN_DESKTOP_APPS: Record<string, { dir: string; exe: string }> = {
  zcode: { dir: 'ZCode', exe: 'ZCode.exe' },
  dsh: { dir: 'DeepSeek Harness', exe: 'DeepSeek Harness.exe' },
  codebuddy: { dir: 'CodeBuddy CN', exe: 'CodeBuddy CN.exe' }
}

const PATH_FALLBACK: Record<string, string> = {
  codebuddy: 'codebuddy'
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

const fileExists = (p: string): boolean => {
  try {
    return fs.statSync(p).isFile()
  } catch {
    return false
  }
}

/** 工程根标记：只有命令面板生成规范文件时写入，子目录不重复造规则。 */
const PROJECT_MARKER = path.join('.wenlan', 'project.json')

const hasProjectMarker = (dir: string): boolean =>
  fileExists(path.join(dir, PROJECT_MARKER))

const isDirectory = (dir: string): boolean => {
  try {
    return fs.existsSync(dir) && fs.statSync(dir).isDirectory()
  } catch {
    return false
  }
}

/**
 * 从任意文档/子目录向上归到唯一工程根。
 * `.wenlan/project.json` 优先；兼容旧目录里已存在的 AGENTS/CLAUDE；
 * 都没有时以传入目录为根。工程根标记命中时，子目录旧规则仍会被提示。
 */
export const resolveProjectRoot = (requestedDir: string): string => {
  const start = path.resolve(requestedDir || '')
  if (!start || !isDirectory(start)) return start

  let markerRoot = ''
  let specRoot = ''
  let current = start
  while (true) {
    if (hasProjectMarker(current)) {
      markerRoot = current
      break
    }
    if (!specRoot && (
      fileExists(path.join(current, 'AGENTS.md')) ||
      fileExists(path.join(current, 'CLAUDE.md'))
    )) {
      specRoot = current
    }
    const parent = path.dirname(current)
    if (parent === current) break
    current = parent
  }
  return markerRoot || specRoot || start
}

/** 写工程根标记；已存在则保留用户内容。 */
const writeProjectMarker = (root: string): void => {
  const marker = path.join(root, PROJECT_MARKER)
  if (fileExists(marker)) return
  fs.mkdirSync(path.dirname(marker), { recursive: true })
  fs.writeFileSync(marker, JSON.stringify({ version: 1, kind: 'wenlan-project' }, null, 2) + '\n', 'utf8')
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

const detectOne = (agent: ExternalAgent): ExternalAgentDetection => {
  // 1) 用户手填：最高优先级，不探测
  if (agent.command && fileExists(agent.command)) {
    return { id: agent.id, command: agent.command, available: true, source: 'configured' }
  }
  const known = KNOWN_DESKTOP_APPS[agent.id]
  // 2) 固定安装目录（%LOCALAPPDATA%\Programs\<dir>\<exe>）
  if (known && process.platform === 'win32') {
    const localPrograms = process.env.LOCALAPPDATA
      ? path.join(process.env.LOCALAPPDATA, 'Programs')
      : ''
    if (localPrograms) {
      const exe = path.join(localPrograms, known.dir, known.exe)
      if (fileExists(exe)) {
        return { id: agent.id, command: exe, available: true, source: 'install-dir' }
      }
    }
    // 3) 注册表卸载项（InstallLocation + DisplayName 命中）
    try {
      const script = [
        '$roots = @("HKCU:\\Software\\Microsoft\\Windows\\CurrentVersion\\Uninstall\\*",',
        '          "HKLM:\\Software\\Microsoft\\Windows\\CurrentVersion\\Uninstall\\*",',
        '          "HKLM:\\Software\\WOW6432Node\\Microsoft\\Windows\\CurrentVersion\\Uninstall\\*")',
        'foreach ($r in $roots) {',
        '  Get-ItemProperty $r -ErrorAction SilentlyContinue | ForEach-Object {',
        `    if ($_.DisplayName -like "*${known.dir}*" -and $_.InstallLocation) {`,
        '      Write-Output $_.InstallLocation',
        '    }',
        '  }',
        '}'
      ].join('\n')
      const out = execFileSync(
        'powershell.exe',
        ['-NoProfile', '-NonInteractive', '-Command', script],
        { stdio: 'pipe', timeout: 5000, windowsHide: true }
      ).toString().split(/\r?\n/).map(s => s.trim()).filter(Boolean)
      for (const root of out) {
        const exe = path.join(root, known.exe)
        if (fileExists(exe)) {
          return { id: agent.id, command: exe, available: true, source: 'registry' }
        }
      }
    } catch (err) {
      log.debug('ai.detect: registry probe failed', err)
    }
  }
  // 4) PATH 兜底（codebuddy CLI）
  const fallback = PATH_FALLBACK[agent.id]
  if (fallback && probeCommand(fallback)) {
    return { id: agent.id, command: fallback, available: true, source: 'path' }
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
  custom: ''
}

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

/** 覆盖写任务文件（单发，不留历史）；.wenlan/ 建在工作目录内。 */
const writeTaskFile = (payload: AiWriteTaskPayload): AiWriteTaskResult => {
  const requestedDir = payload.dir
  if (!requestedDir || !isDirectory(requestedDir)) {
    return { ok: false, message: 'Invalid workspace directory.' }
  }
  const dir = resolveProjectRoot(requestedDir)
  const wenlanDir = path.join(dir, '.wenlan')
  const taskPath = path.join(wenlanDir, 'ai-task.md')
  const instruction = payload.intent === 'custom'
    ? (payload.customText || '（用户未填写自定义意图）')
    : INTENT_INSTRUCTIONS[payload.intent]
  const now = new Date()
  const content = [
    '---',
    `task-id: ${now.getTime()}`,
    `created: ${now.toISOString()}`,
    `intent: ${payload.intent}`,
    `source: ${payload.source || ''}`,
    'anchor: ',
    'spec: AGENTS.md',
    '---',
    '',
    '## 选区',
    '',
    '```markdown',
    payload.selection || '',
    '```',
    '',
    '## 任务',
    '',
    instruction,
    ''
  ].join('\n')
  try {
    fs.mkdirSync(wenlanDir, { recursive: true })
    fs.writeFileSync(taskPath, content, 'utf8')
    return { ok: true, path: taskPath }
  } catch (err) {
    log.error('ai.writeTask failed:', err)
    return { ok: false, message: String(err instanceof Error ? err.message : err) }
  }
}

/** 生成规范文件：工程根唯一一份 AGENTS.md + CLAUDE.md，内容相同（§4.3）。 */
const generateSpecFiles = (requestedDir: string): AiSpecResult => {
  if (!requestedDir || !isDirectory(requestedDir)) {
    return { ok: false, root: '', written: [], skipped: [], duplicates: [], message: 'Invalid workspace directory.' }
  }
  const root = resolveProjectRoot(requestedDir)
  const template = buildSpecTemplate()
  if (!template) {
    return {
      ok: false,
      root,
      written: [],
      skipped: [],
      duplicates: [],
      message: `规范源缺失：${samplesFile('AUTHORING-SPEC.md')}\n请重新安装文览。`
    }
  }
  const written: string[] = []
  const skipped: string[] = []
  let duplicates: string[] = []
  try {
    writeProjectMarker(root)
    for (const name of ['AGENTS.md', 'CLAUDE.md']) {
      const target = path.join(root, name)
      if (fs.existsSync(target)) {
        skipped.push(target)
        continue
      }
      fs.writeFileSync(target, template, 'utf8')
      written.push(target)
    }
    duplicates = findNestedSpecFiles(root)
    return { ok: true, root, written, skipped, duplicates }
  } catch (err) {
    log.error('ai.generateSpec failed:', err)
    return {
      ok: false,
      root,
      written,
      skipped,
      duplicates,
      message: String(err instanceof Error ? err.message : err)
    }
  }
}

const isTeachingWindow = (e: IpcMainInvokeEvent): boolean => {
  const win = BrowserWindow.fromWebContents(e.sender)
  return Boolean(win && (win as unknown as { type?: string }).type === WindowType.TEACHING)
}

export const registerAiHandlers = (): void => {
  ipcMain.handle('mt::ai::detect-agents', (e) => {
    if (isTeachingWindow(e)) return []
    return detectAgents()
  })

  ipcMain.handle('mt::ai::write-task', (e, payload: AiWriteTaskPayload) => {
    if (isTeachingWindow(e)) {
      return { ok: false, message: 'Not available in teaching window.' }
    }
    return writeTaskFile(payload)
  })

  ipcMain.handle('mt::ai::generate-spec', (e, dir: string) => {
    if (isTeachingWindow(e)) {
      return {
        ok: false,
        root: '',
        written: [],
        skipped: [],
        duplicates: [],
        message: 'Not available in teaching window.'
      }
    }
    return generateSpecFiles(dir)
  })

  ipcMain.handle('mt::ai::launch-external', async(
    e,
    agentId: string,
    requestedDir: string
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
      ? resolveProjectRoot(requestedDir)
      : app.getPath('home')
    const args = (agent.args.length ? agent.args : ['{dir}']).map(a =>
      a === '{dir}' ? cwd : a
    )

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
}
