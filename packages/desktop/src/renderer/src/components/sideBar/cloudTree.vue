<template>
  <div class="cloud-tree">
    <div class="cloud-tree-head">
      <span class="cloud-tree-title">云文档</span>
      <span class="cloud-tree-actions">
        <button
          class="action"
          title="在根目录新建文档"
          @click="onCreate()"
        >
          新建
        </button>
        <button
          class="action"
          title="在根目录新建文件夹"
          @click="onCreateFolder()"
        >
          新文件夹
        </button>
        <button
          class="action"
          title="刷新列表"
          @click="refresh()"
        >
          刷新
        </button>
      </span>
    </div>

    <div
      v-if="loading"
      class="cloud-tree-hint"
    >
      …
    </div>
    <div
      v-else-if="error"
      class="cloud-tree-hint error"
      :title="error"
    >
      {{ error }}
    </div>
    <div
      v-else-if="rows.length === 0"
      class="cloud-tree-hint"
    >
      还没有文档，点「新建」
    </div>

    <div
      v-else
      class="cloud-tree-body"
      :class="{ 'drop-target': draggingId && dropTarget === ROOT }"
      @dragover.prevent="onRootDragOver"
      @drop.prevent="onDrop(ROOT)"
    >
      <div
        v-for="row in rows"
        :key="row.node.id"
        class="doc-row"
        :class="{
          active: row.node.id === currentId,
          'is-dir': row.node.isDir,
          'drop-target': draggingId && dropTarget === row.node.id
        }"
        :style="{ paddingLeft: `${14 + row.depth * 14}px` }"
        :title="row.node.title"
        :data-id="row.node.id"
        :draggable="renamingId !== row.node.id"
        @click="onRowClick(row.node)"
        @dragstart="onDragStart(row.node, $event)"
        @dragend="onDragEnd"
        @dragover.prevent="onRowDragOver(row.node, $event)"
        @drop.prevent="onRowDrop(row.node, $event)"
      >
        <span
          v-if="row.node.isDir"
          class="dir-toggle"
          @click.stop="toggle(row.node.id)"
        >{{ collapsed.has(row.node.id) ? '▸' : '▾' }}</span>
        <input
          v-if="renamingId === row.node.id"
          v-model="renameText"
          class="rename-input"
          @click.stop
          @keyup.enter="commitRename(row.node)"
          @keyup.esc="cancelRename"
          @blur="commitRename(row.node)"
        >
        <template v-else>
          <span class="doc-title">{{ row.node.title }}</span>
          <span class="doc-actions">
            <template v-if="row.node.isDir">
              <button
                class="row-action text"
                title="在此文件夹新建文档"
                @click.stop="onCreate(row.node.id)"
              >
                新文档
              </button>
              <button
                class="row-action text"
                title="在此文件夹新建子文件夹"
                @click.stop="onCreateFolder(row.node.id)"
              >
                新目录
              </button>
            </template>
            <button
              class="row-action"
              title="改名"
              @click.stop="startRename(row.node)"
            >
              ✎
            </button>
            <button
              class="row-action"
              title="删除"
              @click.stop="remove(row.node)"
            >
              ✕
            </button>
          </span>
        </template>
      </div>
      <div
        v-if="draggingId"
        class="drop-hint"
      >
        拖到文件夹上移动；拖到空白处移回根目录
      </div>
    </div>
  </div>
</template>

<script setup lang="ts">
/**
 * 「云文档」侧栏面板（浏览器版专属，W3b 起是目录树）。
 *
 * 数据源是 packages/web 桥接挂在 window.cloudDocs 上的接口：文览页面不持有文枢登录凭证，
 * 列出、打开、新建、新建目录、改名、移动、删除都经宿主转给文枢网页代调（ADR-29 ⑤⑩）。
 * 桌面版没有 window.cloudDocs，本组件不会被渲染。
 *
 * 树由扁平列表在前端拼：服务端按 (parent_id, 目录在前, sort, id) 稳定排序，
 * 这里只做分组与缩进，不改同级顺序。移动的环检测、归属校验在文枢服务端。
 */
import { computed, onBeforeUnmount, onMounted, ref } from 'vue'

interface CloudDoc {
  id: string
  title: string
  parentId: string
  sort: number
  isDir: boolean
  updatedAt?: string
}

interface Row {
  node: CloudDoc
  depth: number
}

const ROOT = '0'

const cloud = window.cloudDocs

const nodes = ref<CloudDoc[]>([])
const currentId = ref<string | null>(null)
const loading = ref(false)
const error = ref('')
const renamingId = ref<string | null>(null)
const renameText = ref('')
const collapsed = ref(new Set<string>())
const draggingId = ref<string | null>(null)
const dropTarget = ref<string | null>(null)

