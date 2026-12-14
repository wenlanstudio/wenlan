# 落地方案 D12-L：身份源 + 档案垂直分层

> 状态：**实施规格**（2026-12-13，用户认可 D12 后下达「按你的建议」）。
> 权威来源：`account-school-boundary.md` §2/§3/§7（字段边界、升权、为何不用 member）。
> 本文件只定「怎么落」，不重述裁决理由；与裁决冲突时以裁决为准。
> **实施进度（2026-12-13）**：L1 + L2 + L3 已落地并实测通过（未提交 git）；
> L4（前端资料页）待后续。L2 脚本 `wenshu-server/scripts/profile-base-l2-check.js` **18/18 PASS**，
> L3 脚本 `profile-base-l3-check.js` **9/9 PASS**（跨租户认领全链 + 幂等）。原自助 promote
> 方案已按用户裁决废弃，见 §3.3。
> **D13（2026-12-13 用户裁决「tenant表」）已落地**：学校目录复用 `system_tenant`，
> 关联键改 `school_tenant_id`（id 稳定键），解决校名变更断链；实测改校名后 `schoolName`
> 自动跟随、档案零改动。迁移脚本 `wenshu-profile-base-school-id.sql`（幂等）。
> 新增 `GET /system/tenant/school-list` 只返 id>=3 启用未过期学校。
> **前端兼容口径（2026-12-13 No data 修复）**：线上后端若尚未发布该接口（返回 code=401/HTTP 404），
> 网页端与桌面主进程回退到 `simple-list` 并按 `id>=3` 本地过滤；浏览器版文览 iframe 不直接调后端，
> 新增宿主操作 `list-tenants` 由文枢网页代查。回退只解决“后端发布不同步导致的空下拉”，
> 线上旧租户数据（tenant=1 仍叫信阳师范大学、121/122/165 未删）仍需部署 SQL 迁移才能回到终态。
> **租户终态口径（2026-12-13）**：`1=超管/管理`（名「超管」，16 账号）、`2=常规用户`
> （19 账号）、`3=学校师生`（名「信阳师范大学」，126 账号，唯一学校租户）。
> 占位空壳 tenant=4 与过期租户 121/122/165 已删（`wenshu-tenant-cleanup-final.sql`）。
> 常规自助注册落 `tenant=2`；
> `wenshu-ui-web/LoginView.vue` 的 `REGULAR_TENANT='2'`，桌面 `loginDialog.vue` 复用
> `auth.ts::REGULAR_TENANT_ID=2`——两条注册链同值。
> `resolveSchoolName` 判据：仅 `tenantId>=3` 走租户反查，tenant=1/2 走自述（超管不当学校）。

## 1. 前提事实（本仓已核实，方案据此设计）

| 事实                                                        | 证据                                                                                                                                              |
| ----------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------- |
| 注册/登录都在 admin-api 单面，没有独立 app-auth             | `wenshu-ui-web/src/api/auth.ts`：`/system/auth/{sms-register,login,sms-login,...}`；`AuthController` = `/system/auth`                             |
| 普通用户注册已通，落 `tenant_id=2`（终态）                  | `LoginView.vue:150` `REGULAR_TENANT='2'`；桌面 `loginDialog.vue` 复用 `auth.ts::REGULAR_TENANT_ID=2`；`smsRegister` → `/system/auth/sms-register` |
| 「我」接口已有，返回 user + roles                           | `auth.ts::getProfile` → `/system/auth/get-permission-info`（`UserProfile` 目前只有 id/username/nickname/avatar）                                  |
| 资料接口已有但只对 admin                                    | `UserProfileController` = `/system/user/profile`，`updateUserProfile` 只改昵称/手机/邮箱/性别等**不含 school**                                    |
| 学校下拉数据已有                                            | `listTenants()` → `/system/tenant/simple-list`，返回 `{id,name}[]`；教育登录页在用                                                                |
| 学生角色常量                                                | `StudentAccountService.STUDENT_ROLE_CODE = "wenshu-student"`                                                                                      |
| DB 迁移方式 = 手写幂等 SQL 文件，无 Flyway/Liquibase 自动跑 | `sql/mysql/wenshu-*-upgrade.sql` 一系列；建表用 `CREATE TABLE IF NOT EXISTS`，升级用 `ADD COLUMN` + 前置 `information_schema` 判存                |
| 教学表 `user_id` 全指 `system_users.id`                     | 见裁决 §7.1；本方案不改任何一张                                                                                                                   |

