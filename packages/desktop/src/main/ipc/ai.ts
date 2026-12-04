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
import type {
  ExternalAgent,
  ExternalAgentDetection,
  AiLaunchResult,
  AiWriteTaskPayload,
  AiWriteTaskResult,
  AiSpecResult,
  AiTaskIntent
} from '@shared/types/ai'

export const DEFAULT_AGENTS: ExternalAgent[] = [
  // ZCode 桌面版认 --open-workspace <dir>（源码 desktopDeepLinkUrl.ts），
  // 裸位置参数会被当成「打开文件」而非「切换工作区」（v0.3 修复）。
  { id: 'zcode', label: 'ZCode', command: '', args: ['--open-workspace', '{dir}'], enabled: true },
  { id: 'dsh', label: 'DeepSeek Harness', command: '', args: ['{dir}'], enabled: true },
  { id: 'codebuddy', label: 'CodeBuddy CN', command: '', args: ['{dir}'], enabled: true }
]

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

/** 规范模板版本；文览版本对应特性集，AI 侧可读，升级时可检测覆盖。 */
const SPEC_TEMPLATE_VERSION = '1.0'

/** 意图 → 写进任务文件的指令正文（§4.1 表格）。 */
const INTENT_INSTRUCTIONS: Record<AiTaskIntent, string> = {
  ask: '解释并回答所选内容；若涉及文览语法，按 AGENTS.md 的规范说明。',
  rewrite: '按 AGENTS.md 的文览写作规范改写所选段落，保持原意，输出可直接替换的 markdown。',
  explain: '面向学生的口径解释所选内容：先给结论，再分步说明，术语首次出现给出定义。',
  custom: ''
}

/**
 * 文览写作规范模板（§4.3 内容清单）。外部 AI 读 AGENTS.md / CLAUDE.md，
 * 右栏（P3）把同一份内容塞进 system prompt——文览特性只维护这一份。
 */
export const buildSpecTemplate = (): string => `# 文览（Wenlan）写作规范（模板 v${SPEC_TEMPLATE_VERSION}）

> 本文件由文览编辑器生成，供 AI 工具在工作目录中读取。
> 遵循本规范写出的 markdown 才能被文览正确渲染与判分。

## 1. 文览是什么

文览是 markdown 编辑器 / 阅读器，同时是教学客户端。编辑器有六种视图：
文（源码）/ 栏（分栏）/ 页（分页）/ 览（沉浸阅读）/ 映（全屏演示），
写出的 markdown 在这六视图下都要能正确显示。

## 2. 扩展 fence 语法

文览识别以下 fence，普通 markdown 工具不认识它们——不懂就别写，写了要用对：

- \`run\` 块：可执行代码块，渲染出「运行」按钮（实验手册让学生跑代码）；
- \`todo\` 区：实验手册中**唯一允许学生作答**的区域，其余正文锁区；
- \`quiz\` 块：题目块（客观题优先）。

## 3. 课程 frontmatter

讲义 / 实验手册头部可带 \`course\`、\`chapter\` 等字段，发布链路按这些字段归类。
新增字段前先确认发布链路是否认识。

## 4. 目录契约

课程根目录结构固定：

- \`doc/\`：讲义与实验手册（md + img + assets）；
- \`code/\`：实验工程（如 Maven 项目）。

\`doc/\` 中的 md 引用 \`../code\` 定位实验工程——不要把工程塞进 \`doc/\`。

## 5. 写作红线

- **实验手册正文不得含答案**，答案只能出现在运行时（\`run\` 块执行结果）或
  \`todo\` 区由学生填写；
- 讲义可写、可还原到服务器最新版本；
- 判分只认**执行事实**（教师 trace 定序 + 学生本地运行记录），
  生成再漂亮的文本也不构成判分依据；
- 不要试图在 markdown 里藏答案或绕过判分——做不到，也没意义。

## 6. 任务文件

每次接到任务先读 \`.wenlan/ai-task.md\`：里面写明意图、选区原文、来源文档。
该文件是覆盖写的单发任务，不含历史。用户未读任务文件时可直接看剪贴板里的选区。
`

/** 覆盖写任务文件（单发，不留历史）；.wenlan/ 建在工作目录内。 */
const writeTaskFile = (payload: AiWriteTaskPayload): AiWriteTaskResult => {
  const dir = payload.dir
  if (!dir || !fs.existsSync(dir) || !fs.statSync(dir).isDirectory()) {
    return { ok: false, message: 'Invalid workspace directory.' }
  }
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

/** 生成规范文件：AGENTS.md + CLAUDE.md 两份，内容相同（§4.3）。 */
const generateSpecFiles = (dir: string): AiSpecResult => {
  if (!dir || !fs.existsSync(dir) || !fs.statSync(dir).isDirectory()) {
    return { ok: false, written: [], skipped: [], message: 'Invalid workspace directory.' }
  }
  const template = buildSpecTemplate()
  const written: string[] = []
  const skipped: string[] = []
  try {
    for (const name of ['AGENTS.md', 'CLAUDE.md']) {
      const target = path.join(dir, name)
      if (fs.existsSync(target)) {
        skipped.push(target)
        continue
      }
      fs.writeFileSync(target, template, 'utf8')
      written.push(target)
    }
    return { ok: true, written, skipped }
  } catch (err) {
    log.error('ai.generateSpec failed:', err)
    return { ok: false, written, skipped, message: String(err instanceof Error ? err.message : err) }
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
      return { ok: false, written: [], skipped: [], message: 'Not available in teaching window.' }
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

    // 工作目录由 renderer 传入（project store 的 rootDirectory），main 只校验——
    // 不猜窗口内部属性；无项目时退回 home。
    const cwd = requestedDir && fs.existsSync(requestedDir) && fs.statSync(requestedDir).isDirectory()
      ? requestedDir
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
