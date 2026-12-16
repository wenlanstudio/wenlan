# 本地版接入云文档（个人在线文档）

> 状态：设计草案 v0.2（2026-12-16）。v0.1 同日按用户裁决起草；随后全链代码核实修订——
> 实施要点重写（§4）、新增 web→桌面挂点对照（§4.6）、边界与已知限制（§6）。**尚未实现**。
>
> 一句话：让本地版文览能用上 web 版已有的「云文档」——同一套 UI、同一份服务端文档，
> 不落盘、本人多端可用。不是新增一套文档系统。

## 1. 背景与问题

本地版侧栏有「云文档」tab，但新建 / 新文件夹 / 删除等按钮点击**完全无反应、不报错**。

根因（代码核实）：

- `cloudTree.vue` 的数据源是 `window.cloudDocs`，所有方法开头都有 `if (!cloud) return`。
- 本地版 preload **没有注入** `window.cloudDocs`（类型里标为「仅浏览器版存在」），`cloud` 恒为 `undefined`，操作被静默吞掉。
- `sideBar/index.vue` 的 `visibleTabs` 在本地版分支只过滤 teaching，没过滤 cloud，于是显示了一个没有后端的空壳 tab。

## 2. 范围裁决（用户拍板，2026-12-16）

**做**：个人在线文档 —— 云端存储、不落盘、本人多端可用。等价于 web 版已有的文档形态（腾讯文档的第一层）。

**不做**（均为独立工程，本次不碰）：

- 离线草稿 / CRDT 同步
- 网络分享
- 多人实时协作

理由：不贪多。协作/离线/分享各自是完整工程，见 §7 的调研结论。

## 3. 关键事实（已查证，避免重复劳动）

### 3.1 云文档能力已经存在，本地版只是没接上

- **后端**：`DocumentController` 提供 `/admin-api/document` 的 `list/get/create/create-folder/move/save/delete` 全套；文档按 `ownerUserId` 私有隔离。
- **web 版**：`packages/web/src/bridge.ts` 的 `cloudDocs` 已实现 `CloudDocsAPI` 全 9 个方法（list/open/create/createFolder/rename/move/remove/currentId/onChange）。
- **UI**：`cloudTree.vue` 是桌面/浏览器共用组件，只读 `window.cloudDocs`，本身无需改动。
- **共享渲染层**：`packages/web` 只是宿主适配层（12 个文件），编辑器 / 六视图 / 放映全部通过 Vite alias(`@` → desktop renderer) 与 `await import('../../desktop/src/renderer/src/main')` 复用桌面源码；放映资产直接服务 `desktop/resources/md2slides`，不重复构建。

### 3.2 本地版有等价的凭证通道

`window.auth.request`（preload → `auth::request`）能直调 `/admin-api/*`，token 留在 main、401 自动刷新。这正是 web 版 `hostRequest`（iframe → 文枢网页代调）的本地等价物。因此 web 版 `cloudDocs` 的业务逻辑可原样移植，只需把传输层从 `hostRequest` 换成 `auth.request`。

### 3.3 服务端没有版本字段

`t_document` 只有 `id/ownerUserId/parentId/sort/isDir/title/content`；`save()` 直接 `updateById`，最后写生效。故乐观锁 / 冲突合并都要先改服务端，属独立工程（这是本次不做离线与协作的硬约束之一）。

### 3.4 实施相关的事实（v0.2 核实，直接决定 §4 写法）

