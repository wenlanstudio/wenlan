/**
 * 教学客户端身份单例（main 进程，edu-client E1）。
 *
 * 协议对齐 wenshu-server（yudao）：
 * - 登录 `/admin-api/system/auth/login`（tenant 经 `tenant-id` header）；
 * - 刷新 `/system/auth/refresh-token`、登出 `/system/auth/logout`；
 * - 用户资料 `/system/auth/get-permission-info`（返回 data.user: id/nickname/avatar）。
 *
 * 安全边界：access_token / refresh_token 只活在 main（safeStorage 加密落盘
 * `userData/auth.json`），renderer 经 `auth::request` 代理发请求，永不接触 token。
 * 401 时自动用 refresh_token 换新并重试一次，多窗口共享同一登录态（单例）。
 */
import { app, BrowserWindow, safeStorage } from 'electron'
import crypto from 'crypto'
import fs from 'fs'
import path from 'path'
import log from 'electron-log'
import type {
  AuthActionAck,
  AuthActionResult,
  AuthIdentity,
  CaptchaVerifyParams,
  CaptchaVerifyResult,
  AuthLoginParams,
  AuthPersisted,
  AuthRequestOptions,
  AuthRequestResult,
  AuthResetPasswordParams,
  AuthSmsLoginParams,
  AuthSmsRegisterParams,
  AuthSmsSendParams,
  AuthState,
  AuthProfile,
  AuthProfileView,
  AuthProfilesFile,
  TenantInfo,
  WenshuUser
} from '@shared/types/auth'

/**
 * 文枢后端默认地址。
 *
 * 构建期由 electron-vite 注入 WENSHU_BASE_URL_DEFAULT，安装包默认连线上；
 * 运行时仍可用 WENSHU_BASE_URL 覆盖，方便开发/测试切环境。
 * fallback 仅用于未走 electron-vite 定义的单测等场景。
 */
const DEFAULT_BASE_URL =
  typeof WENSHU_BASE_URL_DEFAULT !== 'undefined'
    ? WENSHU_BASE_URL_DEFAULT
    : 'https://wenlanstudio.cn'
const AUTH_FILE = 'auth.json'
/** 双身份：多身份持久化文件。auth.json 仍是「当前身份」镜像，本文件是身份列表真源。 */
const PROFILES_FILE = 'auth-profiles.json'
const AUTH_API_PREFIX = '/admin-api'
/** 终态租户布局：1=超管，2=常规用户，id>=3 才是学校。 */
const SCHOOL_TENANT_ID_MIN = 3

/** 登录 / 刷新 / 权限接口里 user 的最小面（yudao AuthPermissionInfoRespVO.UserVO） */
interface PermissionUser {
  id: number
  username: string
  nickname?: string
  avatar?: string
}

interface LoginData {
  userId: number
  accessToken: string
  refreshToken: string
  expiresTime: string
}

interface RawRequestExtra {
  params?: Record<string, string | number>
  anonymous?: boolean
  tenantId?: number
  /** AJ-Captcha 等非 CommonResult 接口：返回整个 payload，按 repCode 判成败。 */
  rawPayload?: boolean
}

/**
 * AJ-Captcha 的 ResponseModel{repCode,repMsg,repData,success} 与文枢
 * CommonResult{code,data,msg} 协议不同：前者没有 data 包装。识别到 repCode
 * 时按 AJ-Captcha 口径判定，success 字段作兜底。
 */
function captchaFailed(payload: Record<string, unknown>): string | null {
  const repCode = payload.repCode
  if (typeof repCode === 'string') {
    return repCode === '0000' ? null : ((payload.repMsg as string) || '滑块验证码校验失败')
  }
  if (typeof repCode === 'number') {
    return repCode === 0 ? null : ((payload.repMsg as string) || '滑块验证码校验失败')
  }
  if (typeof payload.success === 'boolean') {
    return payload.success ? null : ((payload.repMsg as string) || '滑块验证码校验失败')
  }
  // 既没有 repCode 也没有 success：视为协议异常，交给调用方走 error 兜底
  return null
}

