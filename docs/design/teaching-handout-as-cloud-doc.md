# 文档模型简化：教学讲义作为特殊云文档

> 状态：**定稿**（2026-12-18 讨论稿，2026-12-19 五项未决全部裁决，考核包袱全量清理拍板）。
> 方向：把"教学讲义"从一套独立子系统收敛为**云文档的一个变体**——同一套读写协议，
> 差异只在元数据、权限与答案可见性规则。

## 1. 背景

现状三套割裂的模型：

| 文档类   | 存储                                                                                         | 读写         | 权限/机制                  |
| -------- | -------------------------------------------------------------------------------------------- | ------------ | -------------------------- |
| 本地文档 | 文件系统                                                                                     | 本地读写     | 无                         |
| 云文档   | `t_document`（owner 隔离、单表、无版本）                                                     | 浏览器内读写 | owner（`owner_user_id`）   |
| 教学讲义 | `t_material` + `t_material_version` + `t_release` + `t_class_student` + 派生变体 + race 判分 | 教学接口     | 名单校验 + `@PreAuthorize` |

教学讲义一条链上叠了：版本快照 → 发布物 → 名单校验 → 派生学生版（删答案/换插槽）
→ 课堂 race 发题/揭晓 → 判分成绩。2026-12-18 线上两件事暴露其代价：

- 线上 app 事故根因是 web 壳里 iframe 指向本机，与教学无关，但修复中牵出下一件；
- 文览 web 端"教育 tab"要能查讲义、读正文，因为讲义不是云文档，
  要单独加接口白名单 + 临时 tab——**为一份讲义再造一条文档链**。

## 2. 目标模型（三层）

| 层       | 定位             | 读写               |
| -------- | ---------------- | ------------------ |
| 本地文档 | 本地 md          | 读写               |
| 云文档   | 浏览器内读写     | 读写               |
| 教学讲义 | **特殊的云文档** | 教师读写、学生只读 |

- 讲义 = 一份 md + 元数据（`kind` + `acl` + `answerRevealAt`）
- 差异只在存储位置与权限；读写共用同一套文档协议

## 3. 已裁决

1. **正文实时同步可接受**：学生读到的是教师当前文档；教师不想让学生看就本地写，
   写好后走发布/复制到教学云文档。
2. **保留行政班、教学班；按教学班授权**。
3. **答案由服务端删**（不是前端隐藏——前端藏可被 DevTools 绕过）。
4. **一篇文档一个时间**：全局 `answerRevealAt`，不做每题级时间；不设 = 对学生永不揭晓。
5. **发布 = 就地升级**（12-19 裁决）：当前云文档直接升级 `kind=handout` + 写 ACL，
   **不建副本**——教师继续编辑该文档，学生实时看到，无"重新发布"语义；
   要收答案就把 `answerRevealAt` 设成过去时间。后悔可「撤销发布」（清 ACL + kind 回 normal）。
   `t_release` / `t_material` / `t_material_version` **三表整体退场，不留归档表**。
6. **考核包袱全量清理**（12-19 裁决）：项目实际从未使用过考核，此前的考核设计
   （版本快照、发布物、拆题、race 发题/揭晓、步骤锁/填写/报告、判分成绩、考核方式）
   全部退役——**不保留休眠表、不做新旧并存双读**。
   quiz-* 围栏语法与题卡渲染保留（§4）；未来若做学生手机答题，基于 handout 文档
   **重新设计**，不复活旧表。
7. **发布对话框最小化**（12-19 裁决）：只选教学班（可多选，ACL 多行；多班一次发布
   是本模型白赚的简化）+ 可选揭晓时间。
8. **CodeBuddy 在途线停掉**：12-07 交接的「考核型下发与作答链」实施作废，
   已落库部分（`t_answer_draft` 等）随清理刀一并拆除。
9. **自动开号挪挂点**：`createRelease` afterCommit 的自动开号随发布链退役，
   开号能力保留，挂钩点迁到行政班名单导入/教学班绑定时机。

### 删除线清单（全量考核包袱，2026-12-19 盘点）

**表**（迁移核验后 DROP；DROP 前 mysqldump 一次性留档）：

