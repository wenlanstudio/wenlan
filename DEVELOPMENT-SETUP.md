# 文览开发环境搭建指南

> 面向新同学 / 新贡献者。本文所有命令均在**仓库根目录**执行，权威配置见
> `README.md`、`AGENTS.md`、`package.json`、`.npmrc` 与 `.github/actions/setup/action.yml`。
> 跟着本文走完，「文（栏）页览映」六种视图就能在本地跑起来。

## 一、这套工程是什么

文览是 Electron 42 + Vue 3 的 pnpm monorepo，桌面应用本体在 `packages/desktop`，
另有 `muya`（编辑器内核）、`md2slides`（放映引擎）、`mdcode2run`（代码运行引擎）、`website`（官网）四个包。源码改完主要靠热更新，无需反复整包安装。

## 二、前置要求

| 工具                        | 版本要求                                              | 说明                                         |
| --------------------------- | ----------------------------------------------------- | -------------------------------------------- |
| Node.js                     | ≥ 20.19.0（CI 用 22.21.1 / 发版用 24.14.1）           | 本机实测 22.23.4 可用                        |
| pnpm                        | 10.33.4（以 `package.json` 的 `packageManager` 为准） | 不要用系统里另一个大版本直接装               |
| Git                         | 任意新版                                              | 需能访问 GitHub                              |
| Visual Studio 生成工具 2022 | 勾选「使用 C++ 的桌面开发」                           | 原生模块 `ced / keytar / native-keymap` 要用 |
| Windows SDK                 | 随 VS 工作负载安装                                    | 本机实测 10.0.26100.0                        |
| Python                      | node-gyp 依赖                                         | 本机实测 3.14.6                              |

> 已在本机验证通过的组合：VS 2022 生成工具 17.14 + MSVC 14.44.35207（cl.exe 14.44.35229.0）
>
> - Windows SDK 10.0.26100.0 + Python 3.14.6。项目 `.npmrc` 已写 `msvs_version=2022`，
>   即使机器上同时装了 VS 2026 生成工具，也会按 2022 走，不受影响。

## 三、搭建步骤

### 1. 让 pnpm 版本对上

推荐用 corepack 托管，进仓库后自动切到 `packageManager` 指定的版本：

```bash
corepack enable
pnpm -v        # 在仓库根目录应显示 10.33.4
```

> 注意：corepack 按**当前工作目录**读取 `packageManager`。在仓库外调用 `pnpm` 可能仍是系统版本，
> 这是一个常见的「版本漂移」来源。

### 2. 克隆仓库

```bash
git clone -b develop https://github.com/wenlanstudio/wenlan.git
cd wenlan
```

### 3. 安装依赖

```bash
pnpm install
```

这一步会触发 `scripts/postinstall.ts`，自动完成：

1. 恢复并给 `native-keymap` 打 C++20 补丁（Node v24+ 上它的自动编译会失败）；
2. 下载 Electron 二进制（直连失败会自动回退 npmmirror 镜像）；
3. 用 `@electron/rebuild` 为 Electron 的 ABI 重编 `ced / keytar / native-keymap`；
4. 压缩语言包。

**耐心等几分钟，中途不要 Ctrl+C。** 这只是慢，不是卡死。

### 4. 启动开发模式

```bash
pnpm run dev
```

- renderer（界面）自动热更新；在窗口里按 `Ctrl+R` 可重载（会重跑 preload）；
- 改了 main 进程代码（Electron 主进程）必须**重启** `pnpm run dev` 才生效。

看到编辑器窗口、能新建 md 并切换视图，就算搭建成功。

## 四、日常命令速查

```bash
pnpm run dev              # 开发模式（热更新）
pnpm run start            # 预览上一次 electron-vite 构建，不重新编译
pnpm run build:unpack     # 快速验证 main/renderer 能否编译，不打包
pnpm run typecheck        # vue-tsc 类型检查（提交前必跑，CI 卡这项）
pnpm run lint             # ESLint（提交前必跑）
pnpm run minify-locales   # 压缩语言包（正式打包自动做，开发期可跳过）
pnpm run build:win:x64    # 打 Windows x64 安装包 + zip，输出到 dist/
```

单跑某个测试（路径相对 `packages/desktop`，必须用 `-C`）：

```bash
pnpm -C packages/desktop exec vitest run test/unit/specs/markdown-basic.spec.ts
pnpm -C packages/desktop exec playwright test test/e2e/launch.spec.ts
```

## 五、常见问题排查

| 现象                                                   | 原因                               | 处理                                                                                       |
| ------------------------------------------------------ | ---------------------------------- | ------------------------------------------------------------------------------------------ |
| `Could not find any Visual Studio installation to use` | node-gyp 没找到 VS C++ 工具        | 装 VS 2022 生成工具的「使用 C++ 的桌面开发」工作负载；`.npmrc` 已固定 `msvs_version=2022`  |
| Electron 下载失败 / 极慢                               | 直连 GitHub 不通                   | 设 `ELECTRON_MIRROR=https://npmmirror.com/mirrors/electron/` 后重试；脚本本身也有镜像回退  |
| 安装报 lockfile / 版本冲突                             | 用了系统里的大版本 pnpm（如 12.x） | `corepack enable` 后在仓库根目录重装，确认 `pnpm -v` 是 10.33.4                            |
| 依赖断链、模块找不到                                   | pnpm 符号链接损坏                  | `pnpm install --force --ignore-scripts`，再单独执行 `pnpm run rebuild-native` 补编原生模块 |
| 改了 main 进程代码没反应                               | 主进程不热更新                     | 重启 `pnpm run dev`                                                                        |
| 代码块运行报引擎连接错误                               | 机器相关配置没写                   | 见下节                                                                                     |

## 六、可选：让代码块运行起来

界面上点 ▶ 运行代码块（Hive / Spark 等）属于进阶能力，机器相关参数读 `~/.wenlan/mdcode2run.json`
（可用环境变量 `MD2R_CONFIG_FILE` 改路径），格式与 mdcode2run CLI 的 `--config` 一致：

```json
{
  "hive": {
    "SSH_HOST": "node0",
    "SSH_USER": "zhangsan",
    "SSH_BIN": "C:/Windows/System32/OpenSSH/ssh.exe",
    "CLIENT": "/opt/bigdata/hive/default/bin/beeline",
    "HOST": "localhost",
    "DATABASE": "zjsm",
    "USER": "zhangsan",
    "TIMEOUT": 60000
  }
}
```

HiveServer2 只在本机监听、本机又没有 beeline 时，`SSH_HOST` 会把查询经 SSH 送到远端 beeline。
改完配置需重启应用或关闭文档重开——引擎按文档路径单例，运行中不会重读。
秘密与机器参数只放这个文件，讲义 front-matter 无权指定。

## 七、参与贡献

提交前请读 `.github/CONTRIBUTING.md`。要点：PR 直接提给 `develop` 分支，一 PR 一件事，
提交前跑 `pnpm run lint` 与 `pnpm run typecheck`，CI 全绿才合并。
如用 AI agent 辅助开发，请从仓库根目录启动，以便自动加载 `AGENTS.md` 的规范。
