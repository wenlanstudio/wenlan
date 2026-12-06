"use strict"
/**
 * workdir——作业沙箱与进程底座（MR-EXECUTOR §3 workdir.js）。
 *
 * 职责边界：.mdjob 目录生命周期（整删重建、fixtures 物化）+ 一切子进程共用的
 * 运行底座（流式、超时、树杀）。管线里只有 build/backend 经它碰进程与文件。
 */
const fs = require("fs")
const path = require("path")
const { spawn, spawnSync } = require("child_process")

const WIN = process.platform === "win32"

const sleep = ms => Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms)

// Windows：目录可能被杀软扫描 / 残留 JVM 的 cwd 短暂锁住——rmSync 带退避重试；
// 实在删不掉就退而清空子项（javac/jar 拿的是显式文件清单，陈旧产物进不了链路）。
const rmRf = (p, tries = 6) => {
  if (!fs.existsSync(p)) return true
  for (let i = 0; i < tries; i++) {
    try {
      fs.rmSync(p, { recursive: true, force: true })
      return !fs.existsSync(p)
    } catch (e) {
      if (!["EPERM", "EBUSY", "ENOTEMPTY", "EACCES"].includes(e.code)) throw e
      sleep(250)
    }
  }
  try {
    for (const c of fs.readdirSync(p)) {
      try { fs.rmSync(path.join(p, c), { recursive: true, force: true }) } catch { /* 子项也被锁就带病上阵 */ }
    }
  } catch { /* 目录句柄本身被锁 */ }
  return false
}

const killTree = pid => {
  if (WIN) spawnSync("taskkill", ["/pid", String(pid), "/T", "/F"], { windowsHide: true })
  else try { process.kill(-pid, "SIGKILL") } catch { try { process.kill(pid, "SIGKILL") } catch {} }
}

// Windows 上 .cmd/.bat（mvn.cmd）必须经 shell 启动；shell 模式不会替我们给单个参数
// 加引号，故 quoteArgs 让含空格的 -Dkey=value 与路径参数自己带引号（值都来自本机配置
// 与作业沙箱，不拼用户输入进 shell 元字符）。
const shellQuote = arg => `"${String(arg).replace(/"/g, '\\"')}"`

const runProc = (cmd, args, { cwd, env, timeoutMs = 120000, onChunk, verbatim = false, shell = false, quoteArgs = false } = {}) =>
  new Promise(resolve => {
    // shell:true 且已自己逐个加引号时，把整条命令行交给 shell（args 为空），
    // 避开 Node DEP0190「shell + args 只拼接不转义」的弃用告警。
    const shellCommand = shell && quoteArgs
    const target = shellCommand ? [shellQuote(cmd), ...args.map(shellQuote)].join(" ") : cmd
    const argv = shellCommand ? [] : (quoteArgs ? args.map(shellQuote) : args)
    const child = spawn(target, argv, { cwd, env: env ?? process.env, windowsHide: true, windowsVerbatimArguments: verbatim, shell })
    let stdout = ""
    let stderr = ""
    const sink = (stream, chunk) => {
      const text = chunk.toString()
      if (stream === "stdout") stdout += text
      else stderr += text
      onChunk?.({ stream, text })
    }
    child.stdout?.on("data", d => sink("stdout", d))
    child.stderr?.on("data", d => sink("stderr", d))
    const timer = setTimeout(() => killTree(child.pid), timeoutMs)
    child.on("error", e => { clearTimeout(timer); resolve({ code: -1, stdout, stderr: stderr + String(e) }) })
    child.on("close", code => { clearTimeout(timer); resolve({ code, stdout, stderr }) })
  })

/** .mdjob 沙箱：在 base 下开一个**全新的**运行目录（runs 互不覆盖，从不删当前）。
 *  为什么不复用同一个目录：Windows 上被删的目录句柄未释放会进入 delete-pending
 *  （杀软/资源管理器/索引器就读过一眼就会发生），此后该目录不可访问、删不掉，
 *  唯一出路是重启——重跑即炸。每次新目录把这类锁彻底绕开，旧目录尽力回收即可。 */
const runDirOf = base => {
  const ts = new Date().toISOString().replace(/[-:T]/g, "").slice(0, 14)
  const rand = Math.random().toString(36).slice(2, 6)
  return path.join(base, `r-${ts}-${rand}`)
}

/** 讲义为真源的**固定**运行目录：.mdjob/<讲义文件名去扩展名>。名字由讲义决定，
 *  讲义里的本地 shell/powershell 块可以 cd 进去手动 build/run。配套 clearDirChildren：
 *  目录本身永不删（绕开上面 delete-pending 陷阱——炸的从来是"删了再建同名"），
 *  每次运行只清内容；被锁的子项尽力而为，删不掉就留给下次。 */
