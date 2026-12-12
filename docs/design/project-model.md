# 文览工程模型设计（Project Model）

> 定位：统一文览中「文件夹 / 工程 / 课程工程」的概念与数据落点。本文是工程模型
> 的权威口径；`external-ai-bridge.md` 负责 AI 桥接细节，`course-workspace-design.md`
> 负责课程目录与发布链路，二者与本文冲突时以本文为准。
>
> 状态：**设计定稿 v1.0**（2026-12-05 用户讨论拍板）。
>
> 互引：
>
> - `external-ai-bridge.md` —— 外部 AI 桥接、AGENTS.md/CLAUDE.md 模板与任务文件；
> - `course-workspace-design.md` —— 课程目录 `doc/` + `code/`、发布/下发真相源；
> - `agent-gateway.md` —— 远期 AI 底座，门控口径已由本文与 bridge v0.4 取代；
> - 生态根目录 `TEACHING-PHILOSOPHY.md` —— 判分只认执行事实。
>
> 一句话结论：**工程 = 用户显式打开的文件夹；课程工程 = 带标记、能被教学 Tab
> 找到的特殊工程。** 不再有「基础工程 / 文览工程」两层。

---

## 1. 为什么砍掉三层

三层的「基础工程」其实是 Electron 实现细节（目录树根 + chokidar + `mode:
'workspace'|'file'`），不是用户概念。把它摆出来当作一层工程，只会增加理解成本。

| 维度     | 三层旧模型                                                   | 两层定稿                                           |
| -------- | ------------------------------------------------------------ | -------------------------------------------------- |
| 用户心智 | 要理解「打开文件夹 ≠ 工程」，还要初始化                      | 打开文件夹就是工程，课程工程是打标记的那种         |
| 既有裁决 | `resolveProjectRoot()` 向上归并，AI cwd 常不等于打开的文件夹 | cwd = 打开的文件夹，课程工程例外上移到锚           |
| 实现成本 | 多一个 marker 写入时机、命令、门控                           | 少一层；`workspace.json` 退出，只留 `project.json` |
| 教学链   | 一致                                                         | 一致，课程工程仍带绑定信息与 registry              |

---

## 2. 两层概念

| 概念         | 定义                                | 标识                                                          |
| ------------ | ----------------------------------- | ------------------------------------------------------------- |
| **工程**     | 用户显式打开的文件夹（不含单文档）  | 无必需标记；首次 AI 对话时懒生成 `project.json` 与规范文件    |
| **课程工程** | 工程的一种，带课程绑定与 `doc/code` | `.wenlan/project.json` 中 `kind: "course"`，并登记到 registry |

边界规则：

- **直接打开 md**：树根切到该文件所在目录（`mode:'file'`），但**不构成工程**，
  不写 marker、不写 AGENTS.md。
- **普通工程互不归属**：`/a` 与 `/a/b` 分别打开时各自是独立工程，不互相继承。
- **课程工程是锚**：打开课程工程内部任意子目录时，AI 根上移到课程工程根；
  课程工程内部不再产生第二个工程身份（即"禁止嵌套"只作用于标记工程）。
- **非教育用户看不到「初始化为课程工程」**：门控看登录态与角色；角色本地缓存，
  登录后断网仍可判定（见 §7）。创作侧 AI 入口对所有用户一致，学生 = 普通用户。

---

## 3. 数据落点（三份，各司其职）

| 位置                                      | 作用                                    | 写入时机                                          |
| ----------------------------------------- | --------------------------------------- | ------------------------------------------------- |
| `<工程根>/.wenlan/project.json`           | 工程身份、课程绑定、规范版本            | 首次 AI 对话（generic）或初始化课程工程（course） |
| `~/.wenlan/registry.json`                 | 已登记课程工程索引，教学 Tab 用         | 初始化 / 解除初始化课程工程                       |
| `<userData>/recently-used-documents.json` | 最近访问路径（文件+文件夹），最多 12 条 | 打开文件夹 / 文档时（现有机制）                   |
| `preferences.json::lastOpenedFolder`      | 启动动作「打开上次文件夹」              | 现有机制，不改造                                  |

最近工程**不落第四份数据**：它从 `recently-used-documents.json` 派生（现在文件夹
也都是工程，无需 marker 过滤）。registry 只管课程工程，不重复记录普通工程。

### 3.1 `project.json` v2

```json
{
  "version": 2,
  "kind": "generic",
  "id": "<uuid>",
  "name": "<目录名或课程名>",
  "specTemplate": 1,
  "course": { "code": "bigdata", "id": 12, "tenantId": 1 },
  "dirs": { "doc": "doc", "code": "code" },
  "ownerTenant": 7,
  "ownerUid": 659
}
```

