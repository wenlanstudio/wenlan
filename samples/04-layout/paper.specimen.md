---
title: 纸面示例
paper: a4
paperTheme: academic
headingDivider: 2
paginate: true
---

# 纸面示例

这一篇演示**纸面叶**：像 Word 一样按页排版，可打印。
纸型、纸面主题、页码都是 front-matter 键，写在文档顶部。

| 键               | 这份里的取值 | 说明                                    |
| ---------------- | ------------ | --------------------------------------- |
| `paper`          | `a4`         | 纸型，另一个可取 `letter`；值不分大小写 |
| `paperTheme`     | `academic`   | 只改字体字号，不改纸张尺寸              |
| `headingDivider` | `2`          | 第几级标题起，每出现一次就另起一页      |
| `paginate: true` | —            | 页脚打页码，必须严格写 `true`           |

`paperTheme` 还可取 `liber`、`thesis`；不写就没有纸面主题，用默认排版。

## 一级标题不另起页

`headingDivider: 2` 表示二级标题才分页，所以这一节接在上面。

## 二级标题：另起一页

看到这里应该已经换页了。

<!-- pagebreak -->

## 强制分页

上面这行 `<!-- pagebreak -->` 独占一行，在纸面视图强制分页。
它和放映用的 `---` 不是一回事。

正文里只有一个 `---`、上下都有空行时，那是**放映分页符**，纸面视图不认它。

---

# 小结

- 纸型和主题写在 front-matter，一份文档一套。
- `headingDivider` 控制标题是否另起页。
- `<!-- pagebreak -->` 强制纸面分页；`---` 是放映分页。

完整清单见 `../AUTHORING-SPEC.md`，纸面键在 §1.2，分页标记在 §三。
