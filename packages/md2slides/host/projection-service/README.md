# md2slides 投影服务（projection-service）

> 状态：已实现
> `parse / derive / render(teacher-deck, student-deck, teacher-pptx, student-pptx) / player`；
> `GET /v1/health` 的 `capabilities` 报能力维度 `["parse","render","derive"]`、
> `projections` 报四种投影，调用方据此降级。
>
> 契约：[`../../docs/ENGINE-API.md`](../../docs/ENGINE-API.md)（§8 起为实现期校准）。
> 总纲：生态根 `ARCHITECTURE.md` §4.2、ADR-29。

## 定位

文枢（Java 单体）是编排者：鉴权、租户、文档/版本/发布物/题库/缓存/成绩全归它，
Java 端零 md 解析。本服务是文映对外的 HTTP 接口，只做 md 解析、派生、渲染与导出：
**无状态、不碰库、不感知租户、只听内网、不带 TLS**（靠网络隔离）。
请求体含教师版原文（含判分秘密），只在内存里过一遍，处理完即丢：
不落盘、日志只记长度与 sha256 前 8 位。

服务与文映同在 md2slides 包内（`host/projection-service/`），直接使用同包的
`core/`、`kit/`、`e2e/` 共享管线与依赖。文映更新时服务一起发布；调用方只需要
服务地址，不需要文映的源码或 npm 包（ADR-29）。

## 跑起来

```bash
cd wenlan/packages/md2slides   # 依赖由 wenlan 仓根的 pnpm install 提供
ENGINE_TOKEN=dev npm run start:projection
npm run test:projection             # node --test，23 用例（render/pptx 用例会起真 Chrome）
```

| 变量 | 默认 | 说明 |
| --- | --- | --- |
| `ENGINE_HOST` | `127.0.0.1` | 只听内网地址 |
| `ENGINE_PORT` | `49090` | 与文枢的 48080 错开 |
| `ENGINE_TOKEN` | `wenshu-engine-local-token` | 内网共享密钥，文枢侧必须一致 |
| `ENGINE_MAX_BODY_BYTES` | `2097152` | 与文枢 `MaterialSaveReqVO.content` 的 2MB 上限对齐 |
| `ENGINE_WEB_HOST` | `127.0.0.1` | 页面资源服务监听地址（公网暴露时交给 nginx 反代） |
| `ENGINE_WEB_PORT` | `49091` | 页面资源服务端口，与投影接口分开 |
| `WENLAN_WEB_DIST` | `packages/web/dist` | 浏览器版文览的构建产物；缺 `index.html` 时该监听器不启动 |
| `WENLAN_DECK_ASSETS` | `packages/desktop/resources/md2slides` | 放映器 deck 资产 |

```bash
curl -H "Authorization: Bearer dev" http://127.0.0.1:49090/v1/health
```

## 页面资源服务（W3a，ADR-29 ④）

同一个进程另起一个监听器（默认 `49091`），只提供**浏览器版文览的页面资源**：
`packages/web/dist` 的构建产物 + 放映器 deck 资产（`deck.html`、`/dist/`、`/quiz-deck.js` 等），
外加 deck 导出协议用的 `/x` 取图会话。

- **不带内网密钥**：页面资源是公网可读的，由文枢网页跨源 iframe 嵌入。
- **不暴露投影接口**：`/v1/*` 在这个监听器上一律 404；投影接口仍在只听内网、
  一律校验密钥的 `ENGINE_PORT` 上。
- `/api/*` 404：浏览器版独立打开时才用开发态接口，嵌入文枢网页时文档读写走页面消息。
- 页面内不含文枢登录凭证（ADR-29 ⑤）：文档内容由文枢网页经页面消息传入与取回。

先构建浏览器版再启动：`pnpm --filter wenlan-web build`。

## 端点

| 端点 | 说明 |
| --- | --- |
| `GET /v1/health` | `{ok, engineVersion, capabilities, projections}`；wenshu 周期探活 |
| `GET /v1/version` | `{engineVersion, contract}`；缓存键 = 讲义版本 × 投影 × 引擎版本 |
| `GET /v1/player` | `{script, css}`：kit/player 的浏览器 bundle（115KB）与放映态 CSS，由 wenshu 内联下发 |
| `POST /v1/parse` | 请求 `{md, options?: {requireIds?: boolean}}`（§3）；响应 `{fm, marks, fences, quizzes, steps, fills, problems, warnings}` |
| `POST /v1/derive` | 请求 `{md, variant}`（§5）；响应 `{md, removed[]}`，`variant = reading \| assignable` |
| `POST /v1/render` | deck 族返回 JSON `{html, css, projection, slideCount, …}`；**pptx 族返回二进制 ZIP 流** + `X-Engine-Slide-Count / Notes-Count / Render-Ms` 头 |

