<template>
  <div>
    <div
      v-if="showTitleBar && !isGeek"
      class="title-bar-editor-bg"
      :class="{ 'tabs-visible': devMode }"
    />
    <div
      v-if="showTitleBar"
      ref="titleBarEl"
      class="title-bar"
      :class="[
        { active: active },
        { frameless: titleBarStyle === 'custom' },
        { isOsx: isOsx },
        { solid: !isGeek },
        { 'is-geek': isGeek },
        { 'is-browser': browserHost },
        { 'tabs-visible': devMode }
      ]"
    >
      <div
        class="title"
        :class="{ 'has-tabs': devMode && isGeek && hasCurrentFile }"
        @dblclick.stop="toggleMaxmizeOnMacOS"
      >
        <!-- 开发模式只在极客视图可用：标签条进标题栏空槽；普通视图/未开
             开发模式仍保留当前文件 dirty 圆点，标题栏中间不留空白。 -->
        <tabs
          v-if="devMode && isGeek && hasCurrentFile"
          in-title-bar
        />
        <span
          v-else
          class="save-dot"
          :class="{ show: !isSaved }"
        />
      </div>
      <!-- 极客布局下侧栏自带「文」按钮（与 tab 图标同排平级），侧栏可见时这里不再重复；
           侧栏收起后入口交回标题栏，保证随时能再打开侧栏。 -->
      <div
        v-if="showCustomTitleBar && !(isGeek && layoutStore.showSideBar)"
        class="left-toolbar title-no-drag"
      >
        <menu-bar />
      </div>
      <div
        v-if="titleBarStyle === 'custom' && !isFullScreen && !isOsx && !browserHost"
        class="right-toolbar"
        :class="[{ 'title-no-drag': titleBarStyle === 'custom' }]"
      >
        <div
          class="frameless-titlebar-button frameless-titlebar-close"
          @click.stop="handleCloseClick"
        >
          <div>
            <svg
              width="12"
              height="12"
              viewBox="0 0 10 10"
            >
              <path :d="windowIconClose" />
            </svg>
          </div>
        </div>
        <div
          class="frameless-titlebar-button frameless-titlebar-toggle"
          @click.stop="handleMaximizeClick"
        >
          <div>
            <svg
              width="12"
              height="12"
              viewBox="0 0 10 10"
            >
              <path
                v-show="!isMaximized"
                :d="windowIconMaximize"
              />
              <path
                v-show="isMaximized"
                :d="windowIconRestore"
              />
            </svg>
          </div>
        </div>
        <div
          class="frameless-titlebar-button frameless-titlebar-minimize"
          @click.stop="handleMinimizeClick"
        >
          <div>
            <svg
              width="12"
              height="12"
              viewBox="0 0 10 10"
            >
              <path :d="windowIconMinimize" />
            </svg>
          </div>
        </div>
        <!-- AI 右栏开关（ZCode 同款行位：开关居窗口控件行最左）。
             圆角方框 + 右侧分隔线（右栏在右，镜像 ZCode 的左分隔线版式）；
             开启时描边转主题色。row-reverse 行里 DOM 末位 = 视觉最左。 -->
        <div
          v-if="layoutStore.aiChatAvailable"
          class="frameless-titlebar-button frameless-titlebar-sidebar"
          :class="{ 'frameless-titlebar-sidebar--active': layoutStore.showAiChat }"
          :title="t('ai.chatToggle')"
          @click.stop="layoutStore.TOGGLE_AI_CHAT()"
        >
          <div>
            <svg
              width="12"
              height="12"
              viewBox="0 0 10 10"
            >
              <rect
                x="0.5"
                y="0.5"
                width="9"
                height="9"
                rx="2"
              />
              <line
                x1="6.5"
                y1="1"
                x2="6.5"
                y2="9"
              />
            </svg>
          </div>
        </div>
      </div>
    </div>
  </div>
</template>

<script setup lang="ts">
import { usePreferencesStore } from '@/store/preferences.js'
import { useLayoutStore } from '@/store/layout.js'
import { useI18n } from 'vue-i18n'
import { ref, computed, watch, nextTick, onMounted, onBeforeUnmount } from 'vue'
import { storeToRefs } from 'pinia'
import Tabs from '@/components/editorWithTabs/tabs.vue'
import { useEditorStore } from '@/store/editor'
import { minimizePath, restorePath, maximizePath, closePath } from '../../assets/window-controls.js'
import { isMac as isOsxPlatform, isBrowserHost } from '@/util'
import { shouldShowInAppTitleBar } from './visibility'
import { buildWindowTitle } from './windowTitle'
import MenuBar from './menuBar.vue'

