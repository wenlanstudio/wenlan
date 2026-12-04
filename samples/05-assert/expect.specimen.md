---
title: 断言示例
subtitle: 跑完自动核对，区分展示与执行
---

# 断言示例

`expect=` 挂在代码块的开栏行上。点 ▶ 跑完以后，
引擎自动核对输出，通过显示 ✓，不通过显示差在哪。

## 一、核对输出文本

```python expect=count
print("count", 2)
```

`expect=count` 检查输出里有没有 `count` 这个串。

## 二、核对文件存在且非空

```text file=result.txt
a
b
c
```

先点上面那块，把文件写出来。再点下面这块：

```python expect=@result.txt
print("已写出 result.txt")
```

`expect=@result.txt` 检查文件存在且非空。
路径以**章工作目录**为基准——`file=` 写进去的地方和这里找的是同一个地方。

## 三、核对文件内容

```python expect=@result.txt:b
print("检查文件内容")
```

`expect=@路径:串` 检查文件存在**且**包含这段文本。

## 四、setup 块也能挂 expect

`setup` 在会话建立时自动先跑一次，它也能挂 `expect=`：

```python setup expect=ready
print("ready")
```

## 五、哪些块不能挂 expect

| 标注    | 为什么                 |
| ------- | ---------------------- |
| `demo`  | 根本不执行             |
| `file=` | 只写文件，不跑代码     |
| `job`   | 异步，返回时结果还没出 |

`expect=` 只能挂在普通代码块和 `setup` 上。
另外 `demo` / `setup` / `file=` / `job` 四个**角色两两互斥**，
不能同时出现在一个块上。`timeout=` 是修饰，不算角色。

冲突或路径非法的块不执行、不写盘，只展示。

## 六、demo：只展示

```python demo expect=永远不会跑
print("这段不会执行，expect 也不会核对")
```

上面这块两个标注冲突，所以它只是展示，不会运行、不会核对。

---

<!-- pagebreak -->

# 小结

- `expect=串` 查输出，`expect=@路径` 查文件存在，`expect=@路径:串` 再查内容。
- 核对的是运行结果，不是代码文本。
- `demo` / `file=` / `job` / `setup` 是互斥的角色。

完整清单见 `../AUTHORING-SPEC.md` §2.1。
