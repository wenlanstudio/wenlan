"use strict"
/**
 * build——javac 编译 + jar 打包；project 档 opt-in 的 Maven package（MR-EXECUTOR §3 build.js）。
 *
 * 职责边界：只管「源文件集 → 可运行 classes/jar」这一步，环境解析（JDK/Maven/classpath）归 env.js、
 * 编排归 index.js。javac 的两个保真点：-J-Duser.language=en（诊断钉死英文——系统中文
 * locale 的 GBK 输出会打碎 remap 的行匹配，诊断是机器要读的，稳定性优先于本地化）、
 * -encoding UTF-8。jar 用 cfe 带主类（RunJar 只认 manifest 的绕法）。
 */
const fs = require("fs")
const path = require("path")
const { WIN, CP_SEP } = require("./env")
const { runProc } = require("./workdir")

const compile = async (jdk, cp, classes, srcs, { onChunk } = {}) =>
  runProc(jdk.javac, ["-J-Duser.language=en", "-encoding", "UTF-8", "-cp", cp, "-d", classes, ...srcs], {
    timeoutMs: 60000, onChunk,
  })

const pack = async (jdk, jarPath, mainClass, classes) =>
  runProc(jdk.jar, ["cfe", jarPath, mainClass, "-C", classes, "."], { timeoutMs: 60000 })

/**
 * Maven 构建：在作业沙箱根跑 `mvn package`，并顺带让 Maven 写出依赖 classpath。
 *   - 只跑固定 goal，绝不解析 pom 里的 exec / 任意命令（讲义是服务端内容）。
 *   - JAVA_HOME 指向面板 JDK，PATH 前置 Maven 自己的 bin（mvn.cmd 会找 java.exe）。
 *   - Windows 的 mvn.cmd 必须经 shell 启动，参数由 workdir.runProc 逐个加引号。
 * @param {{workdir: string, jdk: object, timeoutMs?: number, onChunk?: function}} ctx
 */
const mavenPackage = async (maven, { workdir, jdk, timeoutMs = 300000, onChunk } = {}) => {
  const classpathFile = path.join(workdir, "target", "classpath.txt")
  const env = {
    ...process.env,
    JAVA_HOME: jdk.home.replace(/[\\/]bin$/, ""),
  }
  env.PATH = `${maven.bin}${path.delimiter}${path.join(jdk.bin)}${path.delimiter}${env.PATH ?? ""}`
  const args = [
    "-B", "-DskipTests", "package",
    "dependency:build-classpath", `-Dmdep.outputFile=${classpathFile}`,
  ]
  return runProc(maven.mvn, args, {
    cwd: workdir, env, timeoutMs, onChunk, shell: WIN, quoteArgs: WIN,
  })
}

/** Maven 交付的运行时依赖（dependency:build-classpath 的产物）；没有就返回空串。 */
const mavenClasspath = workdir => {
  const file = path.join(workdir, "target", "classpath.txt")
  try {
    return fs.readFileSync(file, "utf8").trim().split(/\r?\n/).map(s => s.trim()).filter(Boolean).join(CP_SEP)
  } catch { return "" }
}

/** Maven 产出的 jar（排除 sources/javadoc），供 RunReport.artifacts 展示。 */
const mavenJarOf = workdir => {
  const dir = path.join(workdir, "target")
  try {
    return fs.readdirSync(dir)
      .filter(f => f.endsWith(".jar") && !f.endsWith("-sources.jar") && !f.endsWith("-javadoc.jar"))
      .sort()[0] ?? null
  } catch { return null }
}

module.exports = { compile, pack, mavenPackage, mavenClasspath, mavenJarOf }
