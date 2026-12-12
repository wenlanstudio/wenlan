<template>
  <div class="account-bar">
    <login-dialog v-model="showLogin" />

    <!-- 教育用户绑定手机号：登录后可用手机号登录 / 找回密码 -->
    <el-dialog
      v-model="showBindMobile"
      width="360px"
      append-to-body
      :show-header="false"
      class="wenlan-bind-mobile"
    >
      <div class="bind-card">
        <h3 class="bind-title">
          {{ t('account.bindMobile') }}
        </h3>
        <p class="bind-sub">
          {{ t('account.bindMobileTip') }}
        </p>
        <el-form
          label-position="top"
          @submit.prevent="submitBindMobile"
        >
          <el-form-item :label="t('account.mobile')">
            <el-input
              v-model="bindMobile"
              inputmode="numeric"
              maxlength="11"
            />
          </el-form-item>
          <el-form-item :label="t('account.code')">
            <div class="bind-code-row">
              <el-input
                v-model="bindCode"
                inputmode="numeric"
                maxlength="6"
              />
              <el-button
                :disabled="bindCountdown > 0 || !/^1\d{10}$/.test(bindMobile.trim())"
                :loading="bindSending"
                @click="sendBindCode"
              >
                {{ bindCountdown > 0 ? `${bindCountdown}s` : t('account.sendCode') }}
              </el-button>
            </div>
          </el-form-item>
        </el-form>
        <el-alert
          v-if="bindError"
          :title="bindError"
          type="error"
          :closable="false"
          show-icon
        />
        <div class="bind-actions">
          <el-button @click="showBindMobile = false">
            {{ t('common.cancel') }}
          </el-button>
          <el-button
            type="primary"
            :loading="bindLoading"
            @click="submitBindMobile"
          >
            {{ t('common.ok') }}
          </el-button>
        </div>
      </div>
    </el-dialog>

    <!-- 左：用户头像（用户名称）／未登录的登录入口。空间足够时带名，窄栏只留头像。
         浏览器版登录在文枢登录页，账号栏只显示身份与退出，不提供登录入口。 -->
    <button
      v-if="!auth.state.loggedIn && !browserHost"
      class="account-entry"
      :title="t('account.login')"
      @click="showLogin = true"
    >
      <svg
        class="entry-icon"
        viewBox="0 0 24 24"
        width="15"
        height="15"
        fill="none"
        stroke="currentColor"
        stroke-width="1.8"
        stroke-linecap="round"
        stroke-linejoin="round"
      >
        <path d="M20 21v-2a4 4 0 0 0-4-4H8a4 4 0 0 0-4 4v2" />
        <circle
          cx="12"
          cy="7"
          r="4"
        />
      </svg>
      <span class="entry-label">{{ t('account.login') }}</span>
    </button>

    <el-dropdown
      v-else
      trigger="click"
      @command="onCommand"
    >
      <div
        class="account-user"
        :title="displayName"
      >
        <span
          v-if="avatarUrl"
          class="avatar-img"
          :style="{ backgroundImage: `url(${avatarUrl})` }"
        />
        <span
          v-else
          class="avatar"
        >{{ avatarText }}</span>
        <span class="nickname">{{ displayName }}</span>
      </div>
      <template #dropdown>
        <el-dropdown-menu>
          <!-- 双身份：列出已保存身份，当前打勾；借鉴 WorkBuddy 个人版/企业版切换 -->
          <template v-if="!browserHost && profiles.length > 0">
            <div class="identity-head">
              {{ t('account.switchIdentity') }}
            </div>
            <el-dropdown-item
              v-for="p in profiles"
              :key="p.key"
              :command="`profile:${p.key}`"
            >
              <span class="identity-row">
                <span class="identity-check">{{ p.active ? '✓' : '' }}</span>
                <span class="identity-name">{{ identityLabel(p) }}</span>
                <span
                  v-if="!p.active"
                  class="identity-remove"
                  :title="t('account.removeIdentity')"
                  @click.stop="onRemoveProfile(p.key, $event)"
                >×</span>
              </span>
            </el-dropdown-item>
            <el-dropdown-item
              command="add-identity"
              divided
            >
              {{ t('account.addIdentity') }}
            </el-dropdown-item>
          </template>
          <el-dropdown-item
            v-if="!browserHost && auth.state.loggedIn && showBindEntry"
            command="bind-mobile"
          >
            {{ t('account.bindMobile') }}
          </el-dropdown-item>
          <el-dropdown-item
            v-if="!auth.isStudent && !browserHost"
            command="publish"
            :divided="browserHost || profiles.length === 0"
          >
            {{ t('teaching.publish') }}
          </el-dropdown-item>
          <el-dropdown-item
            v-if="!browserHost"
            command="teaching-tab"
          >
            {{ t('teaching.tab') }}
          </el-dropdown-item>
          <el-dropdown-item
            command="logout"
            divided
          >
            {{ t('account.logout') }}
          </el-dropdown-item>
        </el-dropdown-menu>
      </template>
    </el-dropdown>

    <!-- 右组：更新图标 + 设置图标，成组靠右；永远纯图标。
         更新圆标有更新态才出现（下载/检查=百分数 busy 主题色，其余态箭头），
         点击开更新卡片（原始浮层设计）。 -->
    <div class="bar-right">
      <UpdateBadge
        v-if="updateVisible"
        @click="autoUpdates.openCard()"
      />
      <button
        class="gear-entry"
        :title="t('preferences.general.window.interfaceMode.geekGear')"
        @click="openPreferences"
      >
        <svg
          width="16"
          height="16"
          viewBox="0 0 24 24"
          fill="none"
          stroke="currentColor"
          stroke-width="1.8"
          stroke-linecap="round"
          stroke-linejoin="round"
        >
          <circle
            cx="12"
            cy="12"
            r="3"
          />
          <path d="M19.4 15a1.65 1.65 0 0 0 .33 1.82l.06.06a2 2 0 1 1-2.83 2.83l-.06-.06a1.65 1.65 0 0 0-1.82-.33 1.65 1.65 0 0 0-1 1.51V21a2 2 0 1 1-4 0v-.09A1.65 1.65 0 0 0 9 19.4a1.65 1.65 0 0 0-1.82.33l-.06.06a2 2 0 1 1-2.83-2.83l.06-.06a1.65 1.65 0 0 0 .33-1.82 1.65 1.65 0 0 0-1.51-1H3a2 2 0 1 1 0-4h.09A1.65 1.65 0 0 0 4.6 9a1.65 1.65 0 0 0-.33-1.82l-.06-.06a2 2 0 1 1 2.83-2.83l.06.06a1.65 1.65 0 0 0 1.82.33H9a1.65 1.65 0 0 0 1-1.51V3a2 2 0 1 1 4 0v.09a1.65 1.65 0 0 0 1 1.51 1.65 1.65 0 0 0 1.82-.33l.06-.06a2 2 0 1 1 2.83 2.83l-.06.06a1.65 1.65 0 0 0-.33 1.82V9a1.65 1.65 0 0 0 1.51 1H21a2 2 0 1 1 0 4h-.09a1.65 1.65 0 0 0-1.51 1z" />
        </svg>
      </button>
    </div>
  </div>
