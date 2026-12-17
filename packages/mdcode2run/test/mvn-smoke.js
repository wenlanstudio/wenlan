"use strict"
/**
 * 真机冒烟（手动跑，不进 run-all）：mvn:<group> → Maven 解析 → classpath → JShell 跑 Java。
 * 用本机已缓存的 commons-lang3 坐标，避免联网；JDK 走 MDX_JDK_HOME 注入（见项目约定）。
 */
const assert = require("assert")
const { createEngine, prefetchMavenGroups } = require("..")

const JDK = process.env.MDX_JDK_HOME || "D:/Program Files/Java/jdk-17.0.20.1"
const MAVEN = process.env.MDX_MAVEN_HOME || "D:/Program Files/apache-maven-3.9.12"
const COORD = "org.apache.commons:commons-lang3:3.12.0"

const config = {
  java: { JAVA_HOME: JDK },
  maven: { MAVEN_HOME: MAVEN, GROUPS: { demo: [COORD] } },
}

const md = `# 冒烟

\`\`\`mvn:demo
import org.apache.commons.lang3.StringUtils;
System.out.println(StringUtils.reverse("hello"));
\`\`\`
`

;(async () => {
  console.log("[1] 预拉取依赖组...")
  const pre = await prefetchMavenGroups(config)
  console.log("   ", JSON.stringify(pre.results))
  assert.ok(pre.results.every(r => r.ok), "预拉取须成功")

  console.log("[2] 走引擎跑 mvn:demo 块...")
  const engine = createEngine({ config, documentPath: "D:/tmp/mvn-smoke.md", documentDir: "D:/tmp" })
  const parsed = engine.parse(md)
  assert.strictEqual(parsed.blocks[0].family, "maven", "块须路由到 maven 族")
  assert.strictEqual(parsed.blocks[0].runnable, true, "块须可执行")
  const ctx = engine.locate(md, { index: 0 })
  const result = await engine.run(ctx, { onChunk: info => process.stdout.write(info.text) })
  console.log("\n    result:", JSON.stringify({ ok: result.ok, stdout: result.stdout?.trim(), text: result.text?.trim(), error: result.error }))
  assert.strictEqual(result.ok, true, `执行须成功：${result.error}`)
  assert.ok(String(result.stdout).includes("olleh"), "须输出反转后的字符串")
  engine.dispose()
  console.log("\n✅ 真机冒烟通过：坐标 → classpath → JShell → 输出 olleh")
})().catch(e => { console.error("✗", e); process.exit(1) })
