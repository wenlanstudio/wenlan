"use strict"
/**
 * JobSpec——作业执行器的唯一输入契约（docs/MR-EXECUTOR.md §4.1）。
 *
 * 职责边界：把外部给的任意形状（lab:/mr: front-matter、未来 TEACHING-SPEC 载荷围栏
 * 的归一产物）收拢成一份**带默认值的合法 JobSpec**。词汇封闭：未知键一律记 problem
 * 不静默（无歧义原则）。纯函数零 I/O——不碰文件系统、不碰 Hadoop；学生源码的收集
 * （collect）与代码语义校验（validate/）分属后续里程碑，这里只管形状与在场性。
 *
 * 文档词汇两级（2026-12-05 裁决，mr-job: 退役）：
 *   lab:   基础可判分实验——lang（绑定按语言封闭，当前实现 java）+ 整工程（file= 物化
 *          或外置 projectDir）+ build + entry + input/output + golden/asserts（基础断言）。
 *          内部派生 scaffold="project"、mode="plain"（纯 JVM 跑 main，不牵 Hadoop）。
 *   mr:    MR 扩展 = lab 字段 + scaffold（body/method/class 片段织入，省略=整工程）+
 *          mode（unit/local/yarn，省略=local）+ types/combine/jar/imports/classpath +
 *          counter 断言。mainClass 在文档词汇里叫 entry（语言中性的「入口」）。
 *
 * types 按 scaffold 定必填集（2026-11-13 裁决）：
 *   body/method  map-out/out 必填——骨架生成的依据与签名校验的基准，学生片段里
 *                没有类型信息可推断；in 默认 LongWritable, Text（TextInputFormat 标准位）
 *   class        types 可选——类型已在学生代码里，可回读弱化
 *   整工程        零织入——job 只认 projectDir（build=javac 时必填，目录外置；相对讲义
 *                目录，新布局允许单层 ../ 指向同级 code/）/build（javac|maven，默认 javac）
 *                /entry（可省，validate 主类探测）/input/output，骨架词汇出现即 problem。
 *                build=maven 时工程来自讲义 file= 围栏，禁 projectDir / requires。
 *
 * 框架族边界：asserts kind 集合可随 specVersion 扩展（平行族 lib/spark/ 复用骨架），
 * 当前未知 kind 仍报 problem。
 */
const { badRelPath } = require("../fences")

/**
 * project 档的工程目录：默认仍是讲义目录内的相对路径；课程工作区新布局里讲义在
 * `{course}/doc/`、工程是同级那一个 `{course}/code/`，故额外放行**单层** `../`。
 * 只放一层是硬边界——讲义来自服务端，不能借 `../../` 把 collect 引到任意目录去读/
 * 打包系统里的 .java。段内再出现 `..`、`.`、绝对路径、盘符一律拒。
 */
const badProjectDir = p => {
  if (typeof p !== "string" || !p.trim()) return true
  if (/^[\\/]/.test(p) || /^[A-Za-z]:/.test(p)) return true
  const parts = p.trim().split(/[\\/]/).filter(Boolean)
  let ups = 0
  while (parts[0] === "..") { parts.shift(); ups++ }
  return ups > 1 || !parts.length || parts.some(s => s === ".." || s === ".")
}

