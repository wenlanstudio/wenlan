# 账号「学校归属」字段边界裁决

> 状态：**设计裁决**（2026-12-13 用户拍板「先定字段边界」，未落地代码）。
> 权威范围：`tenantId` 与 `profile.school` 的语义分离、两类用户入口、升权路径、
> 是否启用 `member`。
> 与 `edu-client-design.md` §8 D1/D3、`project-model.md`、`course-workspace-design.md` 互引；
> 本文的 D11/D12 修订 D1/D3，冲突时以本文为准并回去改那份。

## 1. 缘起：农村包围城市

用户判断：没法去拉学校采购系统，应该允许学生自行注册为普通用户，注册后自己
配置个人资料（含所属学校）。教育用户那边，登录后 `tenantId` 已经确定了学校，
不需自填。两条路汇到同一件事——**按学校给论文格式模板**（见
`samples/08-thesis/undergrad-thesis-template.md`）：教育用户自动套本校模板，
普通用户自填学校拿推荐模板，形成同校用户网络后再反推学校采购。

## 2. 核心裁决：两个「学校」字段，绝不合并

| 字段             | 归属           | 语义         | 谁写        | 用户可改 | 参与数据隔离 | 用途                     |
| ---------------- | -------------- | ------------ | ----------- | -------- | ------------ | ------------------------ |
| `tenantId`       | `system_users` | **授权绑定** | 学校 / 平台 | 否       | **是**       | 班级、课程、判分、成绩册 |
| `profile.school` | 用户资料       | **自述声明** | 用户本人    | 是       | **否**       | 本校模板推荐、个性化     |

**终态租户布局（2026-12-13 用户裁决）**：`tenant=1` 超管/管理（名「超管」），
`tenant=2` 常规用户，`tenant=3` 学校师生（名「信阳师范大学」，126 人，唯一学校租户）。
早期占位空壳 tenant=4 与过期租户 121/122/165 已删除（见 `wenshu-tenant-cleanup-final.sql`）。
文中 `REGULAR_TENANT` 即 `tenant=2`；自助注册落此处，`profile.school` 只是自述推荐，
与授权租户无关。
`resolveSchoolName` 判据：**仅 `tenantId>=3` 才按租户反查学校名**（教育账号），
tenant=1 超管与 tenant=2 常规都走档案自述——超管不是学校账号，不可显示成某校。

**红线：普通用户自填学校不得写进 `tenantId`。** `tenantId` 是 yudao
`TenantBaseDO` 的数据隔离键，决定能看到哪些班级/课程/判分记录。若让注册者
自填学校即写 `tenantId`，任何人自称某校就能读该校教学数据——越权漏洞，
不是产品问题。两者即便指向同一张学校目录表，也必须是两个字段、两种可信度。

- 教育用户：`tenantId` 来自登录时的学校下拉（文枢 `LoginView.vue` 的
  `edu.tenantId` → `session.tenantId`），是**已验证的授权事实**，不需要
  `profile.school`，界面显示学校名由 `tenantId` 反查，只读。
- 普通用户：注册走 `REGULAR_TENANT`（`LoginView.vue` 的
  `regularAction === 'register'`），**没有** `tenantId` 级学校绑定；`school`
  是资料字段，自述、可改、不授权。

## 3. 升权路径：只走学校导入，不设自助入口

> **2026-12-13 用户修订**：原设计的三种自助验证（校园邮箱验证码 / 学号教务校验 /
> 教师邀请码）**全部取消**。用户裁决「升权预先只走学校导入」——不允许用户
> 自己走任何接口提权，连自助通道都不留。

唯一升权入口 = **学校/教师导入名单时认领已有账号**。复用现有
`StudentAccountService#doEnable` 开号循环：名单行的学号生成 username，精确命中
一个已存在的 `system_users` 账号、且该账号 `tenant_id` 与目标班级租户不一致时
（典型：学生先手机号自助注册落 `tenant_id=2`），由服务端写入 `tenantId` = 学校租户

- `profile.identity='edu'` + 一致化 `profile.school`，并回绑名单行 `user_id`。
  认领面刻意收窄为「学号精确命中」，不做手机号/昵称模糊匹配。

撤权（edu → regular）仍由学校管理员在管理端改 roles + `tenant_id` 回普通租户。
认领的 token 处理与实施细节见 `profile-base-implementation.md` §3.3 / R1。

