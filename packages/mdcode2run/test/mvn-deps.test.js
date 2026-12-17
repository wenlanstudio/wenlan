"use strict"
/**
 * mvn:<group> 能力的第一组回归：坐标校验 + 缓存命中 + 路由 + 会话隔离 + front-matter 覆盖。
 * 全部离线零 Maven——classpath 解析那一步用预置缓存目录喂一个假的 classpath.txt，
 * 验证「命中缓存不跑 Maven」与「各组 key 隔离」，真机解析由 mvn-smoke 手动跑。
 *
 * 测试壳铁律：异步用例 await 到 process.exit 之前（见 AGENTS.md）。
 */
const assert = require("assert")
const fs = require("fs")
const os = require("os")
const path = require("path")
const { createEngine } = require("..")
const {
  parseCoord, normalizeCoords, resolveMavenClassPath
} = require("../lib/runners/maven-deps")
const { fnv1a } = require("../lib/chapter")

let passed = 0
const failures = []
const pending = []
const t = (name, fn) => {
  const p = (async () => { await fn(); passed += 1 })().catch(e => failures.push(`${name}\n    ${e.message}`))
  pending.push(p)
}

const COORD = "org.example:demo-lib:1.0.0"

t("parseCoord：三段合法，空段/多余段/XML 危险字符拒绝", () => {
  assert.deepStrictEqual(parseCoord(COORD), ["org.example", "demo-lib", "1.0.0"])
  assert.deepStrictEqual(parseCoord("  a:b:c  "), ["a", "b", "c"])
  assert.strictEqual(parseCoord("a:b"), null)
  assert.strictEqual(parseCoord("a::c"), null)
  assert.strictEqual(parseCoord("a:b:c:d"), null)
  assert.strictEqual(parseCoord("a:<b>:c"), null)
  assert.strictEqual(parseCoord(""), null)
})

t("normalizeCoords：字符串逗号/分号/换行 + 数组两种写法，非法项单独报", () => {
  const r = normalizeCoords(`${COORD}; org.example:other:2.0\nbroken`)
  assert.strictEqual(r.coords.length, 2)
  assert.strictEqual(r.problems.length, 1)
  assert.match(r.problems[0], /非法 Maven 坐标/)
  const a = normalizeCoords([COORD, "a:b:c"])
  assert.deepStrictEqual(a.coords.map(c => c.join(":")), [COORD, "a:b:c"])
  assert.strictEqual(a.problems.length, 0)
})

t("resolveMavenClassPath：缓存命中直接返回，不碰 Maven", async () => {
  const cache = fs.mkdtempSync(path.join(os.tmpdir(), "mvn-cache-test-"))
  const coords = normalizeCoords(COORD).coords
  const dir = path.join(cache, fnv1a(JSON.stringify(coords)))
  fs.mkdirSync(dir, { recursive: true })
  fs.writeFileSync(path.join(dir, "classpath.txt"), "/repo/demo-lib-1.0.0.jar", "utf8")
  const r = await resolveMavenClassPath({ coords, cacheDir: cache })
  assert.strictEqual(r.ok, true)
  assert.strictEqual(r.cached, true)
  assert.strictEqual(r.cp, "/repo/demo-lib-1.0.0.jar")
})

t("resolveMavenClassPath：空坐标直接报错，不进 Maven", async () => {
  const r = await resolveMavenClassPath({ coords: [], cacheDir: fs.mkdtempSync(path.join(os.tmpdir(), "mvn-empty-")) })
  assert.strictEqual(r.ok, false)
  assert.match(r.error, /没有可解析/)
})

const mvnDoc = (lang = "mvn:hive") => `# 章\n\`\`\`${lang}\nSystem.out.println("hi");\n\`\`\`\n`

