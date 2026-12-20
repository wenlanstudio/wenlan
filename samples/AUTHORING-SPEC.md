spec-version: 2

# 教学文档配置总表

一份 markdown 讲义里能写的全部**正式**配置，按写在哪里分三类：

- 一、front-matter（文档顶部）；

- 二、围栏（代码块的开栏行与块体）；

- 三、注释标记（正文里独占一行）。

规则：

- **一条一个条目，一行一项。** 讲义、帮助窗、AI 规范文件都读这一份表。

- **文档与代码不符时以代码为准**，并回来修表。改了代码要同步改表。

- **只列正式在用的条目。** 试用、已退役的语法不写进来。

- 密码、凭据、房间号等**不写进讲义**，见第四节。

## 零、认识文览

文览是 Markdown 编辑器 / 阅读器，也是教学客户端。同一份讲义有六种视图：

| 视图 | 是什么         | 什么时候用             |
| ---- | -------------- | ---------------------- |
| 文   | 源码编辑       | 写讲义、改代码         |
| 栏   | 源码与预览分栏 | 边写边看               |
| 页   | 按逻辑页分页   | 核对一页放得下多少内容 |
| 览   | 沉浸阅读       | 通读、校对             |
| 映   | 全屏放映       | 上课投屏演示           |

写出的讲义要在实际用到的视图下都能正确显示。本表只管"讲义里能写什么"，界面操作看应用内菜单。

课程目录是两层：`doc/` 放讲义（md + img + assets），`code/` 放实验工程（如 Maven 项目）。`doc/` 里的 md 用 `../code` 定位工程，不要把工程塞进 `doc/`。

两条写作红线：

- 实验手册正文不得含答案。答案只能出现在运行时（代码执行结果）或 `todo` 区由学生填写。
- 判分只认**执行事实**：教师 trace 定序 + 学生本地运行记录。文本写得再漂亮也不构成判分依据。

## 一、front-matter

写在文档最顶部的一对 `---` 之间：

```markdown
---
title: 第三章 MapReduce
theme: lecture
---
```

通用规则：

- 必须在文档第一行开始；只解析数字、布尔、去引号的字符串，不是完整的 YAML。
- 写了 front-matter，就只认你写的键，没写的键不补默认值；没写 front-matter 才用默认值。
- 不认识的键会被忽略，不报错。
- 支持缩进的映射和标量（如 `code-exec:` 段），不支持列表和更深的嵌套。

### 1.1 封面、页眉页脚、放映

| 键               | 取值                        | 默认      | 说明                                                                                                                                                               |
| ---------------- | --------------------------- | --------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `title`          | 文本                        | 无        | 文档题名。写了就自动生成封面页；不写就没有封面                                                                                                                     |
| `subtitle`       | 文本                        | 无        | 封面副标题                                                                                                                                                         |
| `author`         | 文本                        | 无        | 封面作者                                                                                                                                                           |
| `date`           | 文本                        | 无        | 封面日期，原样显示                                                                                                                                                 |
| `cover`          | 缩进映射（见下）            | 无        | docx 封面学校字段，仅配合 `format` 生效：`school` 置顶成校名大字，其余按 学院/专业/班级/学号/指导教师 译成「标签：值」，键序即显示顺序；未登记键原样输出「键：值」 |
| `datetime`       | 文本                        | 无        | `date` 的别名；两个都写时 `date` 优先                                                                                                                              |
| `book`           | 文本                        | 无        | 书名或课程名，显示在页眉左侧；没写时用 `title`                                                                                                                     |
| `header`         | `true` / `false` / `"文本"` | `true`    | 页眉。文本里可用变量 `%book` `%title` `%author` `%date` `%page` `%total` `%path`                                                                                   |
| `footer`         | `true` / `false` / `"文本"` | `true`    | 页脚，用法同 `header`                                                                                                                                              |
| `keywords`       | `A, B` 或 `[A, B]`          | 无        | 关键词；正文里出现就高亮，标题和代码块里不高亮                                                                                                                     |
| `headingDivider` | 1–6                         | `3`       | 第几级标题起，每出现一次就另起一页                                                                                                                                 |
| `theme`          | `lecture` / `sunset`        | `lecture` | 主题名；写错回退 `lecture`                                                                                                                                         |
| `paginate`       | `true`                      | 不打页码  | 页脚打页码，必须严格写 `true`                                                                                                                                      |
| `show`           | `page` / `element`          | `page`    | 放映形态：整页全显 / 逐元素揭示                                                                                                                                    |
| `page`           | `true` / `false`            | `true`    | 仅 `show: page` 时有效：`true` 逐元素游走，`false` 整页翻                                                                                                          |
| `toc`            | `true` / `false` / 1–6      | `true`    | 章节目录页；数字表示子项列到第几级；全篇不足两章时不插                                                                                                             |
| `stepLines`      | `true` / `false`            | `false`   | 放映时代码块逐行步进                                                                                                                                               |
| `semicolons`     | `false`                     | 开        | 只有写 `false` 才关闭「全角分号短句自动转列表」                                                                                                                    |

