<template>
  <div class="code-file">
    <div
      v-if="runError || runStdout || runImages.length"
      class="code-file-output"
    >
      <div
        v-if="runError"
        class="code-file-run-error"
      >
        {{ runError }}
      </div>
      <pre
        v-if="runStdout"
        class="code-file-run-out"
      >{{ runStdout }}</pre>
      <div
        v-if="runImages.length"
        class="code-file-run-images"
      >
        <img
          v-for="(src, i) in runImages"
          :key="i"
          :src="src"
          alt=""
        >
      </div>
    </div>
    <div
      ref="cmHost"
      class="code-file-host"
    />
    <div class="code-file-toolbar">
      <button
        class="code-file-btn"
        :class="{ on: isEditable }"
        :title="isEditable ? '锁定（切回只读）' : '编辑'"
        @click="toggleEditable"
      >
        {{ isEditable ? '🔒' : '✏️' }}
      </button>
      <button
        v-if="canRun"
        class="code-file-btn code-file-run"
        :disabled="running"
        :title="running ? '运行中…' : '运行本文件（保存后执行磁盘内容）'"
        @click="runFile"
      >
        ▶
      </button>
    </div>
  </div>
</template>

<script setup lang="ts">
/** 代码/文本文件 tab（kind='code'）：CodeMirror 6 视图——只读默认，可解锁编辑。
 *  与 sourceCode.vue（CM5，md 源码视图）职责互斥；纪律同源：
 *  - 实例 shallowRef（CM6 的行/状态树依赖对象身份，不能被 Vue 代理）
 *  - zoom 走字号而非 CSS zoom（CSS zoom 三层坐标错位，77566316）；CM6 无
 *    refresh()，等字号真实重排后双 rAF requestMeasure
 *  - 内容进出走同一 store 契约：bus file-loaded/file-changed 进，
 *    LISTEN_FOR_CONTENT_CHANGE 出（无 history 字段 = 按内容比对判脏）
 *  语言高亮：@codemirror/language-data 的 130 语言 registry 按文件名匹配，
 *  desc.load() 自带按需 import()（与 CM5 loadmode.ts 的 lazy 先例同构）；
 *  .ipynb 特判按 JSON 高亮（首期诚实呈现为文本）。 */
import { computed, nextTick, onBeforeUnmount, onMounted, ref, shallowRef, watch } from 'vue'
import { storeToRefs } from 'pinia'
import { EditorState, Compartment, type Extension } from '@codemirror/state'
import { EditorView, lineNumbers, keymap, drawSelection } from '@codemirror/view'
import {
  defaultHighlightStyle,
  syntaxHighlighting,
  LanguageDescription,
  LanguageSupport
} from '@codemirror/language'
import { languages } from '@codemirror/language-data'
import { defaultKeymap, history, historyKeymap } from '@codemirror/commands'
import { closeBrackets } from '@codemirror/autocomplete'
import { useEditorStore } from '@/store/editor'
import { usePreferencesStore } from '@/store/preferences'
import bus from '@/bus'

const props = defineProps<{
  markdown?: string
}>()

const editorStore = useEditorStore()
const preferencesStore = usePreferencesStore()

const cmHost = ref<HTMLDivElement | null>(null)
const editorView = shallowRef<EditorView | null>(null)
const tabId = ref<string | null>(null)
let disposed = false

// 只读为默认（防误改物化文件）；「编辑器」偏好 codeFileEditableByDefault 兜底首选态。
// 刀5 偏好 codeFileEditableByDefault 落地后改读偏好；当前先以只读为默认。
const isEditable = ref<boolean>((preferencesStore as unknown as { codeFileEditableByDefault?: boolean }).codeFileEditableByDefault === true)

// ── ▶ 执行（mdcode2run 单文件轨）────────────────────────────────
// 仅已注册执行族显示 ▶（与讲义内 ▶ 同口径）。运行前若未保存先保存——
// 磁盘内容才是被执行的内容，别让学生跑出与所见不一致的结果。
const RUNNABLE_LANGS: Record<string, string> = {
  py: 'python',
  java: 'java',
  sh: 'bash',
  bash: 'bash',
  ps1: 'powershell',
  sql: 'mysql'
}
const canRun = computed(() => {
  const ext = currentPathname.value.slice(currentPathname.value.lastIndexOf('.') + 1).toLowerCase()
  return ext in RUNNABLE_LANGS
})
const running = ref(false)
const runStdout = ref('')
const runError = ref('')
const runImages = ref<string[]>([])

const waitForTabSaved = async(tabId: string, timeoutMs = 3000): Promise<boolean> => {
  const deadline = Date.now() + timeoutMs
  while (Date.now() < deadline) {
    const t = editorStore.tabs.find((x) => x.id === tabId)
    if (!t) return false
    if (t.isSaved) return true
    await new Promise((r) => setTimeout(r, 100))
  }
  return false
}