class AuthManager {
  private userDataPath: string
  private baseUrl: string

  private accessToken: string | null = null
  private refreshToken: string | null = null
  private expiresAt: string | null = null
  /** 并发 401 共用一次刷新，避免 refresh token 轮换时互相顶掉。 */
  private refreshTask: Promise<boolean> | null = null
  private tenantId: number | null = null
  private user: WenshuUser | null = null
  private roles: string[] = []
  /** 当前身份类型：由登录入口决定，仅 UI 展示用。 */
  private kind: 'regular' | 'education' = 'regular'
  /** 多身份列表（token 加密）。首次 restore 时从 auth-profiles.json 读，兼容旧单份 auth.json。 */
  private profiles: AuthProfile[] = []
  private activeKey: string | null = null

  private initPromise: Promise<void> | null = null
  private listeners = new Set<(state: AuthState) => void>()

  constructor(userDataPath: string) {
    this.userDataPath = userDataPath
    this.baseUrl = process.env.WENSHU_BASE_URL || DEFAULT_BASE_URL
  }

  /**
   * 启动时从磁盘恢复登录态（safeStorage 解密），失败 = 未登录。
   *
   * 幂等，可在 app ready 之前调用：Windows 上 safeStorage 要等 ready 之后才可用，
   * ready 前判可用性恒为 false 会让每次重启都丢登录，所以内部先等 ready。
   * 依赖登录态的入口（getState 通道、login/logout/request）都先 await 本方法。
   */
  init(): Promise<void> {
    if (!this.initPromise) {
      this.initPromise = this.restore()
    }
    return this.initPromise
  }

  /** main 侧订阅登录态变化（renderer 走 `auth::state-changed` 广播）。 */
  onStateChange(listener: (state: AuthState) => void): () => void {
    this.listeners.add(listener)
    return () => this.listeners.delete(listener)
  }

  private async restore(): Promise<void> {
    await app.whenReady()
    if (!safeStorage.isEncryptionAvailable()) {
      log.warn('[auth] safeStorage 不可用，token 仅存内存、不落盘')
      return
    }
    try {
      // 1. 先尝试多身份文件；不存在则从旧 auth.json 迁移一份过来
      await this.loadProfiles()
      if (this.profiles.length === 0) {
        const legacy = await this.readLegacy()
        if (legacy) {
          const key = this.profileKey(legacy.tenantId, legacy.user?.id)
          this.profiles = [{ key, kind: this.inferKind(legacy.tenantId), persisted: legacy }]
          this.activeKey = key
          await this.writeProfiles()
        }
      }
      // 2. 装载 active 身份到内存
      const active = this.profiles.find(p => p.key === this.activeKey) ?? this.profiles[0]
      if (active) {
        this.applyProfile(active)
        log.info('[auth] 已恢复登录态 userId=%s tenant=%s kind=%s',
          this.user?.id, this.tenantId, this.kind)
        this.broadcast()
        void this.refreshRoles()
      }
    } catch (error) {
      // 无文件 / 损坏 / 解密失败 → 未登录，静默
      log.warn('[auth] 恢复登录态失败：%s', String(error))
    }
  }

  getState(): AuthState {
    return {
      loggedIn: this.accessToken != null,
      tenantId: this.tenantId,
      user: this.user,
      roles: [...this.roles],
      profileKey: this.activeKey ?? undefined
    }
  }

  /** main 内部取当前身份摘要；工程根按 key 隔离，课程工程按 tenantId/userId 记归属。 */
  getIdentity(): AuthIdentity | null {
    if (!this.accessToken || !this.activeKey) return null
    const [tenantId, userId] = this.activeKey.split(':').map(Number)
    return {
      key: this.activeKey,
      kind: this.kind,
      tenantId: Number.isFinite(tenantId) ? tenantId : 0,
      userId: Number.isFinite(userId) ? userId : 0
    }
  }

