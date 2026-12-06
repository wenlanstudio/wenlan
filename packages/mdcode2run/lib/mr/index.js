"use strict"
/**
 * MR 执行器编排（MR-EXECUTOR §3 index.js / §6 阶段机）：
 *
 *   execute(spec, opts)  纯管线：JobSpec → 织入 → 沙箱 → (javac | mvn) → jar → [提交] → RunReport
 *   runDoc(md, opts)     文档入口：collect（fm 结构 + 块收集）→ spec 门禁 → execute
 *
 * 任何阶段失败都返回 RunReport（stage 指明死在哪），不抛异常——与引擎「失败走契约」
 * 铁律一致。stage 映射：fm 问题→spec、块问题→collect、织入→scaffold、javac/jar→build
 * （诊断 kind 区分）、提交→submit。job 的 code/stdout/stderr 是 local 后端的进程观测
 * （M4 observe 收口）。
 */
const path = require("path")
const { emptyReport, addDiagnostic, addAssert, failAt } = require("./report")
const { parseDoc, jobSpecOf, collectProjectDir } = require("./collect")
const { scaffoldOf } = require("./scaffolds/index")
const { weaveBody } = require("./scaffolds/body")     // 再导出：回归测试与宿主直调 L1 织入
const { validateFor } = require("./validate/index")
const { remap } = require("./scaffolds/remap")
const { CP_SEP, jdkOf, mavenOf, hadoopHomeOf, classPathOf, hermeticConf } = require("./env")
const { prepareWorkdir, materializeFiles, runDirOf, stableRunDirOf, clearDirChildren, pruneRuns, rmRf, writeFileSteady, ensureDir } = require("./workdir")
const { compile, pack, mavenPackage, mavenClasspath, mavenJarOf } = require("./build")
const { submit, submitPlain } = require("./backend/local")
const { unitDriver, runUnit } = require("./backend/unit")
const { parseCounters } = require("./observe")
const { runAsserts } = require("./asserts/index")
const { checkRequires } = require("./requires")

/**
 * 纯管线。spec 须为完整 JobSpec（sources/fixtures 已注入——runDoc 路径由 collect 完成）。
 * @param {{compileOnly?, jdkHome?, mavenHome?, hadoopHome?, timeoutMs?, workdir?, docDir?, docPath?,
 *          onChunk?, onStage?}} opts —— mavenHome 为面板 maven.MAVEN_HOME；hadoopHome
 *        仅供引擎 API 兼容，面板不传；
 *        常规走 HADOOP_HOME。原生层 bin = hadoopHome/bin。docPath 供固定运行目录派生
 *        （.mdjob/<讲义名>），缺省回退随机沙箱目录。
 * @returns {Promise<object>} RunReport
 */
