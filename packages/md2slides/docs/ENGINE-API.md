# 文枢 ↔ 文映投影引擎 接口契约（ENGINE-API）

> 定位：`ARCHITECTURE.md` §4.2「接口契约（占位）」的落盘版——wenshu（Java 编排）
> 与投影服务（md2slides 的 `host/projection-service`，Node + 无头 Chromium）之间的**内部 HTTP 契约**。
> 本文档随实现由文览仓维护（`wenlan/packages/md2slides/docs/ENGINE-API.md`，ADR-29）；文枢只依赖本文描述的接口。
> 只约束边界与字段语义：谁编排、谁持久化、秘密流向（总纲既定）；实现期对字段名的
> 微调**以代码为准**，本文随之修订。
>
> 状态：v0.1 设计稿（2026-11-08，M2a 开工拍板）。姊妹篇：`TEACHING-SPEC.md`
> （指令语法权威）、`QUESTION-BANK.md`（拆题入库）、生态根 `ARCHITECTURE.md`（ADR-5/6）。

## 1. 边界（总纲 §4.2 的契约化重述）

| 约束 | 内容 |
| --- | --- |
| 编排与持久化 | wenshu 独占：鉴权、租户、版本/发布物/题库/缓存/成绩。引擎**不碰库** |
| 引擎无状态 | 请求间零记忆；输入 md 处理完即丢**不落盘**；日志不打 md 正文（只打长度与摘要哈希） |
| 网络位置 | 只听内网地址，仅 wenshu 可达；不带 TLS（内网明文，靠网络隔离） |
| 租户盲 | 引擎不感知租户：版本 id 全局唯一，鉴权与租户校验在 wenshu 完成后才发起调用 |
| 秘密流向 | 引擎会收到教师版原文（含载荷）——这是唯一例外通道；出口断言在 wenshu（下发学生产物前扫载荷指纹，命中即拒发并告警） |
| 缓存 | 归 wenshu：键 = 讲义版本 × 投影 × 引擎版本（`GET /v1/version`）；发布成功后 wenshu 预热教师、学生两投影 |

## 2. 通用约定

- 传输：HTTP + JSON（UTF-8）；`Content-Type: application/json`；PPTX 走二进制响应（`application/vnd.openxmlformats-officedocument.presentationml.presentation`）。
- 鉴权：wenshu↔引擎走内网共享密钥（`Authorization: Bearer <ENGINE_TOKEN>`，env 配置；防内网误入，非租户鉴权）。
- 错误结构（一律 200/4xx/5xx + JSON 体）：

```json
{ "code": "ENGINE_PARSE_FAILED", "message": "人话错误信息", "detail": {} }
```

- 错误码约定：`ENGINE_*`（引擎内部错）/ `CONTRACT_*`（契约违反，如缺参数）；发布校验的「内容问题」**不是错误**——parse 正常返回，`problems` 数组承载（problem 即拒发的判断在 wenshu）。
- 幂等：全部接口幂等（同请求同结果，引擎无状态天然满足）；wenshu 侧重试安全。

## 3. 接口一：解析（发布校验 + 拆题的数据源）

`POST /v1/parse`——发布链第一步：wenshu 上传讲义后调它拿结构化结果，做 fm 校验、课程内查重、diff 对齐拆题（QUESTION-BANK §4）。Java 端零 md 解析（ADR-6）。

**请求**

```json
{ "md": "全量原文（含 frontmatter）" }
```

**响应**（`quizzes/steps/fills/fences/marks/problems/warnings` = teaching-fences
`scan()` 的结构，行号 1 基；`fm` 为解析出的 front-matter 对象，教学字段 course/chapter
由 wenshu 校验——引擎只透传不解释）：

```json
{
  "fm": { "title": "…", "course": "BD101", "chapter": "3" },
  "marks":  [ { "verb": "quiz", "params": {}, "line": 7, "raw": "…" } ],
  "fences": [ { "verb": "check-code", "params": {}, "body": "…", "lineStart": 21, "lineEnd": 23 } ],
  "quizzes": [ { "id": "q1", "type": "single", "answer": 1, "point": 5,
                 "limit": 30, "shuffle": "yes", "stem": "…",
                 "options": [ { "text": "…", "letter": "A" } ], "line": 7,
                 "source": "comment", "lineStart": null, "lineEnd": null } ],
  "steps":  [ { "id": "s1", "name": "…", "point": 7, "line": 13, "asserts": [ … ] } ],
  "fills":  [ { "id": "r1", "min": 30, "max": null, "line": 40, "contentLines": [ … ] } ],
  "problems": [ { "code": "QUIZ_NO_ANSWER", "line": 5, "message": "…", "verb": "quiz" } ],
  "warnings": [ { "code": "SHUFFLE_POSITION_DEPENDENT", "line": 1, "message": "…" } ]
}
```

