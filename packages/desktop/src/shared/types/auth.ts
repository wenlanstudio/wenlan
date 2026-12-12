/**
 * 教学客户端身份契约（edu-client E1）。
 *
 * 与 wenshu-server（yudao）协议对齐：
 * - token 只活在 main 进程（safeStorage 落盘），renderer 经 `auth::request`
 *   代理发请求，永不接触 access_token / refresh_token（防 XSS）。
 * - tenant（学校）经 `tenant-id` header 传递，登录前用 `list-tenants` 选学校。
 */

/** 登录用户资料（renderer 可见的脱敏面） */
export interface WenshuUser {
  id: number
  username: string
  nickname: string
  avatar?: string
}

/** renderer 可见的登录态快照（不含任何 token） */
export interface AuthState {
  loggedIn: boolean
  tenantId: number | null
  user: WenshuUser | null
  /** 服务端角色标识（`/system/auth/get-permission-info` 的 roles），可能为空。 */
  roles: string[]
  /** 当前 profile key（`${tenantId}:${userId}`）；renderer 用它感知身份切换。 */
  profileKey?: string
}

/**
 * main 侧当前身份摘要：工程根按此 key 隔离，课程工程归属也记这一对值。
 */
export interface AuthIdentity {
  key: string
  kind: 'regular' | 'education'
  tenantId: number
  userId: number
}

/** 登录前的学校（租户）选项 */
export interface TenantInfo {
  id: number
  name: string
}

/** main 进程请求代理的参数 */
export interface AuthRequestOptions {
  /** 相对 /admin-api 的路径，如 '/system/tenant/simple-list' */
  url: string
  method?: 'GET' | 'POST' | 'PUT' | 'DELETE'
  /** JSON 请求体 */
  data?: unknown
  /** query 参数 */
  params?: Record<string, string | number>
  /**
   * 匿名请求（登录 / 租户列表 / 刷新）：不带 Authorization，401 不触发自动刷新。
   * 默认 false（带 token）。
   */
  anonymous?: boolean
}

/** main 进程请求代理的返回（已解包 yudao CommonResult{code,data,msg}） */
export interface AuthRequestResult<T = unknown> {
  ok: boolean
  status: number
  data: T
  /** ok=false 时的错误信息（业务 msg 或 HTTP 状态描述） */
  error?: string
}

/** 登录入参 */
export interface AuthLoginParams {
  tenantId: number
  username: string
  password: string
}

/** 短信验证码场景：21 登录、22 注册、23 找回密码（对齐文枢 SmsSceneEnum） */
export type AuthSmsScene = 21 | 22 | 23

/** 发送短信验证码入参：tenantId 决定手机号在哪个租户下校验 */
export interface AuthSmsSendParams {
  mobile: string
  scene: AuthSmsScene
  tenantId: number
}

/** 短信登录入参（常规用户 tenant=1；教育用户在绑定手机号后带学校 tenant） */
export interface AuthSmsLoginParams {
  mobile: string
  code: string
  tenantId: number
}

/** 手机号注册入参（常规用户，固定 tenant=1） */
export interface AuthSmsRegisterParams {
  mobile: string
  code: string
  nickname?: string
  tenantId: number
}

/** 短信找回密码入参 */
export interface AuthResetPasswordParams {
  mobile: string
  code: string
  password: string
  tenantId: number
}

/** 无返回值的认证动作结果（发码 / 找回密码） */
export interface AuthActionAck {
  ok: boolean
  error?: string
}

/** 登录 / 刷新等会改变登录态的操作结果 */
export type AuthActionResult =
  | { ok: true; state: AuthState }
  | { ok: false; error: string }

/** main 进程落盘的凭据（token 经 safeStorage 加密成 base64） */
export interface AuthPersisted {
  tenantId: number
  encAccessToken: string
  encRefreshToken: string
  expiresAt: string
  user: WenshuUser
  /** 角色缓存：服务端仍是权限权威，本地只用于离线 UI 门控（project-model.md §7）。 */
  roles?: string[]
}

/**
 * 双身份：一个自然人可在同一台设备上保存多个文枢身份（常规 tenant=1 与
 * 教育 tenant=学校）。key = `${tenantId}:${userId}`，天然区分同账号跨租户身份。
 */
export interface AuthProfile {
  key: string
  /** 身份类型：由登录入口决定，仅用于 UI 展示；权限始终以 roles 为准。 */
  kind: 'regular' | 'education'
  persisted: AuthPersisted
}

/** 多身份持久化文件：activeKey 指向当前生效身份。 */
export interface AuthProfilesFile {
  activeKey: string | null
  profiles: AuthProfile[]
}

/** renderer 可见的身份摘要（不含任何 token）。 */
export interface AuthProfileView {
  key: string
  kind: 'regular' | 'education'
  tenantId: number
  user: WenshuUser | null
  active: boolean
}

export type AuthRequest = <T = unknown>(
  opts: AuthRequestOptions
) => Promise<AuthRequestResult<T>>

// ===== 学生工作台（edu-client E2，对齐 wenshu /teaching/student/*）=====

/** 我的发布物列表项（StudentReleaseRespVO） */
export interface StudentRelease {
  releaseId: number
  materialId: number
  materialName: string
  versionNo: number
  classId: number
  className: string
  courseId: number
  courseName: string
  /** 课程代码（E4 副本落盘目录名：projectsRoot/{courseCode}/doc/，与教师侧 1:1 镜像） */
  courseCode: string | null
  /** 词表 v2：1讲义 2实验 3作业 5考试 6实训（4测试废弃并入 5） */
  purpose: number
  publishTime: string
}

/** 学生版 md 拉取结果（StudentMarkdownRespVO，含 M3 实验字段） */
export interface StudentMarkdown {
  releaseId: number
  purpose: number
  /** reading / assignable / original */
  variant: string
  md: string
  /** M3：提交截止（作业/考试有值；实验/实训 NULL=不限时） */
  closeAt?: string | null
  /** M3：步骤锁序快照 JSON 数组字符串（实验类用途下发） */
  stepOrder?: string | null
  /** M3：教师录制 trace 侧车原文（实验类用途下发，客户端注入定序用） */
  trace?: string | null
  /** M3：派生缓存是否命中（仅派生变体有值） */
  cached?: boolean | null
}
