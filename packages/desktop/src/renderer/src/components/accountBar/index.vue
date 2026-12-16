<template>
  <div class="account-bar">
    <login-dialog v-model="showLogin" />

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
      popper-class="wenlan-account-menu"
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
              :class="{ 'identity-active': p.active }"
            >
              <span class="identity-row">
                <span class="identity-check">
                  <el-icon v-if="p.active"><Check /></el-icon>
                </span>
                <span class="identity-name">{{ identityLabel(p) }}</span>
                <span
                  v-if="!p.active"
                  class="identity-remove"
                  :title="t('account.removeIdentity')"
                  @click.stop="onRemoveProfile(p.key, $event)"
                >
                  <el-icon><Close /></el-icon>
                </span>
              </span>
            </el-dropdown-item>
            <el-dropdown-item
              command="add-identity"
              divided
            >
              <el-icon><Plus /></el-icon>
              {{ t('account.addIdentity') }}
            </el-dropdown-item>
          </template>
          <!-- 菜单只保留身份切换与退出：发布走文档右键 / 命令面板 / 状态栏，
               教学走右侧边栏「教学」Tab，避免这里的泛化入口产生歧义。 -->
          <el-dropdown-item
            class="menu-danger"
            command="logout"
            :divided="profiles.length > 0"
          >
            <el-icon><SwitchButton /></el-icon>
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
import { Check, Close, Plus, SwitchButton } from '@element-plus/icons-vue'
import { t } from '@/i18n'
import type { AuthProfileView } from '@shared/types/auth'
import { isBrowserHost } from '@/util'
import { useAuthStore } from '@/store/auth'
import { usePreferencesStore } from '@/store/preferences'
import { useAutoUpdatesStore } from '@/store/autoUpdates'
import { cloudDocsApi } from '@/services/cloudDocs'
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

onMounted(() => {
  void auth.init()
  auth.listen()
  void loadProfiles()
})

// 登录/切换/退出后同步刷新身份列表。必须同时盯 profileKey：
// 「已登录时再登录其他身份」时 loggedIn 是 true→true，只盯它会让下拉停留在旧快照，
// 新身份要等手动切换一次（profileKey 变化）才出现。
watch(() => state.value.loggedIn, () => { void loadProfiles() })
watch(() => state.value.profileKey, () => { void loadProfiles() })
// 换绑手机号后 main 会刷新 user 快照（常规用户 username/nickname 跟着新号变）。
// 下拉里的身份名取自 profiles 持久化快照，user 变了也要重新拉一次，否则还显示旧号。
watch(() => state.value.user, () => { void loadProfiles() })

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
  const name = state.value.user?.nickname || state.value.user?.username || ''
  return name ? name.slice(0, 1).toUpperCase() : '用'
})

async function onCommand(command: string): Promise<void> {
  if (command === 'logout') {
    void (async() => {
      // 云文档先落库再登出（cloud-docs-local §4.3）：此刻 token 尚有效，
      // 未保存正文还能救回；登出后再保存必然 401。
      await cloudDocsApi.prepareLogout()
      await window.auth.logout()
    })()
  } else if (command === 'add-identity') {
    showLogin.value = true
  } else if (command.startsWith('profile:')) {
    const key = command.slice('profile:'.length)
    const res = await window.auth.switchProfile(key)
    if (res.ok) void loadProfiles()
  }
}

async function onRemoveProfile(key: string, event: MouseEvent): Promise<void> {
  event.preventDefault()
  event.stopPropagation()
  await window.auth.removeProfile(key)
  await loadProfiles()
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

</style>

<style>
/* 菜单被 teleport 到 body，拿不到组件 scoped 作用域：整块用独立类承载。
   视觉语言与登录卡一致（主题变量 / 14px 圆角 / 浮层阴影 / 8px 菜单项圆角）。 */
.wenlan-account-menu.el-popper {
  --el-bg-color-overlay: var(--floatBgColor);
  --el-text-color-regular: var(--editorColor);
  --el-fill-color-light: var(--floatHoverColor);
  --el-color-primary: var(--themeColor);
  min-width: 236px;
  padding: 6px;
  border: 1px solid var(--editorColor10);
  border-radius: 14px;
  background: var(--floatBgColor);
  box-shadow: var(--floatShadow);
}

.wenlan-account-menu.el-popper .el-dropdown-menu__item {
  display: flex;
  align-items: center;
  gap: 10px;
  min-height: 34px;
  margin: 2px 0;
  padding: 0 10px;
  border-radius: 8px;
  color: var(--editorColor);
  font-size: 13px;
  line-height: 34px;
  transition: background 0.15s ease, color 0.15s ease;
}

.wenlan-account-menu.el-popper .el-dropdown-menu__item:not(.is-disabled):hover {
  background: var(--floatHoverColor);
  color: var(--themeColor);
}

.wenlan-account-menu.el-popper .el-dropdown-menu__item .el-icon {
  color: var(--editorColor50);
  font-size: 15px;
}

.wenlan-account-menu.el-popper .el-dropdown-menu__item:not(.is-disabled):hover .el-icon {
  color: var(--themeColor);
}

.wenlan-account-menu.el-popper .el-dropdown-menu__item--divided {
  margin-top: 8px;
  border-top: 1px solid var(--editorColor10);
}

/* Element 默认在分隔线上盖一段背景白条，圆角浮层里不需要。 */
.wenlan-account-menu.el-popper .el-dropdown-menu__item--divided::before {
  display: none;
}

.wenlan-account-menu.el-popper .el-dropdown-menu__item.identity-active,
.wenlan-account-menu.el-popper .el-dropdown-menu__item.identity-active .el-icon {
  background: var(--themeColor10);
  color: var(--themeColor);
  font-weight: 500;
}

.wenlan-account-menu .identity-head {
  display: flex;
  align-items: center;
  gap: 7px;
  padding: 6px 10px 8px;
  color: var(--editorColor40);
  font-size: 11px;
  font-weight: 500;
  letter-spacing: 0.08em;
}

.wenlan-account-menu .identity-head::before {
  content: '';
  width: 3px;
  height: 11px;
  border-radius: 2px;
  background: var(--themeColor);
}

.wenlan-account-menu .identity-row {
  display: inline-flex;
  align-items: center;
  gap: 8px;
  width: 100%;
  white-space: nowrap;
}

.wenlan-account-menu .identity-check {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  flex-shrink: 0;
  width: 18px;
  height: 18px;
  border-radius: 50%;
  color: var(--themeColor);
  font-size: 13px;
}

.wenlan-account-menu .identity-name {
  flex: 1;
  overflow: hidden;
  text-overflow: ellipsis;
}

.wenlan-account-menu .identity-remove {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 20px;
  height: 20px;
  border-radius: 5px;
  color: var(--editorColor40);
  font-size: 14px;
  opacity: 0;
  transition: opacity 0.15s ease, background 0.15s ease, color 0.15s ease;
}

.wenlan-account-menu .el-dropdown-menu__item:hover .identity-remove {
  opacity: 1;
}

.wenlan-account-menu .identity-remove:hover {
  background: rgba(255, 105, 105, 0.12);
  color: var(--deleteColor, #ff6969);
}

.wenlan-account-menu.el-popper .menu-danger,
.wenlan-account-menu.el-popper .menu-danger .el-icon {
  color: var(--deleteColor, #ff6969);
}

.wenlan-account-menu.el-popper .menu-danger:not(.is-disabled):hover,
.wenlan-account-menu.el-popper .menu-danger:not(.is-disabled):hover .el-icon {
  background: rgba(255, 105, 105, 0.12);
  color: var(--deleteColor, #ff6969);
}
</style>
