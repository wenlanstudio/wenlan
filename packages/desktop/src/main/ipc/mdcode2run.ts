/**
 * mdcode2run 引擎的 IPC 面（渲染进程全沙箱，起不了子进程——引擎由 main 托管）。
 *
 * invoke（renderer → main）：
 *   mt::mdcode2run::parse         { docPath, md } → 块/章/front-matter 视图（建 UI 用）
 *   mt::mdcode2run::run           { docPath, md, line, replay?, timeout? } → 结果契约
 *   mt::mdcode2run::reset-session / journal / dispose / job-stop
 *   P1 教学接线（MR-EXECUTOR §11）：set-teacher-trace / trace-state / steps /
 *   guard / fill-todos / lab-report —— 教师录制 trace 只读定序，学生执行事实另走
 *   localRuns，两源绝不混；docDir / 任意文件路径不接受渲染端指定（一律用引擎锚定的
 *   documentDir），projectFiles 这类纯数据才允许传入。
 *
 * push（main → renderer）：mt::mdcode2run::event——引擎事件（started/chunk/done/
 * job-done）转发，按 watcher 定向推送；事件自带 docPath，渲染端多文档共存时自查。
 *
 * 通道名护栏：Electron IPC 通道是纯字符串，拼错不会运行时报错——本仓用
 * @shared/types/ipc 的字面量类型 + preload 泛型让两端在编译期对齐。
 */

import { app, ipcMain, webContents, type IpcMainInvokeEvent } from 'electron'
import * as fsPromises from 'node:fs/promises'

import type {
  Md2rChapterInfo,
  Md2rEngineConfigPatch,
  Md2rEvent,
  Md2rFillResult,
  Md2rFillTodosOpts,
  Md2rGetEngineConfigResult,
  Md2rGuardOpts,
  Md2rGuardResult,
  Md2rJournalEntry,
  Md2rLabReport,
  Md2rLabReportOpts,
  Md2rParseResult,
  Md2rPrefetchMavenResult,
  Md2rProjectFile,
  Md2rRunDocumentOpts,
  Md2rRunReport,
  Md2rRunResult,
  Md2rReloadEngineConfigResult,
  Md2rSetEngineConfigResult,
  Md2rSetTeacherTraceOpts,
  Md2rStepSourceOverride,
  Md2rStepsOpts,
  Md2rStepsResult,
  Md2rTeacherTraceResult,
  Md2rTodoFill,
  Md2rTraceState,
  Md2rTraceStateOpts
} from '@shared/types/mdcode2run'
import {
  attachJob,
  detectHadoopHome,
  detectMavenHome,
  disposeAllEngines,
  disposeEngine,
  engineConfigPath,
  loadEngineProfile,
  mrHadoopHome,
  mrJdkHome,
  mrMavenHome,
  prefetchMaven,
  reloadEngineConfigs,
  resolveEngineConfig,
  saveEngineProfile,
  setEventSink,
  setTeacherTrace as applyTeacherTrace,
  stopJob,
  unwatchAllFor,
  watchEngine
} from '../mdcode2run/registry'
import { describeEngineConfig } from '@shared/mdcode2runConfig'

/** parse 结果的序列化投影：剥离 fences（含 code 正文）、章只留围栏行号，体裁透传。 */
const serializeParse = (parsed: {
  kind: 'mr' | 'lab' | 'generic'
  blocks: unknown[]
  chapters: Array<{ title: string; line: number; fences: Array<{ line: number }> }>
  fm: { codeExec: Record<string, unknown>; top: Record<string, string> }
}): Md2rParseResult => ({
  kind: parsed.kind,
  blocks: parsed.blocks as unknown as Md2rParseResult['blocks'],
  chapters: parsed.chapters.map((c): Md2rChapterInfo => ({
    title: c.title,
    line: c.line,
    fenceLines: c.fences.map((f) => f.line)
  })),
  fm: parsed.fm
})

const parseHandler = (
  e: IpcMainInvokeEvent,
  opts: { docPath: string; md: string }
): Md2rParseResult => {
  if (!opts || typeof opts.docPath !== 'string' || typeof opts.md !== 'string') {
    throw new Error('Invalid mdcode2run parse request')
  }
  const { entry } = watchEngine(opts.docPath, e.sender.id)
  return serializeParse(entry.engine.parse(opts.md))
}