// 内部档位/后端轴（JobSpec 契约层，含派生值 project/plain——文档词汇不再暴露它们）
const SCAFFOLDS = ["body", "method", "class", "project"]
const MODES = ["unit", "local", "plain", "yarn"]
// 文档词汇层（lab:/mr: front-matter 可写的值）：project 由「省略 scaffold」表达，plain 已退役
const DOC_SCAFFOLDS = ["body", "method", "class"]
const DOC_MODES = ["unit", "local", "yarn"]
// lab 的语言绑定：枚举按语言封闭（build 语义/工具链/运行命令都由绑定定义），未实现的绑定诚实点名
const IMPLEMENTED_LANGS = ["java"]
const SOURCE_ROLES = ["map", "combine", "partition", "reduce", "driver"]
const KNOWN_TOP = new Set(["specVersion", "id", "scaffold", "mode", "job", "sources", "fixtures", "golden", "asserts", "requires", "limits"])
const KNOWN_JOB = new Set(["name", "types", "combine", "input", "output", "jar", "imports", "classpath", "mainClass", "projectDir", "build"])
// 文档词汇：lab 是基础键集；mr = lab（去掉 lang/entry 换回内部命名）+ 扩展键
const KNOWN_LAB = new Set(["lang", "name", "build", "projectDir", "entry", "input", "output", "golden", "asserts", "requires"])
const KNOWN_MR = new Set(["scaffold", "mode", "types", "combine", "jar", "imports", "classpath", "name", "build", "projectDir", "entry", "input", "output", "golden", "asserts", "requires"])
const MR_ONLY_KEYS = ["scaffold", "mode", "types", "combine", "jar", "imports", "classpath"]
const BUILDS = ["javac", "maven"]
const KNOWN_TYPES = new Set(["in", "map-out", "out"])
const KNOWN_LIMITS = new Set(["timeoutMs", "maxOutputBytes"])
const ASSERT_KINDS = ["match-output", "counter", "check-file", "static-rule"]
// TEACHING-SPEC v0 断言词汇的归一处：check-file 原样收、check-code 降级 static-rule
// （代码比对归服务端，执行器只做禁用 API 类静态规则）、match-output 收 run/path/stdin/expected
const KNOWN_ASSERT_KEYS = {
  "match-output": new Set(["kind", "run", "path", "stdin", "expected"]),
  counter: new Set(["kind", "name", "gte", "lte", "eq"]),
  "check-file": new Set(["kind", "path", "mode"]),
  "static-rule": new Set(["kind", "rule", "pattern"]),
}
const GOLDEN_COMPARES = ["exact", "sorted-lines"]
const DEFAULT_LIMITS = { timeoutMs: 20000, maxOutputBytes: 1048576 }

const isStr = v => typeof v === "string"
const nonEmpty = v => isStr(v) && v.trim() !== ""

/** 泛型槽位：'A, B' | ['A','B'] → ['A','B'] */
const typeList = (v, label, problems, origin) => {
  const parts = (Array.isArray(v) ? v : String(v).split(","))
    .map(s => String(s).trim())
    .filter(Boolean)
  if (!parts.length) problems.push(`${origin}：${label} 不能为空`)
  return parts
}

const strList = (v, label, problems, origin) => {
  if (v === undefined) return []
  if (!Array.isArray(v)) { problems.push(`${origin}：${label} 须为字符串数组`); return [] }
  return v.map(s => {
    if (!isStr(s)) problems.push(`${origin}：${label} 元素须为字符串`)
    return String(s)
  }).filter(s => s.trim())
}

const normalizeTypes = (raw, scaffold, problems, origin) => {
  if (raw === undefined) {
    if (scaffold === "class") return null        // class 档回读弱化：无 types 也合法
    problems.push(`${origin}：types 必填（body/method 档骨架生成的依据）`)
    return null
  }
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) {
    problems.push(`${origin}：types 须为映射`)
    return null
  }
  const types = {}
  for (const key of Object.keys(raw)) {
    if (!KNOWN_TYPES.has(key)) problems.push(`${origin}：未知 types 键 “${key}”（可用：${[...KNOWN_TYPES].join(" / ")}）`)
  }
  for (const key of ["in", "map-out", "out"]) {
    if (raw[key] === undefined) {
      if (key === "in") { types.in = ["LongWritable", "Text"]; continue }
      if (scaffold === "class") continue         // class 档槽位可缺，validate 回读学生代码
      problems.push(`${origin}：types.${key} 必填（body/method 档）`)
      continue
    }
    types[key] = typeList(raw[key], `types.${key}`, problems, origin)
  }
  return Object.keys(types).length ? types : null
}

