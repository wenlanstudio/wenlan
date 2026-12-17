# 文览外部 AI 桥接设计（External AI Bridge）

> 定位：文览**编辑器**与外部桌面 AI 工具（ZCode / DeepSeek harness / WorkBuddy /
> CodeBuddy 等）之间的轻量桥接——**不做任何内嵌 AI**，文件系统就是唯一交换总线。
>
> **范围裁决（用户拍板，2026-12-03 讨论；2026-12-04 修订）**：AI 能力主体外包给
> 外部桌面 harness；文览做**入口（选中即达）、上下文（任务文件 + 规范文件）、
> 回流（热重载 + 唤回置前）**。
> **外部轨**：文览进程内零 LLM 调用、零协议适配、零模型凭据（始终成立）。
> **简单轨（P3）**：文览 main 内有一个 OpenAI-compatible 流式客户端 + keytar
> key（v0.2 纳入），这是唯一例外——「零 LLM 调用」仅指外部轨，不是全文通则。
>
> 互引：
>
> - `agent-gateway.md` —— 前置方案 v0.3.0（Gateway 五层架构），本方案是它的
>   降维替代与先行形态，关系见 §10；
> - `edu-client-design.md` —— 教学窗、身份体系（门控依据）；
> - `course-workspace-design.md` —— 课程工作区布局（`doc/` + `code/`）；
> - `project-model.md` —— 工程模型权威口径（文件夹 = 工程、课程工程、根解析）；
>   本文 §4.3 的「唯一工程根」目录模型以它为准。
> - 生态根目录 `TEACHING-PHILOSOPHY.md` —— 判分只认执行事实（§8 红线依据）。
>
> 状态：**设计定稿 v0.5**（v0.1 2026-12-03 定稿外部轨；v0.2 同日纳入简单轨；
> v0.2.1 2026-12-04 动工前全面复核修 4 处硬伤；v0.2.2 同日 P1 动工前复核，
> 修正入口与护栏两处错误前提；v0.3 同日 P2 纳入配置面板、默认 agent 与
> zcode 启动参数修复；v0.4 2026-12-05 学生账号按普通用户对待；v0.5
> 2026-12-11 简单轨形态定稿，见修订记录）。
> 本文只描述设计；事实核查基于 `wenlan/develop` 当前工作树，出处均已实读。
> 实现者不预设（不指定 zcode 线或任何具体执行方）。
>
> 修订记录：
>
> - **v0.5.1（2026-12-13 ZCode 已运行实例启动修复）**：用户实测推翻「已运行时
>   second-instance 同样路由 `--open-workspace`」的源码推断——ZCode 已打开时文览
>   点 Agent 完全没反应。`mt::ai::launch-external` 增加进程探测：已运行改走 OS
>   协议深链 `zcode://workspace/open?path=<encoded dir>` 交给运行实例置前并打开
>   目录；未运行保持原 spawn，深链失败回退 spawn（§5）。
> - **v0.5.3（2026-12-17 注册表探测丢结果修复）**：用户实测「没探测到 ZCode、下拉
>   选不中、Agent 按钮点不动」——本机 ZCode 装在 `D:\Program Files\ZCode\ZCode.exe`
>   （不在环境变量安装根），只能靠注册表找回；但 `Get-ItemProperty
-ErrorAction SilentlyContinue` 查不到键时把 PowerShell 退出码置 1，
>   `execFileSync` 抛错且 `registryCandidates` 的 catch 丢弃了正确的 stdout。
>   修法：脚本末尾 `exit 0`，catch 里从 `err.stdout` 兜底解析；无引号带空格
>   路径（卸载项 `InstallLocation`）先整体试再退首 token（§5）。
>
> - **v0.5.2（2026-12-17 深链卡死修复）**：v0.5.1 的深链曾 `await shell.openExternal`，
>   Windows 下 ShellExecute/DDE 把 URL 交给已运行的单实例 app 时可能长期不
>   settle，导致 `launch-external` IPC 永不返回、浮窗 `busy` 永锁（用户实测
>   「点击 zcode 卡死」）。深链改为 **fire-and-forget**：`Promise.resolve(...).catch()`
>   只投递不等待，失败异步回退 spawn；spawn 抽成 `spawnAgent()` 同样不等待
>   外部进程退出（§5）。
>
> - **v0.6（2026-12-13 词典化查词）**：浮层新增 `lookup` 意图与
>   `mt::ai::lookup` 非流式严格 JSON 通道：LLM 生成「英文词 + 音标 + 词性 +
>   义项（中文释义 + 英文例句）」结构化词条；中文选区先翻译、再点选多个英文词
>   一次批量查词；英文短语/整句同样先点选，绝不把一句话当一个词查。生词本升级
>   `wenlan-vocabulary-v2`，只存英文词条，旧 v1 翻译收藏数据清空不迁移（用户裁决）。
>   词条 AI 只服务编辑器创作侧；判分链仍只认执行事实，不认 AI 文本。
>
> - **v0.5（2026-12-11 简单轨形态定稿）**：㉑ 右侧边栏改按左侧 `side-bar`
>   **平级对称**实现——`.body-row` 第三 flex 子项、贯穿到底，照抄左栏范式
>   （独立组件 + layout store 三件套 + clamp + 隐藏归零 + 放映隐藏）；
>   `measureLayout` 只测高度、与宽度无关，右列加入无需改该脚本（§4.5 / §11 #6）。
>   ㉒ 浮层定为**双轨**：意图按钮（问 / 改写 / 解释 / 翻译 / 自定义）走站内右栏，
>   新增独立 **Agent 按钮**直起外部轨；右栏底部增「用外部 AI 继续」升级通道
>   （选区 + 最近对话走 `custom` 意图写任务文件，再拉起外部 agent）（§4.5）。
>   ㉓ 多轮（渲染端内存数组）与翻译意图入 P0；改写参数化（语气 × 长度）列 P1；
>   朗读 / 收藏列 P2 候选（§4.5 / §9）。
>   ㉔ 侧栏与浮层形态对齐业界主流 AI 问答产品，实现从零写、视觉走文览主题变量；
>   i18n 12 语言 + e2e 回归五种布局状态（§4.5 / §8）。
>
> - **v0.4（2026-12-05 学生账号口径修订）**：学生用户 = 普通用户，编辑器创作侧
>   入口一视同仁——命令面板 `ai.openExternal` / `ai.generateSpec`、选区浮层、
>   设置页「外部 AI」tab 不再按 `roles` 隐藏（§1 / §4.1 / §5 / §6）。
>   门控只认窗口类型：**教学窗**仍在 main 入口硬拒，课堂会话 / 判分链仍不接 AI。
> - **v0.3（P2 配置面板）**：⑰ 设置页新增独立「外部 AI」tab——agent 列表
>   增删改（含 `command` 路径浏览）/ 探测状态 / 默认 agent 下拉（§5）；
>   ⑱ 新增 `defaultAgentId` 单一全局默认，**浮层亦可切换并写回同一 key**，
>   优先级 = 默认可用 → 第一个可用 → 空（§4.1 / §5）；⑲ **zcode 桌面版启动参数
>   实查**：认 `--open-workspace <dir>`（源码 `desktopDeepLinkUrl.ts` 的
>   `OPEN_WORKSPACE_ARG`），默认 args 由裸 `{dir}` 改为 `['--open-workspace', '{dir}']`；
>   dsh 桌面版无任何 workspace argv 支持，列「已知限制」（§5）。
> - **v0.2.2（P1 动工前复核）**：⑮ **入口实现路径纠正**——实测文览刻意
>   不注册 `InlineFormatToolbar`（连同所有浮层禁用，"直接编辑文字"观感，
>   `editor.vue:2068`），不清真地复活工具条；改为 **renderer 侧自绘选区浮层**，
>   零 muya 改动（§4.1 / §8）；⑯ 护栏相应删除「muya 重 build + 同步链」，
>   P1 不再触碰该链（§8）。
> - **v0.2.1（动工前复核）**：⑪ 消歧「零 LLM 调用」仅指外部轨（§定位）；
>   ⑫ **探测方案推翻重写**——实测桌面 AI 均不在 PATH（只有 codebuddy CLI 在），
>   改为安装目录 / 注册表卸载项 / 开始菜单探测，PATH 仅兜底（§5）；
>   ⑬ 删 dsh 的 `npx … web` 示例（违背裁决 #1：web 够不着本地文件）（§5）；
>   ⑭ 门控落点明确：renderer 拿不到 `WindowType`，main handler 拒 + 启动时
>   广播能力标志给渲染端（§6）。
> - **v0.2**：⑩ 纳入**简单轨：右侧边栏问答**（§4.5）——简单情况内置右栏直问
>   （OpenAI-compatible 单接口，SSE 流式），复杂情况切外部桌面 AI；用户拍板
>   **P0 纯只读**（回答只显示，不写回文档）、**上下文仅选区**；协议 / 密钥 /
>   门控规格引 `agent-gateway.md` §5–§6 不重抄；架构图与分期同步（§3 / §9）。