  /** 按 profile key 查已保存身份（打开他人课程工程时用于提示切换）。 */
  findProfile(key: string): AuthProfileView | null {
    return this.listProfiles().find(p => p.key === key) ?? null
  }

  // ===== 双身份：多 profile 管理 =====

  private profileKey(tenantId: number, userId?: number): string {
    return `${tenantId}:${userId ?? 0}`
  }

  /** tenant=2 视为常规身份（2026-12-13 终态：1=超管, 2=常规, 3=学校师生）。UI 展示用，不改权限。 */
  private inferKind(tenantId: number): 'regular' | 'education' {
    return tenantId === 2 ? 'regular' : 'education'
  }

  private applyProfile(profile: AuthProfile): void {
    const p = profile.persisted
    this.accessToken = safeStorage.decryptString(Buffer.from(p.encAccessToken, 'base64'))
    this.refreshToken = safeStorage.decryptString(Buffer.from(p.encRefreshToken, 'base64'))
    this.expiresAt = p.expiresAt
    this.tenantId = p.tenantId
    this.user = p.user
    this.roles = Array.isArray(p.roles) ? p.roles : []
    this.kind = profile.kind
    this.activeKey = profile.key
  }

  /** 从当前内存凭据构造一份 AuthPersisted（token 加密）。 */
  private currentPersisted(): AuthPersisted | null {
    if (!this.accessToken || !this.refreshToken) return null
    return {
      tenantId: this.tenantId ?? 0,
      encAccessToken: safeStorage.encryptString(this.accessToken).toString('base64'),
      encRefreshToken: safeStorage.encryptString(this.refreshToken).toString('base64'),
      expiresAt: this.expiresAt ?? '',
      user: this.user as WenshuUser,
      roles: [...this.roles]
    }
  }

  private async readLegacy(): Promise<AuthPersisted | null> {
    try {
      const raw = await fs.promises.readFile(this.authFilePath(), 'utf-8')
      return JSON.parse(raw) as AuthPersisted
    } catch {
      return null
    }
  }

  private async loadProfiles(): Promise<void> {
    try {
      const raw = await fs.promises.readFile(this.profilesFilePath(), 'utf-8')
      const file = JSON.parse(raw) as AuthProfilesFile
      this.profiles = Array.isArray(file.profiles) ? file.profiles : []
      this.activeKey = file.activeKey ?? null
    } catch {
      this.profiles = []
      this.activeKey = null
    }
  }

  private async writeProfiles(): Promise<void> {
    const file: AuthProfilesFile = { activeKey: this.activeKey, profiles: this.profiles }
    await fs.promises.writeFile(this.profilesFilePath(), JSON.stringify(file), 'utf-8')
  }

  private profilesFilePath(): string {
    return path.join(this.userDataPath, PROFILES_FILE)
  }

  /** 把当前内存身份写入 profiles 列表（登录/注册/刷新后调用）。 */
  private async upsertCurrentProfile(): Promise<void> {
    const persisted = this.currentPersisted()
    if (!persisted) return
    const key = this.profileKey(persisted.tenantId, persisted.user?.id)
    const kind = this.inferKind(persisted.tenantId)
    const idx = this.profiles.findIndex(p => p.key === key)
    const entry: AuthProfile = { key, kind, persisted }
    if (idx >= 0) this.profiles[idx] = entry
    else this.profiles.push(entry)
    this.activeKey = key
    await this.writeProfiles()
  }

  /** renderer 可见的身份摘要列表（不含 token）。 */
  listProfiles(): AuthProfileView[] {
    return this.profiles.map(p => ({
      key: p.key,
      kind: p.kind,
      tenantId: p.persisted.tenantId,
      user: p.persisted.user,
      active: p.key === this.activeKey
    }))
  }

  /** 切换身份：把目标 profile 装回内存、更新 active、重写 auth.json 镜像、广播。 */
  async switchProfile(key: string): Promise<AuthActionResult> {
    await this.init()
    const target = this.profiles.find(p => p.key === key)
    if (!target) return { ok: false, error: '身份不存在' }
    // 切换前先保存当前身份的最新状态（token 可能已刷新）
    await this.upsertCurrentProfile()
    this.applyProfile(target)
    await this.writeProfiles()
    await this.writeLegacyMirror()
    this.broadcast()
    void this.refreshRoles()
    return { ok: true, state: this.getState() }
  }

