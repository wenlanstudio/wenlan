# 通用 MapReduce 执行器架构（四档提交粒度）

> 状态：**设计草案**（2026-11-12）。本轮只产出设计，未改任何产品代码。
> 关联：`../../../samples/06-mrjob/README.md`（L1 标本）、`../../../samples/AUTHORING-SPEC.md`（front-matter 与配置优先级）、
> `../FENCE.md`（通用块级 `expect=` 断言）、
> `../../../docs/design/course-workspace-design.md`（`code/` 章工作目录）。
>
> 目标：一份**不认识具体题目**的执行器，能验任意学生写的 MapReduce 代码，后续接进文览。
> 本文回答「四档粒度全做时，项目该怎么分模块」。

---

## 1. 两条正交轴（首要结构决策）

| 轴 | 取值 | 由谁分派 | 产物 |
|---|---|---|---|
| A · 代码粒度 `scaffold` | `body` / `method` / `class` / `project`（内部轴；文档词汇只暴露前三个，`project` = 省略 `scaffold`） | `scaffolds/index.js` | 一组完整 `.java` |
| B · 执行后端 `mode` | `unit` / `local` / `plain` / `yarn`（内部轴；文档词汇只暴露 unit/local/yarn，`plain` = `lab:` 派生） | `backend/index.js` | 一次运行的观测数据 |

**文档词汇（2026-12-05 裁决，`mr-job:` 退役）**：基础键 `lab:`（可判分实验：lang/entry/build/input/output/golden/asserts）+ 扩展键 `mr:`（= lab 字段 + 片段织入/类型契约/Hadoop 运行时/counter）。`lab:` 内部派生 `scaffold:project + mode:plain`，复用同一管线。

**两轴必须独立分派，绝不写成 4×3 = 12 个分支**。`execute()` 只做一次线性编排：
`spec → 收源码 → scaffolds[spec.scaffold] → validate → workdir → build → backend[spec.mode] → observe → asserts → RunReport`。
新增一档粒度或新增一个后端，都只加一个模块，不碰其它模块。

判分（谁判、怎么算分）不在执行器职责内——执行器只产出 RunReport 事实。

`scaffold` 是**判分契约**不是讲义标注：通用引擎里片段/程序由写法表达（裸块 vs `file=`，
DESIGN §5），粒度不进围栏；只有题目按档收学生代码、需要分派织入时 scaffold 才出现。
通用块级轻量断言另见 `FENCE §4 expect=`（stdout 包含 / 文件存在 / 文件内容包含）——
本执行器的 `asserts[]` 是判分专用重型断言，两者互补不重叠。

---

## 2. 在现有引擎里的落位：不另起炉灶

`lib/index.js` 已是四层架构（Runner → 语言模块 → 编排 → 门面），并有稳定结果契约
`{ok, kind, stdout, text, error, rows?, images?, session?, job?}`、events、journal/trace、
preset 六层配置、以及 `kind:"job"` 的异步长作业契约。MapReduce 执行器应作为**新的语言族 `hadoop`**
注册进 `LANGUAGES`，复用这一切，而不是另写一套引擎。

需要新增的两处引擎能力：

1. ~~`LANGUAGES.hadoop = require("./languages/hadoop")`~~ —— **M5 修订（2026-11-13）：体裁检测取代
   lang 路由**。mr 文档的块 lang 仍是 `java`（`java map` 片段），按 lang 认族必撞 jshell——
   改为 front-matter 体裁检测：`parse()` 见 `lab:` / `mr:` 段即 `kind: "lab" / "mr"`；**体裁是加法不是减法**，
   只有管线自营块（stage 片段 + job 提交块，`mrOwned`）收口到 runDocument，普通
   bash/java/tunnel 块照旧可执行——Hadoop 讲义本来就是混合体（hdfs 命令走 bash、java 基础
   走 jshell、片段归作业）。`jobSpecOf` 的 fail-closed 同步收窄到被消费块（stage/file）：
   普通块的问题（含主引擎的 `expect=`）不拦作业，各管各的辖区。
