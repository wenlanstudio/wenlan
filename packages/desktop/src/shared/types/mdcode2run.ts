/**
 * mdcode2run（git 依赖 wenlanstudio/mdcode2run）引擎 ↔ 宿主之间的 IPC 契约类型。
 *
 * 引擎是无头 Node 库，跑在 main 进程（渲染进程全沙箱起不了子进程）；这里只放
 * 过 IPC 边界的形状——块清单、章、结果契约、执行日志条目、推送事件。引擎内部
 * ctx / fences 等不可序列化对象不出 main。
 */

/** 引擎 parse() 的块视图（不含 code 正文——渲染端手里就有 md）。行号 0 基。 */
export interface Md2rBlockInfo {
  index: number
  /** 围栏 info-string 的语言标签（原样小写）。 */
  lang: string
  /** 围栏 info-string 全文（原样，如 `properties file=user@node2:/abs/path`）。 */
  info: string
  /** 语言族（python/java/shell/mysql/hive），不支持为 null。 */
  family: string | null
  /** 语言是否受支持（family 非空）。 */
  supported: boolean
  /** 可执行（支持语言 + 可跑角色 + 无标注冲突；mr 文档的管线自营块恒 false）。 */
  runnable: boolean
  /** 围栏开启行（0 基）。 */
  line: number
  /** 围栏闭合后的下一行（0 基、不含）。 */
  end: number
  /** 块角色：code | demo | setup | file | invalid。 */
  role: 'code' | 'demo' | 'setup' | 'file' | 'invalid'
  /** job 执行模式（异步启动 + 日志流 + 可终止）。 */
  job: boolean
  /** file= 物化的相对路径（file 角色时）。 */
  file: string | undefined
  /** file= 的作用域：chapter = 章临时目录；document = 相对文档所在目录（../）。 */
  fileScope: 'chapter' | 'document'
  /** 块级断言标注（expect=），非断言块为 undefined。 */
  expect: string | undefined
  /** 标注问题（未知/重复/冲突）；非空块只展示不执行。 */
  problems: string[]
  /** mr 文档：stage 片段的阶段名（map/reduce/combine/partition/driver），非片段恒 null。 */
  stage: string | null
  /** mr 文档：管线自营块（stage 片段 / job 提交块）——由 runDocument 消费，块级 ▶ 收口。 */
  mrOwned: boolean
}

/** 章（h1 = 会话边界 = 重放范围）。 */
export interface Md2rChapterInfo {
  title: string
  /** h1 行（0 基）；隐式首章为 -1。 */
  line: number
  /** 归属本章的围栏开启行（0 基，升序）。 */
  fenceLines: number[]
}

/** front-matter 视图（preset、title 等顶层标量 + code-exec 段）。 */
export interface Md2rFrontMatter {
  top: Record<string, string>
  codeExec: Record<string, unknown>
}

export interface Md2rParseResult {
  blocks: Md2rBlockInfo[]
  chapters: Md2rChapterInfo[]
  fm: Md2rFrontMatter
  /** 文档体裁：mr = front-matter 带 mr-job: 段的 MapReduce 作业文档（docs/MR-EXECUTOR.md）。 */
  kind: 'mr' | 'lab' | 'generic'
}

/**
 * 章会话信息（run 结果里的投影）：会话族（java/python）由引擎 sessionRun.decorate
 * 带 ran/total/stale 等 HUD 字段；一次性族（shell/powershell/mysql/hive/file/job）由
 * 记账时补一个只装 seq 的壳——所有族执行后宿主都能显示「▶ ran #N」（章内序号）。
 */
export interface Md2rSessionInfo {
  seq?: number
  /** 会话族 HUD：本章已跑块数 / 可跑块总数 / 过期块数 / 是否重放。 */
  ran?: number
  total?: number
  stale?: number
  replayed?: boolean
}