/** 扁平列表 → 缩进行：父节点不在列表里的（脏数据）按根处理 */
const rows = computed<Row[]>(() => {
  const byParent = new Map<string, CloudDoc[]>()
  const ids = new Set(nodes.value.map(node => node.id))
  for (const node of nodes.value) {
    const parent = ids.has(node.parentId) ? node.parentId : ROOT
    const bucket = byParent.get(parent)
    if (bucket) bucket.push(node)
    else byParent.set(parent, [node])
  }
  const out: Row[] = []
  const walk = (parent: string, depth: number): void => {
    for (const node of byParent.get(parent) ?? []) {
      out.push({ node, depth })
      if (node.isDir && !collapsed.value.has(node.id)) walk(node.id, depth + 1)
    }
  }
  walk(ROOT, 0)
  return out
})

const refresh = async (silent = false): Promise<void> => {
  if (!cloud) return
  if (!silent) {
    loading.value = true
    error.value = ''
  }
  try {
    nodes.value = await cloud.list()
    currentId.value = cloud.currentId()
  } catch (e) {
    // 静默刷新失败时保留旧列表：不写 error，避免错误提示盖住列表打断阅读
    if (!silent) error.value = (e as Error).message
  } finally {
    loading.value = false
  }
}

/** 点击节点 / 树变化后的静默刷新：合并同一时刻的请求，避免重复拉取 */
let silentInFlight: Promise<void> | null = null
const refreshSilent = (): void => {
  if (silentInFlight) return
  silentInFlight = refresh(true).finally(() => {
    silentInFlight = null
  })
}

const open = async (node: CloudDoc): Promise<void> => {
  if (!cloud || renamingId.value) return
  try {
    await cloud.open(node.id)
  } catch (e) {
    error.value = (e as Error).message
  }
}

const onRowClick = (node: CloudDoc): void => {
  if (renamingId.value) return
  if (node.isDir) {
    toggle(node.id)
    // 目录展开不触发 notifyCloud，显式刷新；文档点击由 open() → notifyCloud 统一刷新
    refreshSilent()
  } else {
    void open(node)
  }
}

const toggle = (id: string): void => {
  const next = new Set(collapsed.value)
  if (next.has(id)) next.delete(id)
  else next.add(id)
  collapsed.value = next
}

const onCreate = async (parentId?: string): Promise<void> => {
  if (!cloud) return
  try {
    if (parentId) expand(parentId)
    await cloud.create(parentId)
  } catch (e) {
    error.value = (e as Error).message
  }
}

const onCreateFolder = async (parentId?: string): Promise<void> => {
  if (!cloud) return
  try {
    if (parentId) expand(parentId)
    await cloud.createFolder('新建文件夹', parentId)
  } catch (e) {
    error.value = (e as Error).message
  }
}

/** 新建在折叠的目录里会看不见：先把父目录展开 */
const expand = (id: string): void => {
  if (!collapsed.value.has(id)) return
  const next = new Set(collapsed.value)
  next.delete(id)
  collapsed.value = next
}

const startRename = (node: CloudDoc): void => {
  renamingId.value = node.id
  renameText.value = node.title
}

const cancelRename = (): void => {
  renamingId.value = null
  renameText.value = ''
}

const commitRename = async (node: CloudDoc): Promise<void> => {
  if (!cloud || renamingId.value !== node.id) return
  const next = renameText.value.trim()
  const target = node.id
  cancelRename()
  if (!next || next === node.title) return
  try {
    await cloud.rename(target, next)
  } catch (e) {
    error.value = (e as Error).message
  }
}

const remove = async (node: CloudDoc): Promise<void> => {
  if (!cloud) return
  const tip = node.isDir
    ? `删除文件夹「${node.title}」？只有空文件夹能删除。`
    : `删除「${node.title}」？删除后无法恢复。`
  if (!window.confirm(tip)) return
  try {
    await cloud.remove(node.id)
  } catch (e) {
    error.value = (e as Error).message
  }
}

// ── 拖拽移动：拖到目录行 = 移进该目录；拖到空白处 = 移回根目录 ──
const onDragStart = (node: CloudDoc, event: DragEvent): void => {
  draggingId.value = node.id
  dropTarget.value = null
  // 不写 dataTransfer 的话 Chromium 直接不认这次拖拽（拖不出 ghost，也不派发 drop）
  if (event.dataTransfer) {
    event.dataTransfer.setData('text/plain', node.id)
    event.dataTransfer.effectAllowed = 'move'
  }
}

const onDragEnd = (): void => {
  draggingId.value = null
  dropTarget.value = null
}