const normalizeJob = (raw, scaffold, problems, origin) => {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) {
    problems.push(`${origin}：job 必填（作业骨架声明）`)
    return null
  }
  const job = {}
  for (const key of Object.keys(raw)) {
    if (!KNOWN_JOB.has(key)) problems.push(`${origin}：未知 job 键 “${key}”（可用：${[...KNOWN_JOB].join(" / ")}）`)
  }
  const build = raw.build ?? "javac"
  if (!BUILDS.includes(build)) problems.push(`${origin}：job.build 须为 ${BUILDS.join(" / ")}，收到 “${build}”`)
  job.build = build
  if (scaffold === "project") {
    for (const key of ["types", "combine", "imports", "classpath"]) {
      if (raw[key] !== undefined) problems.push(`${origin}：整工程档零织入，${key} 无意义`)
    }
    // entry 可省——省略时由 validate 主类探测（扫 public static void main，draft §5 L4）
    job.mainClass = raw.mainClass
    if (build === "maven") {
      // Maven 档的工程由讲义里的 file= 围栏物化进沙箱，不再读外部工程目录：
      // 两个来源并存会让「编译的到底是哪份代码」失去唯一答案。
      if (raw.projectDir !== undefined) problems.push(`${origin}：build=maven 从 file= 围栏物化工程，projectDir 不可同时写`)
    } else {
      if (!nonEmpty(raw.projectDir)) problems.push(`${origin}：build=javac 的整工程档 projectDir 必填（学生工程目录，相对讲义目录）`)
      else if (badProjectDir(raw.projectDir)) problems.push(`${origin}：projectDir 须为讲义目录内相对路径、或单层 ../ 指向同级工程：${raw.projectDir}`)
      job.projectDir = raw.projectDir
    }
  } else {
    if (raw.build !== undefined) problems.push(`${origin}：build 仅整工程档可写`)
    if (raw.projectDir !== undefined) problems.push(`${origin}：projectDir 仅整工程档可写`)
    if (!nonEmpty(raw.name)) problems.push(`${origin}：name 必填（片段档：类名契约 {name}Mapper 等的依据）`)
    job.name = raw.name
    const types = normalizeTypes(raw.types, scaffold, problems, origin)
    if (types) job.types = types
    const combine = raw.combine ?? ""
    if (combine !== "" && combine !== "reduce") problems.push(`${origin}：combine 仅支持 reduce（复用 Reducer）或空，收到 “${combine}”`)
    job.combine = combine
    job.imports = strList(raw.imports, "imports", problems, origin)
    if (raw.classpath !== undefined && !isStr(raw.classpath)) problems.push(`${origin}：classpath 须为字符串`)
    job.classpath = isStr(raw.classpath) ? raw.classpath : ""
    if (raw.mainClass !== undefined) problems.push(`${origin}：entry 仅整工程档可写（片段档的入口由骨架生成）`)
  }
  // input/output 全档必填：片段档是骨架 Driver 的 argv，整工程是提交 argv 本身
  for (const key of ["input", "output"]) {
    if (!nonEmpty(raw[key])) { problems.push(`${origin}：${key} 必填`); continue }
    if (badRelPath(raw[key])) problems.push(`${origin}：${key} 须为章工作目录内的相对路径：${raw[key]}`)
    job[key] = raw[key]
  }
  job.jar = nonEmpty(raw.jar) ? raw.jar : (scaffold === "project" ? "job.jar" : `${String(raw.name ?? "job").toLowerCase()}.jar`)
  return job
}