- 讲义链：`t_material`、`t_material_version`、`t_release`
- 拆题/投影：`t_question`、`t_projection_cache`、`t_release_fingerprint`、`t_release_visit`
- race 课堂：`t_class_session`、`t_question_open`、`t_answer_record`、`t_answer_attempt`
- 实验/判分链（M3/M4）：`t_step_record`、`t_payload_fence`、`t_fill_record`、
  `t_report`、`t_grade_weight`
- 考核方式（ADR-25）：`t_assessment_type`、`t_assessment_method`
- 考核下发（12-07 链）：`t_answer_draft`、`t_knowledge_point`、`t_question_kp`

**服务端模块**（`wenshu-module-teaching`）：

- controller：`assessment`、`question`、`race`（含 `RaceH5Controller`）、`release`、
  `material`、`score`、`portal`（H5 门户）
- service：`assessment`、`lab`、`material`、`question`、`race`、`release`、`score`、
  `session`；`reading` 收敛改造（读链转云文档；`StudentAccountService` 开号能力保留、
  挂钩点搬家）
- `preview` / `export` 拆时确认：若挂在 release/成绩链上一并拆

**前端**：

- admin（`wenshu-ui-admin` views/teaching）：`assessment`、`question`、`release`、
  `score`、`material` 页面及对应菜单 SQL
- 学生 H5：发题/作答/排行榜页面退役；讲义查阅收敛到云文档链
- 文览 desktop：`quizConsole` / `quizSlot` / `quizConsoleOrder` / `assessmentBridge`
  （发题/考核面）退役；`publishDialog` 改造为「选班 + 揭晓时间」
- 文映：deck-overlay 发题浮层退役；题卡渲染保留

**保留**：行政班 `t_admin_class` + `t_admin_class_student`、教学班 `t_class` +
`t_class_admin_class`（教学班名单 = 绑定行政班名单的并集视图，`RosterService` 物化）、
课程 `t_course`、课表自动化 `t_class_schedule` + `t_term_anchor`（ADR-24 与考核无关，
不动）、用户/角色、`t_document`。

## 4. 字段契约

讲义 = `t_document` 一行 + 新增元数据：

| 字段             | 值                   | 说明                                                            |
| ---------------- | -------------------- | --------------------------------------------------------------- |
| `kind`           | `normal` / `handout` | 新增；`handout` = 教学讲义                                      |
| `acl`            | 教学班 id 列表       | 新表 `t_document_acl(document_id, class_id)`；唯一主体 = 教学班 |
| `answerRevealAt` | ISO 时间，可空       | 新增；到点前服务端删答案；空 = 对学生永不揭晓；教师恒可见       |

- **撤销发布** = 清 ACL + `kind` 回 `normal`；撤回/下线一个班 = 删对应 ACL 行。
- **课程归属不落库**：按课程分组靠 ACL → `t_class.course_id` 联表推导（零 schema 改动）；
  查询真成为瓶颈再考虑 `course_id` 冗余。
- 入口捷径（旧 `entry_token` 扫码）自然消亡：ACL 即门，扫码/点链接 = 按 doc id
  直接开文档，服务端查 ACL 放行。

### 下发时序（服务端）

1. 判角色：
   - 教师（owner）= 全文，随时可写；
   - 学生 = 只读，且该文档在其教学班 `acl` 中才可见。
2. 学生读时判时钟（**服务端时间**，不认客户端）：`now >= answerRevealAt` → 发全文；
   否则删 `answer` / `explain` 键、题面/选项/分值保留，前端显示"未揭晓"。
3. 学生端写：服务端拒绝保存（UI 只读 + 服务端拒写，两层）。

### 删答案规则

只删 `quiz` 题卡里的 `answer`、`explain` 两个键，题面结构不动。
对应现有 `TEACHING-SPEC` 的"秘密边界"（`answer`/`explain` 两键）；`md2slides` 的
题卡渲染与 quiz 围栏语法保留。

### 题卡/围栏不删

`quiz-*` 围栏语法、`md2slides` 题卡渲染保留——删除的是服务端判分/发布物机制，
不是 md 里的题目与前端渲染能力（未来手机答题重设计时复用同一个题卡）。

## 5. 授权模型与过渡

### 现有班级模型（已核实）

- 行政班：`t_admin_class`，成员在 `t_admin_class_student`（`user_id` 回写）。
- 教学班：`t_class`，绑定表 `t_class_admin_class` 把多个行政班并进来；
  教学班名单是行政班名单的并集视图（`ClazzStudentDO` 是 `RosterService` 物化载体）。