const onRowDragOver = (node: CloudDoc, event: DragEvent): void => {
  if (!draggingId.value || draggingId.value === node.id) return
  // 只有目录能接住；文档行不拦，事件冒到容器按「移回根目录」处理
  if (!node.isDir) return
  dropTarget.value = node.id
  if (event.dataTransfer) event.dataTransfer.dropEffect = 'move'
  event.stopPropagation()
}

const onRootDragOver = (): void => {
  if (draggingId.value) dropTarget.value = ROOT
}

const onRowDrop = (node: CloudDoc, event: DragEvent): void => {
  if (!node.isDir) return
  event.stopPropagation()
  void onDrop(node.id)
}

const onDrop = async (targetId: string): Promise<void> => {
  const id = draggingId.value
  onDragEnd()
  if (!cloud || !id || id === targetId) return
  const node = nodes.value.find(item => item.id === id)
  if (!node || node.parentId === targetId) return
  try {
    await cloud.move(id, targetId)
  } catch (e) {
    error.value = (e as Error).message
  }
}

let off: (() => void) | null = null

onMounted(() => {
  off = cloud?.onChange(() => {
    currentId.value = cloud?.currentId() ?? null
    refreshSilent()
  }) ?? null
  void refresh()
})

onBeforeUnmount(() => {
  off?.()
})
</script>

<style scoped>
.cloud-tree {
  font-size: 12px;
  color: var(--editorColor, #333);
  user-select: none;
  height: 100%;
  display: flex;
  flex-direction: column;
  min-height: 0;
}

.cloud-tree-head {
  flex: none;
  display: flex;
  align-items: center;
  justify-content: space-between;
  padding: 4px 10px 8px;
}

.cloud-tree-title {
  color: var(--editorColor50, #888);
  font-size: 11px;
}

.cloud-tree-actions {
  display: flex;
  gap: 6px;
}

.action {
  padding: 1px 8px;
  border: 1px solid var(--wenlan-border, #d4d4d4);
  border-radius: 4px;
  background: transparent;
  color: var(--editorColor50, #888);
  font-size: 11px;
  cursor: pointer;
}

.action:hover {
  color: var(--editorColor, #333);
  background: var(--sideBarItemHoverBg, rgba(0, 0, 0, 0.05));
}

.cloud-tree-hint {
  padding: 6px 10px;
  color: var(--editorColor50, #888);
}

.cloud-tree-hint.error {
  color: #a32d2d;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.cloud-tree-body {
  flex: 1;
  min-height: 0;
  padding-bottom: 24px;
  overflow-y: auto;
}

.cloud-tree-body.drop-target {
  outline: 1px dashed var(--themeColor, #409eff);
  outline-offset: -1px;
}

.doc-row {
  display: flex;
  align-items: center;
  gap: 6px;
  height: 26px;
  padding: 0 8px 0 14px;
  cursor: pointer;
  overflow: hidden;
}

.doc-row:hover {
  background: var(--sideBarItemHoverBg, rgba(0, 0, 0, 0.05));
}

.doc-row.active {
  background: #faeeda;
  color: #854f0b;
}

.doc-row.drop-target {
  background: rgba(64, 158, 255, 0.16);
  outline: 1px solid var(--themeColor, #409eff);
  outline-offset: -1px;
}

.dir-toggle {
  flex: none;
  width: 10px;
  color: var(--editorColor50, #888);
  font-size: 10px;
}

.doc-title {
  flex: 1;
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.doc-row.is-dir .doc-title {
  font-weight: 600;
}

.doc-actions {
  display: none;
  flex: none;
  gap: 2px;
}

.doc-row:hover .doc-actions {
  display: flex;
}

.row-action {
  width: 18px;
  height: 18px;
  padding: 0;
  border: none;
  border-radius: 4px;
  background: transparent;
  color: var(--editorColor50, #888);
  font-size: 11px;
  line-height: 18px;
  cursor: pointer;
}

.row-action.text {
  width: auto;
  padding: 0 4px;
}

.row-action:hover {
  color: var(--editorColor, #333);
  background: var(--sideBarItemHoverBg, rgba(0, 0, 0, 0.05));
}

.rename-input {
  flex: 1;
  min-width: 0;
  height: 20px;
  padding: 0 4px;
  border: 1px solid var(--themeColor, #409eff);
  border-radius: 3px;
  background: var(--editorBgColor, #fff);
  color: var(--editorColor, #333);
  font-size: 12px;
  outline: none;
}

.drop-hint {
  padding: 8px 10px 0;
  color: var(--editorColor50, #888);
  font-size: 11px;
}
</style>