2. **门面 `runDocument(md, opts)`** —— 解决粒度错配。引擎现状是「一个围栏块 = 一次 `run(ctx)`」，
   而 mrjob 是「一篇文档 = 一个作业」。识别到 front-matter 的 `lab:` / `mr:` 段时，宿主把 ▶
   渲染成「运行整份作业」并调 `runDocument()`；块级 `run(ctx)` 仍保留给普通 jshell 块和
   未来的单块逻辑档。`runDocument` 委托 `lib/mr` 的 `runDoc`（薄门面），RunReport 原样过墙
   （宿主直接渲染 diagnostics/asserts/job），started/chunk/done 事件照发（family="job"）。

`lib/mr/` 是 hadoop 族的**内部子系统**，引擎其它部分不直接引用它。

**框架族的边界（2026-11-13 裁决）**：本执行器是 **hadoop 族**的形状——scaffolds/validate/backend
的词汇（Mapper 签名、`@Override`、LocalJobRunner）不可迁移。python 系框架（PySpark/PyFlink）
**不走本执行器**：学生代码就是几行变换链，主引擎的 setup 档 + 会话 + `expect=@` 文件断言
已经覆盖；需要新执行器的是 Scala Spark 这类自带构建链的族——届时**新增平行族** `lib/spark/`
（复用 JobSpec/RunReport 骨架、runDocument 门面与断言哲学），不碰 `lib/mr/`。为此 M0 契约
守三个口子：specVersion 可升、asserts kind 集合随版本扩展（当前未知 kind 仍报 problem，
不静默）、stage 用通用命名（build/submit/assert，非 javac/beeline 之类工具名）。

---

## 3. 目录结构

```
mdcode2run/
├─ lib/
│  ├─ index.js                    # +LANGUAGES.hadoop、+runDocument 门面（其余不动）
│  ├─ languages/
│  │  ├─ java.js                 # 不动：jshell 代码块，JDK17
│  │  └─ hadoop.js               # 新增：语言族适配器（薄，只做接口翻译）
│  ├─ runners/
│  │  └─ hadoop.js               # 新增：块级入口 → mr.execute()
│  └─ mr/                        # 新增：执行器核心
│     ├─ index.js                # execute(spec, ctx)：唯一的阶段编排入口
│     ├─ spec.js                 # JobSpec 解析 / 校验 / 默认值（lab:/mr: 双层词汇归一）
│     ├─ collect.js              # 从 md 围栏或目录收集学生源码与 fixtures
│     ├─ scaffolds/
│     │  ├─ index.js             # 注册表 + 按 scaffold 分派
│     │  ├─ skeleton.js          # 共用：类壳 / import / Driver 生成
│     │  ├─ body.js              # L1：函数体（现有 sample/mrjob/weave.js 搬入）
│     │  ├─ method.js            # L2：完整方法
│     │  ├─ class.js             # L3：完整类
│     │  ├─ project.js           # L4：完整工程
│     │  └─ remap.js             # lineMap + javac 诊断回映到学生行号
│     ├─ validate/
│     │  ├─ index.js             # 按 scaffold 选校验器
│     │  ├─ signature.js         # L2：方法名 / 形参类型 / @Override
│     │  └─ class-shape.js       # L3：类名 / extends / 泛型；L4：主类探测
│     ├─ env.js                  # 单基线环境解析、空格路径、hermetic conf
│     ├─ workdir.js              # .mdjob/ 沙箱、清理、进程树 kill
│     ├─ build.js                # javac / jar，classpath 白名单
│     ├─ backend/
│     │  ├─ index.js             # 按 mode 分派
│     │  ├─ unit.js              # A：MapContextImpl / ReduceContextImpl stub 直调
│     │  ├─ local.js             # B：java -cp 主类，LocalJobRunner（现有 submit 段）
│     │  └─ yarn.js              # C：yarn jar（预留；复用引擎 kind:"job" 契约）
│     ├─ observe.js              # stdout/stderr / counters / part-r-* / 耗时
│     ├─ asserts/
│     │  ├─ index.js             # 逐条执行 + 结果收集
│     │  ├─ match-output.js      # 主证据：真实输出比对
│     │  ├─ counter.js          # counter 断言
│     │  ├─ check-file.js        # 产物存在性
│     │  └─ static-rule.js       # 禁用 API 等（check-code 降级到此）
├─ requires.js          # 骨架依赖前置检查（class= / file=）
│     └─ report.js              # RunReport 构造 + 诊断分类
├─ sample/mrjob/                # 降级为「L1 标本 + 回归语料」
│  ├─ cli.js                    # 改薄壳：调 lib/mr.execute()
│  └─ test.js                   # 保留为 M1 的行为回归
└─ test/
   ├─ mr-spec.test.js
   ├─ mr-scaffold-{body,method,class,project}.test.js
   ├─ mr-validate.test.js
   ├─ mr-remap.test.js
   └─ mr-e2e.test.js            # 真实 Hadoop 门控（沿用 MDX_MRRUN=1）
```