所有端点一律校验 `Authorization: Bearer <ENGINE_TOKEN>`，含探活。
错误体统一 `{code, message, detail}`，码前缀 `ENGINE_*` / `CONTRACT_*`；
未实现的投影返回 `ENGINE_PROJECTION_UNSUPPORTED`（HTTP 400）。

## render 的实现要点

**复用，不复制管线**：`withDeckPage()` 是唯一的
`buildPage → injectRuntime → settleDeck` 管线段，deck 族出 HTML、pptx 族逐页截屏
都从这里过。「预览什么样，导出就什么样」的天敌是管线副本，投影服务只是又一个宿主。

1. **不落盘**：`buildPage({writeFile:false})` 拿页面 HTML，用 puppeteer 的
   请求拦截喂给同源虚拟 URL `/__wenshu_deck__.html`；KaTeX 字体仍走
   `e2e/serve.js` 的 HTTP 服务（XHR 到 `file://` 会被 Chrome 拒，量出来的高度会错）。
2. **两投影同一份分页**：teacher 与 student 都按教师版 DOM 分页，收敛完成后
   `postPaginate` 在真浏览器里把 quiz 的「题干 p + 选项 ul + 含 answer 的 meta」
   整块换成 `<div data-slot="<questionKey>" data-slot-state="placeholder">课堂题</div>`，
   插槽高度取 `getBoundingClientRect()` 的实测值。**不是前端隐藏，是服务端派生**。
   第 3 刀曾在 jsdom 里按行数估 `min-height`，紧凑讲义上两投影差 1 页（4/3），
   已根治；现在 deck 与 pptx 四种投影页码严格一致（单测硬断言）。
3. **载荷围栏**：M1.5 的通用 `fencePolicy` 在 token 流删掉
   `check-code / match-output / sql-result`，compose 产物天然不含，两投影共享。
4. **字体就绪**：runner 里 `document.fonts.ready` 那句在 `return` 之后不可达，
   宿主在注入运行时后补等一次，否则中文字体高度全错、物理分页跟着全错。

Chrome 与静态服务在进程内**懒加载并常驻**（`getContext()`），每次 render 只开新
page。`renderMs` 是引擎侧首渲耗时，wenshu 记入 `t_projection_cache.render_ms`。
`options.slotStates` 契约里预留给 M2b 按班填充；M2a 缺省一律恒占位。

## derive（学生版 md）

按 `scan()` 给出的 `[lineStart,lineEnd)` **行区间整块删/换**，不做字符串匹配。