interface ProjectInfo {
  name?: string
  [key: string]: unknown
}

const props = defineProps<{
  project?: ProjectInfo | null
  filename?: string
  active?: boolean
  isSaved?: boolean
}>()

const { t } = useI18n()
const preferencesStore = usePreferencesStore()
const layoutStore = useLayoutStore()
const editorStore = useEditorStore()

const isOsx = isOsxPlatform
/** 浏览器版没有窗口控制：右上角那组按钮（关闭/最大化/最小化/AI 栏）整体不渲染。 */
const browserHost = isBrowserHost
const windowIconMinimize = minimizePath
const windowIconRestore = restorePath
const windowIconMaximize = maximizePath
const windowIconClose = closePath

const isFullScreen = ref(false)
const isMaximized = ref(false)
const titleBarEl = ref<HTMLElement | null>(null)

onMounted(async () => {
  try {
    const [fs, max] = await Promise.all([
      window.electron.windowControl.isFullScreen(),
      window.electron.windowControl.isMaximized()
    ])
    isFullScreen.value = !!fs
    isMaximized.value = !!max
  } catch {
    // Window state is best-effort; keep the previous values if the query fails.
  }
})

const { titleBarStyle, interfaceMode, devMode, editorLineWidth, theme } = storeToRefs(preferencesStore)

// geek 模式：只保留左上角「文」字开关（menu-bar 内部隐藏条目）、标题栏透明、两栏通顶。
// normal 模式：标题栏铺不透明底色成完整一条，菜单栏含条目常驻。
const isGeek = computed(() => interfaceMode.value === 'geek')

const showCustomTitleBar = computed(() => {
  return titleBarStyle.value === 'custom' && !isOsx
})

const showTitleBar = computed(() => {
  return shouldShowInAppTitleBar(titleBarStyle.value, isOsx)
})

const { currentFile } = storeToRefs(editorStore)
const hasCurrentFile = computed(() => currentFile.value?.markdown !== undefined)

// 直接量当前正文节点的左边缘，避免用「居中正文列」公式猜测——窄窗口、
// 页宽 100%、源码/代码视图等情况下正文并不一定按那个模型居中。
const CONTENT_SELECTORS = [
  '.editor-middle .pane-left .mu-container',
  '.editor-middle .editor-wrapper .mu-container',
  '.editor-middle .mu-container',
  '.editor-middle .cm-editor',
  '.editor-middle .CodeMirror',
  '.editor-middle .source-code',
  '.editor-middle .editor-component'
]
let contentResizeObserver: ResizeObserver | null = null
let observedContent: HTMLElement | null = null

const measureTabLeftInset = (): void => {
  const bar = titleBarEl.value
  if (!bar) return
  const middle = document.querySelector<HTMLElement>('.editor-middle')
  if (!middle) return

  let content: HTMLElement | null = null
  for (const selector of CONTENT_SELECTORS) {
    const candidate = document.querySelector<HTMLElement>(selector)
    if (candidate && candidate.getClientRects().length && candidate.getBoundingClientRect().width > 0) {
      content = candidate
      break
    }
  }
  const anchor = content ?? middle
  if (anchor !== observedContent) {
    contentResizeObserver?.disconnect()
    contentResizeObserver = new ResizeObserver(measureTabLeftInset)
    contentResizeObserver.observe(anchor)
    observedContent = anchor
  }

  const paddingLeft = parseFloat(getComputedStyle(content ?? middle).paddingLeft) || 0
  const contentLeft = (content ?? middle).getBoundingClientRect().left + paddingLeft
  const barRect = bar.getBoundingClientRect()
  const maxInset = Math.max(0, barRect.width - 142)
  const inset = Math.min(Math.max(0, Math.round(contentLeft - barRect.left)), maxInset)
  bar.style.setProperty('--tab-left-inset', `${inset}px`)
}

const scheduleMeasure = (): void => {
  nextTick(measureTabLeftInset)
}

onMounted(() => {
  window.addEventListener('resize', measureTabLeftInset)
  scheduleMeasure()
})

watch(
  [
    devMode,
    isGeek,
    hasCurrentFile,
    editorLineWidth,
    theme,
    isFullScreen,
    () => currentFile.value?.id,
    () => layoutStore.showSideBar,
    () => layoutStore.effectiveSideBarWidth,
    () => layoutStore.showAiChat,
    () => layoutStore.effectiveAiChatWidth
  ],
  scheduleMeasure
)