## 2. 数据模型：`profile_base`（唯一新增表）

```sql
CREATE TABLE IF NOT EXISTS `profile_base` (
  `user_id`      bigint       NOT NULL                COMMENT '用户编号（system_users.id，1:1）',
  `school`       varchar(200) NULL     DEFAULT NULL   COMMENT '自述学校名快照（按 school_tenant_id 反查写入；无 id 老数据回退）',
  `school_tenant_id` bigint    NULL     DEFAULT NULL   COMMENT '自述学校租户编号（→ system_tenant.id，稳定键；D13）',
  `identity`     varchar(16)  NOT NULL DEFAULT 'regular' COMMENT '身份类型：regular / edu',
  `student_no`   varchar(64)  NULL     DEFAULT NULL   COMMENT '学号（自述或导入，弱证据）',
  `enroll_year`  smallint     NULL     DEFAULT NULL   COMMENT '入学年份',
  `major`        varchar(100) NULL     DEFAULT NULL   COMMENT '专业（自述）',
  `created_at`   datetime     NOT NULL DEFAULT CURRENT_TIMESTAMP COMMENT '创建时间',
  `updated_at`   datetime     NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP COMMENT '更新时间',
  PRIMARY KEY (`user_id`),
  KEY `idx_school` (`school`),
  KEY `idx_school_tenant` (`school_tenant_id`)
) ENGINE = InnoDB CHARACTER SET = utf8mb4 COLLATE = utf8mb4_general_ci COMMENT = '用户档案（身份源之外的弱证据字段）';
```

> `school_tenant_id` 由增量脚本 `wenshu-profile-base-school-id.sql` 添加（幂等），并按旧
> `school` 名回填；历史库以实际脚本为准，`CREATE TABLE` 段是终态示意。

**设计要点**

- **1:1 by `user_id`，不设独立 id**：档案没有自己的生命周期，依附身份行；删用户时级联清理。
- **不继承 `TenantBaseDO` + DO 上加 `@TenantIgnore`，无 `tenant_id` 列**：这是刻意的——档案存的是自述弱证据，
  一旦带 `tenant_id` 就可能被误当成隔离依据，重蹈裁决 §2 的红线。归属只看 `system_users.tenant_id`。
  注意：仅"不继承 `TenantBaseDO`"**不足以**避开租户注入——`TenantDatabaseInterceptor.computeIgnoreTable`
  对既非 TenantBaseDO 子类、又无 `@TenantIgnore` 的普通 DO **同样注入 `tenant_id` 条件**（实测 500
  `Unknown column 'tenant_id'`）。必须显式 `@TenantIgnore`；注解语义即"表名自动进 ignore_tables"。
- **`identity` 是展示/筛选标记，不是授权凭据**：`edu` 不代表有教学权限；教学权限仍只认
  `system_users.tenant_id` + roles。`identity` 只用于「给谁推本校模板」和 UI 文案。
- **`school_tenant_id` 为稳定键，`school` 退为名快照（D13 修订，原「只存字符串」口径作废）**：
  用户裁决学校目录复用 `tenant` 表、不建独立字典表；但名字串做关联键会在校名变更时断链。
  故存 `school_tenant_id`（→ `system_tenant.id`）作键，`school` 只作可读快照；
  写入/展示/认领一律按 id 反查当前名，改名零迁移。注意这个 id 是**自述学校**的 tenant，
  与 `system_users.tenant_id`（授权租户）语义不同，不参与隔离。目录接口
  `GET /system/tenant/school-list` 只返 id>=3 启用未过期学校。裁决见
  `account-school-boundary.md` §4 D13。