const runHandler = async(
  e: IpcMainInvokeEvent,
  opts: {
    docPath: string
    md: string
    line: number
    lineOffset?: number
    replay?: boolean
    timeout?: number
    src?: 'run' | 'replay' | 'trace' | 'present'
  }
): Promise<Md2rRunResult> => {
  if (
    !opts ||
    typeof opts.docPath !== 'string' ||
    typeof opts.md !== 'string' ||
    typeof opts.line !== 'number'
  ) {
    throw new Error('Invalid mdcode2run run request')
  }
  const { entry } = watchEngine(opts.docPath, e.sender.id)
  const ctx = entry.engine.locate(opts.md, { line: opts.line })
  if (!ctx) {
    return {
      ok: false,
      kind: 'none',
      stdout: '',
      text: '',
      error: `第 ${opts.line + 1} 行（0 基 ${opts.line}）附近没有可执行的代码块（语言不支持或角色不可跑）`
    }
  }
  // 逐行执行（2026-11-17 拍板）：lineOffset 是块内 0 基行号——放映态老师逐行讲解时
  // 按 Enter 只执行该行（会话族逐行追加、共享变量）；不传则整块执行。
  const raw = await entry.engine.run(ctx, {
    replay: !!opts.replay,
    timeout: opts.timeout,
    src: opts.src,
    line: opts.lineOffset
  })
  return attachJob(entry, raw)
}

  // ── 代码文件 tab 的 ▶（mdcode2run 单文件轨）─────────────────────────
  // 代码文件没有 md 围栏——读文件内容合成一个单语言围栏，走 parse/locate/run
  // 全既有链路（引擎无感知；docPath=代码文件自身，沙箱工作目录同款隔离）。
  // 扩展名→围栏语言：仅已注册族（与讲义内 ▶ 同口径），未注册族前端不显示 ▶。
const CODE_FILE_LANGS: Record<string, string> = {
  py: 'python',
  java: 'java',
  sh: 'bash',
  bash: 'bash',
  ps1: 'powershell',
  sql: 'mysql'
}
ipcMain.handle('mt::mdcode2run::run-file', async(_event, opts: { path: string }) => {
  if (!opts || typeof opts.path !== 'string') {
    return { ok: false, kind: 'none', stdout: '', text: '', error: 'Invalid run-file request' }
  }
  const ext = opts.path.slice(opts.path.lastIndexOf('.') + 1).toLowerCase()
  const lang = CODE_FILE_LANGS[ext]
  if (!lang) {
    return { ok: false, kind: 'none', stdout: '', text: '', error: `暂不支持执行 .${ext} 文件` }
  }
  let content: string
  try {
    content = await fsPromises.readFile(opts.path, 'utf-8')
  } catch (err) {
    return { ok: false, kind: 'none', stdout: '', text: '', error: `读取文件失败: ${(err as Error).message}` }
  }
  const md = '```' + lang + '\n' + content + '\n```'
  const { entry } = watchEngine(opts.path, _event.sender.id)
  const parsed = entry.engine.parse(md)
  const block = parsed.blocks[0] as { line: number }
  if (!block) {
    return { ok: false, kind: 'none', stdout: '', text: '', error: '空文件无可执行内容' }
  }
  const ctx = entry.engine.locate(md, { line: block.line })
  if (!ctx) {
    return { ok: false, kind: 'none', stdout: '', text: '', error: '定位执行块失败' }
  }
  const raw = await entry.engine.run(ctx, { timeout: 120000, src: 'run' })
  return attachJob(entry, raw)
})


/**
 * 运行整份作业文档（lab:/mr:）：物化 → 校验 → 构建后端 → asserts
 * → RunReport。流式日志走既有事件推送（family="job"，registry wireEvents 原样转发），
 * 终值以 invoke 返回的 RunReport 为准。机器三路径从配置文件 `mr` 键读（空则引擎回落
 * 环境变量）；docDir 不传——引擎实例已锚定文档目录，教学窗 projectsRoot 落位天然成立。
 */