/** 作业句柄的序列化投影——stop 函数留在 main，经 mt::mdcode2run::job-stop 调。 */
export interface Md2rJobInfo {
  id: string
}

/** 结果契约（引擎与宿主之间唯一的墙；上三层不认识具体语言）。 */
export interface Md2rRunResult {
  ok: boolean
  kind: string
  stdout: string
  text: string
  error?: string
  /** query 原型的结构化行列。 */
  rows?: unknown[]
  /** 图捕获（base64 data URL 或文件路径，由 runner 决定）。 */
  images?: string[]
  /** pyecharts shim 产出的交互 ECharts 图（option 为 JSON 串；w/h 是 InitOpts 画布尺寸）。 */
  echarts?: Md2rEchartsPayload[]
  session?: Md2rSessionInfo
  job?: Md2rJobInfo
}

/** 单张 pyecharts 图：宿主用真 echarts 挂活实例渲染（结构化克隆安全，纯文本无函数值）。 */
export interface Md2rEchartsPayload {
  w: string
  h: string
  option: string
}

/** 执行日志条目（全文档 ▶ 序列，n 全文档递增）。 */
export interface Md2rJournalEntry {
  n: number
  family: string
  line: number
  hash: string
  ok: boolean
  ts: number
  /** 执行来源：run / replay / trace。 */
  src: string
}

/** 作业完成结局（job.done 兑现值）。 */
export interface Md2rJobOutcome {
  code?: number
  signal?: string | null
  killed?: boolean
  durationMs?: number
  error?: string
}

/**
 * mr 执行器（runDocument）的 RunReport——文档级结果契约，原样过 IPC（全 JSON 安全）。
 * 形状权威 = mdcode2run docs/MR-EXECUTOR.md §4.3；stage ∈ spec|collect|scaffold|validate|
 * build|submit|assert + 成功终态 done。
 */
export interface Md2rDiagnostic {
  level: 'error' | 'warn' | 'info'
  kind: string
  message: string
  file?: string
  line?: number
  /** 回映后的学生行号（织入产物的 file/line 之外的面向作者坐标）。 */
  studentLine?: number
}

export interface Md2rAssertRecord {
  kind: string
  passed: boolean
  expected?: string
  actual?: string
}

export interface Md2rRunReport {
  ok: boolean
  stage: string
  /** 作业体裁：lab（基础实验）/ mr（MR 扩展）；失败早于 spec 归一时为 null */
  kind: 'mr' | 'lab' | null
  id: string
  scaffold: string
  mode: string
  diagnostics: Md2rDiagnostic[]
  asserts: Md2rAssertRecord[]
  job: {
    counters: Record<string, number>
    durationMs: number
    outputFiles: string[]
    bytes: number
    code?: number
    stdout?: string
    stderr?: string
  } | null
  artifacts: {
    workdir?: string
    sources?: string[]
    jar?: string | null
    output?: string
  }
}

/** runDocument 的 invoke 参数（事件流走既有 mt::mdcode2run::event，family="job"）。 */
export interface Md2rRunDocumentOpts {
  docPath: string
  md: string
  timeoutMs?: number
  compileOnly?: boolean
  /** build=maven 的实际路径由宿主注入；未配则由引擎回落 MAVEN_HOME / PATH。 */
  mavenHome?: string
}

/**
 * main → renderer 推送事件（通道 mt::mdcode2run::event）。
 * started/chunk/done 与引擎 EventEmitter 的三事件一一对应；job-done 是
 * 作业异步完成时 main 补推的。
 */
export type Md2rEvent =
  | { docPath: string; type: 'started'; family: string; line: number }
  | {
    docPath: string
    type: 'chunk'
    family: string
    line: number
    stream: string
    text: string
  }
  | {
    docPath: string
    type: 'done'
    family: string
    line: number
    ok: boolean
    duration: number
    error?: string
  }
  | { docPath: string; type: 'job-done'; id: string; outcome: Md2rJobOutcome }

