# 08-thesis — 本科毕业论文模板与格式规范

这一站是独立示例：一份可直接复制的本科毕业论文 Markdown，外加一份用来体验「改 frontmatter 就改整篇版式」的最小演示。

## 目录里有什么

| 文件                           | 用途                                                                                     |
| ------------------------------ | ---------------------------------------------------------------------------------------- |
| `undergrad-thesis-template.md` | 完整论文模板：摘要/目录/章节/图表/参考文献/致谢，带使用说明注释                          |
| `references.bib`               | 示例文献库（GB/T 7714—2015 顺序编码用）                                                  |
| `format-demo.md`               | 最小格式覆盖演示：只保留正文、表格、代码、引用，便于观察覆盖项在页视图与 docx 两边的效果 |
| `README.md`                    | 本文件：格式写法、导出前置、常见问题                                                     |

## 一分钟看懂规则

**没有 `format` 声明 = 文览原始（MarkText 时代）样式。** 普通文档不写 `format` 就照旧显示和导出，不会被套上论文排版。

**写了 `format` 才启用论文排版层**，并且页视图、PDF、docx 三处吃同一份 spec：

```yaml
---
format: thesis
---
```

或写覆盖块（`preset` 可省，默认就是 `thesis`）：

```yaml
---
format:
  preset: thesis
  body:
    font-size: 14pt      # 预设 12pt
    line-height: 1.6     # 预设 1.5
  h1:
    font-size: 18pt
  caption:
    font-size: 11pt
  table:
    border-top: 2pt solid #000
    border-bottom: 0.5pt solid #000
  code:
    font-size: 11pt
---
```

改完保存，页视图立刻变；重新导出 docx，Word 里同样变。未写的属性继承预设。

### 可覆盖的槽（slot）与属性

| 槽           | 对应      | 预设值                                         | 可写属性（CSS 属性名）                                                      |
| ------------ | --------- | ---------------------------------------------- | --------------------------------------------------------------------------- |
| `body`       | 正文段落  | 宋体小四 12pt，1.5 倍行距，首行 2 字符         | `font-family` `font-size` `line-height` `text-indent` `color` `margin`      |
| `h1`–`h4`    | 各级标题  | h1 黑体 16pt 居中；h2 14pt；h3/h4 12pt         | `font-family` `font-size` `font-weight` `text-align` `text-indent` `margin` |
| `table`      | 三线表    | 表文 10.5pt 居中；顶/底线 1.5pt，栏目线 0.75pt | `font-size` `text-align` `border-top` `border-bottom`                       |
| `caption`    | 图题/表题 | 10.5pt 居中不缩进                              | `font-size` `text-align` `text-indent`                                      |
| `blockquote` | 引用块    | 两侧缩进 2em，无左边线                         | `margin` `text-indent` `border-left`                                        |
| `code`       | 代码块    | 10.5pt                                         | `font-size`                                                                 |

约定：

- 键名用 CSS 属性名，值用 CSS 值；`text-indent: 2ch` 语义是「2 个字符」——CSS 侧编译为 `2em`，docx 侧写 `w:firstLineChars="200"`。
- `format` 的未知预设回退 `thesis`；旧键 `paperTheme: thesis` 仍认，但新文档只写 `format`。
- `color`、链接颜色、脚注字号、h5/h6 目前只影响页视图/PDF，docx 侧未映射。
- docx 当前映射的属性：`font-family` `font-size` `font-weight` `line-height` `text-indent` `text-align` `margin` `border-top/bottom`（三线表）。

## 导出 docx 需要的前置

导出菜单：文件 → 导出 → Word (.docx)。首次导出前确认三样：

| 依赖                   | 怎么装 / 怎么查                                                           | 缺失时表现                     |
| ---------------------- | ------------------------------------------------------------------------- | ------------------------------ |
| pandoc                 | 安装 pandoc 并确保在 PATH，或用环境变量 `WENLAN_PANDOC` 指向 `pandoc.exe` | 提示安装 pandoc                |
| Python 3 + python-docx | `pip install python-docx`（脚本也依赖 `lxml`、`typing_extensions`）       | 提示 `pip install python-docx` |
| pandoc-crossref        | 见下；版本必须与 pandoc **主.次版本**一致                                 | 常驻错误通知给出下载与放置步骤 |

### 安装 pandoc-crossref（图表编号必需）

1. 先看本机 pandoc 版本：命令行执行 `pandoc --version`，记下 `X.Y`（如 `3.8.3` → `3.8`）。
2. 打开 <https://github.com/lierdakil/pandoc-crossref/releases>，找标题里写 **`built with Pandoc vX.Y`** 的版本下载（例如 pandoc 3.8.x 配 crossref v0.3.23）。不要直接下最新版——版本不匹配会被导出前校验挡住。
3. Windows：解压出 `pandoc-crossref.exe`，放到 `pandoc.exe` 同目录（如 `C:\Program Files\pandoc-3.8.3\`）或 PATH 中。macOS/Linux：把可执行文件放到 PATH（如 `/usr/local/bin`）。
4. 或者不挪文件：设环境变量 `WENLAN_PANDOC_CROSSREF` 指向 `pandoc-crossref` 的完整路径（如 `D:\tools\pandoc-crossref.exe`）。
5. **重启文览**后重新导出。

> 文览不内置 pandoc-crossref（GPL 工具，与 MIT 分发有合规冲突），按上面的方式用户自装；路径探测支持 PATH、pandoc 安装目录和 `WENLAN_PANDOC_CROSSREF` 覆盖。

## 章节 / 图表 / 参考文献

- **章节编号**：不要手写「第一章」「1.1」。写 `# 绪论`、`## 研究背景与意义`，docx 导出加 `--number-sections`，crossref 加 `-M chapters` 让图/表按章编号。摘要、Abstract、参考文献、致谢加 `{.unnumbered}`。
- **图题**：`![系统架构](screenshots/fig4-1.png){#fig:arch}`，正文引用 `如图 [@fig:arch] 所示`。
- **表题**：`Table: 系统技术选型 {#tbl:stack}`，正文引用 `如表 [@tbl:stack] 所示`。
- **参考文献**：frontmatter 写 `bibliography: references.bib`，正文用 `[@key]` 引用，导出走 GB/T 7714—2015 顺序编码，不要手写 `[1][2]`。
- **目录**：正文里的 `[TOC]` 供页视图/PDF 用；docx 导出会自动剔除它，改由 pandoc 生成目录域。Word 打开时提示更新域选「是」。

## 常见问题

- **`format-demo.md` 里为什么没有颜色覆盖？** 颜色目前只映射到页视图，不进 docx；为避免演示出现「屏幕变了、Word 没变」的假象，示例只用了两边都支持的属性。
- **mermaid / plantuml / echarts 围栏导出 docx 后变成代码块？** 这是预期：这些图只在页视图渲染。导出前换成真实截图并配 `{#fig:id}`。
- **页码/封面字段**：目前页码全程连续，封面只有题目/副标题/作者/日期；分节页码（封面无码、摘要罗马、正文从 1）与学校指定封面字段需 Word 后处理（P3 尚未做）。
- **论文模板里 `paper` / `headingDivider` / `paginate` / `header`**：那些是放映与纸面几何配置，和 `format` 正交，见 `samples/AUTHORING-SPEC.md`。
