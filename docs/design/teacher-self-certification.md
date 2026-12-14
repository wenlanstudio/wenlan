# 教师自助认证：提交证明 → 平台超管审核（D14）

> 状态：**T1~T4 全部落地**（2026-12-13）。T1 建表+角色+38 菜单权限幂等通过；T2 后端全链
> 端到端 `wenshu-server/scripts/teacher-certification-check.js` **13/13 PASS**；
> T3 前端 web 认证页 `/teacher-cert` + admin 审核台 + 菜单（幂等）；
> T4 前后端教师判据收敛到显式角色（renderer/main 同口径）。
> 验证：web/admin 构建通过、authStudentRole 单测 13/13、typecheck EXIT=0。
> 用户原话：「教师自主注册的时候，是不是可以让教师提交相关证明来设置成教师身份？」
> 审核方裁决：用户先选「学校管理员审核」，随即改为**平台超管审核**，理由：
> 「目前要靠农村包围城市，靠底层群众自发使用我的系统，认证成为教师后，
> 就可以自行创建行政班、教学班、导入学生等操作」。
> 本文定义数据模型、流程、权限边界与实施拆解；与 `account-school-boundary.md` 的
> D12/D13 身份模型一致，冲突时以本文（更新裁决）为准。

## 1. 为什么不是"学校管理员审核"

农村包围城市阶段，学校尚未采购系统，**不存在"学校管理员"这个角色**。等学校管理员
出现，前提是学校已采购——那时教师认证早已完成。所以早期认证只能由**平台超管**审核。
教师认证通过后作为种子用户，自建行政班/教学班、导入学生，自发把系统铺开，
形成使用事实后反向推动学校采购。审核方随阶段演进可在将来改为学校管理员，
但当前（未上线）固定为平台超管。

## 2. 关键现状：系统没有"教师角色"（必须先还的技术债）

实测（2026-12-13）：

- tenant=3 下角色只有 `wenshu-student`(125 学生)、`super_admin`(teacher2)、`common`(teacher2)。
- tenant=3 三个角色的 `system_role_menu` **全是 0 条**——super_admin 能访问教学接口，
  靠 `PermissionServiceImpl.hasAnyPermissions` 末尾的
  `roleService.hasAnySuperAdmin()` 豁免（角色码 `super_admin`），不是靠菜单授权。
- 前端教师判定是**兜底**：`isEducationUser = isEducationAccount && !isStudent`
  ——只要进了学校租户且非学生，就被当教师。

结论：直接给认证通过的账号塞 `super_admin` 会拿到租户全部权限（含 system:*），过大；
新建一个不配菜单的 `wenshu-teacher` 角色则全是 403。因此：

- **新增 `wenshu-teacher` 角色**，显式配齐 `teaching:*` 菜单权限（38 条，与 super_admin
  豁免等价但范围收敛到教学模块）。
- **身份可显式识别**：教师 = 持有 `wenshu-teacher` 角色；不再靠"非学生"兜底。
  前端在角色下发齐备后，可逐步把教师侧判据从 `!isStudent` 收敛到 `hasTeacherRole`。

## 3. 数据模型：`teacher_certification`（认证申请单）

| 字段                    | 类型         | 说明                                          |
| ----------------------- | ------------ | --------------------------------------------- |
| id                      | bigint       | 主键                                          |
| user_id                 | bigint       | 申请人（system_users.id，当前常规账号）       |
| tenant_id               | bigint       | 目标学校租户（认证通过后迁入；当前 tenant=3） |
| real_name               | varchar(50)  | 真实姓名                                      |
| employee_no             | varchar(64)  | 工号（可空）                                  |
| proof_url               | varchar(500) | 证明材料 URL（走 `/infra/file/upload`）       |
| status                  | tinyint      | 0=待审 1=通过 2=拒绝                          |
| reviewer_id             | bigint       | 审核超管 id                                   |
| review_remark           | varchar(500) | 审核意见                                      |
| review_time             | datetime     | 审核时间                                      |
| created_at / updated_at | datetime     | 时间戳                                        |