  /** 移除某个身份；若移除的是当前身份，切到剩余第一个或退出登录。 */
  async removeProfile(key: string): Promise<void> {
    await this.init()
    this.profiles = this.profiles.filter(p => p.key !== key)
    if (this.activeKey === key) {
      const next = this.profiles[0]
      if (next) {
        this.applyProfile(next)
        await this.writeLegacyMirror()
        this.broadcast()
        void this.refreshRoles()
      } else {
        await this.clearMemory()
      }
    }
    await this.writeProfiles()
  }

  /** 仅 main 内部使用：ws 握手 URL 需要 access_token，绝不暴露给 renderer。 */
  getAccessToken(): string | null {
    return this.accessToken
  }

  getBaseUrl(): string {
    return this.baseUrl
  }

  /**
   * 拉服务端最新用户资料与角色：角色只用于 UI 裁剪，用户资料用于换绑手机号后
   * 同步头像栏的账号名/昵称（常规用户账号即手机号，服务端会一并改 username）。
   */
  private async refreshRoles(): Promise<void> {
    try {
      const resp = await this.rawRequest(
        '/system/auth/get-permission-info',
        'GET',
        undefined,
        {}
      )
      if (!resp.ok) return
      const info = resp.data as { user?: PermissionUser; roles?: string[] } | null
      const nextRoles = Array.isArray(info?.roles) ? info.roles : []
      const u = info?.user
      const nextUser = u ? {
        id: u.id,
        username: u.username,
        nickname: u.nickname || u.username,
        avatar: u.avatar
      } : this.user
      const userChanged = !!nextUser && (
        nextUser.username !== this.user?.username
        || nextUser.nickname !== this.user?.nickname
        || nextUser.avatar !== this.user?.avatar
      )
      const changed = userChanged
        || nextRoles.length !== this.roles.length
        || nextRoles.some((r, i) => r !== this.roles[i])
      this.roles = nextRoles
      if (nextUser) this.user = nextUser
      if (changed) {
        await this.persist()
      }
      this.broadcast()
    } catch {
      // 刷新失败保留本地缓存：角色与用户资料只用于 UI，不阻塞登录态。
    }
  }

  /** renderer 改完账号资料后主动刷新（换绑手机号等），同步 auth.json 与 profiles 镜像。 */
  async refreshProfile(): Promise<AuthActionResult> {
    await this.init()
    await this.refreshRoles()
    return { ok: true, state: this.getState() }
  }

  async login(params: AuthLoginParams): Promise<AuthActionResult> {
    // 先等启动恢复结束，免得恢复出的旧 token 覆盖这次新登录
    await this.init()
    const resp = await this.rawRequest('/system/auth/login', 'POST', params, {
      tenantId: params.tenantId,
      anonymous: true
    })
    if (!resp.ok) {
      return { ok: false, error: resp.error ?? '登录失败' }
    }
    return await this.acceptLogin(resp.data as LoginData, params.tenantId, params.username)
  }