### 1.2 纸面与文档格式

| 键           | 取值                         | 默认           | 说明                                                                                                                                                          |
| ------------ | ---------------------------- | -------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `paper`      | `a4` / `letter`              | `a4`           | 纸型。键名必须小写 `paper`，值不分大小写                                                                                                                      |
| `format`     | `thesis` 或 `format:` 覆盖块 | 无（原始样式） | 文档格式 spec。写了才启用论文排版层，页视图 / PDF / docx 三处同一份 spec；不写就保持文览原始（MarkText 时代）样式，docx 也不套论文排版。未知预设回退 `thesis` |
| `paperTheme` | `thesis`                     | 无             | 旧键，仍认（只作用于页视图）；新文档只写 `format`，两者同现时 `format` 优先                                                                                   |

`format:` 覆盖块（`preset` 可省，默认 `thesis`；未写的属性继承预设）：

```yaml
format:
  preset: thesis
  crossref:
    numbering: chapter # 默认：每章独立编号（图 3-2）；global：全文顺序编号（图 2）
    chapter-level: 2 # 章标题的 markdown 级别（本模板 ## 第3章）
  typography:
    cjk-latin-space: keep # 默认 keep；remove 清除中文与英文/数字块之间的空格
  body:
    font-size: 14pt # 预设 12pt
    line-height: 1.6 # 预设 1.5
  h1:
    font-size: 18pt
  caption:
    font-size: 11pt
  table:
    width: 100% # 铺满版心；三线表见预设
    border-top: 2pt solid #000
    border-bottom: 0.5pt solid #000
  bibliography:
    hanging: 2ch # 悬挂 2 字符（citeproc 的 [n] 后已有制表符）
    tab-stop: 2ch
  page:
    margin-top: 2.5cm
    margin-bottom: 2.5cm
    margin-left: 3.0cm
    margin-right: 2.5cm
    gutter: 0.5cm # 左侧装订线
    header-distance: 1.5cm
    footer-distance: 1.75cm
    header-text: 本科毕业论文
```

| 槽             | 预设                                        | 可覆盖属性（CSS 属性名，值用 CSS 值）                                       |
| -------------- | ------------------------------------------- | --------------------------------------------------------------------------- |
| `body`         | 宋体小四 12pt、1.5 倍行距、首行 2 字符      | `font-family` `font-size` `line-height` `text-indent` `color` `margin`      |
| `h1`–`h4`      | h1 黑体 16pt 居中；h2 14pt 居中；h3/h4 12pt | `font-family` `font-size` `font-weight` `text-align` `text-indent` `margin` |
| `table`        | 表文 10.5pt 居中；三线表；铺满版心          | `font-size` `text-align` `width` `border-top` `border-bottom`               |
| `caption`      | 10.5pt 居中不缩进                           | `font-size` `text-align` `text-indent`                                      |
| `blockquote`   | 两侧缩进 2em、无左边线                      | `margin` `text-indent` `border-left`                                        |
| `code`         | 10.5pt                                      | `font-size`                                                                 |
| `bibliography` | 五号 10.5pt、1.25 倍、悬挂 2 字符           | `font-size` `line-height` `text-indent` `hanging` `tab-stop`                |
| `keyword`      | 首行不缩进                                  | `text-indent`                                                               |