- 学生查自己：`userId` → 所属教学班 `classIds` → 按 `classIds` 查对象。

### ACL 授权

- ACL **唯一主体 = 教学班**；行政班不进 ACL，只作为教学班成员来源。
- 学生可见文档 = `userId` 所属教学班 `classIds` ∩ `t_document_acl`。
- 现有 `t_document` 只有 `owner_user_id` 隔离，需扩展 `kind` / `answer_reveal_at`
  两字段 + `t_document_acl` 一张表。

### 存量过渡（12-19 裁决：一次性迁移，无双读并存）

考核从未实际使用，不存在进行中作业/考试，无需保留任何旧链：

1. `mysqldump` 留档删除线清单各表（一次性保险，非长期归档）；
2. 迁移脚本：`t_material` 当前版本 `content` → `t_document(kind=handout, owner=授课教师)`；
   该 material 各 `release.class_id`（去重）→ `t_document_acl`；
3. `answerRevealAt` 映射：`revealed` → `COALESCE(revealed_at, close_at, publish_time)`；
   `sealed` → `publish_time`（资料类=已揭晓态）：考核从未实际使用，全部发布物均为资料类，
   答案本就对学生公开，故统一按已揭晓时间落值，学生可见全文；`NULL`（永不揭晓）保留给
   将来真正需要「延迟揭晓答案」的场景手工设置；
4. 学生端"我的讲义"切换为按所属教学班 `classIds` ∩ ACL 查 handout 文档；
5. 迁移核验（3 班 17 份讲义逐一可开、答案可见性抽查）后 DROP 各表。

## 6. 未决项裁决记录（2026-12-19）

| 项                      | 裁决                                                                                                                              |
| ----------------------- | --------------------------------------------------------------------------------------------------------------------------------- |
| 1 发布产物形态          | 就地升级，三表整体退场不留归档                                                                                                    |
| 2 学生在用什么          | 项目从未实际使用考核，只查阅讲义，无历史包袱                                                                                      |
| 3 过渡方案              | 一次性迁移，不并存、不留休眠表                                                                                                    |
| 4 教师发布后编辑哪篇    | 就地升级后无副本，教师直接编辑 handout 本身                                                                                       |
| 5 `answerRevealAt` 映射 | revealed → `COALESCE(revealed_at, close_at, publish_time)`；sealed → `publish_time`（资料类=已揭晓态；NULL 留给将来延迟揭晓场景） |

用户原话锚点：「我实际上都想将无用的考核包袱给清掉了，之前的考核设计很混乱」。

## 7. 已发生改动（2026-12-18，与新模型的关系）

- 修复线上 app：`wenshu-ui-web` 的 `EditorView.vue` iframe 地址按 hostname 兜底
  `/editor/`（已部署）。
- web 端放行教育 tab：`sideBar/index.vue` 对 browserHost 放行 `teaching`（仅教育账号）；
  教学查询白名单在 `EditorView.vue`（GET 只读）。
- **新模型落地后**：查询白名单可收敛（讲义=云文档走同一条文档读写链）；
  `auth` op 的 `tenantId` 数值修正保留。

## 8. 后续实施

1. **DDL**：`t_document` 加 `kind` / `answer_reveal_at`；新表 `t_document_acl`。
2. **DocumentService 按 ACL 授权**：教师 owner 读写；学生按教学班只读；
   学生读取下发前按服务端时钟裁 `answer`/`explain`。
3. **发布 = 就地升级**：文览 `publishDialog` 改造（选班多选 + 可选揭晓时间）；
   admin 侧发布入口同步收敛。
4. **清理刀**：按 §3 删除线清单拆表/模块/页面；通知 CodeBuddy 停线；
   `preview`/`export` 拆时确认归属。
5. **迁移刀**：dump 留档 → 迁移脚本 → 核验 → DROP。
6. **学生端**：教学 tab 查 handout 走云文档链；`answerRevealAt` 状态显示（未揭晓提示）。
7. **自动开号**挂钩点迁至行政班名单导入/教学班绑定。
8. **后置（重新设计，非复活）**：WebSocket 学生手机答题，基于 handout 文档 +
   现存题卡渲染重新设计。
