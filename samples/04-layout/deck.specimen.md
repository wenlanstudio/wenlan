---
title: 放映示例
subtitle: 整页全显还是逐元素揭示
theme: lecture
show: element
page: false
toc: true
headingDivider: 2
stepLines: true
keywords: MapReduce, HDFS
---

# 放映示例

这一篇演示**放映叶**：按页翻，可逐元素揭示，可全屏。
所有键都写在 front-matter 顶部。

## 一、分页：标题与单独一行

`headingDivider: 2` 让每个二级标题另起一页。
另外，正文里**独占一行、上下都有空行**的 `---` 也是分页符——
注意它和 front-matter 顶部那对 `---` 不是一回事。

---

## 二、show：整页还是逐元素

| `show`         | 效果                       |
| -------------- | -------------------------- |
| `page`（默认） | 整页一次全显               |
| `element`      | 逐元素揭示，按一下出来一个 |

这一篇写的是 `show: element`。

## 三、page：整页模式下的两种走法

`page` 只在 `show: page` 时有效：

- `page: true`（默认）：逐元素游走，但仍在一页内。
- `page: false`：整页翻，不逐元素。

这一篇写了 `page: false`，所以它和 `show: element` 一起时以 `show` 为准。

## 四、toc：章节目录页

`toc: true` 在开头插一页章节目录。
写数字 1–6 表示子项列到第几级。全篇不足两章时不插。

## 五、stepLines：代码块逐行步进

`stepLines: true` 让放映态的代码块一行一行出来，适合讲代码。

```python
lines = ["第一行", "第二行", "第三行"]
for line in lines:
    print(line)
```

## 六、keywords：正文高亮

`keywords: MapReduce, HDFS` 让正文里这两个词高亮，
标题和代码块里不高亮。

## 七、theme：主题

`theme: lecture`（默认）或 `sunset`。写错会回退 `lecture`。

---

# 小结

放映键只影响放映叶，不改纸面叶。
两处容易混：`---` 在不同位置含义不同；`page` 只在 `show: page` 时有效。

完整清单见 `../AUTHORING-SPEC.md` §1.1。