  /**
   * 滑块校验：main 侧用 Node crypto 做 AES-ECB/Pkcs7（等价前端 crypto-js），
   * 避免 renderer 引入加密依赖。产出 captchaVerification 交给业务发码接口。
   *
   * AJ-Captcha 协议：pointJson = AES(JSON{x,y}, secretKey)；
   * check 通过后 captchaVerification = AES(token + '---' + pointJson 原文, secretKey)。
   */
  async verifyCaptcha(params: CaptchaVerifyParams): Promise<CaptchaVerifyResult> {
    await this.init()
    const pointRaw = JSON.stringify({ x: params.x, y: 5 })
    const encrypt = (text: string): string => {
      if (!params.secretKey) return text
      const cipher = crypto.createCipheriv('aes-128-ecb', Buffer.from(params.secretKey, 'utf8'), null)
      return Buffer.concat([cipher.update(text, 'utf8'), cipher.final()]).toString('base64')
    }
    const pointJson = encrypt(pointRaw)
    // check 接口同样返回 AJ-Captcha ResponseModel（无 data 包装），必须 rawPayload，
    // 否则 payload.data 为 undefined，repCode 永远读不到，校验会被误判为失败。
    const resp = await this.rawRequest('/system/captcha/check', 'POST', {
      captchaType: params.captchaType,
      pointJson,
      token: params.token
    }, { anonymous: true, rawPayload: true })
    if (!resp.ok) {
      return { ok: false, error: (resp.data as { repMsg?: string })?.repMsg ?? resp.error ?? '滑块校验失败' }
    }
    // 与 admin VerifySlide.vue 一致：captchaVerification = AES(token + '---' + point 明文, secretKey)。
    // pointRaw 与上面的 pointJson 明文同源，不能改用密文 pointJson。
    return { ok: true, captchaVerification: encrypt(`${params.token}---${pointRaw}`) }
  }

  /** 发送短信验证码（scene 21 登录 / 22 注册 / 23 找回 / 24 换绑旧号 / 25 换绑新号）。 */
  async sendSmsCode(params: AuthSmsSendParams): Promise<AuthActionAck> {
    await this.init()
    const resp = await this.rawRequest('/system/auth/send-sms-code', 'POST', {
      mobile: params.mobile,
      scene: params.scene,
      captchaVerification: params.captchaVerification
    }, { tenantId: params.tenantId, anonymous: true })
    return resp.ok ? { ok: true } : { ok: false, error: resp.error ?? '验证码发送失败' }
  }

  /** 短信验证码登录：常规用户或已绑定手机号的教育用户。 */
  async smsLogin(params: AuthSmsLoginParams): Promise<AuthActionResult> {
    await this.init()
    const resp = await this.rawRequest('/system/auth/sms-login', 'POST', {
      mobile: params.mobile,
      code: params.code
    }, { tenantId: params.tenantId, anonymous: true })
    if (!resp.ok) {
      return { ok: false, error: resp.error ?? '登录失败' }
    }
    return await this.acceptLogin(resp.data as LoginData, params.tenantId, params.mobile)
  }

  /** 手机号注册（常规用户 tenant=1）：注册后直接登录。 */
  async smsRegister(params: AuthSmsRegisterParams): Promise<AuthActionResult> {
    await this.init()
    const resp = await this.rawRequest('/system/auth/sms-register', 'POST', {
      mobile: params.mobile,
      code: params.code,
      nickname: params.nickname
    }, { tenantId: params.tenantId, anonymous: true })
    if (!resp.ok) {
      return { ok: false, error: resp.error ?? '注册失败' }
    }
    return await this.acceptLogin(resp.data as LoginData, params.tenantId, params.mobile)
  }

  /** 短信找回密码：校验验证码后重置密码，成功即可用新密码登录。 */
  async resetPassword(params: AuthResetPasswordParams): Promise<AuthActionAck> {
    await this.init()
    const resp = await this.rawRequest('/system/auth/reset-password', 'POST', {
      mobile: params.mobile,
      code: params.code,
      password: params.password
    }, { tenantId: params.tenantId, anonymous: true })
    return resp.ok ? { ok: true } : { ok: false, error: resp.error ?? '重置失败' }
  }