</template>

<script setup lang="ts">
import { computed, onMounted, ref, watch } from 'vue'
import { storeToRefs } from 'pinia'
import { t } from '@/i18n'
import type { AuthProfileView } from '@shared/types/auth'
import { isBrowserHost } from '@/util'
import { useAuthStore } from '@/store/auth'
import { useTeachingStore } from '@/store/teaching'
import { useLayoutStore } from '@/store/layout'
import { usePreferencesStore } from '@/store/preferences'
import { useAutoUpdatesStore } from '@/store/autoUpdates'
import LoginDialog from './loginDialog.vue'
import UpdateBadge from '@/components/updatePrompt/UpdateBadge.vue'

const auth = useAuthStore()
const { state } = storeToRefs(auth)
const autoUpdates = useAutoUpdatesStore()
const { stage } = storeToRefs(autoUpdates)

/** 浏览器版：账号栏只显示身份与退出；登录、发布、教学入口都在文枢侧。设置齿轮照常显示。 */
const browserHost = isBrowserHost

const updateVisible = computed(() => stage.value !== 'idle')

const openPreferences = (): void => {
  // 桌面版开独立设置窗；浏览器版由桥接开同页浮层（编辑器不卸载）
  window.electron.ipcRenderer.send('mt::open-setting-window')
}