- `text-indent: 2ch` 的语义是「2 个字符」：CSS 侧编译为 `2em`，docx 侧写 `w:firstLineChars="200"`；`hanging: 2ch` / `tab-stop: 2ch` 同理换算成 twips 写 `w:hanging` 与 `w:tabs`。
- `page:` 只服务 docx：边距/装订线/页眉页脚距离写 `w:pgMar`，`header-text` 写正文节页眉（封面、摘要/目录节无页眉）；纸面视图/PDF 仍按 `paper:` 与各自默认边距，不读 `page:`。
- docx 目前映射 `font-family` `font-size` `font-weight` `font-style` `color` `line-height` `text-indent` `text-align` `margin`、表格 `border-*`/`width`、文献 `hanging`/`tab-stop`；`color` 不写时标题等样式显式去掉 pandoc 默认主题色（h1/h2 原为蓝色），`font-style: normal` 把 pandoc 默认的斜体题注改成正体；链接颜色、脚注字号、h5/h6 仅页视图/PDF 生效。
- 表格字号落到 pandoc 的单元格段落样式 `Compact`（基于 BodyText→Normal），不应留在 `Table` 样式（那只是表格边框/宽度）；`table.width: 100%` 写样式级 `tblW`，但 pandoc 在每个表格实例上写 `tblW=auto` 会覆盖它——`finish_docx.py` 实例级改回 `pct 5000`、按版心宽均分 `gridCol`、补 `tblLayout=fixed`（否则 Word autofit 按内容重算，表格缩成窄条、中文拆行）。
- 表格规格（`finish_docx.py` 实例级）：整体 `w:jc=center` 居中；表头行靠 pandoc 的 `w:tblHeader` 标记识别，整行 run 加粗、单元格下框线写 `w:bottom sz=12`（1.5pt，盖过 `insideH` 细线）成三线表栏目线；每行 `w:trHeight=340 twips`（0.6cm，`atLeast` 防折行裁字）；单元格段落单倍行距（`w:spacing line=240 lineRule=auto`）。图/表题注由 `caption` slot 保证居中 + `firstLineChars=0`（pandoc 的 Caption/ImageCaption/TableCaption 三样式都映射）。
- 中英混排空格（docx，`static/docx/normalize-cjk-space.lua`）：`format.typography.cjk-latin-space: remove` 时，删除正文中「中文 ↔ 英文/数字块」之间的空格：`Spring Boot 是基于 Spring 生态` → `Spring Boot是基于Spring生态`，`独立成 jar 包` → `独立成jar包`。英文之间的空格（`Spring Boot`）保留；标题、图/表题注、代码块不动。默认 `keep`，不清。只作用在 docx 导出链，不动 md 源文件。
- 图/表题注编号（docx，`static/docx/auto-caption-number.lua`）：面向「AI 按文览规范生成、题注不写编号」的 md。`**图　系统架构**` / `**表　技术选型**`（或图/表后跟空格、全角空格、冒号）自动补成 `图 4-3　系统架构` / `表 2-1　技术选型`；已手写编号（`图 3-1`、`图一`）原样保留。`format.crossref.numbering: chapter`（默认）按章编号、遇章标题归零，`global` 全文顺序编号；`chapter-level` 指定章标题的 markdown 级别（默认 2）。正文里的「如图 4-3」引用不会自动跟着改；要真交叉引用得改用 `@fig:id` / `@tbl:id` 原生语法。
- 章节编号（docx，`static/docx/auto-heading-number.lua` + `finish_docx.py::_strip_title_number`）：标题**有手写编号就用手动、否则用 pandoc 自动编号**。Lua filter 逐个 Header 取纯文本，命中手写编号（第N章 / 第N章中文数字 / x.y / 一、 / （一） / 附录A）或结构性标题（题目/摘要/Abstract/参考文献/致谢/目录/附录）就加 `unnumbered`；pandoc 的 `--number-sections` 于是跳过它们，其余标题照常自动编号。注意 pandoc 的自动编号是烤进标题文本的纯文本（不是 Word 原生 numPr），所以判断必须在导出链做，Word 的「识别手动编号」帮不上。坑：pandoc docx writer 对 standalone 文档首个 h1 不遵守 unnumbered，仍写 `SectionNumber` run（`1`+tab），由 `_strip_title_number` 在 finish 阶段删掉（顺带避免题目被误判成正文起点）。全手写编号的模板不受混排跳号影响。
- 正文两端对齐：`body.text-align: justify` 只在 CSS 侧落 `var(--fmt-body-text-align)`；docx 侧**不写进 Normal 样式**（`w:jc=justify` 与 `w:ind firstLineChars` 同现会让部分 Word 判「文件损坏」拒开），改由 `finish_docx.py` 逐正文段落写 `w:jc=both`（标题/题注/页眉页脚/文献/关键词/表格内段落跳过）。
- 声明 `format` 的 docx 收尾（`static/docx/finish_docx.py`）：分节页码（封面无码；摘要默认无码，可开启大写罗马；目录大写罗马、默认与摘要连续；正文阿拉伯从 1）、目录挪到正文前且标题「目　录」独立成页且只收正文范围标题、每个一级标题另起一页、`cover:` 封面字段、`paper:`（a4/letter，缺省 a4）同步纸型、关键词段清首行缩进且「关键词：」落黑体、表格铺满版心、正文两端对齐、写 `w:updateFields` 让 Word 打开自动刷新目录域。
- `page.alternate-header: true` 的论文规范（`finish_docx.py`）：正文按章拆成 `w:type=oddPage` 分节符——章标题落奇数页，章末为奇数页时 Word 自动补一张偶数空白页（无页眉页码）；只有正文首节写 `pgNumType decimal start=1`，其余节省略继承，页码连续，且奇偶页页脚都写 PAGE 域。奇数页（含章首页）页眉 = `header-text`（论文题目），偶数页页眉 = `STYLEREF "标题 2"` 当前章标题；关掉时退回单页眉「题目 + 章名」、不拆章节分节。坑：`w:type` 描述**当前节**相对前一节如何开始，最后一节（body/sectPr）也要设 oddPage，否则末章落在偶数页；`evenAndOddHeaders` 下 Word 偶数页只认 `w:footerReference w:type="even"`，漏写就整页无页码。
- 目录收录范围（`finish_docx.py::_limit_toc_to_body`）：TOC 域指令加 `\b "WenlanBodyRange"`，正文起点到文档末尾加同名书签，题目 / 摘要 / Abstract 不进目录，参考文献等正文后置标题仍在。`\o "1-3"` 按**内建标题样式**收条目，段落实例写 `w:outlineLvl=9` 无效（实测），且摘要/Abstract 与章标题同为 Heading2，不能靠改样式排除（会破坏 STYLEREF 与章节分页）。