---

## 0. 一句话结论

**文览 = 工作台，AI = 外部工具，文件系统 = 交换总线。** 文览不自建 AI 底座，
按「简单问 / 复杂干」双轨分流：**简单情况**右侧边栏直问（内置 OpenAI-compatible
流式客户端，纯只读）；**复杂情况**拉起外部桌面 AI 走「选中 → 任务文件 →
落盘 → 热重载」的文件总线闭环。每一环复用现成机制；两轨共享同一份文览
规范模板（外部读文件、右栏进 system prompt）与同一套门控。与
`agent-gateway.md` 不冲突：简单轨即其轨①的最小化，外部轨是其第 0 层先行形态。

---

## 1. 目标与非目标

| 目标                                               | 非目标                                 |
| -------------------------------------------------- | -------------------------------------- |
| 换一个 AI 工具 = 换一条命令模板，不改源码、不发版  | 不在文览内嵌 harness / 工具循环        |
| 简单问题右侧边栏直问（流式、纯只读、选区即上下文） | 不做内嵌 agent 的文件写回 / diff 弹窗  |
| 选中文字即可把「选区 + 来源 + 意图」送达外部 AI    | 不做协议适配（ACP / MCP / 自定义 RPC） |
| AI 改完文件，文览打开中的 tab 自动热重载且光标不动 | 不做编辑器内 diff 弹窗 / 逐次授权      |
| AI 懂文览特性（fence 扩展、目录契约、写作红线）    | 不替 AI 生成判分依据（见 §8）          |
| 教学窗不出现任何 AI 入口（学生按普通用户对待）     | 不建云侧网关；key 只在本机 keytar      |

**验收判据**（外部轨 P1 末 + 简单轨后期，见 §9）：

- **外部轨**：在普通编辑窗选中一段文字 → 浮动菜单选「问 AI」
  → `.wenlan/ai-task.md` 生成且选区进剪贴板 → 外部桌面 AI 打开同一工作目录
  → AI 修改任一打开中的 md → 文览 tab 3 秒内热重载、光标位置保持 →
  在 AI 侧执行 `start <file>.md` 能把文览置前并定位到该文件。
- **简单轨**：选中一段文字 → 右侧边栏（或快捷键）发起提问 → 流式返回逐帧
  显示 → 全程零文件写入、零工具调用；**无选区时不可发起**；回答无「插入
  文档」入口（P0 纯只读，用户拍板）。
