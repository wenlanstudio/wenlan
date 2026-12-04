# samples — 可运行讲义示例

给用户看的八份示例。用文览打开这个目录，代码块上会出现 ▶ 按钮，点它就运行。
每份示例只演示一类写法，照着改内容就是你的第一份讲义。

## 示例清单

| 文件                       | 需要的环境                         | 演示什么                                                      |
| -------------------------- | ---------------------------------- | ------------------------------------------------------------- |
| `python-basic.specimen.md` | Python（装有 pandas）              | 普通可执行块、`file=` 写数据、`setup` 会话、`expect=` 核对    |
| `java-basic.specimen.md`   | JDK                                | 普通可执行块、`setup` 会话复用、`expect=` 核对、`demo` 只展示 |
| `quiz.specimen.md`         | 无                                 | 四种题目围栏：单选、多选、判断、填空、简答（五种写法）        |
| `diagram.specimen.md`      | 图表语言自带；matplotlib 需 Python | mermaid、plantuml、echarts、dot、matplotlib 五种代码型图表    |
| `mrjob/`                   | JDK 和 Hadoop                      | 一份讲义就是一个 MapReduce 作业，同一个题的四种写法           |

`mrjob/` 里的四份示例按 1、2、3、4 排好了顺序，说明见 `mrjob/README.md`。

## 环境在哪配

| 要什么                       | 在哪配                            |
| ---------------------------- | --------------------------------- |
| JDK                          | 文览的偏好设置，「JDK 目录」      |
| Python                       | 文览的偏好设置，「Python 解释器」 |
| Hadoop（只有 `mrjob/` 需要） | 系统环境变量 `HADOOP_HOME`        |

示例里不写这些路径。JDK 和 Python 填一次，所有讲义都生效。

## 读之前

讲义里能写的全部配置（front-matter、围栏标注、注释标记）列在生态根目录的
`AUTHORING-SPEC.md`，那份表是唯一的出处。