`cover:` 块（顶层缩进映射，只配合 `format` 生效；键序即封面显示顺序）：

```yaml
cover:
  school: 信阳师范大学 # 置顶成校名大字，不打标签
  college: 计算机与信息技术学院 # 学院：…
  major: 计算机科学与技术 # 专业：…
  class: 2022 级 1 班 # 班级：…
  student-id: 2022012345 # 学号：…
  advisor: 李四 教授 # 指导教师：…
```

- 导出带 `format` 的 docx 需要 pandoc、Python 3 + python-docx、以及与 pandoc 主.次版本匹配的 pandoc-crossref（或用 `WENLAN_PANDOC_CROSSREF` 指定路径）；详见 `samples/08-thesis/README.md`。

### 1.3 执行环境

全部写在 `code-exec:` 段里，按语言分组。**密码不能写在这里。**

| 键                             | 取值                      | 说明                                                             |
| ------------------------------ | ------------------------- | ---------------------------------------------------------------- |
| `code-exec.java.JAVA_HOME`     | JDK 根目录或其 `bin` 目录 | 编译、运行 Java 用哪个 JDK                                       |
| `code-exec.java.class-path`    | 分号分隔的路径串          | `dir/*` 表示该目录下全部 jar；相对路径以讲义所在目录为基准       |
| `code-exec.python.PYTHON_PATH` | 解释器路径                | 用哪个 Python                                                    |
| `code-exec.mysql.HOST`         | 主机名                    | 数据库地址                                                       |
| `code-exec.mysql.PORT`         | 端口号                    | 数据库端口                                                       |
| `code-exec.mysql.USER`         | 用户名                    | 数据库用户                                                       |
| `code-exec.mysql.DATABASE`     | 库名                      | 连接哪个库                                                       |
| `code-exec.hive.HOST`          | 主机名                    | Hive Server 地址                                                 |
| `code-exec.hive.PORT`          | 端口号                    | Hive Server 端口                                                 |
| `code-exec.hive.DATABASE`      | 库名                      | 连接哪个库                                                       |
| `code-exec.hive.USER`          | 用户名                    | Hive 用户                                                        |
| `code-exec.hive.JDBC_URL`      | JDBC 地址                 | 直接指定连接串                                                   |
| `code-exec.shell.SESSION`      | `false`                   | 关闭 shell 块会话（默认开）：每块一次性执行，从讲义目录起跑      |
| `code-exec.powershell.SESSION` | `false`                   | 关闭 PowerShell 块会话（默认开）：每块一次性执行，从讲义目录起跑 |