  /**
   * 拿到令牌后的统一收尾：写入凭据、拉用户资料、持久化、广播登录态。
   * hint = 登录输入（账号/手机号）：权限接口临时不可用时兜底展示，避免头像变问号。
   */
  private async acceptLogin(data: LoginData, tenantId: number, hint: string): Promise<AuthActionResult> {
    this.accessToken = data.accessToken
    this.refreshToken = data.refreshToken
    this.expiresAt = data.expiresTime
    this.tenantId = tenantId
    this.user = null

    this.roles = []
    const profile = await this.rawRequest('/system/auth/get-permission-info', 'GET', undefined, {})
    if (profile.ok) {
      const info = profile.data as { user?: PermissionUser; roles?: string[] } | null
      const u = info?.user
      if (u) {
        this.user = {
          id: u.id,
          username: u.username,
          nickname: u.nickname || u.username,
          avatar: u.avatar
        }
      }
      this.roles = Array.isArray(info?.roles) ? info.roles : []
    }
    // 权限接口失败/未返回 user 时，用登录响应的 userId + 输入账号构造最小快照。
    // 只补展示面（头像/身份名），不伪造 roles；后端恢复后 refreshRoles 会覆盖回真实资料。
    if (!this.user) {
      const fallback = hint.trim() || '用户'
      this.user = { id: data.userId, username: fallback, nickname: fallback, avatar: '' }
      log.warn('[auth] get-permission-info 无 user，登录账号兜底 userId=%s tenant=%s', data.userId, tenantId)
    }
    this.kind = this.inferKind(tenantId)
    await this.persist()
    await this.upsertCurrentProfile()
    await this.writeLegacyMirror()
    this.broadcast()
    return { ok: true, state: this.getState() }
  }

  async logout(): Promise<void> {
    await this.init()
    try {
      await this.rawRequest('/system/auth/logout', 'POST', undefined, {})
    } catch {
      // 网络失败也照常清本地态
    }
    // 双身份：退出只移除当前身份，其余身份保留可切换
    const key = this.activeKey
    await this.clearMemory()
    // 清 auth.json 镜像（否则仅剩身份被退出后，下次启动会从旧 auth.json 复活登录态）
    try { await fs.promises.unlink(this.authFilePath()) } catch { /* 文件不存在即可 */ }
    if (key) await this.removeProfile(key)
    this.broadcast()
  }

  /** 清空内存登录态（不动 profiles 文件）。 */
  private async clearMemory(): Promise<void> {
    this.accessToken = null
    this.refreshToken = null
    this.expiresAt = null
    this.user = null
    this.roles = []
    this.tenantId = null
    this.kind = 'regular'
    this.activeKey = null
  }

  /** 把当前身份写回 auth.json 镜像（兼容只读 auth.json 的旧逻辑）。 */
  private async writeLegacyMirror(): Promise<void> {
    const persisted = this.currentPersisted()
    if (!persisted) {
      try { await fs.promises.unlink(this.authFilePath()) } catch { /* 不存在即可 */ }
      return
    }
    await fs.promises.writeFile(this.authFilePath(), JSON.stringify(persisted), 'utf-8')
  }

  async listTenants(): Promise<TenantInfo[]> {
    // D13 学校目录：只返 id>=3 启用未过期学校（simple-list 会混入超管/常规/过期租户）
    const schoolResp = await this.rawRequest('/system/tenant/school-list', 'GET', undefined, {
      anonymous: true
    })
    if (schoolResp.ok) {
      return (schoolResp.data as TenantInfo[]) ?? []
    }
    // 线上后端尚未发布 school-list 时兼容旧接口：simple-list 已启用且为 @PermitAll，
    // 本地按终态布局过滤掉 tenant=1/2，避免把超管/常规用户当学校。
    if (schoolResp.status === 401 || schoolResp.status === 404) {
      const fallback = await this.rawRequest('/system/tenant/simple-list', 'GET', undefined, {
        anonymous: true
      })
      if (!fallback.ok) return []
      const all = (fallback.data as TenantInfo[]) ?? []
      return all.filter(item => item && Number(item.id) >= SCHOOL_TENANT_ID_MIN)
    }
    return []
  }

  /** renderer 请求代理：带 token 发请求，401 自动刷新重试一次。 */
  async request<T = unknown>(opts: AuthRequestOptions): Promise<AuthRequestResult<T>> {
    await this.init()
    const method = opts.method ?? 'GET'
    const extra: RawRequestExtra = {
      params: opts.params,
      anonymous: opts.anonymous,
      rawPayload: opts.rawPayload
    }
    const result = await this.rawRequest(opts.url, method, opts.data, extra)
    if (result.status === 401 && !opts.anonymous && this.refreshToken) {
      if (await this.tryRefresh()) {
        return (await this.rawRequest(opts.url, method, opts.data, extra)) as AuthRequestResult<T>
      }
    }
    return result as AuthRequestResult<T>
  }

