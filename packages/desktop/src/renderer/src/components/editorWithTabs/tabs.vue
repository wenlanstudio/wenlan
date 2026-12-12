<template>
  <div
    class="editor-tabs"
    :class="{ 'is-geek': isGeek, 'in-title-bar': inTitleBar }"
  >
    <div
      ref="tabContainer"
      class="scrollable-tabs"
    >
      <ul class="tabs-container">
        <li
          v-for="file of tabs"
          :key="file.id"
          :title="file.pathname"
          :class="{ active: currentFile?.id === file.id, unsaved: !file.isSaved, code: file.kind === 'code' }"
          :data-id="file.id"
          @click.stop="selectFile(file)"
          @click.middle="closeTab(file.id)"
          @contextmenu.prevent="handleContextMenu($event, file)"
        >
          <span>{{ file.filename }}</span>
          <span class="unsaved-dot" />
          <el-icon
            class="close-icon"
            :size="12"
            @click.stop="removeFileInTab(file)"
          >
            <Close />
          </el-icon>
        </li>
      </ul>
    </div>
  </div>
</template>

<script setup lang="ts">
/** 打开文档标签条（开发模式专属 UI，devMode 关时整条不渲染）。
 *  默认嵌在标题栏中央；inTitleBar=false 时可按旧布局独立渲染。
 *  2026-10-17 曾随 1f9e12ea2 移除（多文档心智收敛为侧栏 Opened files 列表），
 *  12-07 随「开发模式」复位：开发模式开=显式选择多文档工作流。与被删版相比
 *  的刻意裁剪——
 *  - 拖拽排序（dragula/dom-autoscroller）不复活：依赖已从 package.json 移除，
 *    EXCHANGE_TABS_BY_ID 一并退役；Ctrl+Tab/索引切换足够
 *  - 右端 Plus 新建按钮不复活（「新建标签页」已雪藏，12b25603）
 *  - View 菜单/快捷键开关不复活：可见性 ≡ devMode，不再有第二控制面
 *  代码文件 tab 加 `code` class（等宽弱化色），关闭/切换/未保存确认链与 md
 *  共用（CLOSE_TAB → CLOSE_UNSAVED_TAB → mt::save-and-close-tabs 原生弹窗）。 */
import { ref, computed, watch, nextTick, onMounted, onBeforeUnmount } from 'vue'
import { useEditorStore } from '@/store/editor'
import { usePreferencesStore } from '@/store/preferences'
import { storeToRefs } from 'pinia'
import { Close } from '@element-plus/icons-vue'
import { showContextMenu } from '../../contextMenu/tabs'
import bus from '../../bus'
import type { IFileState } from '@shared/types/files'

withDefaults(defineProps<{
  inTitleBar?: boolean
}>(), {
  inTitleBar: false
})

const editorStore = useEditorStore()
const preferencesStore = usePreferencesStore()

const { currentFile, tabs } = storeToRefs(editorStore)
const { interfaceMode } = storeToRefs(preferencesStore)
const isGeek = computed(() => interfaceMode.value === 'geek')

const tabContainer = ref<HTMLElement | null>(null)

// Methods incorporated from tabsMixins
const selectFile = (file: IFileState) => {
  if (file.id !== currentFile.value?.id) {
    editorStore.UPDATE_CURRENT_FILE(file)
  }
}

const removeFileInTab = (file: IFileState) => {
  const { isSaved } = file
  if (isSaved) {
    editorStore.FORCE_CLOSE_TAB(file)
  } else {
    editorStore.CLOSE_UNSAVED_TAB(file)
  }
}

// Keep the active tab visible when the selection changes by something other
// than a direct click on a visible tab (keyboard cycle, switch-by-index, open
// from the sidebar): the strip has `overflow: hidden` and only scrolls on the
// wheel, so an off-screen tab would otherwise stay hidden (#3958).
const scrollActiveTabIntoView = () => {
  const container = tabContainer.value
  if (!container) return
  const activeTab = container.querySelector<HTMLElement>('li.active')
  if (!activeTab) return

  const containerRect = container.getBoundingClientRect()
  const tabRect = activeTab.getBoundingClientRect()
  if (tabRect.left < containerRect.left) {
    container.scrollLeft -= containerRect.left - tabRect.left
  } else if (tabRect.right > containerRect.right) {
    container.scrollLeft += tabRect.right - containerRect.right
  }
}

const handleTabScroll = (event: WheelEvent) => {
  // Use mouse wheel value first but prioritize X value more (e.g. touchpad input).
  let delta = event.deltaY
  if (event.deltaX !== 0) {
    delta = event.deltaX
  }

  const tabsEl = tabContainer.value
  if (!tabsEl) return
  const newLeft = Math.max(0, Math.min(tabsEl.scrollLeft + delta, tabsEl.scrollWidth))
  tabsEl.scrollLeft = newLeft
}

const closeTab = (tabId: unknown) => {
  const tab = tabs.value.find((f) => f.id === tabId)
  if (tab) {
    editorStore.CLOSE_TAB(tab)
  }
}

const closeOthers = (tabId: unknown) => {
  const tab = tabs.value.find((f) => f.id === tabId)
  if (tab) {
    editorStore.CLOSE_OTHER_TABS(tab)
  }
}

const closeSaved = () => {
  editorStore.CLOSE_SAVED_TABS()
}

const closeAll = () => {
  editorStore.CLOSE_ALL_TABS()
}