- **`cloudAvailable` 是宿主探测，不是能力探测**。`sideBar/index.vue` 以 `!!window.cloudDocs` 判「浏览器版」，命中后 `visibleTabs` 只剩 cloud+toc（files/teaching 被滤掉）、`activeTab` 强制钳到 cloud。本地版一旦注入 `window.cloudDocs` 而不改这里，侧栏会整体切成浏览器布局。云 tab 的显示门控必须另起，不得复用该布尔。
- **渲染层拦不住自己的 `ipcRenderer.send`**。web 桥接能拦 `mt::save-tabs`，是因为它本身就是 ipcRenderer 的替身；桌面版这些通道直达主进程，渲染层无从截获。可照搬的只有 `CloudDocsAPI` 九个方法的业务逻辑，接线点全部换挂（§4.6）。
- **`FILE_SAVE`（Ctrl+S）没有 virtual 闸门**。`editor.ts` 的 `FILE_SAVE` 直发 `mt::response-file-save`，主进程 `handleResponseForSave` 同样不拦 virtual——云端 tab（pathname 为空）会弹本地另存为对话框；考试卷（pathname 为合成 URI）会被 `path.resolve` 后写向垃圾盘路径。保存分流必须在渲染层 `FILE_SAVE` 内做，顺带补上考试卷这道既有缺口。
- **关闭/退出链会把脏云端 tab 送进磁盘保存对话框**。`LISTEN_FOR_CLOSE`（关窗）、`CLOSE_TAB` → `CLOSE_UNSAVED_TAB`（关 tab）、`ASK_FOR_SAVE_ALL` 三条链都按 `!isSaved` 打包发 `mt::save-tabs` / `mt::save-and-close-tabs` / `mt::close-window-confirm`，主进程按磁盘语义处理。
- **另存为成功后 `mt::set-pathname` 不剥身份**。渲染层处理器只 `Object.assign(tab, { filename, pathname, isSaved })`，`virtual` / `cloudId` 原样保留——若只放行另存为而不剥标记，产出的本地副本会被 virtual 短路挡在自动保存之外，静默失写。
- **`isSamePathSync('', '')` 为 false**（空串短路）：云端 tab 用空 pathname，不会与未命名 tab 在 `NEW_TAB_WITH_CONTENT` 的去重上相撞。
- **空 pathname 的导出兜底已在主进程**：`handleResponseForExport` / `handlePandocExport` 均为 `pathname ? dirname : getPath('documents')`。导出放行只需改渲染层三处 `isVirtualDocument` 早退，主进程零改动。
- **`NEW_TAB_WITH_CONTENT` 的未命名顶替规则会吞掉云 tab**：该规则把「isSaved 且无 pathname」的当前 tab 当作启动时播种的空白未命名 tab，开真文档前先 FORCE_CLOSE。云端 tab pathname 恒空、常态已保存，全条件命中——打开任何本地文件都会静默关掉云 tab。规则须加 `cloudId` 豁免（云端文档是真文档，与本地 tab 共存，不参与顶替）。
- **web 版的保存状态先例**：浏览器版对用户强制 `autoSave: true`（`bridge.ts` 的 `mt::ask-for-user-preference` 应答），云端文档没有磁盘兜底，同款强制有先例可循。

## 4. 实施方案

核心原则三条（v0.2 收紧）：

1. 照搬范围 = web `bridge.ts` 里 `CloudDocsAPI` 九个方法的业务逻辑；接线点按 §4.6 对照表换挂，不做渲染层拦截。
2. 云端 tab 形态 = `virtual: true` + `cloudId` + **pathname 恒为空**：靠 `isVirtualDocument` 短路整条磁盘链（会话恢复 / watcher / 最近文件 / quick open / 本地自动保存），云端专属行为一律以 `cloudId` 为键显式分支。
3. **主进程零改动**：`auth::request` 就是全部云端请求的通道，不新增 IPC、不动 `mt::save-tabs` 一侧。

### 4.1 数据/适配层

新增 `renderer/src/services/cloudDocs.ts`（不进 `store/`：无 pinia 依赖，纯模块；store 在方法体内懒取）。九个方法按 `CloudDocsAPI` 契约实现：

- 传输层 `window.auth.request({ url: '/document/…' })`，按 `res.ok` 判定，`res.data` 即 CommonResult 解包后的 VO（teaching store 同款范式）。
- 字段映射对齐 web `toCloudInfo`：id / parentId 字符串化、`updateTime → updatedAt`。
- 保存只提交 `{ id, content }`，**永不提交 title**。服务端 `DocumentSaveReqVO` 的 title/content 均为「留空=不改」，标题变更唯一入口是 `rename`——这从根上规避 web 版踩过的「标签页文件名回写覆盖服务端标题」坑（bridge.ts 为此专门加过 host title 通道，桌面整类免掉）。
- 未登录时写操作明确报错（notice），不静默。

### 4.2 注入：模块级，不走 app.vue onMounted

`main.ts` 在 `createApp(Main)` 之前同步 `window.cloudDocs = cloudDocsApi`。原因：`sideBar/index.vue` 的 `cloudAvailable` 与 `cloudTree.vue` 的 `const cloud = window.cloudDocs` 都在组件 setup 期一次性捕获；`sidebarTab` 又会持久化，上次会话停在 cloud 时本次启动 cloudTree 首帧即挂载，任何 onMounted 注入都必然太晚。preload 的 contextBridge 先于一切渲染脚本执行，此时 `window.auth` 已可用。

### 4.3 侧栏门控

`sideBar/index.vue`：

- `cloudAvailable` 判定改用既有 `isBrowserHost`（`@/util`，accountBar / deckPane / statusBar / titleBar 已在用）——「浏览器宿主」语义归它，与「云能力」分开。
- 本地版云 tab 显示条件：`authReady && state.loggedIn`（字段见 store/auth）。
- 补一条与 teaching 同款的兜底 watch：未登录且 `sidebarTab === 'cloud'` 时回落 `files`，防「tab 隐藏但选中态停留」的空面板。
- 登出联动：尽力 flush 一次云端正文 → 关闭云端 tab → 通知；不留一个后续必然 401 的 tab。

