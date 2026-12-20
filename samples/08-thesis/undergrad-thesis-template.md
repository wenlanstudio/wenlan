---
title: '[论文题目]'
subtitle: '本科毕业论文（设计）'
author: '[作者姓名]'
date: '[2026 年 6 月]'
cover:
  school: '[学校名称]'
  college: '[学院]'
  major: '[专业]'
  class: '[班级]'
  student-id: '[学号]'
  advisor: '[指导教师]'
keywords: '[关键词1, 关键词2, 关键词3]'
format:
  preset: thesis
  page:                 # 只影响 docx，按学校模板改数值
    margin-top: 2.5cm
    margin-bottom: 2.5cm
    margin-left: 3.0cm
    margin-right: 2.5cm
    gutter: 0.5cm
    header-distance: 1.5cm
    footer-distance: 1.75cm
    header-text: '本科毕业论文'
bibliography: references.bib
paper: a4
headingDivider: 1
paginate: true
header: '[论文题目]'
semicolons: false
---

<!--
本科毕业论文通用模板 · 使用说明（一份 md，两条排版链）

【format: thesis 管什么】
  docx 导出：按 thesis 预设现场生成 reference.docx，正文宋体小四（12pt）、西文
  Times New Roman、1.5 倍行距、首行缩进 2 字符；h1 黑体三号居中，h2 四号黑体，
  h3/h4 小四黑体；图题/表题五号居中；三线表铺满版心；参考文献悬挂 2 字符
  （[n] 后制表符对齐内容）；关键词段不缩进且「关键词：」落黑体。
  format.page 写页边距、装订线、页眉页脚距离与正文页眉文字（封面/前置节无页眉）
  ——这组参数只进 docx；页视图 / PDF 仍按 paper: 与各自默认边距。
  改 fm 里的 format 覆盖项即可改整篇格式。
  页视图 / PDF：同一预设驱动纸面主题（原 paperTheme 键已由 format 取代），
  屏显页数 = printToPDF 页数。paper: a4 声明 A4；headingDivider: 1 让一级标题
  另起一页；paginate / header 分别给放映页码和页眉文字；semicolons: false 关掉
  「全角分号自动转列表」，否则学术句子会被拆成列表。

【章节 / 图表 / 参考文献：编号都自动生成，别手写】
  · 章节号来自 markdown 标题层级：`# 绪论` → 「1 绪论」，`## 研究背景与意义`
    → 「1.1 研究背景与意义」。摘要、Abstract、参考文献、致谢加 {.unnumbered}。
  · 图题写在图片后面：`![系统架构](screenshots/fig4-1.png){#fig:arch}`，
    pandoc-crossref 自动编号成「图 4.1: 系统架构」；正文引用写 `如图 [@fig:arch] 所示`。
  · 表题写在表格前面：`Table: 系统技术选型 {#tbl:stack}`；正文引用写
    `如表 [@tbl:stack] 所示`。图中编号按章，crossref 与 pandoc 版本必须匹配。
  · 参考文献由 `bibliography: references.bib` + 正文 `[@zhang2023]` 引用生成，
    走 GB/T 7714—2015 顺序编码；参考文献一节不要手写 [1][2] 条目。

【目录 / 页码 / 封面】
  · 正文里的 [TOC] 是页视图 / PDF 导出链的占位符；docx 导出会自动跳过它，
    改由 pandoc 在「Abstract 之后、正文第一章之前」生成目录，标题「目　录」独立成页。
    目录是 Word 域：导出时写了 w:updateFields，Word 打开会自动刷新页码；没刷新就
    Ctrl+A → F9。
  · 分节页码自动生成：封面不编页码且无页眉；摘要 / Abstract 默认无页码、无页眉
    （设置页「页面」Tab 可开启大写罗马页码）；目录无页眉、用大写罗马数字（I、II…），
    开启摘要页码后默认与摘要连续；正文用阿拉伯数字从 1 重新起算。默认页眉一条里
    同时显示题目与当前章名（避免 Word 为奇偶页眉插空白页），要恢复奇偶页眉可在
    format.page 写 `alternate-header: true`。每个一级标题（各章、参考文献、致谢）另起一页。
  · 封面：题目 / 副标题 / 作者 / 日期 来自 title / subtitle / author / date；
    cover: 块补学校字段——school 置顶成校名大字，其余按「学院 / 专业 / 班级 / 学号 /
    指导教师」译成「标签：值」排在作者与日期之间（键的先后就是显示顺序）。

