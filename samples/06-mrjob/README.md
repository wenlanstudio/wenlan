# MapReduce 示例：一份讲义就是一个作业

五份示例是同一道词频统计题的五种写法，按顺序读，每份只比前一份多一个概念。

| 顺序 | 文件                              | 学生写的粒度                     | 这一份要看什么                                  |
| ---- | --------------------------------- | -------------------------------- | ----------------------------------------------- |
| 1    | `1-body-wordcount.md`             | 方法体（`scaffold: body`）       | 最小写法：front-matter 加两个代码片段，再加判分 |
| 2    | `2-class-wordcount.md`            | 完整类（`scaffold: class`）      | 类名必须遵守约定；`types` 可以省略              |
| 3    | `3-class-wordcount-driver.md`     | 完整类，外加驱动的 `main` 方法体 | `java driver` 片段：驱动改由学生自己写          |
| 4    | `4-project-wordcount/`            | 整个工程（省略 `scaffold`）      | 代码全在 `code/` 目录，讲义只写题面和判分       |
| 5    | `doc/1-2-实验-WordCount-Maven.md` | `file=` 围栏拼出 Maven 工程      | `build: maven`：讲义自己物化工程，再交给 Maven  |

## 怎么运行

- 前三篇：用文览打开讲义，点「运行整份作业」。
- 第四篇：打开 `doc/1-1-实验-WordCount.md`，同样点「运行整份作业」。front-matter 里的
  `projectDir: ../code` 指向讲义同级的 `code/` 目录，那里是一份带 `pom.xml` 的 Maven 工程。
- 第五篇：打开 `doc/1-2-实验-WordCount-Maven.md`。它不读外部 `code/`，讲义里的
  `file=pom.xml` / `file=src/main/java/…` 围栏直接物化出工程，再由 `mvn package` 构建。
- 每篇 front-matter 里都写了 `golden` 和 `asserts`，运行结束后两条断言都打 ✓ 就是通过。
- 运行产物在讲义旁的 `.mdjob/` 目录里，可以反复运行。

`mode` 决定怎么跑。第 2、3 篇写的是 `mode: unit`：用引擎自带的轻量驱动，不真正提交 Hadoop 作业，
更快。第 1、4、5 篇是 `local`（默认值）：在本机以本地模式提交一个真正的 Hadoop 作业。

## 环境

前四篇要 JDK 和 Hadoop，第五篇还要 Maven：

| 要什么 | 在哪配                       | 要求                                                                                |
| ------ | ---------------------------- | ----------------------------------------------------------------------------------- |
| JDK    | 文览的偏好设置，「JDK 目录」 | 本套示例在 JDK 17 上验证过                                                          |
| Hadoop | 系统环境变量 `HADOOP_HOME`   | 目录下要有 `share/hadoop`；Windows 下 `bin` 里还要有 `winutils.exe` 和 `hadoop.dll` |
| Maven  | 文览的偏好设置，`MAVEN_HOME` | 仅第五篇需要；留空则回落系统 `MAVEN_HOME` / `PATH`                                  |

改过环境变量后要重启文览。

## 四篇共用的约定

- **类名**：`name: WordCount` 决定类名是 `WordCountMapper`、`WordCountReducer`，驱动按这个名字装配，所以类名不能改。
- **`java map`、`java reduce`、`java driver` 片段**：`body` 档里写方法体；`class` 档里 map 和 reduce 写完整类，`driver` 仍然只写 `main` 方法体。
- **`file=` 块**：运行前把块内容写成文件，`input` 的相对路径以它为基准。
- **`demo` 块**：只展示，不参与运行。
- **`imports`**：织入时要补的 import，写在 front-matter 里。

## 完整的键和写法

本目录只演示最常用的几个键。`mr:` 段的全部键、断言的四种写法、作业阶段片段的清单，
见上一级的 `../AUTHORING-SPEC.md`，在「1.4 `lab:` 段」「1.5 `mr:` 段」和「2.3 作业阶段片段」几节。