- `kind` 只有 `generic` / `course`；`course` 与 `dirs` 仅课程工程必填。
- `specTemplate` 对应 `AUTHORING-SPEC.md` 的模板版本，用于升级检测。
- `ownerTenant` / `ownerUid` 是创建该课程工程的文枢身份，与 `AuthProfile` 的
  `${tenantId}:${userId}` 同源；由 main 侧注入，renderer 不能自报归属。
- v1（`{version:1, kind:'wenlan-project'}`）按 `generic` 读入，下次写规范时升级。

### 3.2 `~/.wenlan/registry.json`

```json
{
  "version": 1,
  "defaultRoot": "D:\\WenlanProjects",
  "projects": [
    {
      "id": "<uuid>",
      "root": "D:\\WenlanProjects\\bigdata",
      "kind": "course",
      "courseCode": "bigdata",
      "courseId": 12,
      "tenantId": 1,
      "ownerTenant": 7,
      "ownerUid": 659,
      "name": "大数据技术原理与应用"
    }
  ]
}
```

- registry 是**索引，不是真相源**：课程、权限、讲义仍由文枢管理。本地登记了但
  服务端没这门课，不进发布链。
- `defaultRoot` 只表示「新建课程工程的默认父目录」，不再是硬边界；课程工程可创建
  在任意位置。
- registry 项带 `ownerTenant` / `ownerUid`；教学 Tab 只显示当前身份拥有的工程。
  打开不属于当前身份的课程工程时，若本机保存了对应 profile，提示切换后打开。

### 3.3 工作区根按身份隔离

课程工作区根不再全局共用：`preferences.json::projectsRootsByProfile` 以
`${tenantId}:${userId}` 为 key 分别记忆。常规用户默认
`~/Documents/WenLanProjects`，教育用户默认 `~/WenLanProjects`；切换身份时教学
文件树跟随换根。安装器交接文件只作为教育身份首次默认根采用一次。

P3 前的全局根 `projectsRoot` 不丢弃：schema/static 保留该键作为迁移来源（否则
偏好 `hasSameKeys` 清理会在升级时静默删除存量用户的值）。教育身份**首次**解析根
时认领它——写回该身份的 `projectsRootsByProfile` 后清空旧键；已配置过、常规身份、
盘根等无效值都不认领。因此用户安装时选过的课程目录被继承，且不会污染常规身份。

---

## 4. 根解析（替换 `resolveProjectRoot()`）

```
resolveRootForAi(dir):
  dir 是课程工程内部（向上找到 kind=course 的 project.json） → 返回课程根
  否则                                                     → 返回 dir 本身
```

- 不再无边界向上找任意 marker；普通工程之间不归并。
- `.wenlan/ai-task.md`、外部 AI spawn cwd、AGENTS.md 落点全部使用 `resolveRootForAi()`。
- `file=` / `projectDir` 等相对路径基准不变：`projectDir` 相对讲义目录（`doc/`），
  `requires.file=pom.xml` 相对工程目录（`code/`）。

---

## 5. AI 规范自动生成

| 项     | 规则                                                                 |
| ------ | -------------------------------------------------------------------- |
| 时机   | 首次 AI 对话：外部轨写任务文件前 / 简单轨发请求前                    |
| 落点   | 普通工程根；课程工程根（**不写学生只读 `doc/`**）                    |
| 内容   | `AUTHORING-SPEC.md` 同一模板，写 `AGENTS.md` + `CLAUDE.md` 两份      |
| 开关   | 新增偏好 `aiAutoSpec`（默认 false），首次弹一次性确认；可关闭        |
| 禁写   | 盘根、`node_modules`、`.git`、userData；不可写则只注入 prompt 并提示 |
| 已存在 | 不覆盖用户改动，只校验 `specTemplate`；版本落后提示更新              |
| 判分   | AI 写的文本/代码不构成判分依据，红线不变                             |

新增偏好键与菜单文案须补 12 语言并跑 `pnpm minify-locales`。

---

## 6. 工程生命周期

| 动作               | 行为                                                                                   |
| ------------------ | -------------------------------------------------------------------------------------- |
| 打开文件夹         | 成为普通工程；状态栏显示「工程」                                                       |
| 点击状态栏工程徽标 | 未建档就地写 `project.json(generic)`；随后按 §5 一次性确认生成规范（可跳过，身份保留） |
| 首次 AI 对话       | 经确认后写 `project.json(generic)` + 两份规范文件                                      |
| 初始化为课程工程   | 仅登录教育用户；写 `project.json(kind:"course")`、建 `doc/` `code/`、登记 registry     |
| 解除初始化         | 只删 marker + 注销 registry，**保留 `doc/code` 全部文件**                              |
| 直接打开 md        | 无工程概念，不写任何文件                                                               |

