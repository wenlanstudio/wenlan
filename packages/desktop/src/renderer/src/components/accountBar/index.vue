<template>
  <div class="account-bar">
    <login-dialog v-model="showLogin" />

    <!-- 左：用户头像（用户名称）／未登录的登录入口。空间足够时带名，窄栏只留头像。 -->
    <button
      v-if="!auth.state.loggedIn"
      class="account-entry"
      :class="{ 'icon-only': compactSide }"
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
      <span
        v-if="!compactSide"
        class="entry-label"
      >{{ t('account.login') }}</span>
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
        <span
          v-if="!compactSide"
          class="nickname"
        >{{ displayName }}</span>
      </div>
      <template #dropdown>
        <el-dropdown-menu>
          <el-dropdown-item
            v-if="!auth.isStudent"
            command="publish"
          >
            {{ t('teaching.publish') }}
          </el-dropdown-item>
          <el-dropdown-item command="teaching-tab">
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

    <!-- 中：更新入口圆标（ZCode/workbuddy 式侧栏底部）。永远纯图标——下载/检查中
         显示百分数（busy 主题色），其余态箭头；点击开更新卡片（原始浮层设计）。
         有更新态才出现，无更新时该位空缺，剩余两项仍均匀分布。 -->
    <UpdateBadge
      v-if="updateVisible"
      class="middle-badge"
      @click="autoUpdates.openCard()"
    />

    <!-- 右：设置齿轮。常驻、永远纯图标（ZCode 式）。 -->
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
</template>

<script setup lang="ts">
import { computed, onMounted, ref } from 'vue'
import { storeToRefs } from 'pinia'
import { t } from '@/i18n'
import { useAuthStore } from '@/store/auth'
import { useTeachingStore } from '@/store/teaching'
import { useLayoutStore } from '@/store/layout'
import { usePreferencesStore } from '@/store/preferences'
import { useAutoUpdatesStore } from '@/store/autoUpdates'
import LoginDialog from './loginDialog.vue'
import UpdateBadge from '@/components/updatePrompt/UpdateBadge.vue'

const auth = useAuthStore()
const { state } = storeToRefs(auth)
const layoutStore = useLayoutStore()
const autoUpdates = useAutoUpdatesStore()
const { stage } = storeToRefs(autoUpdates)

// 窄侧栏（<240）下头像区图标化：昵称/文案藏进 tooltip，空间让给文件树。
const compactSide = computed(() => {
  const width = layoutStore.effectiveSideBarWidth
  return width > 0 && width < 240
})

const updateVisible = computed(() => stage.value !== 'idle')

const openPreferences = (): void => {
  window.electron.ipcRenderer.send('mt::open-setting-window')
}

const showLogin = ref(false)

onMounted(() => {
  void auth.init()
  auth.listen()
})

const displayName = computed(() => state.value.user?.nickname || state.value.user?.username || '')

const avatarUrl = computed(() => state.value.user?.avatar || '')

const avatarText = computed(() => {
  const name = state.value.user?.nickname || state.value.user?.username || '?'
  return name.slice(0, 1).toUpperCase()
})

function onCommand(command: string): void {
  if (command === 'logout') {
    void window.auth.logout()
  } else if (command === 'publish') {
    if (auth.isStudent) return
    useTeachingStore().openPublish()
  } else if (command === 'teaching-tab') {
    useLayoutStore().SET_LAYOUT({ sidebarTab: 'teaching', showSideBar: true })
  }
}
</script>

<style scoped>
/* 三件套（头像区/更新圆标/齿轮）均匀分布——与 zcode/workbuddy 侧栏底部同范式；
   更新与设置永不显示文字，宽度语义恒定。 */
.account-bar {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 4px;
  padding: 6px 8px;
  border-top: 1px solid var(--sideBarBorderColor, #e4e4e4);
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

.account-entry.icon-only {
  width: 28px;
  padding: 0;
  justify-content: center;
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
  min-width: 0;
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
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  color: var(--editorColor, #333);
  font-size: 13px;
}
</style>
