"use strict"
/**
 * 固定运行目录复用的健壮性（2026-12-05 词汇重构配套）——`node mr-workdir.test.js`。
 * 核心不变量：
 *  1. clearDirChildren 只清**文件**、目录名一律保留——目录名被删遇句柄会成 delete-pending
 *     僵尸（stat 不存在、重建全 EPERM），比文件被锁顽固得多；
 *  2. writeFileSteady 骑得过文件级 delete-pending（持有者松手后的重试窗口内恢复）；
 *  3. 固定目录 prep 的任何 fs 错误（锁类占用、僵尸名 mkdir ENOTDIR/ENOENT）都降级一次性
 *     沙箱——12-06 风暴实况：白名单漏判非锁类错误，19 连败全无降级。
 */
const assert = require("assert")
const fs = require("fs")
const os = require("os")
const path = require("path")
const { spawn } = require("child_process")
const { clearDirChildren, writeFileSteady, ensureDir } = require("../lib/mr/workdir")
const { execute } = require("../lib/mr")
const { normalizeJobSpec } = require("../lib/mr/spec")

let passed = 0
const failures = []
const pending = []
const t = (name, fn) => {
  try {
    const r = fn()
    if (r && typeof r.then === "function") {
      pending.push(r.then(() => { passed += 1 }, e => failures.push(`${name}\n    ${e.message}`)))
      return
    }
    passed += 1
  } catch (e) { failures.push(`${name}\n    ${e.message}`) }
}

t("clearDirChildren：递归清文件、目录名一律保留（含深层的陈旧 .java 也清）", () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "mrx-clear-"))
  const deep = path.join(dir, "src", "main", "java", "com", "x")
  fs.mkdirSync(deep, { recursive: true })
  fs.writeFileSync(path.join(deep, "Stale.java"), "class Stale {}\n")
  fs.mkdirSync(path.join(dir, "data"), { recursive: true })
  fs.writeFileSync(path.join(dir, "data", "old.txt"), "x")
  clearDirChildren(dir)
  assert.ok(!fs.existsSync(path.join(deep, "Stale.java")), "深层陈旧源码被清")
  assert.ok(!fs.existsSync(path.join(dir, "data", "old.txt")), "陈旧数据被清")
  assert.ok(fs.existsSync(deep), "目录骨架保留（目录名永不删——删除挂起僵尸的根源）")
  assert.ok(fs.existsSync(path.join(dir, "data")), "子目录保留")
})

t("clearDirChildren：目录不存在 / 深度超限不炸", () => {
  clearDirChildren(path.join(os.tmpdir(), "mrx-not-exist-" + Date.now()))
  const deep = path.join(os.tmpdir(), "mrx-deep-" + Date.now())
  let leaf = deep
  for (let i = 0; i < 12; i++) leaf = path.join(leaf, "d")
  fs.mkdirSync(leaf, { recursive: true })
  fs.writeFileSync(path.join(leaf, "x.txt"), "x")
  clearDirChildren(deep)  // depth=10 截断：超深层文件留着，不炸不越权
  assert.ok(fs.existsSync(path.join(leaf, "x.txt")), "超深层不在清理半径内")
})

t("writeFileSteady：文件级 delete-pending（FileShare.Delete 句柄握 1000ms 后松开）→ 重试骑过恢复", async () => {
  if (process.platform !== "win32") { console.log("  - 跳过（delete-pending 是 Windows 现象）"); return }
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "mrx-zombie-"))
  const target = path.join(dir, "Hello.java")
  fs.writeFileSync(target, "old")
  // 持有者复现：.NET File.Open 带 FileShare.Delete（杀软/索引器的真实形态——允许删除但
  // 句柄不松，名字进 delete-pending），1000ms 后 Close。libuv 的句柄永远全共享，
  // 造不出这个现象，所以必须用原生句柄。
  const holder = spawn("powershell", [
    "-NoProfile", "-Command",
    `$f=[System.IO.File]::Open('${target.replace(/\\/g, "\\\\")}','Open','Read','Delete');Set-Content -Path '${dir.replace(/\\/g, "\\\\")}\\held' -Value 1;Start-Sleep -m 1000;$f.Close()`,
  ], { stdio: "ignore" })
  // 等「开门标记」：holder 真握上句柄了才删，避免 PowerShell 冷启动竞速
  const marker = path.join(dir, "held")
  const deadline = Date.now() + 8000
  while (!fs.existsSync(marker)) {
    if (Date.now() > deadline) throw new Error("holder 未开门（PowerShell 启动超时）")
    await new Promise(r => setTimeout(r, 100))
  }
  fs.rmSync(target, { force: true })   // 删除挂起：名字僵尸化
  assert.ok(!fs.existsSync(target), "僵尸态：stat 说不存在")
  let firstErr = null
  try { fs.writeFileSync(target, "x") } catch (e) { firstErr = e.code }
  // Win11 24H2 实测：delete-pending 名字可立即重建，EPERM 拦裸写是老行为——现象不发生
  // 的机型不硬拗；发生处必须长 EPERM 的样子，且无论哪种 writeFileSteady 都骑得过去。
  if (firstErr !== null) assert.strictEqual(firstErr, "EPERM", "裸 writeFileSync 被 EPERM 以外的错误挡：如实暴露")
  writeFileSteady(target, "class Hello {}\n")
  assert.strictEqual(fs.readFileSync(target, "utf8"), "class Hello {}\n", "重试骑过窗口，内容落盘")
  holder.kill()
})