const normalizeSources = (raw, scaffold, problems, origin) => {
  if (raw === undefined) return []             // spec 层不要求在场——sources 由 collect 收集（M1）
  if (!Array.isArray(raw)) { problems.push(`${origin}：sources 须为数组`); return [] }
  if (scaffold === "project" && raw.length) problems.push(`${origin}：project 档源码由 collect 从目录/围栏收集，spec.sources 须为空`)
  return raw.map((s, i) => {
    const at = `${origin}：sources[${i}]`
    if (!s || typeof s !== "object" || Array.isArray(s)) { problems.push(`${at} 须为对象`); return null }
    if (!SOURCE_ROLES.includes(s.role)) problems.push(`${at}：role 须为 ${SOURCE_ROLES.join(" / ")}，收到 “${s.role}”`)
    if (!nonEmpty(s.code)) problems.push(`${at}：code 必填`)
    if (s.file !== undefined && badRelPath(s.file)) problems.push(`${at}：file 须为相对路径：${s.file}`)
    return { role: s.role, code: s.code, ...(s.file !== undefined ? { file: s.file } : {}) }
  }).filter(Boolean)
}

const normalizeFixtures = (raw, problems, origin) => {
  if (raw === undefined) return []
  if (!Array.isArray(raw)) { problems.push(`${origin}：fixtures 须为数组`); return [] }
  return raw.map((f, i) => {
    const at = `${origin}：fixtures[${i}]`
    if (!f || typeof f !== "object" || Array.isArray(f)) { problems.push(`${at} 须为对象`); return null }
    if (!nonEmpty(f.path) || badRelPath(f.path)) { problems.push(`${at}：path 须为章工作目录内的相对路径：${f.path ?? "(空)"}`); return null }
    if (!isStr(f.content)) { problems.push(`${at}：content 须为字符串`); return null }
    return { path: f.path, content: f.content }
  }).filter(Boolean)
}

const normalizeGolden = (raw, problems, origin) => {
  if (raw === undefined) return null
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) { problems.push(`${origin}：golden 须为映射`); return null }
  if (!nonEmpty(raw.path) || badRelPath(raw.path)) { problems.push(`${origin}：golden.path 须为章工作目录内的相对路径：${raw.path ?? "(空)"}`); return null }
  if (!isStr(raw.content)) { problems.push(`${origin}：golden.content 须为字符串`); return null }
  const compare = raw.compare ?? "exact"
  if (!GOLDEN_COMPARES.includes(compare)) problems.push(`${origin}：golden.compare 须为 ${GOLDEN_COMPARES.join(" / ")}，收到 “${compare}”`)
  return { path: raw.path, content: raw.content, compare }
}

const normalizeAsserts = (raw, problems, origin) => {
  if (raw === undefined) return []
  if (!Array.isArray(raw)) { problems.push(`${origin}：asserts 须为数组`); return [] }
  return raw.map((a, i) => {
    const at = `${origin}：asserts[${i}]`
    if (!a || typeof a !== "object" || Array.isArray(a)) { problems.push(`${at} 须为对象`); return null }
    if (!ASSERT_KINDS.includes(a.kind)) {
      problems.push(`${at}：未知断言 kind “${a.kind}”（可用：${ASSERT_KINDS.join(" / ")}）`)
      return null
    }
    const known = KNOWN_ASSERT_KEYS[a.kind]
    for (const key of Object.keys(a)) {
      if (!known.has(key)) problems.push(`${at}：${a.kind} 断言未知键 “${key}”`)
    }
    if (a.kind === "counter") {
      if (!nonEmpty(a.name)) problems.push(`${at}：counter.name 必填`)
      const th = ["gte", "lte", "eq"].filter(k => a[k] !== undefined)
      if (th.length !== 1) problems.push(`${at}：counter 须恰一个阈值 gte/lte/eq`)
      else if (typeof a[th[0]] !== "number") problems.push(`${at}：counter.${th[0]} 须为数字`)
    } else if (a.kind === "check-file") {
      if (!nonEmpty(a.path) || badRelPath(a.path)) problems.push(`${at}：check-file.path 须为章工作目录内的相对路径：${a.path ?? "(空)"}`)
      const mode = a.mode ?? "present"
      if (mode !== "present" && mode !== "absent") problems.push(`${at}：check-file.mode 须为 present / absent，收到 “${mode}”`)
      return { kind: a.kind, path: a.path, mode }
    } else if (a.kind === "static-rule") {
      if (!nonEmpty(a.rule)) problems.push(`${at}：static-rule.rule 必填（如禁用 API 规则名）`)
    }
    return { ...a }
  }).filter(Boolean)
}