- 两轨公共：教学窗全程无入口、对应 IPC 一律被拒；学生账号按普通用户对待，编辑器创作侧入口可用。

---

## 2. 现状事实核查（全部实读，出处带路径行号）

文览对外部改文件与二次启动的响应**已经闭环**，本方案大半靠白捡：

| 能力                     | 现状                                                                                   | 出处                                            |
| ------------------------ | -------------------------------------------------------------------------------------- | ----------------------------------------------- |
| 打开中文件的磁盘变更监听 | chokidar file 模式发 `mt::update-file` 全量新内容（dir 模式只发 mtimeMs 供侧栏重排序） | `src/main/filesystem/watcher.ts:127-152`        |
| 编辑器热重载             | 渲染端 `loadChange()` 换内容、**保滚动/光标/通知栈**                                   | `src/renderer/src/store/editor.ts:347-448`      |
| 撤销栈保护               | 外部重载以单个可逆 undo 边界记录（`isReload: true`），一次 undo 即回到重载前           | `src/renderer/src/store/editor.ts:441-444` 注释 |
| 目录树增量               | add/unlink/rename 配对全推送                                                           | `src/renderer/src/store/project.ts:216-253`     |
| 重启后同步               | session 恢复时从盘重读，`isSaved` 的 tab 磁盘新内容直接采纳                            | `src/main/windows/editor.ts:629-657`            |
| 单实例路由               | 二次启动拿锁失败即退出，argv 转给运行实例                                              | `src/main/index.ts:115-122`                     |
| 唤回置前                 | `second-instance`：带 md 路径 → 已开窗口中打开；无路径 → `bringToFront()`              | `src/main/app/index.ts:84-121`                  |
| 选区浮动 UI 挂载点       | muya `inlineFormatToolbar`（选中文本弹出的浮动工具条）等一整套                         | `packages/muya/src/ui/`                         |
| 浮动 UI 注册机制         | `Muya.use()` 编译期静态注册（改 muya 须重 build 并同步）                               | `packages/muya/src/muya.ts:175`                 |
| 文件关联                 | ProgID `Wenlan.Document` 装机注册（`.md` 默认打开方式取决于用户选择）                  | `electron-builder.yml` / 打包配置               |
| 偏好扩展位               | `preferences/schema.json` 现成模式                                                     | `src/main/preferences/schema.json`              |

外部环境事实（2026-11-22 调研结论，引自 zcode 线记忆）：
ZCode = Z.ai harness（Apache-2.0，桌面 Electron + Web + CLI/TUI，自家 NDJSON v4
协议，无 ACP，MCP 仅 client，CLI 有 `--prompt` 非交互模式）；dsh = DeepSeek
harness（MIT，developer preview 破坏性变更，「一切皆插件」）；CodeBuddy Code
2.161.4 原生 ACP。**本方案不依赖其中任何协议**，只依赖「桌面 app 可 spawn +
可指定工作目录 + harness 会读工作目录文件」这一共同点。

---

## 3. 总体架构

```mermaid
flowchart LR
    subgraph 文览
        A[选区浮动菜单<br/>问/改写/解释/自定义] --> B[main: 写任务文件 + 复制选区]
        B --> C[spawn 桌面 AI<br/>cwd=当前工作目录]
        D[chokidar 监听] --> E[热重载<br/>保光标·可撤销]
        R[右侧边栏·简单轨<br/>选区为上下文] --> S[main: OpenAI-compatible<br/>SSE 流式]
        S -- IPC 逐帧 --> R
    end
    B -- ".wenlan/ai-task.md" --> F[外部桌面 AI]
    C -- cwd --> F
    S -- API --> T[DeepSeek/Qwen/GLM/<br/>Kimi/豆包/Ollama]
    F -- 读 --> G["AGENTS.md / CLAUDE.md<br/>(文览规范, 课程根)"]
    R -. system prompt 复用 .-> G2["同一份规范模板"]
    F -- 落盘 --> D
    F -- "start file.md" --> H[文览置前 + 定位文件]
    H -.-> A2[单实例路由 second-instance]
```

数据流：外部轨只有文件与进程边界两种，无任何跨进程协议；简单轨是进程内
IPC 直达（不落任何文件）：

1. **外部轨（复杂）**：选区 → 任务文件（+剪贴板）→ spawn 外部 AI（cwd = 当前打开的文件夹）；
2. **AI 侧**：读 AGENTS.md 懂文览特性 → 读 ai-task.md 知道任务 → 改文件落盘；
3. **反向**：落盘 → chokidar → 热重载；`start file.md` → 单实例路由 → 置前；
4. **简单轨（轻问）**：选区 → IPC → main 流式客户端 → 逐帧回渲染端右栏，
   零文件、零工具、纯只读。

---

## 4. 组件规格

### 4.1 入口：选区浮动菜单（主入口）

**实现路径（v0.2.2 修正）**：不在 muya 里加项。文览刻意不注册
`InlineFormatToolbar` 与所有浮层（`editor.vue:2068`，"直接编辑文字"观感裁决），
复活整条工具条会破坏该裁决并触发 muya build + 同步链。改为 **renderer 侧
自绘浮层**：`editor.vue` 的 `selection-change` 回调里拿到选区（`getSelectedText()`）
与光标坐标（`cursorCoords.y`），有选中且非教学窗时显示一个 Vue 浮层（学生账号等同普通用户），
定位用 `getBoundingClientRect`。muya 一个字不改。

菜单项（不是单项，是小菜单）：

