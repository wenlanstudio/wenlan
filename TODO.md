## TODO

- [ ] Bug：导出的PDF中
  - 图表应适应页面宽度，现在GraphViz右侧跃出正文
  - 表格根据页面宽度自动调整

- [ ] 级别调整
  - Tab 缩进
  - shift+Tab 反缩进
- [ ] 优化：文档右下角菜单，行列号和读写锁字数统计放一组，从右往左排列顺序为 读写锁、字数统计、行列号
- [ ] 优化：文档右下角菜单做成类似左上角汉堡菜单效果，默认隐藏，鼠标悬停在右下角时显示菜单；
- [ ] Bug：文档被其他编辑器修改后发生变动，marktext会在底部状态栏提示要不要重新加载文件，会和现在的一些按钮重叠；

- [x] 重大bug，渲染切换到源码数据丢失 —— 旧案已核实不复现（2026-11-07：原 repro 逐行 round-trip 无损，引擎 TS 重写时已修）。真正的丢内容根因在别处并以 A 类修复：见下「视图切换丢内容排查」

```text
可分割核心

##### 方案A：
| 标题 [引语] (核心) [结束] |
| 标题 [引语] (核心) | [结束] |
| 标题 (引语) | 标题 (核心) [结束语] |
| 标题 (引语) | 标题 (核心) | 标题 (结束语) |
| 标题 (引语) | 核心 | 标题 (结束语) |
| 标题 (引语) | 标题 (核心Part1) | 标题 (核心Part2)  | 标题 (核心PartN)  (结束语) |
| 标题 (引语) | 标题 (核心Part1) | 标题 (核心Part2)  | 标题 (核心PartN)  | 标题 (结束语) |
> 优点：尽量不分割核心
>
> 缺点：核心会与标题、前后引语无衔接
```

这种情况下，在W视图下，无法选中这部分：

```text
| 标题 [引语] (核心) [结束] |
| 标题 [引语] (核心) | [结束] |
| 标题 (引语) | 标题 (核心) [结束语] |
| 标题 (引语) | 标题 (核心) | 标题 (结束语) |
| 标题 (引语) | 核心 | 标题 (结束语) |
| 标题 (引语) | 标题 (核心Part1) | 标题 (核心Part2)  | 标题 (核心PartN)  (结束语) |
| 标题 (引语) | 标题 (核心Part1) | 标题 (核心Part2)  | 标题 (核心PartN)  | 标题 (结束语) |
```

切换到源码后，无法选中的部分数据丢失：

```text
#### 可分割核心

##### 方案A：

> 优点：尽量不分割核心
>
> 缺点：核心会与标题、前后引语无衔接
```

- [ ] 优化：光标在代码块中向下移动时， 最后需要经过代码块语言声明
- [ ] Bug：输入后，ctrl+c撤销时，页面滚动到了上方
- [ ] 优化：鼠标点击表格时，在表格右上角显示一个按钮，点击后进入表格菜单
- [ ] Bug：复制剪切标题时，没有剪切到 # 号

- [ ] 优化（暂缓）：`code run` 底部面板的 block-list 与编辑器代码块做**双向定位/同步**。
  - 正向：点 block-row → 编辑器滚到对应代码块，并选中/高亮该块；现在只有单向滚动（顶部对齐 48px），实际效果仍不好。
  - 反向：光标移进/点击某个代码块 → 块清单自动选中对应 block-row 并滚入可见区。
  - 这是同一套「双向同步」机制，不要再单独补一条滚动路径了。重做时一并设计滚动锚点、选中态、代码块边界识别（尤其底部面板展开后可用视口变矮的情况）。先不处理。
  - 2026-11-08 追记：「块清单总览」这半边由新的码透镜承接（点「码」看全文代码块，单击块 = 执行窗定位，见下）；本条剩下的面板侧行→文跳转与滚动锚点仍按原文暂缓。

## Issue 待办

> 来自 wenlanstudio/wenlan 的开放 issue（2026-11-07 更新，7 条）。全文与评论见 `D:\md-ecosystem\issues-2026-11-06.md`。#13/#14/#15/#17 已实现并关闭（`babffa04` 已推送）。

### 码透镜 + 执行窗重安置（2026-11-08，用户拍板）

- 「码」从底部执行窗开关升级为**第三个内容透镜**（全文代码块只读总览，机制同表透镜：同 muya 活引擎 + CSS 藏块 + 只读锁）；「本」让出键名 `code` 改 `source`。设计已落 view-model.md §1/§2/§6。
- 执行窗入口迁移：围栏 ▶（文/码面，链路本就在）+ 码透镜单击块定位（`mdcode2run-select-fence`）；面板右上角加 × 关闭钮（旧开关删除后唯一常驻关闭途径）；`isCodeRunSurface` 判据扩为 文独占 ∨ 码透镜独占。
- mermaid/echarts 等代码型图表**整体归图**（图透镜的料）：码透镜 CSS `:not(.mu-code-block)` 天然排除（图表是 `figure.mu-diagram-block`），执行窗块清单本就过滤图表围栏。
- 持久化 v2 归位：blob 加 `v: 2`；无 `v` 旧数据的 `topView: 'code'`（旧「本」）一次性归位 `'source'`——「不做迁移」政策的唯一例外，防止旧「本」静默变码透镜。
- 码透镜顺带继承表透镜的**双击跳文**（`handleLensDblClick` 走 `isLensReadOnly()`，自动覆盖）。
- 涉及：editorView.ts（键名/门控/持久化）、viewSwitcher（删执行窗开关钮）、editor.vue（`READ_ONLY_LENSES` + `[data-lens='code']` CSS + 点块定位 handler）、execPanel.vue（× 关闭钮 + `execPanel.close` 12 locale）、editorWithTabs/index.vue（source 分支）。单测 editorViewStore.spec 38 绿；新增 e2e 看守 `code-block-lens.spec.ts`。

