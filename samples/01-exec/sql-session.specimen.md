---
title: MySQL 与 Hive 示例
subtitle: 有文档路径就是常驻连接会话
date: 2026-12-04
---

# MySQL 与 Hive 示例

这两种语言走**常驻连接**：一篇讲义开一个会话，`USE`、临时表、会话变量跨块保留。
`setup` 和 `expect` 对 SQL 块同样有效。

> 密码不写进讲义。连接信息配在引擎的本机配置里；
> 讲义顶部可以写 `code-exec.mysql.HOST` / `PORT` / `USER` / `DATABASE`
> 指定连哪里，但**没有密码这一项**。

## 一、MySQL：出行列

```sql
SELECT 1 AS one, 'ok' AS status;
```

返回的是结构化的一行两列，不是一段文本。`sql` 和 `mysql` 两个标签等价。

## 二、Hive：同样出行列

```hive
SELECT 1 AS one, 'ok' AS status;
```

`hive`、`hql`、`hiveql`、`sparksql` 四个标签等价。
默认走 Thrift 直连 HiveServer2；配了 `SSH_HOST` 时回退 beeline。

## 三、会话：跨块保留

有文档路径时，同一个文档里的块共享一个连接。`setup` 块在会话建立时先跑一次，
适合放 `USE` 和建临时表——**必须可重复运行**：

```sql setup
SELECT 1 AS initialized;
```

```sql
SELECT 2 AS step_two;
```

## 四、expect=：核对查询结果

```sql expect=ok
SELECT 'ok' AS status;
```

SQL 块的输出也能核对——`expect=` 检查输出里有没有 `ok`。

---

<!-- pagebreak -->

# 小结

- MySQL / Hive 是常驻会话，跨章也延续；换文档才换连接。
- 返回行列，不是文本。
- `setup` 和 `expect=` 对它们一样生效。
- 密码只在引擎配置层，讲义里没有这个键。

完整清单见 `../AUTHORING-SPEC.md`。