课程工程可先在离线状态建立未绑定工程，登录后再补 `courseId` / `tenantId`；未绑定
的工程只在「本地课程工程」分组显示，不进发布链。

---

## 7. 离线角色缓存（前置改动）

现状 `main/auth/index.ts::restore()` 明确「角色不落盘」，登录后断网 `roles` 为空，
教育工程入口与教学 Tab 裁剪都会判错。

改法：

- `AuthPersisted` 增 `roles`（可随 token 加密）；restore 时先填缓存让 UI 可用，
  再异步 `refreshRoles()`；刷新失败保留缓存。
- 缓存角色只用于本地 UI 门控与 registry 过滤；权限与判分仍由服务端决定。

---

## 8. 教学 Tab 接入

| 接法                                                     | 效果                        | 结论 |
| -------------------------------------------------------- | --------------------------- | ---- |
| registry 替换服务端课程树                                | 丢发布/下发、作业、判分入口 | 否   |
| 服务端树不变，新增「本地课程工程」分组                   | 改动小、风险低              | 一期 |
| 按 `courseCode` 挂到服务端课程节点，未绑定进「未绑定」组 | 体验最好                    | 二期 |

教学 Tab 仍按文枢角色裁剪（学生只看已参加课程），与「创作侧学生是普通用户」不矛盾。

---

## 9. 菜单入口（一期）

| 入口              | 归属 | 说明                                                             |
| ----------------- | ---- | ---------------------------------------------------------------- |
| 打开文件夹…       | 文件 | 现有；打开即普通工程                                             |
| 最近工程          | 文件 | 派生自 `recently-used-documents.json` 中的目录项，课程工程带徽标 |
| 初始化为课程工程… | 工程 | 仅登录教育用户（缓存角色可离线判定）                             |
| 解除课程工程标记  | 工程 | 仅课程工程可见，保留文件                                         |
| 打开课程工作区    | 教学 | 现有；打开 `projectsRoot`（默认父目录）                          |

Windows 系统 jump list 由 `app.addRecentDocument` 管理，无法按 marker 过滤，保持原样；
应用菜单的「最近工程」是可控的那份。

---

## 10. 迁移与兼容

- 现有 `projectsRoot/{course}/` 没有 per-course marker：登录或首次打开时惰性补写
  `project.json(kind:"course")` 并登记 registry。
- `.wenlan/workspace.json` 保留一个版本只读兼容（作为"默认课程根"提示），新代码
  不再依赖它；后续版本移除。
- 现有 v1 `project.json` 按 generic 读入，不阻塞现有 AI 桥接。
- 学生 `doc/` 是只读投影，任何自动写文件都不得落进 `doc/`。

---

## 11. 分期

| 期  | 内容                                                           |
| --- | -------------------------------------------------------------- |
| P0  | `project.json` v2 + registry + `resolveRootForAi()` + 角色缓存 |
| P1  | 规范自动生成与一次性确认、禁写保护、规范版本升级提示           |
| P2  | 菜单与状态栏入口、最近工程派生视图、解除初始化                 |
| P3  | 教学 Tab「本地课程工程」分组、按课程绑定聚合、存量迁移         |

---

## 12. 裁决记录（2026-12-05）

| #   | 裁决                                                                      |
| --- | ------------------------------------------------------------------------- |
| 1   | 学生 = 普通用户，编辑器创作侧入口一视同仁；教学窗仍按窗口类型硬拒         |
| 2   | 三层砍两层：文件夹 = 工程，课程工程 = 带标记的特殊工程                    |
| 3   | 首次 AI 对话自动生成 AGENTS.md / CLAUDE.md，需一次性确认与禁写保护        |
| 4   | 课程工程可在任意位置创建；每身份各自的 `projectsRoot` 只是默认父目录      |
| 5   | 全局索引落 `~/.wenlan/registry.json`，只登记课程工程                      |
| 6   | 解除初始化只删标记与登记，保留 `doc/code` 文件                            |
| 7   | 最近工程从访问轨迹派生，不新建第四份数据                                  |
| 8   | 非教育用户看不到初始化课程工程；离线用本地缓存角色判定                    |
| 9   | 工作区根按身份隔离；课程工程记 ownerTenant/ownerUid，打开时校验归属       |
| 10  | P3 前全局 `projectsRoot` 不丢弃，由首个教育身份认领后清空；常规身份不继承 |