t("writeFileSteady：第三参被误传非数字（如旧 writeFileSync 的 \"utf8\" 实参）→ 照常写入不误报占用", () => {
  // 12-06 事故回归：hermeticConf 把 "utf8" 留在第三参 → tries="utf8" → 循环零次执行
  // → chmod 分支对不存在文件 ENOINT/ENOENT → 抛「文件被占用」——零写入假占用，
  // 症状完美伪装成环境问题（22 连败 + 22 个空沙箱 + 每次仅 ~3ms）。
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "mrx-args-"))
  const target = path.join(dir, "core-site.xml")
  writeFileSteady(target, "<conf/>\n", "utf8")
  assert.strictEqual(fs.readFileSync(target, "utf8"), "<conf/>\n", "误传 tries 不得零尝试假占用")
  fs.rmSync(dir, { recursive: true, force: true })
})

t("ensureDir：路径被文件占用 → 人话（不裸抛 EEXIST）", () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "mrx-ens-"))
  const filePath = path.join(dir, "conf")
  fs.writeFileSync(filePath, "x")
  assert.throws(() => ensureDir(filePath), /作业工作目录不可用/)
})

t("固定目录名被占（非锁类 ENOTDIR）→ execute 降级一次性沙箱，运行不中断", async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "mrx-fb-"))
  const docPath = path.join(dir, "lec.md")
  const base = path.join(dir, ".mdjob")
  fs.mkdirSync(base, { recursive: true })
  fs.writeFileSync(path.join(base, "lec"), "occupied")   // 固定目录名被文件占位：mkdir 裸抛 ENOTDIR
  const { ok, spec, problems } = normalizeJobSpec({
    id: "fb-probe",
    scaffold: "body",
    job: {
      name: "FB",
      types: { in: "LongWritable, Text", "map-out": "Text, IntWritable", out: "Text, IntWritable" },
      combine: "reduce",
      input: "data/in.txt",
      output: "out/fb",
    },
    sources: [
      { role: "map", code: "context.write(key, one);" },
      { role: "reduce", code: "context.write(key, one);" },
    ],
  })
  assert.ok(ok, JSON.stringify(problems))
  // jdkHome 钉一个不存在的目录 → 稳定停在 build 环境位：prep 已过（降级成功）而无需 JDK
  const r = await execute(spec, { docDir: dir, docPath, jdkHome: path.join(dir, "__no_jdk__") })
  assert.notStrictEqual(r.stage, "collect", `prep 不该死在固定目录：${JSON.stringify(r.diagnostics)}`)
  assert.strictEqual(r.stage, "build", "钉死的假 JDK 让运行稳定停在 build")
  assert.ok(r.diagnostics.some(d => d.kind === "workdir" && d.level === "warn" && d.message.includes("回退一次性沙箱")),
    `降级诊断须点名：${JSON.stringify(r.diagnostics)}`)
  assert.ok(r.artifacts.workdir.startsWith(base + path.sep) && /^r-/.test(path.basename(r.artifacts.workdir)),
    `报告 workdir 应是沙箱：${r.artifacts.workdir}`)
  assert.ok(fs.existsSync(path.join(base, "lec")), "占位文件未被触碰")
  assert.ok(fs.existsSync(path.join(r.artifacts.workdir, "conf", "core-site.xml")), "沙箱 hermetic conf 已落盘")
  fs.rmSync(dir, { recursive: true, force: true })
})

;(async () => {
  await Promise.all(pending)
  console.log(`通过 ${passed} 项${failures.length ? `，失败 ${failures.length} 项` : ""}`)
  for (const f of failures) console.log(`  ✗ ${f}`)
  process.exit(failures.length ? 1 : 0)
})().catch(e => { console.error("脚本自身失败:", e); process.exit(1) })
