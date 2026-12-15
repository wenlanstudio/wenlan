<template>
  <div class="account-setting">
    <h4>{{ t('account.account') }}</h4>

    <section
      v-if="!state.loggedIn"
      class="logged-out"
    >
      <p class="notes">
        {{ t('account.notLoggedIn') }}
      </p>
      <el-button
        type="primary"
        @click="showLogin = true"
      >
        {{ t('account.login') }}
      </el-button>
    </section>

    <section
      v-else
      class="account-panel"
    >
      <div class="profile">
        <span
          v-if="avatarUrl"
          class="avatar-img"
          :style="{ backgroundImage: `url(${avatarUrl})` }"
        />
        <span
          v-else
          class="avatar"
        >{{ avatarText }}</span>
        <div class="profile-meta">
          <div class="nickname">
            {{ displayName }}
          </div>
          <div class="detail">
            {{ identityLabel }} · {{ state.user?.username }} · {{ schoolName }}
          </div>
        </div>
      </div>

      <el-divider />

      <!-- 手机号：教育未绑定→绑定；教育已绑定/常规→旧号+新号双验证换绑 -->
      <h6>{{ t('account.mobile') }}</h6>
      <p class="notes">
        {{ mobile ? maskedMobile : t('account.mobileNotBound') }}
      </p>
      <el-button
        :loading="loadingProfile"
        @click="openMobileDialog"
      >
        {{ canBindMobile ? t('account.bindMobile') : t('account.changeMobile') }}
      </el-button>

      <el-dialog
        v-model="showMobileDialog"
        width="420px"
        append-to-body
        :title="canBindMobile ? t('account.bindMobile') : t('account.changeMobile')"
        class="wenlan-account-dialog"
      >
        <div class="dialog-body">
          <template v-if="!canBindMobile">
            <p class="notes">
              {{ t('account.changeMobileTip') }}
            </p>
            <el-form label-position="top">
              <el-form-item :label="t('account.oldMobile')">
                <el-input
                  :model-value="mobile"
                  readonly
                />
              </el-form-item>
              <el-form-item :label="t('account.code')">
                <div class="code-row">
                  <el-input
                    v-model="oldCode"
                    inputmode="numeric"
                    maxlength="6"
                  />
                  <el-button
                    :disabled="countdown > 0 || sendingTarget !== ''"
                    :loading="sendingTarget === 'changeOld'"
                    @click="sendCode('changeOld')"
                  >
                    {{ countdown > 0 && sendingTarget === 'changeOld' ? `${countdown}s` : t('account.sendCode') }}
                  </el-button>
                </div>
              </el-form-item>
            </el-form>
          </template>

          <el-form label-position="top">
            <el-form-item :label="t('account.newMobile')">
              <el-input
                v-model="newMobile"
                :prefix-icon="Phone"
                inputmode="numeric"
                maxlength="11"
              />
            </el-form-item>
            <el-form-item :label="t('account.code')">
              <div class="code-row">
                <el-input
                  v-model="newCode"
                  inputmode="numeric"
                  maxlength="6"
                />
                <el-button
                  :disabled="countdown > 0 || sendingTarget !== ''"
                  :loading="sendingTarget === 'changeNew'"
                  @click="sendCode(canBindMobile ? 'bind' : 'changeNew')"
                >
                  {{ countdown > 0 && (sendingTarget === 'bind' || sendingTarget === 'changeNew') ? `${countdown}s` : t('account.sendCode') }}
                </el-button>
              </div>
            </el-form-item>
          </el-form>

          <div
            v-if="mobileError"
            class="auth-error"
          >
            {{ mobileError }}
          </div>
        </div>
        <template #footer>
          <el-button @click="showMobileDialog = false">
            {{ t('common.cancel') }}
          </el-button>
          <el-button
            type="primary"
            :loading="mobileSaving"
            @click="submitMobile"
          >
            {{ t('common.ok') }}
          </el-button>
        </template>
      </el-dialog>

      <div
        v-if="mobileOk"
        class="auth-ok"
      >
        {{ t('account.mobileChanged') }}
      </div>

      <el-divider />

      <!-- 密码：常规用户手机号即账号，初始密码/换密码都走验证码；旧密码方式两种身份都可用 -->
      <h6>{{ isRegular ? t('account.setInitialPassword') : t('account.changePassword') }}</h6>
      <el-tabs v-model="passwordMethod">
        <el-tab-pane
          :label="t('account.passwordByOld')"
          name="old"
        >
          <el-form
            label-position="top"
            class="password-form"
          >
            <el-form-item :label="t('account.oldPassword')">
              <el-input
                v-model="oldPassword"
                :prefix-icon="Lock"
                type="password"
                show-password
              />
            </el-form-item>
            <el-form-item :label="t('account.newPassword')">
              <el-input
                v-model="newPassword"
                :prefix-icon="Lock"
                type="password"
                show-password
              />
            </el-form-item>
            <el-form-item :label="t('account.confirmPassword')">
              <el-input
                v-model="confirmPassword"
                :prefix-icon="Lock"
                type="password"
                show-password
              />
            </el-form-item>
            <el-button
              type="primary"
              class="account-submit"
              :loading="changing"
              @click="changePassword"
            >
              {{ t('account.changePassword') }}
            </el-button>
          </el-form>
        </el-tab-pane>

        <el-tab-pane
          :label="t('account.passwordBySms')"
          name="sms"
          :disabled="!mobile"
        >
          <el-form
            label-position="top"
            class="password-form"
          >
            <el-form-item :label="t('account.mobile')">
              <el-input
                :model-value="mobile"
                :prefix-icon="Phone"
                readonly
              />
            </el-form-item>
            <el-form-item :label="t('account.code')">
              <div class="code-row">
                <el-input
                  v-model="smsCode"
                  inputmode="numeric"
                  maxlength="6"
                />
                <el-button
                  :disabled="countdown > 0 || sendingTarget !== ''"
                  :loading="sendingTarget === 'password'"
                  @click="sendCode('password')"
                >
                  {{ countdown > 0 && sendingTarget === 'password' ? `${countdown}s` : t('account.sendCode') }}
                </el-button>
              </div>
            </el-form-item>
            <el-form-item :label="t('account.newPassword')">
              <el-input
                v-model="smsNewPassword"
                :prefix-icon="Lock"
                type="password"
                show-password
              />
            </el-form-item>
            <el-form-item :label="t('account.confirmPassword')">
              <el-input
                v-model="smsConfirmPassword"
                :prefix-icon="Lock"
                type="password"
                show-password
              />
            </el-form-item>
            <el-button
              type="primary"
              class="account-submit"
              :loading="changingSms"
              @click="changePasswordBySms"
            >
              {{ isRegular ? t('account.setInitialPassword') : t('account.changePassword') }}
            </el-button>
          </el-form>
        </el-tab-pane>
      </el-tabs>

      <div
        v-if="passwordError"
        class="auth-error"
      >
        {{ passwordError }}
      </div>
      <div
        v-if="passwordOk"
        class="auth-ok"
      >
        {{ t('account.passwordChanged') }}
      </div>

      <el-divider />

      <el-button
        class="logout-btn"
        @click="logout"
      >
        {{ t('account.logout') }}
      </el-button>
    </section>

    <login-dialog v-model="showLogin" />
    <slide-captcha
      v-model="showCaptcha"
      @success="onCaptchaSuccess"
    />
  </div>
