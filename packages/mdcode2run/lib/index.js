"use strict"
/**
 * mdcode2run —— Markdown 代码执行引擎。
 *
 * 无头核心：四层架构原样保留——
 *   ① Runner（runners/，纯 Node）→ ② 语言模块（languages/，能力/配置/路由）
 *   → ③ 编排（fences/sessions/chapter/session-run）→ 门面（本文件）。
 * 原来的 ④ 宿主适配与全部 UI（结果卡片 / 放映浮层 / ▶ 按钮）不进引擎——
 * 呈现归宿主（md2slides 放映器或任意自定义宿主渲染结果契约）。
 *
 * 铁律：引擎不知道 DOM 的存在。结果只经结果契约 + events 事件流交付：
 *   run(ctx) → { ok, kind, stdout, text, error, rows?, images?, echarts?, session?, job?, expect? }
 *   events: started {family,line,surface} / chunk {…,stream,text} / done {…,ok,duration,error?}
 *
 * 配置六层（DESIGN §4）：tech < course < doc(front-matter preset+override) < chapter < block < engine；
 * engine 层持有全部秘密（config.secrets 供 ${NAME} 占位符取真值，config.<family> 直配兜底）。
 * v1 实现 tech/course/doc/engine 四层；chapter/block override 留位。
 */

const fs = require("fs")
const path = require("path")
const { parseFences, parseChapters, locateFence, docJobKey, mrOwns, MR_STAGES } = require("./fences")
const { frontMatterOf } = require("./front-matter")
const { createRunEvents } = require("./events")
const { BUILTIN_TECHS, BUILTIN_COURSES, resolveFamily, presetNameOf } = require("./preset")
const { createJournal } = require("./journal")
const { serializeTrace, parseTrace, planTrace } = require("./trace")
const { fnv1a, writeFileFenceAny } = require("./chapter")
const { checkExpect, expectError } = require("./expect")
const { chapterWorkdir } = require("./session-run")
const { runDoc: mrRunDoc } = require("./mr")
const { emptyReport, addDiagnostic, failAt } = require("./mr/report")

const LANGUAGES = {
  python: require("./languages/python"),
  java: require("./languages/java"),
  shell: require("./languages/shell"),
  powershell: require("./languages/powershell"),
  mysql: require("./languages/mysql"),
  hive: require("./languages/hive"),
  // mvn:<group>：用户自定义 Maven 依赖组，围栏里写 Java 代码（与 SQL 族正交）。
  maven: require("./languages/maven"),
}
const MVN_FAMILY = "maven"

/** 契约失败结果的标准形状（与 runners 的失败返回同构）。 */
const contractFail = error => ({ ok: false, kind: "none", stdout: "", text: "", error })

/**
 * 可执行角色的块：code 与 setup（setup 是引导块，▶ 可跑、重放也跑）；
 * demo / file / invalid（标注冲突）不参与执行。
 */
// file 块是自执行块：点 ▶ 只写自己这一个文件（A 方案，见 FENCE.md §4）。
const RUNNABLE_ROLES = new Set(["code", "setup", "file"])
const FILE_FAMILY = "file"   // 伪族：file 块的语言标记只决定高亮，执行走 writeFileFence

/**
 * @param {object} [opts]
 * @param {object} [opts.config] engine 层：{ <family>: {KEY,…} } 直配（无 preset 时的
 *   唯一来源，可放秘密）+ { secrets: {NAME: 真值} } 供 preset 的 ${NAME} 占位符取值。
 * @param {object} [opts.techs] 技术 schema 追加/覆盖（键合入内置六族）
 * @param {object} [opts.courses] 课程装订追加/覆盖（键合入内置六门课）
 * @param {string} [opts.documentPath] 当前文档路径（会话身份的锚）；空串 = 未存盘（会话
 *   key 不含路径）。
 * @param {string} [opts.documentDir] 文档所在目录（相对 class-path / 本机执行的基准）。
 * @param {string} [opts.tracePath] trace sidecar 路径（DESIGN §7，如 lec3.md.trace）。
 *   给了则启动时自动加载合并、每次记账自动追加一行；不给 = 纯内存 journal。
 */
