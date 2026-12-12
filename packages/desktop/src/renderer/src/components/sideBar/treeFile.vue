<template>
  <div
    ref="fileEl"
    :title="file.pathname"
    class="side-bar-file"
    :style="{ 'padding-left': `${depth * 6 + 10}px`, opacity: file.isMarkdown ? 1 : 0.75 }"
    :class="[
      {
        current: currentFile?.pathname === file.pathname,
        active: file.id === activeItem.id,
        dirty: !!openedTab && !openedTab.isSaved
      }
    ]"
    @click="handleFileClick"
    @dblclick="handleFileDblClick"
  >
    <file-icon :name="file.name" />
    <input
      v-if="renameCache === file.pathname"
      ref="renameInput"
      v-model="nameInputValue"
      type="text"
      class="rename"
      @click.stop="noop"
      @keypress.enter="rename"
    >
    <span v-else>{{ file.name }}</span>
  </div>
</template>

<script setup lang="ts">
import { computed, inject, ref, watch, onMounted, onBeforeUnmount, nextTick } from 'vue'
import { storeToRefs } from 'pinia'
import { useProjectStore } from '@/store/project'
import { useEditorStore } from '@/store/editor'
import FileIcon from './icon.vue'
import { showContextMenu } from '../../contextMenu/sideBar'
import bus from '../../bus'
import { renameSelectionEnd } from './renameKey'
import { TREE_ROW_REGISTRY_KEY, toRowKey, type TreeRowRegistry } from './rowRegistry'
import type { TreeFileNode } from './types'

const props = defineProps<{
  file: TreeFileNode
  depth: number
}>()

const projectStore = useProjectStore()
const editorStore = useEditorStore()

const fileEl = ref<HTMLDivElement | null>(null)
const renameInput = ref<HTMLInputElement | null>(null)

const rowRegistry = inject<TreeRowRegistry | null>(TREE_ROW_REGISTRY_KEY, null)

watch(
  () => props.file.pathname,
  (pathname, previous) => {
    if (!rowRegistry) return
    if (previous) rowRegistry.delete(toRowKey(previous))
    if (fileEl.value) rowRegistry.set(toRowKey(pathname), fileEl.value)
  }
)

const { renameCache } = storeToRefs(projectStore)
const { nameInputValue } = storeToRefs(projectStore)
const { activeItem } = storeToRefs(projectStore)
const { clipboard } = storeToRefs(projectStore)
const { currentFile, tabs } = storeToRefs(editorStore)

const openedTab = computed(() =>
  tabs.value.find((f) => window.fileUtils.isSamePathSync(f.pathname, props.file.pathname))
)

const handleFileClick = (event: MouseEvent): void => {
  // Select before the open-file branch runs, so non-markdown rows select too.
  projectStore.CHANGE_ACTIVE_ITEM(props.file)
  // A double-click's second click must not re-issue the open request.
  if (event.detail === 2) return
  const { isMarkdown, pathname } = props.file
  // 代码/文本文件（.py/.json…）：CM6 代码视图打开（开发模式开后可见）。
  if (!isMarkdown && !window.fileUtils.hasCodeFileExtension(pathname)) return
  const openedTabForClick = tabs.value.find((f) => window.fileUtils.isSamePathSync(f.pathname, pathname))
  if (openedTabForClick) {
    if (currentFile.value?.pathname === openedTabForClick.pathname) {
      return
    }
    editorStore.UPDATE_CURRENT_FILE(openedTabForClick)
    // Restoring the tab's caret pulls DOM focus into the editor.
    bus.emit('SIDEBAR::focus-tree')
  } else {
    editorStore.SET_OPEN_INTENT(pathname, false)
    window.electron.ipcRenderer.send('mt::open-file', pathname)
  }
}

const handleFileDblClick = (): void => {
  if (!props.file.isMarkdown && !window.fileUtils.hasCodeFileExtension(props.file.pathname)) return
  editorStore.FOCUS_FILE(props.file.pathname)
}

const noop = (): void => {}

const focusRenameInput = (): void => {
  // The `v-if` input mounts on the next tick; the store seeds its value.
  nextTick(() => {
    if (!renameInput.value) return
    renameInput.value.focus()
    renameInput.value.setSelectionRange(0, renameSelectionEnd(props.file.name))
  })
}

const rename = (): void => {
  projectStore.RENAME_IN_SIDEBAR(nameInputValue.value)
}

onMounted(() => {
  if (fileEl.value) {
    rowRegistry?.set(toRowKey(props.file.pathname), fileEl.value)
    fileEl.value.addEventListener('contextmenu', (event) => {
      event.preventDefault()
      projectStore.CHANGE_ACTIVE_ITEM(props.file)
      showContextMenu(event, !!clipboard.value)
    })
  }

  bus.on('SIDEBAR::show-rename-input', focusRenameInput)
})

onBeforeUnmount(() => {
  rowRegistry?.delete(toRowKey(props.file.pathname))
})
</script>

<style scoped>
.side-bar-file {
  display: flex;
  position: relative;
  align-items: center;
  cursor: default;
  user-select: none;
  height: 30px;
  box-sizing: border-box;
  padding-right: 15px;
  &:hover {
    background: var(--sideBarItemHoverBgColor);
  }
  & > span {
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }
  /* 未保存指示点：右侧贴文件名，与左侧 current 竖条互不抢占伪元素。 */
  &.dirty::after {
    content: '';
    flex: none;
    width: 6px;
    height: 6px;
    margin-left: 6px;
    border-radius: 50%;
    background: var(--highlightThemeColor);
  }
  &::before {
    content: '';
    position: absolute;
    display: block;
    left: 0;
    background: var(--themeColor);
    width: 2px;
    height: 0;
    top: 50%;
    transform: translateY(-50%);
    transition: all 0.2s ease;
  }
}
.side-bar-file.current::before {
  height: 100%;
}
.side-bar-file.current > span {
  color: var(--themeColor);
}
/* After :hover so the selection stays visible while the pointer is over it. */
.side-bar-file.active {
  background: var(--themeColor20);
}
.side-bar-file.active > span {
  color: var(--sideBarTitleColor);
}
input.rename {
  height: 22px;
  outline: none;
  margin: 5px 0;
  padding: 0 8px;
  color: var(--sideBarColor);
  border: 1px solid var(--focusColor);
  background: var(--floatBorderColor);
  width: 100%;
  border-radius: 3px;
}
</style>