</template>

<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import { storeToRefs } from 'pinia'
import { Lock, Phone } from '@element-plus/icons-vue'
import { t } from '@/i18n'
import type { AuthSmsScene, TenantInfo } from '@shared/types/auth'
import { REGULAR_TENANT_ID, useAuthStore } from '@/store/auth'
import LoginDialog from '@/components/accountBar/loginDialog.vue'
import SlideCaptcha from '@/components/captcha/SlideCaptcha.vue'

const auth = useAuthStore()
const { state } = storeToRefs(auth)

const showLogin = ref(false)
const tenants = ref<TenantInfo[]>([])
const loadingProfile = ref(false)
/** 当前登录用户手机号（个人资料接口读；常规用户回退到 username，注册时二者相同）。 */
const mobile = ref('')
const maskedMobile = computed(() =>
  mobile.value.length === 11
    ? `${mobile.value.slice(0, 3)}****${mobile.value.slice(7)}`
    : mobile.value
)
const isRegular = computed(() => state.value.tenantId === REGULAR_TENANT_ID)
const identityLabel = computed(() =>
  isRegular.value ? t('account.regularIdentity') : t('account.educationIdentity')
)
/** 教育用户未绑定手机号时才出现「绑定」；已绑定与常规用户都只能走双验证「更换」。 */
const canBindMobile = computed(() => !isRegular.value && !mobile.value)