  private async tryRefresh(): Promise<boolean> {
    if (!this.refreshToken) {
      return false
    }
    if (!this.refreshTask) {
      this.refreshTask = this.performRefresh().finally(() => {
        this.refreshTask = null
      })
    }
    return this.refreshTask
  }

  private async performRefresh(): Promise<boolean> {
    try {
      const resp = await this.rawRequest(
        `/system/auth/refresh-token?refreshToken=${encodeURIComponent(this.refreshToken!)}`,
        'POST',
        undefined,
        { anonymous: true }
      )
      if (resp.ok) {
        const data = resp.data as LoginData
        this.accessToken = data.accessToken
        this.refreshToken = data.refreshToken
        this.expiresAt = data.expiresTime
        await this.persist()
        return true
      }
    } catch {
      // 刷新失败 → 保持现状，下次请求再触发
    }
    return false
  }

  /**
   * main 内部非 auth.request 通道（SSE / 专用 fetch）遇到 401 时手动刷新 token。
   * 返回新的 access token；失败返回 null（调用方按登录态失效处理）。
   */
  async refreshAccessToken(): Promise<string | null> {
    await this.init()
    if (await this.tryRefresh()) {
      return this.accessToken
    }
    return null
  }

  private async persist(): Promise<void> {
    if (!safeStorage.isEncryptionAvailable() || !this.accessToken || !this.refreshToken) {
      return
    }
    const persisted: AuthPersisted = {
      tenantId: this.tenantId ?? 0,
      encAccessToken: safeStorage.encryptString(this.accessToken).toString('base64'),
      encRefreshToken: safeStorage.encryptString(this.refreshToken).toString('base64'),
      expiresAt: this.expiresAt ?? '',
      user: this.user as WenshuUser,
      roles: [...this.roles]
    }
    await fs.promises.writeFile(this.authFilePath(), JSON.stringify(persisted), 'utf-8')
    // 同步刷新后的 token 到 profile 列表（tryRefresh 也走这里）
    const key = this.profileKey(persisted.tenantId, persisted.user?.id)
    const idx = this.profiles.findIndex(p => p.key === key)
    if (idx >= 0) {
      this.profiles[idx] = { key, kind: this.inferKind(persisted.tenantId), persisted }
      await this.writeProfiles()
    }
  }

  private authFilePath(): string {
    return path.join(this.userDataPath, AUTH_FILE)
  }

  private async rawRequest(
    url: string,
    method: string,
    data: unknown,
    extra: RawRequestExtra
  ): Promise<AuthRequestResult> {
    const headers: Record<string, string> = { 'Content-Type': 'application/json' }
    const tid = extra.tenantId ?? this.tenantId
    if (tid != null) {
      headers['tenant-id'] = String(tid)
    }
    if (!extra.anonymous && this.accessToken) {
      headers.Authorization = `Bearer ${this.accessToken}`
    }
    try {
      const res = await fetch(this.buildUrl(url, extra.params), {
        method,
        headers,
        body: data != null ? JSON.stringify(data) : undefined
      })
      const text = await res.text()
      let payload: Record<string, unknown> = {}
      try {
        payload = text ? (JSON.parse(text) as Record<string, unknown>) : {}
      } catch {
        payload = {}
      }
      const status = res.status
      // AJ-Captcha 等非 CommonResult 接口：不按 payload.data 解包，直接回传整个 JSON。
      // /system/captcha/get 返回 {repCode,repData,success}，没有 data 字段，
      // 旧逻辑取 payload.data 得到 undefined，渲染层因此报「验证码加载失败」。
      if (extra.rawPayload) {
        const captchaError = captchaFailed(payload)
        if (!res.ok || captchaError) {
          return {
            ok: false,
            status,
            data: payload,
            error: captchaError || (payload.msg as string) || `HTTP ${status}`
          }
        }
        return { ok: true, status, data: payload }
      }
      if (!res.ok) {
        return { ok: false, status, data: payload.data, error: (payload.msg as string) || `HTTP ${status}` }
      }
      // yudao CommonResult：code === 0 成功。token 失效也是 HTTP 200 + code 401，
      // 统一成 status 401，request() 的「刷新后重试一次」才会生效。
      if (typeof payload.code === 'number' && payload.code !== 0) {
        return {
          ok: false,
          status: payload.code === 401 ? 401 : status,
          data: payload.data,
          error: (payload.msg as string) || `业务错误 ${payload.code}`
        }
      }
      return { ok: true, status, data: payload.data }
    } catch (err) {
      return { ok: false, status: 0, data: undefined, error: (err as Error).message }
    }
  }