const execute = async (spec, opts = {}) => {
  const r = emptyReport(spec)
  // project 档的 opt-in 构建模式：maven = 讲义 file= 围栏物化工程 + mvn package；
  // 其余（含缺省）保持 javac 直编，老讲义零迁移。
  const mavenBuild = spec.scaffold === "project" && spec.job?.build === "maven"
  // 运行目录三档：显式 opts.workdir（测试/特殊宿主钉死）> docPath 派生的固定目录
  // .mdjob/<讲义名>（讲义为真源，名字可预知，讲义里的本地 shell 块能 cd 进去手动
  // build/run；配套 clearDirChildren 只清内容、目录本身永不删——Windows delete-pending
  // 炸的从来是"删了再建同名"，见 workdir.js 注释）> 随机沙箱目录（无 docPath 的旧调用方）。
  // 已知边界：同文档并发两次 runDocument 共用同一目录（面板按钮置灰已挡常规路径）。
  const base = path.join(opts.docDir ?? process.cwd(), ".mdjob")
  let workdir = opts.workdir ?? (opts.docPath ? stableRunDirOf(base, opts.docPath) : runDirOf(base))
  r.artifacts.workdir = workdir

  // scaffold：按档分派织入（fail-closed）
  const adapter = scaffoldOf(spec.scaffold)
  if (!adapter) {
    addDiagnostic(r, { kind: "scaffold", message: `未知 scaffold：${spec.scaffold}` })
    return failAt(r, "scaffold")
  }
  const w = adapter(spec, opts)
  if (!w.ok) {
    for (const p of w.problems) addDiagnostic(r, { kind: "scaffold", message: p })
    return failAt(r, "scaffold")
  }

  // validate：按档静态校验（L2 签名陷阱 / L3 类形 / L4 主类探测——都赶在 javac 之前）
  const vdiag = validateFor(spec, w)
  if (vdiag.length) {
    for (const d of vdiag) addDiagnostic(r, d)
    return failAt(r, "validate")
  }

  // unit 模式（M3）：unit 驱动入编译集（与栈同源 stub，无需 Hadoop 运行时）；project 档无 stub 可织
  if (spec.mode === "unit") {
    if (spec.scaffold === "project") {
      addDiagnostic(r, { kind: "backend", message: "unit 模式仅限 body/method/class 档——project 档学生自带 Driver，无 stub 对象可织" })
      return failAt(r, "submit")
    }
    const driver = unitDriver(spec, w)
    if (!driver) {
      addDiagnostic(r, { kind: "backend", message: "unit 模式需要类型信息：types 未声明，且无法从完整类泛型回读（class 档需 Mapper/Reducer 完整类各带 extends 泛型）" })
      return failAt(r, "scaffold")
    }
    w.files["MdUnitDriver.java"] = driver
  }

  // 沙箱：整删重建 → hermetic conf → fixtures 物化 → 源码落 src/（javac 路径）。
  // Maven 档的 Java 源码已在 file= 围栏里（物化到 src/main/java/…），不重复写 src/。
  // 文件系统故障（目录被占用等）走诊断而不是裸抛——上课时炸栈比报错更糟。
  // 固定目录复用时先清四个子目录的**文件**（目录名永不删——目录名被删遇句柄会成
  // delete-pending 僵尸，连 mkdir 都挡）：mvn 会编译 src/main/java 下的全部残留源文件，
  // 陈旧 fixture/源码必须清；target/ 不动（maven 增量受益）。
  const fileNames = Object.keys(w.files)
  const prepOnce = wd => {
    prepareWorkdir(wd)
    for (const d of ["src", "classes", "conf", "data"]) clearDirChildren(path.join(wd, d))
    hermeticConf(wd)
    materializeFiles(spec.fixtures, wd)
    if (!mavenBuild) {
      for (const [name, f] of Object.entries(w.files)) {
        const target = path.join(wd, "src", name)
        ensureDir(path.dirname(target))
        writeFileSteady(target, f.code + "\n")
      }
    }
    r.artifacts.sources = fileNames
    opts.onStage?.("weave", { files: fileNames, workdir: wd })
    if (!opts.workdir) pruneRuns(base, path.basename(wd))
  }
  try {
    prepOnce(workdir)
  } catch (e) {
    // 固定目录 prep 的**任何**文件系统错误都降级一次：本次回退一次性沙箱，诊断点名、
    // 报告 artifacts.workdir 如实——运行不因环境句柄中断，持有者松手后下次运行自动回
    // 固定目录。判定用「err.code 是字符串」（Node fs 错误的形状）而不是锁类白名单：
    // 2026-12-06 风暴实况是固定目录名被握成 delete-pending 僵尸后 mkdir 裸抛 ENOENT，
    // 白名单漏判 → 既不重试也不降级，19 连败全裸抛。显式 opts.workdir（钉死）或非 fs
    // 错误（宿主 onStage 回调炸等）：如实失败。
    const fsish = typeof e?.code === "string"
    if (opts.workdir || !opts.docPath || !fsish) {
      addDiagnostic(r, { kind: "workdir", message: `作业工作目录准备失败：${e.message}` })
      return failAt(r, "collect")
    }
    const fallback = runDirOf(base)
    try {
      prepOnce(fallback)
      workdir = fallback
      r.artifacts.workdir = workdir
      addDiagnostic(r, { level: "warn", kind: "workdir", message: `固定目录不可用（${e.message}），本次回退一次性沙箱：${fallback}` })
    } catch (e2) {
      // 沙箱也进不去＝占用者没松手：如实报错；空骨架尽力回收（风暴期多半删不动，
      // 删不掉就留给 pruneRuns/下次，绝不再挡本次报错）。
      try { rmRf(fallback, 2) } catch { /* 连骨架都清不掉就留着 */ }
      addDiagnostic(r, { kind: "workdir", message: `作业工作目录准备失败：${e2.message}` })
      return failAt(r, "collect")
    }
  }

  // build：环境解析 → (Maven package | javac) → jar（诊断经 remap 回映片段行号）
  const jdk = jdkOf(opts.jdkHome)
  if (!jdk) {
    addDiagnostic(r, { kind: "env", message: "找不到 JDK：请在偏好设置「代码执行」指定 JDK 目录，或设系统 JAVA_HOME" })
    return failAt(r, "build")
  }
  const hadoopHome = hadoopHomeOf(opts.hadoopHome)
  let cp = ""
  let classes = path.join(workdir, "classes")
  if (mavenBuild) {
    const maven = mavenOf(opts.mavenHome)
    if (!maven) {
      addDiagnostic(r, { kind: "env", message: "找不到 Maven：请在偏好设置「代码执行」指定 Maven 目录，或设系统 MAVEN_HOME / PATH" })
      return failAt(r, "build")
    }
    // mode=plain 是普通 Java main，不需要 Hadoop 的原生层与 jar 白名单。
    if (!hadoopHome && !opts.compileOnly && spec.mode !== "plain") {
      addDiagnostic(r, { kind: "env", message: "找不到 Hadoop 发行版：请设系统 HADOOP_HOME（本机提交需要 winutils / hadoop.dll）" })
      return failAt(r, "build")
    }
    const m = await mavenPackage(maven, { workdir, jdk, timeoutMs: opts.timeoutMs, onChunk: opts.onChunk })
    if (m.code !== 0) {
      const lines = String(m.stderr || m.stdout).split(/\r?\n/).filter(x => x.trim()).slice(-30)
      for (const line of lines) addDiagnostic(r, { kind: "maven", message: line })
      return failAt(r, "build")
    }
    classes = path.join(workdir, "target", "classes")
    cp = [spec.mode === "plain" ? "" : classPathOf("", hadoopHome), mavenClasspath(workdir)]
      .filter(Boolean).join(CP_SEP)
    const jar = mavenJarOf(workdir)
    if (jar) r.artifacts.jar = path.join(workdir, "target", jar)
  } else {
    cp = classPathOf(w.classpath, hadoopHome)
    if (!cp) {
      addDiagnostic(r, { kind: "env", message: "找不到 hadoop 客户端 jar：系统 HADOOP_HOME 须指向完整发行版（含 share/hadoop），或在作业段 classpath 里写 jar 位置" })
      return failAt(r, "build")
    }
    const srcs = fileNames.map(n => path.join(workdir, "src", n))
    const c = await compile(jdk, cp, classes, srcs, { onChunk: opts.onChunk })
    if (c.code !== 0) {
      // project 档零织入：javac 的 file:line 就是学生行号，不经 remap——只把沙箱绝对路径
      // 改写成工程内相对路径（学生看到 WordCountReducer.java:12，不是 .mdjob 里的一长串）
      const srcRoot = path.join(workdir, "src") + path.sep
      const lines = spec.scaffold === "project"
        ? String(c.stderr || c.stdout).split(/\r?\n/).filter(x => x.trim())
          .map(x => x.split(srcRoot).join("").split(`${workdir}/src/`).join(""))
        : remap(w, c.stderr || c.stdout)
      for (const line of lines) addDiagnostic(r, { kind: "javac", message: line })
      return failAt(r, "build")
    }
    if (spec.mode !== "unit") {          // unit 模式不出 jar：classes 直启 MdUnitDriver
      const jarPath = path.join(workdir, w.jar)
      const j = await pack(jdk, jarPath, w.mainClass, classes)
      if (j.code !== 0) {
        for (const line of (j.stderr || j.stdout).split("\n").filter(Boolean)) addDiagnostic(r, { kind: "jar", message: line })
        return failAt(r, "build")
      }
      r.artifacts.jar = jarPath
    }
  }
  if (opts.compileOnly) return r

  // submit：后端按 mode 分派（yarn 属 M6，先如实报未实现）
  let s
  if (spec.mode === "unit") {
    s = await runUnit(w, { workdir, jdk, cp, timeoutMs: opts.timeoutMs, onChunk: opts.onChunk, onStage: opts.onStage })
  } else if (spec.mode === "local") {
    s = await submit(w, { workdir, jdk, hadoopHome, cp, classesDir: classes, timeoutMs: opts.timeoutMs, onChunk: opts.onChunk, onStage: opts.onStage })
  } else if (spec.mode === "plain") {
    s = await submitPlain(w, { workdir, jdk, cp, classesDir: classes, timeoutMs: opts.timeoutMs, onChunk: opts.onChunk, onStage: opts.onStage })
  } else {
    addDiagnostic(r, { kind: "backend", message: `mode=${spec.mode} 的执行后端尚未实现（yarn 属 M6）` })
    return failAt(r, "submit")
  }
  r.artifacts.output = s.outDir
  r.job = {
    counters: parseCounters(s.stdout),   // observe（M4）：本地提交的 Counters 段；unit 恒 {}
    durationMs: s.durationMs,
    outputFiles: s.outputFiles.map(f => f.path),
    bytes: s.bytes,
    code: s.code, stdout: s.stdout, stderr: s.stderr,
  }
  if (s.code !== 0) return failAt(r, "submit")

  // asserts（M4）：逐条核对，失败记录照收、stage="assert"——只报事实不算分
  const records = runAsserts(spec, { workdir, job: r.job, w })
  for (const rec of records) addAssert(r, rec)
  const failed = records.filter(rec => rec.passed === false)
  if (failed.length) {
    addDiagnostic(r, { kind: "assert", message: `断言未全通过：${failed.map(f => f.kind).join("、")}` })
    return failAt(r, "assert")
  }
  return r
}