// 手机号绑定 / 更换
const showMobileDialog = ref(false)
const newMobile = ref('')
const oldCode = ref('')
const newCode = ref('')
const mobileError = ref('')
const mobileOk = ref(false)
const mobileSaving = ref(false)

// 验证码发送：四个入口共用一组倒计时，避免多个 60s 计时器互相踩踏。
type CodeTarget = 'bind' | 'changeOld' | 'changeNew' | 'password'
const sendingTarget = ref<CodeTarget | ''>('')
const countdown = ref(0)
let timer: ReturnType<typeof setInterval> | null = null
// 关闭对话框/切换目标会让在途发码请求作废，避免旧请求回来后启动错目标的倒计时。
let codeRequestSeq = 0

// 密码
const passwordMethod = ref<'old' | 'sms'>('old')
const oldPassword = ref('')
const newPassword = ref('')
const confirmPassword = ref('')
const smsCode = ref('')
const smsNewPassword = ref('')
const smsConfirmPassword = ref('')
const changing = ref(false)
const changingSms = ref(false)
const passwordError = ref('')
const passwordOk = ref(false)

onMounted(() => {
  void auth.init()
  auth.listen()
  void loadTenants()
  void loadProfile()
})

// 登录态就绪后按身份选默认改密方式：常规用户没有初始密码，默认走验证码。
watch(isRegular, (regular) => {
  passwordMethod.value = regular ? 'sms' : 'old'
}, { immediate: true })

// 设置窗可以在未登录时打开。此时 onMounted 拉资料必然失败；登录成功后必须重新拉，
// 否则 mobile 一直是空：换绑旧号发不出码、验证码改密 tab 也被 disabled。
watch(
  () => [state.value.loggedIn, state.value.profileKey] as const,
  ([loggedIn]) => {
    if (!loggedIn) {
      mobile.value = ''
      return
    }
    void loadTenants()
    void loadProfile()
  }
)

async function loadTenants(): Promise<void> {
  try {
    tenants.value = await window.auth.listTenants()
  } catch {
    tenants.value = []
  }
}

async function loadProfile(): Promise<void> {
  loadingProfile.value = true
  try {
    const res = await window.auth.request<{ mobile?: string }>({
      url: '/system/user/profile/get'
    })
    mobile.value = res.ok ? (res.data?.mobile ?? '') : ''
  } finally {
    loadingProfile.value = false
  }
  // 常规用户账号即手机号，接口读不到时至少仍有可用的当前号码。
  if (!mobile.value && isRegular.value) mobile.value = state.value.user?.username ?? ''
}

const displayName = computed(() => state.value.user?.nickname || state.value.user?.username || '')
const avatarUrl = computed(() => state.value.user?.avatar || '')
const avatarText = computed(() => {
  const name = state.value.user?.nickname || state.value.user?.username || '?'
  return name.slice(0, 1).toUpperCase()
})
const schoolName = computed(() => {
  const tid = state.value.tenantId
  const hit = tenants.value.find((x) => x.id === tid)
  return hit ? hit.name : (tid != null ? String(tid) : '')
})

function stopTimer(): void {
  if (timer) {
    clearInterval(timer)
    timer = null
  }
  countdown.value = 0
  sendingTarget.value = ''
}

function startTimer(target: CodeTarget): void {
  stopTimer()
  sendingTarget.value = target
  countdown.value = 60
  timer = setInterval(() => {
    countdown.value -= 1
    if (countdown.value <= 0) stopTimer()
  }, 1000)
}

const showCaptcha = ref(false)
/** 待发码参数：滑块通过后带着 verification 真正发码。 */
let pendingSend: { target: CodeTarget; mobile: string; scene: AuthSmsScene; tenantId: number } | null = null

/** 24=换绑旧号（已注册），25=换绑新号（未注册），22=首次绑定，23=验证码改密。先过滑块。 */
function sendCode(target: CodeTarget): void {
  if (sendingTarget.value) return
  mobileError.value = ''
  passwordError.value = ''
  const targetMobile = target === 'changeOld' || target === 'password'
    ? mobile.value
    : newMobile.value.trim()
  if (!/^1\d{10}$/.test(targetMobile)) {
    const message = t('account.fillRequired')
    if (target === 'password') passwordError.value = message
    else mobileError.value = message
    return
  }
  const scene: AuthSmsScene = target === 'changeOld' ? 24
    : target === 'changeNew' ? 25
      : target === 'bind' ? 22 : 23
  pendingSend = { target, mobile: targetMobile, scene, tenantId: state.value.tenantId ?? REGULAR_TENANT_ID }
  showCaptcha.value = true
}