/** journal / trace 的扁平条目：全文档单桶，n 全文档递增；src="document" 是文档级整份作业运行。 */
export interface Md2rTraceEntry {
  n: number
  family: string
  line: number
  hash: string
  ok: boolean
  ts: number
  /** run | replay | trace | document。 */
  src: string
}

// =================================================================
// 引擎层配置（~/.wenlan/mdcode2run.json）：秘密与机器相关参数只放这层，
// 讲义 front-matter 无权指定。设置面板「代码执行环境」读写此 JSON。
// =================================================================

/** 引擎层配置的一族（语言族或 mr 执行器的三路径）。键自由，值标量。 */
export type Md2rEngineFamilyConfig = Record<string, unknown>

/** 引擎层配置全文：family → { KEY: value }。`secrets` 给 preset ${NAME} 取真值。 */
export type Md2rEngineConfig = Record<string, Md2rEngineFamilyConfig>

/**
 * 写回补丁：`null` 是显式删除语义——族值 null = 删整族，键值 null = 删该键。
 * 面板清空输入框、删除废弃段都靠它（旧版 merge 空串删不掉键）。
 */
export type Md2rEngineConfigPatch = Record<string, Md2rEngineFamilyConfig | null>

export type Md2rConfigIssueKind = 'unknownFamily' | 'unknownKey' | 'deprecatedFamily'

export interface Md2rConfigIssue {
  kind: Md2rConfigIssueKind
  family: string
  /** unknownKey 时点名具体键 */
  key?: string
  /** unknownFamily / deprecatedFamily 时的键数 */
  count?: number
}

export interface Md2rConfigSummary {
  /** 已识别族的键数清单（只列落盘文件里存在的族；空文件由面板显示「尚未配置」）。 */
  loaded: { family: string; count: number }[]
  /** 未知族 / 未知键 / 废弃段；渲染端按 i18n 拼文案。 */
  issues: Md2rConfigIssue[]
}

/** 读当前引擎配置（含自动探测打底，如 Python 解释器路径）。 */
export interface Md2rGetEngineConfigResult {
  /** 配置文件的绝对路径（面板展示用，只读）。 */
  path: string
  /** 合并后的引擎配置（探测 + 文件覆盖）。 */
  config: Md2rEngineConfig
  /** 配置文件里原始落盘内容（面板编辑的起点，不含探测结果）。 */
  saved: Md2rEngineConfig
  /** 系统探测到的机器路径（未落盘），供设置页回填空输入框。 */
  detected: { mavenHome: string; hadoopHome: string }
  /** 落盘原文的识别结果：已加载族 / 未知键 / 废弃段（面板回显与黄条）。 */
  summary: Md2rConfigSummary
}

/** 写回引擎配置。merge 到现有文件，不整文件覆盖。 */
export interface Md2rSetEngineConfigResult {
  ok: boolean
  error?: string
  /** 保存成功时带回的最新摘要，面板无需再发一次 IPC。 */
  summary?: Md2rConfigSummary
}

/** 重建已打开文档的引擎实例，让新配置生效（会话会丢）。 */
export interface Md2rReloadEngineConfigResult {
  ok: boolean
  /** 被重建的文档引擎数；0 表示当前没有打开的文档。 */
  count: number
}

/** 预拉取一个 Maven 依赖组的结果（首轮解析下载 jar，之后走本地仓库）。 */
export interface Md2rMavenPrefetchResult {
  group: string
  ok: boolean
  /** 命中缓存（本次没有跑 Maven）。 */
  cached?: boolean
  /** 该组坐标数。 */
  count: number
  error?: string
}

/** 预拉取所有 Maven 依赖组（设置页按钮：备课阶段先把 jar 下载好）。 */
export interface Md2rPrefetchMavenResult {
  ok: boolean
  results: Md2rMavenPrefetchResult[]
  error?: string
}