const runDocumentHandler = async(
  e: IpcMainInvokeEvent,
  opts: Md2rRunDocumentOpts
): Promise<Md2rRunReport> => {
  if (!opts || typeof opts.docPath !== 'string' || typeof opts.md !== 'string') {
    throw new Error('Invalid mdcode2run run-document request')
  }
  const { entry } = watchEngine(opts.docPath, e.sender.id)
  // 机器三路径各只有一个面板来源（java.JAVA_HOME / maven.MAVEN_HOME / hadoop.HADOOP_HOME），
  // 留空则由引擎回落到同名系统环境变量。
  return entry.engine.runDocument(opts.md, {
    timeoutMs: opts.timeoutMs,
    compileOnly: opts.compileOnly,
    jdkHome: mrJdkHome(),
    mavenHome: mrMavenHome(),
    hadoopHome: mrHadoopHome()
  })
}

const resetSessionHandler = (
  e: IpcMainInvokeEvent,
  opts: { docPath: string; md: string; line: number }
): boolean => {
  if (!opts || typeof opts.docPath !== 'string' || typeof opts.md !== 'string') {
    throw new Error('Invalid mdcode2run reset-session request')
  }
  const { entry } = watchEngine(opts.docPath, e.sender.id)
  const ctx = entry.engine.locate(opts.md, { line: opts.line ?? 0 })
  if (!ctx) return false
  entry.engine.resetSession(ctx)
  return true
}

const journalHandler = (
  e: IpcMainInvokeEvent,
  opts: { docPath: string }
): Md2rJournalEntry[] => {
  if (!opts || typeof opts.docPath !== 'string') {
    throw new Error('Invalid mdcode2run journal request')
  }
  const { entry } = watchEngine(opts.docPath, e.sender.id)
  return entry.engine.journalOf()
}

const disposeHandler = (_e: IpcMainInvokeEvent, opts: { docPath: string }): boolean => {
  if (!opts || typeof opts.docPath !== 'string') {
    throw new Error('Invalid mdcode2run dispose request')
  }
  return disposeEngine(opts.docPath)
}

const jobStopHandler = (
  _e: IpcMainInvokeEvent,
  opts: { docPath: string; jobId: string }
): boolean => {
  if (!opts || typeof opts.docPath !== 'string' || typeof opts.jobId !== 'string') {
    throw new Error('Invalid mdcode2run job-stop request')
  }
  return stopJob(opts.docPath, opts.jobId)
}

// ── P1 教学接线（MR-EXECUTOR §11 双源分离）─────────────────────────────────

/**
 * P1 查询的统一入参校验。**只放行纯数据**：docDir / workdir / tracePath 等路径
 * 一律由引擎锚定的 documentDir 决定（教学窗 projectsRoot 落位），渲染端无权指定。
 */
const p1Request = (
  opts: unknown,
  what: string,
  needMd = false
): { docPath: string; md: string } => {
  const o = opts as { docPath?: unknown; md?: unknown } | null
  if (
    !o ||
    typeof o.docPath !== 'string' ||
    !o.docPath.trim() ||
    (needMd && typeof o.md !== 'string')
  ) {
    throw new Error(`Invalid mdcode2run ${what} request`)
  }
  return { docPath: o.docPath, md: typeof o.md === 'string' ? o.md : '' }
}

/** 两源 + 断言归因的单次覆盖（离线回放/单测用），只收数组与对象。 */
const stepOptsOf = (opts: Md2rStepSourceOverride): Md2rStepSourceOverride => ({
  ...(Array.isArray(opts.teacherTrace) ? { teacherTrace: opts.teacherTrace } : {}),
  ...(Array.isArray(opts.localRuns) ? { localRuns: opts.localRuns } : {}),
  ...(opts.assertsByStep && typeof opts.assertsByStep === 'object'
    ? { assertsByStep: opts.assertsByStep }
    : {})
})