| 菜单项  | 行为 / 写进任务文件的 intent                  |
| ------- | --------------------------------------------- |
| 复制    | 仅把选区写入剪贴板，不写任务文件、不拉起 AI   |
| 问 AI   | `ask`：解释 / 回答所选内容                    |
| 改写    | `rewrite`：按文览规范改写所选段落             |
| 解释    | `explain`：面向学生的口径由规范文件定义       |
| 查词    | `lookup`：词典词条；主实现走站内严格 JSON IPC |
| 自定义… | 弹输入框，用户意图原文写入 `intent`           |

- 选中文本 + 所在文档路径 + 块位置随 intent 一并写入任务文件；选区文本
  同时进剪贴板（兜底通道，见 4.2）。「复制」只做这一步，不依赖工作目录与 agent。
- 次入口：命令面板 `ai.open-external`（打开 AI 不带任务，等价于「按钮」）；
  目录树 / 编辑器右键「在 AI 中打开」列为 P2 可选。
- **不新增侧栏 AI tab**（避免 `store/layout.ts:7` SidebarTab 扩展 + 12 语言 +
  visibleTabs 门控的整套成本）；也不依赖工具栏按钮——文览无独立工具栏，
  normal/geek 两模式下选区菜单与命令面板都恒可用。
- 浮层由 renderer 自绘，无 muya 改动（v0.2.2）；v0.4 起门控只看教学窗路由 /
  能力位，不再按 roles 过滤学生（§6）。

### 4.2 任务文件 `.wenlan/ai-task.md`

每次触发**覆盖写**（任务是单发的，不留历史；如需历史由 AI 侧或 git 承担）：

```markdown
---
task-id: 1733236740000
created: 2026-12-03T21:59:00+08:00
intent: rewrite
source: D:\WenlanProjects\大数据\doc\3-HDFS.md
anchor: 块序或标题锚点（P0 可留空）
spec: AGENTS.md
# 以下三行仅在从控制台发起 AI 时出现
line: 6
end: 12
lang: bash
---

## 选区

（用户选中的原文或控制台输出，代码块包裹）

## 对应代码块

（仅从控制台发起时出现：产生这段输出的围栏体原文，代码块包裹）

## 运行输出

（可选：当前块的 stdout/stderr 摘录，尾部截断会注明）

## 任务

（intent 展开后的指令；自定义项为用户原话）
```

- 路径 `.wenlan/` 在工作目录内（隐藏目录，不污染课程目录树侧栏展示可过滤）。
- **风险**：部分 harness 默认不扫隐藏目录——对策是 `AGENTS.md` 里明写
  「任务文件固定在 `.wenlan/ai-task.md`」，AI 被指令直取路径，不靠扫描。
- 剪贴板兜底：选区文本同时写入剪贴板，harness 不读任务文件时用户可直接粘贴。
- 从控制台发起时，`codeBlock` 是必须上下文，`execContext.output` 可选；任务文件按
  `line / end / lang` 定位块。运行输出超过 20000 字符时只保留尾部并注明截断。
- **通道分层**（按 harness 能力递进，均不强制）：
  - Tier 0（保底）：剪贴板粘贴；
  - Tier 1（契约，默认）：读 `.wenlan/ai-task.md`；
  - Tier 2（按家适配）：spawn 参数直接注入 prompt（zcode CLI 有 `--prompt`
    先例；各桌面版带参语义见 §11 待查证，支持则优先走此通道）。

### 4.3 规范文件 `AGENTS.md` / `CLAUDE.md`（同一模板，两份都写）

约定文件是跨 harness 事实标准（CodeBuddy / ZCode / Codex 认 AGENTS.md，
Claude 系认 CLAUDE.md），harness 打开工作目录会自动读取。文览内置模板，
入口在命令面板 / AI 菜单：「生成 AI 规范文件」。

目录模型：单文档打开不生成规则文件；只有显式生成时才把当前目录归到
**唯一工程根**并写 `.wenlan/project.json`。从工程根以下任意子目录再次生成，
都归并到同一根，不再产生第二份 `AGENTS.md` / `CLAUDE.md`。已有子目录旧规则
只提示、不删除、不覆盖。外部 AI 的 cwd 与 `.wenlan/ai-task.md` 也使用工程根。

模板内容清单（按课程类型可裁剪：讲义 / 实验手册 / 数据可视化）：

1. **文览是什么**：md 编辑/阅读器 + 教学客户端，六视图（文/栏/页/览/映）；
2. **fence 扩展语法**：run 块（可执行按钮）、todo 区（实验手册仅此区可作答）、
   quiz 语法——AI 不懂这些只会写普通 md，这是「特色化文档」的核心；
3. **课程 frontmatter 约定**：`course` / `chapter` 等发布链路要认的字段；
4. **目录契约**：`doc/`（md + img + assets）与 `code/`（Maven 工程，
   `../code` 相对关系）、讲义与实验手册两类文档的角色差异；
5. **写作红线**：实验手册正文不得含答案（仅 todo 区留作答位）；讲义多视图
   可写可还原；判分只认执行事实（教师 trace 定序 + 学生 localRuns），
   生成文本不构成判分依据；
6. **任务文件路径声明**：「每次接任务先读 `.wenlan/ai-task.md`」；
7. **样例索引**：列出 `samples/00-start`～`06-mrjob` 的用途，AI 按需读样例正文，
   样例与规范冲突时以规范为准；
8. **模板版本号**：对应文览版本的特性集，用于覆盖升级检测。

### 4.4 spawn 通道

- IPC 草案：`'mt::ai::launch-external'`
  `{ args: { agentId: string; taskFile?: boolean }; ret: { ok: boolean; message?: string } }`
  （走 preload typed API 三步契约；教学窗在 main 入口按窗口类型拒绝，§6）。
- main 用 `child_process.spawn(exe, args, { cwd: <工程根>, detached: true,
stdio: 'ignore' })` 拉起桌面 app；`{dir}` 占位符替换为工程根。
- 不传任何凭据、不注入 env（外部 AI 自管账号）；工程根即全部共享面。