watch(
  () => props.filename,
  (value) => {
    document.title = buildWindowTitle(value, props.project?.name ?? '', isOsx)
  }
)

const handleCloseClick = () => {
  window.electron.windowControl.close()
}

const handleMaximizeClick = async () => {
  if (isFullScreen.value) {
    window.electron.windowControl.setFullScreen(false)
    return
  }
  if (isMaximized.value) window.electron.windowControl.unmaximize()
  else window.electron.windowControl.maximize()
}

const toggleMaxmizeOnMacOS = () => {
  if (isOsx) {
    handleMaximizeClick()
  }
}

const handleMinimizeClick = () => {
  window.electron.windowControl.minimize()
}

const onMaximize = () => {
  isMaximized.value = true
}
const onUnmaximize = () => {
  isMaximized.value = false
}
const onEnterFullScreen = () => {
  isFullScreen.value = true
}
const onLeaveFullScreen = () => {
  isFullScreen.value = false
}

const offMaximize = window.electron.ipcRenderer.on('mt::window-maximize', onMaximize)
const offUnmaximize = window.electron.ipcRenderer.on('mt::window-unmaximize', onUnmaximize)
const offEnterFullScreen = window.electron.ipcRenderer.on(
  'mt::window-enter-full-screen',
  onEnterFullScreen
)
const offLeaveFullScreen = window.electron.ipcRenderer.on(
  'mt::window-leave-full-screen',
  onLeaveFullScreen
)

onBeforeUnmount(() => {
  offMaximize()
  offUnmaximize()
  offEnterFullScreen()
  offLeaveFullScreen()
  window.removeEventListener('resize', measureTabLeftInset)
  contentResizeObserver?.disconnect()
  contentResizeObserver = null
  observedContent = null
})
</script>

<style scoped>
.title-bar-editor-bg {
  height: var(--titleBarHeight);
  background: var(--editorBgColor);
  position: relative;
  left: 0;
  top: 0;
  right: 0;
}
.title-bar {
  -webkit-app-region: drag;
  user-select: none;
  background: transparent;
  height: var(--titleBarHeight);
  box-sizing: border-box;
  color: var(--editorColor50);
  position: fixed;
  left: 0;
  top: 0;
  right: 0;
  z-index: 2;
  transition: color 0.4s ease-in-out;
  cursor: default;
}
/* normal 模式：标题栏自己铺满不透明底色，盖住下方两栏的顶边，
   让菜单栏成为完整一条而不是被侧栏灰底/编辑器白底劈成两半。 */
.title-bar.solid {
  background: var(--editorBgColor);
}
/* 极客视图 + 开发模式：tab 条占据标题栏中段，给它铺编辑器同色底，
   避免透明标题栏下正文从标签缝里透出来。颜色跟随主题变量。 */
.title-bar.is-geek.tabs-visible {
  background: var(--editorBgColor);
}
/* geek 模式：标题栏从侧栏右缘开始，把侧栏顶部整条让出来。它是整窗宽的
   `-webkit-app-region: drag` 热区，而 no-drag 只对 drag 元素自己的后代生效——
   侧栏 tab 行是兄弟节点，抬 z-index / 加 no-drag 都打不穿这层 OS 拖动区，
   点击会被当成拖窗口（tab「点不中 / 像被盖住」的真因）。缩短标题栏后
   tab 行不在任何 drag 盒里，保持贴顶也可点。 */
.title-bar.is-geek {
  left: var(--sideBarWidth, 0px);
}
/* 标题栏让出侧栏后，左上角「文」按钮仍要贴窗口左缘：fixed 定位不受
   left 偏移影响（祖上没有 transform/contain 之类的包含块）。 */
.title-bar.is-geek .left-toolbar {
  position: fixed;
  top: 0;
  left: 0;
  height: var(--titleBarHeight);
}
/* 浏览器版：极客布局下这条透明标题栏横在编辑区顶部，桌面版靠 OS 的
   app-region 拖动语义让点击落到窗口拖动上；浏览器里 `-webkit-app-region`
   不生效，不放行就会把编辑区顶部（标签页、首行）点不到。整条放行指针事件，
   只留左上角「文」按钮可点。 */
