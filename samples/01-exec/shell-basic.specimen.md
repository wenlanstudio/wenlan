---
title: Shell 示例
subtitle: 一次性执行、异步作业、超时
date: 2026-12-04
---

# Shell 示例

Shell 和 PowerShell 是**一次性**的：每块跑完就结束，不共享变量。
数据靠文件传递，不靠会话。

## 一、普通块：点 ▶ 就跑

默认 `RUNTIME: auto`：本机有 Git Bash 就走 `bash -c`，没有才回退 WSL。

```bash
echo "hello from shell"
pwd
```

## 二、PowerShell：Windows 命令

```powershell
$PSVersionTable.PSVersion.ToString()
Get-Location
```

PowerShell 5.1 有个坑：`-Dxxx=yyy` 这类参数要加单引号，否则会被拆成两个。

## 三、job：长任务，边跑边看

```bash job
for i in 1 2 3 4 5; do echo "tick $i"; sleep 1; done
```

`job` 写在开栏行上。点 ▶ 后**立即返回作业号**，不必等它跑完；
日志持续往外吐，执行窗有终止按钮。`job` 目前只支持本机。

## 四、timeout：卡住就停

```bash timeout=5
sleep 30
```

`timeout=` 的单位是秒。**有输出会续期**——只有连续这么久没输出才判超时。
上面这块会超时，是故意的：看清超时的样子。

## 五、切到 WSL（可选）

整篇 `bash` 块改在 WSL 里跑，要在 front-matter 里加一段 `shell:`：

```yaml
shell:
  RUNTIME: wsl
  WSL_DISTRO: Ubuntu-22.04
```

`RUNTIME` 可取 `auto`（默认）、`git-bash`、`wsl`。后两个是强制，找不到就报错，不偷偷回退。

---

<!-- pagebreak -->

# 小结

- Shell / PowerShell：一次性，跨块不共享变量。
- `job`：异步长任务，返回作业号，可终止。
- `timeout=`：无输出超过秒数就停。
- `RUNTIME: wsl`：整篇切执行环境。

完整清单见 `../AUTHORING-SPEC.md`。