【docx 导出前必须替换的占位】
  · mermaid / plantuml / echarts 围栏只在页视图渲染，docx 里会变成代码块。
    导出前把围栏换成真实截图，并用 `![题注](path){#fig:id}` 写图题（模板里
    每个围栏旁都给了替换示例）。
  · screenshots/ 里的占位图换成真实截图；方括号 [ ] 占位全部替换。
  · 查重与格式终审以学校模板为准，文览负责写作与排版层，不替代学校模板。
-->

# 摘　要 {.unnumbered}

[写 300–500 字。依次说明：课题背景与要解决的问题 → 本文做了什么（方法/系统/实验）→ 主要结果 → 结论与意义。不要写成大纲，要能独立成篇。]

**关键词：** [关键词1]；[关键词2]；[关键词3]

# Abstract {.unnumbered}

[Write 150–250 words. Mirror the Chinese abstract: background, what this thesis does, main results, conclusion. Use past tense for methods and present tense for conclusions.]

**Key words:** [keyword 1]; [keyword 2]; [keyword 3]

<!-- 页视图 / PDF 的目录占位符；docx 导出会跳过这一段，目录由 --toc 生成。 -->

[TOC]

<!-- pagebreak -->

# 绪论

## 研究背景与意义

[交代问题从哪来、为什么值得做、做完有什么用。用 2–3 段，先大背景再具体痛点，落到本文的研究价值；相关研究可引用 [@zhang2023]。]

## 国内外研究现状

[按国外/国内或按技术路线分类综述，最后一段点出现有工作的不足，引出本文工作——不要只做文献罗列，可参照 [@smith2020] 的组织方式。]

## 主要工作与论文结构

[列出本文 3–5 项主要工作；再用一段说明全文章节安排。]

# 相关技术介绍

[只介绍论文真正用到的技术，写清「是什么 + 为什么选它」。]

