---
theme: lecture
paginate: true
title: 题目示例
subtitle: 四种题型围栏，块体是 JSON
date: 2026-12-04
---

# 题目示例

题目用专门的围栏写，块体是一段 JSON。围栏语言决定题型。
每道题后面都带了四个可选字段：`explain` 解析、`point` 分值、`difficulty` 难度（1–5）、`kp` 知识点路径。照着改就能用。

## 一、单选：quiz-single

`stem` 题干、`options` 选项、`answer` 答案字母，三个必填。

```quiz-single
{
  "stem": "HDFS 的默认副本数是？",
  "options": ["1", "3", "5"],
  "answer": "B",
  "explain": "默认副本数为 3，可在 hdfs-site.xml 中通过 dfs.replication 修改。",
  "point": 2,
  "difficulty": 2,
  "kp": "hdfs/存储机制"
}
```

## 二、多选：quiz-multi

`answer` 写字母串，如 `"AB"`；也可写 0 基数字数组 `[0, 1]`，但不收字母数组 `["A", "B"]`。

```quiz-multi
{
  "stem": "下面哪些是 Hadoop 的组件？",
  "options": ["HDFS", "MapReduce", "MySQL"],
  "answer": "AB",
  "explain": "HDFS、MapReduce 是 Hadoop 核心组件；MySQL 是独立的关系型数据库。",
  "point": 3,
  "difficulty": 2,
  "kp": "hadoop/生态"
}
```

## 三、判断：quiz-single + type=judge

判断题仍用 `quiz-single` 围栏，JSON 里加 `"type": "judge"`。
**不要写 `options`**——「正确 / 错误」两个选项由系统补。`answer` 写 `true` 或 `false`。

```quiz-single
{
  "type": "judge",
  "stem": "MapReduce 的 Reduce 阶段一定在 Map 阶段之后。",
  "answer": true,
  "explain": "Map 的输出经 shuffle 分区排序后才交给 Reduce，顺序固定。",
  "point": 2,
  "difficulty": 1,
  "kp": "mapreduce/执行流程"
}
```

## 四、填空：quiz-fill

题干里用 `______` 留空，`answer` 写答案。

```quiz-fill
{
  "stem": "HDFS 中负责管理元数据节点名称是 ______。",
  "answer": "NameNode",
  "explain": "NameNode 管理命名空间和元数据，DataNode 才负责存数据块。",
  "point": 2,
  "difficulty": 2,
  "kp": "hdfs/架构"
}
```

## 五、简答：quiz-essay

只有 `stem` 必填；`answer` 可写参考答案，也可省略。

```quiz-essay
{
  "stem": "简述 MapReduce 的 shuffle 过程。",
  "answer": "Map 端分区排序后，Reduce 端按分区拉取并归并。",
  "explain": "要点：分区、排序、拉取、归并四步。",
  "point": 5,
  "difficulty": 4,
  "kp": "mapreduce/shuffle"
}
```

---

# 小结

围栏语言即题型：`quiz-single` / `quiz-multi` / `quiz-fill` / `quiz-essay`。
判断题是 `quiz-single` 加 `type: judge`，不写 `options`。
`explain` 和答案属于秘密字段，学生版派生时会被删掉。

完整清单见生态根目录的 `AUTHORING-SPEC.md`。
