<template>
  <div
    v-show="showSideBar && !hidden"
    ref="sideBar"
    class="side-bar"
    :class="{ 'is-geek': interfaceMode === 'geek' }"
    :style="[{ paddingTop: topInset }, { width: `${finalSideBarWidth}px` }]"
  >
    <div class="side-bar-tabs">
      <div
        v-for="entry of visibleTabs"
        :key="entry.id"
        class="tab"
        :class="{ active: entry.id === sidebarTab }"
        @click="handleTabClick(entry.id)"
      >
        {{ entry.label() }}
      </div>
    </div>
    <div class="side-bar-content mt-scroll-area">
      <tree
        v-if="sidebarTab === 'files'"
        :project-tree="projectTree"
      />
      <toc v-else-if="sidebarTab === 'toc'" />
      <teaching-tree v-else-if="sidebarTab === 'teaching' && authState.loggedIn" />
    </div>
    <account-bar />
    <div
      ref="dragBar"
      class="drag-bar"
    />
  </div>
</template>

<script setup lang="ts">
import { ref, computed, onMounted, nextTick, watch } from 'vue'
import { useLayoutStore, type SidebarTab } from '@/store/layout'
import { usePreferencesStore } from '@/store/preferences'
import { useProjectStore } from '@/store/project'
import { useAuthStore } from '@/store/auth'
import { shouldShowInAppTitleBar } from '@/components/titleBar/visibility'
import { t } from '@/i18n'
import { isMac } from '@/util'

import Tree from './tree.vue'
import Toc from './toc.vue'
import TeachingTree from './teachingTree.vue'
import AccountBar from '../accountBar/index.vue'
import { storeToRefs } from 'pinia'

/** 沉浸式放映时由 app.vue 传入：只隐藏显示层，不改 showSideBar 用户偏好。 */
const props = defineProps<{ hidden?: boolean }>()

const layoutStore = useLayoutStore()
const preferencesStore = usePreferencesStore()
const projectStore = useProjectStore()

const sideBar = ref<HTMLDivElement | null>(null)
const dragBar = ref<HTMLDivElement | null>(null)

// 拖拽中的实时宽度提升到 layout store（sideBarWidthLive）：跟随侧栏宽度的浮层
// （更新卡片、标题栏 CSS var）才能逐帧跟手，而不是等 mouseUp 提交后才跳变。
const { sidebarTab, showSideBar, sideBarWidth, sideBarWidthLive } = storeToRefs(layoutStore)

const { projectTree } = storeToRefs(projectStore)
const { titleBarStyle, interfaceMode } = storeToRefs(preferencesStore)

// The in-app title bar is `position: fixed` across the *whole window width*, so
// it overlays this column's top too — inset everything below it, here, instead
// of leaving every panel to invent its own clearance.
// geek 模式刻意通顶（菜单栏隐藏），不给顶部留白。
const topInset = computed<string>(() =>
  interfaceMode.value !== 'geek' && shouldShowInAppTitleBar(titleBarStyle.value, isMac)
    ? 'var(--titleBarHeight)'
    : '0px'
)

// Typora-style sidebar: the two content tabs are drawn on the panel itself,
// there is no icon strip left to switch panels or open the settings window.
const sideBarTabs: { id: SidebarTab; label: () => string }[] = [
  { id: 'files', label: () => t('sideBar.tabs.files') },
  { id: 'toc', label: () => t('sideBar.tabs.outline') },
  { id: 'teaching', label: () => t('teaching.tab') }
]

// 未登录的实例表面零教学概念（N1）：「教学」tab 只在登录后出现。
const { state: authState, ready: authReady } = storeToRefs(useAuthStore())
const visibleTabs = computed(() =>
  sideBarTabs.filter((entry) => entry.id !== 'teaching' || authState.value.loggedIn)
)

// 确知未登录（登录态已恢复完）时，把停在「教学」上的选中态落回「文件」。
// 恢复完成前不动，免得重启时持久化的「教学」被抢先改掉。
watch(
  () => [authReady.value, authState.value.loggedIn, sidebarTab.value] as const,
  ([ready, loggedIn, tab]) => {
    if (ready && !loggedIn && tab === 'teaching') {
      layoutStore.SET_LAYOUT({ sidebarTab: 'files' })
    }
  },
  { immediate: true }
)

const finalSideBarWidth = computed<number>(() => {
  if (!showSideBar.value || props.hidden) return 0
  const width = sideBarWidthLive.value ?? +sideBarWidth.value
  return Math.min(Math.max(width, 220), 480)
})