---

## 4. 三个稳定契约

### 4.1 `JobSpec`（唯一输入）

```js
{
  specVersion: 1,
  id: "wordcount-basic",
  kind: "lab" | "mr",            // 作业体裁（FM 路径由 specFromFrontMatter 注入）
  scaffold: "project",           // 内部轴 body | method | class | project；文档词汇省略 = project
  mode: "plain",                 // 内部轴 unit | local | plain | yarn；lab 派生 plain，mr 缺省 local
  mode: "local",                 // unit | local | yarn；缺省 local
  job: {                         // scaffold !== project 时骨架所需
    name: "WordCount",
    types: { in: [...], "map-out": [...], out: [...] },
    combine: "reduce", input: "data/bigdata.txt", output: "out/wordcount",
    jar: "wc.jar", imports: [], classpath: "",
    mainClass: "",               // 仅 project 档；可省——validate 主类探测（§5 L4）
    projectDir: ""               // 仅 project 档必填：相对讲义目录；新布局 md 在 doc/ ⇒ "../code"
  },
  sources:  [ { role: "map", code: "...", file?: "src/WordCountMapper.java" } ],
  fixtures: [ { path: "data/bigdata.txt", content: "..." } ],
  golden:   { path: "out/wordcount/part-r-00000", content: "...", compare: "sorted-lines" },
  asserts:  [ { kind: "match-output", ... }, { kind: "counter", name: "MAP_OUTPUT_RECORDS", gte: 1 } ],
  limits:   { timeoutMs: 20000, maxOutputBytes: 1048576 }
}
```

`spec.js` 负责把 `lab:` / `mr:` front-matter 与载荷围栏**归一成同一份 JobSpec**；
未知键一律报 problem，不静默忽略（沿用 mrjob 的无歧义原则）。fm 顶层的 `scaffold:` / `mode:`
直通档位与后端（缺省 body/local——旧讲义零迁移）；`job.projectDir` 声明学生工程目录
（project 档目录外置，2026-11-13 裁决：工程不进 md）。**基准是讲义所在目录 `docDir`**：
课程工作区新布局里讲义在 `{course}/doc/`、工程是同级那一个 `{course}/code/`，故写
`projectDir: ../code`（`lib/mr/index.js` 的 `path.resolve(docDir, projectDir)`）；
`checkRequires()` 用该基准。注意 `requires: [file=…]` 的基准是
**工程目录**（写 `file=pom.xml`），两者别混。

`types` 按 scaffold 定必填集：body/method **必填**——骨架生成的依据与签名校验的基准，学生
片段里没有类型信息可推断；class 档类型已在学生代码里，可回读弱化为可选；project 档不收。
`types.in` 默认 `LongWritable, Text`（TextInputFormat 标准位），教师真正要写的只有
`map-out`/`out` 两个题目相关的槽位。它是黑板数据流图的机器可读版，一文档声明一次。

### 4.2 `WovenSources`（适配器的统一输出，也是唯一的接缝）

```js
{
  ok: true,
  files: { "WordCountMapper.java": { code, lineMap }, ... },  // 完整源码，键 = 文件名
  jar, mainClass, input, output, classpath,
  problems: []
}
```

**刻意与现有 `sample/mrjob/weave.js` 的返回同形**——`run.js` 的编译 / jar / 提交段
只消费 `{files, jar, mainClass, input, output, classpath}`，因此搬到 `build.js` / `backend/local.js`
时可原样复制，M1 的行为回归有保障。

### 4.3 `RunReport`（唯一输出）

```js
{
  specVersion: 1, id, scaffold, mode,
  ok, stage,                    // spec|collect|scaffold|validate|build|submit|assert
  diagnostics: [ { level, kind, message, file?, line?, studentLine? } ],
  asserts: [ { kind, passed, expected, actual } ],
  job: { counters, durationMs, outputFiles, bytes, code, stdout, stderr },
  artifacts: { workdir, sources, jar, output }
}
```

