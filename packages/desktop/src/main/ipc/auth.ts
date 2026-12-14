import { ipcMain } from 'electron'
import { getAuthManager, openTeachingWindow } from '../auth'
import type {
  AuthLoginParams,
  CaptchaVerifyParams,
  AuthRequestOptions,
  AuthResetPasswordParams,
  AuthSmsLoginParams,
  AuthSmsRegisterParams,
  AuthSmsSendParams
} from '@shared/types/auth'

/**
 * 教学客户端身份 IPC（edu-client E1）。
 *
 * token 永不进 renderer：renderer 只经 `auth::request` 代理发请求，
 * main 注入 Authorization + tenant-id。其余通道暴露脱敏登录态。
 */
export const registerAuthHandlers = (): void => {
  const auth = () => getAuthManager()

  ipcMain.handle('auth::request', (_event, opts: AuthRequestOptions) => auth().request(opts))

  ipcMain.handle('auth::login', (_event, params: AuthLoginParams) => auth().login(params))

  // 文览双身份：短信发码 / 短信登录 / 手机号注册 / 短信找回密码
  ipcMain.handle('auth::send-sms-code', (_event, params: AuthSmsSendParams) => auth().sendSmsCode(params))
  // 滑块校验（AES 在 main 侧做，renderer 不引入加密依赖）
  ipcMain.handle('auth::verify-captcha', (_event, params: CaptchaVerifyParams) => auth().verifyCaptcha(params))
  ipcMain.handle('auth::sms-login', (_event, params: AuthSmsLoginParams) => auth().smsLogin(params))
  ipcMain.handle('auth::sms-register', (_event, params: AuthSmsRegisterParams) => auth().smsRegister(params))
  ipcMain.handle('auth::reset-password', (_event, params: AuthResetPasswordParams) => auth().resetPassword(params))

  ipcMain.handle('auth::logout', () => auth().logout())

  // 换绑手机号后同步服务端用户资料到 main 的登录态镜像（含 profiles 列表）
  ipcMain.handle('auth::refresh-profile', () => auth().refreshProfile())

  // 初始快照要等启动恢复（init）结束，否则重启后 renderer 先拿到「未登录」。
  ipcMain.handle('auth::get-state', async() => {
    await auth().init()
    return auth().getState()
  })

  ipcMain.handle('auth::list-tenants', () => auth().listTenants())

  // 双身份：列出 / 切换 / 移除已保存的身份
  ipcMain.handle('auth::list-profiles', () => auth().listProfiles())
  ipcMain.handle('auth::switch-profile', (_event, key: string) => auth().switchProfile(key))
  ipcMain.handle('auth::remove-profile', (_event, key: string) => auth().removeProfile(key))

  // B 方案：不再是常驻 UI 入口，仅命令面板 teaching.openWindow /
  // 机房快捷启动壳调用。通道保留给启动壳，不要连同 WindowType.TEACHING 删掉。
  ipcMain.handle('auth::open-teaching-window', () => {
    openTeachingWindow()
  })
}
