<template>
  <div
    v-show="showSideBar && !hidden"
    ref="sideBar"
    class="side-bar"
    :class="{ 'is-geek': interfaceMode === 'geek' }"
    :style="[{ paddingTop: topInset }, { width: `${finalSideBarWidth}px` }]"
  >
    <div class="side-bar-tabs">
      <!-- 极客布局：左上角「文」与 tab 图标同排平级、等距分布。
           侧栏收起时本组件整体不渲染，入口交回标题栏（见 titleBar 的 left-toolbar）。 -->
      <menu-bar v-if="isGeek && showSideBar && !hidden" />
      <div
        v-for="entry of visibleTabs"
        :key="entry.id"
        class="tab"
        :class="{ active: entry.id === activeTab, 'is-right': pinOutlineRight && entry.id === 'toc' }"
        :title="entry.label()"
        :aria-label="entry.label()"
        :data-tab="entry.id"
        role="button"
        @click="handleTabClick(entry.id)"
      >
        <!-- 图标替文字：侧栏窄，四个文字 tab 挤在一起读不清；文字退到 title 悬停提示 -->
        <svg
          class="tab-icon"
          viewBox="0 0 16 16"
          fill="none"
          stroke="currentColor"
          stroke-width="1.2"
          stroke-linecap="round"
          stroke-linejoin="round"
          aria-hidden="true"
        >
          <path :d="TAB_ICONS[entry.id]" />
        </svg>
      </div>
    </div>
    <div class="side-bar-content mt-scroll-area">
      <!-- cloudTabVisible 守卫与 teaching 行同款：持久化 cloud 选中态在未登录的
           短暂窗口里不挂 cloudTree（它的回落由下方 watch 落回「文件」）。 -->
      <cloud-tree v-if="activeTab === 'cloud' && cloudTabVisible" />
      <tree
        v-else-if="activeTab === 'files'"
        :project-tree="projectTree"
      />
      <toc v-else-if="activeTab === 'toc'" />
      <teaching-tree v-else-if="activeTab === 'teaching' && isEducationAccount" />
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
import { isMac, isBrowserHost } from '@/util'

import Tree from './tree.vue'
import Toc from './toc.vue'
import TeachingTree from './teachingTree.vue'
import CloudTree from './cloudTree.vue'
import AccountBar from '../accountBar/index.vue'
import MenuBar from '../titleBar/menuBar.vue'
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

const isGeek = computed(() => interfaceMode.value === 'geek')

// Typora-style sidebar: the two content tabs are drawn on the panel itself,
// there is no icon strip left to switch panels or open the settings window.
// 「大纲」排在末位：它与内容类 tab（文件 / 云文档 / 教学）不同性质，
// 单独推到侧栏最右（见 .tab.is-right）。
const sideBarTabs: { id: SidebarTab; label: () => string }[] = [
  { id: 'files', label: () => t('sideBar.tabs.files') },
  { id: 'cloud', label: () => '云文档' },
  { id: 'teaching', label: () => t('teaching.tab') },
  { id: 'toc', label: () => t('sideBar.tabs.outline') }
]

/**
 * tab 图标（16×16 线性图标，描边取 currentColor，跟随选中态变色）。
 * 文字标签保留在 title 悬停提示与 aria-label 里，不丢可读性。
 */
const TAB_ICONS: Record<SidebarTab, string> = {
  // 文件夹
  files: 'M1.8 4.6c0-.6.5-1.1 1.1-1.1h3l1.4 1.7h5.8c.6 0 1.1.5 1.1 1.1v5.5c0 .6-.5 1.1-1.1 1.1H2.9c-.6 0-1.1-.5-1.1-1.1z',
  // 云
  cloud: 'M4.8 12.3h6.3a2.7 2.7 0 0 0 .4-5.4 4.1 4.1 0 0 0-7.9.9A2.4 2.4 0 0 0 4.8 12.3z',
  // 大纲：三条带圆点的条目
  toc: 'M5.6 4h7.6M5.6 8h7.6M5.6 12h7.6M2.8 4h.01M2.8 8h.01M2.8 12h.01',
  // 教学：学士帽
  teaching: 'M8 2.6 1.6 5.8 8 9l6.4-3.2zM4 7.4v3.3c0 .8 1.8 1.6 4 1.6s4-.8 4-1.6V7.4'
}

// 「教学」tab 只给教育账号（tenant≠1 的师生）：常规用户自助注册也在登录态，
// 但他没有课程/教学数据，看到 tab 只会点进空面板。2026-12-13 修复（原仅判 loggedIn）。
const authStore = useAuthStore()
const { state: authState, ready: authReady, isEducationAccount } = storeToRefs(authStore)

/**
 * 浏览器宿主判定（cloud-docs-local §4.3）：侧栏整体裁剪只看宿主，
 * 不能再借 `!!window.cloudDocs`——本地版起注入云文档后该信号失效，
 * 否则本地版会被误判成浏览器版、文件/教学 tab 整体消失。
 */
const browserHost = isBrowserHost

/** 本地版云文档 tab 登录后显示（cloud-docs-local §4.3）；浏览器版恒显。 */
const cloudTabVisible = computed(
  () => browserHost || (authReady.value && authState.value.loggedIn)
)