const runFile = async(): Promise<void> => {
  const view = editorView.value
  const tab = currentTab.value
  if (running.value || !view || !tab) return
  running.value = true
  runError.value = ''
  runStdout.value = ''
  runImages.value = []
  try {
    // 先落盘（含未保存编辑），再跑磁盘内容。
    commitContent()
    if (!tab.isSaved) {
      editorStore.FILE_SAVE()
      await waitForTabSaved(tab.id)
    }
    const result = (await window.mdcode2run.runFile({ path: currentPathname.value })) as {
      ok?: boolean
      stdout?: string
      text?: string
      error?: string
      images?: string[]
    }
    runStdout.value = [result.stdout, result.text].filter(Boolean).join('\n')
    runError.value = result.ok ? '' : result.error || '执行失败'
    runImages.value = result.images ?? []
  } catch (err) {
    runError.value = err instanceof Error ? err.message : String(err)
  } finally {
    running.value = false
  }
}

const { zoom } = storeToRefs(preferencesStore)
const { currentFile: currentTab } = storeToRefs(editorStore)

// 语言描述：按路径匹配 registry；.ipynb 特判 JSON。load() 是真正的按需 import()。
const currentPathname = computed(() => currentTab.value?.pathname ?? '')
const loadLanguage = async(pathname: string): Promise<LanguageSupport | null> => {
  if (pathname.toLowerCase().endsWith('.ipynb')) {
    const desc = languages.find((l) => l.name === 'JSON')
    return desc ? desc.load() : null
  }
  const desc = LanguageDescription.matchFilename(languages, pathname)
  return desc ? desc.load() : null
}

// 两根 Compartment：只读态与语言各自重配，互不惊动其余扩展。
const readonlyCM = new Compartment()
const langCM = new Compartment()

const editableExtensions = (): Extension[] =>
  isEditable.value
    ? [
        EditorView.editable.of(true),
        history(),
        keymap.of([...defaultKeymap, ...historyKeymap]),
        closeBrackets()
      ]
    : [EditorState.readOnly.of(true), EditorView.editable.of(false)]

const buildExtensions = (): Extension[] => [
  lineNumbers(),
  EditorView.lineWrapping,
  drawSelection(),
  syntaxHighlighting(defaultHighlightStyle),
  EditorView.updateListener.of(handleUpdate),
  EditorView.theme({
    '&': { backgroundColor: 'transparent', height: '100%', fontSize: 'inherit' },
    '.cm-scroller': { fontFamily: 'inherit', overflow: 'auto' },
    '&.cm-focused': { outline: 'none' }
  }),
  readonlyCM.of(editableExtensions()),
  langCM.of([])
]

const commitContent = (): void => {
  const view = editorView.value
  if (!view || !tabId.value) return
  editorStore.LISTEN_FOR_CONTENT_CHANGE({
    id: tabId.value,
    markdown: view.state.doc.toString()
  })
}

// 切换只读/编辑：重配 Compartment 后把焦点还给编辑器（CM6 无 setOption）。
const toggleEditable = (): void => {
  const view = editorView.value
  if (!view) return
  isEditable.value = !isEditable.value
  view.dispatch({ effects: readonlyCM.reconfigure(editableExtensions()) })
  if (isEditable.value) view.focus()
}

const handleFileChange = (payload: unknown): void => {
  const view = editorView.value
  if (!view) return
  const { id, markdown: newMarkdown } = (payload ?? {}) as { id?: string; markdown?: string }
  if (typeof id !== 'string' || typeof newMarkdown !== 'string') return

  const isSameTabReload = tabId.value !== null && tabId.value === id
  if (!isSameTabReload) {
    // 跨 tab（代码 tab ↔ 代码 tab）：先提交旧 tab 的未落库内容（prepareTabSwitch 同款）。
    commitContent()
    tabId.value = id
  }

  const current = view.state.doc.toString()
  if (current !== newMarkdown) {
    // 同 tab 重载（磁盘外部改动经 loadChange 回流）：保滚动位置全量替换。
    const top = view.scrollDOM.scrollTop
    view.dispatch({ changes: { from: 0, to: current.length, insert: newMarkdown } })
    nextTick(() => {
      const v = editorView.value
      if (v) v.scrollDOM.scrollTop = top
    })
  }
}

const handleUpdate = (update: unknown): void => {
  const u = update as { docChanged: boolean; view: EditorView }
  if (u.docChanged) commitContent()
}