### 4.5 简单轨：右侧边栏问答（v0.2 新增，用户拍板）

**定位**：简单情况不离开文览——右侧边栏直接问，流式回答；复杂情况才切
外部桌面 AI（4.1–4.4 与 4.6）。本轨即 `agent-gateway.md` 轨①（内置循环）的
**最小化**：无工具调用、无 agent 循环、无授权队列，只有一个流式问答客户端。

**用户裁决（2026-12-03 22:17）**：

- **P0 纯只读**：回答只显示在右栏，不提供任何「插入 / 写回文档」入口。
  「插入到光标」列 P1 候选——整段插入比流式改写简单，但仍触碰 muya 写回
  路径（`setContent` 整篇替换的光标 / 撤销栈问题，即 agent-gateway 当年
  的 applyPatch 前置），动工前须单独设计，不与 P0 混做。
- **上下文仅选区**：无选区时不可发起（入口置灰或提示先选中）；不带全文、
  不带目录树——上下文越小成本越低、越不易越权引用无关内容。
- 现在升 v0.2 写进本设计（实现排后期，见 §9）。

**v0.5 裁决（2026-12-11 形态定稿）**：

- **浮层双轨**：意图按钮（问 / 改写 / 解释 / **翻译** / 自定义）一律走站内右栏；
  浮层另设独立 **Agent 按钮**，点它直接走外部轨——复用 4.2 任务文件 +
  4.4 `launchExternal`，**不依赖 API Key**。两轨语义二分，不设「默认 agent 下拉」
  这类混合入口（v0.3 的 `defaultAgentId` 下拉仍保留给外部轨，见 §4.1）。
- **升级通道**：右栏底部常驻「用外部 AI 继续 ▾」——聊天解决不了时一键转外部：
  把当前选区 + 最近对话未解决的问题以 `custom` 意图写进任务文件，再拉起外部
  agent。聊天上下文随行，外部 AI 接得上话。
- **形态参考**：侧栏与浮层对齐业界主流 AI 问答产品的交互形态（划词工具条、
  上下文引用芯片、气泡多轮、答案动作位），功能按编辑器场景自证（讲义写作 /
  双语文档 / 教学朗读），视觉走文览主题变量，从零实现。
- **多轮入 P0**：渲染端本地数组存最近 N 轮 + 选区上下文，内存态不持久化。
  原「P0 单轮」裁决作废。

**组件规格**：

| 项            | 规格                                                                                                                                                                                                                                                                                                                                                            |
| ------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 容器          | `pages/app.vue` 的 `.body-row` 新增右侧可收起边栏，与左 `side-bar` **平级对称**（第三 flex 子项、贯穿到底，JetBrains 式）：独立组件 + layout store 三件套（`showAiChat` / `aiChatWidth` / `aiChatWidthLive` 拖拽逐帧）+ clamp + 隐藏归零 + `presentImmersive` 放映隐藏；scoped 样式只写自身宽度 / 背景 / 边框；`measureLayout` 只测高度、右列无需改脚本（v0.5） |
| 发起          | 选中文字 → 浮层意图按钮 → 右栏展开并流式回答；或右栏输入框直接提问（无选区时不附上下文）；或浮层 Agent 按钮 → 外部轨；与外部轨共用 muya 选区来源                                                                                                                                                                                                                |
| IPC           | 草案 `'mt::ai::ask'`（{ text, selection, source }）→ main 流式请求 → `'mt::ai::ask-chunk'` 逐帧广播回渲染端 + `'mt::ai::ask-cancel'` 中断；走 preload typed API 三步契约                                                                                                                                                                                        |
| 出网          | main 唯一出网点（既有范式：`auth::request` 代理 / teachingSocket 流式）；渲染端无 SSE / EventSource 先例，用 IPC 逐帧（gateway §6 同款画法）                                                                                                                                                                                                                    |
| 供给          | OpenAI-compatible 单接口（自定义 baseURL + key），一套覆盖 DeepSeek / Qwen / GLM / Kimi / 豆包 / Ollama（LM Studio）本地——规格直接引 gateway §5.4「单一密钥域」：key 本机自填、keytar 存储、不进 preferences.json                                                                                                                                               |
| system prompt | 复用 4.3 规范模板**同一份内容**（外部 AI 读 AGENTS.md，右栏塞进 system prompt——文览特性知识只维护一份）                                                                                                                                                                                                                                                         |
| 会话          | P0 多轮：渲染端内存数组（最近 N 轮 + 选区），可中断；不持久化、不做历史列表（历史列 P1）                                                                                                                                                                                                                                                                        |
| 意图集        | P0 = 问 / 改写 / 解释 / 翻译 / 自定义 + Agent；P1 = 改写参数化（语气 × 长度，下拉）；P2 候选 = 朗读（随 provider TTS 能力）/ 收藏 / 更多溢出                                                                                                                                                                                                                    |
| 设置          | 现有 `prefComponents/ai/` 加「站内问答」一节：baseURL / model / 开关 / 测试连接；key 走 keytar（`dataCenter/index.ts` 范式），偏好文件不存 key；keytar 为空时回退读环境变量 `DEEPSEEK_API_KEY`（DeepSeek 官方惯例，只读不写；keytar 手填值优先）                                                                                                                |
| 门控          | 同 §6：教学窗不加载右栏；学生账号按普通用户对待，普通编辑窗可用 `mt::ai::ask*`；右栏挂载按 `mt::ai::capabilities` 能力标志，main 入口硬拒                                                                                                                                                                                                                       |