const visibleTabs = computed(() => {
  if (browserHost) {
    // 浏览器版也提供教学 tab（查阅为主）：教育账号可看课程/讲义/发布物列表。
    // 云文档与大纲恒显；教学只对教育账号放行，常规用户点了只会见空面板。
    return sideBarTabs.filter(
      (entry) =>
        entry.id === 'cloud' ||
        entry.id === 'toc' ||
        (entry.id === 'teaching' && isEducationAccount.value)
    )
  }
  return sideBarTabs.filter(
    (entry) =>
      (entry.id !== 'teaching' || isEducationAccount.value) &&
      (entry.id !== 'cloud' || cloudTabVisible.value)
  )
})

/**
 * teaching tab 消失（登出或切到常规身份）时，选中态落回「文件」，
 * 避免 tab 已隐藏却仍停在 teaching 导致内容区空白。云文档 tab 同理：
 * 未登录不可见，选中态也落回（cloud-docs-local §4.3）。恢复完成前不动，
 * 免得重启时持久化的选中态被抢先改掉。
 */
watch(
  () =>
    [authReady.value, isEducationAccount.value, authState.value.loggedIn, sidebarTab.value] as const,
  ([ready, eduAccount, loggedIn, tab]) => {
    if (!ready) return
    if (!eduAccount && tab === 'teaching') {
      layoutStore.SET_LAYOUT({ sidebarTab: 'files' })
      return
    }
    if (!loggedIn && tab === 'cloud') {
      layoutStore.SET_LAYOUT({ sidebarTab: 'files' })
    }
  },
  { immediate: true }
)

/**
 * 「大纲」永远推到侧栏最右（两种宿主一致）：它是对当前文档的透视，
 * 与左侧「内容来源」类 tab（文件 / 云文档 / 教学）不同性质，分开放一眼分得开。
 */
const pinOutlineRight = true

/** 浏览器版：大纲保持大纲、教学（教育账号）保持教学，其余回落云文档避免空面板。 */
const activeTab = computed<SidebarTab>(() => {
  if (!browserHost) return sidebarTab.value
  if (sidebarTab.value === 'toc') return 'toc'
  if (sidebarTab.value === 'teaching' && isEducationAccount.value) return 'teaching'
  return 'cloud'
})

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
  /* 与极客视图统一：space-between 把四个 tab 等距铺满整行。原先 center
     配上大纲的 margin-left:auto 会让 auto 外边距吃掉全部剩余空间，
     前三个 tab 挤在左侧、大纲孤零零贴右，视觉上极不均匀。 */
  justify-content: space-between;
  gap: 0;
  padding: 10px 12px 0;
  flex-shrink: 0;
}

.side-bar-tabs .tab {
  display: flex;
  align-items: center;
  justify-content: center;
  padding: 2px 6px 6px;
  color: var(--sideBarColor);
  opacity: 0.6;
  cursor: pointer;
  border-bottom: 2px solid transparent;
}

.side-bar-tabs .tab-icon {
  display: block;
  width: 16px;
  height: 16px;
}

/* 「大纲」仍排在末位，但在普通视图下不再靠 auto 外边距顶到最右——
   全行交给 space-between 等距分布；极客视图沿用同为 space-between 的规则。 */
.side-bar-tabs .tab.is-right {
  margin-left: 0;
}

.side-bar-tabs .tab:hover {
  opacity: 0.9;
}

.side-bar-tabs .tab.active {
  opacity: 1;
  color: var(--editorColor);
  border-bottom-color: var(--editorColor);
}

/* geek 模式两栏通顶（topInset=0），tabs 直接贴在窗口顶边。「文」按钮已并入本行
   （见模板），整行就是一条等高的图标带：五个图标同基线、等距分布，
   不再需要给标题栏的「文」让位，也不需要 z-index / no-drag 那套补丁。 */
.side-bar.is-geek .side-bar-tabs {
  margin-left: 0;
  height: var(--titleBarHeight);
  padding: 0 10px;
  align-items: center;
  justify-content: space-between;
  gap: 0;
}
/* 极客行里靠 space-between 分布，auto 外边距会吃掉间距，撤掉。 */
.side-bar.is-geek .side-bar-tabs .tab.is-right {
  margin-left: 0;
}
/* 极客行等高：图标垂直居中，选中下划线落在行底。 */
.side-bar.is-geek .side-bar-tabs .tab {
  height: 100%;
  padding: 0 6px;
}
/* 「文」按钮与 tab 同盒模型（tab 带 2px 下边框），图标中线才能像素级对齐。 */
.side-bar.is-geek .side-bar-tabs :deep(.menu-bar-burger) {
  border-bottom: 2px solid transparent;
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

/* 三栏拖拽高亮统一为「薄荷绿纺锤线」：中段 2px 最粗最浓，沿椭圆曲线
   向两端平滑收细淡出（设计稿采样 #92e5d4，按用户反馈加深为 #6ed2bc）。
   默认隐藏，hover / dragging 才浮现，避免常驻绿线干扰阅读。右栏
   aiChatBar / vocabularyPanel 用同一套视觉，改这里时记得同步那两处。 */
.drag-bar::after {
  content: '';
  position: absolute;
  right: 0;
  top: 0;
  bottom: 0;
  width: 2px;
  background: linear-gradient(
    to bottom,
    rgba(110, 210, 188, 0.18) 0%,
    rgba(110, 210, 188, 1) 32%,
    rgba(110, 210, 188, 1) 68%,
    rgba(110, 210, 188, 0.18) 100%
  );
  clip-path: ellipse(50% 50% at 50% 50%);
  opacity: 0;
  transition: opacity 0.15s ease;
}

.drag-bar:hover::after,
.drag-bar.dragging::after {
  opacity: 1;
}
</style>