- **懒创建**：不为存量用户批量建行；首次读时返回默认值（identity=regular、school=null），
  首次写时 `INSERT ... ON DUPLICATE KEY UPDATE`。

## 3. API 契约（全部走既有 `/system/auth` 面，不新建 token）

### 3.1 扩展「我」接口（改既有）

`GET /system/auth/get-permission-info` 的响应增加 `profile` 对象：

```jsonc
{
  "user": { "id": 1, "username": "...", "nickname": "...", "avatar": "..." },
  "roles": ["..."],
  "profile": {
    "identity": "regular", // regular | edu
    "schoolTenantId": null, // 自述学校租户 id（稳定键）；edu 用户看自己的 tenantId
    "school": null, // 自述学校名快照
    "studentNo": null,
    "enrollYear": null,
    "major": null,
    "schoolName": null // 只读展示名，服务端算：见下
  }
}
```

- `schoolName` 是**唯一给 UI 显示的学校字段**，服务端计算：
  edu（tenant>=3）走授权 tenantId 反查；超管(1)/常规(2)走档案——按 schoolTenantId 反查当前名，
  无 id 才回退 school 快照。校名变更自动跟随。前端永远不自己判断该显示哪个。

### 3.2 新增资料写接口

`PUT /system/auth/profile`，登录态必需：

```jsonc
// 请求 VO = UserProfileSelfUpdateReqVO（auth/vo 下专用，白名单字段）
// 只含 schoolTenantId/school/studentNo/enrollYear/major——VO 层面就没有授权 tenantId/identity/roles，
// 从结构上杜绝「请求体夹带提权字段」（比服务端忽略更彻底）
{
  "schoolTenantId": 4, // 稳定键，优先；须命中有效学校租户（id>=3 启用未过期，取自 school-list）
  "school": "XX 大学", // 兼容旧客户端；传了 schoolTenantId 时以 id 为准。二者皆可空
  "studentNo": "20240001",
  "enrollYear": 2024,
  "major": "计算机科学与技术"
}
```

**服务端硬约束（不可省）**

1. 请求体**不接受**授权 `tenantId`、`identity`、roles 中的任何一个——即便传了也忽略。
   （`schoolTenantId` 是自述学校 tenant，非授权租户，不改 `system_users`。）
2. `schoolTenantId` 须命中 `system_tenant` 中 id>=3 的租户；仅传 `school` 时按 name 反查，
   都不接受自由输入。校验失败返回 1002029000，不静默改。
3. 只写 `profile_base` 一行，`system_users` 零改动。`school` 快照恒按 id 反查当前名写入。
4. 接口返回更新后的 profile 对象。

### 3.3 升权：**不设自助接口，统一走学校导入认领**（2026-12-13 用户裁决）

用户裁决：「升权预先只走学校导入」。**取消**原 `POST /profile/promote` 自助升权
接口（校园邮箱/学号教务/邀请码三种验证全部不做）——不能让用户自己改个字段
就提权，连走接口的路径都不留。

**唯一升权通道 = 学校/教师导入名单时认领已有账号。** 复用现有
`StudentAccountService#doEnable` 的开号主循环，在其「同名账号收编」分支补一步：

- 现状（`StudentAccountService.java:202-216`）：按学号生成 username，
  `userMapper.selectByUsername()` 命中已有账号 → 只回绑名单行 + 补 `wenshu-student`
  角色，**不改 tenantId**。这批账号多是教师手工开的，本就在目标租户。