**本轨不依赖** 4.2 任务文件 / 4.4 spawn 通道——进程内直塞 prompt，不落盘。
唯一例外是 v0.5 的「升级通道 / Agent 按钮」：它们主动复用 4.2 + 4.4 的外部轨，
但不构成本轨问答链路的依赖。

### 4.6 回流（零开发，白捡）

- **内容**：AI 落盘 → `watcher.ts` file 模式 → `mt::update-file` → `loadChange()`
  热重载，光标/滚动保持，一次 undo 可回滚整次外部变更（§2 表）。
- **置前**：AI 侧（或用户在其终端）执行 `cmd /c start "" "<file>.md"` →
  Windows 按文件关联唤起文览 → 单实例锁路由 → 置前并定位该文件。
  前提：用户将 `.md` 默认打开方式设为文览（设置页「外部 AI」一节放引导）。
- 规范文件里建议写明「任务完成后执行 `start` 唤回文览」，让 AI 主动回流。

---

## 5. 配置

`preferences/schema.json` 新增：

```jsonc
"externalAgents": [
  { "id": "zcode", "label": "ZCode",
    "command": "", "args": ["--open-workspace", "{dir}"], "enabled": true },
  { "id": "dsh", "label": "DeepSeek Harness",
    "command": "", "args": ["{dir}"], "enabled": true },
  { "id": "codebuddy", "label": "CodeBuddy CN",
    "command": "", "args": ["{dir}"], "enabled": true },
  { "id": "custom-1", "label": "…", "command": "…", "args": ["{dir}"] }
],
"defaultAgentId": "zcode"
```

- **默认 agent（v0.3）**：`defaultAgentId` 是唯一全局默认源。选区浮层右上角
  下拉可直接切换并写回同一 key（设置页 / 浮层两处语义一致，不引入「会话默认」
  第二状态）。优先级：`defaultAgentId` 指向的 agent 可用 → 用它；不可用 / 被禁 /
  被删 → 回退第一个可用项 → 都没有则不显示浮层动作。
- **设置页（v0.3）**：偏好设置新增独立「外部 AI」tab（`prefComponents/ai/`），
  列出全部 agent，可增删改 label / command（带「浏览…」选 exe）/ args / enabled，
  显示探测状态徽标，顶部为默认 agent 下拉。手填 `command` 优先于自动探测
  （main 侧既有规则），扫不到的 agent 手填路径即活。
- **zcode 启动参数（v0.3 源码实查）**：ZCode 桌面版认
  `--open-workspace <dir>` / `--open-workspace=<dir>`，已运行时 second-instance
  同样路由（源码 `packages/desktop/src/main/desktopDeepLinkUrl.ts` 的
  `OPEN_WORKSPACE_ARG = "--open-workspace"`，另有 deep link
  `zcode://workspace/open?path=...`）。旧裸 `{dir}` 是 bug 根因，已修。
- **已运行实例（v0.5.1 修正，用户实测推翻上面推断）**：ZCode 已打开时文览点
  Agent「完全没反应」——第 2 实例的 `--open-workspace` argv 路由并未真正打开
  工作目录。`main/ipc/ai.ts::launch-external` 现先探测 ZCode 进程（Windows
  `tasklist /FI IMAGENAME eq ZCode.exe`，POSIX `pgrep -f`）：**已运行**则
  `shell.openExternal('zcode://workspace/open?path=' + encodeURIComponent(dir))`，
  由 OS 交给运行实例置前并打开目录；**未运行**保持原 `spawn`，冷启动行为不变。
  深链抛错（协议未注册等）回退 spawn；探测异常一律按「未运行」处理，绝不阻断
  冷启动。深链只对该 agent 生效，`dsh` / `codebuddy` / 自定义 agent 不受影响。
- **深链必须 fire-and-forget（v0.5.2 修正）**：`shell.openExternal` 在 Windows 经
  ShellExecute/DDE 交给已运行单实例时可能长期不 settle（实测「点击卡死」），
  **绝不能 await**。投递用 `void Promise.resolve(shell.openExternal(url)).catch(...)`：
  同步抛错/异步 reject 都只记日志+异步回退 spawn，handler 立即返回 `{ ok: true }`。
  冷启动的 spawn 也抽成 `spawnAgent()` 统一 fire-and-forget（`child.unref()`）。
- **已知限制：dsh 桌面版无目录参数**——`apps/desktop/src/main.ts` 唯一 argv
  是 `--updated`（升级标记），无 workspace argv / second-instance / deep link；
  工作目录取内部配置，Electron 在 Windows 下会重置 cwd。文览侧无解，设置页
  对 dsh 显示提示，`{dir}` 传参仅对按约定解析的 agent 生效。

- **注册表探测的退出码陷阱（v0.5.3 修正）**：`Get-ItemProperty -ErrorAction
SilentlyContinue` 查不存在的键会把 PowerShell 退出码置 1，即便 stdout 有
  正确候选。`execFileSync` 因此抛错；catch **必须读 `err.stdout`** 兜底，
  否则探测结果整批丢弃（表现：option disabled、Agent 按钮点不动）。脚本末尾
  统一 `exit 0` 也可规避。注册表路径中无引号且带空格（如卸载项
  `D:\Program Files\ZCode`）解析时先整体试、再退回首 token，别直接
  `split(/\s+/)[0]`（会把 `D:\Program Files` 截成 `D:\Program`）。
