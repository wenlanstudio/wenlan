---
theme: lecture
paginate: true
title: 代码型图表示例
date: 2026-12-04
---

<div class="cover"><h1>代码型图表</h1><p>在代码块里写图，文览直接渲染</p></div>

# 代码型图表

图不用画成图片贴进来。用围栏写明图表语言和代码，文览渲染成图。
每种图表有自己的围栏语言，写错语言就不会渲染。

## 一、mermaid：流程图

```mermaid
graph LR
    A[Map] --> B[Shuffle] --> C[Reduce]
```

## 二、plantuml：时序图

```plantuml
@startuml
Client -> NameNode: 请求文件
NameNode --> Client: 返回 DataNode 列表
Client -> DataNode: 读取数据块
@enduml
```

## 三、echarts：交互式图表

块体是 JSON。

```echarts
{
  "xAxis": { "type": "category", "data": ["HDFS", "MapReduce", "YARN"] },
  "yAxis": { "type": "value" },
  "series": [{ "type": "bar", "data": [85, 92, 78] }]
}
```

## 四、graphviz：关系图

`dot` 是 `graphviz` 的别名，两者等价。

```dot
digraph G {
    NameNode -> DataNode1;
    NameNode -> DataNode2;
}
```

## 五、matplotlib：Python 画图

这一块的块体是 Python，需要配好 Python 环境才能出图。

```matplotlib
import matplotlib.pyplot as plt
plt.bar(["HDFS", "MapReduce", "YARN"], [85, 92, 78])
plt.show()
```

---

# 小结

图表围栏只渲染、不执行代码（matplotlib 除外，它走 Python 环境）。
编辑器识别的语言有 14 种，完整清单见生态根目录的 `AUTHORING-SPEC.md`。

<div class="end"><h1>代码型图表</h1></div>