`job` 的 `code/stdout/stderr` 是 local 后端的进程观测（cli 要用），M4 observe 收口时
与 counters 一并规范化；`counters` 在 M1 恒为 `{}`。

`RunReport` 不带步骤位与得分位：`step.point` 是讲义里的分值载体，不是得分；
**只报事实，不算分**。
任何阶段失败都返回 RunReport（用 `stage` 指明死在哪），不抛异常——与引擎「失败走契约」铁律一致。

---

## 5. 四档适配器职责

| 档 | 学生提交 | 适配器动作 | 必做校验 | lineMap |
|---|---|---|---|---|
| `body` | ` ```java map ` 等方法体语句 | `skeleton.js` 生成类壳 + 签名 + import + Driver，片段嵌入方法体 | 片段必需且唯一、`types` 形状、角色冲突 | 逐行完整 |
| `method` | 完整 `protected void map(...)` | 生成类壳 + import + Driver，整段方法嵌入类体 | 方法名、形参类型与 `types` 一致、返回 `void`、**`@Override` 必须存在** | 方法级 |
| `class` | 完整 `public class XxxMapper extends Mapper<...>` | 校验形状，可选补 import，生成 Driver | 类名 = `{name}Mapper` / `{name}Reducer`、`extends`、泛型四元组、禁 `package` | 文件级 |
| `project` | 完整工程（含 Driver），**目录外置**：`projectDir` 相对讲义目录（新布局写 `../code`），工程不进 md | **零织入**：collectProjectDir 收 .java，文件按相对路径原样落 src/ | 主类存在（探测或 `mainClass` 显式）、路径不逃逸、输入/输出由 argv 传入 | 无（javac 诊断即学生行号，不经 remap） |

三个必须写进校验器的坑：

- **L2 签名陷阱**：学生漏写 `@Override` 且签名写错时，javac 会把它当新方法放行，
  Job 调用父类默认 `map` → 编译通过、输出为空。`signature.js` 必须显式比对，不能只靠编译器。
- **L3 类名契约**：Driver 由骨架生成时靠约定名引用 Mapper/Reducer，类名不符就装配不上。
- **L4 主类探测**：扫 `public static void main`，或由 `spec.job.mainClass` 显式声明；
  `run.js` 现有的 `java -cp ... <MainClass> <in> <out>` 传参方式天然兼容。

静态校验用轻量源码探针（正则 + 编译兜底），**不引入 Java parser**：错误定位靠 `lineMap` 回映，
最终正确性交给 javac 与真实输出。

---

## 6. 一次执行的阶段机

```
md / 目录
  → spec.js        解析 + 默认值（lab:/mr: 双层词汇）
  → collect.js     收学生源码与 fixtures
  → scaffolds[]    按 scaffold 归一成 WovenSources
  → validate[]     按 scaffold 静态校验（失败早退，RunReport.stage=validate）
  → workdir.js     建 .mdjob/ 沙箱、物化 fixtures、写 hermetic core-site.xml
  → build.js       javac → jar（失败经 remap 回映成学生行号）
  → backend[]      按 mode 运行；流式日志、超时、进程树 kill
  → observe.js     采集退出码 / stdout / stderr / counters / part-r-* / 耗时
  → asserts[]      逐条执行断言（主证据 = match-output + counters）
  → report.js      RunReport
