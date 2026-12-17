---
title: 格式覆盖演示
format:
  preset: thesis
  body:
    font-size: 14pt
    line-height: 1.6
  h1:
    font-size: 18pt
  h2:
    font-size: 15pt
  caption:
    font-size: 11pt
  table:
    border-top: 2pt solid #000
    border-bottom: 0.5pt solid #000
  code:
    font-size: 11pt
---

# 演示：一份被 frontmatter 改过版式的文档

## 正文：14pt / 1.6 倍行距 / 首行缩进 2 字符

这是一段普通正文。默认论文版式是宋体小四（12pt）、1.5 倍行距；本文件在 frontmatter 的 `format` 块里把正文覆盖成了 **14pt、1.6 倍行距**，首行缩进仍然继承预设的 2 字符。把文档切到「页」视图，屏幕上就是 14pt；导出 docx，Word 里也是 14pt——两边读的是同一份 spec。

改覆盖项的方法：把上面 `body.font-size` 改成 `12pt`、`line-height` 改成 `1.5`，回到「页」视图刷新一下，正文立刻回到小四版式，无需动 CSS。

## 表格与题注：顶线 2pt、栏目线 0.5pt

Table: 覆盖项对照表 {#tbl:demo}

| 槽 | 预设值 | 本文件覆盖为 | 影响范围 |
| --- | --- | --- | --- |
| body | 12pt / 1.5 | 14pt / 1.6 | 正文段落 |
| h1 | 16pt | 18pt | 一级标题（章标题） |
| h2 | 14pt | 15pt | 二级标题 |
| caption | 10.5pt | 11pt | 图题、表题 |
| table 线宽 | 1.5pt / 0.75pt | 2pt / 0.5pt | 三线表 |
| code | 10.5pt | 11pt | 代码块 |

表题（`caption` 槽）现在也是 11pt，居中、不首行缩进。

## 代码块：11pt

```java
public class Hello {
    public static void main(String[] args) {
        System.out.println("format.code.font-size = 11pt");
    }
}
```

## 引用块

> 引用块走 `blockquote` 槽：去左边线、两侧缩进，段内不首行缩进。这里的字号跟随正文 14pt。

## 怎么验证三处同源

1. **页视图**：在文览里切到「页」，观察正文、标题、表格线、题注、代码字号是否与上表一致。
2. **docx**：用导出的 `format-demo.docx` 打开，Word 里正文应为 14pt、行距 1.6。
3. **改一项再看**：把 `h1.font-size` 改成 `22pt`，页视图标题即时变；重新导出 docx，Word 里标题也是 22pt。