- **桌面版探测链（v0.2.1 重写，2026-12-04 实测）**：桌面 AI 均不在 PATH
  （本机 `command -v zcode/dsh/workbuddy` 全 NOT_FOUND，只有 codebuddy CLI 在
  npm-global）。真实位置：`%LOCALAPPDATA%\Programs\DeepSeek Harness\DeepSeek Harness.exe`、
  `…\CodeBuddy CN\CodeBuddy CN.exe`（实测命中）。探测顺序：
  ① `%LOCALAPPDATA%\Programs\<固定目录名>\<exe 名>` →
  ② 注册表 `HKCU\...\Uninstall\*` 的 `DisplayName`/`InstallLocation` →
  ③ 开始菜单 `.lnk` → ④ PATH（仅 codebuddy CLI 兜底）。
  探测不到 = command 留空、条目**置灰不隐藏**（手填即活）。
- **不写 web / npx 形态**：dsh 原 `npx @deepseek-ai/dsh web {dir}` 示例已删——
  web 够不着本地工作目录（裁决 #1），且 npx 不在普通用户 PATH。
- 命令模板即自定义扩展位：加第 N 个 AI = 加一条配置；`{dir}` 替换为工作目录。
- 工作目录 = 文览当前打开的文件夹（目录树 root，用户裁决 2026-12-03）。

---

## 6. 门控（沿用 agent-gateway §7 加载门控模式）

- **落点（v0.2.1 核实，2026-12-04；v0.4 修订）**：renderer 的 `pages/app.vue`
  拿不到 `WindowType`（grep 无结果），门控必须落在 main 侧：① IPC handler 用
  `BrowserWindow.fromWebContents(event.sender)` 判 `type === WindowType.TEACHING`
  直接拒绝；② ~~学生身份按 roles 判~~ **v0.4 删除**——学生 = 普通用户，
  `roles` 不再是 AI 门控依据；③ 启动时向 renderer 广播能力标志
  （`mt::ai::capabilities`），渲染端据此决定命令注册与右栏挂载——
  **渲染端只做展示不做判定**。
- **教学窗**：不注册 `ai.*` 命令、浮动菜单不出现 AI 项、右侧边栏不加载、
  `mt::ai::launch-external` 与 `mt::ai::ask*` 在 main 入口一律拒绝
  （不靠渲染端隐藏 UI）。
- **学生账号**：按普通用户对待。命令面板 / 选区浮层 / 设置页「外部 AI」tab
  与普通用户一致（v0.4 四处 renderer 门控已移除）；课堂会话 / 判分链仍不接 AI。
- 讲义创作（教师备课）与学生编辑器创作均可用——与「AI 只服务编辑器创作侧」裁决一致。
- **考试 / 实验平台不靠「防 AI 识别」**（用户提出、讨论否决）：内容一旦到
  学生屏幕就没有技术手段防 AI（截图/粘贴即可外传，混淆 md 骗不过 LLM）。
  防线是既有原则：**判分只认执行事实**（trace 定序 + localRuns），AI 写的
  文本不产 journal/trace，不构成判分依据。

---

## 7. 覆盖保护与锁区边界（诚实声明）

- **dirty-tab 提示**：触发 AI 入口时若有未保存修改的 tab，弹提示引导先保存
  （外部重载会直接覆盖 buffer，`loadChange` 不做三方合并）。
- **锁区形同虚设（本方案固有权衡）**：实验手册「仅 todo 可写」是文览编辑器
  内的约束，外部 AI 直接写文件系统时无法拦截。兜底 = 讲义可还原服务器最新
  （既有 release.restore 语义）+ 判分不吃文本（§6）。设计上接受此权衡，
  不在外部写路径上做拦截（拦不住，只会造成假安全感）。

---

## 8. 工程护栏（wenlan 既有规矩，照抄生效）

| 事项                   | 要求                                                                              |
| ---------------------- | --------------------------------------------------------------------------------- |
| 选区浮层（P1，v0.2.2） | renderer 自绘，零 muya 改动；不注册 `InlineFormatToolbar`，保持"直接编辑文字"观感 |
| 新增 i18n 文案         | 12 语言全补 + `pnpm minify-locales`                                               |
| TS 文件                | pre-commit 只跑 eslint --fix，**别跑 prettier**；改完手动 vue-tsc                 |
| e2e                    | 须 `NODE_ENV=production` 重建 out/ 后跑                                           |
| 提交                   | 只本地 commit 不推送；精确 `git add` 指定路径，防串台                             |

---

## 9. 分期

| 期                          | 内容                                                                                                                                                         | 验收                                                                                                                                                                                     |
| --------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------ | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **P0**（外部轨起步）        | spawn 通道 + externalAgents 配置 + PATH 探测 + 命令面板 `ai.open-external` + 门控                                                                            | 换 agent 只改配置；教学窗被拒（学生按普通用户可用）；无任何任务文件 / 浮动菜单                                                                                                           |
| **P1**（外部轨闭环）        | 选区浮动菜单（问/改写/解释/自定义）+ 任务文件 + 剪贴板 + 规范文件生成                                                                                        | §1 外部轨验收全过（含热重载与 start 唤回）                                                                                                                                               |
| **P2**（Tier 2 参数注入）   | 按 harness 逐家查证启动参数、右键入口、`.wenlan` 侧栏过滤精调                                                                                                | 各家参数语义查证报告 + 至少一家真机联调                                                                                                                                                  |
| **P3**（简单轨，v0.5 定稿） | 右侧边栏（§4.5）：平级容器 + `mt::ai::ask*` IPC + OpenAI-compatible 流式客户端 + keytar key + 设置项 + 浮层翻译意图 / Agent 按钮 / 升级通道 + 多轮 + 12 语言 | §1 简单轨验收；另：浮层意图走站内、Agent 按钮走外部、聊天可升级、流式可中断、纯只读（无插入 / 写回）、教学窗被拒（学生按普通用户可用）、五种布局状态下编辑区 / exec-panel / 状态栏无回归 |