## 4. 按校模板匹配的消费规则

- 教育用户：读 `tenantId` → 反查学校 → 套本校论文格式模板，零配置。
- 普通用户：读 `profile.schoolTenantId`（自述学校租户 id，**稳定键**）→ 反查当前校名
  → 若有本校模板则推荐，否则用通用模板（`08-thesis/undergrad-thesis-template.md`）。
  **推荐而非强制**，允许改。老数据无 id 时才回退 `profile.school` 名字快照。
- 自述学校是弱证据：只影响「默认给哪套模板」，不参与任何判分、发布、权限。

### D13：学校目录数据源与关联键（2026-12-13 用户裁决「tenant表」）

用户否决独立学校字典表，裁决**学校目录复用 `system_tenant` 表**。由此引出校名变更断链
风险——若用名字串做关联键，学校改名（"XX学院"升格"XX大学"）会让历史档案/模板匹配
全指向旧名。裁决要点：

- **目录源**：`system_tenant`，但只有 `id>=3` 且启用、未过期者才是学校
  （1=超管、2=常规用户不是学校）。新建 `GET /system/tenant/school-list` 只返这类，
  替代 `simple-list`（它混入超管/常规/过期租户）。
- **关联键**：`profile_base.school_tenant_id`（→ `system_tenant.id`，稳定），
  `school` 退为**名字快照**（可读性 + 无 id 老数据回退）。
- **改名自动跟随**：写入按 id 查当前名写快照；展示 `resolveSchoolName` 按 id 反查当前名；
  认领 `claimForSchool(userId, schoolTenantId)` 写 id。校名只改 `system_tenant.name`，
  档案零改动。**实测**：把 tenant=3 改名后 admin 的 `schoolName` 自动跟随（已恢复）。
- 迁移脚本 `wenshu-profile-base-school-id.sql`：加列 + 按旧 school 名回填 id（幂等）。
  回填时需 `COLLATE utf8mb4_unicode_ci` 统一（school 列是 general_ci，tenant.name 是 unicode_ci）。

## 5. 对既有裁决的修订

- **修订 D1（edu-client-design.md §8）**：原 D1 把人口分成三块不相交群体
  （师生 = `system_users`、非教育用户 = `member` 预留、竞答 = `system_users`），
  且「教学侧永不使用 member」。现修订为：普通用户自助注册同样落
  `system_users` 的 `REGULAR_TENANT`（web 端自主注册已存在，见
  `LoginView.vue`），与师生共用一张用户表、靠 `tenantId` + roles 区分；
  三块人口的「不相交」改为「同表分层」。**是否启用 `member` 承载教育用户
  已按用户 2026-12-13「架构设计优先，不能偷懒」的要求重新论证，裁决见 §7：
  不启用，`member` 继续不用；D1 原「非教育用户 = member 预留」一并作废。**
- **修订 D3（edu-client-design.md §8）**：原 D3「自主注册留给 web 端」保持
  成立（注册入口继续在 `wenshu-ui-web`），但补充：注册后要能配置
  `profile.school`，这是普通用户可用的个人资料能力，不解锁教学侧。
- `project-model.md` 的 `projectsRootsByProfile` 按 `tenantId:userId` 分根不变；
  普通用户的 `tenantId` 是 `REGULAR_TENANT`，自述学校不改分根键。

## 6. 落地清单（下一步，本文不实施）

1. 按 §7 选垂直分层：`system_users` 不加教育字段，新建 `profile_base`
   （1:1 by `user_id`）承载 `school`/身份类型；DB migration。
2. app-api 加资料读/写接口（`profile.school`），校验只写资料不写 `tenantId`。
3. `wenshu-ui-web` 注册后资料页加「所属学校」选择（学校目录来源待定：
   复用租户表下拉，或独立学校字典）。
4. 论文模板按校匹配：服务端给「我可用的模板」接口，教育用户走 `tenantId`、
   普通用户走 `profile.school`，前端零配置套用。
5. 升权验证接口（§3），与上述资料接口分离、单独审计。

## 7. 架构裁决 D12：不启用 `member` 承载教育用户（2026-12-13）

用户质疑「常规用户在 `system_users`、教育用户在 `member` 是否更好」，并要求
「架构设计优先，不能偷懒」。查证本仓代码后裁决：**不启用**。这不是沿用
D1 的旧口径，而是基于如下事实链。

