---
theme: lecture
paginate: true
title: Python 代码示例
date: 2026-12-04
---

<div class="cover"><h1>Python 代码示例</h1><p>点开代码块，看文览怎么存数据、跑代码、出图表</p></div>

# Python 代码示例

这份示例只演示文览的写法，Python 代码刻意写得极短。

## 一、file=：写数据文件

点这个块的 ▶，把内容写成文件；后面的代码才读得到它。

```text file=scores.csv
姓名,成绩
张三,85
李四,92
```

## 二、setup：会话初始化

`setup` 块在会话建立时自动跑一次，导入后面每块都要用的东西。

```python setup
import pandas as pd
import matplotlib.pyplot as plt
```

## 三、普通块：点 ▶ 就能跑

DataFrame 作为尾表达式，引擎自动渲染成表格，不用 `print`。

```python
df = pd.read_csv("scores.csv")
df
```

## 四、expect=：运行后核对

`expect=count` 检查输出里有没有 `count`。

```python expect=count
print("count", len(df))
```

## 五、代码型图表

```python
df.plot(kind="bar", x="姓名", y="成绩", title="成绩")
plt.show()
```

图表由引擎捕获，直接显示在讲义里。

## 六、题目：quiz-single

块体是 JSON，`stem` / `options` / `answer` 必填。

```quiz-single
{
  "stem": "Python 里读 CSV 用哪个函数？",
  "options": ["pd.read_csv", "pd.write_csv", "pd.load_csv"],
  "answer": "A"
}
```

---

# 小结

写法只有三类：front-matter 设置整篇、围栏标注控制单块、注释标记控制版式。
完整清单见生态根目录的 `AUTHORING-SPEC.md`。

<div class="end"><h1>Python 代码示例</h1></div>