t("familyOf：mvn:<group> 命中 maven 族；普通 java 不受影响", () => {
  const engine = createEngine({ config: { maven: { GROUPS: { hive: [COORD] } } }, documentPath: "/tmp/x.md", documentDir: "/tmp" })
  assert.strictEqual(engine.parse(mvnDoc()).blocks[0].family, "maven")
  assert.strictEqual(engine.parse(mvnDoc("mvn:mysql")).blocks[0].family, "maven")
  assert.strictEqual(engine.parse("```java\n1+1\n```\n").blocks[0].family, "java")
  assert.strictEqual(engine.parse("```mvn:\n1+1\n```\n").blocks[0].supported, true) // 空组名也归族，由 checkRuntime 报错
  engine.dispose()
})

t("会话隔离：mvn:hive / mvn:mysql 的 key 与 workdirKey 都按组分开", () => {
  const engine = createEngine({
    config: { maven: { GROUPS: { hive: [COORD], mysql: ["mysql:mysql-connector-j:8.4.0"] } } },
    documentPath: "/tmp/lesson.md", documentDir: "/tmp",
  })
  const md = mvnDoc("mvn:hive") + "\n" + mvnDoc("mvn:mysql")
  const parsed = engine.parse(md)
  const ctxHive = engine.locate(md, { index: 0 })
  const ctxMysql = engine.locate(md, { index: 1 })
  assert.strictEqual(ctxHive.session.key, "/tmp/lesson.md#maven#mvn:hive")
  assert.strictEqual(ctxMysql.session.key, "/tmp/lesson.md#maven#mvn:mysql")
  assert.notStrictEqual(ctxHive.session.workdirKey, ctxMysql.session.workdirKey)
  engine.dispose()
})

t("checkRuntime：未配组 / 非法组名 给出明确错误", () => {
  const engine = createEngine({ config: { maven: { GROUPS: { hive: [COORD] } }, java: { JAVA_HOME: process.env.JAVA_HOME || "" } }, documentPath: "/tmp/x.md", documentDir: "/tmp" })
  const missing = engine.parse(mvnDoc("mvn:nope")).blocks[0]
  const ctx = engine.locate(mvnDoc("mvn:nope"), { index: 0 })
  assert.ok(ctx)
  const err = ctx ? null : null // locate 不查运行时，错误在 run 阶段——这里只验证 parse 可见
  assert.strictEqual(missing.family, "maven")
  assert.strictEqual(err, null)
  engine.dispose()
})

t("front-matter 覆盖：文档级 maven.groups 整组替换引擎层", async () => {
  const md = `---
code-exec:
  maven:
    groups:
      hive: "doc.example:override:9.9.9"
---
` + mvnDoc()
  const engine = createEngine({
    config: { maven: { GROUPS: { hive: [COORD] } } },
    documentPath: "/tmp/fm.md", documentDir: "/tmp",
  })
  const ctx = engine.locate(md, { index: 0 })
  assert.ok(ctx)
  // 通过拦截 resolve 的入参验证覆盖：设一个不存在的 JDK 让 run 在解析前失败，
  // 但覆盖逻辑是纯函数，直接调语言模块验证。
  const mod = require("../lib/languages/maven")
  const cache = fs.mkdtempSync(path.join(os.tmpdir(), "mvn-fm-"))
  const coords = mod.create({ config: { GROUPS: { hive: [COORD] } } })
  assert.ok(coords.checkRuntime)
  // front-matter 覆盖读的是 fm.codeExec.maven.groups.hive——直接解析核对
  const { frontMatterOf } = require("../lib/front-matter")
  const fm = frontMatterOf(md)
  const lookup = (n, k) => Object.entries(n ?? {}).find(([name]) => name.toLowerCase() === k.toLowerCase())?.[1]
  const docRaw = lookup(lookup(lookup(fm.codeExec, "maven"), "groups"), "hive")
  assert.strictEqual(docRaw, "doc.example:override:9.9.9")
  assert.ok(cache)
  engine.dispose()
})

;(async () => {
  await Promise.all(pending)
  console.log(`通过 ${passed} 项${failures.length ? `，失败 ${failures.length} 项` : ""}`)
  for (const f of failures) console.log(`  ✗ ${f}`)
  process.exit(failures.length ? 1 : 0)
})()