/**
 * TEACHING-SPEC §3.6 骨架依赖：project 档讲义显式声明实验 2+ 依赖的骨架
 * `requires: [class=WordCountMapper, file=pom.xml]`。
 * 只收两种动词、精确值；class= 是类名（姓名包名无关），file= 是工程内相对路径
 * （禁 `..` 逃逸；比 job.projectDir 更严——后者另有单层 `../` 例外）。
 * 非 project 档写了即 problem——零织入档没有「学生自建工程」这个实体，
 * 声明依赖是无意义的空承诺。
 */
const normalizeRequires = (raw, scaffold, problems, origin) => {
  if (raw === undefined) return []
  if (!Array.isArray(raw)) { problems.push(`${origin}：requires 须为字符串数组（- class=… / - file=…）`); return [] }
  const out = []
  for (const item of raw) {
    if (!isStr(item)) { problems.push(`${origin}：requires 项须为字符串`); continue }
    const text = String(item).trim()
    const m = /^(class|file)=(.*)$/.exec(text)
    if (!m) { problems.push(`${origin}：requires 项须为 class=… 或 file=…，收到 “${text}”`); continue }
    const value = m[2].trim().replace(/^"([^"]*)"$/, "$1").replace(/^'([^']*)'$/, "$1").trim()
    if (!value) { problems.push(`${origin}：requires 项 ${m[1]}= 值为空`); continue }
    if (m[1] === "file" && badRelPath(value)) { problems.push(`${origin}：requires 的 file= 须为工程内相对路径：${value}`); continue }
    out.push({ kind: m[1], value })
  }
  if (out.length && scaffold !== "project") {
    problems.push(`${origin}：requires 仅整工程档可写（骨架在学生自建工程里），当前 scaffold=${scaffold}`)
  }
  return out
}

const normalizeLimits = (raw, problems, origin) => {
  const limits = { ...DEFAULT_LIMITS }
  if (raw === undefined) return limits
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) { problems.push(`${origin}：limits 须为映射`); return limits }
  for (const key of Object.keys(raw)) {
    if (!KNOWN_LIMITS.has(key)) problems.push(`${origin}：未知 limits 键 “${key}”（可用：${[...KNOWN_LIMITS].join(" / ")}）`)
    else if (typeof raw[key] !== "number" || raw[key] <= 0) problems.push(`${origin}：limits.${key} 须为正数`)
    else limits[key] = raw[key]
  }
  return limits
}

/**
 * 归一外部输入为合法 JobSpec。任何问题（未知键/缺必填/非法值）都进 problems 且
 * ok:false——不做部分修复，避免半合法 spec 流进后续阶段。
 * @returns {{ok: boolean, spec?: object, problems: string[]}}
 */