`user_id` 加唯一键或"每用户仅一条 pending"约束：避免重复提交刷单。表无 `tenant_id`
隔离列（与 profile_base 同理，属弱证据流程数据），DO 加 `@TenantIgnore`。

## 4. 流程与权限边界

```
常规用户(tenant=2) 登录
  → 提交认证：选学校 + 真实姓名 + 工号 + 上传证明 → teacher_certification(pending)
  → 平台超管(tenant=1) 审核列表 → 通过/拒绝
     通过：
       1. system_users.tenant_id = 目标学校（跨租户，executeIgnore，最小 DO）
       2. profile_base: identity=edu + school_tenant_id + school 快照（复用 claimForSchool）
       3. system_user_role: 绑 wenshu-teacher（该行 tenant_id=学校 tenant）
       4. 申请单 status=1
     拒绝：status=2 + remark，用户可修改后重提
```

**不变量与红线**

- 认证**不改**用户 user_id；只迁 tenant + 加角色 + 写档案。
- `wenshu-teacher` **不是** super_admin：只配 `teaching:*`，无 system:* 管理权限。
- 审核通过前，申请人持普通身份，无任何教学写权限。
- 与 L3 学生认领的区别：学生走"名单导入 + 学号精确命中"自动认领；
  教师走"本人申请 + 超管审核"。两条入口并存，互不覆盖。
- token 固化 tenantId：认领后旧 token 失效（见 account-school-boundary R1），
  前端提示重登。
- 证明材料存 URL，文件模块已有 `/infra/file/upload`；审核人可下载查看。

## 5. API 契约

| 方法 | 路径                                    | 权限                                                                     | 说明                         |
| ---- | --------------------------------------- | ------------------------------------------------------------------------ | ---------------------------- |
| POST | `/system/auth/teacher-certification`    | 登录态                                                                   | 提交认证申请                 |
| GET  | `/system/auth/teacher-certification/my` | 登录态                                                                   | 查我自己的申请状态           |
| GET  | `/system/teacher-certification/list`    | `@PreAuthorize('@ss.hasPermission(\'system:user:update\')')` 或 tenant=1 | 超管审核列表（按 status 筛） |
| POST | `/system/teacher-certification/approve` | 同上                                                                     | 审核通过/拒绝                |
| GET  | `/infra/file/upload` 配套               | 登录态                                                                   | 上传证明材料（现成）         |

## 6. 实施拆解（逐刀确认）

| 刀        | 内容                                                                                                                                                                               | 验证                                    | 风险           |
| --------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------- | -------------- |
| T1 ✅     | DB：`teacher_certification` 建表 + `wenshu-teacher` 角色 + 配 `teaching:*` 菜单权限                                                                                                | 幂等两次；角色 menus=38                 | 中             |
| T2 ✅     | 后端：DO/Mapper/Service + 提交/我的申请接口 + 超管列表/审核接口；审核通过复用 claimForSchool + 绑角色                                                                              | 编译通过；端到端 13/13                  | 高（权限授予） |
| **T3 ✅** | 前端：web 端 `/teacher-cert` 认证页（选校+姓名+工号+上传+状态展示）、登录页入口；admin 审核台（列表/通过/拒绝）+ 菜单 9005                                                         | web/admin vite build 通过               | 中             |
| **T4 ✅** | 显式教师角色收敛：renderer `auth.ts` + main `AuthManager.isEducationUser()` 判据改为 `教育账号 && 非学生 && (wenshu-teacher \|\| super_admin)`；保留 super_admin 兼容历史 teacher2 | authStudentRole 13/13、typecheck EXIT=0 | 中             |

## 7. 明确不做

- 不做学校管理员审核（阶段未到，将来可加）。
- 不给认证教师 super_admin / 任何 system:* 权限。
- 不做自助即时提权——所有教师认证必经超管审核。
- 不改 L3 学生认领链路（学生仍走名单导入）。
