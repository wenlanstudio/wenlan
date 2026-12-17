"use strict"
/**
 * Maven 坐标 → classpath（mvn:<group> 标记的依赖解析层）。
 *
 * 职责边界：把用户配置的 Maven 坐标列表变成一条能给 JShell 用的 classpath 字符串。
 * 只做三件事——坐标校验、生成临时 pom、跑固定 goal `dependency:build-classpath`。
 * 绝不解析 pom 里的任意命令（那是服务端内容，讲义不可信）；执行语义归语言模块，
 * 缓存命中的 classpath 文本是唯一对外产物。
 *
 * 缓存按坐标签名单开目录，命中直接读 classpath.txt，不重复起 Maven——首次解析要联网
 * 下载，之后只走 ~/.m2。预拉取按钮就是提前把这一步跑一遍（见 prefetchMavenGroups）。
 */
const fs = require("fs")
const path = require("path")
const os = require("os")
const { WIN, mavenOf } = require("../mr/env")
const { runProc } = require("../mr/workdir")
const { fnv1a } = require("../chapter")

const DEFAULT_CACHE_DIR = path.join(os.tmpdir(), "mdcode2run-maven")
const DEFAULT_TIMEOUT_MS = 300000   // 首次可能要下载整棵依赖树，5 分钟上限

/**
 * 坐标写成 groupId:artifactId:version 三段。拒绝空段与 XML 特殊字符——坐标会进 pom，
 * 即便只接受这三段也别把注入面留在校验里。classifier / scope 暂不支持（教学依赖用不到）。
 * @returns {string[]|null} 三段数组，非法返回 null
 */