const normalizeJobSpec = (input, { origin = "spec" } = {}) => {
  const src = input && typeof input === "object" && !Array.isArray(input) ? input : null
  if (!src) return { ok: false, problems: [`${origin}：JobSpec 须为对象`] }
  const problems = []
  for (const key of Object.keys(src)) {
    if (!KNOWN_TOP.has(key)) problems.push(`${origin}：未知键 “${key}”（可用：${[...KNOWN_TOP].join(" / ")}）`)
  }
  const specVersion = src.specVersion ?? 1
  if (specVersion !== 1) problems.push(`${origin}：specVersion 仅支持 1，收到 ${JSON.stringify(specVersion)}`)
  if (!nonEmpty(src.id)) problems.push(`${origin}：id 必填（作业标识）`)
  const scaffold = src.scaffold ?? "project"
  if (!SCAFFOLDS.includes(scaffold)) problems.push(`${origin}：scaffold 须为 ${DOC_SCAFFOLDS.join(" / ")}（省略 = 整工程），收到 “${scaffold}”`)
  const mode = src.mode ?? "local"
  if (!MODES.includes(mode)) problems.push(`${origin}：mode 须为 ${DOC_MODES.join(" / ")}（省略 = local），收到 “${mode}”`)

  const job = normalizeJob(src.job, scaffold, problems, origin)
  // plain（内部派生值，文档词汇已退役）= 纯 JVM 跑 main，只允许整工程档
  if (mode === "plain" && scaffold !== "project") {
    problems.push(`${origin}：mode=plain 仅用于整工程档（纯 JVM 跑 entry）`)
  }
  const sources = normalizeSources(src.sources, scaffold, problems, origin)
  const fixtures = normalizeFixtures(src.fixtures, problems, origin)
  const golden = normalizeGolden(src.golden, problems, origin)
  const asserts = normalizeAsserts(src.asserts, problems, origin)
  const requires = normalizeRequires(src.requires, scaffold, problems, origin)
  if (job?.build === "maven" && requires.length) {
    problems.push(`${origin}：build=maven 的代码来自讲义 file= 围栏，requires（外部工程骨架依赖）无意义`)
  }
  const limits = normalizeLimits(src.limits, problems, origin)

  if (problems.length) return { ok: false, problems }
  return { ok: true, spec: { specVersion, id: src.id, scaffold, mode, job, sources, fixtures, golden, asserts, requires, limits }, problems }
}

/** fm 的 asserts 走 kv 串列表（与围栏标注串同风格：`- kind=check-file path=src/X.java`）；
 *  已是对象的条目原样过（直接调 normalizeJobSpec 的调用方）。非 kv 串原样交 spec 报 problem。 */
const parseAssertLines = raw => {
  if (!Array.isArray(raw)) return raw
  return raw.map(item => {
    if (typeof item !== "string") return item
    const obj = {}
    for (const tok of item.trim().split(/\s+/)) {
      const eq = /^([A-Za-z][\w-]*)=(.*)$/.exec(tok)
      if (!eq) return item
      obj[eq[1]] = eq[2]
    }
    return obj
  })
}

/**
 * `lab:` / `mr:` front-matter（collect.readJobFm 的产出）→ JobSpec：
 * 按 kind 分封闭键集（lab 基础键集 / mr 扩展键集，见 KNOWN_LAB/KNOWN_MR），golden/
 * asserts/requires 直通契约顶层（asserts 为 kv 串列表，就地解析），其余键归内部 job，
 * `entry` 翻译成契约层的 mainClass；id 从 name 派生（小写），缺省取讲义文件名；
 * sources 留空——片段由 collect 从围栏收，整工程由 collectProjectDir 从外部目录收。
 * 内部派生：lab → scaffold="project" + mode="plain"（复用既有整工程/纯 JVM 代码路径）；
 * mr → 显式值直通、缺省补 project/local。`mr-job:` 不再被识别（2026-12-05 退役，无兼容）。
 */