async function onCaptchaSuccess(captchaVerification: string): Promise<void> {
  if (!pendingSend) return
  const { target, mobile: targetMobile, scene, tenantId } = pendingSend
  pendingSend = null
  const seq = ++codeRequestSeq
  sendingTarget.value = target
  try {
    const res = await window.auth.sendSmsCode({ mobile: targetMobile, scene, tenantId, captchaVerification })
    if (seq !== codeRequestSeq) return // 对话框已关闭或被新请求取代，丢弃过期结果
    if (res.ok) startTimer(target)
    else {
      const message = res.error ?? t('account.loginFailed')
      if (target === 'password') passwordError.value = message
      else mobileError.value = message
      sendingTarget.value = ''
    }
  } catch {
    if (seq === codeRequestSeq) sendingTarget.value = ''
  }
}

function openMobileDialog(): void {
  codeRequestSeq++ // 作废上一轮对话框的在途发码
  mobileError.value = ''
  mobileOk.value = false
  newMobile.value = ''
  oldCode.value = ''
  newCode.value = ''
  stopTimer()
  showMobileDialog.value = true
}

const validMobile = (value: string): boolean => /^1\d{10}$/.test(value.trim())

async function submitMobile(): Promise<void> {
  mobileError.value = ''
  if (!validMobile(newMobile.value) || !newCode.value.trim()
    || (!canBindMobile.value && !oldCode.value.trim())) {
    mobileError.value = t('account.fillRequired')
    return
  }
  mobileSaving.value = true
  try {
    const res = canBindMobile.value
      ? await window.auth.request({
        url: '/system/auth/bind-mobile',
        method: 'POST',
        data: { mobile: newMobile.value.trim(), code: newCode.value.trim() }
      })
      : await window.auth.request({
        url: '/system/auth/change-mobile',
        method: 'POST',
        data: {
          oldMobile: mobile.value,
          oldCode: oldCode.value.trim(),
          newMobile: newMobile.value.trim(),
          newCode: newCode.value.trim()
        }
      })
    if (!res.ok) {
      mobileError.value = res.error ?? t('account.loginFailed')
      return
    }
    const updated = newMobile.value.trim()
    mobile.value = updated
    showMobileDialog.value = false
    mobileOk.value = true
    oldCode.value = ''
    newCode.value = ''
    newMobile.value = ''
    // 常规用户账号名/昵称随手机号改，刷新 main 侧登录态镜像，头像栏不再显示旧号。
    void window.auth.refreshProfile()
  } finally {
    mobileSaving.value = false
  }
}

function clearPasswordFields(): void {
  oldPassword.value = ''
  newPassword.value = ''
  confirmPassword.value = ''
  smsCode.value = ''
  smsNewPassword.value = ''
  smsConfirmPassword.value = ''
}

async function changePassword(): Promise<void> {
  passwordError.value = ''
  passwordOk.value = false
  if (!oldPassword.value || !newPassword.value) {
    passwordError.value = t('account.fillRequired')
    return
  }
  if (newPassword.value !== confirmPassword.value) {
    passwordError.value = t('account.passwordMismatch')
    return
  }
  changing.value = true
  try {
    const res = await window.auth.request<boolean>({
      url: '/system/user/profile/update-password',
      method: 'PUT',
      data: { oldPassword: oldPassword.value, newPassword: newPassword.value }
    })
    if (res.ok) {
      clearPasswordFields()
      passwordOk.value = true
    } else {
      passwordError.value = res.error ?? t('account.loginFailed')
    }
  } finally {
    changing.value = false
  }
}

/** 常规用户设置初始密码 / 两种身份都可验证码改密：复用文枢 reset-password（scene=23）。 */
async function changePasswordBySms(): Promise<void> {
  passwordError.value = ''
  passwordOk.value = false
  if (!mobile.value || !smsCode.value.trim() || !smsNewPassword.value) {
    passwordError.value = t('account.fillRequired')
    return
  }
  if (smsNewPassword.value !== smsConfirmPassword.value) {
    passwordError.value = t('account.passwordMismatch')
    return
  }
  changingSms.value = true
  try {
    const res = await window.auth.request<boolean>({
      url: '/system/auth/reset-password',
      method: 'POST',
      // request 代理自动带当前身份的 tenant-id 头；body 里塞 tenantId 后端 VO 不认，反而误导。
      data: {
        mobile: mobile.value,
        code: smsCode.value.trim(),
        password: smsNewPassword.value
      }
    })
    if (res.ok) {
      clearPasswordFields()
      stopTimer()
      passwordOk.value = true
    } else {
      passwordError.value = res.error ?? t('account.loginFailed')
    }
  } finally {
    changingSms.value = false
  }
}