/**
 * 文档入口：collect → 门禁（spec 层问题 → stage "spec"，块层问题 → stage "collect"）→ execute。
 * 整工程档（目录外置）在此收外部工程目录（docDir + job.projectDir）。
 * @param {string} md 讲义全文
 * @param {object} opts 同 execute，另支持 { id? }（覆盖从 name 派生的作业标识）、
 *        { docPath? }（lab 缺 name 时 id 取讲义文件名；固定运行目录也由它派生）
 */
const runDoc = async (md, opts = {}) => {
  const parsed = parseDoc(md)
  const docName = opts.docPath ? path.basename(String(opts.docPath)).replace(/\.[^.]*$/, "") : undefined
  const job = jobSpecOf(parsed, { id: opts.id, docName })
  const r = emptyReport(job.spec ?? undefined)
  r.kind = job.spec?.kind ?? parsed.kind ?? null
  const specProblems = [...(parsed.problems ?? []), ...job.problems]
  if (specProblems.length) {
    for (const p of specProblems) addDiagnostic(r, { kind: "spec", message: p })
    return failAt(r, "spec")
  }
  if (job.blockProblems.length) {
    for (const p of job.blockProblems) addDiagnostic(r, { kind: "collect", message: p })
    return failAt(r, "collect")
  }
  if (job.spec.scaffold === "project") {
    if (job.spec.job.build === "maven") {
      // Maven 档：讲义里的 file= 围栏就是工程本身；Java 文件同时喂给 validate 做主类探测。
      // 没有 projectDir，requires 在 spec 层已被拒，不存在外部骨架依赖。
      opts.projectFiles = (job.spec.fixtures ?? []).filter(f => /\.java$/i.test(f.path))
    } else {
      const dir = path.resolve(opts.docDir ?? process.cwd(), job.spec.job.projectDir ?? ".")
      const c = collectProjectDir(dir)
      if (c.problems.length) {
        for (const p of c.problems) addDiagnostic(r, { kind: "collect", message: p })
        return failAt(r, "collect")
      }
      opts.projectFiles = c.files
      // §3.6 骨架依赖前置检查：实验 2+ 的讲义显式声明依赖实验 1 自建的骨架，
      // 缺了就回实验 1，不进编译提交（这里拦，validate/javac 都还没开始）
      const req = checkRequires(job.spec.requires, { files: c.files, dir })
      if (req.length) {
        for (const p of req) addDiagnostic(r, { kind: "requires", message: p })
        return failAt(r, "collect")
      }
    }
  }
  return execute(job.spec, opts)
}

module.exports = { execute, runDoc, parseDoc, jobSpecOf, weaveBody, remap }