### 4.4 保存链路

云端 tab 的 `isSaved` 初始为 true（服务端内容即干净基线），编辑后由既有脏检查置脏。

- **自动保存**：`LISTEN_FOR_CONTENT_CHANGE` 脏检查处，在磁盘分支（`pathname && autoSave && …`）之外加 `tab.cloudId` 分支：复用 `autoSaveDelay` 防抖与 tabId 定时器语义，但**不进 `HANDLE_AUTO_SAVE`**（它要求 pathname 非空）。云端 tab **无视本地 autoSave 偏好、恒开**：云端没有磁盘兜底，关掉自动保存等于把崩溃丢失敞开；web 版强制 `autoSave: true` 是同款先例（§3.4）。
- **手动保存**：`FILE_SAVE` 按 `cloudId` 分支——立即云存，不发 `mt::response-file-save`。同一道闸顺带拦下「virtual 且非 cloud」的考试卷：提示内存文档不走本地保存（封掉 §3.4 指出的垃圾盘路径缺口）。
- **保存回执**：成功 → 置 `tab.isSaved = true`（复刻 `mt::tab-saved` 处理器语义，含 `lastSavedHistoryId` 同步）；失败 → 复刻 `mt::tab-save-failure`（tab 保持脏点 + notice 报错）。
- **切换文档**（单文档模型，照搬 web `switchDocument`）：flush 当前（`flushActiveEditor()` 后读 tab.markdown；CM6 源码态必须 flush 后读，#3803）→ 成功才 `FORCE_CLOSE_TAB` 旧 tab + `NEW_TAB_WITH_CONTENT` 开新文档；失败则中止切换并报错。宁可不切，也不丢未保存正文——web 版同款语义。
- **rename**：云端 tab 只更新 store 里的 `filename`，pathname 恒空、不走 `mt::set-pathname`。

### 4.5 关闭 / 退出 / 另存为 / 导出

- **关 tab / 关窗 / 关全部**：三条链（`CLOSE_TAB`、`LISTEN_FOR_CLOSE`、`ASK_FOR_SAVE_ALL`）在把 tab 打包发给主进程前，先 await 云端 flush：成功 → `isSaved` 归真、自然走干净关闭；失败 → 中止关闭，弹云端专属提示（「云文档保存失败：重试 / 放弃更改并关闭」），**绝不落入磁盘保存对话框**。云端 tab 一律不进发给主进程的 unsavedFiles 列表。
- **另存为**：`FILE_SAVE_AS` 的 `isVirtualDocument` 早退条件收紧为「virtual 且无 cloudId」，云端 tab 走本地另存为对话框。
- **身份剥离**：`mt::set-pathname` 渲染层处理器对命中 `cloudId` 的 tab 剥掉 `virtual` + `cloudId`——另存为产物是本地副本，必须恢复磁盘自动保存；云端正本保留最后一次云存状态，不因另存为改名/移动。
- **导出**：`EXPORT` / `EXPORT_PANDOC` 早退条件同上收紧；导出内容取编辑器内存 markdown，主进程空 pathname 兜底（落 documents 目录）已就绪，零改动。

### 4.6 web→桌面挂点对照表

| web 桥接（bridge.ts）                         | 桌面版挂点                                                                |
| --------------------------------------------- | ------------------------------------------------------------------------- |
| 拦 `mt::save-tabs` / `mt::response-file-save` | editor store 脏检查 cloud 分支 + `FILE_SAVE` cloud 分支                   |
| `update-buffer-state` 自管 600ms 定时器       | `autoSaveDelay` 防抖 + tabId 定时器（云端专用路径）                       |
| emit `mt::open-new-tab`                       | 直调 `NEW_TAB_WITH_CONTENT`（主进程不感知：watcher / 最近文件天然零注册） |
| emit `mt::set-pathname`                       | 直改 store 字段（pathname 恒空；rename 只改 filename）                    |
| `flushEditor`（ask-file-save 往返）           | 同进程 `flushActiveEditor()` + 读 tab.markdown                            |
| `saveStatus` / `hostNotify`                   | `tab.isSaved` 脏点 + `mt::tab-save-failure` 同款置位 + `notice.notify`    |
| `hostRequest`（页面消息代调）                 | `window.auth.request`（token 留 main、401 自动刷新）                      |

### 4.7 类型与改动清单