- **L3 要补的认领动作**：当收编到的账号 `tenant_id` 与目标班级租户不一致时
  （典型：学生先用手机号自助注册落在 `tenant_id=2`，学校导入名单时学号恰好
  对得上），由服务端写入 `system_users.tenant_id = 目标租户` +
  `profile_base.identity='edu'` + `school_tenant_id = 目标租户` + 一致化 `school` 名快照
  （`claimForSchool(userId, schoolTenantId)`，名由服务端反查），并**强制该用户重登**
  （见下方 R1）。
- **触发前提严格**：只有「名单行的学号 → 生成的 username 精确命中一个已存在
  账号」才认领，不做手机号/昵称模糊匹配。学校导入是权威动作，认领面越窄越安全。
- 认领结果写回 `AdminClassStudentDO.user_id`（现有逻辑已有），不新建账号。

**重签 token（R1 已验证，适用于 L3）**：`TokenAuthenticationFilter:87` 用
`accessToken.getTenantId()` 构造 `LoginUser.tenantId`，旧 token 会把认领后的用户
钉在原租户（典型 tenant=2）；`SecurityFrameworkUtils:157` 比对 `visitTenantId` 与 `tenantId`
会拒跨租户访问。导入侧**无法替已登录用户重签 token**（token 在用户自己的
浏览器里），故认领后策略为：**该账号下次登录自动落到新租户**；对已在线的旧
token，靠租户拦截器在下次请求时拒绝并提示重新登录。L3 实现时确认拦截器行为。
（对比：若将来恢复自助 promote，则可在响应当场重签——但当前裁决不做该接口。）

### 3.4 按校模板接口

`GET /system/auth/thesis-templates`，登录态必需，返回「我可用的模板」：

```jsonc
[
  {
    "id": "08-thesis/undergrad-thesis-template.md",
    "name": "本科毕业论文（通用）",
    "isDefault": true
  },
  { "id": "schools/XX-university.md", "name": "XX 大学本科毕业论文模板", "isDefault": false }
]
```

- 服务端按 §4 规则筛：edu 用 `tenantId`、regular 用 `profile.schoolTenantId`（按 id 反查当前校名，
  老数据回退 `school` 快照），无匹配只返通用默认。校名变更不影响匹配（键是 id）。
- 模板文件落点：`samples/08-thesis/` 下的通用模板 + 将来按校子目录；本刀只定接口，不建学校模板。

## 4. 升权状态机

```
       注册（sms-register）
              │ tenant_id=2, 无 profile 行
              ▼
       ┌─────────────┐
       │   regular   │◄───── 自述 school（可改，仅推荐模板）
       └──────┬──────┘
              │ 学校导入名单 → 学号命中已有账号（唯一升权入口，用户不可自助触发）
              │ StudentAccountService#doEnable 收编分支写 tenant_id=学校 + identity=edu
              ▼
       ┌─────────────┐
       │     edu     │  system_users.tenant_id=学校（授权绑定）
       └──────┬──────┘  profile_base.identity=edu
              │ 学校管理员撤销（管理端改 roles + tenant_id 回 2）
              ▼
       回 regular（profile.school 保留作历史自述）
```

**不变量**：任何状态下 `user_id` 不变、教学外键不迁移。token 在认领后由
`TenantSecurityWebFilter:74` 在下次请求以 403 拒绝（L3 已实测确认），提示重登，不主动重签。

## 5. 前端改动（`wenshu-ui-web`）

- `api/auth.ts`：新增 `updateProfile()`、`listThesisTemplates()`；
  `getProfile()` 的返回类型加 `profile` 和 `schoolName`。**不新增 promote()**
  （升权只走学校导入，无自助入口）。
- `LoginView.vue` 注册成功后跳资料页；资料页加「所属学校」下拉（数据源 `listTenants()`，只取 name）。
- 顶栏/账号菜单显示 `schoolName`（服务端给，前端不判断身份）。
- 论文模板入口：调 `listThesisTemplates()` 套用，用户可手动切换。
- **不改**：登录流程、token 存储、任何教学侧页面。

## 6. 实施拆解（四刀，逐刀确认后动手）