const showLogin = ref(false)
const profiles = ref<AuthProfileView[]>([])
// 绑定手机号：登录后可用手机号登录/找回密码（常规身份本就是手机号账号，入口对两者都可用）
const showBindEntry = computed(() => state.value.loggedIn)
const showBindMobile = ref(false)
const bindMobile = ref('')
const bindCode = ref('')
const bindError = ref('')
const bindLoading = ref(false)
const bindSending = ref(false)
const bindCountdown = ref(0)
let bindTimer: ReturnType<typeof setInterval> | null = null

onMounted(() => {
  void auth.init()
  auth.listen()
  void loadProfiles()
})

// 登录/切换/退出后登录态变化，同步刷新身份列表
watch(() => state.value.loggedIn, () => { void loadProfiles() })

async function loadProfiles(): Promise<void> {
  if (browserHost) return
  try {
    profiles.value = await window.auth.listProfiles()
  } catch {
    profiles.value = []
  }
}

function identityLabel(profile: AuthProfileView): string {
  const kind = profile.kind === 'education'
    ? t('account.educationIdentity')
    : t('account.regularIdentity')
  const name = profile.user?.nickname || profile.user?.username || ''
  return name ? `${kind} · ${name}` : kind
}

const displayName = computed(() => state.value.user?.nickname || state.value.user?.username || '')

const avatarUrl = computed(() => state.value.user?.avatar || '')

const avatarText = computed(() => {
  const name = state.value.user?.nickname || state.value.user?.username || '?'
  return name.slice(0, 1).toUpperCase()
})

async function onCommand(command: string): Promise<void> {
  if (command === 'logout') {
    void window.auth.logout()
  } else if (command === 'bind-mobile') {
    bindMobile.value = ''
    bindCode.value = ''
    bindError.value = ''
    showBindMobile.value = true
  } else if (command === 'add-identity') {
    showLogin.value = true
  } else if (command.startsWith('profile:')) {
    const key = command.slice('profile:'.length)
    const res = await window.auth.switchProfile(key)
    if (res.ok) void loadProfiles()
  } else if (command === 'publish') {
    if (auth.isStudent) return
    useTeachingStore().openPublish()
  } else if (command === 'teaching-tab') {
    useLayoutStore().SET_LAYOUT({ sidebarTab: 'teaching', showSideBar: true })
  }
}

async function onRemoveProfile(key: string, event: MouseEvent): Promise<void> {
  event.preventDefault()
  event.stopPropagation()
  await window.auth.removeProfile(key)
  await loadProfiles()
}

/** 绑定手机号：发码走匿名通道（scene=21），但绑定接口经 request 代理带 token。 */
async function sendBindCode(): Promise<void> {
  bindError.value = ''
  const mobile = bindMobile.value.trim()
  if (!/^1\d{10}$/.test(mobile)) {
    bindError.value = t('account.fillRequired')
    return
  }
  const tenantId = state.value.tenantId ?? 1
  bindSending.value = true
  try {
    // scene=22（待绑号码通常未注册）；绑定接口用同一 scene 校验验证码
    const res = await window.auth.sendSmsCode({ mobile, scene: 22, tenantId })
    if (res.ok) {
      bindCountdown.value = 60
      bindTimer = setInterval(() => {
        bindCountdown.value -= 1
        if (bindCountdown.value <= 0 && bindTimer) {
          clearInterval(bindTimer)
          bindTimer = null
        }
      }, 1000)
    } else {
      bindError.value = res.error ?? t('account.loginFailed')
    }
  } finally {
    bindSending.value = false
  }
}

async function submitBindMobile(): Promise<void> {
  bindError.value = ''
  const mobile = bindMobile.value.trim()
  if (!/^1\d{10}$/.test(mobile) || !bindCode.value.trim()) {
    bindError.value = t('account.fillRequired')
    return
  }
  bindLoading.value = true
  try {
    const res = await window.auth.request({
      url: '/system/auth/bind-mobile',
      method: 'POST',
      data: { mobile, code: bindCode.value.trim() }
    })
    if (res.ok) {
      showBindMobile.value = false
      bindMobile.value = ''
      bindCode.value = ''
    } else {
      bindError.value = res.error ?? t('account.loginFailed')
    }
  } finally {
    bindLoading.value = false
  }
}
</script>