- `problems` 非空 → 发布拒绝（SPEC §六）；`warnings` 显示给教师但不拒发。
- 拆题取数：`quizzes[]` 即 `t_question` 的快照来源（stem/options/answer/type/point/shuffle + 行号供追溯）。
- 题目双轨（2026-11-10）：`source = "comment" | "fence"`。围栏题的 `[lineStart,lineEnd)` 是 1 基半开区间、**含闭合行**，可直接按行整块替换；注释题为 `null`。`fences[]` 只装**载荷围栏**，题面围栏不进（否则会被当成秘密整块删）。字段为新增，Java 端按未知字段忽略即可。

## 4. 接口二：渲染（放映 / 查阅 / PPTX）

`POST /v1/render`——按投影名出产物。投影名枚举（v1）：

| 投影 | 产物 | 用途 |
| --- | --- | --- |
| `teacher-deck` | `{ html, css }` | 教师放映页（不含答案与载荷：quiz 标记被消费、载荷围栏 hide） |
| `student-deck` | `{ html, css }` | 学生查阅页（课堂题=插槽占位，按本班发题状态由 wenshu 填充） |
| `teacher-pptx` | PPTX 二进制 | 离线兜底：答案与载荷进该页备注（文件名标注由 wenshu 出） |
| `student-pptx` | PPTX 二进制 | 学生版（发布物开关，默认关；按导出时刻插槽状态） |

> 现状（2026-12）：wenshu 只消费 `teacher-deck`（后台放映预览）与 `student-deck`
> （学生查阅页，课堂题恒占位）。课堂实时填充（M2b ws）已随考核链退役，`slotStates`
> 与 pptx 系投影目前没有调用方，接口保留。

**请求**

```json
{
  "versionId": "mv-9f3a（全局唯一，仅日志追踪用）",
  "projection": "teacher-deck",
  "md": "教师版原文",
  "options": {
    "theme": "lecture（缺省=文档 fm.theme）",
    "slotStates": "student 系投影可选：{ questionKey: open|closed|revealed|voided }——插槽按状态静态出片"
  }
}
```

**响应**：deck 族 `{ "html": "…", "css": "…" }`（放映页经 wenshu 下发；页码 = 物理分页序，一版讲义只分一次页——引擎内部保证两投影页码一致）；pptx 族 = 二进制流（`X-Engine-Slide-Count` 头带页数）。

- `slotStates` 缺省时课堂题一律恒占位（M2a 查阅页语义）；M2b 的实时填充走 wenshu 的 ws 推送（运行时替换 DOM 内插槽内容），**不重调渲染**。
- PPTX 备注赋值（教师版答案进备注）随 M2a 落地引擎侧；本契约只锁「教师版含备注、学生版不含答案与载荷」的产物语义。

## 5. 接口三：派生（学生版 md）

`POST /v1/derive`——实验课与作业/考试的学生副本来源。按解析所得**行区间删除**，不做字符串匹配（SPEC §七）。
讲义现已直发原文，本接口暂无调用方，保留为引擎能力。

**请求**

```json
{
  "versionId": "mv-…",
  "variant": "reading | assignable",
  "md": "教师版原文"
}
```