const rename = (tabId: unknown) => {
  const tab = tabs.value.find((f) => f.id === tabId)
  if (tab && tab.pathname) {
    editorStore.RENAME_FILE(tab)
  }
}

const copyPath = (tabId: unknown) => {
  const tab = tabs.value.find((f) => f.id === tabId)
  if (tab && tab.pathname) {
    window.electron.clipboard.writeText(tab.pathname)
  }
}

const showInFolder = (tabId: unknown) => {
  const tab = tabs.value.find((f) => f.id === tabId)
  if (tab && tab.pathname) {
    window.electron.shell.showItemInFolder(tab.pathname)
  }
}

const handleContextMenu = (event: MouseEvent, tab: IFileState) => {
  if (tab.id) {
    showContextMenu(event, tab)
  }
}

watch(
  () => currentFile.value?.id,
  () => {
    nextTick(scrollActiveTabIntoView)
  }
)

onMounted(() => {
  bus.on('TABS::close-this', closeTab)
  bus.on('TABS::close-others', closeOthers)
  bus.on('TABS::close-saved', closeSaved)
  bus.on('TABS::close-all', closeAll)
  bus.on('TABS::rename', rename)
  bus.on('TABS::copy-path', copyPath)
  bus.on('TABS::show-in-folder', showInFolder)

  const tabsEl = tabContainer.value
  if (!tabsEl) return
  // Allow to scroll through the tabs by mouse wheel or touchpad.
  tabsEl.addEventListener('wheel', handleTabScroll)
})

onBeforeUnmount(() => {
  const tabsEl = tabContainer.value
  if (tabsEl) {
    tabsEl.removeEventListener('wheel', handleTabScroll)
  }

  bus.off('TABS::close-this', closeTab)
  bus.off('TABS::close-others', closeOthers)
  bus.off('TABS::close-saved', closeSaved)
  bus.off('TABS::close-all', closeAll)
  bus.off('TABS::rename', rename)
  bus.off('TABS::copy-path', copyPath)
  bus.off('TABS::show-in-folder', showInFolder)
})
</script>

<style scoped>
.close-icon {
  cursor: pointer;
  transition: opacity 0.15s ease-in-out;
}

.close-icon:hover {
  color: var(--focusColor);
}

.editor-tabs {
  position: relative;
  display: flex;
  flex-direction: row;
  height: 28px;
  user-select: none;
  box-shadow: 0px 0px 9px 2px rgba(0, 0, 0, 0.1);
  overflow: hidden;
}

/* 极客模式：透明标题栏是 fixed 层，压在文档流上方——标签条整体下移一个
   标题栏高度，否则整条被 drag 热区吞掉点击（no-drag 对兄弟无效，老坑）。 */
.editor-tabs.is-geek {
  margin-top: var(--titleBarHeight, 37px);
}

/* 标题栏内嵌：交给外层 .title 的可用宽度，保留原生拖拽，仅 tab 行放行点击。 */
.editor-tabs.in-title-bar {
  margin-top: 0;
  height: 100%;
  box-shadow: none;
  -webkit-app-region: drag;
  & > .scrollable-tabs {
    height: 100%;
    -webkit-app-region: no-drag;
  }
}

.scrollable-tabs {
  flex: 0 1 auto;
  height: 28px;
  overflow: hidden;
}
.tabs-container {
  min-width: min-content;
  list-style: none;
  margin: 0;
  padding: 0;
  height: 28px;
  position: relative;
  display: flex;
  flex-direction: row;
  overflow-y: hidden;
  z-index: 2;
  &::-webkit-scrollbar:horizontal {
    display: none;
  }
  & > li {
    transition: all 0.15s ease-in-out;
    position: relative;
    padding: 0 8px;
    color: var(--editorColor50);
    font-size: 12px;
    line-height: 28px;
    height: 28px;
    max-width: 280px;
    -webkit-app-region: no-drag;
    display: flex;
    align-items: center;
    &:focus {
      outline: none;
    }
    &:hover {
      background: var(--floatBgColor) !important;
    }
    &:hover > .close-icon {
      opacity: 1;
    }
    & > span {
      overflow: hidden;
      text-overflow: ellipsis;
      white-space: nowrap;
      margin-right: 3px;
    }
    & > .unsaved-dot {
      display: none;
      width: 6px;
      height: 6px;
      border-radius: 50%;
      background: var(--highlightThemeColor);
      flex-shrink: 0;
    }
    & > .close-icon {
      opacity: 0;
    }
  }
  /* 代码文件 tab：等宽族小标弱化色，与 md 讲义 tab 一眼可分（单处样式，
     不逐主题铺 33 份）。 */
  & > li.code > span {
    font-family: var(--codeFontFamily, 'DejaVu Sans Mono', Consolas, monospace);
    font-size: 11px;
    opacity: 0.85;
  }
  /* 未保存点常驻：普通态 / 激活态 / hover 都显示，关闭按钮独立浮现。 */
  & > li.unsaved {
    & > .unsaved-dot {
      display: block;
    }
  }
  & > li.active {
    background: var(--itemBgColor);
    z-index: 3;
    &:after {
      content: '';
      position: absolute;
      left: 0;
      bottom: 0;
      right: 0;
      height: 2px;
      background: var(--themeColor);
    }
    & > .close-icon {
      opacity: 1;
    }
  }
}
</style>