### 7.1 事实基线（均已在本仓核实）

| 事实                                                | 证据                                                                                                                                                              |
| --------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `member` 不是现成用户表，是被裁掉的**商城会员模块** | `pom.xml:19`、`yudao-server/pom.xml:43` 均注释掉 `yudao-module-member`，注释理由「保证编译速度」                                                                  |
| system 侧 `MemberService` 只是反射适配层            | `MemberServiceImpl` 用 `ClassUtil.loadClass("%s.module.member.api.user.MemberUserApi")` 动态取手机号/邮箱，供短信/邮件/社交登录回写；模块未启用时这条桥不会被走到 |
| 教育用户实体是 `AdminUserDO extends TenantBaseDO`   | `system_users`，自带 `tenantId`（数据隔离键）、RBAC 角色                                                                                                          |
| 教学侧 `user_id` 全链指向 `system_users.id`         | `AdminClassStudentDO` / `ClazzStudentDO` / `AiQuotaDO` / `AiUsageDO` / `ReleaseVisitDO`；竞答唯一键 `(tenant, open_id, student_user_id)`                          |
| 学生身份靠角色裁剪，登录走 admin-api                | `wenshu-student` 标记角色、零菜单零权限；`AuthController` = `/system/auth` + `tenant-id` 头                                                                       |

### 7.2 为什么「教育用户进 member」在本仓代价最高

1. **租户隔离断裂**：`member_user` 是 C 端商城会员模型，不带 `TenantBaseDO`
   的租户隔离。教育用户「登录即确定学校」这个用户亲自认可的优点，会变成
   要在 member 侧重建 `tenantId` 绑定——把已验证的授权事实降级为另起炉灶。
2. **RBAC 与 API 面断裂**：member 走 app-api 会员体系，没有教学侧的角色串
   （`wenshu-student`、零菜单零权限）。教学接口全在 admin-api，要么双发
   token、要么桥接两套身份，纯成本无收益。
3. **外键与流程重写**：上表五张教学表的 `user_id`、竞答唯一键、按班开号
   （`ReadingController` 回填名单 `user_id`）、判分与 AI 配额对账，全部要
   改指向并做双表 id 协调。
4. **模块成本不对等**：启用 `member` 等于把整套商城会员（等级/积分/钱包/
   分销等）拉回编译链，只为承载一个「用户分类」语义。为了分个类型引入
   半个电商系统，架构上不成立。

### 7.3 采纳直觉的内核：身份源单一 + 档案垂直分层

「两类人口属性和生命周期不同」这个判断成立，但正确表达是**分层，不是换表**：

- `system_users` 保持**唯一身份源**：id、登录凭证、`tenantId`、token、RBAC
  全在这里，不动。
- 新建 `profile_base`（1:1 by `user_id`）承载差异属性：`school`（自述）、
  身份类型（regular/edu）、学号、入学年份等。教育用户的 `tenantId` 仍在
  `system_users`，profile 只放弱证据字段。
- 教育用户「教育性」= `tenantId`（授权）+ profile 的身份标记 + 教学表外键，
  **不是「住在另一张用户表」**。

收益：升权（自述 → 授权）只改一行 profile 与 `system_users.tenantId`，
`user_id` 不变、token 不重签、所有教学外键零改动；同时普通用户资料不再
污染教育字段。这是 D1「三块人口不相交」想达到的隔离效果，但没有它的代价。

### 7.4 何时才 reconsider

仅当出现以下之一才重新评估物理分表，且届时也应自建教育档案表而非启用
商城 `member`：教育侧独立部署（不与文览共 system）、学校 SSO 要求独立
身份域、或教育用户量级压垮主表。当前三条均不成立。

**裁决：D12 落定；`member` 继续不用；与 D1 冲突时以本文为准。**

## 8. 待定问题

- 学校目录数据源：复用 yudao 租户表（教育侧已有）还是另建学校字典？前者
  简单但把「授权租户」与「自述学校」又 couples 到一起，后者干净但要维护
  一份新数据。倾向：先复用租户表的学校名做下拉展示，**只写 `profile.school`
  字符串，不写 `tenantId`**，将来再拆字典。
- 普通用户是否要 `profile.school` 之外的资料字段（专业、年级、入学年份）？
  先只做学校，其余按需加。
- 自助注册是否开放手机号以外的渠道（微信等）？本文不改，沿用现状。
