"use strict"
/**
 * Maven 语言模块——```mvn:<group> 块的执行策略。
 *
 * 与内置族正交：SQL 围栏（hive/mysql）写 SQL 走 SQL 客户端；mvn:<group> 围栏写 **Java 代码**，
 * 用设置里给该组配的 Maven 坐标解析出 classpath，交给常驻 JShell 执行。标记里的 group
 * 决定用哪份依赖，也决定会话身份——mvn:hive 与 mvn:mysql 各自持有独立的解释器与 classpath，
 * 互不污染（工作目录也按组隔离：JShell 的协议文件放在同一目录会互相覆盖）。
 *
 * 配置优先级：文档 front-matter `code-exec.maven.groups.<group>` > 引擎层 `maven.GROUPS.<group>`。
 * JDK 复用 `java.JAVA_HOME`（与 java 块同一处设置），Maven 走 `maven.MAVEN_HOME` → PATH。
 */
const { inspectJavaHome, runJava } = require("../runners/java")
const { createJShellSession } = require("../runners/java-session")
const { normalizeCoords, resolveMavenClassPath } = require("../runners/maven-deps")
const { SessionManager } = require("../sessions")
const { sessionRun } = require("../session-run")
const { resolveMaxChars } = require("../runners/output-cap")

const PREFIX = "mvn:"
const isMvn = lang => String(lang ?? "").toLowerCase().startsWith(PREFIX)
const groupOf = lang => isMvn(lang) ? String(lang).slice(PREFIX.length).trim().toLowerCase() : ""
const validGroup = group => !!group && /^[\w.-]+$/.test(group)

/** 大小写不敏感取键——front-matter 的设置段大小写由作者决定。 */
const lookupCI = (node, key) => {
  if (!node || typeof node !== "object") return undefined
  const wanted = String(key).toLowerCase()
  for (const [name, value] of Object.entries(node)) {
    if (String(name).toLowerCase() === wanted) return value
  }
  return undefined
}

const create = ({ config = {}, engineConfig = {} } = {}) => {
  const sessions = new SessionManager()
  const maxChars = resolveMaxChars({ maxChars: config.MAX_OUTPUT_CHARS })
  const groups = config.GROUPS ?? {}
  const mavenHome = String(config.MAVEN_HOME ?? "").trim()

  /** JDK 复用 java 块的同一处设置；java.JAVA_HOME 在引擎层 config 里。 */
  const javaHome = () => {
    const declared = String(config.JAVA_HOME ?? "").trim()
    if (declared) return declared
    const shared = String(engineConfig?.java?.JAVA_HOME ?? "").trim()
    return shared || String(process.env.JAVA_HOME ?? "").trim() || null
  }

  /**
   * 一个组的坐标。文档级 front-matter 覆盖全局设置（整组替换，不合并）——讲义可自带版本，
   * 但秘密（仓库凭据）仍只走引擎层，front-matter 无权携带。
   */
  const coordsOf = (group, fm) => {
    const docMaven = fm?.codeExec ? lookupCI(fm.codeExec, "maven") : undefined
    const docGroups = docMaven ? lookupCI(docMaven, "groups") : undefined
    const docRaw = (docGroups && lookupCI(docGroups, group)) ?? (docMaven && lookupCI(docMaven, group))
    const globalRaw = lookupCI(groups, group)
    const raw = docRaw !== undefined && docRaw !== "" ? docRaw : globalRaw
    return normalizeCoords(raw)
  }

  return {
    family: "maven",
    lineable: true,
    // 具体标记是 mvn:<group>，在 index.js::familyOf 按前缀识别；这里只给族名示意。
    langs: ["mvn"],
    mvnGroupOf: groupOf,
    validGroup,

    checkRuntime(ctx) {
      const group = groupOf(ctx?.lang)
      if (!validGroup(group)) {
        return { ok: false, message: "非法 mvn 标记：须写成 mvn:<组名>，如 mvn:hive（组名只含字母数字下划线点横线）" }
      }
      const { coords, problems } = coordsOf(group, ctx?.doc?.fm ?? {})
      if (problems.length) return { ok: false, message: `mvn:${group} 坐标非法：${problems.join("；")}` }
      if (!coords.length) {
        return { ok: false, message: `mvn:${group} 未配置依赖：请在设置页「Maven 依赖组」添加 ${group} 的坐标` }
      }
      const home = javaHome()
      if (!home) return { ok: false, message: "没有可用 JDK：请配 java.JAVA_HOME 或系统 JAVA_HOME（mvn 块需 JDK 11+）" }
      const { javaExe, jshellExe } = inspectJavaHome(home)
      if (!javaExe) return { ok: false, message: `JAVA_HOME 下找不到 java：${home}` }
      if (!jshellExe) return { ok: false, message: `该 JDK 不带 jshell，mvn 块需要 JDK 11+：${home}` }
      return { ok: true }
    },

    runOpts(ctx) {
      return {
        mvnGroup: groupOf(ctx?.lang),
        javaHome: javaHome(),
        mavenHome,
        timeout: config.TIMEOUT ?? 60000,
        maxChars,
      }
    },

    run: async (source, opts = {}) => {
      const group = opts.mvnGroup || ""
      const { coords } = coordsOf(group, opts.doc?.fm ?? {})
      const home = opts.javaHome || javaHome() || ""
      const resolved = await resolveMavenClassPath({
        coords,
        mavenHome: opts.mavenHome || mavenHome,
        jdkHome: home,
        onChunk: opts.onChunk,
      })
      if (!resolved.ok) return { ok: false, kind: "none", stdout: "", text: "", error: resolved.error }
      const javaExe = inspectJavaHome(home).javaExe
      if (opts.session?.key) {
        return sessionRun({
          manager: sessions,
          ctx: opts.session,
          create: workdir => createJShellSession({ javaExe, classPath: resolved.cp, workdir }),
          source,
          opts,
        })
      }
      return runJava(javaExe, source, { ...opts, classPath: resolved.cp })
    },

    resetSession: ctx => { if (ctx?.key) sessions.destroy(ctx.key, "manual") },
    dispose: () => sessions.destroyAll("dispose"),
  }
}

module.exports = { create, isMvn, groupOf, validGroup }