- `variant=reading`（资料查阅学生查阅用 md）：载荷围栏整块删，课堂题整题换 `<!--quiz-slot id=…-->`，step/fill/check-file 标记保留。
- `variant=assignable`（作业/测试/考试副本）：载荷围栏整块删，quiz 标记**改写为无 answer 版**（`<!--quiz id=… type=… point=…-->`，题目卡锚点，答案不离开 wenshu），step/check-file/fill 保留。
- 题目双轨：```` ```quiz ```` 题面围栏在 `reading` 下按 `[lineStart,lineEnd)` 整块换插槽；在 `assignable` 下**只改开栏 info-string**（去 answer、留 id/type/point），块体（题面）与闭合行原样保留，学生版仍能渲染成题目卡。
- 机房实训**不调本接口**（学生版 = 教师版原文零派生，断网可判）。

**响应**

```json
{ "md": "学生版全文", "removed": [ { "verb": "check-code", "lineStart": 21, "lineEnd": 23 } ] }
```

`removed` 供 wenshu 的出口断言交叉验证（派生报告 vs 载荷指纹扫描，不一致即告警）。

## 6. 运维约定

- `GET /v1/health` → `{ "ok": true, "engineVersion": "1.x.x", "capabilities": ["parse","render","derive"] }`——wenshu 周期探活；**不可用按事故处理，不降级**：调用一律抛 `ENGINE_UNAVAILABLE`，不静默放行（新发布/预览/导出报错）。已经下发到浏览器的放映页是静态产物，进行中的课堂不受影响。
- `GET /v1/version` → `{ "engineVersion": "…", "contract": "1" }`——缓存键组成部分；引擎升级自动换键。
- 启动顺序无约束（wenshu 先起即可，引擎起前调用按连接失败重试）。
- 超时建议：parse 10s；render-deck 60s（含无头 Chromium 物理分页，首渲耗时 M2a 实测后校准）；pptx 120s；derive 10s。
- 并发限流在 wenshu 侧（引擎按请求处理，不做排队）。

## 7. 未定项（M2a 实现期校准）

- ~~`slotStates` 的插槽 DOM 替换协议（M2b ws 推送时 wenshu 与 deck 前端之间）~~——随考核链退役，不再需要。
- PPTX 二进制的流式 vs 临时文件（1.4G env 同机部署时内存充裕，倾向流式）。
- parse 对超长讲义（>1MB md）是否分片——按 monorepo demo 体积判断不会到，先不做。

## 8. 实现期校准（v0.1.1，M2a 第一刀，2026-11-08）

以下为 `engine/` 薄壳与 `wenshu-module-teaching` 落地后回写的**代码侧事实**，
不改动上文任何已拍板字段；实现 `engine/README.md`、`scripts/m2a-smoke.sh`。

| # | 事项 | 代码事实 |
|---|---|---|
| 1 | `fm` 来源 | `core/teaching-fences` 的 `scan()` **只返回教学结构**（marks/fences/quizzes/steps/fills/problems/warnings），不返回 `fm`。§3 响应里的 `fm` 由薄壳用 `core/parse/frontMatter.js` 的 `frontMatterPairs(md)` 拼上；教学字段 `course`/`chapter` 原样透传，引擎不解释 |
| 2 | `chapter` 类型 | `frontMatterPairs` 把纯数字标量转成 number（`chapter: "3"` → `3`）。§3 示例写的是字符串，wenshu 侧一律 `String` 解释，不按 JSON 字符串硬比 |
| 3 | `options.requireIds` | §3 请求体 `{md}` 之外支持可选 `options.requireIds`（缺省 `true`）：发布链走发布态，`quiz/step/fill` 缺 id 报 `ID_MISSING`（SPEC §一.3）；纯抢答讲义传 `false` 沿用自动编号。字段可选，不改变既有调用 |
| 4 | 当前能力 | `GET /v1/health` 的 `capabilities` 如实只报 `["parse"]`；`render`/`derive` 随后续切期接入，wenshu 据此降级。`parse` 端点一律 200 承载 problems，拒发判断在 wenshu |
| 5 | 鉴权范围 | §2 的 Bearer 共享密钥对**所有**端点生效（含 `health`/`version`），统一防内网误入 |
| 6 | 发布链落点 | wenshu 在 `ReleaseServiceImpl#createRelease` 串起：取版本正文 → `/v1/parse` → problems 拒发 → fm 校验（course 存在且与讲义同课程、chapter 格式）→ 课程内查重（全等复用/不同拒）→ diff 对齐拆题 → 发布物入库；同一事务，引擎不可用明确报错（错误码 1_050_006_000） |
| 7 | 幂等 | 同一讲义版本重复发布：题目数不变、内容版本不无谓 +1（`m2a-smoke.sh` 第 7 步硬验收） |

**未变更**：边界（引擎不碰库/无状态/租户盲/只听内网）、秘密流向、缓存键、
错误结构、超时建议、§7 未定项全部仍按上文执行。

### 8.1 v0.1.2（M2a 第 2 刀，2026-11-08）

