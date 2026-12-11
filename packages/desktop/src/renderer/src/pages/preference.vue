<template>
  <div class="pref-container">
    <title-bar v-if="showCustomTitleBar" />
    <side-bar />
    <div
      class="pref-content"
      :class="{ frameless: titleBarStyle === 'custom' || isMac }"
    >
      <div
        v-if="!showCustomTitleBar"
        class="title-bar"
      />
      <router-view class="pref-setting" />
    </div>
  </div>
</template>

<script setup lang="ts">
import { computed, watch, onMounted, onUnmounted, nextTick } from 'vue'
import { usePreferencesStore } from '@/store/preferences'
import { storeToRefs } from 'pinia'
import TitleBar from '@/prefComponents/common/titlebar.vue'
import SideBar from '@/prefComponents/sideBar/index.vue'
import { addThemeStyle } from '@/util/theme'
import { DEFAULT_STYLE } from '@/config'
import { isMac } from '@/util'

/**
 * 页内锚点直达（站内问答的 ⚙ / 模型芯片 → AI 设置的「站内问答」或「模型」
 * 条目）：data-pref-anchor 标记条目，滚动到视口中央并闪一下主题色边框。
 * 分区切换后 router-view 异步挂载，锚点元素可能还没渲染——带重试。
 */
const flashAnchor = (el: HTMLElement): void => {
  el.scrollIntoView({ block: 'center', behavior: 'smooth' })
  el.classList.remove('pref-anchor-flash')
  // 强制回流让动画可重复触发。
  void el.offsetWidth
  el.classList.add('pref-anchor-flash')
  window.setTimeout(() => el.classList.remove('pref-anchor-flash'), 2000)
}

const focusAnchor = (anchor: string, attempts = 12): void => {
  if (!anchor) return
  const el = document.querySelector<HTMLElement>(
    `.pref-setting [data-pref-anchor="${anchor}"]`
  )
  if (el) {
    flashAnchor(el)
    return
  }
  if (attempts > 0) window.setTimeout(() => focusAnchor(anchor, attempts - 1), 250)
}

// Store
const preferencesStore = usePreferencesStore()

// Computed properties
const { theme, titleBarStyle } = storeToRefs(preferencesStore)

const showCustomTitleBar = computed<boolean>(() => {
  // Always show the custom title bar on macOS to provide a close button
  if (isMac) {
    return true
  }
  return titleBarStyle.value === 'custom'
})

// Watchers
watch(theme, (newValue, oldValue) => {
  if (newValue !== oldValue) {
    addThemeStyle(newValue)
  }
})

// Lifecycle
const onIpcFocusAnchor = (_event: unknown, anchor: unknown): void => {
  if (typeof anchor === 'string' && anchor) focusAnchor(anchor)
}

onMounted(() => {
  nextTick(() => {
    const state = window.marktext?.initialState ?? DEFAULT_STYLE
    addThemeStyle(state.theme ?? DEFAULT_STYLE.theme)

    preferencesStore.ASK_FOR_USER_PREFERENCE()
  })
  // 新建设置窗：锚点随 URL 进来；已开着的窗：走 IPC。
  const anchor = new URLSearchParams(window.location.search).get('anchor')
  if (anchor) focusAnchor(anchor)
  window.electron.ipcRenderer.on('settings::focus-anchor', onIpcFocusAnchor)
})

onUnmounted(() => {
  window.electron.ipcRenderer.removeAllListeners('settings::focus-anchor')
})
</script>

<style>
.pref-container {
  --prefSideBarWidth: 220px;

  width: 100vw;
  height: 100vh;
  max-width: 100vw;
  max-height: 100vh;
  position: fixed;
  top: 0;
  left: 0;
  display: flex;
  background: var(--editorBgColor);

  /* 锚点直达的落点提示：主题色描边闪一下，2s 后消退。 */
  & .pref-anchor-flash {
    animation: pref-anchor-flash 2s ease;
    border-radius: 6px;
  }

  & h1,
  & h2,
  & h3,
  & h4,
  & h5,
  & h6 {
    color: var(--editorColor);
    font-weight: 500;
    line-height: 1.4;
  }

  & h4 {
    margin: 0;
    font-size: 18px;
  }

  & h5 {
    font-size: 15px;
  }

  & h6 {
    font-size: 15px;
  }

  & .notes {
    display: block;
    margin: 8px 0 0;
    /* 配置项说明文本一律正体（原斜体观感不佳），颜色调浅一档。 */
    font-size: 12px;
    color: var(--editorColor50);
    /* A Windows path is one unbreakable token, so without this it widens `.pref-content`. */
    overflow-wrap: anywhere;
  }

  & .pref-content {
    position: relative;
    flex: 1;
    display: flex;
    flex-direction: column;
    max-width: calc(100vw - var(--prefSideBarWidth));
    & .title-bar {
      width: 100%;
      height: var(--titleBarHeight);
      position: fixed;
      top: 0;
      right: 0;
      -webkit-app-region: drag;
    }
    & .pref-setting {
      padding: 50px 40px;
      padding-top: var(--titleBarHeight);
      flex: 1;
      height: calc(100vh - var(--titleBarHeight));
      overflow: auto;
    }
    & span,
    & div,
    & h1,
    & h2,
    & h3,
    & h4,
    & h5,
    & h6 {
      user-select: none;
    }
  }
  & .pref-content.frameless .pref-setting {
    /* Move the scrollbar below the titlebar */
    margin-top: var(--titleBarHeight);
    padding-top: 0;
  }
}

@keyframes pref-anchor-flash {
  0%,
  60% {
    box-shadow: 0 0 0 2px var(--themeColor, #409eff);
  }

  100% {
    box-shadow: 0 0 0 2px transparent;
  }
}
</style>