const specFromFrontMatter = (fm, { id, kind, docName } = {}) => {
  const fmObj = fm && typeof fm === "object" && !Array.isArray(fm) ? fm : {}
  if (kind !== "lab" && kind !== "mr") {
    return { ok: false, problems: ["作业段缺失（lab: 或 mr:）——runDocument 只收作业文档"] }
  }
  const origin = `${kind}:`
  const problems = []
  // 文档词汇封闭：未知键 + kind 专属键误用，都在 FM 层点名（用作者视角的键名）
  const known = kind === "lab" ? KNOWN_LAB : KNOWN_MR
  for (const key of Object.keys(fmObj)) {
    if (!known.has(key)) problems.push(`${origin}：未知键 “${key}”（可用：${[...known].join(" / ")}）`)
  }
  if (kind === "lab") {
    for (const key of MR_ONLY_KEYS) {
      if (fmObj[key] !== undefined) problems.push(`${origin}：${key} 仅 mr: 段可写（lab 是基础实验词汇）`)
    }
  } else if (fmObj.lang !== undefined) {
    problems.push(`${origin}：lang 仅 lab: 段可写（mr 固定 Java）`)
  }

  const assertLines = parseAssertLines(fmObj.asserts)
  if (kind === "lab" && Array.isArray(assertLines)) {
    for (const a of assertLines) {
      if (a && typeof a === "object" && !Array.isArray(a) && a.kind === "counter") {
        problems.push(`${origin}：counter 断言仅 mr: 段可写（Hadoop 作业计数器）`)
      }
    }
  }

  const { scaffold, mode, golden, asserts, requires, ...rest } = fmObj
  const jobRest = { ...rest }
  const entry = jobRest.entry
  delete jobRest.entry
  if (entry !== undefined) jobRest.mainClass = entry

  let idv = id
  if (idv === undefined && nonEmpty(jobRest.name)) idv = String(jobRest.name).toLowerCase()
  if (idv === undefined && nonEmpty(docName)) idv = String(docName).toLowerCase()

  let scaffoldIn
  let modeIn
  if (kind === "lab") {
    if (!nonEmpty(jobRest.lang)) {
      problems.push(`${origin}：lang 必填（当前实现：${IMPLEMENTED_LANGS.join(" / ")}）`)
    } else if (!IMPLEMENTED_LANGS.includes(jobRest.lang)) {
      problems.push(`${origin}：语言绑定未实现：${jobRest.lang}（当前实现：${IMPLEMENTED_LANGS.join(" / ")}）`)
    }
    delete jobRest.lang
    scaffoldIn = "project"
    modeIn = "plain"                                 // 纯 JVM 跑 entry，不牵 Hadoop 提交
  } else {
    if (fmObj.scaffold === "project") problems.push(`${origin}：scaffold 省略即整工程，project 不再是显式档`)
    else if (fmObj.scaffold !== undefined && !DOC_SCAFFOLDS.includes(fmObj.scaffold)) {
      problems.push(`${origin}：scaffold 须为 ${DOC_SCAFFOLDS.join(" / ")}（省略 = 整工程），收到 “${fmObj.scaffold}”`)
    }
    if (fmObj.mode === "plain") problems.push(`${origin}：mode=plain 已退役——lab: 段就是原 plain`)
    else if (fmObj.mode !== undefined && !DOC_MODES.includes(fmObj.mode)) {
      problems.push(`${origin}：mode 须为 ${DOC_MODES.join(" / ")}（省略 = local），收到 “${fmObj.mode}”`)
    }
    scaffoldIn = DOC_SCAFFOLDS.includes(fmObj.scaffold) ? fmObj.scaffold : "project"
    modeIn = DOC_MODES.includes(fmObj.mode) ? fmObj.mode : "local"
  }

  const out = normalizeJobSpec({
    id: idv,
    scaffold: scaffoldIn,
    mode: modeIn,
    job: jobRest,
    golden,
    asserts: assertLines,
    requires,
    sources: [],
  }, { origin })
  // FM 层问题（键封闭/kind 误用/lang/counter）与契约层问题合并——层各管各的，都得点名
  const allProblems = [...problems, ...out.problems]
  if (problems.length || !out.ok) return { ok: false, problems: allProblems }
  out.spec.kind = kind
  return out
}

module.exports = { DOC_SCAFFOLDS, DOC_MODES, IMPLEMENTED_LANGS, SOURCE_ROLES, normalizeJobSpec, specFromFrontMatter }