| # | 事项 | 代码事实 |
|---|---|---|
| 8 | `POST /v1/render` | 已实现 `teacher-deck`。复用 `md2slides/e2e/runner.js` 的 `buildPage / injectRuntime / settleDeck`；`health.capabilities` 如实报 `["parse","render"]`，`student-deck / pptx` 未实现时返回 `ENGINE_PROJECTION_UNSUPPORTED` |
| 9 | 不落盘 | `buildPage({writeFile:false})` 产出页面 HTML，经 puppeteer 请求拦截喂给同源虚拟 URL；md 原文与产物都不写磁盘。KaTeX 字体仍走 `e2e/serve.js` 的 HTTP（XHR 到 `file://` 会被 Chrome 拒，量出的高度会错） |
| 10 | 答案剥除 | `transformDeck` 通用钩子由宿主注入教学规则：删掉 `data-md2s-quiz-meta` 里的 `answer`，保留 `id`/`limit`。载荷围栏的删除是 M1.5 的通用 `fencePolicy`，compose 产物天然不含。§4「teacher-deck 不含答案与载荷」由此落地 |
| 11 | 响应扩展字段 | 除 §4 的 `{html, css}` 外，另带 `slideCount / slideWidth / slideHeight / theme / themeWarning / quizCount / renderMs`，供 wenshu 组页面、缓存元数据与首渲耗时基线；§4 已拍板字段不变 |
| 12 | 运行形态 | 引擎与 wenshu 同机：`MD2SLIDES_ROOT` 指向 md2slides 工作树（已并入 wenlan 仓 `packages/md2slides`；`e2e/` 不在 npm 包 `files` 白名单内）；Chrome 与静态服务懒加载且常驻，每次 render 只开新 page |
| 13 | 缓存 | 归 wenshu：文件系统存产物 + `t_projection_cache` 记元数据，键 = 讲义版本 × 投影 × 引擎版本；版本不可变天然不串版，引擎升级自动换键。PPTX 按需生成不缓存（§5.2 不留存） |
| 14 | 首渲基线 | 本机 12 题 / 14 页 / lecture：进程级冷启动 3220ms、Chrome 已热首渲 571ms、改版重渲 435ms、缓存命中 0ms（`engine/README.md`、`scripts/m2a-preview-smoke.sh`） |

**未变更**：边界、秘密流向、缓存键定义、错误结构、超时建议、§7 未定项。

### 8.2 v0.1.3（M2a 第 3 刀，2026-11-08）

| # | 事项 | 代码事实 |
|---|---|---|
| 15 | `student-deck` 已实现 | `POST /v1/render` 现支持 `teacher-deck` / `student-deck`；`health.projections` 如实报这两个，`capabilities` 仍是能力维度 `["parse","render"]`。`derive / pptx` 仍返回 `ENGINE_PROJECTION_UNSUPPORTED` |
| 16 | 恒占位落地方式 | quiz 在 DOM 里是「题干 `p[data-md2s-quiz]` + 选项 `ul[data-md2s-quiz-options=qid]`」两个兄弟节点，答案在题干的 `data-md2s-quiz-meta` 里。宿主钩子 `replaceQuizzesWithSlots` 把三者整块清掉，换成 `<div data-slot="<questionKey>" data-slot-state="placeholder">课堂题</div>`，同时在 `deck.css` 追加插槽样式。**服务端派生，不是前端隐藏** |
| 17 | 页码一致性 | 插槽按「题干 1 行 + 选项 N 行」锁 `min-height = calc(var(--fs-body,42px) * 1.55 * (N+1))`；两投影共用同一 `buildPage → injectRuntime → settleDeck` 管线，单测硬断言 `slideCount` 相同（本机 12 题均 14 页）。M2b 按班填充时替换插槽内容、不改版面（SPEC §七） |
| 18 | 响应扩展字段 | 除 §4 的 `{html, css}` 外，第 2 刀字段继续有效，新增 `projection` 与 `slotCount`（teacher-deck 为 0）；`quizCount` 在 student-deck 为 0。§4 已拍板字段不变 |
| 19 | `slotStates` | 契约 §4 的 `options.slotStates` 已透传到 `renderDeck` 但 M2a 未消费：课堂题一律恒占位。M2b 的按班填充走 wenshu ws 推运行时替换，不重调渲染（与 §4 一致） |
| 20 | 出口断言在 wenshu | 发布时对 `parse.fences[]` 中 `check-code / match-output / sql-result` 的 `body` 取归一化正文（去空白/反转义/小写）与 SHA-256 短摘要（24 hex）存 `t_release_fingerprint`；下发学生产物前扫**原始 HTML** 与**去标签纯文本**两个面做子串匹配，命中拒发 + 告警（错误码 1_050_007_007）。存正文而非只存哈希的原因：产物是自由文本、事先不知块边界，无法滑窗算哈希比对；正文与摘要都只在 wenshu DB，受租户隔离，绝不进产物。第 4 刀 PPTX 解 zip 扫 `slide/notes XML` 复用同一个 `assertClean` |
| 21 | 身份链补全 | M1 名单 `user_id` 全空、无学生登录账号 ⇒ ADR-18 断链。第 3 刀新增「按班开通学生账号」：复用 yudao `AdminUserService.createUser` 建 `system_users`（登录名=清洗后的学号，统一初始密码），回填 `t_class_student.user_id`；登录仍走 `/admin-api/system/auth/login`（member 模块已裁剪，`/app-api` 的 userType 不兼容） |
| 22 | 查阅端点 | `GET /admin-api/teaching/reading/h5`（@PermitAll + @TenantIgnore，扫码前可开，不查业务数据）与 `GET /admin-api/teaching/reading/deck`（框架默认要求登录 + Service 内按班名单校验 + 出口断言 + 访问留痕）。入口 token 只做扫码捷径，`revoke_status=1` 即失效；撤回改「置状态」而非删除，保留发布物与留痕可追溯 |