const stableRunDirOf = (base, docPath) => {
  const name = path.basename(String(docPath)).replace(/\.[^.]*$/, "").replace(/[/\\:*?"<>|]/g, "_")
  return path.join(base, name || "doc")
}

/** 清空目录下的**文件**（递归；目录名一律保留、从不删）。
 *  固定运行目录复用时靠它刷新内容：maven 会编译 src/main/java 下所有残留源文件，
 *  陈旧 fixture/源码必须清。
 *  为什么连空目录名都不删：Windows 上「删目录时句柄被握」会把**目录名**变成
 *  delete-pending 僵尸——stat 说不存在、attrib 找不到路径，但任何重建全 EPERM，
 *  比单个文件被锁顽固得多（文件被锁等持有者松手即可重写；目录名僵尸连 mkdir 都挡）。
 *  空目录残骸无害：mvn 只编译其下的 .java，没有就没有。 */
const clearDirChildren = (dir, depth = 10) => {
  let entries = []
  try { entries = fs.readdirSync(dir, { withFileTypes: true }) } catch { return }
  for (const ent of entries) {
    const child = path.join(dir, ent.name)
    if (ent.isDirectory()) {
      if (depth > 0) clearDirChildren(child, depth - 1)   // 只清文件，目录名永不删
    } else {
      try { rmRf(child, 2) } catch { /* 被锁的旧文件留给下次 */ }
    }
  }
}

/** 回收旧运行目录（best-effort：删不掉就留着，绝不挡本次运行）。keeep=本次目录名。 */
const pruneRuns = (base, keep, { keepCount = 3 } = {}) => {
  let names = []
  try { names = fs.readdirSync(base).filter(n => n.startsWith("r-")) } catch { return }
  const victims = names.sort().filter(n => n !== keep).slice(0, Math.max(0, names.length - keepCount))
  for (const n of victims) {
    try { rmRf(path.join(base, n), 2) } catch { /* 被锁的旧目录留给下次/重启 */ }
  }
}

/** 建目录：已存在的目录视为成功（Windows 上杀软/资源管理器临时锁目录时
 *  mkdir 会返回 EPERM，而目录其实在——此处不该让整条管线炸掉）。 */
const ensureDir = dir => {
  try {
    fs.mkdirSync(dir, { recursive: true })
  } catch (e) {
    if (!["EPERM", "EEXIST", "EACCES"].includes(e.code)) throw e
    let stat = null
    try { stat = fs.statSync(dir) } catch { /* 真不可访问，下面抛出人话 */ }
    if (!stat || !stat.isDirectory()) {
      const err = new Error(`作业工作目录不可用（${e.code}）：${dir}——目录名可能处于删除挂起（句柄被杀软/索引器/资源管理器握着），关闭占用后重试，或删掉 .mdjob 再来`)
      err.code = e.code
      throw err
    }
  }
  return dir
}

/** 准备本次运行目录：建四个子目录；旧运行目录尽力回收。 */
const prepareWorkdir = workdir => {
  for (const d of ["src", "classes", "data", "conf"]) ensureDir(path.join(workdir, d))
  return workdir
}

/** 稳写一个文件。Windows 上占用让写入 EPERM/EBUSY 的三种形态：
 *  ① 重写「刚删但句柄未释放（delete-pending）」的名字——杀软/索引器/资源管理器预览的
 *     短句柄几百毫秒内松开；
 *  ② 往**新建目录**里立即写——文件监视器（文览/编辑器的目录监视）发现新目录后开门
 *     沉淀，此刻写入正撞枪口；沉淀通常一两秒；
 *  ③ 杀软/索引器的扫描风暴——可连环握住每个新建文件数十秒（12-06 08:32 实测真例）。
 *  渐进退避（前密后疏）骑过去：短持有者头几档就过，风暴靠后段长档撑——总窗口约
 *  15 秒。重试耗尽补一次清只读属性再试，仍不行抛人话，不让裸 EPERM 直达用户。
 *  tries 防御性矫正：2026-12-06 事故——调用方把旧 writeFileSync 的 "utf8" 实参留在
 *  第三位，tries="utf8" 令循环零次执行、直接抛「文件被占用」，零写入假占用连败 22 次，
 *  症状完美伪装成环境问题。此后 tries 非正整数一律回落满窗，宁可多试不多炸。 */
const STEADY_DELAYS = [300, 400, 500, 600, 700, 800, 1000, 1200, 1500, 2000, 2500, 3000]
const writeFileSteady = (target, content, tries) => {
  const n = Number.isInteger(tries) && tries > 0 ? tries : STEADY_DELAYS.length + 1
  const lockish = code => ["EPERM", "EACCES", "EBUSY"].includes(code)
  for (let i = 0; i < n; i++) {
    try {
      fs.writeFileSync(target, content, "utf8")
      return
    } catch (e) {
      if (!lockish(e.code)) throw e
      if (i < n - 1) sleep(STEADY_DELAYS[Math.min(i, STEADY_DELAYS.length - 1)])
    }
  }
  try { fs.chmodSync(target, 0o666); fs.writeFileSync(target, content, "utf8"); return } catch { /* 下面统一抛人话 */ }
  const err = new Error(`文件被占用写不进（杀软/索引器/文件监视器最常见，通常一两秒内自愈，风暴期可挂数十秒）：${target}——重跑一次即可；风暴期反复出现就等一分钟再跑，或删掉 .mdjob 再来`)
  err.code = "EPERM"
  throw err
}

/** fixtures 物化：JobSpec.fixtures（collect 从 file= 块收来）落进作业工作目录，尾行补 \n。 */
const materializeFiles = (fixtures, workdir) => {
  for (const f of fixtures ?? []) {
    const target = path.join(workdir, f.path)
    ensureDir(path.dirname(target))
    writeFileSteady(target, f.content.endsWith("\n") ? f.content : f.content + "\n")
  }
}

module.exports = { WIN, sleep, rmRf, killTree, runProc, runDirOf, stableRunDirOf, clearDirChildren, writeFileSteady, ensureDir, pruneRuns, prepareWorkdir, materializeFiles }