| 变体 | 课堂题（注释族） | 课堂题（```` ```quiz ```` 围栏族） | 载荷围栏 | 用途 |
| --- | --- | --- | --- | --- |
| `reading` | 按 `quizBlockEnd()` 复算边界，整题换 `<!--quiz-slot id=…-->` | 按 `[lineStart,lineEnd)` 整块换插槽（含闭合行） | 整块删 | 资料查阅的学生版 md |
| `assignable` | 标记改写为无 answer 版（留 id/type/point） | **只改开栏 info-string**（去 answer、留 id/type/point），块体与闭合行保留 | 整块删 | 作业/测试/考试副本 |
| 机房实训 | **不调本接口** | 同左 | — | 学生版 = 教师版原文零派生，断网可判 |

`scan()` 的 `quizzes[]` 已带 `source = "comment" | "fence"`；围栏题有确定的
`[lineStart,lineEnd)`（1 基半开、**含闭合行**），直接按行整块编辑。注释族仍由
`quizBlockEnd()` 按「标记 → 题干段 → 选项列表」复算边界，题后普通正文不误删。
`removed[]` 由 wenshu 与载荷指纹集交叉验证；题面围栏不进 `fences[]`，永不出现在
`removed[]` 里（它不是秘密）。

## 双 PPTX

图片型路线：逐页 `ElementHandle.screenshot()` → `pptxgenjs@4` 铺满 →
`pptx.write({outputType:"nodebuffer"})` 直接写 HTTP 响应（不落盘、不缓存）。
**零 Python**（可编辑型要 `python-pptx 1.0.2 + lxml`，不适合纯 Node 服务），
且与放映像素一致 —— 本来就是同一个 page 上的 section。

教师版把答案与载荷写进所在页备注：数据来自对**原始 md** 的 `scan()`
（teacher 钩子已剥 answer、fencePolicy 已删载荷，变换后的 DOM 里取不到），
按 `data-src-*` 行号与 `data-md2s-quiz` 映射到物理页后 `slide.addNotes()`。
学生版不写任何备注。

**诚实边界**：图片型幻灯片正文是位图，XML 里没有文字。wenshu 解 zip 扫 XML
覆盖的是 `notesSlides / slides / docProps` 等文本面（拦「学生版误带教师备注」），
正文秘密靠服务端派生保证。pptxgenjs 4 即使不写备注也会生成空 `notesSlide` 骨架，
判据是「里面没有秘密」而非「没有该文件」。

## 放映器（`GET /v1/player`）

`kit/player.js` 是 CommonJS，不能直接 `<script src>`；`e2e/bundle.js` 的
`bundleScript` 把它连 `core/section`、`kit/steps`、`kit/swipe` 收成自执行脚本
（含 `navKey` 导航立法），脚本与 `PLAYER_CSS` 一起交 wenshu 内联下发。
不引 `host/marktext/dist/deck-full.js` —— 那是 marktext 形态的整条渲染管线
bundle，会重跑 compose 且依赖 `/assets.json` 等路由；wenshu 手里已经是分页
收敛后的 section 序列，只需要一个播放器。

## 验收语料与基线

`fixtures/publish-demo.md` 取自 M1 真讲义（数据可视化 64 人班素材）的前 12 道
课堂题（12 题 / 14 页 / 0 problem）；`fixtures/derive-demo.md` 是紧凑语料
（1 题 + 1 载荷 + 普通代码块 + 题前后正文），专门暴露页码分叉与误删。

`npm run test:projection` **23/23**（2026-12-11）。文枢侧另有冒烟脚本
`wenshu-server/scripts/m2a-smoke.sh`、`m2a-preview-smoke.sh`、`m2a-reading-smoke.sh`、
`m2a-reading-e2e.js`、`m2a-export-e2e.js`，需启动文枢全套服务后运行
（derive 两变体 / 双 PPTX 解 zip / 出口断言拒发 /
放映页真浏览器翻页）。抽查本机首渲：12 题 14 页热渲染约 0.5s，
双 PPTX 逐页栅格 4 页约 2.4s、14 页约 3.5s（不缓存，按需生成）。

## 边界

- 不改 md2slides 业务源码，只 `require` 深路径模块；`e2e/runner.js` 新增的
  `writeFile:false` 与 `transformDeck` 是通用宿主钩子，默认行为不变。
- 引擎不在课堂运行链上：不可用时新发布/预览/导出明确报错，进行中的课堂不受影响。
- 出口断言在 wenshu（下发学生产物前扫载荷指纹），不在引擎；引擎只保证产物里没有秘密。
- PPTX 按需生成不留存（教师版答案在备注里）；deck 缓存归 wenshu，键含引擎版本。
- 引擎版本升级要同步 bump `package.json.version`，旧缓存键会自动失效。

## matplotlib 图表（v1.1.0-m2a.5 起）

` ```matplotlib ` 围栏会被渲染成 PNG：薄宿主 `host/thin/matplotlib.js` spawn 一个**带
matplotlib 的 Python**，stdin 传源码、Agg 后端出图、base64 回传（不落盘）。

- 解释器：`PYTHON_PATH` > `CONDA_PREFIX` > 常见 conda/官方安装路径 > PATH；结果缓存
- 首次 `import matplotlib` 会建字体缓存，秒级；之后单块约 1–2s
- 无解释器 / 执行出错 / 代码没画图 → **渲染硬失败**，不会退化成代码块
- 中文标签需要系统里有 CJK 字体（Microsoft YaHei / SimHei / Noto Sans CJK 等，候选表在渲染器里）

部署检查：

```bash
python -c "import matplotlib; print(matplotlib.__version__)"   # 或 PYTHON_PATH=... 指定的那个
```