**未变更**：边界（引擎不碰库/无状态/租户盲/只听内网）、秘密流向、缓存键、
错误结构、超时建议、§7 未定项中除「出口断言指纹算法 / 缓存介质 / t_release DDL」
三项（均已按建议方向落地，见 §8.1 #13 与本表 #20）外的其余条目。

### 8.3 v0.1.4（M2a 第 4 刀，2026-11-08）

| # | 事项 | 代码事实 |
|---|---|---|
| 23 | `POST /v1/derive` 已实现 | `reading` 把 quiz 整题换 `<!--quiz-slot id=…-->`（注释族按 `quizBlockEnd` 复算边界、围栏族按 `[lineStart,lineEnd)` 整块换）；`assignable` 注释族改写标记行、围栏族只改开栏 info-string，两者都留 `id/type/point`、去 `answer`。两变体都按 `scan()` 的 `[lineStart,lineEnd)` 整块删载荷围栏（**含闭合行**），返回 `removed[]`。题后普通正文不误删。机房实训不调本接口 |
| 24 | 双 PPTX 路线 | 选**图片型**（逐页真屏栅格 → `pptxgenjs@4` 铺满），零 Python、与放映像素一致；`pptxgenjs` 从 `MD2SLIDES_ROOT/node_modules` 深路径 require。`teacher-pptx` / `student-pptx` 复用 `withDeckPage` 的 `buildPage → injectRuntime → settleDeck` 同一管线，不复制分页代码，二进制直接在内存写 HTTP 响应（不落盘、不缓存） |
| 25 | 教师版备注 | 从**原始 md** 的 `scan()` 取 `quizzes[].answer` 与 `fences[].body`（teacher 钩子已剥 answer、`fencePolicy` 已在 token 流删载荷，不能从变换后 DOM 取），按 `data-src-*` / `data-md2s-quiz` 映射到物理页，`slide.addNotes()` 写入所在页。学生版一律不写 |
| 26 | 页码一致性修正 | 第 3 刀在 jsdom 里按行数估 `min-height`，紧凑讲义上 teacher/student 会差 1 页（实测 4/3）。改为**两投影按同一份教师版 DOM 分页**，收敛完成后在真浏览器里按 `getBoundingClientRect()` 实测高度换占位，几何不再分叉；修正后两投影与双 PPTX 均 4 页、真讲义均 14 页 |
| 27 | pptx 族响应 | `Content-Type: application/vnd.openxmlformats-officedocument.presentationml.presentation`，`X-Engine-Slide-Count / X-Engine-Notes-Count / X-Engine-Render-Ms` 响应头，`Cache-Control: no-store`。Java 侧 `EngineClient.renderPptx` 走 `response.bodyBytes()`，不能按 String 接 |
| 28 | 出口断言 PPTX 面 | `PptxPayloadScanner` 用 `ZipInputStream` 取包内全部 `.xml/.rels` 文本拼成字符串，喂给第 3 刀的 `PayloadFingerprintService.assertClean` —— **断言器零改动**。学生版导出前另扫一次 `student-deck` HTML（文本面）。`removed[]` 与载荷指纹集按 verb + 行号交叉验证，不一致即告警。**诚实边界**：图片型幻灯片正文是位图，XML 里没有文字，扫描覆盖的是 `notesSlides / slides / docProps` 等 XML 面（拦「误带教师备注」）；正文秘密靠服务端派生保证。pptxgenjs 4 即使不写备注也会生成空 `notesSlide` 骨架，判据是「里面没有秘密」而非「没有该文件」 |
| 29 | `GET /v1/player` | `kit/player.js` 是 CommonJS，经 `e2e/bundle.js` 的 `bundleScript` 收成自执行脚本（含 `navKey` 立法），随 `PLAYER_CSS` 一起交 wenshu 内联下发；引擎不对外暴露。不引 `dist/deck-full.js`（那是 marktext 形态整条渲染管线 bundle，会重跑 compose） |
| 30 | 放映页 | `GET /admin-api/teaching/preview/presentation?materialVersionId=` 返回独立 HTML（一页一屏、← →/Space 翻页、F 全屏、页码条），经真浏览器 e2e 验证 `window.wenshuPlayer` 翻页与 HUD 跟随。**不含发题按钮**（M2b）。与预览竖排页骨架不同，故不复用预览缓存；仍走同一物理分页 |
| 31 | 不留存 | 两张 PPTX 都按需生成、不进 `t_projection_cache`、不写磁盘；文件名由 wenshu 标注「教师版-含答案勿外传」。学生版导出受 `wenshu.reading.student-pptx-enabled` 开关控制，默认关（local 配置为验收打开） |