```

`observe` 与 `asserts` 分离：执行器只负责「看到什么」，判分规则是数据（`spec.asserts`）。

---

## 7. 环境与配置（复用已踩过的坑）

`env.js` 收拢 `sample/mrjob/run.js` 里已验证的全部 Windows 适配，不要在别的模块里重写：

- **单一基线（2026-11-14 用户裁决）**：JDK 17 + Hadoop 3.1.3，`HADOOP_HOME` 固定指
  `D:\bigdata\hadoop\hadoop-3.1.3`；这份发行版自带 `bin/winutils.exe` / `hadoop.dll`
  与完整 `share/hadoop`，**不再维护两个 JDK、两个 Hadoop**，也不再需要
  `MDX_WINUTILS_HOME`。`jdkOf` 读 `MDX_JDK_HOME → JAVA_HOME`，`hadoopHomeOf` 读
  `MDX_HADOOP_HOME → HADOOP_HOME`，`nativeHomeOf` 在 3.1.3 的 bin 里直接命中 winutils。
  三个 `MDX_*` 是**遗留逃生口，已规划退役**（2026-11-17）：正确入口是宿主（文览）
  设置面板把 JDK / Hadoop 路径经 `opts.jdkHome` / `opts.hadoopHome` 注入，或走通用
  java 模块的「文档 → 引擎 config → 系统变量」链；`MDX_*` 只在宿主未传 override 时
  兜底，文览面板上线后移除。日常不设。
- **环境变量刷新**：Windows 改 `JAVA_HOME` / `HADOOP_HOME` 后，已启动的进程仍读到旧值；
  标本 `ready/run.cmd` 在脚本内钉死单基线，可直接跑，不必重启宿主。
- **空格路径**：子进程环境里改写为无空格运行时路径，不改机器全局。
- **hermetic 配置**：`hadoop.tmp.dir` / staging / local 全部钉进带盘符的作业目录，
  必须写 `core-site.xml` 前置进 classpath（`-D` 对 Hadoop 配置键无效）。
- **提交方式**：绕开 `hadoop.cmd`，用 `java -cp conf;classes;jars <MainClass> in out`；
  `java.library.path` 指向原生 bin。
- **进程回收**：超时用 `taskkill /T /F` 杀整棵树。运行目录三档：显式 `opts.workdir`（测试钉死）
  **> docPath 派生的固定目录 `.mdjob/<讲义名去扩展名>`**（讲义为真源：名字可预知，讲义里的
  本地 shell/powershell 块可以 `cd` 进去手动 build/run；重复运行复用同一目录，每次只清
  `src/classes/conf/data` 的**内容**，`target/` 保留给 maven 增量，目录本身永不删）
  **> 随机沙箱 `.mdjob/r-<时间戳>-<随机>/`**（无 docPath 的旧调用方；旧运行目录 best-effort
  回收，保留最近 3 个）。固定目录也不能「删了再建同名」：Windows 上被删目录遇未释放句柄会
  进入 delete-pending（杀软/资源管理器/索引器读过即可能），只能重启恢复（M5c 真机验收发现的
  缺陷）——固定名路线靠「只清内容、不删目录」绕开它。已知边界：同文档并发两次 runDocument
  共用同一固定目录（面板按钮置灰挡住常规路径）。
- **默认不解析 pom**：`project` 档默认 `job.build: javac`，只收 `.java`，依赖由引擎白名单给——
  绝不因为讲义里出现 `pom.xml` 就自动构建。`build: maven` 是**显式 opt-in**：一旦开启，
  Maven 会按自身生命周期执行 pom 中绑定到这些阶段的插件（含 exec 类插件），所以只对自己
  信任的讲义开启。工程必须由讲义里的 `file=pom.xml` / `file=src/main/java/…` 围栏物化进
  沙箱（不读外部 `projectDir`、不收 `requires`），宿主把面板 `maven.MAVEN_HOME` 经
  `opts.mavenHome` 注入；引擎只调用固定 goal
  `mvn -B -DskipTests package dependency:build-classpath`，再用产出的 `target/classes` +
  Maven 依赖 classpath + Hadoop 客户端 jar 走同一个 local 后端。**`lab:`（原 `mode: plain`）**
  是这条链的轻量分支：不牵 Hadoop 原生层与客户端 jar，直接用
  `java -cp target/classes:<maven deps> <entry> in out` 跑普通 Java main——教学样例
  `samples/07-maven/hello-world.md` 就不需要 Hadoop。

配置优先级沿用引擎六层 `tech < course < doc(front-matter) < chapter < block < engine`；
文档层用 `code-exec.hadoop.*` 或作业段（`lab:` / `mr:`），秘密只在 engine 层。

---

## 8. 与文览 / 文枢的接线

- 讲义带 `lab:` / `mr:` 段 → 体裁 `kind:"lab" / "mr"`（fences.js 检测）：块级 ▶ 只对管线自营块收口，
  整份作业走 `runDocument()`；普通 bash/java 块照旧走块级 `run()`（M5 修订，见 §2）。
- 运行沙箱 = 讲义目录 `.mdjob/<讲义名去扩展名>/`（固定命名，重复运行复用同一目录、
  只清内容，§7；无 docPath 的调用方回退 `r-<时间戳>-<随机>`）；学生工程是
  `{projectsRoot}/{course}/code/` 这**一个** Maven 工程（`code/` 下直接放 `pom.xml` /
  `src/main/java/…`，不再按工程名分目录；D12 2026-11-13 修订，见
  `course-workspace-design.md`）。讲义在 `{course}/doc/`，故 `projectDir: ../code`
  相对讲义目录解析。单一工程才能让实验 1 建的骨架在实验 2+ 被
  `requires` 精确检查到。`build: maven` 是另一条显式路径：讲义自身用 `file=` 围栏把
  `pom.xml` 与 `src/main/java/…` 物化进沙箱，不走 `projectDir` / `requires`；运行前
  `runDocument` 把宿主 `maven.MAVEN_HOME` 透传给引擎。两条路径共用 validate 与主类探测。
  2026-11-14 评估过 `docs/{用途}/` 分子目录布局并否决：
  `badProjectDir` 的单层 `../` 是防越界安全边界（两层 `../../code` 实测被拒，
  lab/pdir-verify 沙箱），目录维持平铺（course-workspace-design D14）。
- 结果卡 / 「映 · 览」投屏由宿主消费 RunReport；执行器不碰 DOM（引擎铁律）。
- 长作业（yarn / 班级批量）返回 `kind:"job"` 的 `{id, stop, done}`，复用 `runners/job.js` 的契约，
  不自造生命周期。

---

## 9. 改造路径（每一步都可回归，不推倒重来）

| 里程碑 | 内容 | 回归方式 |
|---|---|---|
| M0 | `spec.js` / `report.js` 契约定型，纯函数，零 Hadoop —— ✅ **2026-11-13**（`lib/mr/spec.js` + `lib/mr/report.js`；types 按档必填落地；mr-spec 13 项 + mr-report 5 项） | 单测 |
| M1 | 搬迁：`sample/mrjob` 的 parse→`scaffolds/body.js`、weave→`skeleton.js`+`remap.js`、run 的编译/提交→`build.js`+`backend/local.js`+`env.js`+`workdir.js`；`cli.js` 转薄壳 | **✅ 2026-11-13**（lib/mr/{collect,scaffolds/{skeleton,body,remap},env,workdir,build,backend/local,index}.js；标本规范化（demo 标注 + code-exec 死配置清除）；test.js 11/11 含 MDX_MRRUN=1 真实提交 a/3 b/2 c/1 + run.cmd 冒烟 + 织入产物逐字节比对） |
| M2 | 加 `method` / `class` / `project` 三档适配器 + 两个校验器 | **✅ 2026-11-13**（`scaffolds/{method,class,project,index}.js` + `validate/{signature,class-shape,index}.js`；fm 顶层 scaffold/mode 直通、projectDir 目录外置、class 档 types 回读 + Driver 省类型行、project javac 诊断不经 remap；L2 签名陷阱/L3 类名契约/L4 主类探测全在 validate 阶段拦——先于 javac，无需 JDK 即可测）|
| M3 | `backend/unit.js`（Context stub 直调） | **✅ 2026-11-13**（MdUnitDriver 与学生类同批编译：Mapper/Reducer.Context stub 直调 map/reduce，内存排序分组 + combiner 本地预聚合，落 part-r-00000；java 直启无 jar 无原生层；stub 抽象方法全集按 javac 点名闭环——32 个方法含 deprecated 缓存族；限 body/method/class 档） |
| M4 | `asserts/*` + `RunReport` | **✅ 2026-11-13**（`observe.js` counters 解析——展示名/枚举名/组名三级键；`asserts/index.js` 四 kind：match-output 走 golden（exact/sorted-lines）、counter 阈值、check-file present/absent、static-rule pattern 禁 API；失败记录照收 stage="assert"，只报事实不算分；fm 侧 asserts 走 kv 串列表、golden 走嵌套映射，`\n/\t` 转义解码） |
| M5 | 引擎接线 + 文览联调：体裁检测（`kind:"mr"`，管线自营块收口）+ `runDocument` 门面 + 文览 execService 桥/结果卡。~~languages/hadoop.js~~（M5 修订取消——体裁检测取代 lang 路由） | **M5a ✅ / M5b ✅ / M5c ✅（2026-11-13）**：a=引擎（fences isMrDoc/mrOwns + runDocument 门面 + 辖区收窄，mr-genre 7 项）；b=文览（execPanel「运行整份作业」+ RunReport 卡 + ipc run-document 通道 + mr 配置三路径，vue-tsc + 121 单测文件全绿）；c=CDP 真机验收（混合体块级收口/unit 0.4s/诊断回映「map 片段第 N 行」/断言 ✓✗/中文 i18n）+ 修 redirect：delete-pending 锁 → 每次运行独立沙箱（9c47951）并 UI 复验两次连跑均通过 |
| M6 | `backend/yarn.js` + 结果卡 / 投屏 | 真集群环境门控 |
| P1 | ~~教学接线引擎侧六项~~ **已退役（2026-12-19）**：步骤锁序 / 判分 / 实验报告整条考核链下线，`lib/mr/{steps,todo,guard}.js` 与门面的 `setTeacherTrace` / `stepsOf` / `guardStep` / `fillTodos` / `labReportOf` 一并移除；文档级运行记账与骨架前置检查保留（见 §11） | 39 套 `--quick` 回归 |

M1 之后 `sample/mrjob/` 不再是引擎，只作为「L1 标本 + 回归语料」保留。

---

## 10. 边界与风险清单

1. **两轴正交**：`scaffold` 与 `mode` 各有独立分派器，禁止在 `execute()` 里出现组合分支。
2. **RunReport 不算分**：引擎只报运行事实，不携带计分语义。
3. **`check-code` 降级**：宽松的文本比对对 MapReduce 的多种正确写法
   （`StringTokenizer` vs `split`、变量命名、循环形式）会大量误判；只用于禁用 API 等静态规则，
   主证据是 `match-output` 的真实输出加 counters。
4. **异步作业复用 `kind:"job"`**，不要另写一套启动/终止/日志协议。
5. **四档共用同一份沙箱结构与产物布局**（`.mdjob/r-*/` 下的 src|classes|data|conf|out），
   断言里的 `path=` 相对沙箱根解析、不随 scaffold 变化，
   否则断言要为四档各写一套。
6. **诊断回映是 L1/L2 的核心价值**：`lineMap` 必须在适配器里如实产出，
   学生看到的应是「map 片段第 2 行」而不是 `WordCountMapper.java:13`。
7. **L2/L3 的静态校验先于编译**：编译通过不等于形状正确（签名漏 `@Override`、类名不符都是
   「编译过但跑不出结果」的典型）。

---

## 11. 教学接线（已退役）

实验 / 作业 / 考试的步骤锁序、判分与实验报告整条考核链于 2026-12-19 下线，引擎侧随之移除：
教师录制 trace 的装载与定序（`setTeacherTrace` / `teacherTraceOf` / `localRuns`）、按 trace 序聚合的
`RunReport.steps`（`stepsOf`）、提前做守卫与通过判定（`guardStep`）、TODO 回填与实验报告拼装
（`fillTodos` / `labReportOf`），连同 `lib/mr/{steps,todo,guard}.js` 与对应测试。

保留的部分：

- **文档级运行记账**：`runDocument` 每次运行落一条 journal/trace（`src=document`，失败同样记，
  「跑过」是事实），`traceEntries()` / `traceOf()` 可读；`planTrace` 对它标 skip，
  ⏮ Replay Trace 不重演也不计 stale。
- **骨架依赖前置检查**（MR project 档）：实验 1 学生自建骨架；实验 2+ 讲义
  `requires: [class=…, file=…]` 显式声明依赖，`runDoc` 在 collect 之后、execute 之前精确检查，
  缺失 → 诊断「回到实验 1 初始化骨架」，连沙箱都不建。
- `fences.js` 的 `todo` 角色词表：非可执行的占位块标注。

引擎事实（仍适用）：one-shot shell 块的 cwd 是 **docDir**（shell.js 一次执行路径；章工作目录
仅 job 模式与 session 语言），file= 物化数据它看不见——shell 确认块读工程数据用
`../code/...` 相对路径。