/** 回填/报告的纯数据参数：上次填充清单（stale 比对）与宿主已读的工程文件。 */
const fileOptsOf = (opts: {
  previous?: unknown
  projectFiles?: unknown
}): {
  previous?: Md2rTodoFill[]
  projectFiles?: Md2rProjectFile[]
} => ({
  ...(Array.isArray(opts.previous) ? { previous: opts.previous as Md2rTodoFill[] } : {}),
  ...(Array.isArray(opts.projectFiles)
    ? { projectFiles: opts.projectFiles as Md2rProjectFile[] }
    : {})
})

/**
 * 📥 装载教师录制 trace（发布物下发）：JSONL 文本 / 条目数组 / null 清除。
 * 只进只读定序序列，绝不写 journal / sidecar / Replay Trace。
 */
const setTeacherTraceHandler = (
  _e: IpcMainInvokeEvent,
  opts: Md2rSetTeacherTraceOpts
): Md2rTeacherTraceResult => {
  const { docPath } = p1Request(opts, 'set-teacher-trace')
  const source = opts.source ?? null
  if (source !== null && typeof source !== 'string' && !Array.isArray(source)) {
    throw new Error('Invalid mdcode2run set-teacher-trace request')
  }
  return applyTeacherTrace(docPath, source)
}

/** 双源只读视图：面板核对清单 / 诊断用，不产生任何执行事实。 */
const traceStateHandler = (e: IpcMainInvokeEvent, opts: Md2rTraceStateOpts): Md2rTraceState => {
  const { docPath } = p1Request(opts, 'trace-state')
  const { entry } = watchEngine(docPath, e.sender.id)
  return {
    teacher: entry.engine.teacherTraceOf(),
    local: entry.engine.localRuns(),
    all: entry.engine.traceEntries()
  }
}

/** 步骤面板：顺序只来自教师序列，executed 只来自学生本地执行记录。 */
const stepsHandler = (e: IpcMainInvokeEvent, opts: Md2rStepsOpts): Md2rStepsResult => {
  const { docPath, md } = p1Request(opts, 'steps', true)
  const { entry } = watchEngine(docPath, e.sender.id)
  return entry.engine.stepsOf(md, stepOptsOf(opts))
}

/** 提交某步前的提前做守卫 + 通过判定（只查事实，锁序/计分仍归服务端）。 */
const guardHandler = (e: IpcMainInvokeEvent, opts: Md2rGuardOpts): Md2rGuardResult => {
  const { docPath, md } = p1Request(opts, 'guard', true)
  if (typeof opts.stepId !== 'string' || !opts.stepId.trim()) {
    throw new Error('Invalid mdcode2run guard request')
  }
  const { entry } = watchEngine(docPath, e.sender.id)
  return entry.engine.guardStep(md, opts.stepId, {
    ...stepOptsOf(opts),
    ...fileOptsOf(opts)
  })
}

/** TODO 回填（仅 project 档）：生成实验报告留存用讲义，不参与判分。 */
const fillTodosHandler = (e: IpcMainInvokeEvent, opts: Md2rFillTodosOpts): Md2rFillResult => {
  const { docPath, md } = p1Request(opts, 'fill-todos', true)
  const { entry } = watchEngine(docPath, e.sender.id)
  return entry.engine.fillTodos(md, fileOptsOf(opts))
}

/** 实验报告 = 讲义 + 全部 TODO 回填后的自包含 md。 */
const labReportHandler = (e: IpcMainInvokeEvent, opts: Md2rLabReportOpts): Md2rLabReport => {
  const { docPath, md } = p1Request(opts, 'lab-report', true)
  const { entry } = watchEngine(docPath, e.sender.id)
  return entry.engine.labReportOf(md, fileOptsOf(opts))
}

// ── 引擎层配置（~/.wenlan/mdcode2run.json）：设置面板读写 ──────────────────

/** 读：合并探测打底 + 文件覆盖（config），另带落盘原文（saved）供面板编辑。 */
const getEngineConfigHandler = (
  _e: IpcMainInvokeEvent
): Md2rGetEngineConfigResult => {
  const saved = loadEngineProfile()
  return {
    path: engineConfigPath(),
    config: resolveEngineConfig(),
    saved,
    // 系统探测值只用于回填空输入框，未写盘前不算用户配置。
    detected: { mavenHome: detectMavenHome(), hadoopHome: detectHadoopHome() },
    // 「我写了什么 / 引擎认了什么」：未知族、未知键、废弃段都点名，不再静默忽略。
    summary: describeEngineConfig(saved)
  }
}