.title-bar.is-browser {
  pointer-events: none;
}
.title-bar.is-browser .left-toolbar {
  pointer-events: auto;
}
.active {
  color: var(--editorColor);
}
img {
  height: 90%;
  margin-top: 1px;
  vertical-align: top;
}
.title {
  position: relative;
  display: flex;
  align-items: center;
  justify-content: center;
  box-sizing: border-box;
  padding: 0 142px;
  height: 100%;
  line-height: var(--titleBarHeight);
  font-size: 14px;
  text-align: center;
  transition: all 0.25s ease-in-out;
  &::after {
    content: '';
    position: absolute;
    top: 0;
    height: 1px;
    width: 100%;
    z-index: 1;
    -webkit-app-region: no-drag;
  }
}
/* 标题栏内嵌 tab 条占满中间可用宽度；左右按钮区各保留安全边距。 */
div.title > .editor-tabs {
  flex: 1;
  min-width: 0;
}
/* tab 条与当前正文节点的实际左边缘对齐。--tab-left-inset 由组件量测
   .mu-container（含其左内边距）后写入，侧栏显隐 / 页宽变化自动重算。 */
div.title.has-tabs {
  padding-left: var(--tab-left-inset, 142px);
  justify-content: flex-start;
}
/* Centers the unsaved-changes dot when the tab strip is hidden. */
div.title > .save-dot {
  vertical-align: middle;
}

/* GH#339's RTL clipping workaround is gone with the path breadcrumb, along with
   `.filename` styling and the `:hover` color that targeted its child spans. */

.active .save-dot {
  flex: none;
  width: 8px;
  height: 8px;
  display: inline-block;
  border-radius: 50%;
  background: var(--highlightThemeColor);
  opacity: 0.7;
  visibility: hidden;
}
.active .save-dot.show {
  visibility: visible;
}

.left-toolbar {
  padding: 0 10px;
  height: 100%;
  position: absolute;
  top: 0;
  left: 0;
  /* Collapsed to the burger button most of the time; when the menus expand
     they spill over the (empty) title slot, and each entry's panel is
     absolutely positioned so it overflows this box instead of being clipped. */
  width: auto;
  display: flex;
  flex-direction: row;
}
.right-toolbar {
  height: 100%;
  position: absolute;
  top: 0;
  right: 8px;
  display: flex;
  align-items: center;
  gap: 2px;
  flex-direction: row-reverse;
  & .item {
    margin-right: 10px;
  }
}

.title-no-drag {
  -webkit-app-region: no-drag;
}
/* frameless window controls — macOS/鸿蒙式小圆按钮：26×26 圆形热区 +
   12×12 图标；hover 才显主题化浅底，关闭按钮 hover 转红。四个 SVG 都带
   viewBox="0 0 10 10"，保证从 10px 放大到 12px 时仍居中同比例缩放。 */
.frameless-titlebar-button {
  position: relative;
  display: flex;
  align-items: center;
  justify-content: center;
  width: 26px;
  height: 26px;
  border-radius: 50%;
  cursor: default;
  transition: background-color 0.15s ease;
}
.frameless-titlebar-button > div {
  display: inline-flex;
}
.frameless-titlebar-close:hover {
  background-color: rgb(228, 79, 79);
}
.frameless-titlebar-minimize:hover,
.frameless-titlebar-toggle:hover,
.frameless-titlebar-sidebar:hover {
  /* 主题 CSS 注入在本组件 scoped 样式之后，且带 .title-bar 前缀的旧规则优先级
     更高；用 !important 才能让所有主题统一走主题化 hover 底色。 */
  background-color: var(--editorColor10, rgba(0, 0, 0, 0.08)) !important;
}
.frameless-titlebar-button svg {
  fill: var(--editorColor50, #888);
}
.frameless-titlebar-close:hover svg {
  fill: #ffffff;
}
/* AI 右栏开关：描边图标（fill 会填满方框，必须清掉），active 转主题色。
   注意：各主题 CSS 里有旧规则
   `.title-bar .frameless-titlebar-button > div > svg { fill: ... }`，
   specificity 高于本 scoped 样式，且主题样式注入更晚；不用 !important 会把
   rect 重新填成实心块，这就是某些浅色主题里开关变成色块的原因。
   hover/active 底色同样统一走主题变量：--editorColor10 是前景 10%，
   --themeColor10 是主题色 10%，避免写死黑色底在各主题下发脏/成块。 */
.frameless-titlebar-sidebar svg {
  fill: none !important;
  stroke: var(--editorColor50, #888);
  stroke-width: 1;
}
.frameless-titlebar-sidebar--active {
  background-color: var(--themeColor10, rgba(0, 0, 0, 0.06)) !important;
}
.frameless-titlebar-sidebar--active svg {
  stroke: var(--themeColor, #409eff) !important;
}
</style>