const createEngine = ({ config = {}, techs = {}, courses = {}, documentPath = "", documentDir = "", tracePath = "" } = {}) => {
  const techTable = { ...BUILTIN_TECHS, ...techs }
  const courseTable = { ...BUILTIN_COURSES, ...courses }
  const secrets = (config && typeof config.secrets === "object" && config.secrets) || {}
  const events = createRunEvents()
  const journal = createJournal()   // 执行日志（DESIGN §7）：**学生自己的** ▶ 序列
  const baseMods = new Map()   // family → 语言模块（langs 探测 + 无 preset 时的执行实现）
  const docMods = new Map()    // `${documentPath}#${family}` → preset 解析后的执行模块

  const baseMod = family => {
    if (!baseMods.has(family)) {
      const factory = LANGUAGES[family]
      if (!factory) return null
      // engineConfig：整份引擎层配置（跨族读取用，如 java 块的 class-path 回退要认
      // hadoop.HADOOP_HOME）；config：本族配置，语言模块的既有入口。
      baseMods.set(family, factory.create({ config: config[family] ?? {}, engineConfig: config }))
    }
    return baseMods.get(family)
  }

  /**
   * 语言标记 → 语言族。LANGS 在引擎配置层（config.<family>.LANGS），不在前言层。
   * `mvn:<group>` 是开放命名空间：前缀命中 maven 族，组名只用于会话隔离与依赖查找，
   * 不在此处校验是否配置（那是 maven.checkRuntime 的事——让没配的组也能被 parse 看见）。
   */
  const familyOf = lang => {
    const key = String(lang ?? "").toLowerCase()
    if (!key) return null
    if (LANGUAGES.maven.isMvn(key)) return MVN_FAMILY
    for (const name of Object.keys(LANGUAGES)) {
      if (baseMod(name).langs.includes(key)) return name
    }
    return null
  }

  /** mvn:<group> 的组名——会话/workdir key 带上它，各组互不污染。 */
  const mvnGroupOf = (lang, family) =>
    family === MVN_FAMILY ? LANGUAGES.maven.groupOf(lang) : ""

  /**
   * 执行模块：文档 front-matter 带 `preset: <课程名>` 时按六层解析
   * （tech 默认 < course 装订 < doc 覆盖，${NAME} 去 engine 层取真值），
   * 解析失败返回报错壳模块（运行时给出明确人话）；不带 preset 走现状直配。
   * 按文档缓存——同一引擎开多篇文档互不串配置。
   */
  const execMod = (family, fm) => {
    const key = `${documentPath || "anon"}#${family}`
    if (docMods.has(key)) return docMods.get(key)
    const base = baseMod(family)
    if (!base) return null
    let m = base
    const presetName = presetNameOf(fm)
    if (presetName) {
      const { config: resolved, problems } = resolveFamily({
        family, courseName: presetName, techs: techTable, courses: courseTable, secrets,
        docOverride: fm?.codeExec?.[family] ?? {},
      })
      if (problems.length) {
        const message = `环境档案解析失败（preset: ${presetName}）：${problems.join("；")}`
        m = {
          family, langs: base.langs,
          checkRuntime: () => ({ ok: false, message }),
          runOpts: () => ({}),
          run: async () => contractFail(message),
          resetSession: () => {}, dispose: () => {},
        }
      } else {
        m = LANGUAGES[family].create({ config: resolved, engineConfig: config })
      }
    }
    docMods.set(key, m)
    return m
  }

  /** 由 fence 构造运行上下文。一篇 md 就是一个 notebook：全文档同语言一个会话。 */
  const ctxOf = (md, fence, family, precomputed = {}) => {
    const m = baseMod(family)
    const langs = m?.langs ?? []   // file 伪族无语言模块，langs 空即可
    const fences = precomputed.fences ?? parseFences(md)
    const chapters = precomputed.chapters ?? parseChapters(md, fences)
    const fm = precomputed.fm ?? frontMatterOf(md)
    const chapter = chapters.find(c => c.fences.includes(fence)) ?? null
    const docDir = documentDir || (documentPath ? path.dirname(documentPath) : "")
    const mvnGroup = mvnGroupOf(fence.lang, family)
    // mvn 的每组是独立的解释器世界：key 与 workdirKey 都带组名。JShell 的协议文件
    // （.md-exec/java/）落在 workdir 里，两组共用目录会互相覆盖 classpath.txt。
    const scope = mvnGroup ? `#mvn:${mvnGroup}` : ""
    return {
      family,
      lang: fence.lang,
      langs,
      source: fence.code,
      meta: fence.meta,
      line: fence.line,
      doc: { md, path: documentPath, dir: docDir, fm },
      // 会话身份（DESIGN §4，2026-11-23 改）：文档路径 + 语言族 —— 一篇 md = 一个 notebook，
      // 全文档同语言共享一个常驻解释器/命名空间；章不再是变量/工作目录/journal 的边界。
      // workdirKey 全文档一份：解释器 cwd 与 file= 物化、expect=@ 核对同一目录。
      // mvn:<group> 例外：组名进 key/workdirKey，各组独立（见上）。
      // fences/position 用全文档下标：setup 引导、stale 传播、重放区间随之覆盖全篇。
      // journal/trace 也是全文档单桶（n 全文档递增、无 ch 分片）；章只留在 parse() 的
      // 章清单里供 UI 跟随。sessionRun 消费 {key, workdirKey, chapter, fences, position, langs}。
      session: {
        key: `${documentPath}#${family}${scope}`,
        workdirKey: `${documentPath}${scope}`,
        docDir,
        chapter: chapter?.title ?? "",
        fences,
        position: fences.indexOf(fence),
        langs,
      },
    }
  }

  /**
   * 解析一篇 md 的全部可执行面：块清单（带语言族与角色）、章、front-matter 视图。
   * 消费者拿它建 UI（哪些块出 ▶）、CLI 拿它做 list。
   * kind = "lab"/"mr"（front-matter 带 lab:/mr: 的作业文档，docs/MR-EXECUTOR.md）：stage
   * 片段与 job 提交块 mrOwned（块级 ▶ 收起，入口收敛到 runDocument）；普通 bash/java/
   * tunnel 块 runnable 照旧——体裁是加法不是减法，Hadoop 讲义本来就是混合体。
   */
  const parse = md => {
    const fences = parseFences(md)
    const chapters = parseChapters(md, fences)
    const fm = frontMatterOf(md)
    const jobKey = docJobKey(md)
    const isJob = jobKey !== null
    const blocks = fences.map((f, index) => {
      const family = familyOf(f.lang)
      const stage = isJob
        ? (f.info.split(/[ \t]+/).slice(1).map(w => w.toLowerCase()).find(w => MR_STAGES.has(w)) ?? null)
        : null
      const mrOwned = isJob && (stage !== null || !!f.meta.job)
      const isFile = f.meta.role === "file"
      return {
        index, lang: f.lang, info: f.info ?? "", family: isFile ? FILE_FAMILY : family, supported: isFile || !!family,
        // file 块的语言标记（text/xml/csv/java）只管高亮，执行走自物化，不受 familyOf 约束
        runnable: (isFile || !!family) && !mrOwned && RUNNABLE_ROLES.has(f.meta.role) && f.meta.problems.length === 0,
        line: f.line, end: f.end,
        role: f.meta.role, job: !!f.meta.job,
        file: f.meta.file,
        fileScope: f.meta.fileScope ?? "chapter",
        remote: f.meta.remote ?? null,
        expect: f.meta.expect,
        stage, mrOwned,
        problems: f.meta.problems,
      }
    })
    return { blocks, chapters, fm, fences, kind: jobKey ?? "generic" }
  }

  /**
   * 定位一个可执行块，返回运行上下文。
   * @param {string} md 源码
   * @param {object} target 三选一：{ line }（0 基行号，落在块体内即可）/
   *   { code, lang? }（内容定位，编辑器态用法）/ { index }（parse().blocks 的下标）
   * @param {object} [opts] { anyRole?: boolean }——true 时不做角色过滤（消费方自查）
   * @returns ctx | null（无块 / 语言不支持 / 块不可执行）
   */
  const locate = (md, target = {}, { anyRole = false } = {}) => {
    const fences = parseFences(md)
    let fence = null
    if (target.index != null) fence = fences[target.index] ?? null
    else if (target.line != null) fence = fences.find(f => target.line >= f.line && target.line < f.end) ?? null
    else if (target.code != null) {
      const idx = locateFence(fences, target.lang ?? "", target.code)
      fence = idx >= 0 ? fences[idx] : null
    }
    if (!fence) return null
    // 作业体裁：管线自营块（stage 片段/job 提交）不进块级执行——入口收敛到 runDocument
    const mrOwned = docJobKey(md) !== null && mrOwns(fence)
    if (!anyRole && (mrOwned || !RUNNABLE_ROLES.has(fence.meta.role) || fence.meta.problems.length)) return null
    const isFile = fence.meta.role === "file"
    const family = isFile ? FILE_FAMILY : familyOf(fence.lang)
    if (!family) return null
    return ctxOf(md, fence, family, { fences })
  }

  /**
   * 跑一块代码（或重放到它）。
   * @param {object} ctx locate() 的返回
   * @param {object} [opts] { onChunk?: ({stream,text}) => void, replay?: boolean, timeout?: number,
   *   src?: "run"|"trace"|"present", line?: number }
   *   line（0 基，相对围栏体内）——逐行执行（2026-11-17 拍板，仅会话族有意义）：把 source
   *   截成该行再 eval。常驻 REPL（jshell）靠 analyzeCompletion 暂存不完整语句，跨行累积、
   *   共享变量；一次性族（bash）无会话，宿主不应传 line。line 模式下跳过整块 expect 断言
   *   （单行是中间态，不该核对整块的期望值）。
   * @returns 契约结果；作业模式 result.kind === "job" 时 result.job = { id, stop, done }，
   *   done 兑现 { code, signal, killed, durationMs, error? }。引擎不抛执行错误——失败走契约。
   */
  const run = async (ctx, optsIn = {}) => {
    const { onChunk, replay = false, timeout, src: srcIn, line: lineIdx } = optsIn
    const detail = { family: ctx.family, line: ctx.line, surface: "api" }

    // file 块自执行：只把自己写盘，不建会话、不跑 setup、不触发整章物化。
    // 语言标记只管高亮，没有语言模块可 checkRuntime——必须在 execMod 之前分流。
    if (ctx.family === FILE_FAMILY) {
      const started = Date.now()
      events.emit("started", detail)
      try {
        const workdir = chapterWorkdir(ctx.session?.workdirKey ?? `${documentPath || "anon"}#file`)
        const target = await writeFileFenceAny(
          { meta: ctx.meta, code: ctx.source }, workdir, ctx.doc.dir,
          { config: config.shell ?? config, fm: ctx.doc.fm, md: ctx.doc.md }
        )
        const result = { ok: true, kind: "none", stdout: "", text: `已写入 ${target}`, error: "" }
        events.emit("done", { ...detail, ok: true, duration: (Date.now() - started) / 1000 })
        recordRun(ctx, result, started, srcIn ?? "run")
        return result
      } catch (error) {
        const msg = error?.message ?? String(error)
        const failed = contractFail(msg)
        events.emit("done", { ...detail, ok: false, duration: (Date.now() - started) / 1000, error: msg })
        recordRun(ctx, failed, started, srcIn ?? "run")
        return failed
      }
    }

    const m = execMod(ctx.family, ctx.doc.fm)
    const check = m.checkRuntime(ctx)
    if (!check.ok) return contractFail(check.message)

    // 逐行执行：把 source 截成指定行（0 基）。行号越界 / 非会话族（无 session）→ 拒绝。
    let source = ctx.source
    if (lineIdx != null) {
      // 只对「有常驻 REPL 会话」的语言族有效（java/python 声明 lineable:true）。
      // shell 一次性族虽有隐式 session 对象，但模块忽略会话、不共享状态，逐行无意义。
      if (!ctx.session || m.lineable !== true) {
        return contractFail("逐行执行仅对会话族（有常驻会话、共享变量的语言）有效")
      }
      const lines = String(ctx.source ?? "").split("\n")
      const n = Number(lineIdx)
      if (!Number.isInteger(n) || n < 0 || n >= lines.length) {
        return contractFail(`逐行执行行号越界：第 ${n + 1} 行（块共 ${lines.length} 行）`)
      }
      source = lines[n]
      if (!source.trim()) return contractFail("该行为空，无可执行内容")
    }

    const forwardChunk = info => {
      events.emit("chunk", { ...detail, stream: info.stream, text: info.text })
      onChunk?.(info)
    }
    const opts = { ...m.runOpts(ctx), onChunk: forwardChunk, session: ctx.session?.key ? ctx.session : null, replay: !!replay, meta: ctx.meta, doc: ctx.doc }
    if (timeout != null) opts.timeout = timeout

    const started = Date.now()
    events.emit("started", detail)
    const src = replay ? "replay" : srcIn ?? "run"
    try {
      const result = await m.run(source, opts)
      // 断言核对（DESIGN §5.1）：只核对成功运行——执行失败时错误本身即主失败。
      // 会话内 setup / 重放中间块的核对在 session-run.js（它们不回到这里）；
      // 这里是所有单块运行的总出口，覆盖 query/shell 等非会话族。
      // 逐行执行（line 模式）跳过：单行是中间态，不该核对整块的期望值。
      if (result.ok && ctx.meta?.expect && lineIdx == null) {
        const spec = ctx.meta.expect
        const workdir = ctx.session && spec.startsWith("@") ? chapterWorkdir(ctx.session.workdirKey) : ""
        const fail = checkExpect(spec, result, workdir)
        if (fail) {
          result.ok = false
          result.error = expectError(fail)
          result.expect = fail
        }
      }
      // 作业模式：启动即返回——本次"运行"在事件契约里已经 done（作业退出是另一个生命周期，
      // 消费者 await result.job.done）
      events.emit("done", { ...detail, ok: result.kind === "job" ? true : !!result.ok, duration: (Date.now() - started) / 1000, error: result.error || undefined })
      recordRun(ctx, result, started, src)
      return result
    } catch (error) {
      const msg = error?.message ?? String(error)
      events.emit("done", { ...detail, ok: false, duration: (Date.now() - started) / 1000, error: msg })
      const failed = contractFail(msg)
      recordRun(ctx, failed, started, src)
      return failed
    }
  }

  /**
   * 执行日志记账（DESIGN §7）：每次真执行（checkRuntime 通过后的 ▶，含失败与作业
   * 启动）记一条，章作用域。src 标执行来源（run / replay / trace）。早期失败
   * （checkRuntime / preset 解析）没跑任何东西，不记账。序号回填进
   * result.session.seq 供宿主显示「▶ ran #N」。
   */
  const recordRun = (ctx, result, started, src = "run") => {
    if (!ctx.session) return
    // 放映态（老师讲台）不记账：真执行、共享会话状态，但不产生执行记录——
    // journal 只记学生自己 ▶ 的序列，放映不该污染它。
    if (src === "present") return
    const entry = {
      family: ctx.family, line: ctx.line, hash: fnv1a(ctx.source),
      ok: result.kind === "job" ? true : !!result.ok, ts: started, src,
    }
    // journal 全文档单桶（2026-11-23）：n 全文档递增，不再按章分片。会话范围与
    // 工作目录已全文档化，执行记录随之全文档——一篇 md 一条时间线。
    const seq = journal.record(entry)
    // 一次性族（shell/powershell/query/file/job）不经 sessionRun.decorate，result.session
    // 缺席——补一个只装 seq 的壳，保证所有族的宿主都能显示「▶ ran #N」；会话族的
    // HUD 字段（ran/total/stale…）原样保留。
    result.session ??= {}
    result.session.seq = seq
    if (tracePath) {
      traceAppend(JSON.stringify({ n: seq, ...entry }))
    }
  }

  /** ⏩ 重放到某块：从本章第一个可跑块按文档序连跑到 ctx（作业块跳过并注明）。 */
  const replay = (ctx, opts = {}) => run(ctx, { ...opts, replay: true })

  /**
   * 📦 运行整份作业文档（lab:/mr:，docs/MR-EXECUTOR.md）：物化 → validate → 构建后端
   * → asserts → RunReport。与 run() 平行的**文档级**入口——作业文档的普通块级执行归各块
   * 自己的 family（bash/java 照旧走 run()），作业管线只消费 stage/file 块。
   * RunReport 原样返回（宿主直接渲染 diagnostics/asserts/job），事件流照发（started/
   * chunk/done，family="job"）。
   * 每次运行落一条 journal/trace（src="document"），与块级 ▶ 共用同一条时间线——
   * 整份作业「跑过」是事实，与成败无关；Replay Trace 标 skip，不重演。
   * 失败（含 spec 门禁、内部异常）同样记一条。
   * @param {string} md 讲义全文
   * @param {object} [opts] { docDir?, workdir?, docPath?, compileOnly?, jdkHome?, mavenHome?,
   *                          hadoopHome?, timeoutMs?, id?, onChunk? }——docDir 缺省引擎的 documentDir；
   *                          docPath 缺省引擎的 documentPath，供固定运行目录 .mdjob/<讲义名> 派生
   */
  const runDocument = async (md, opts = {}) => {
    const detail = { family: "job", line: -1, surface: "api" }
    const started = Date.now()
    events.emit("started", detail)
    const forwardChunk = info => {
      events.emit("chunk", { ...detail, stream: info.stream, text: info.text })
      opts.onChunk?.(info)
    }
    let report
    try {
      report = await mrRunDoc(md, {
        docDir: opts.docDir ?? documentDir ?? (documentPath ? path.dirname(documentPath) : ""),
        timeoutMs: opts.timeoutMs, compileOnly: opts.compileOnly,
        jdkHome: opts.jdkHome, mavenHome: opts.mavenHome, hadoopHome: opts.hadoopHome,
        workdir: opts.workdir, id: opts.id,
        docPath: opts.docPath ?? documentPath ?? undefined,
        onChunk: opts.onChunk ? forwardChunk : undefined,
      })
      events.emit("done", {
        ...detail, ok: !!report.ok, duration: (Date.now() - started) / 1000,
        error: report.ok ? undefined : report.diagnostics[report.diagnostics.length - 1]?.message,
      })
      return report
    } catch (error) {
      const msg = error?.message ?? String(error)
      events.emit("done", { ...detail, ok: false, duration: (Date.now() - started) / 1000, error: msg })
      const failed = emptyReport()
      addDiagnostic(failed, { kind: "internal", message: msg })
      // 内部异常多为环境/文件系统（工作目录等），不是 spec 问题
      report = failAt(failed, "collect")
      return report
    } finally {
      // trace 是辅助态：sidecar 写失败不该把一次成功的作业变成异常
      try { recordDocumentRun(md, report, started) } catch { /* 留纯内存 journal */ }
    }
  }

  /**
   * 📦 文档级运行记账。整份作业不是某一块的 ▶，用 src="document" 与块级条目
   * 区分：进同一条时间线、能被 traceOf/traceLoad 持久化，但 planTrace 标 skip，
   * ⏮ Replay Trace 不会误重演也不会误计 stale。hash 取整篇 md（文档改过即变）。
   */
  const recordDocumentRun = (md, report, started) => {
    const entry = {
      family: "job", line: -1, hash: fnv1a(md),
      ok: !!report?.ok, ts: started, src: "document",
    }
    const seq = journal.record(entry)
    if (tracePath) traceAppend(JSON.stringify({ n: seq, ...entry }))
    return seq
  }

  /** 📜 全文档执行日志快照（DESIGN §7）：宿主渲染 ▶ 轨迹用。一篇 md 一条时间线。 */
  const journalOf = () => journal.of()

  // ── trace sidecar（DESIGN §7）：journal 的持久化镜像 ──

  const traceAppend = line => {
    // 尽力而为：sidecar 被占用（杀软/索引器风暴）时丢一行不伤运行——journal 内存态才是
    // 真身，炸出去反而会把已经跑完的 RunReport 在返回前掀翻。下次 append 头行自愈补齐。
    try {
      // 头行自愈：CLI 是一次性进程，首次 append 时文件多半不存在——头（版本+归属）
      // 必须在，否则下次启动 parseTrace 会把它当「版本不符」拒载
      if (!fs.existsSync(tracePath) || !fs.readFileSync(tracePath, "utf8").trim()) {
        fs.writeFileSync(tracePath, JSON.stringify({ v: 2, doc: documentPath }) + "\n", "utf8")
      }
      fs.appendFileSync(tracePath, line + "\n", "utf8")
    } catch { /* sidecar 是镜像，占用期丢一行可接受 */ }
  }

  /**
   * 扁平执行记录：[{n, family, line, hash, ok, ts, src}]，按 n（全文档录制序）升序。
   * n 是**录制序/文档序**，不是墙钟时间线——要真时间线按条目 ts 重排。
   */
  const traceEntries = () => journal.all().sort((a, b) => a.n - b.n)

  /** 序列化为 JSONL v2（宿主自己想存哪存哪）。全文档扁平，按 n 升序。 */
  const traceOf = () => serializeTrace(traceEntries(), documentPath)

  /**
   * 合并 JSONL 进 journal（低阶，宿主手动管**自己的执行记录**时用）：同 n 判重，
   * append-only；文档归属/版本不符拒绝（返回 ok:false + error 人话）。只认 v2
   * 输入，v1（带 ch）直接拒载。
   */
  const traceLoad = jsonl => {
    const { ok, error, entries } = parseTrace(jsonl, documentPath)
    if (!ok) return { ok, loaded: 0, skipped: 0, error }
    let loaded = 0, skipped = 0
    for (const e of entries) journal.merge(e) ? loaded += 1 : skipped += 1
    return { ok: true, loaded, skipped }
  }

  /**
   * ⏮ Replay Trace（DESIGN §7）：按录制序重演 journal 里的执行序列。
   * 逐条定位当前 md 的块，hash 一致照跑、变了标 stale 跳过（onMismatch:"stop"
   * 改为中止）；首次执行失败即停（失败后状态已分叉，续跑是假复现）。
   * 会话身份是全文档（文档路径 + 语言族），重演在同一会话里累积变量——正是
   * notebook 语义。src="document" 的文档级整份作业运行标 skip，不参与重演也不
   * 计入 total/stale。
   * @param {string} md 当前文档源码
   * @param {object} [opts] { onMismatch?: "skip"|"stop", onChunk?, timeout? }
   * @returns {total, ran, stale: number[], stoppedAt: object|null}
   */
  const replayTrace = async (md, { onMismatch = "skip", onChunk, timeout } = {}) => {
    const seq = traceEntries()
    const plan = planTrace(seq, parse(md))
    const total = plan.filter(s => s.action !== "skip").length
    let ran = 0
    const stale = []
    let stoppedAt = null
    for (const step of plan) {
      if (step.action === "skip") continue        // 文档级整份作业运行不是块级 ▶
      if (step.action !== "run") {
        stale.push(step.entry.line)
        if (onMismatch === "stop") { stoppedAt = { ...step.entry, why: "stale" }; break }
        continue
      }
      const ctx = locate(md, { index: step.blockIndex })
      if (!ctx) { stale.push(step.entry.line); continue }   // 防御：语言支持变化等
      const result = await run(ctx, { onChunk, timeout, src: "trace" })
      ran += 1
      if (!result.ok && result.kind !== "job") { stoppedAt = { ...step.entry, why: "failed" }; break }
    }
    return { total, ran, stale, stoppedAt }
  }

  // tracePath 给了则启动时自动加载（损坏/归属不符静默降级为纯内存日志——
  // trace 是辅助态，不该挡文档打开；宿主要自查可拿显式 traceLoad 的返回）
  if (tracePath && fs.existsSync(tracePath)) {
    try { traceLoad(fs.readFileSync(tracePath, "utf8")) } catch { /* 留纯内存 */ }
  }

  /** ⟳ 销毁会话。参数：locate() 的 ctx，或 {family, key}，或裸 key（广播到全部语言族）。 */
  const resetSession = target => {
    const all = [...baseMods.values(), ...docMods.values()]
    if (typeof target === "string") {
      for (const m of all) m.resetSession({ key: target })
      return
    }
    const family = target.family ?? target.session?.family
    if (family) for (const m of all) if (m.family === family) m.resetSession(target.session ?? target)
  }

  /** 退出前回收：销毁全部常驻会话（宿主关文档时调用）。 */
  const dispose = () => { for (const m of [...baseMods.values(), ...docMods.values()]) m.dispose?.() }

  return { events, parse, locate, run, replay, resetSession, dispose, config, journalOf, traceOf, traceEntries, traceLoad, replayTrace, runDocument, tracePath }
}

const { prefetchMavenGroups: _prefetchMavenGroups } = require("./runners/maven-deps")

/**
 * 预拉取 Maven 依赖组（设置页按钮）：首次解析要联网下载，备课阶段先跑一遍填缓存，
 * 课堂上 mvn:<group> 块就能立刻跑。与任何文档实例无关，直接吃引擎层配置。
 * @param {object} config 引擎层配置（含 maven.GROUPS / maven.MAVEN_HOME / java.JAVA_HOME）
 * @param {function} [onChunk] (group, info) => void，Maven 输出流
 */
const prefetchMavenGroups = (config = {}, onChunk) => {
  const maven = config.maven ?? {}
  return _prefetchMavenGroups({
    groups: maven.GROUPS ?? {},
    mavenHome: String(maven.MAVEN_HOME ?? "").trim(),
    jdkHome: String(config.java?.JAVA_HOME ?? "").trim() || null,
    onChunk,
  })
}

module.exports = { createEngine, contractFail, prefetchMavenGroups }