onMounted(() => {
  const tab = currentTab.value
  if (!tab) return
  // 重置 muya 专属的滚动/块树/光标残留（sourceCode 同款）。
  tab.scrollTop = 0
  tab.blocks = undefined
  tab.cursor = undefined

  if (!cmHost.value) return
  const view = new EditorView({
    state: EditorState.create({ doc: props.markdown ?? '', extensions: buildExtensions() }),
    parent: cmHost.value
  })
  editorView.value = view
  tabId.value = tab.id
  // e2e 诊断钩子（同 __mt_source_cm）：直读代码视图 CM6 实例。
  ;(window as unknown as Record<string, unknown>).__mt_code_view = { view, toggleEditable }

  bus.on('file-loaded', handleFileChange)
  bus.on('file-changed', handleFileChange)

  // 语言按需加载：失败（未知扩展名/网络 chunk 异常）降级纯文本，不影响查看。
  loadLanguage(tab.pathname ?? '')
    .then((lang) => {
      const v = editorView.value
      if (disposed || !v || !lang) return
      v.dispatch({ effects: langCM.reconfigure(lang) })
    })
    .catch(() => undefined)
})

onBeforeUnmount(() => {
  disposed = true
  bus.off('file-loaded', handleFileChange)
  bus.off('file-changed', handleFileChange)
  // 直写 store（sourceCode 同款）：本组件是 v-if 分支，卸载后总线上无监听者，
  // 总线 emit 不会有人收——离开 tab 前的未落库内容必须直写。
  if (editorView.value && tabId.value) {
    editorStore.LISTEN_FOR_CONTENT_CHANGE({
      id: tabId.value,
      markdown: editorView.value.state.doc.toString()
    })
  }
  editorView.value?.destroy()
  editorView.value = null
  if ((window as unknown as Record<string, unknown>).__mt_code_view === editorView.value) {
    delete (window as unknown as Record<string, unknown>).__mt_code_view
  }
})

// 缩放：字号由 CSS 变量驱动（见样式区），CM6 需在真实重排后重测视口几何。
watch(zoom, () => {
  const view = editorView.value
  if (!view) return
  requestAnimationFrame(() => {
    requestAnimationFrame(() => view.requestMeasure())
  })
})

// 跨代码 tab 切换时语言随路径重配（组件不重挂）。
watch(currentPathname, (pathname, oldPathname) => {
  const view = editorView.value
  if (!view || pathname === oldPathname) return
  loadLanguage(pathname)
    .then((lang) => {
      if (disposed || !editorView.value) return
      editorView.value.dispatch({ effects: langCM.reconfigure(lang ? [lang] : []) })
    })
    .catch(() => undefined)
})
</script>

<style>
/* 缩放走字号而非 CSS zoom（77566316）：CM6 用 em 计量行高/视口，字号缩放下
   自测自洽；zoom 变更后 requestMeasure 重测（见脚本区 watch）。 */
.code-file {
  position: relative;
  height: 100%;
  font-size: calc(1rem * var(--editor-zoom, 1));
  display: flex;
  flex-direction: column;
}

.code-file-toolbar {
  /* 文档流内固定条（非浮动覆盖）：浮在右上角会盖住首行代码、还与标签条
     关闭钮同高冲突（12-07 真机）。占一行高度换零遮挡。 */
  flex: none;
  display: flex;
  justify-content: flex-end;
  gap: 6px;
  padding: 4px 12px;
  border-bottom: 1px solid var(--editorColor10, rgba(0, 0, 0, 0.08));
  background: var(--floatBgColor, #ffffff);
}

.code-file-btn {
  border: 1px solid var(--editorColor30, rgba(0, 0, 0, 0.12));
  background: var(--floatBgColor, #ffffff);
  color: var(--editorColor, #333333);
  border-radius: 4px;
  padding: 2px 8px;
  font-size: 12px;
  cursor: pointer;
  opacity: 0.75;
}

.code-file-btn:hover,
.code-file-btn.on {
  opacity: 1;
}

.code-file-host {
  flex: 1 1 auto;
  min-height: 0;
  overflow: auto;
}

.code-file-host .cm-editor {
  height: 100%;
}

.code-file-output {
  flex: none;
  max-height: 40%;
  overflow: auto;
  border-top: 1px solid var(--editorColor10, rgba(0, 0, 0, 0.1));
  padding: 8px 12px;
  background: var(--floatBgColor, #ffffff);
}

.code-file-run-error {
  color: #e5636f;
  white-space: pre-wrap;
  font-family: Consolas, monospace;
  font-size: 12px;
}

.code-file-run-out {
  margin: 0;
  white-space: pre-wrap;
  word-break: break-word;
  font-family: Consolas, monospace;
  font-size: 12px;
  color: var(--editorColor, #333333);
}

.code-file-run-images {
  display: flex;
  flex-direction: column;
  gap: 8px;
}

.code-file-run-images img {
  max-width: 100%;
  background: #ffffff;
  border: 1px solid var(--editorColor10, rgba(0, 0, 0, 0.1));
  border-radius: 4px;
}

.code-file-run {
  color: #42b983;
}
</style>
