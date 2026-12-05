"use strict"
/**
 * project 档（L4，目录外置）验收——零依赖，`node mr-project.test.js`。
 * 主类探测 / 入口歧义 / 目录缺失在 validate·collect 拦（无需 JDK）；真实编译提交按
 * MDX_MRRUN=1 门控。工程不进 md：projectDir 指向文档旁的学生工程目录。
 */
const assert = require("assert")
const fs = require("fs")
const os = require("os")
const path = require("path")
const { runDoc } = require("../lib/mr")

/** 环境统一为 JDK 17 + Hadoop 3.1.3 后，validate 放行会一路跑到 done；
 *  这里只验「validate 放行」，不再假设本机缺 JDK 停在 build。 */
const assertValidated = r => {
  assert.ok(!["spec", "collect", "scaffold", "validate"].includes(r.stage),
    `validate 不该拦：stage=${r.stage} ${JSON.stringify(r.diagnostics)}`)
  assert.ok(!r.diagnostics.some(d => d.kind === "validate"), JSON.stringify(r.diagnostics))
  if (r.stage === "build") assert.ok(r.diagnostics.some(d => d.kind === "env"), "停在 build 只能是环境缺位")
}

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

const HADOOP_DEFAULT = process.env.MDX_HADOOP_HOME || "D:/bigdata/hadoop/hadoop-3.1.3"
const HAS_HADOOP = fs.existsSync(path.join(HADOOP_DEFAULT, "share", "hadoop", "common"))
const HAS_JDK = (() => {
  const home = process.env.MDX_JDK_HOME || process.env.JAVA_HOME || ""
  const bin = /[\\/]bin$/.test(home) ? home : path.join(home, "bin")
  return fs.existsSync(path.join(bin, process.platform === "win32" ? "javac.exe" : "javac"))
})()

/** 学生工程：完整三文件（与 body 档织入产物同构、真跑验证过的实现）。 */
const STUDENT = {
  "WordCountMapper.java": `import java.io.IOException;

import org.apache.hadoop.io.IntWritable;
import org.apache.hadoop.io.LongWritable;
import org.apache.hadoop.io.Text;
import org.apache.hadoop.mapreduce.Mapper;

public class WordCountMapper extends Mapper<LongWritable, Text, Text, IntWritable> {
    @Override
    protected void map(LongWritable key, Text value, Context context) throws IOException, InterruptedException {
        String[] wordArray = value.toString().split(" ");
        IntWritable one = new IntWritable(1);
        for (String word : wordArray) {
            context.write(new Text(word), one);
        }
    }
}
`,
  "WordCountReducer.java": `import java.io.IOException;

import org.apache.hadoop.io.IntWritable;
import org.apache.hadoop.io.Text;
import org.apache.hadoop.mapreduce.Reducer;

public class WordCountReducer extends Reducer<Text, IntWritable, Text, IntWritable> {
    @Override
    protected void reduce(Text key, Iterable<IntWritable> values, Context context) throws IOException, InterruptedException {
        int count = 0;
        for (IntWritable val : values) {
            count += val.get();
        }
        context.write(key, new IntWritable(count));
    }
}
`,
  "WordCountMain.java": `import org.apache.hadoop.conf.Configuration;
import org.apache.hadoop.fs.Path;
import org.apache.hadoop.io.IntWritable;
import org.apache.hadoop.io.Text;
import org.apache.hadoop.mapreduce.Job;
import org.apache.hadoop.mapreduce.lib.input.FileInputFormat;
import org.apache.hadoop.mapreduce.lib.input.TextInputFormat;
import org.apache.hadoop.mapreduce.lib.output.FileOutputFormat;
import org.apache.hadoop.mapreduce.lib.output.TextOutputFormat;

public class WordCountMain {
    public static void main(String[] args) throws Exception {
        Configuration conf = new Configuration();
        Job job = Job.getInstance(conf);
        job.setInputFormatClass(TextInputFormat.class);
        job.setOutputFormatClass(TextOutputFormat.class);
        job.setJarByClass(WordCountMain.class);
        job.setMapperClass(WordCountMapper.class);
        job.setReducerClass(WordCountReducer.class);
        job.setCombinerClass(WordCountReducer.class);
        job.setMapOutputKeyClass(Text.class);
        job.setMapOutputValueClass(IntWritable.class);
        job.setOutputKeyClass(Text.class);
        job.setOutputValueClass(IntWritable.class);
        FileInputFormat.setInputPaths(job, new Path(args.length > 0 ? args[0] : "data/bigdata.txt"));
        FileOutputFormat.setOutputPath(job, new Path(args.length > 1 ? args[1] : "out/wordcount"));
        job.waitForCompletion(true);
    }
}
`,
}

