---
theme: lecture
paginate: true
title: Java 代码示例
date: 2026-12-04
---

<div class="cover"><h1>Java 代码示例</h1><p>点开代码块，看文览怎么运行和检查它</p></div>

# Java 代码示例

这份示例只演示文览的写法，Java 代码刻意写得极短。

## 一、普通块：点 ▶ 就能跑

```java
System.out.println("Hello, 文览");
```

## 二、setup：会话初始化

`setup` 块在会话建立时自动跑一次，后面每个块都能用它的变量。

```java setup
int score = 85;
```

```java expect=85
System.out.println(score);
```

`expect=85` 让引擎运行后自动核对输出包含 `85`。

## 三、demo：只展示，不运行

```java demo
System.out.println("这段不会被运行");
```

## 四、题目：quiz-single

块体是 JSON，`stem` / `options` / `answer` 必填。文览里渲染成题卡，放映时发放。

```quiz-single
{
  "stem": "Java 里声明整型变量用哪个关键字？",
  "options": ["int", "str", "num"],
  "answer": "A"
}
```

## 五、分页

`<!-- pagebreak -->` 在纸面视图强制分页；单独一行 `---` 在放映时是分页符。

---

<!-- pagebreak -->

# 小结

写法只有三类：front-matter 设置整篇、围栏标注控制单块、注释标记控制版式。
完整清单见生态根目录的 `AUTHORING-SPEC.md`。

<div class="end"><h1>Java 代码示例</h1></div>