| 刀     | 内容                                                                                                                                 | 验证                                                                 | 风险   |
| ------ | ------------------------------------------------------------------------------------------------------------------------------------ | -------------------------------------------------------------------- | ------ |
| **L1** | DB：`sql/mysql/wenshu-profile-base.sql` 建表 + `system_users` 不动                                                                   | 幂等跑两次无错；`SHOW CREATE TABLE` 无 tenant_id 列                  | 低     |
| **L2** | 后端：`UserProfileDO/Mapper/Service` + 扩展 `get-permission-info` + `PUT /profile`                                                   | 编译通过；传 tenantId 被忽略；自由文本 school 被拒；两次写不产生两行 | 中     |
| **L3** | 升权：**改 `StudentAccountService#doEnable` 收编分支**加认领（学号命中 + tenant_id 不一致时写租户/identity/一致化 school）+ 重登提示 | 学生自助注册→学校导入同号名单→下次登录落在学校租户；模糊匹配不认领   | **高** |
| **L4** | 前端：资料页 + 学校下拉 + 模板入口                                                                                                   | web 端手测：注册→填学校→拿推荐模板；edu 登录→自动套本校模板          | 中     |

**本轮（2026-12-13）执行：L1 + L2（首轮）→ L2 实测 → L3（次轮），均已完成。**
升权只走学校导入。L3 实测结论见 §7 R1；每刀独立可回滚。
**L3 实现要点（与规格的偏差，实测后确认）**：`selectByUsername` 走租户表查询，
默认带 `tenant_id=当前租户`，查不到 tenant=2 的自助账号——故必须用
`TenantUtils.executeIgnore()` 跨租户查；改 `system_users.tenant_id` 同样要在
`executeIgnore` 下用最小 DO（只 set id+tenantId）updateById，否则租户拦截器拼错 WHERE。
档案升权走 `UserProfileService#claimForSchool`（新增，写 identity=edu + school，独立于自述白名单）。

## 7. 风险与待定

- **R1（高，已验证 + L3 已确认）**：token 固化 tenantId 属实——`TokenAuthenticationFilter:87`
  从 accessToken 取 tenantId 构造 LoginUser，旧 token 会把认领后的用户钉在旧租户；
  `SecurityFrameworkUtils:157` 比对 `visitTenantId` 与 `tenantId`，跨租户访问会被拒。
  升权改走学校导入（服务端代写，用户当时不在线，**无法当场重签 token**），策略：
  认领后用户下次登录自然落新租户；在线旧 token 由租户拦截器下次请求拒绝并提示重登。
  **L3 已确认拦截器实际行为**：`TenantSecurityWebFilter:74` 比对 token 内
  `user.getTenantId()` 与请求 header 的 tenant-id，不一致直接 403「您无权访问该租户的数据」——
  与策略一致，无需额外代码；前端收到 403 时提示重登即可（L4 处理）。
- **R2**：`school` 校验用 `system_tenant.name`，而教育租户名可能是「XX 大学教务处」这类非校名字段，
  下拉展示与自述匹配可能不一致。L2 已按 `TenantService.getTenantByName()` 校验，
  抽查实际 name 值若确有问题再在 L3 加别名列。
- **R3**：`identity='edu'` 谁能写？仅学校导入认领（L3）和管理端，普通写接口禁止（§3.2 约束 1）。
- **待定**：学校目录是否独立字典（裁决 §8 倾向先复用租户表）；本方案按复用实现，
  拆字典时只改 `school` 校验来源，表结构不变。

## 8. 明确不做

- 不启用 `member`、不引入商城模块（裁决 D12）。
- 不改 `system_users` 表结构、不改任何教学表外键、不新建 token/API 面。
- 不建学校专属模板文件、不做 `.docx` 导出、不做分节页码（属论文模板后续刀）。
- 不设自助升权接口（promote/邀请码/校园邮箱/教务校验全不做）——升权唯一入口是学校导入认领。