/** 布一个作业：tmp 下放学生工程目录 + 讲义 md；scaffold 恒 project。 */
const setup = ({ mainLine = "  entry: WordCountMain\n", files = STUDENT } = {}) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "mrx-proj-"))
  fs.mkdirSync(path.join(dir, "student-src"))
  for (const [name, code] of Object.entries(files)) {
    const target = path.join(dir, "student-src", name)
    fs.mkdirSync(path.dirname(target), { recursive: true })   // 带包路径的夹具（com/x/y/Z.java）
    fs.writeFileSync(target, code)
  }
  fs.mkdirSync(path.join(dir, "data"))
  fs.writeFileSync(path.join(dir, "data", "bigdata.txt"), "a\na b\na b c\n")
  const md = `---
title: t
mr:
  name: WordCount
${mainLine}  projectDir: student-src
  input: data/bigdata.txt
  output: out/wordcount
---

\`\`\`file=data/bigdata.txt
a
a b
a b c
\`\`\`
`
  fs.writeFileSync(path.join(dir, "wordcount.md"), md)
  return { dir, md: path.join(dir, "wordcount.md") }
}

;(async () => {
  t("主类探测：fm 不写 mainClass → 从工程里扫出唯一入口（validate 写回 w.mainClass）", async () => {
    const { md, dir } = setup({ mainLine: "" })
    const r = await runDoc(fs.readFileSync(md, "utf8"), { docDir: dir })
    assertValidated(r)
  })

  t("入口歧义：两个类带 main → validate 点名", async () => {
    const files = { ...STUDENT, "WordCountMain2.java": STUDENT["WordCountMain.java"].replaceAll("WordCountMain", "WordCountMain2") }
    const { md, dir } = setup({ mainLine: "", files })
    const r = await runDoc(fs.readFileSync(md, "utf8"), { docDir: dir })
    assert.strictEqual(r.stage, "validate")
    assert.ok(r.diagnostics.some(d => d.message.includes("入口歧义")), JSON.stringify(r.diagnostics))
  })

  t("没找主类：声明的主类不在工程里 → validate 拦", async () => {
    const { md, dir } = setup({ mainLine: "  entry: Nowhere\n" })
    const r = await runDoc(fs.readFileSync(md, "utf8"), { docDir: dir })
    assert.strictEqual(r.stage, "validate")
    assert.ok(r.diagnostics.some(d => d.message.includes("不在工程里")), JSON.stringify(r.diagnostics))
  })

  // 姓名包名场景：讲义写简名（WordCountMain）全班通用；多包并存时点名歧义不静默挑。
  t("简名 mainClass：带 package 的工程按类名匹配并补全包名（单包通过）", async () => {
    const pkg = "com.zhangsan.hadoop"
    const prefixed = Object.fromEntries(
      Object.entries(STUDENT).map(([n, code]) => [n, `package ${pkg};\n\n${code}`])
    )
    const { md, dir } = setup({ mainLine: "  entry: WordCountMain\n", files: prefixed })
    const r = await runDoc(fs.readFileSync(md, "utf8"), { docDir: dir })
    assertValidated(r)
  })

  t("简名 mainClass：同机残留两个包 → 歧义点名（不静默挑一个）", async () => {
    const mk = pkg => Object.fromEntries(
      Object.entries(STUDENT).map(([n, code]) => [`${pkg.replaceAll(".", "/")}/${n}`, `package ${pkg};\n\n${code}`])
    )
    const files = { ...mk("com.zhangsan.hadoop"), ...mk("com.lisi.hadoop") }
    const { md, dir } = setup({ mainLine: "  entry: WordCountMain\n", files })
    const r = await runDoc(fs.readFileSync(md, "utf8"), { docDir: dir })
    assert.strictEqual(r.stage, "validate")
    assert.ok(r.diagnostics.some(d => d.message.includes("入口歧义") && d.message.includes("com.lisi.hadoop.WordCountMain")), JSON.stringify(r.diagnostics))
  })

  t("目录缺失：projectDir 指向不存在目录 → collect 拦", async () => {
    const { md, dir } = setup()
    fs.rmSync(path.join(dir, "student-src"), { recursive: true, force: true })
    const r = await runDoc(fs.readFileSync(md, "utf8"), { docDir: dir })
    assert.strictEqual(r.stage, "collect")
    assert.ok(r.diagnostics.some(d => d.message.includes("不存在")), JSON.stringify(r.diagnostics))
  })

  t("build=maven 与 projectDir 互斥：工程只能来自 file= 围栏一处", async () => {
    const { md, dir } = setup({ mainLine: "  build: maven\n" })
    const r = await runDoc(fs.readFileSync(md, "utf8"), { docDir: dir })
    assert.strictEqual(r.stage, "spec")
    assert.ok(r.diagnostics.some(d => d.message.includes("build=maven")), JSON.stringify(r.diagnostics))
  })

  t("build 词汇封闭：未知构建模式在 spec 阶段点名", async () => {
    const { md, dir } = setup({ mainLine: "  build: gradle\n" })
    const r = await runDoc(fs.readFileSync(md, "utf8"), { docDir: dir })
    assert.strictEqual(r.stage, "spec")
    assert.ok(r.diagnostics.some(d => d.message.includes("job.build")), JSON.stringify(r.diagnostics))
  })

  /** 假 JDK + 假 mvn：只验「物化 → 调 Maven → 收产物」这条链，不依赖真 Maven/Hadoop。
   *  kind="lab" 产 lab: 文档（lang/build/entry，无 name——lab 的 name 可省，id 取讲义名）。 */
  const setupMaven = (mode = "", kind = "mr") => {
    const WIN = process.platform === "win32"
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "mrx-maven-"))
    const head = kind === "lab"
      ? "lab:\n  lang: java\n  build: maven"
      : "mr:\n  name: WordCount\n  build: maven"
    const md = `---
title: t
${head}
${mode ? `  mode: ${mode}\n` : ""}  entry: WordCountMain
  input: data/bigdata.txt
  output: out/wordcount
---

\`\`\`xml file=pom.xml
<project/>
\`\`\`

\`\`\`java file=src/main/java/com/zhangsan/hadoop/WordCountMain.java
package com.zhangsan.hadoop;
public class WordCountMain { public static void main(String[] args) {} }
\`\`\`

\`\`\`file=data/bigdata.txt
a
\`\`\`
`
    const mdPath = path.join(dir, "maven.md")
    fs.writeFileSync(mdPath, md)

    const jdkBin = path.join(dir, "fake-jdk", "bin")
    fs.mkdirSync(jdkBin, { recursive: true })
    for (const name of (WIN ? ["javac.exe", "jar.exe"] : ["javac", "jar"])) {
      fs.writeFileSync(path.join(jdkBin, name), "")
    }
    // 故意带空格：验证 Windows 下 mvn.cmd 整条命令行的引号处理
    const mavenBin = path.join(dir, "fake maven", "bin")
    fs.mkdirSync(mavenBin, { recursive: true })
    const mvn = path.join(mavenBin, WIN ? "mvn.cmd" : "mvn")
    const script = WIN
      ? '@echo off\r\nif not exist "%CD%\\target\\classes" mkdir "%CD%\\target\\classes"\r\necho jar > "%CD%\\target\\fake.jar"\r\necho . > "%CD%\\target\\classpath.txt"\r\nexit /b 0\r\n'
      : '#!/bin/sh\nmkdir -p "$PWD/target/classes"\necho jar > "$PWD/target/fake.jar"\necho . > "$PWD/target/classpath.txt"\nexit 0\n'
    fs.writeFileSync(mvn, script)
    if (!WIN) fs.chmodSync(mvn, 0o755)
    return { dir, mdPath, jdk: path.dirname(jdkBin), maven: path.dirname(mavenBin) }
  }

  t("build=maven：讲义 file= 围栏物化工程 → 调 Maven package → 收产物（compileOnly）", async () => {
    const { mdPath, dir, jdk, maven } = setupMaven()
    const r = await runDoc(fs.readFileSync(mdPath, "utf8"), {
      docDir: dir, jdkHome: jdk, mavenHome: maven, compileOnly: true, timeoutMs: 30000,
    })
    assert.strictEqual(r.ok, true, JSON.stringify(r.diagnostics))
    assert.strictEqual(r.stage, "done")
    const workdir = r.artifacts.workdir
    assert.ok(fs.existsSync(path.join(workdir, "pom.xml")), "pom.xml 物化到沙箱根")
    assert.ok(fs.existsSync(path.join(workdir, "src/main/java/com/zhangsan/hadoop/WordCountMain.java")), "Java 源码按围栏路径物化")
    assert.ok(fs.existsSync(path.join(workdir, "target/classes")), "Maven 构建产物目录存在")
    assert.ok(r.artifacts.jar?.endsWith("fake.jar"), `报告带回 Maven jar：${JSON.stringify(r.artifacts)}`)
    assert.ok(r.artifacts.sources.some(f => f.endsWith("WordCountMain.java")), "产物清单含学生源码")
  })

  t("lab:lang=java：纯 Java Maven 工程不需要 Hadoop（compileOnly 验构建链，kind=lab）", async () => {
    const { mdPath, dir, jdk, maven } = setupMaven(null, "lab")
    const r = await runDoc(fs.readFileSync(mdPath, "utf8"), {
      docDir: dir, docPath: mdPath, jdkHome: jdk, mavenHome: maven, compileOnly: true, timeoutMs: 30000,
    })
    assert.strictEqual(r.ok, true, JSON.stringify(r.diagnostics))
    assert.strictEqual(r.stage, "done")
    assert.strictEqual(r.kind, "lab")
    assert.strictEqual(r.scaffold, "project")
    assert.strictEqual(r.mode, "plain")
    assert.ok(fs.existsSync(path.join(r.artifacts.workdir, "target", "classes")))
  })

  t("固定运行目录：docPath 派生 .mdjob/<讲义名>，复用同一目录、清内容、保 target", async () => {
    const { mdPath, dir, jdk, maven } = setupMaven()
    const run = () =>
      runDoc(fs.readFileSync(mdPath, "utf8"), {
        docDir: dir, docPath: mdPath, jdkHome: jdk, mavenHome: maven, compileOnly: true, timeoutMs: 30000,
      })
    const r1 = await run()
    assert.strictEqual(r1.ok, true, JSON.stringify(r1.diagnostics))
    const workdir = r1.artifacts.workdir
    assert.strictEqual(path.basename(workdir), "maven", "目录名 = 讲义文件名去扩展名")
    assert.ok(fs.existsSync(path.join(workdir, "pom.xml")), "固定目录首跑照常物化")
    // 第二次：复用同一目录；预埋陈旧源码（mvn 会编译它，必须被清）与 target 标记（须保留）
    fs.writeFileSync(path.join(workdir, "src", "main", "java", "com", "zhangsan", "hadoop", "Stale.java"), "class Stale {}\n")
    fs.writeFileSync(path.join(workdir, "target", "keep.txt"), "x")
    const r2 = await run()
    assert.strictEqual(r2.ok, true, JSON.stringify(r2.diagnostics))
    assert.strictEqual(r2.artifacts.workdir, workdir, "重复运行复用同一固定目录")
    assert.ok(!fs.existsSync(path.join(workdir, "src", "main", "java", "com", "zhangsan", "hadoop", "Stale.java")), "陈旧源码被清")
    assert.ok(fs.existsSync(path.join(workdir, "target", "keep.txt")), "target/ 跨运行保留")
    assert.ok(fs.existsSync(path.join(workdir, "pom.xml")), "fixture 每次重新物化")
  })

  t("无 docPath：回退随机沙箱目录（旧调用方行为不变）", async () => {
    const { mdPath, dir, jdk, maven } = setupMaven()
    const r = await runDoc(fs.readFileSync(mdPath, "utf8"), {
      docDir: dir, jdkHome: jdk, mavenHome: maven, compileOnly: true, timeoutMs: 30000,
    })
    assert.strictEqual(r.ok, true, JSON.stringify(r.diagnostics))
    assert.match(path.basename(r.artifacts.workdir), /^r-\d{14}-/, "回退随机命名")
  })

  t("lab 写 mr 专属键（scaffold）→ spec 阶段点名", async () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "mrx-plain-"))
    const md = `---
title: t
lab:
  lang: java
  build: maven
  scaffold: project
  entry: Hello
  input: data/in.txt
  output: out/hello
---
`
    const r = await runDoc(md, { docDir: dir })
    assert.strictEqual(r.stage, "spec")
    assert.ok(r.diagnostics.some(d => d.message.includes("仅 mr: 段可写")), JSON.stringify(r.diagnostics))
  })

  if (HAS_JDK && HAS_HADOOP && process.env.MDX_MRRUN === "1") {
    console.log("== project 档实跑（MDX_MRRUN=1）==")
    await t("run：project 档 wordcount 真实提交（外部工程），输出 a/3 b/2 c/1", async () => {
      const { md, dir } = setup()
      const r = await runDoc(fs.readFileSync(md, "utf8"), { docDir: dir, hadoopHome: HADOOP_DEFAULT, timeoutMs: 300000 })
      assert.strictEqual(r.ok, true, `失败：${JSON.stringify(r.diagnostics)}\n${(r.job?.stderr || "").slice(-1200)}`)
      const part = fs.readFileSync(path.join(r.artifacts.output, "part-r-00000"), "utf8")
      assert.ok(/a\t3/.test(part) && /b\t2/.test(part) && /c\t1/.test(part), part)
      assert.ok(r.artifacts.sources.includes("WordCountMain.java"), "产物清单含学生文件（相对路径）")
    })
  } else {
    console.log("  - 跳过 project 档实跑（需 JDK + hadoop 发行版 + MDX_MRRUN=1）")
  }

  await Promise.all(pending)
  console.log(`通过 ${passed} 项${failures.length ? `，失败 ${failures.length} 项` : ""}`)
  for (const f of failures) console.log(`  ✗ ${f}`)
  process.exit(failures.length ? 1 : 0)
})().catch(e => { console.error("脚本自身失败:", e); process.exit(1) })