下面五个是更早的写法，写在 front-matter 顶层，仍然有效，但优先级低于 `code-exec:` 段：

| 键           | 说明                                                     |
| ------------ | -------------------------------------------------------- |
| `host`       | 远端主机（别名 `hostname`、`ssh_host`、`remote_host`）   |
| `user`       | 远端用户名（别名 `username`、`ssh_user`、`remote_user`） |
| 顶层其它键   | 值当作对应用户的密码（凭据表：键是用户名，值是密码）     |
| `JAVA_HOME`  | Java 的旧写法                                            |
| `class-path` | Java 类路径的旧写法                                      |

### 1.4 `lab:` 段（实验规格）

讲义顶部写了 `lab:` 段，这一篇就是一份**可判分实验**：把工程物化（或指向外置工程）→
构建 → 跑入口 → 断言核对。段内的键是平铺的。`lab:` 是基础词汇，MapReduce 见 §1.5 `mr:`。

| 键               | 取值                     | 默认         | 说明                                                                        |
| ---------------- | ------------------------ | ------------ | --------------------------------------------------------------------------- |
| `lang`           | `java`（`python` 预留）  | 必填         | 语言绑定；构建枚举、工具链、运行命令都由它决定                              |
| `name`           | 文本                     | 讲义文件名   | 作业标识                                                                    |
| `build`          | `javac` / `maven`        | `javac`      | 构建方式；`maven` 时工程由讲义 `file=` 围栏物化                             |
| `entry`          | 类名                     | 自动探测主类 | 跑哪个入口；java = 全限定类名或简名                                         |
| `projectDir`     | 相对路径                 | —            | 外置学生工程目录；`build: javac` 时必填，工程与讲义同级时写 `../code`       |
| `input`          | 相对路径                 | 必填         | 输入数据，作为运行参数 `args[0]`                                            |
| `output`         | 相对路径                 | 必填         | 输出目录，作为运行参数 `args[1]`                                            |
| `golden.path`    | 相对路径                 | —            | 标准答案文件的位置                                                          |
| `golden.content` | 文本                     | —            | 标准答案内容                                                                |
| `golden.compare` | `exact` / `sorted-lines` | `exact`      | 与标准答案比对的方式                                                        |
| `asserts`        | 列表，每项一行 `kind=…`  | 空           | 判分断言，写法见下                                                          |
| `requires`       | 字符串列表               | 空           | 前置检查，每项写 `class=类名` 或 `file=工程内相对路径`（仅 `build: javac`） |

说明：

- `build: maven` 走讲义物化：用 `file=pom.xml` 与 `file=src/main/java/…` 围栏写工程，
  不能同时写 `projectDir` / `requires`。Maven 路径取偏好设置「代码执行」的
  `MAVEN_HOME`，留空则回落系统 `MAVEN_HOME` / `PATH`。引擎只跑
  `mvn -B -DskipTests package dependency:build-classpath` 这组固定 goal。Maven 仍会按
  生命周期执行 pom 中绑定的插件，故 `build: maven` 只对可信讲义开启。
  物化目录固定为 `.mdjob/<讲义文件名去扩展名>`：重复运行复用同一目录（只清内容、
  保留 `target/`），讲义里的本地 shell/powershell 块可以 `cd .mdjob/<名>` 手动
  build/run，例子见 `07-maven/hello-world.md` 的「手动构建与运行」。
- 不需要 Hadoop，也不加 Hadoop 客户端 jar；输入输出作为 `args[0]` / `args[1]` 传入。
  典型例子见 `07-maven/hello-world.md`。
- `lang` 当前只实现 `java`；写其他值会在运行时报「语言绑定未实现」。

`asserts` 每一项的写法：

| `kind`         | 其它键                                 | 含义                                      |
| -------------- | -------------------------------------- | ----------------------------------------- |
| `match-output` | `path`、`content`                      | 输出文件存在且内容一致                    |
| `counter`      | `name`，外加 `gte`、`lte`、`eq` 三选一 | 作业计数器满足阈值；**仅 `mr:` 段**       |
| `check-file`   | `path`，可选 `mode`                    | 文件存在（`present`）或不存在（`absent`） |
| `static-rule`  | `rule`、可选 `pattern`                 | 源码静态规则，如禁用某个 API              |