<style scoped>
/* 两组布局（用户裁决）：左=用户头像(名称，恒显示)；右=更新图标+设置图标成组。
   更新与设置永不显示文字，宽度语义恒定。 */
.account-bar {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 4px;
  padding: 6px 8px;
  border-top: 1px solid var(--sideBarBorderColor, #e4e4e4);
}

.bar-right {
  display: flex;
  align-items: center;
  gap: 4px;
  flex-shrink: 0;
}

.account-entry {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  height: 28px;
  padding: 0 10px;
  border: none;
  border-radius: 6px;
  background: transparent;
  color: var(--editorColor, #333);
  cursor: pointer;
  font-size: 13px;
  white-space: nowrap;
  overflow: hidden;
}

.account-entry:hover {
  background: var(--sideBarItemHoverBg, rgba(0, 0, 0, 0.05));
}

.gear-entry {
  display: flex;
  align-items: center;
  justify-content: center;
  flex-shrink: 0;
  width: 28px;
  height: 28px;
  padding: 0;
  border: none;
  border-radius: 6px;
  background: transparent;
  color: var(--editorColor50, #888);
  cursor: pointer;
}

.gear-entry:hover {
  background: var(--sideBarItemHoverBg, rgba(0, 0, 0, 0.05));
  color: var(--editorColor, #333);
}

.entry-icon {
  color: var(--editorColor50, #888);
  flex-shrink: 0;
}

.account-user {
  display: inline-flex;
  align-items: center;
  gap: 8px;
  height: 28px;
  padding: 2px 6px;
  border-radius: 6px;
  cursor: pointer;
  overflow: hidden;
  /* 让位右组（更新+齿轮）：空间不足时整组收缩，昵称省略但恒显示。 */
  min-width: 0;
  flex-shrink: 1;
}

.account-user:hover {
  background: var(--sideBarItemHoverBg, rgba(0, 0, 0, 0.05));
}

.avatar {
  display: flex;
  align-items: center;
  justify-content: center;
  width: 24px;
  height: 24px;
  border-radius: 50%;
  background: var(--themeColor, #409eff);
  color: #fff;
  font-size: 12px;
  flex-shrink: 0;
}

.avatar-img {
  width: 24px;
  height: 24px;
  border-radius: 50%;
  background-size: cover;
  background-position: center;
  flex-shrink: 0;
}

.nickname {
  flex: 0 1 auto;
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  color: var(--editorColor, #333);
  font-size: 13px;
}

.identity-head {
  padding: 6px 12px 4px;
  color: var(--editorColor40, #999);
  font-size: 12px;
}

.identity-row {
  display: inline-flex;
  align-items: center;
  gap: 8px;
  width: 100%;
  white-space: nowrap;
}

.identity-check {
  width: 14px;
  color: var(--themeColor, #409eff);
  font-size: 13px;
}

.identity-name {
  flex: 1;
  overflow: hidden;
  text-overflow: ellipsis;
}

.identity-remove {
  padding: 0 4px;
  color: var(--editorColor40, #999);
  font-size: 15px;
  cursor: pointer;
}

.identity-remove:hover {
  color: var(--editorColor80, #333);
}

.bind-card {
  padding: 22px 24px 20px;
  background: var(--floatBgColor);
  color: var(--editorColor);
}

.bind-title {
  margin: 0;
  font-size: 16px;
  font-weight: 600;
}

.bind-sub {
  margin: 6px 0 18px;
  color: var(--editorColor50);
  font-size: 12px;
}

.bind-code-row {
  display: flex;
  gap: 8px;
  width: 100%;
}

.bind-code-row :deep(.el-input) {
  flex: 1;
}

.bind-actions {
  display: flex;
  gap: 10px;
  margin-top: 16px;
}

.bind-actions :deep(.el-button) {
  flex: 1;
}
</style>
