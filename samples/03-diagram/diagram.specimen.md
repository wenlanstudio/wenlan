---
theme: lecture
paginate: true
title: 代码型图表示例
subtitle: 在代码块里写图，文览直接渲染
date: 2026-12-04
---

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

```graphviz
digraph G {
    NameNode -> DataNode1;
    NameNode -> DataNode2;
}
```

## 五、matplotlib：Python 画图

这一块的块体是 Python，需要配好 Python 环境才能出图。

```matplotlib
import matplotlib.pyplot as plt
plt.plot(["HDFS", "MapReduce", "YARN"], [50, 20, 78])
plt.show()
```

---

# 小结

图表围栏只渲染、不执行代码（matplotlib 除外，它走 Python 环境）。
常用围栏语言有 15 种，其中 `dot` 是 `graphviz` 的别名、`chartjs` 是 `chart` 的别名；
渲染器还认 `gv`、`puml` 两个简写。完整清单见 `../AUTHORING-SPEC.md` §2.5。