### 1.5 `mr:` 段（MapReduce 实验规格）

`mr:` = `lab:` 的全部字段（`lang` 除外——MR 固定 Java）+ 下表的扩展键。MapReduce
讲义顶部写 `mr:` 段，整篇按一份 MR 作业运行。

| 键              | 取值                        | 默认                 | 说明                                                         |
| --------------- | --------------------------- | -------------------- | ------------------------------------------------------------ |
| `scaffold`      | `body` / `method` / `class` | 不写 = 整个工程      | 学生交的代码粒度：方法体 / 完整方法 / 完整类；不写即整工程档 |
| `mode`          | `unit` / `local` / `yarn`   | `local`              | 运行方式：引擎 stub 直调 / 本机 Hadoop / 集群（未实现）      |
| `name`          | 文本                        | 片段档必填           | 作业名，决定骨架类名契约（`{name}Mapper` 等）和默认 jar 名   |
| `types.in`      | 类型列表                    | `LongWritable, Text` | 输入的键值类型                                               |
| `types.map-out` | 类型列表                    | 片段档必填           | Map 输出的键值类型                                           |
| `types.out`     | 类型列表                    | 片段档必填           | 最终输出的键值类型                                           |
| `combine`       | `reduce` 或不写             | 不写                 | 复用 Reducer 作 Combiner                                     |
| `jar`           | 文件名                      | 作业名小写加 `.jar`  | 打出的 jar 名；整工程档默认 `job.jar`                        |
| `imports`       | 字符串列表                  | 空                   | 织入代码时要补的 import                                      |
| `classpath`     | 文本                        | 空                   | 额外类路径                                                   |

说明：

- 整工程档（省略 `scaffold`）不能写 `types`、`combine`、`imports`、`classpath`、
  `scaffold`、`mode`，写了会报错；`entry` 可省（自动探测主类）。
- 片段档不能写 `build`、`projectDir`、`entry`。
- `counter` 断言仅 `mr:` 段可用。

### 1.6 归属

| 键              | 取值               | 说明                                                          |
| --------------- | ------------------ | ------------------------------------------------------------- |
| `course`        | 课程名称           | 发布到教学平台时必填，须与建课时的名称逐字一致                |
| `chapter`       | 整数               | 章号。不写则归到课程级「未分章」                              |
| `material_type` | `lecture` / `bank` | 讲义 / 题库类讲义，默认 `lecture`。设计已定，平台表结构待实施 |

### 1.7 讲义里常见、但代码不读的键

这些键写了没有效果，仅为提醒，新讲义不必写。

| 键           | 说明       |
| ------------ | ---------- |
| `marp`       | 代码不读取 |
| `categories` | 代码不读取 |
| `tags`       | 代码不读取 |

## 二、围栏

围栏的开栏行长这样：

````text
```lang  旗标  键=值
```
````

- 语言写在最前，后面是空格分隔的标注。
- 值里有空格时用单引号或双引号包住。
- 不认识的词被忽略；不认识的 `键=值` 会被记下，该块不执行，只展示。

### 2.1 代码块标注

| 标注                       | 说明                                                                 |
| -------------------------- | -------------------------------------------------------------------- |
| `demo`                     | 只展示，不执行，不出运行按钮                                         |
| `setup`                    | 建立会话时自动先运行一次，必须可重复运行                             |
| `job`                      | 异步作业：立即返回，日志持续输出，可终止；只支持本机                 |
| `file=`                    | 相对路径。点运行只把这个块写成文件。`../` 开头表示写到讲义的同级目录 |
| `file=user@host:/绝对路径` | 写到远端机器                                                         |
| `expect=`                  | 一段文本。运行后输出里必须包含它                                     |
| `expect=@相对路径`         | 运行后该文件必须存在且非空                                           |
| `expect=@相对路径:文本`    | 运行后该文件必须存在且包含这段文本                                   |
| `timeout=`                 | 正整数秒。无输出超过这么久就判定超时；有输出会续期                   |

规则：

- `demo`、`setup`、`file=`、`job` 四个两两互斥，不能同时出现在一个块上。
- `expect=` 可以挂在普通代码块和 `setup` 上，不能挂在 `demo`、`file=`、`job` 上。
- `file=` 的值不能是绝对路径，不能含 `..`（开头的单层 `../` 除外）。
- 冲突或路径非法的块不执行、不写盘，只展示。