onMounted(() => {
  nextTick(() => {
    const dragBarEl = dragBar.value
    if (!dragBarEl) return
    let startX = 0
    let currentSideBarWidth = +sideBarWidth.value
    let startWidth = currentSideBarWidth

    const mouseUpHandler = (): void => {
      document.removeEventListener('mousemove', mouseMoveHandler, false)
      document.removeEventListener('mouseup', mouseUpHandler, false)
      document.body.style.cursor = ''
      document.body.style.userSelect = ''
      dragBarEl.classList.remove('dragging')
      const width = Math.min(Math.max(currentSideBarWidth, 220), 480)
      layoutStore.CHANGE_SIDE_BAR_WIDTH(width)
    }

    const mouseMoveHandler = (event: MouseEvent): void => {
      const offset = event.clientX - startX
      currentSideBarWidth = startWidth + offset
      sideBarWidthLive.value = currentSideBarWidth
    }

    const mouseDownHandler = (event: MouseEvent): void => {
      // 透明手柄的 mousedown 不拦默认行为会在下方侧栏内容里起原生文本选区；
      // 拦掉 + 拖拽期间禁选，松手恢复（与右栏拖拽手柄一致）。
      event.preventDefault()
      startX = event.clientX
      startWidth = +sideBarWidth.value
      document.body.style.cursor = 'col-resize'
      document.body.style.userSelect = 'none'
      dragBarEl.classList.add('dragging')
      document.addEventListener('mousemove', mouseMoveHandler, false)
      document.addEventListener('mouseup', mouseUpHandler, false)
    }

    dragBarEl.addEventListener('mousedown', mouseDownHandler, false)
  })
})

const handleTabClick = (id: SidebarTab): void => {
  layoutStore.SET_LAYOUT({ sidebarTab: id })
}
</script>

<style scoped>
.side-bar {
  display: flex;
  flex-direction: column;
  flex-shrink: 0;
  flex-grow: 0;
  width: 280px;
  /* 高度跟着 `.body-row` 走（= 视口 − title-bar），不要用 100vh：裸 100vh 会连
     title-bar 一起算进来。侧栏是 .body-row 的贯穿列，天然从 title-bar 下方一路
     伸到窗口底边（覆盖 status-bar / exec-panel 的左侧），无需再溢出或缩进。 */
  height: 100%;
  min-height: 0;
  min-width: 220px;
  /* `height: 100%` 加上 title-bar inset 仍不能超出视口。 */
  box-sizing: border-box;
  position: relative;
  color: var(--sideBarColor);
  user-select: none;
  background: var(--sideBarBgColor);
  border-right: 1px solid var(--itemBgColor);
}

.side-bar-tabs {
  display: flex;
  justify-content: center;
  gap: 32px;
  padding: 10px 12px 0;
  flex-shrink: 0;
}

.side-bar-tabs .tab {
  font-size: 13px;
  color: var(--sideBarColor);
  opacity: 0.6;
  cursor: pointer;
  padding-bottom: 6px;
  border-bottom: 2px solid transparent;
}

.side-bar-tabs .tab:hover {
  opacity: 0.9;
}

.side-bar-tabs .tab.active {
  opacity: 1;
  font-weight: 600;
  color: var(--editorColor);
  border-bottom-color: var(--editorColor);
}

/* geek 模式两栏通顶（topInset=0），tabs 直接贴在窗口顶边。标题栏在 geek 下
   只覆盖主列（见 titleBar 的 .title-bar.is-geek），侧栏顶部不再是 OS 拖动热区，
   所以这里只需给左上角「文」字开关让位，不再需要 z-index / no-drag 那套
   打不穿 app-region 的补丁。 */
.side-bar.is-geek .side-bar-tabs {
  /* 文按钮占 x=10~40，容器 border box 从 x=46 起。 */
  margin-left: 46px;
  padding-left: 0;
  /* gap 减半，配合下方 tab 左右各 8px padding，视觉文字间距不变（16+8+8=32），
     但每个 tab 的可点宽度多出 16px。 */
  gap: 16px;
}
/* 扩大 tab 的可点热区（原来只能点中文字本身）。 */
.side-bar.is-geek .side-bar-tabs .tab {
  padding-left: 8px;
  padding-right: 8px;
}

.side-bar-content {
  flex: 1;
  overflow: hidden;
}

.drag-bar {
  position: absolute;
  top: 0;
  right: 0;
  bottom: 0;
  height: 100%;
  width: 3px;
  cursor: col-resize;
}

/* 与右栏拖拽手柄同一套视觉：一条渐显的细线，hover / dragging 都高亮。
   原来用的是 border-right + 无过渡，与右栏的半透明色块手感不一致。 */
.drag-bar::after {
  content: '';
  position: absolute;
  right: 0;
  top: 0;
  bottom: 0;
  width: 2px;
  background: transparent;
  transition: background 0.15s ease;
}

.drag-bar:hover::after,
.drag-bar.dragging::after {
  background: var(--themeColor, #409eff);
}
</style>