**未变更**：边界（引擎不碰库/无状态/租户盲/只听内网）、秘密流向、缓存键、错误结构、超时建议（pptx 120s / derive 10s 按 §6 落地）、`slotStates` 仍留 M2b。

### 8.4 v0.1.5（图表 matplotlib，2026-11-08）

| # | 事项 | 代码事实 |
|---|---|---|
| 32 | ` ```matplotlib ` 围栏出图 | md2slides `core/render/diagramHost` 的类型表增 `matplotlib`；出图在宿主 `host/thin/matplotlib.js`（spawn Python）。它和其他图表一样走**分页前的预通行**：先把围栏换成带真实尺寸的 `<img>`，再量高度分页——晚一步就是 0 尺寸块，页必错 |
| 33 | 部署依赖 | 需要**带 matplotlib 的 Python**。探测顺序：`PYTHON_PATH` > `CONDA_PREFIX` > 常见安装路径（`*:\ProgramData\anaconda3`、`*:\anaconda3`、`~/anaconda3` 等）> PATH；结果缓存。首次 `import matplotlib` 会建字体缓存（秒级），属正常 |
| 34 | 失败口径 | 找不到解释器 / 执行抛错 / 代码没画图 → **硬失败**（HTTP 500 `ENGINE_RENDER_FAILED`，消息点名原因与 `PYTHON_PATH`）。不退化成代码块——「预览什么样导出就什么样」不允许两种产物 |
| 35 | 安全边界 | 执行的是**讲义作者写的 Python**（与可执行代码块同一口径，教师文档视为可信）。服务端部署应隔离解释器与资源（超时 60s、输出 64MB 上限已在渲染器里钉死）；matplotlib 产物是位图，不参与出口断言（断言扫的是载荷文本） |
| 36 | 实测基线 | 3 页单图：teacher-deck 4242ms（Chrome 冷启 + Python 首启）、student-deck 1500ms（热）；wenshu 全链路（12 题 + 1 图）15 页 1845ms、缓存命中 0ms。两投影页数一致 |

**未变更**：`capabilities` 仍是 `["parse","render","derive"]`（图表是 render 的内部能力，不是新端点）；边界、秘密流向、错误结构、缓存键均不变。

### 8.5 归属变更（ADR-29，2026-12-11）

| # | 事项 | 代码事实 |
|---|---|---|
| 37 | 实现位置 | 实现从 `wenshu-server/engine/` 迁入 md2slides 包内 `host/projection-service/`，与它调用的 `core/`、`kit/`、`e2e/` 同包。端点、字段、错误码、环境变量名（`ENGINE_HOST` / `ENGINE_PORT` / `ENGINE_TOKEN` / `ENGINE_MAX_BODY_BYTES`）全部不变 |
| 38 | 运行形态（取代 #12） | 不再需要 `MD2SLIDES_ROOT` 指向工作树：md2slides 根目录由 `host/projection-service/src/config.js` 按自身位置推出。文枢仓不含本服务的代码，也不需要文览源码检出；按 `wenshu.engine.base-url` 调用 |
| 39 | 启动与测试 | 在 `wenlan/packages/md2slides` 下 `npm run start:projection`、`npm run test:projection`（23 用例）。迁移前后新旧实现逐接口对比：解析、派生、两种放映产物、PPTX 的页数与大小全部一致 |