function logout(): void {
  void window.auth.logout()
}

onBeforeUnmount(stopTimer)
</script>

<style scoped>
/* 设置页账号区：与登录卡同一套主题变量、控件尺寸与分区节奏。 */
.account-setting {
  max-width: 520px;
}

.logged-out {
  margin-top: 12px;
}

.profile {
  display: flex;
  align-items: center;
  gap: 14px;
  margin-top: 16px;
}

.avatar,
.avatar-img {
  width: 48px;
  height: 48px;
  border-radius: 50%;
  flex-shrink: 0;
  box-shadow: 0 0 0 3px var(--themeColor10);
}

.avatar {
  display: flex;
  align-items: center;
  justify-content: center;
  background: var(--themeColor, #409eff);
  color: #fff;
  font-size: 20px;
}

.avatar-img {
  background-size: cover;
  background-position: center;
}

.nickname {
  font-size: 16px;
  font-weight: 600;
  color: var(--editorColor80);
}

.detail {
  margin-top: 4px;
  font-size: 13px;
  color: var(--editorColor50, #888);
}

.notes {
  margin: 8px 0 12px;
  color: var(--editorColor50);
  font-size: 13px;
  line-height: 1.5;
}

.account-panel h6 {
  display: flex;
  align-items: center;
  gap: 8px;
  margin: 22px 0 12px;
  color: var(--editorColor80);
  font-size: 13px;
  font-weight: 600;
  line-height: 16px;
}

.account-panel h6::before {
  content: '';
  width: 3px;
  height: 14px;
  border-radius: 2px;
  background: var(--themeColor);
}

.account-panel :deep(.el-divider) {
  margin: 18px 0;
}

.password-form {
  max-width: 380px;
}

.account-panel :deep(.el-tabs__header) {
  margin: 0 0 16px;
}

.account-panel :deep(.el-tabs__nav-wrap::after) {
  height: 1px;
  background: var(--editorColor10);
}

.account-panel :deep(.el-tabs__item) {
  height: 36px;
  color: var(--editorColor50);
  font-size: 13px;
}

.account-panel :deep(.el-tabs__item.is-active) {
  color: var(--themeColor);
  font-weight: 500;
}

.account-panel :deep(.el-tabs__item.is-disabled) {
  color: var(--editorColor30);
}

.password-form :deep(.el-form-item) {
  margin-bottom: 16px;
}

.password-form :deep(.el-form-item__label) {
  padding: 0;
  margin-bottom: 6px;
  color: var(--editorColor60);
  font-size: 13px;
  line-height: 1.4;
}

.password-form :deep(.el-input__wrapper) {
  min-height: 38px;
  padding: 0 11px;
  border: 1px solid var(--editorColor10);
  border-radius: 8px;
  background: var(--inputBgColor) !important;
  box-shadow: none !important;
}

.password-form :deep(.el-input__wrapper.is-focus),
.password-form :deep(.el-input.is-focus .el-input__wrapper) {
  border-color: var(--themeColor);
  box-shadow: 0 0 0 3px var(--themeColor10) !important;
}

.password-form :deep(input.el-input__inner) {
  height: 36px;
  border: none !important;
  background: transparent !important;
  color: var(--editorColor80);
  font-size: 14px;
}

.password-form :deep(.el-input__prefix) {
  color: var(--editorColor40);
}

.password-form :deep(.el-button--primary),
.password-form :deep(.el-button--primary:hover),
.password-form :deep(.el-button--primary:focus) {
  color: var(--buttonPrimaryFontColor) !important;
  background: var(--buttonPrimaryBgColor) !important;
  border: var(--buttonPrimaryBorder) !important;
  box-shadow: none !important;
}

.password-form :deep(.el-button--primary:hover) {
  background: var(--buttonPrimaryBgColorHover) !important;
}

.password-form :deep(.account-submit) {
  width: 100%;
  max-width: 200px;
  height: 38px;
  margin-top: 4px;
  border-radius: 8px;
  font-size: 14px;
}

.dialog-body .code-row,
.code-row {
  display: flex;
  gap: 8px;
  width: 100%;
}

.code-row :deep(.el-input) {
  flex: 1;
}

.auth-error,
.auth-ok {
  margin: 4px 0 14px;
  padding: 8px 12px;
  border-radius: 8px;
  font-size: 12px;
  line-height: 1.5;
}

.auth-error {
  border: 1px solid rgba(245, 108, 108, 0.25);
  background: rgba(245, 108, 108, 0.08);
  color: var(--errorColor, #f56c6c);
}

.auth-ok {
  border: 1px solid var(--themeColor20);
  background: var(--themeColor10);
  color: var(--themeColor80);
}

.logout-btn {
  min-width: 96px;
  border-radius: 8px;
}

.logout-btn:hover {
  color: var(--deleteColor, #ff6969) !important;
}
</style>

<style>
/* 手机号弹窗 append-to-body 后 scoped 不穿透：用独立类整块承载，
   样式口径与登录卡 .login-card 一致（16px 圆角 / 主题变量 / 38px 控件）。 */
.wenlan-account-dialog.el-dialog {
  --el-bg-color: var(--floatBgColor);
  --el-bg-color-overlay: var(--floatBgColor);
  --el-fill-color-blank: var(--floatBgColor);
  --el-fill-color-light: var(--editorColor04);
  --el-text-color-primary: var(--editorColor80);
  --el-text-color-regular: var(--editorColor);
  --el-text-color-placeholder: var(--editorColor40);
  --el-border-color: var(--editorColor10);
  --el-border-color-light: var(--editorColor10);
  --el-color-primary: var(--themeColor);
  padding: 0;
  border: none;
  border-radius: 16px;
  background: var(--floatBgColor);
  box-shadow: 0 20px 60px rgba(0, 0, 0, 0.28);
  overflow: hidden;
}

.wenlan-account-dialog .el-dialog__header {
  padding: 20px 24px 12px;
  margin: 0;
}

.wenlan-account-dialog .el-dialog__title {
  color: var(--editorColor80);
  font-size: 16px;
  font-weight: 600;
  letter-spacing: 0.02em;
}

.wenlan-account-dialog .el-dialog__headerbtn {
  top: 14px;
  right: 16px;
  width: 28px;
  height: 28px;
}

.wenlan-account-dialog .el-dialog__headerbtn:hover .el-dialog__close {
  color: var(--themeColor);
}

.wenlan-account-dialog .el-dialog__body {
  padding: 0 24px 4px;
  color: var(--editorColor);
}

.wenlan-account-dialog .el-dialog__footer {
  padding: 14px 24px 20px;
  border-top: 1px solid var(--editorColor10);
}

.wenlan-account-dialog .el-dialog__footer .el-button {
  min-width: 80px;
  height: 36px;
  border-radius: 8px;
  font-size: 13px;
}

.wenlan-account-dialog .el-form-item {
  margin-bottom: 16px;
}

.wenlan-account-dialog .el-form-item__label {
  padding: 0;
  margin-bottom: 6px;
  color: var(--editorColor60);
  font-size: 13px;
  line-height: 1.4;
}

.wenlan-account-dialog .el-input__wrapper {
  min-height: 38px;
  padding: 0 11px;
  border: 1px solid var(--editorColor10);
  border-radius: 8px;
  background: var(--inputBgColor) !important;
  box-shadow: none !important;
}

.wenlan-account-dialog .el-input__wrapper.is-focus,
.wenlan-account-dialog .el-input.is-focus .el-input__wrapper {
  border-color: var(--themeColor);
  box-shadow: 0 0 0 3px var(--themeColor10) !important;
}

.wenlan-account-dialog input.el-input__inner {
  height: 36px;
  border: none !important;
  background: transparent !important;
  color: var(--editorColor80);
  font-size: 14px;
}

.wenlan-account-dialog .el-input__prefix {
  color: var(--editorColor40);
}

.wenlan-account-dialog .code-row .el-button {
  flex-shrink: 0;
  min-width: 96px;
  height: 38px;
  border-radius: 8px;
  font-size: 13px;
}

.wenlan-account-dialog .el-button--primary,
.wenlan-account-dialog .el-button--primary:hover,
.wenlan-account-dialog .el-button--primary:focus {
  color: var(--buttonPrimaryFontColor) !important;
  background: var(--buttonPrimaryBgColor) !important;
  border: var(--buttonPrimaryBorder) !important;
  box-shadow: none !important;
}

.wenlan-account-dialog .el-button--primary:hover {
  background: var(--buttonPrimaryBgColorHover) !important;
}
</style>
