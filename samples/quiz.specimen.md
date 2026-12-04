---
theme: lecture
paginate: true
title: 题目示例
date: 2026-12-04
---

<div class="cover"><h1>题目示例</h1><p>四种题型围栏，块体是 JSON</p></div>

# 题目示例

题目用专门的围栏写，块体是一段 JSON。围栏语言决定题型。

## 一、单选：quiz-single

`stem` 题干、`options` 选项、`answer` 答案字母，三个必填。

```quiz-single
{
  "stem": "HDFS 的默认副本数是？",
  "options": ["1", "3", "5"],
  "answer": "B"
}
```

## 二、多选：quiz-multi

`answer` 写字母串，如 `"AB"`；也可写 0 基数字数组 `[0, 1]`，但不收字母数组 `["A", "B"]`。

```quiz-multi
{
  "stem": "下面哪些是 Hadoop 的组件？",
  "options": ["HDFS", "MapReduce", "MySQL"],
  "answer": "AB"
}
```

## 三、判断：quiz-single + type=judge

判断题仍用 `quiz-single` 围栏，JSON 里加 `"type": "judge"`。
**不要写 `options`**——「正确 / 错误」两个选项由系统补。`answer` 写 `true` 或 `false`。

```quiz-single
{
  "type": "judge",
  "stem": "MapReduce 的 Reduce 阶段一定在 Map 阶段之后。",
  "answer": true
}
```

## 四、填空：quiz-fill

题干里用 `______` 留空，`answer` 写答案。

```quiz-fill
{
  "stem": "HDFS 中负责管理元数据节点名称是 ______。",
  "answer": "NameNode"
}
```

## 五、简答：quiz-essay

只有 `stem` 必填；`answer` 可写参考答案，也可省略。

```quiz-essay
{
  "stem": "简述 MapReduce 的 shuffle 过程。",
  "answer": "Map 端分区排序后，Reduce 端按分区拉取并归并。"
}
```

## 六、可选字段

四种题型都可加这些字段：

| 字段         | 作用                 |
| ------------ | -------------------- |
| `explain`    | 解析，学生版会被删掉 |
| `point`      | 分值，正整数         |
| `difficulty` | 难度                 |
| `kp`         | 知识点标签           |

---

# 小结

围栏语言即题型：`quiz-single` / `quiz-multi` / `quiz-fill` / `quiz-essay`。
判断题是 `quiz-single` 加 `type: judge`，不写 `options`。

完整清单见生态根目录的 `AUTHORING-SPEC.md`。

<div class="end"><h1>题目示例</h1></div>
