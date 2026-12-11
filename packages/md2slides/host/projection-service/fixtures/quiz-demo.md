---
title: 课堂竞答演示
author: md2slides × classbuzz
headingDivider: 3
---

## 这份讲义里带了两道课堂竞答题

题面是 JSON 题面围栏（围栏语言即题型），源码里干净：

```quiz-single
{
  "stem": "**1 + 1 = ?**",
  "options": [
    "1",
    "2",
    "3",
    "4"
  ],
  "answer": "B"
}
```
放映时题干旁边会出现一个「发放」按钮。点它 → classbuzz 把题发给学生手机 →
学生抢答 → 揭晓后**结果回到这一页**（底部浮层：正确答案 / 选项分布 / 最快 / 榜单）。

---

## 第二题：选项可以带说明文字

```quiz-single
{
  "stem": "HTTP 的默认端口是？",
  "options": [
    "21",
    "25",
    "80",
    "443"
  ],
  "answer": "C",
  "limit": 45
}
```
---

## 还没写的答案的题

```quiz-single
{
  "stem": "这道题故意没写答案 —— 按钮会禁用并提示怎么写。",
  "options": [
    "甲",
    "乙"
  ],
  "limit": 20
}
```
---

## 怎么接上 classbuzz

1. 起服务：`cd classbuzz && npm start`
2. 浏览器开 `http://127.0.0.1:3000/host` → 创建房间 → 导入名单
3. 教师页上会显示**房口令**，把它填进 md2slides 的配置：
   - Typora 宿主：`<Typora resources>/plugin/md2slides/config.json` 的
     `CLASSBUZZ_ROOM` / `CLASSBUZZ_PASSCODE`
   - 独立 HTML 放映器：URL 参数 `?room=XXXX&pass=YYYY`
4. 重启 Typora（壳是插件，改了要重启才生效）