### 图透镜落地（2026-11-08，用户拍板：只显示代码型图）

- 「图」从占位升级为**代码型图表块只读透镜**（`figure.mu-diagram-block`，表/码完全同构：`[data-lens='figure']` CSS 藏块 + 只读锁 + 双击跳文自动继承）；占位分支与 `view.figureView`/`view.comingSoon` 死键（含 `commands.view` 副本）×12 locale 连根清除。
- **行内图片不进图**——muya 无 image 块态：曾评估给 muya 加 image state（独占段图片成块，`markdownToState.ts:502` 的 TODO），用户裁决放弃。难点在交互层不在机制层：图片语法闭括号成型无回车锚点（段落转块先例 `_enterConvert` 全是回车触发）、图片工具生态（工具条/编辑弹窗/mediaViewer/粘贴盖图）全 key 在行内选中态 affiliation 上。
- e2e 看守 `figure-lens.spec.ts`（图表块显/段落代码块藏/含图段落藏/往返）。

### 视图切换丢内容排查（2026-11-07，用户报告的最高优先级；用户更正：丢失发生在修改正文过程中）

- 已修一：文档首块是 `---` 水平线的讲义（空行开头挡住 fm 锚定，首载为正文），切一次源码/存盘后，直到下一个 `---` 的内容被吞成 frontmatter。序列化器现把首块 `---` 规则改写为 `***`（`stateToMarkdown` + `leadingThematicBreak.spec`）。303 份真实讲义扫描（parse→serialize→parse 定点）：唯一结构性丢失类，其余 152→12 份差异均为良性重排（列表缩进归一、表格对齐、loose 标志翻转）
- 已修二（`77e2b777`，用户报告的正主）：**「本」视图是编辑器组件的兄弟 v-if 分支**——切「本」时引擎连总线监听一起卸载，退出时 sourceCode 的 `file-changed` emit 落在总线上没有活着的监听者，源码光标丢失；重挂载走「新开标签页」路径落文档首块。frontmatter 文档里用户继续打字把 fm 打成非法 YAML，整块塌缩成正文（e2e 现场：`---` 变水平线、键入文字粘进 title 行）。修复 = sourceCode 卸载时直写 store 持久化 `tab.muyaIndexCursor` + editor.vue 挂载后消费一次性令牌放回光标。配套 e2e `editing-content-preservation.spec.ts`（3 份真实讲义 × CDP 真实 IME/粘贴/代码块输入/围栏转换/快速连打；ByteFlow、Python基础全过）
- 已修三（2026-11-07，遗留三终结）：desktop editing-preservation 在 00-SQL引擎.md 上转换+续打后引用段截断（ANTLR 行只剩前 63 字符、围栏 meta 变 `n4js`、代码内容旋转）。根因有**两个**，都在引擎：
  1. `_enterConvert`（paragraphContent）整段 `replaceWith` 成空代码块——光标后还有文本时尾部直接蒸发。真实触发链：编辑区偏窄时段落软换行，End 落在**软行尾**（63 = 视觉行宽）而非段尾，Enter×2 拆段后光标在尾行段首，敲 ```js 回车转换。修复 = 光标后文本另立段落排在转换块后，光标前不是完整块语法则退回普通拆段
  2. 转换 Enter 被 **CodeBlockLanguageSelector 浮层吞掉**（` ```js ` 触发 typedFence → 语言选择器弹出并捕获 Enter），其 selectItem 走第二条整段替换路径——meta `n4js` 就是 search('js') 的首条子串建议。修复 = BaseFloat 新增 `shouldCaptureContentKeydown` 按事件否决钩子；选择器在目标段落光标后还有文本时对 Enter 让路，落回段落的 `_enterConvert`
  - 桌面现场：`__mt_editor`/`__mt_source_cm` 诊断钩子（editor.vue/sourceCode.vue）+ 路由/门逐级打点定位；e2e 探针已全部移除，钩子保留
  - preservation 断言升级为拆行感知（`survivesAsSplit`：合法拆行的前后两半都在场即不算丢）；muya 新增回归 `fence-convert-soft-wrap-loss.spec.ts`（合成 + 真实讲义双层）。回归：muya 单测 2764 / e2e chromium 500 全绿，desktop preservation 3 文档 + view-switch 4 文档全绿
  - ⚠️ muya e2e 床的坑：`delay:0` 连打丢键且偶发整个编辑器对键盘失联（模型纹丝不动）——复现类 spec 一律 `delay:30` + 步后 waitForTimeout；另 vite 对 muya src 是实 serving，探针不生效时先怀疑 console 过滤器（fixture 的 goto 在 page.on('console') 注册之前，模块级日志天然看不到）