Table: 系统技术选型 {#tbl:stack}

| 层次     | 技术          | 版本    | 用途         |
| -------- | ------------- | ------- | ------------ |
| [前端]   | [Vue 3]       | [3.3.x] | [页面构建]   |
| [后端]   | [Spring Boot] | [2.7.x] | [业务服务]   |
| [数据库] | [MySQL]       | [8.0]   | [数据持久化] |

[如表 [@tbl:stack] 所示，选型覆盖前端、后端与数据层。]

# 系统需求分析

## 功能需求

[分角色描述用例，再给出用例图。图题写在图下方。]

```plantuml
@startuml
skinparam shadowing false
skinparam defaultFontName Microsoft YaHei
skinparam defaultFontSize 13
skinparam usecaseBackgroundColor #e8f0fe
skinparam usecaseBorderColor #4a6fa5
left to right direction
actor 用户 as U
rectangle 系统 {
  usecase "注册 / 登录" as UC1
  usecase "[核心功能]" as UC2
  usecase "[次要功能]" as UC3
}
U --> UC1
U --> UC2
U --> UC3
@enduml
```

<!-- docx 导出前把上面的围栏替换为下面这行真实截图（编号自动）：
![系统用例图](screenshots/fig3-1.png){#fig:usecase}
正文写：如图 [@fig:usecase] 所示，系统分为三类用例。
-->

## 非功能需求

[性能、安全、可用性、可维护性，尽量给出可测量的指标，如响应时间、并发数。]

# 系统设计

## 总体架构设计

[先文字说明分层与职责，再给架构图；图题在图下方。]

```mermaid
%%{init: {'theme':'base','look':'neo','themeVariables':{'primaryColor':'#e8f0fe','primaryBorderColor':'#4a6fa5','lineColor':'#5a6b7b','fontFamily':'Microsoft YaHei','fontSize':'14px'}}}%%
flowchart TB
    subgraph CL[客户端层]
        A1[浏览器]
    end
    subgraph SL[应用层]
        B1[用户服务]
        B2[业务服务]
    end
    subgraph DL[数据层]
        MY[(MySQL)]
    end
    CL --> SL
    SL --> MY
    style CL fill:#f5f7fa,stroke:#4a6fa5
    style SL fill:#eef3f9,stroke:#4a6fa5
    style DL fill:#f5f7fa,stroke:#4a6fa5
```

<!-- docx 导出前把上面的围栏替换为下面这行真实截图（编号自动）：
![系统总体架构图](screenshots/fig4-1.png){#fig:arch}
正文写：如图 [@fig:arch] 所示，系统分为客户端层、应用层与数据层。
-->

## 数据库设计

[先给 E-R 图或实体关系说明，再列核心表结构；表题在表上方，符合三范式。]

Table: 用户表（user） {#tbl:user}

| 字段名      | 类型        | 约束       | 说明     |
| ----------- | ----------- | ---------- | -------- |
| id          | BIGINT      | 主键，自增 | 用户 ID  |
| username    | VARCHAR(32) | 非空，唯一 | 登录名   |
| create_time | DATETIME    | 非空       | 创建时间 |

[核心表结构如表 [@tbl:user] 所示。]

# 系统实现

## 开发环境

Table: 开发环境清单 {#tbl:env}

| 类别     | 名称与版本        |
| -------- | ----------------- |
| 操作系统 | Windows 11        |
| 开发工具 | [IDE 名称与版本]  |
| 运行环境 | [JDK / Node 版本] |
| 数据库   | [MySQL 8.0]       |

## 核心模块实现

[按模块讲实现思路与关键代码，不要贴大段源码。界面截图放在下面，运行系统后替换真实截图。]

![[模块名称]界面](screenshots/fig5-1-placeholder.png){#fig:module}

[如图 [@fig:module] 所示，模块界面包含……]

# 系统测试

## 功能测试

[黑盒测试，按模块给测试用例表与结果汇总；表题在表上方。]

Table: [模块名称]功能测试用例 {#tbl:tc}

| 用例编号 | 测试项   | 操作步骤 | 预期结果 | 结论 |
| -------- | -------- | -------- | -------- | ---- |
| TC-01    | 正常流程 | [步骤]   | [结果]   | 通过 |
| TC-02    | 异常流程 | [步骤]   | [结果]   | 通过 |

## 性能测试

[说明测试环境、工具、并发梯度，再用统计图展示响应时间与吞吐量。]

```echarts
// ==BlockCodeConfig==
// @height  320px
// ==/BlockCodeConfig==
{
  "tooltip": { "trigger": "axis" },
  "legend": { "data": ["平均响应时间(ms)"], "top": 8 },
  "grid": { "left": 60, "right": 40, "bottom": 40, "top": 50 },
  "xAxis": {
    "type": "category",
    "name": "并发用户数",
    "data": ["50", "100", "150", "200"]
  },
  "yAxis": { "type": "value", "name": "响应时间(ms)" },
  "series": [
    {
      "name": "平均响应时间(ms)",
      "type": "line",
      "smooth": true,
      "data": [45, 62, 88, 135],
      "itemStyle": { "color": "#4a6fa5" },
      "lineStyle": { "width": 2.5 }
    }
  ]
}
```

<!-- docx 导出前把上面的围栏替换为下面这行真实截图（编号自动）：
![并发性能测试曲线](screenshots/fig6-1.png){#fig:perf}
正文写：如图 [@fig:perf] 所示，响应时间随并发数上升。
-->

# 总结与展望

## 总结

[用一段收束全文：完成了什么、验证了什么、有什么结论。不要重复摘要。]

## 展望

[从 2–3 个方向说后续可改进之处，要具体，避免空话。]

# 参考文献 {.unnumbered}

<!-- 本节内容由 references.bib + 正文 [@key] 引用自动生成（GB/T 7714—2015），不要手写 [1][2]。 -->

# 致谢 {.unnumbered}

[感谢指导教师、实验室/同学、家人。写得真诚具体，1 段即可。]

<!--
导出前自查清单
  [ ] 方括号占位全部替换，没有残留 [xxx]
  [ ] 章节编号由标题层级自动生成；摘要/Abstract/参考文献/致谢带 {.unnumbered}
  [ ] 图表用 ![题注](path){#fig:id} / Table: 题注 {#tbl:id}，正文都有 [@id] 引用
  [ ] 围栏图已换成真实截图；screenshots/ 里是最终图片
  [ ] references.bib 条目与正文引用一一对应，无 [doe2020?] 这类未定义引用
  [ ] 中英文摘要、关键词齐全
  [ ] Word 打开 docx 后核对目录已刷新（没刷新就 Ctrl+A → F9），逐页核对分页与题注位置
  [ ] 页码：封面无码、摘要默认无码（可开大写罗马）、目录大写罗马、正文从 1（自动生成，核对即可）
  [ ] 按学校模板核对封面 cover: 字段与格式终审要求
-->