const parseCoord = raw => {
  const text = String(raw ?? "").trim()
  const parts = text.split(":")
  if (parts.length !== 3 || parts.some(p => !p.trim())) return null
  if (/[<>&"'\r\n]/.test(text)) return null
  return parts.map(p => p.trim())
}

/** 归一化用户写的坐标（字符串按逗号/分号/空白分隔，或数组）。返回 {coords, problems}。 */
const normalizeCoords = raw => {
  const list = Array.isArray(raw)
    ? raw
    : String(raw ?? "").split(/[,;\r\n]+/).map(s => s.trim()).filter(Boolean)
  const coords = []
  const problems = []
  for (const item of list) {
    const parsed = parseCoord(item)
    if (parsed) coords.push(parsed)
    else problems.push(`非法 Maven 坐标（须 groupId:artifactId:version）：${String(item).slice(0, 120)}`)
  }
  return { coords, problems }
}

const cacheDirOf = (cacheDir, coords) =>
  path.join(cacheDir || DEFAULT_CACHE_DIR, fnv1a(JSON.stringify(coords)))

const pomOf = coords => `<?xml version="1.0" encoding="UTF-8"?>
<project xmlns="http://maven.apache.org/POM/4.0.0">
  <modelVersion>4.0.0</modelVersion>
  <groupId>local</groupId>
  <artifactId>mdcode2run-deps</artifactId>
  <version>1.0.0</version>
  <dependencies>
${coords.map(c => `    <dependency>
      <groupId>${c[0]}</groupId>
      <artifactId>${c[1]}</artifactId>
      <version>${c[2]}</version>
    </dependency>`).join("\n")}
  </dependencies>
</project>
`

/**
 * 解析一组坐标的 classpath。cacheDir 命中即返回，不跑 Maven。
 * @param {object} opts
 * @param {string[]} opts.coords 已 validate 的三段数组（见 normalizeCoords）
 * @param {string} [opts.mavenHome] 面板 maven.MAVEN_HOME；空则 mavenOf 回落 PATH
 * @param {string} [opts.jdkHome] JDK 根目录，给 Maven 的 JAVA_HOME；空则不覆盖
 * @param {string} [opts.cacheDir] 缓存根，默认临时目录下
 * @param {function} [opts.onChunk] Maven 输出流（预拉取按钮据此显示进度）
 * @param {number} [opts.timeoutMs]
 * @returns {Promise<{ok:boolean, cp?:string, cached?:boolean, error?:string}>}
 */
const resolveMavenClassPath = async ({
  coords = [], mavenHome = "", jdkHome = "", cacheDir = "", onChunk, timeoutMs = DEFAULT_TIMEOUT_MS
} = {}) => {
  if (!Array.isArray(coords) || !coords.length || coords.some(c => !Array.isArray(c) || c.length !== 3)) {
    return { ok: false, error: "没有可解析的 Maven 坐标（依赖组为空或坐标非法）" }
  }
  const maven = mavenOf(mavenHome)
  if (!maven) return { ok: false, error: "找不到 Maven：请在设置里配 MAVEN_HOME，或确保 mvn 在 PATH 中" }

  const dir = cacheDirOf(cacheDir, coords)
  const cpFile = path.join(dir, "classpath.txt")
  if (fs.existsSync(cpFile)) {
    const cached = fs.readFileSync(cpFile, "utf8").trim()
    if (cached) return { ok: true, cp: cached, cached: true }
  }

  try {
    fs.mkdirSync(dir, { recursive: true })
    fs.writeFileSync(path.join(dir, "pom.xml"), pomOf(coords), "utf8")
    const env = { ...process.env }
    if (jdkHome) {
      const raw = String(jdkHome).trim().replace(/[\\/]bin$/, "")
      if (raw) env.JAVA_HOME = raw
    }
    // mvn.cmd 要靠 PATH 找 java；Maven 自己的 bin 前置，与 MR build 同口径。
    env.PATH = `${maven.bin}${path.delimiter}${path.join(process.env.JAVA_HOME || "", "bin")}${path.delimiter}${env.PATH ?? ""}`
    const args = [
      "-B", "dependency:build-classpath", `-Dmdep.outputFile=${cpFile}`,
    ]
    const run = await runProc(maven.mvn, args, {
      cwd: dir, env, timeoutMs, onChunk, shell: WIN, quoteArgs: WIN,
    })
    if (run.code !== 0 || !fs.existsSync(cpFile)) {
      const detail = String(run.stderr || run.stdout || "").trim().split(/\r?\n/).filter(l => /ERROR|error|Could not|Failure/i.test(l)).slice(-6).join("\n")
      return { ok: false, error: `Maven 依赖解析失败（exit ${run.code}）：${detail || "未生成 classpath.txt"}` }
    }
    const cp = fs.readFileSync(cpFile, "utf8").trim()
    if (!cp) return { ok: false, error: "Maven 解析出空 classpath：检查坐标是否存在、仓库是否可达" }
    return { ok: true, cp, cached: false }
  } catch (error) {
    return { ok: false, error: `Maven 依赖解析异常：${error?.message ?? String(error)}` }
  }
}

/**
 * 预拉取：把配置里的依赖组全部解析一遍，填充缓存（首次下载集中到备课时）。
 * @param {object} opts
 * @param {Record<string, unknown>} [opts.groups] 组名 → 坐标（字符串或数组）
 * @param {string} [opts.mavenHome]
 * @param {string} [opts.jdkHome]
 * @param {string} [opts.cacheDir]
 * @param {function} [opts.onChunk] (group, info) => void
 * @returns {Promise<{results: Array<{group:string, ok:boolean, cached?:boolean, count:number, error?:string}>}>}
 */
const prefetchMavenGroups = async ({ groups = {}, mavenHome = "", jdkHome = "", cacheDir = "", onChunk } = {}) => {
  const results = []
  for (const [group, raw] of Object.entries(groups ?? {})) {
    const { coords, problems } = normalizeCoords(raw)
    if (!coords.length || problems.length) {
      results.push({ group, ok: false, count: 0, error: problems.join("；") || "坐标为空" })
      continue
    }
    const forward = onChunk
      ? info => onChunk(group, info)
      : undefined
    const r = await resolveMavenClassPath({ coords, mavenHome, jdkHome, cacheDir, onChunk: forward })
    results.push({ group, ok: r.ok, cached: !!r.cached, count: coords.length, error: r.error })
  }
  return { results }
}

module.exports = { parseCoord, normalizeCoords, resolveMavenClassPath, prefetchMavenGroups, DEFAULT_CACHE_DIR }