简单轨排 P3 的理由（用户 2026-12-03 22:11 表述「后期加」）：外部轨大半白捡
先做性价比高；简单轨要新出网 / 流式 / 凭据三件套，量级约等于 gateway P0。
若优先级变化可前移，与外部轨 P1 无依赖关系（唯一耦合是 4.3 规范模板共享）。

---

## 10. 与 `agent-gateway.md` 的关系

- 本方案 = agent-gateway 的**第 0 层先行轨**：不建 Gateway、不做 L2 工具面、
  不碰 ACP/MCP。gateway 文档保留为远期选项（若将来要会话级集成、diff 弹窗、
  工具白名单，再按其 P0 起步）。
- **简单轨（§4.5）即 gateway 轨①的最小化**：provider / 密钥 / 流式 IPC /
  门控规格直接引 gateway §5–§6，不重抄；gateway 的 `agent::*` 通道族里
  仅消费「单 provider 问答 + 流式」子集，工具调用与授权队列不建。
- 两方案共享的裁决不变：AI 只服务编辑器创作侧；教学窗 / 课堂会话 / 判分链零 AI
  （学生账号按普通用户对待，v0.4）。
- 本方案天然绕开 gateway 的三个未拍板点（形态 A/B、授权模型）与 applyPatch
  前置（只读热重载路径已解决撤销栈问题，§2；简单轨 P0 纯只读同样不触碰，
  仅将来做「插入到光标」时须单独设计）。

---

## 11. 开放问题（附推荐答案）

1. ~~**各桌面 harness 的启动参数语义**~~ **已查证（v0.3）**：zcode 认
   `--open-workspace <dir>`（含 second-instance，Tier 2 已实装）；dsh 桌面版
   无任何目录参数（§5 已知限制）；codebuddy 沿用 `{dir}` 通用传参。
2. **`inlineFormatToolbar` 加项的改动量**（含 12 语言与单测）——方向已定，
   量未估。推荐：实现者先读 `packages/muya/src/ui/inlineFormatToolbar/` 出量。
3. **任务文件放 `.wenlan/` 还是根目录**——推荐 `.wenlan/`（干净），规范文件
   明写路径不靠扫描；若实测某 harness 完全进不了隐藏目录，降级到
   `WENLAN-TASK.md`（根目录、非隐藏）。
4. **AGENTS.md / CLAUDE.md 是否两份都写**——推荐两份（内容同一模板，
   覆盖面最大化，重复无害）。
5. ~~**浮动菜单是否显示 agent 选择**~~ **已拍板并实装（v0.3）**：浮层加 agent
   下拉，切换即写回全局 `defaultAgentId`（用户裁决 #15）。
6. ~~**右侧边栏布局细节**~~ **已拍板（v0.5）**：读 `pages/app.vue:152-176,404-433`
   实测后确认——`measureLayout` 的 ResizeObserver 只观测 `.workspace` /
   `.exec-panel` 的**高度**，与宽度无关；「面板与 workspace 高度之和为常数」
   的前提不因第三列失效。右栏按左栏范式做 `.body-row` 平级子项（flex 定宽 +
   `main-col` flex:1 收缩），布局脚本零改动；宽度三件套与持久化照抄 `layout.ts` 的
   `sideBarWidth` 设计。exec-panel 随右栏开关变窄是 JetBrains 式预期行为，非回归。
7. **「插入到光标」**（P3 后）——多轮已入 P0（渲染端本地数组）。插入须先解决
   muya 写回（块级插入 vs `setContent` 整篇替换）的光标 / 撤销栈问题，
   单独设计，不与 P3 混做。

---

## 附录 A：用户裁决记录（2026-12-03 讨论）

| #   | 裁决 / 结论                                                                                 |
| --- | ------------------------------------------------------------------------------------------- |
| 1   | 不实现内嵌 AI 功能，只要入口；CLI 普通用户用不了，走桌面版；web 形态够不着本地盘            |
| 2   | 工作目录 = 文览当前打开的文件夹                                                             |
| 3   | 探测 + 自定义命令模板：可以考虑（即 §5 采纳）                                               |
| 4   | 讲义可拉 AI；考试平台不靠「包装 md 防 AI 识别」（讨论结论：不可靠，防线是判分只认执行事实） |
| 5   | AI 列表支持自定义扩展（命令模板即扩展位）                                                   |
| 6   | 选区浮动多菜单（问 / 改写 / 解释 / 自定义）——比单按钮强，采纳为主入口                       |
| 7   | 以约定文件告知 AI 文览特性（AGENTS.md / CLAUDE.md，两份都写为推荐默认）                     |
| 8   | 回流双向闭环已核实现成（热重载 + 单实例置前），实现只剩正向入口                             |
| 9   | 后期加右侧边栏问 AI：简单情况右栏直问，复杂情况切外部桌面 AI（v0.2 纳入，§4.5）             |
| 10  | 简单轨 **P0 纯只读**（回答只显示，不提供插入/写回入口；「插入到光标」列 P1 候选）           |
| 11  | 简单轨**上下文仅选区**（无选区不可发起，不带全文/目录树）                                   |
| 12  | 上述 9–11 当即写进本设计（升 v0.2）；简单轨实现排 P3（「后期加」）                          |
| 13  | 查两仓源码定启动参数：zcode 认 `--open-workspace <dir>`；dsh 桌面版无目录参数（已知限制）   |
| 14  | 配置面板加独立「外部 AI」tab：自定义 AI 路径（防扫不到）+ 默认 agent 下拉                   |
| 15  | 默认 agent 显式可配（`defaultAgentId`），**浮层亦可切换并写回全局默认**                     |
| 16  | 同批修 zcode 默认 args 为 `['--open-workspace', '{dir}']`                                   |
| 17  | 学生 = 普通用户，编辑器创作侧入口一视同仁（2026-12-05；教学窗仍按窗口类型硬拒）             |