- 新增 desktop e2e `view-switch-content-preservation.spec.ts`：4 份真实讲义 × 叶切换（栏/页/览/示）+ 文↔本 + 人工编辑，全文逐字节比对，4/4 过
- 旧 TODO「重大bug 渲染切源码丢数据」原 repro 已核实不复现，销案
- 运维坑（已知坑的变体）：跑过 `pnpm dev` 后 `out/main` 是 dev 模式产物，之后所有 desktop e2e 起不来（Invalid URL）——e2e 前必须 `NODE_ENV=production pnpm run build:unpack` 重建

### Bug 性质（先修）

- [ ] **fm 锚定 FRONT_REG 不认标准 marp 文档**（遗留三排查的副产品，2026-11-07）：`utils/marked/frontMatter.ts` 的 FRONT_REG 要求闭合 `---` 后跟 `\n{2,}`（空行）或文件结束，而标准写法 `---\nmarp: true\n---\n正文` 后紧跟正文——fm 解析失败，`---` 成水平线、`marp: true` + 第二个 `---` 被吃成 setext 标题（内容零丢失，但 marp 元数据降级、文档头经修一规范成 `***`）。放宽成接受单个 `\n` 会改变「hr+文本+hr」类文档的语义（hr 三连变 fm），需先跑 303 讲义扫描看影响面再定。muya 层已核实：pristine parse 的首块就是 thematic-break（`sqlFmRoundtrip` 单测可复现，临时文件已删）
- [x] #14 编辑文本时视口到处跳动 —— 已修 `3e096e2a`：muya 零尺寸光标矩形返回 null + desktop 仅在选区位于本容器内才滚动跟随。待真机验收
- [x] #15 一单 4 项 —— 全部落地，待真机验收：空行删除保软换行 `1fd24a2b`；顶部 `---` 回车建 front-matter（并澄清那是水平线不是分页符）`b66ce0bd`；注释/剥空 html 块渲染原文 chip 可见可点 `a137b1c9`；自闭合/void 标签行不再吞后继段落 `796e7ca3`。行内徽标（紧贴段落的 `<!-- end -->`，§4.6 有意设计）仍未可点，保留
- [x] #13（#11 已并入）图片源码编辑 —— 已做 `a6cce080`：选区与 token 区间相交即保持源码态 + 源码下方实时预览。待真机验收
- [ ] #18 hive 代码「文」视图可执行、「示」视图报错 —— 已排查（2026-11-07）：deck iframe → deckPane → 主进程 IPC → 引擎 locate 全链路逐段核实，均按传入 md 原样提取块内容，用 issue 文档复现 `locate(line)` 得到完整两条 SELECT；错误「line 1:0 near DATEDIFF ( STRING」说明 Hive 收到的语句丢了开头 `SELECT `，截断点在引擎之外的 beeline/HS2 一侧或真实文档内容与 issue 摘录不同。需真机抓 beeline 实际入参再定位
- [ ] #7 「页」视图大片空白 —— `56779cab`（切缝扩到代码块/列表/引用）已在 develop，验收后再关；提交记录遗留：段落屏打行高差 ~2 行/页，页界附近页数可能差 1

### 功能主线

- [ ] #3 多向同步（2026-11-06 改目标：目录、本/文/页/栏/览/示、码/表/图 相互同步；只在「文」「本」可编辑，「栏」「页」「览」「示」只读；2026-11-07 扩至「图」「表」「码」也只读，想编辑即跳转到文/本相应处）。不参考 feat/sync-* 分支；设计已按新目标落 `docs/design/view-model.md` §6（一文多览同步定位，2026-11-07），`docs/design/sync-design.md` 已废弃
- [ ] #16 代码型图表：echarts/mermaid/graphviz/matplotlib 等各视图渲染 + 围栏语言编辑体验（难选中/候选太少/自定义语言/继承语法高亮）；已并入 #9 的「图表技术参考」
- [ ] #6 一屏双视图交换两视图（P1-2，评论建议排在 #3 后，等叶模型稳定）
- [ ] #20 侧边栏开关快捷键：参考 IDEA 的 Ctrl+1（macOS Cmd+1）切换侧边栏显隐；先核对文览现有快捷键占用与菜单项，再定绑定与是否多键位并存

### 写作效率

- [ ] #19 菜单-帮助 —— 帮助窗口的 frontmatter 文档内容取自各仓库 `docs/frontmatter`；为每个 md 补完整配置示例（值取默认值 + 带注释），方便用户直接复制粘贴进文档 frontmatter 再按注释自定义
- [x] #17 快捷命令 —— 三条分栏标记已做 `e40d9530`（'/' 菜单新增「分栏标记」组）；/quiz 未做：问答题模板内容待定

### 门面与品牌

- [ ] #12 安装包名体现产品功能；安装过程产品名用中文或「文览（WenLan）」