  private buildUrl(url: string, params?: Record<string, string | number>): string {
    let full = url.startsWith('http') ? url : `${this.baseUrl}${AUTH_API_PREFIX}${url}`
    if (params && Object.keys(params).length > 0) {
      const qs = Object.entries(params)
        .map(([k, v]) => `${encodeURIComponent(k)}=${encodeURIComponent(String(v))}`)
        .join('&')
      full += (full.includes('?') ? '&' : '?') + qs
    }
    return full
  }

  private broadcast(): void {
    const state = this.getState()
    for (const win of BrowserWindow.getAllWindows()) {
      win.webContents.send('auth::state-changed', state)
    }
    for (const listener of this.listeners) {
      listener(state)
    }
  }
}

let instance: AuthManager | null = null

export function initAuthManager(userDataPath: string): void {
  if (!instance) {
    instance = new AuthManager(userDataPath)
  }
}

export function getAuthManager(): AuthManager {
  if (!instance) {
    throw new Error('AuthManager 未初始化，请先调用 initAuthManager')
  }
  return instance
}

/** 当前是否已登录（菜单模板等构建期读取）；单例未初始化时视为未登录。 */
export function isLoggedIn(): boolean {
  return instance?.getState().loggedIn ?? false
}

/** main 侧订阅登录态变化；单例未初始化（如单测里单独构造菜单）时为空操作。 */
export function onAuthStateChange(listener: (state: AuthState) => void): () => void {
  return instance ? instance.onStateChange(listener) : () => undefined
}

/**
 * 教育用户（教师侧）= 已登录、非常规租户（tenant≠2）、非学生、且有显式教师角色。
 * 显式角色（D14）：wenshu-teacher（认证教师）或 super_admin（历史 teacher2/超管）。
 * 与 renderer 的 isEducationUser 同口径。租户终态 2026-12-13：1=超管, 2=常规用户, 3=学校师生。
 * 角色与 tenant 都已落盘，断网启动可从缓存判定；只用于本地 UI 门控，不进判分链。
 */
export function isEducationUser(): boolean {
  const state = instance?.getState()
  if (!state?.loggedIn || state.tenantId == null || state.tenantId === 2) return false
  if (state.roles.some(role => role.toLowerCase().includes('student'))) return false
  return state.roles.some(role => {
    const r = role.toLowerCase()
    return r === 'wenshu-teacher' || r === 'super_admin'
  })
}

// 教学启动壳的回调由 App 注入（IPC handler 注册早于 App 构造）。B 方案
// （2026-11-14）后这是机房/演示用的进阶入口：日常教学只在侧栏「教学」tab，
// 账号菜单不再开第二个交互面。WindowType.TEACHING 保留，别删。
let openTeachingWindowHandler: (() => void) | null = null

export function setOpenTeachingWindowHandler(fn: () => void): void {
  openTeachingWindowHandler = fn
}

export function openTeachingWindow(): void {
  if (openTeachingWindowHandler) {
    openTeachingWindowHandler()
  } else {
    log.warn('[auth] openTeachingWindow 未接线（App 尚未初始化）')
  }
}