### 2.2 可运行的语言标签

| 语言       | 标签                                | 运行方式                                                 |
| ---------- | ----------------------------------- | -------------------------------------------------------- |
| Python     | `python`、`py`                      | 常驻会话，同一篇讲义里共享变量；最后一行表达式直接显示值 |
| Java       | `java`、`jshell`                    | 常驻会话，同一篇讲义里共享状态                           |
| Shell      | `bash`、`sh`、`shell`               | 一次性执行                                               |
| PowerShell | `powershell`、`pwsh`、`ps1`         | 一次性执行                                               |
| MySQL      | `sql`、`mysql`                      | 常驻连接，返回行                                         |
| Hive       | `hive`、`hql`、`hiveql`、`sparksql` | 常驻会话，返回行                                         |

会话按文档划分：同一篇讲义里同一种语言共享一个会话，跨章也共享；换文档才换。

### 2.3 作业阶段片段

带 `mr:` 段且是片段档（写了 `scaffold`）的讲义里，用下面的写法标明一个块是作业的哪个阶段。开栏行是 `java` 加阶段名。

| 开栏行                | 说明         |
| --------------------- | ------------ |
| ` ```java map `       | Map 阶段     |
| ` ```java reduce `    | Reduce 阶段  |
| ` ```java combine `   | Combine 阶段 |
| ` ```java partition ` | 分区器       |
| ` ```java driver `    | 作业驱动类   |

### 2.4 题目

块体是一个 JSON 对象，题型由围栏语言决定，开栏行不写任何参数。

| 围栏          | 含义 | 必填字段                    |
| ------------- | ---- | --------------------------- |
| `quiz-single` | 单选 | `stem`、`options`、`answer` |
| `quiz-multi`  | 多选 | `stem`、`options`、`answer` |
| `quiz-fill`   | 填空 | `stem`、`answer`            |
| `quiz-essay`  | 问答 | `stem`                      |

JSON 字段：

| 字段         | 说明                                                                                |
| ------------ | ----------------------------------------------------------------------------------- |
| `stem`       | 题干。字符串                                                                        |
| `options`    | 选项。字符串数组，不带字母前缀，显示用的字母按顺序生成；填空、问答不能写            |
| `answer`     | 答案。单选只认 `"A"`–`"F"`；多选只认 `"AB"` 这种大写字母串；判断只认 `true`/`false`；填空填答案文本；问答可省。数字、数字串、数字数组、小写字母、`"T"`、`"正确"` 一律拒收 |
| `explain`    | 解析。秘密字段，学生版会删掉                                                        |
| `type`       | 只在 `quiz-single` 里写 `"judge"` 表示判断题，此时不写 `options`                    |
| `point`      | 分值                                                                                |
| `difficulty` | 难度                                                                                |
| `kp`         | 知识点。字符串或字符串列表                                                          |
| `limit`      | 作答限时（秒）。编辑器的题卡不显示它，是否被其它环节读取待核实                      |

示例：

````markdown
```quiz-single
{
  "stem": "以下哪个是进程的基本状态？",
  "options": ["运行", "就绪", "死亡", "超频"],
  "answer": "A",
  "explain": "进程三种基本状态：就绪、运行、阻塞。"
}
```
````

### 2.5 代码型图表

围栏语言是下面这些时，块体按图渲染而不是当代码显示。

| 围栏语言     | 图表                                 |
| ------------ | ------------------------------------ |
| `mermaid`    | Mermaid 流程图、时序图等             |
| `plantuml`   | PlantUML                             |
| `vega-lite`  | Vega-Lite 统计图                     |
| `flowchart`  | 流程图                               |
| `sequence`   | 时序图                               |
| `graphviz`   | Graphviz 关系图                      |
| `dot`        | Graphviz 关系图（`graphviz` 的别名） |
| `wavedrom`   | 时序波形图                           |
| `echarts`    | ECharts 图表                         |
| `chart`      | Chart.js 图表                        |
| `chartjs`    | Chart.js 图表（`chart` 的别名）      |
| `abc`        | ABC 乐谱                             |
| `drawio`     | draw.io 图                           |
| `matplotlib` | Python matplotlib 代码，运行后出图   |
| `svg`        | SVG 图形；放映时是否渲染未核实       |

## 三、注释标记

写在正文里，必须独占一行，缩进不超过三个空格。

| 标记                   | 说明                                                         |
| ---------------------- | ------------------------------------------------------------ |
| `<!-- pagebreak -->`   | 纸面视图强制分页                                             |
| `<!-- begin -->`       | 分栏开始                                                     |
| `<!-- begin 30:70 -->` | 分栏开始并指定各栏占比；占比须为正整数且和为 100，省略则等宽 |
| `<!-- split -->`       | 栏与栏的分隔                                                 |
| `<!-- end -->`         | 分栏结束                                                     |
| `---`                  | 单独一行、上下空行时是放映分页符，不是分隔线                 |

分栏规则：

- 栏数等于 `split` 的个数加一，最多三栏；超了整组退回普通排列。
- 占比个数要和栏数一致，否则按等宽。
- `begin` 没有配对的 `end`、嵌套、孤立的 `split` 都不生效，内容原样保留。
- 分栏内部不会被自动切页；装不下时只提示，不拆开。

## 四、不写进讲义的配置

| 内容                       | 放在哪                                     |
| -------------------------- | ------------------------------------------ |
| 数据库密码、SSH 密码、私钥 | 引擎的本机配置，由任课教师在自己机器上设置 |
| 课堂房间的房间号、房口令   | 教学平台服务端，讲义里不写                 |

## 五、普通写法会被特殊处理的地方

这几处不是配置，是普通 markdown 被赋予的含义。写讲义时容易误触。

| 写法                                           | 实际效果                                                                                    |
| ---------------------------------------------- | ------------------------------------------------------------------------------------------- |
| 单独一行的 `---`                               | 分页符                                                                                      |
| 一段话里用全角分号 `；` 连接多个短句           | 自动转成无序列表；`semicolons: false` 关闭                                                  |
| 紧贴表格、代码块、列表、图片、公式前的唯一段落 | 可能被当作「引导语」，和后面的内容排在同一页                                                |
| 紧贴上述内容后的唯一段落                       | 可能被当作「结束语」，同样排在同一页                                                        |
| 正文标题                                       | 每个标题都可能另起一页，取决于 `headingDivider`；文档题名只写在 `title`，不要在正文里重复写 |

## 六、给 AI 的约定

文览可把本文件生成到课程根目录的 `AGENTS.md` / `CLAUDE.md`，外部 AI 打开工作目录时自动读取。本文件就是那份规范——AI 写出的讲义要遵守上面全部条目，另外：

- 每次接到任务先读 `.wenlan/ai-task.md`：里面写明意图、选区原文、来源文档。该任务是覆盖写的单发任务，不含历史；用户未读任务文件时可直接看剪贴板里的选区。
- 实验手册正文不得含答案，答案只在运行时或 `todo` 区由学生填写；不要试图在 markdown 里藏答案或绕过判分。
- 讲义可写、可还原到服务器最新版本。

### 样例索引：什么时候读样例

本文件只讲规则，样例正文不进 `AGENTS.md` / `CLAUDE.md`。规则够用时直接按规则写；只有用户点名样例、需要现成写法、或规则解释仍不够直观时，才按需读样例。

若工程根下存在 `samples/`，按下列相对路径读取；否则不要猜文览安装包路径，直接向用户要样例路径，或让用户从帮助菜单打开内置样例。

| 要解决什么                            | 先读                                                                        |
| ------------------------------------- | --------------------------------------------------------------------------- |
| 第一份讲义怎么起                      | `samples/00-start/`                                                         |
| 代码块怎么执行、写文件、核对结果      | `samples/01-exec/`                                                          |
| 题目怎么写、答案何时可见              | `samples/02-quiz/`                                                          |
| 代码块里怎么画图                      | `samples/03-diagram/`                                                       |
| 分页、分栏、纸型、放映怎么控制        | `samples/04-layout/`                                                        |
| 怎么用断言核对运行结果                | `samples/05-assert/`                                                        |
| MapReduce 整篇讲义怎么组织            | `samples/06-mrjob/`                                                         |
| 用 Maven 跑普通 Java 工程             | `samples/07-maven/`                                                         |
| 写本科毕业论文、套论文排版、导出 docx | `samples/08-thesis/`（说明见其 `README.md`，最小覆盖示例 `format-demo.md`） |

样例只是示例，不是规范。样例和本文件冲突时，以本文件为准，并提示用户修正样例。