/**
 * 写：merge 到现有文件。只收 family → 对象 / null 的形状，标量/数组键忽略；
 * null 保留给删除语义（族 null 删整段、键 null 删单键）。
 * 保存成功后，已建的引擎实例仍持旧配置（createEngine 时固化了 config）——
 * 面板提示「重建执行引擎或重开文档」，热重建走 reload-engine-config 并明说会话会丢。
 */
const setEngineConfigHandler = (
  _e: IpcMainInvokeEvent,
  patch: Md2rEngineConfigPatch
): Md2rSetEngineConfigResult => {
  if (!patch || typeof patch !== 'object' || Array.isArray(patch)) {
    throw new Error('Invalid mdcode2run set-engine-config request')
  }
  const clean: Md2rEngineConfigPatch = {}
  for (const [family, value] of Object.entries(patch)) {
    if (value === null) {
      clean[family] = null
    } else if (value && typeof value === 'object' && !Array.isArray(value)) {
      clean[family] = value
    }
  }
  const result = saveEngineProfile(clean)
  return result.ok
    ? { ...result, summary: describeEngineConfig(loadEngineProfile()) }
    : result
}

/** 重建已打开文档的引擎实例，让刚保存的配置立即生效（会话 / JVM 会丢）。 */
const reloadEngineConfigHandler = (): Md2rReloadEngineConfigResult => ({
  ok: true,
  count: reloadEngineConfigs()
})

/** 预拉取 Maven 依赖组：备课阶段下载 jar，课堂 mvn:<group> 块秒跑。 */
const prefetchMavenHandler = async (): Promise<Md2rPrefetchMavenResult> => prefetchMaven()

export const registerMdcode2runHandlers = (): void => {
  // 引擎事件 → 定向推给 watcher（fromId 可能为 null：销毁竞态，跳过即静默丢帧）
  setEventSink((event: Md2rEvent, watcherIds: number[]): void => {
    for (const id of watcherIds) {
      const wc = webContents.fromId(id)
      if (wc && !wc.isDestroyed()) {
        wc.send('mt::mdcode2run::event', event)
      }
    }
  })

  ipcMain.handle('mt::mdcode2run::parse', parseHandler)
  ipcMain.handle('mt::mdcode2run::run', runHandler)
  ipcMain.handle('mt::mdcode2run::run-document', runDocumentHandler)
  ipcMain.handle('mt::mdcode2run::reset-session', resetSessionHandler)
  ipcMain.handle('mt::mdcode2run::journal', journalHandler)
  ipcMain.handle('mt::mdcode2run::dispose', disposeHandler)
  ipcMain.handle('mt::mdcode2run::job-stop', jobStopHandler)
  ipcMain.handle('mt::mdcode2run::set-teacher-trace', setTeacherTraceHandler)
  ipcMain.handle('mt::mdcode2run::trace-state', traceStateHandler)
  ipcMain.handle('mt::mdcode2run::steps', stepsHandler)
  ipcMain.handle('mt::mdcode2run::guard', guardHandler)
  ipcMain.handle('mt::mdcode2run::fill-todos', fillTodosHandler)
  ipcMain.handle('mt::mdcode2run::lab-report', labReportHandler)
  ipcMain.handle('mt::mdcode2run::get-engine-config', getEngineConfigHandler)
  ipcMain.handle('mt::mdcode2run::set-engine-config', setEngineConfigHandler)
  ipcMain.handle('mt::mdcode2run::reload-engine-config', reloadEngineConfigHandler)
  ipcMain.handle('mt::mdcode2run::prefetch-maven', prefetchMavenHandler)

  // watcher 离场：webContents 销毁（关窗/reload）→ 从所有引擎摘掉该 watcher。
  app.on('web-contents-created', (_event, contents) => {
    contents.once('destroyed', () => {
      unwatchAllFor(contents.id)
    })
  })

  // 退出前回收全部常驻会话（JVM/解释器管道撑住事件循环，等 process exit 等不到）。
  app.on('will-quit', () => {
    disposeAllEngines()
  })
}