- `IFileState` + `documentStateKeys` 增加 `cloudId?: string`（照 `examReleaseId` 先例：`shared/types/files.ts`、`store/help.ts`）。
- **轻图约束**：auth store 不得静态引入 cloudDocs（服务）——cloudDocs 连带 editor store 重图（`config.ts` 顶层读 `window.path`），而 auth 的消费者有教学窗与轻图单测。被动登出兜底用**动态 import**，广播真翻转时才拉。accountBar 是编辑器窗专属组件，静态引入无妨。
- 改动文件：`services/cloudDocs.ts`（新增）、`main.ts`（注入）、`sideBar/index.vue`（门控）、`store/editor.ts`（保存/关闭/导出分流）、`store/auth.ts`（被动登出兜底，动态 import）、`shared/types/files.ts` + `store/help.ts`（cloudId）。
- **零改动**：`cloudTree.vue`、preload、主进程、web 版、服务端。

## 5. 裁决（用户拍板，2026-12-16）

- **单文档模型**：照搬 web 版 `switchDocument`（关旧开新），不做多 tab 同时打开。currentId 唯一，无多 tab 高亮/切换保存问题。
- **需要导出 / 另存为**：云端文档允许导出成本地文件。落实方式见 §4.5（拦截条件按 cloudId 区分 + 身份剥离），磁盘短路对保存/关闭链继续生效。

v0.2 工程定稿（非裁决，可推翻）：

- **云端 tab 自动保存恒开**，不跟随本地 autoSave 偏好（理由 §4.4）。
- **云端 tab 不进会话恢复**：virtual 标记继承考试卷的全部排除链，重启后从云文档树重新打开——这是「不落盘」的直接推论，不是缺陷。

## 6. 边界与已知限制（v1 明示，不静默）

- **执行面板 / mdcode2run**：`docPath` 为空，v1 对云端 tab 禁用执行入口并提示（file= 物化、会话、`.mdjob` 全挂在 docPath 上）。
- **图片**：空 pathname 沿用未命名文档的既有限制；base64 内嵌正文受服务端 2MB 上限（`DocumentSaveReqVO @Size(max = 2_000_000)`），超限走 §4.4 的保存失败呈现。不做云端图床。
- **多端 / 多窗口同开一篇**：无版本字段、最后写胜（§3.3），v1 接受；两个本地窗口同开同一文档同理。
- **quick open / 全文搜索 / 最近文件 / 会话恢复**：云端 tab 一律不出现（virtual 继承），重启后从树重开。
- **AI 助手 / 工程模型 / 教学**：按 docPath 或发布物锚定的能力对云端 tab 降级或隐藏。
- **放映（览/映/示）**：渲染自内存 markdown，可用；PPTX 导出走 §4.5 导出链。

## 7. 为什么不采用某些方案（决策记录）

- **虚拟 pathname scheme（`wenlan-cloud://id`）+ main 保存分流**：已否决。`editor.ts` 里 pathname 有大量磁盘假设；考试卷 `wenlan-exam://` 能这么做是因为它全链排除，而云端文档要大部分功能可用，语义相反。改用 `virtual` 标记 + 空 pathname 短路。
- **渲染层拦截式照搬 web 桥接**（v0.2 新增否决）：桌面渲染层拦不了自己的 `ipcRenderer.send`，拦截只能发生在 bridge 那样的替身层；照搬范围收缩为九方法业务逻辑，接线点见 §4.6。
- **开源协作库（Yjs / Automerge / Loro）**：均 MIT、活跃，但无 Muya 绑定；Docmost / AppFlowy / HedgeDoc 是完整产品但绑定自有编辑器与语法。协作难点在编辑器适配（Muya↔CRDT、光标 / IME / undo）与文览语义（quiz / 实验块整体合并），不在合并算法。协作若立项须单独立项。

## 8. 验证

单测：

- `cloudDocs` 适配层：mock `auth.request` 的 ok / 401 / 超长正文三态。
- `FILE_SAVE` / 关闭链分流：cloud tab 不进发给主进程的 unsavedFiles。
- `mt::set-pathname` 身份剥离：另存为后 `virtual` / `cloudId` 清空、磁盘自动保存恢复。
- 侧栏门控：登录态切换时 cloud tab 显隐 + 选中态回落。

真机：

- 本地版登录 → 云文档 tab 出现 → 新建文档/文件夹 → 编辑自动保存 → 重启后正文完整（从树重开） → 重命名/移动/删除 → 与 web 版双端看到同一份。
- Ctrl+S 云文档：不弹磁盘对话框，保存后脏点消失。
- 脏云 tab 直接关窗：走云 flush、不弹「保存到磁盘」；断网关窗：出云端专属提示。
- 另存为后的本地副本恢复自动保存；云端正本内容不受另存为影响。
- 登出：云 tab 消失、云端 tab 关闭、文件树不受影响。

## 9. 互引

- `external-ai-bridge.md` / `project-model.md` —— 工程模型与身份体系（本次沿用登录身份）
- `@shared/virtualDocument`（考试卷内存卷先例）—— virtual 判定唯一来源与排除链语义
- 生态根 `ARCHITECTURE.md` —— 产品边界（本地版重能力、web 版文档面）
