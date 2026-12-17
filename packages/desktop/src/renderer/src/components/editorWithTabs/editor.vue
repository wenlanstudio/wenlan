<template>
  <div
    ref="wrapperRef"
    class="editor-wrapper"
    :class="[
      { typewriter: typewriter, focus: focus, source: sourceCode, 'viewer-open': viewerOpen }
    ]"
    :dir="textDirection"
  >
    <div
      ref="editorRef"
      class="editor-component mt-scroll-area"
    />
    <media-viewer
      ref="mediaViewer"
      @open-change="viewerOpen = $event"
    />
    <el-dialog
      v-model="dialogTableVisible"
      :show-close="isShowClose"
      :modal="true"
      class="ag-insert-table-dialog"
      width="454px"
      center
      dir="ltr"
    >
      <template #title>
        <div class="dialog-title">
          {{ t('editor.insertTable.title') }}
        </div>
      </template>
      <el-form
        :model="tableChecker"
        :inline="true"
      >
        <el-form-item :label="t('editor.insertTable.rows')">
          <el-input-number
            ref="rowInput"
            v-model="tableChecker.rows"
            size="mini"
            controls-position="right"
            :min="1"
            :max="30"
          />
        </el-form-item>
        <el-form-item :label="t('editor.insertTable.columns')">
          <el-input-number
            v-model="tableChecker.columns"
            size="mini"
            controls-position="right"
            :min="1"
            :max="20"
          />
        </el-form-item>
      </el-form>
      <template #footer>
        <div class="dialog-footer">
          <el-button @click="dialogTableVisible = false">
            {{ t('common.cancel') }}
          </el-button>
          <el-button
            type="primary"
            @click="handleDialogTableConfirm"
          >
            {{ t('common.ok') }}
          </el-button>
        </div>
      </template>
    </el-dialog>
    <editor-search v-if="!sourceCode" />
    <ai-selection-bubble
      v-if="aiBubbleVisible"
      :visible="aiBubbleVisible"
      :x="aiBubbleX"
      :y="aiBubbleY"
      :selection="aiBubbleSelection"
      :source="aiBubbleSource"
      :dir="aiBubbleDir"
      :agent-id="aiBubbleAgentId"
      :agents="aiBubbleAgents"
      :doc-meta="aiBubbleDocMeta"
      @agent-change="onAiBubbleAgentChange"
      @close="aiBubbleVisible = false"
    />
  </div>
</template>

<script setup lang="ts">
import {
  ref,
  computed,
  shallowRef,
  reactive,
  watch,
  onMounted,
  onBeforeUnmount,
  nextTick,
  markRaw
} from 'vue'
import log from 'electron-log'
import {
  Muya,
  CodeBlockLanguageSelector,
  EmojiSelector,
  FootnoteTool,
  getBlock,
  ImageEditTool,
  ImagePathPicker,
  LinkTools,
  ParagraphQuickInsertMenu,
  TableChessboard,
  CODE_RUN_EVENT,
  SELECT_ALL_PARTIAL_EVENT,
  wordCount as muyaWordCount,
  type IHistorySelection,
  type IPreviewDiagramPayload,
  type IMuyaOptions,
  type IReplaceOption,
  type ISearchOption,
  type TableActionType,
  type IQuizAnswerPayload
} from '@muyajs/core'
import { saveDraft, submitAnswer, loadDrafts, debounceByQuestion } from '@/node/assessmentBridge'
import { useTeachingStore } from '@/store/teaching'
import { getMuyaLocale } from '@/util/muyaLocale'
import { parseDocMeta } from '@/util/docMeta'
import { DEFAULT_PLANTUML_SERVER } from '@shared/types/preferences'
import { isExternalAgentVisible } from '@shared/types/ai'
import { buildMuyaViewOptions, resolveCodeFont, resolveEditorFont } from '@/util/muyaViewOptions'
import { exportStyledHTML, type HeaderFooterPart } from '@/util/exportHtml'
import { applyCursor, isIndexCursor, serializeCursor } from '@/util/cursor'
import EditorSearch from '../search/index.vue'
import AiSelectionBubble from './aiSelectionBubble.vue'
import { computeAiBubblePosition } from '@/util/aiBubblePosition'
import MediaViewer from '../mediaViewer/index.vue'
import bus from '@/bus'
import notice from '@/services/notification'
import { useExecPanelStore } from '@/store/execPanel'
import Printer from '@/services/printService'
import { SpellcheckerLanguageCommand } from '@/commands'
import { SpellChecker } from '@/spellchecker'
import { isMac, animatedScrollTo } from '@/util'
import { scrollViewToAnchor, contentBlocks, blockText, viewAnchorOf, cursorAnchorOf } from '@/util/viewScrollSync'
import {
  POSITION_SYNC_ENABLED,
  blockIndexToLine,
  bumpCursorSeq,
  flushDocAnchorWrite,
  lastEditingSurface,
  lineToBlockIndex,
  onDocAnchorChange,
  readDocAnchor,
  rememberSurface,
  scheduleDocAnchorWrite,
  updateLineTable,
  writeDocAnchor
} from '@/util/docAnchor'
import { moveImageToFolder, uploadImage } from '@/util/fileSystem'
import { guessClipboardFilePath } from '@/util/clipboard'
import { dataURLToFile } from '@/util/dataURLToFile'
import { getCssForOptions, getHtmlToc, type PdfCssOptions, type HtmlTocOptions } from '@/util/pdf'
import { parsePaperTheme } from '@/util/paperPagination'
import { applyFormatVars, parseFormatSpec } from '@/util/formatSpec'
import {
  getTocHeadingScrollTop,
  resolveTocHeadingElement,
  TOP_LEVEL_HEADINGS_SELECTOR
} from '@/util/tocNavigation'
import { findActiveHeadingSlug, type HeadingPosition } from '@/util/findActiveHeading'
import { addCommonStyle } from '@/util/theme'
import { usePreferencesStore } from '@/store/preferences'
import { useEditorStore } from '@/store/editor'
import { useEditorViewStore } from '@/store/editorView'
import { useProjectStore } from '@/store/project'
import { useRoute } from 'vue-router'
import { storeToRefs } from 'pinia'
import { useI18n } from 'vue-i18n'
import {
  getSyntheticHistory,
  makeSyntheticHistory,
  pruneClosedTabState,
  readEngineHistory,
  resetSyntheticHistory,
  writeEngineHistory
} from './tabHistory'

// Importing the engine entrypoint auto-injects its editor CSS (the muya.ts
// module imports its stylesheets at load time). Desktop themes still target the
// legacy `ag-*` DOM (theme migration is a separate phase), so minor visual
// differences against the new `mu-*` DOM are expected.
import '@muyajs/core'
import '@/assets/themes/codemirror/one-dark.css'
import { type InputNumberInstance } from 'element-plus'

const { t } = useI18n()
const STANDAR_Y = 320

// `Muya.use(...)` appends to the static `Muya.plugins` array, and every
// `init()` instantiates the full list. Registration is process-global, so guard
// it with a module-level flag — otherwise remounting this component in the same
// renderer (window reuse / HMR) would register duplicate plugins and spawn
// duplicate UI handlers. The per-plugin option closures (imageAction/jumpClick)
// only read app-singleton Pinia stores, so capturing them once is correct.
let muyaPluginsRegistered = false

// The engine's `selection-change` / `json-change` payload. The consumed
// `@muyajs/core` declaration does not re-export this shape, so describe the
// fields the desktop reads (each is re-cast in the body); the index signature
// keeps the boundary permissive for anything not enumerated here.
interface MuyaChange {
  anchorPath?: Array<string | number>
  focusPath?: Array<string | number>
  anchorBlock?: { text?: string } | null
  focusBlock?: { text?: string } | null
  anchorBlockInfo?: { type?: string; functionType?: string } | null
  focusBlockInfo?: { type?: string; functionType?: string } | null
  affiliation?: EngineAffiliationEntry[]
  anchor?: { offset?: number } | null
  focus?: { offset?: number } | null
  cursorCoords?: { y?: number } | null
  formats?: SelectionFormatLike[]
  [key: string]: unknown
}

const props = defineProps<{
  markdown?: string
  cursor?: unknown
  textDirection: string
  platform?: string
  /** Which lens the live engine is rendering under — see `editorWithTabs`. */
  lens?: string | null
}>()

// Get stores
const preferencesStore = usePreferencesStore()
const editorStore = useEditorStore()
const editorViewStore = useEditorViewStore()
// 码透镜点块定位要开执行窗（§6.3）；execPanel store 不反向依赖本组件，无环。
const execPanelStore = useExecPanelStore()
const projectStore = useProjectStore()

// Use storeToRefs to extract reactive properties from the stores
const {
  // Preferences
  preferLooseListItem,
  autoPairBracket,
  autoPairMarkdownSyntax,
  autoPairQuote,
  bulletListMarker,
  orderListDelimiter,
  tabSize,
  listIndentation,
  frontmatterType,
  superSubScript,
  footnote,
  texMathDollars,
  texMathGfm,
  texMathSingleBackslash,
  texMathDoubleBackslash,
  highlightSyntax,
  inlineDiff,
  multilineBlockquote,
  isHtmlEnabled,
  softNewlineAsSpace,
  lineHeight,
  fontSize,
  codeFontSize,
  codeFontFamily,
  codeBlockLineNumbers,
  trimUnnecessaryCodeBlockEmptyLines,
  editorFontFamily,
  hideQuickInsertHint,
  hideLinkPopup,
  autoCheck,
  wrapCodeBlocks,
  imageInsertAction,
  imagePreferRelativeDirectory,
  imageRelativeDirectoryBase,
  imageRelativeDirectoryName,
  imageFolderPath,
  theme,
  sequenceTheme,
  hideScrollbar,
  spellcheckerEnabled,
  spellcheckerNoUnderline,
  spellcheckerLanguage,
  language,

  // Edit modes
  typewriter,
  focus,
  sourceCode
} = storeToRefs(preferencesStore)

// Editor store refs
const { currentFile, tabs } = storeToRefs(editorStore)

// Project store refs
const { projectTree } = storeToRefs(projectStore)

// Component state
// The preferences store keeps `sequenceTheme` a free-form string because it is
// read back from disk; the engine accepts only its two known values.
const toSequenceTheme = (value: string): IMuyaOptions['sequenceTheme'] =>
  value as IMuyaOptions['sequenceTheme']

const selectionChange = ref<unknown>(null)

// 外部 AI 桥接 P1：选区浮层（external-ai-bridge.md §4.1，renderer 自绘，
// 零 muya 改动）。门控：教学窗 / 源码模式不显示；学生账号等同普通用户。
const aiBubbleVisible = ref(false)
const aiBubbleX = ref(0)
const aiBubbleY = ref(0)
const aiBubbleSelection = ref('')
const aiBubbleSource = ref('')
const aiBubbleDir = ref('')
const aiBubbleAgentId = ref('')
const aiBubbleAgents = ref<Array<{ id: string; label: string; available: boolean }>>([])
// 文档元数据（front-matter 的 title/book/keywords 等）：站内问答读者立场的
// 领域锚点，随浮窗意图进 ask payload——「Follower」配上 book=大数据技术
// 原理与应用，模型才不会当英文单词查词典。
const aiBubbleDocMeta = computed(() => parseDocMeta(props.markdown ?? ''))
const aiRoute = useRoute()
const aiProject = useProjectStore()
let aiAgentsDetecting = false
let pointerDownInContainer = false
let aiBubbleRafId = 0

/**
 * Ctrl+A 只选中局部（单元格 / 整表 / 整块）时，用户容易误以为不支持全选。
 * 引擎每次局部升级都发 select-all-partial，这里每次会话最多提示 3 次。
 */
let selectAllHintCount = 0

const updateAiBubble = () => {
  if (aiRoute.path === '/teaching' || sourceCode.value) {
    aiBubbleVisible.value = false
    return
  }
  const muya = editor.value
  if (!muya) return
  const text = muya.getSelectedMarkdown() || ''
  if (!text.trim()) {
    aiBubbleVisible.value = false
    return
  }
  const rect = muya.getSelectionRect()
  if (!rect || (!rect.width && !rect.height)) {
    aiBubbleVisible.value = false
    return
  }
  const containerRect = editorRef.value?.getBoundingClientRect() ?? null
  const pos = computeAiBubblePosition(rect, containerRect)
  if (!pos) {
    aiBubbleVisible.value = false
    return
  }
  aiBubbleX.value = pos.x
  aiBubbleY.value = pos.y
  aiBubbleSelection.value = text
  aiBubbleSource.value = currentFile.value?.pathname || ''
  aiBubbleDir.value = aiProject.GET_ROOT_DIRECTORY() || ''
  // 默认 agent：defaultAgentId 优先，不可用 / 被禁时回退第一个可用项。
  if (!aiBubbleAgents.value.length && !aiAgentsDetecting) {
    aiAgentsDetecting = true
    window.electron.ai.detectAgents().then(detections => {
      const configured = preferencesStore.externalAgents
      aiBubbleAgents.value = detections
        .filter(d => isExternalAgentVisible(d.id))
        .map(d => ({
          ...d,
          label: configured.find(a => a.id === d.id)?.label || d.id
        }))
      applyDefaultAgent()
    }).catch(() => { /* 探测失败不阻断浮层显示 */ }).finally(() => {
      aiAgentsDetecting = false
    })
  } else if (aiBubbleAgents.value.length) {
    applyDefaultAgent()
  }
  aiBubbleVisible.value = true
}

const handleDocumentMouseUp = () => {
  if (!pointerDownInContainer) return
  pointerDownInContainer = false
  // 只读透镜（如「表」透镜）下单格拖选文字不经由 clickHandler 派发 selection-change，
  // 且用户拖选可能滑出容器边界再松手；下一帧等 TableRectSelection._onMouseUp 与
  // 原生选区都落定后再同步一次浮层（常规选区同拍幂等）。
  window.cancelAnimationFrame(aiBubbleRafId)
  aiBubbleRafId = window.requestAnimationFrame(() => {
    aiBubbleRafId = 0
    updateAiBubble()
  })
}

const applyDefaultAgent = (): void => {
  const configured = preferencesStore.externalAgents
  const usable = (id: string): boolean =>
    Boolean(configured.find(a => a.id === id)?.enabled) &&
    Boolean(aiBubbleAgents.value.find(a => a.id === id)?.available)
  const wanted = aiBubbleAgents.value.find(
    a => a.id === preferencesStore.defaultAgentId && usable(a.id)
  ) || aiBubbleAgents.value.find(a => usable(a.id))
  aiBubbleAgentId.value = wanted?.id || ''
}

/** 浮层内切换 agent = 写回全局默认（设置页与浮层同一语义）。 */
const onAiBubbleAgentChange = (id: string): void => {
  preferencesStore.SET_SINGLE_PREFERENCE({ type: 'defaultAgentId', value: id })
  aiBubbleAgentId.value = id
}
// `shallowRef`: the engine instance is `markRaw`d anyway, and a deep ref
// would map `Muya` through `UnwrapRef` and lose the class's own type.
const editor = shallowRef<Muya | null>(null)
const isShowClose = ref(false)
const dialogTableVisible = ref(false)
const tableChecker = reactive({
  rows: 4,
  columns: 3
})

// Template refs
const editorRef = ref<HTMLDivElement | null>(null)
// `.editor-wrapper` 的高度就是编辑滚动视口的高度（底部工具窗口展开时它会真实
// 收缩）。实测后写成 CSS 变量，供 .mu-container 的尾部留白与打字机居中位消费；
// 观察父级而不是滚动容器自身，避免「留白 → 内容盒变化 → 再观测」的回环。
const wrapperRef = ref<HTMLDivElement | null>(null)
let viewportObserver: ResizeObserver | null = null
const mediaViewer = ref<InstanceType<typeof MediaViewer> | null>(null)
const viewerOpen = ref(false)
const rowInput = ref<InputNumberInstance | null>(null)

// Non-reactive variables
let printer: Printer | null = null
let spellchecker: SpellChecker | null = null
let switchLanguageCommand: SpellcheckerLanguageCommand | null = null
// The engine has no `scroll` event; we listen on the scroll container directly.
let scrollHandler: ((e: Event) => void) | null = null

// The WYSIWYG caret captured the instant the user switches INTO source mode.
// Focus moves to CodeMirror while source mode is up, so by the time the tab is
// handed back (`replaceContent`) the live DOM selection no longer points into
// the muya tree. We stash the pre-source caret here and feed it to
// `replaceContent` as the rebuild boundary's restore-selection, so the first
// undo after the handoff returns the caret to where source mode was entered.
let preSourceModeSelection: IHistorySelection | null = null

// Per-tab monotonic save-tracking id allocator. The synthetic history entry id
// is a MONOTONIC, never-reused id keyed on the live document content (see
// `syntheticHistory.ts`), NOT the engine undo-stack depth: depth is reused
// across distinct documents at the same stack height, which falsely showed a
// divergently re-edited tab as clean (Phase G — G6). Reset whenever the engine
// reloads the document via `setContent` (which clears the engine history), so
// the reloaded content is the id-0 baseline matching the store's seeded
// `lastSavedHistoryId: 0`.
// The synthetic history tracker and the engine's own undo/redo history (a
// different shape than the desktop store's `tab.history`) both live in
// `tabHistory.ts` — the Columns view needs the engine history too, so it may
// not stay private to this component.

interface SelectionFormatLike {
  type: string
  [key: string]: unknown
}

// Container `blockName` → legacy `functionType`. The engine's affiliation
// entries carry `blockName` but not the legacy `functionType` the desktop
// menu-state builder keys off for `pre`/`figure` containers (table detection +
// Format-menu disable). Re-derive it here so `createApplicationMenuState`'s
// existing `pre`/`figure` branches fire. The `code$` / `multiplemath` /
// `frontmatter` / `html` / `table` values match the legacy muyajs vocabulary
// (`createApplicationMenuState`'s `/frontmatter|html|multiplemath|code$/` test
// and `=== 'table'` check).
const CONTAINER_FUNCTION_TYPE: Record<string, string> = {
  'code-block': 'fencecode',
  frontmatter: 'frontmatter',
  table: 'table',
  'html-block': 'html',
  'math-block': 'multiplemath',
  diagram: 'diagram'
}

interface EngineAffiliationEntry {
  type: string
  blockName: string
  listType?: string
  listItemType?: string
  isLooseListItem?: boolean
  [key: string]: unknown
}

// The engine's `selection-change` payload (since #4410) carries an
// `affiliation` chain (shared-ancestor paragraph-type blocks, outermost-first)
// plus per-endpoint `anchorBlockInfo`/`focusBlockInfo` describing the content
// leaf (`type: 'span'` + `functionType`), alongside the live `anchorBlock`/
// `focusBlock` refs (which carry `.text`). The desktop's application-menu state
// builder (`createApplicationMenuState`) and the selected-text derivation in
// `SELECTION_CHANGE` were written against the legacy `{ start, end, affiliation }`
// shape, so map the new payload onto it:
//   - `start.type`/`end.type` from the leaf info (`'span'`) so the
//     `start.type === 'span'` guards fire,
//   - `start.block.functionType`/`end.block.functionType` from the leaf info so
//     code-content / table-cell detection lights up,
//   - `start.block.text`/`end.block.text` from the live block so the store can
//     still slice the selected text (`SELECTION_CHANGE` → search prefill),
//   - `affiliation` straight through (entries already carry `type` +
//     `listType`/`listItemType`/`isLooseListItem`), surfacing a derived
//     `functionType` on `pre`/`figure` containers for table / code-fence keys.
const adaptSelectionChange = (changes: MuyaChange) => {
  const anchorPath = (changes.anchorPath ?? []) as Array<string | number>
  const focusPath = (changes.focusPath ?? anchorPath) as Array<string | number>
  const anchorBlock = changes.anchorBlock as { text?: string } | null | undefined
  const focusBlock = changes.focusBlock as { text?: string } | null | undefined
  const anchorInfo = changes.anchorBlockInfo as
    { type?: string; functionType?: string } | null | undefined
  const focusInfo = changes.focusBlockInfo as
    { type?: string; functionType?: string } | null | undefined
  const rawAffiliation = (changes.affiliation ?? []) as EngineAffiliationEntry[]
  const affiliation = rawAffiliation.map((entry) => {
    const functionType =
      entry.type === 'pre' || entry.type === 'figure'
        ? CONTAINER_FUNCTION_TYPE[entry.blockName]
        : undefined
    return functionType ? { ...entry, functionType } : entry
  })
  return {
    start: {
      key: anchorPath.join('/'),
      offset: (changes.anchor?.offset ?? 0) as number,
      block: { text: anchorBlock?.text, functionType: anchorInfo?.functionType },
      type: anchorInfo?.type
    },
    end: {
      key: focusPath.join('/'),
      offset: (changes.focus?.offset ?? 0) as number,
      block: { text: focusBlock?.text, functionType: focusInfo?.functionType },
      type: focusInfo?.type
    },
    affiliation
  }
}

// The engine reports only committed selections, so recounting per notification
// is cheap; a caret reports no text and stops here.
const setSelectionWordCountFromText = (selectedText: string) => {
  const hasSelection = selectedText.trim().length > 0
  if (!hasSelection && editorStore.selectionWordCount == null) return

  editorStore.SET_SELECTION_WORD_COUNT(hasSelection ? muyaWordCount(selectedText) : null)
}

// Watchers
// Prune per-tab engine/synthetic history bookkeeping when tabs close, so the
// maps don't accumulate stale entries (and their content -> id maps) over a long
// session. Watching the id set keeps this cheap — it only fires on tab add/close.
watch(
  () => tabs.value.map((t) => t.id),
  (ids) => {
    pruneClosedTabState(new Set(ids))
  }
)

// The Columns view is the same block tree as Page — muya's only difference is
// the `mu-columns-layout` class on the engine root (`utils/columns/DESIGN.md`),
// read by `.mu-editor.mu-columns-layout .mu-columns`. Toggling that one class
// keeps a single engine (and a single undo stack) serving both lenses, instead
// of booting a second instance per view. Done in JS rather than CSS because the
// rules live in the engine's stylesheet — re-declaring them here would drift.
const applyLens = (): void => {
  const container = editor.value?.domNode as HTMLElement | undefined
  if (!container) return
  container.classList.toggle('mu-columns-layout', props.lens === 'column')
  applyPaperTheme()
}

// 纸面主题（frontmatter `paperTheme`，如 thesis）：文/栏/页透镜同拍生效——
// 同一类名命中 thesis.theme.css 的同一组规则（.paper-theme-thesis .mu-container），
// 与纸叶真分片投影、打印导出链单源。只动排版层不动几何，分页等价性不破。
const applyPaperTheme = (): void => {
  const container = editor.value?.domNode as HTMLElement | undefined
  if (!container) return
  container.classList.toggle(
    'paper-theme-thesis',
    parsePaperTheme(props.markdown ?? '') === 'thesis'
  )
  // format 覆盖项（font-size 等）走 --fmt-* 变量内联挂容器，主题 CSS 用 var() 消费。
  applyFormatVars(container, props.markdown ?? '')
}

watch(
  () => props.markdown,
  () => {
    applyPaperTheme()
  }
)

// flow/column/page render the same blocks in different layouts, so the
// same `scrollTop` lands on a different region of the document — re-apply the
// tab's anchor once the class flip has been laid out (TODO1 #4). The table
// lens hides blocks instead, which invalidates a block index captured in
// another lens, so it is deliberately left alone. Page is the read-only
// projection's hidden service backend in fullscreen (A″) — no visible surface.
const FORM_LENSES = ['flow', 'column', 'page'] as const
const isFormLens = (lens: string | null | undefined): lens is (typeof FORM_LENSES)[number] =>
  lens != null && (FORM_LENSES as readonly string[]).includes(lens)
const restoreLensAnchor = (): void => {
  const anchor = readDocAnchor()
  if (anchor === null) return
  requestAnimationFrame(() =>
    scrollViewToAnchor(getScrollContainer(), { blockIndex: anchor.topBlock, text: anchor.text })
  )
}

watch(
  () => props.lens,
  (lens, prev) => {
    applyLens()
    if (lens !== prev) {
      aiBubbleVisible.value = false
      editor.value?.editor.selection.table.clear()
      if (isFormLens(lens) && isFormLens(prev)) {
        restoreLensAnchor()
      }
    }
  }
)

watch(typewriter, (value) => {
  if (value) {
    scrollToCursor()
  }
})

watch(focus, (value) => {
  if (editor.value) {
    editor.value.setFocusMode(value)
  }
})

// In source-code mode the Paragraph and Format menus operate on the hidden
// WYSIWYG engine, so grey them out. On return to WYSIWYG, re-apply the menu
// state for the CURRENT cursor context (a code block/table still disables some
// items) rather than blanket-enabling everything (#3531).
watch(sourceCode, (isSource) => {
  const windowId = window.marktext?.env?.windowId ?? -1
  if (isSource) {
    window.electron.ipcRenderer.send('mt::set-editor-format-menus-enabled', windowId, false)
    return
  }
  nextTick(() => {
    if (selectionChange.value) {
      pushSelectionMenuState(selectionChange.value as MuyaChange)
    } else {
      window.electron.ipcRenderer.send('mt::set-editor-format-menus-enabled', windowId, true)
    }
  })
})

// nextTick: the rebuilt headings have to be in the DOM before we pair them up.
watch(
  () => editorStore.listToc,
  () => {
    nextTick(rebuildHeadingCache)
  }
)

watch(fontSize, (value, oldValue) => {
  if (value !== oldValue && editor.value) {
    editor.value.setOptions({ fontSize: value })
  }
})

watch(lineHeight, (value, oldValue) => {
  if (value !== oldValue && editor.value) {
    editor.value.setOptions({ lineHeight: value })
  }
})

watch(editorFontFamily, (value, oldValue) => {
  if (value !== oldValue && editor.value) {
    editor.value.setOptions({ editorFontFamily: resolveEditorFont(value) })
  }
})

watch(preferLooseListItem, (value, oldValue) => {
  if (value !== oldValue && editor.value) {
    editor.value.setOptions({
      preferLooseListItem: value
    })
  }
})

watch(tabSize, (value, oldValue) => {
  if (value !== oldValue && editor.value) {
    editor.value.setOptions({ tabSize: value })
  }
})

watch(theme, (value, oldValue) => {
  if (value !== oldValue && editor.value) {
    // Agreement：Any black series theme needs to contain dark `word`.
    if (/dark/i.test(value)) {
      editor.value.setOptions(
        {
          mermaidTheme: 'dark',
          vegaTheme: 'dark'
        },
        true
      )
    } else {
      editor.value.setOptions(
        {
          mermaidTheme: 'default',
          vegaTheme: 'latimes'
        },
        true
      )
    }
  }
})

watch(sequenceTheme, (value, oldValue) => {
  if (value !== oldValue && editor.value) {
    editor.value.setOptions({ sequenceTheme: toSequenceTheme(value) }, true)
  }
})

watch(
  () => preferencesStore.drawioServer,
  (value, oldValue) => {
    if (value !== oldValue && editor.value) {
      editor.value.setOptions({ drawioServer: value }, true)
    }
  }
)

watch(listIndentation, (value, oldValue) => {
  if (value !== oldValue && editor.value) {
    editor.value.setListIndentation(value)
  }
})

watch(frontmatterType, (value, oldValue) => {
  if (value !== oldValue && editor.value) {
    editor.value.setOptions({ frontmatterType: value })
  }
})

// `setOptions(..., true)` re-renders headings in place without emitting
// `json-change`, so nothing else refreshes the outline after a toggle.
const applyOutlineAffectingOption = (options: Partial<IMuyaOptions>): void => {
  const muya = editor.value
  if (!muya) return
  muya.setOptions(options, true)
  editorStore.REFRESH_TOC(muya.getTOC())
}

watch(superSubScript, (value, oldValue) => {
  if (value !== oldValue) applyOutlineAffectingOption({ superSubScript: value })
})

watch(footnote, (value, oldValue) => {
  if (value !== oldValue) applyOutlineAffectingOption({ footnote: value })
})

watch(texMathDollars, (value, oldValue) => {
  if (value !== oldValue) applyOutlineAffectingOption({ texMathDollars: value })
})

watch(isHtmlEnabled, (value, oldValue) => {
  if (value !== oldValue && editor.value) {
    editor.value.setOptions({ disableHtml: !value }, true)
  }
})

watch(texMathGfm, (value, oldValue) => {
  if (value !== oldValue) applyOutlineAffectingOption({ texMathGfm: value })
})

watch(texMathSingleBackslash, (value, oldValue) => {
  if (value !== oldValue) applyOutlineAffectingOption({ texMathSingleBackslash: value })
})

watch(texMathDoubleBackslash, (value, oldValue) => {
  if (value !== oldValue) applyOutlineAffectingOption({ texMathDoubleBackslash: value })
})

watch(highlightSyntax, (value, oldValue) => {
  if (value !== oldValue) applyOutlineAffectingOption({ highlightSyntax: value })
})

watch(inlineDiff, (value, oldValue) => {
  if (value !== oldValue) applyOutlineAffectingOption({ inlineDiff: value })
})

watch(multilineBlockquote, (value, oldValue) => {
  if (value !== oldValue) applyOutlineAffectingOption({ multilineBlockquote: value })
})

watch(softNewlineAsSpace, (value, oldValue) => {
  if (value !== oldValue && editor.value) {
    editor.value.setOptions({ softNewlineAsSpace: value }, true)
  }
})

watch(hideQuickInsertHint, (value, oldValue) => {
  if (value !== oldValue && editor.value) {
    editor.value.setOptions({ hideQuickInsertHint: value })
  }
})

// M0 只读收口（视图模型 §6）：文/本之外一律只读——栏/表/图/码透镜在用户锁之外
// 再加一层锁，离开透镜按用户锁复原，不得顺手解开用户自己上的锁。引擎三层
// 强制（表面/事件/状态）不变，这里只翻选项；初始值仍由 buildMuyaViewOptions
// 带入（含用户锁），挂载后再补一次（覆盖透镜初始值，如启动即恢复到栏/表）。
// 值未变时跳过——setOptions({ readOnly }) 即便同值也触发整树重建
// （contenteditable 派生自构造期选项，须重建才能翻转），不能白付。
const READ_ONLY_LENSES = new Set(['column', 'table', 'code', 'figure'])
const isLensReadOnly = (): boolean => props.lens != null && READ_ONLY_LENSES.has(props.lens)

const applyReadOnlyLock = (): void => {
  const locked = editorStore.readOnly || isLensReadOnly()
  const engine = editor.value
  if (!engine || engine.options.readOnly === locked) return
  engine.setOptions({ readOnly: locked })
}

watch([() => editorStore.readOnly, () => props.lens], applyReadOnlyLock)

watch(wrapCodeBlocks, (value, oldValue) => {
  if (value !== oldValue && editor.value) {
    editor.value.setOptions({ wrapCodeBlocks: value })
  }
})

watch(autoPairBracket, (value, oldValue) => {
  if (value !== oldValue && editor.value) {
    editor.value.setOptions({ autoPairBracket: value })
  }
})

watch(autoPairMarkdownSyntax, (value, oldValue) => {
  if (value !== oldValue && editor.value) {
    editor.value.setOptions({ autoPairMarkdownSyntax: value })
  }
})

watch(autoPairQuote, (value, oldValue) => {
  if (value !== oldValue && editor.value) {
    editor.value.setOptions({ autoPairQuote: value })
  }
})

watch(trimUnnecessaryCodeBlockEmptyLines, (value, oldValue) => {
  if (value !== oldValue && editor.value) {
    editor.value.setOptions({ trimUnnecessaryCodeBlockEmptyLines: value })
  }
})

watch(bulletListMarker, (value, oldValue) => {
  if (value !== oldValue && editor.value) {
    editor.value.setOptions({ bulletListMarker: value })
  }
})

watch(orderListDelimiter, (value, oldValue) => {
  if (value !== oldValue && editor.value) {
    editor.value.setOptions({ orderListDelimiter: value })
  }
})

watch(hideLinkPopup, (value, oldValue) => {
  if (value !== oldValue && editor.value) {
    editor.value.setOptions({ hideLinkPopup: value })
  }
})

watch(autoCheck, (value, oldValue) => {
  if (value !== oldValue && editor.value) {
    editor.value.setOptions({ autoCheck: value })
  }
})

watch(codeFontSize, (value, oldValue) => {
  if (value !== oldValue && editor.value) {
    editor.value.setOptions({ codeFontSize: value })
    // Source-mode CodeMirror is a separate surface muya doesn't own.
    addCommonStyle({
      codeFontSize: value,
      codeFontFamily: codeFontFamily.value,
      hideScrollbar: hideScrollbar.value
    })
  }
})

watch(codeBlockLineNumbers, (value, oldValue) => {
  if (value !== oldValue && editor.value) {
    editor.value.setOptions({ codeBlockLineNumbers: value }, true)
  }
})

watch(codeFontFamily, (value, oldValue) => {
  if (value !== oldValue && editor.value) {
    editor.value.setOptions({ codeFontFamily: resolveCodeFont(value) })
    // Source-mode CodeMirror is a separate surface muya doesn't own.
    addCommonStyle({
      codeFontSize: codeFontSize.value,
      codeFontFamily: value,
      hideScrollbar: hideScrollbar.value
    })
  }
})

watch(hideScrollbar, (value, oldValue) => {
  if (value !== oldValue) {
    addCommonStyle({
      codeFontSize: codeFontSize.value,
      codeFontFamily: codeFontFamily.value,
      hideScrollbar: value
    })
  }
})

watch(spellcheckerEnabled, (value, oldValue) => {
  if (value === oldValue) return

  // Set Muya's spellcheck container attribute.
  editor.value?.setOptions({ spellcheckEnabled: value })

  // Disable native spell checker
  if (value) {
    spellchecker?.activateSpellchecker(spellcheckerLanguage.value)
  } else {
    spellchecker?.deactivateSpellchecker()
  }
})

watch(spellcheckerNoUnderline, (value, oldValue) => {
  if (value !== oldValue && editor.value) {
    // Hide only the spelling squiggle; the native checker (and its right-click
    // suggestions) stays controlled by `spellcheckerEnabled`.
    editor.value.setOptions({ spellcheckHideMarks: value })
  }
})

watch(spellcheckerLanguage, (value, oldValue) => {
  if (value !== oldValue && spellchecker) {
    spellchecker.lang = value
  }
})

watch(currentFile, (value, oldValue) => {
  if (value && value !== oldValue) {
    scrollToCursor(0)
    // Hide float tools if needed.
    if (editor.value) {
      editor.value.hideAllFloatTools()
    }
    // The viewer holds a node from the outgoing document, and keeps the
    // incoming one at `pointer-events: none` while it is up.
    mediaViewer.value?.close()
  }
})

watch(
  sourceCode,
  (value, oldValue) => {
    if (value && value !== oldValue) {
      // The viewer holds a rendering of a document that is about to stop being
      // shown, and holds the editor behind it inert while it is up.
      mediaViewer.value?.close()
      if (editor.value) {
        editor.value.hideAllFloatTools()
        // Flush the engine's queued rAF-batch ops into the tab before
        // sourceCode.vue mounts and snapshots `currentFile.markdown` — an edit
        // made in the same frame as the mode switch (e.g. a task-checkbox
        // click) would otherwise be missing from the snapshot, and the swap
        // back out of source mode cancels the scheduled flush, dropping the
        // edit permanently. Same guard as saving (#3803) and tab switch
        // (#2938).
        editor.value.flush()
        // Compute the WYSIWYG caret as a source-markdown `{ line, ch }` index
        // cursor JUST-IN-TIME, only when entering source mode (Phase G — G7),
        // and write it to the tab before sourceCode.vue mounts (`flush: 'sync'`
        // runs this before the `v-if`-gated child reads `props.muyaIndexCursor`
        // in its onMounted). This is the inverse of the `setCursorByOffset`
        // source -> WYSIWYG path. Computing it here rather than on every
        // json-change/selection-change avoids serializing the whole document on
        // each keystroke/caret move, and guarantees a fresh (never stale) value.
        if (currentFile.value) {
          currentFile.value.muyaIndexCursor = editor.value.getCursorOffset() ?? null
        }
        // Capture the block-key caret too (same fresh selection getCursorOffset
        // reads) so the post-handoff undo can restore it — see
        // `preSourceModeSelection`.
        preSourceModeSelection = editor.value.getSelection()
      }
    }
  },
  { flush: 'sync' }
)

// Methods
// muya types the callback as (linkInfo: ILinkInfo | null) and href itself can
// be null when the rendered link has no usable href (see issue #4356).
const jumpClick = (linkInfo: { href?: string | null } | null) => {
  if (!linkInfo) return
  const { href } = linkInfo
  editorStore.FORMAT_LINK_CLICK({ data: { href: href ?? null }, dirname: window.DIRNAME })
}

interface ImagePathSuggestion {
  type: 'directory' | 'file' | string
  file: string
  [key: string]: unknown
}

const imagePathAutoComplete = async (src: string) => {
  const files = (await editorStore.ASK_FOR_IMAGE_AUTO_PATH(src)) as unknown as ImagePathSuggestion[]
  return files.map((f) => {
    const iconClass = f.type === 'directory' ? 'icon-folder' : 'icon-image'
    return Object.assign(f, { iconClass, text: f.file + (f.type === 'directory' ? '/' : '') })
  })
}

const imageAction = async (
  image: string | File,
  id: string | null,
  alt: string = ''
): Promise<string> => {
  // TODO(Refactor): Refactor this method.
  if (!currentFile.value) return ''
  const { filename, pathname: currentPathname } = currentFile.value

  // A pasted screenshot / bitmap clipboard comes in as a `data:` URL string
  // rather than a file path. `moveImageToFolder` and `uploadImage` treat any
  // string as a local path, which would silently keep the base64 inline — so
  // normalize it back into a `File` up front and let the branches below handle
  // it as binary.
  if (typeof image === 'string' && image.startsWith('data:')) {
    const file = dataURLToFile(image)
    if (file) image = file
  }

  // Figure out the current working directory.
  // Save an image relative to the file, otherwise use the project root when available.
  const isTabSavedOnDisk = !!currentPathname
  let relativeBasePath: string | null = isTabSavedOnDisk
    ? window.path.dirname(currentPathname)
    : null
  if (isTabSavedOnDisk && imageRelativeDirectoryBase.value !== 'file' && projectTree.value) {
    const { pathname: rootPath } = projectTree.value as { pathname?: string }
    if (rootPath && window.fileUtils.isChildOfDirectory(rootPath, currentPathname)) {
      // Save assets relative to root directory.
      relativeBasePath = rootPath
    }
  }

  const getResolvedImagePath = (imagePath: string) => {
    const replacement = isTabSavedOnDisk
      ? filename.replace(/\.[^/.]+$/, '') // Filename w/o extension
      : ''
    return imagePath.replace(/\${filename}/g, replacement)
  }

  const resolvedGlobalImageFolderPath = getResolvedImagePath(imageFolderPath.value)
  const resolvedImageRelativeDirectoryName = getResolvedImagePath(imageRelativeDirectoryName.value) // assets/
  const resolvedImageRelativeFullDirectoryPath = relativeBasePath
    ? window.path.join(relativeBasePath, resolvedImageRelativeDirectoryName)
    : null // /root/dir/assets
  let destImagePath = ''
  switch (imageInsertAction.value) {
    case 'upload': {
      try {
        // Pass the full preferences state object to avoid dereferencing non-existent .value
        destImagePath = (await uploadImage(
          currentPathname,
          image,
          preferencesStore.$state as unknown as import('@/util/fileSystem').UploadImagePreferences
        )) as string
      } catch (err) {
        notice.notify({
          title: 'Upload Image',
          type: 'warning',
          message: err as string
        })
        destImagePath = (await moveImageToFolder(
          currentPathname,
          image,
          resolvedGlobalImageFolderPath
        )) as string
      }
      break
    }
    case 'folder': {
      if (isTabSavedOnDisk && imagePreferRelativeDirectory.value) {
        // `image` may be a path string (paste/drag/image-selector) — pass
        // `currentPathname` so moveImageToFolder can resolve relative paths
        // via `path.dirname(pathname)` instead of crashing on `dirname(null)`.
        destImagePath = (await moveImageToFolder(
          currentPathname,
          image,
          resolvedImageRelativeFullDirectoryPath as string,
          true,
          currentPathname
        )) as string
      } else {
        destImagePath = (await moveImageToFolder(
          currentPathname,
          image,
          resolvedGlobalImageFolderPath
        )) as string
      }
      break
    }
    case 'path': {
      if (typeof image === 'string') {
        // Input is a local path.
        destImagePath = image
      } else {
        // Save and move image to image folder if input is binary.

        // Respect user preferences if tab exists on disk.
        if (isTabSavedOnDisk && imagePreferRelativeDirectory.value) {
          destImagePath = (await moveImageToFolder(
            null as unknown as string,
            image,
            resolvedImageRelativeFullDirectoryPath as string,
            true,
            currentPathname
          )) as string
        } else {
          destImagePath = (await moveImageToFolder(
            currentPathname,
            image,
            resolvedGlobalImageFolderPath
          )) as string
        }
      }
      break
    }
  }

  if (id && sourceCode.value) {
    bus.emit('image-action', {
      id,
      result: destImagePath,
      alt
    })
  }
  return destImagePath
}

// Adapt the engine's `imageAction` contract (`{ src, alt, title }`) to the
// desktop's `imageAction(image, id, alt)`. The engine handles a single inline
// image edit (no `id` round-trip / source-mode bus event), so we pass `null`
// for `id`.
const muyaImageAction = (state: { src: string; alt?: string; title?: string }): Promise<string> =>
  imageAction(state.src, null, state.alt ?? '')

const imagePathPicker = () => {
  return editorStore.ASK_FOR_IMAGE_PATH()
}

// Growing a selection across blocks fires no `selection-change`.
// TODO(Selection): drop this and its `keyup` branch once the engine reports it.
const SELECTION_KEYS = new Set([
  'Shift',
  'ArrowLeft',
  'ArrowRight',
  'ArrowUp',
  'ArrowDown',
  'Home',
  'End',
  'PageUp',
  'PageDown'
])

const keyup = (event: KeyboardEvent) => {
  if (!sourceCode.value && editor.value && SELECTION_KEYS.has(event.key)) {
    setSelectionWordCountFromText(editor.value.getSelectedText())
  }
}

const switchSpellcheckLanguage = (languageCode: unknown) => {
  // This method is also called from bus, so validate state before continuing.
  if (!spellchecker?.isEnabled) {
    throw new Error(t('editor.spellcheck.disabledError'))
  }

  const lang = languageCode as string

  spellchecker
    .switchLanguage(lang)
    .then((switched: boolean) => {
      if (!switched) {
        // Unable to switch language due to missing dictionary. The spell checker is now in an invalid state.
        notice.notify({
          title: t('editor.spellcheck.title'),
          type: 'warning',
          message: t('editor.spellcheck.languageMissing', { languageCode: lang })
        })
      }
    })
    .catch((error: unknown) => {
      log.error(t('editor.spellcheck.errorSwitchingLanguage', { languageCode: lang }))
      log.error(error)

      const errMsg = (error as { message?: string } | null | undefined)?.message ?? String(error)
      notice.notify({
        title: t('editor.spellcheck.title'),
        type: 'error',
        message: t('editor.spellcheck.switchError', {
          languageCode: lang,
          error: errMsg
        })
      })
    })
}

const handleInvalidateImageCache = () => {
  if (editor.value) {
    editor.value.invalidateImageCache()
  }
}

const openSpellcheckerLanguageCommand = () => {
  if (!isMac) {
    bus.emit('show-command-palette', switchLanguageCommand)
  }
}

const replaceMisspelling = (payload: unknown) => {
  const { word, replacement } = payload as { word: string; replacement: string }
  if (editor.value) {
    editor.value.replaceCurrentWordInlineUnsafe(word, replacement)
  }
}

const handleUndo = () => {
  if (sourceCode.value) {
    return
  }

  if (editor.value) {
    editor.value.undo()
  }
}

const handleRedo = () => {
  if (sourceCode.value) {
    return
  }

  if (editor.value) {
    editor.value.redo()
  }
}

const handleSelectAll = () => {
  if (sourceCode.value) {
    return
  }

  const activeElement = document.activeElement as HTMLElement | null
  const nodeName = activeElement?.nodeName
  if (nodeName === 'INPUT' || nodeName === 'TEXTAREA') {
    const selectable = activeElement as HTMLInputElement | HTMLTextAreaElement | null
    if (selectable && typeof selectable.select === 'function') {
      selectable.select()
    }
    return
  }

  if (!editor.value) return
  // 只读透镜（如「表」透镜）下 contenteditable=false，点击单元格不会把
  // activeElement 移进 domNode；此时若已有表格矩形选区或原生选区落在
  // 编辑器内，Ctrl+A 仍应驱动 muya.selectAll()（单格 → 整表）。
  const domNode = editor.value.domNode
  const selNode = document.getSelection()?.anchorNode ?? null
  const selectionInsideEditor =
    editor.value.editor.selection.table.hasSelection ||
    (selNode != null && domNode.contains(selNode))

  if (editor.value.hasFocus() || selectionInsideEditor) {
    editor.value.selectAll()
  }
}

// Custom copyAsRich copyAsHtml pasteAsPlainText.
// `copyAsRich` writes the rendered HTML to `text/html` AND the plain text to
// `text/plain`, so pasting into Word/email yields formatted rich text (whereas
// `copyAsHtml` blanks `text/html` and puts the HTML source into `text/plain`).
const COPY_PASTE_METHOD_MAP: Record<string, 'copyAsRich' | 'copyAsHtml' | 'pasteAsPlainText'> = {
  copyAsRich: 'copyAsRich',
  copyAsHtml: 'copyAsHtml',
  pasteAsPlainText: 'pasteAsPlainText'
}
const handleCopyPaste = (type: unknown) => {
  if (editor.value) {
    const method = COPY_PASTE_METHOD_MAP[type as string]
    if (method) editor.value[method]()
  }
}

// 表格操作（右键菜单 + Alt+方向键共用）：引擎侧统一入口 Muya.tableAction，
// 光标不在表格内时引擎直接忽略。copyTable 返回整表序列化出的 GFM 文本，
// 由这里写入系统剪贴板（引擎自身不碰系统剪贴板；走 preload 暴露的
// Electron clipboard，菜单触发的 IPC 回调里没有用户手势，Web API 会被拒）。
const handleTableAction = (type: unknown) => {
  if (sourceCode.value || !editor.value) {
    return
  }
  const markdown = editor.value.tableAction(type as TableActionType)
  if (typeof markdown === 'string' && markdown) {
    window.electron.clipboard.writeText(markdown)
  }
}

const insertImage = (src: unknown) => {
  if (!sourceCode.value) {
    editor.value && editor.value.insertImage({ src: src as string })
  }
}

// muya's search/replace/find return the live Search instance (circular:
// Search -> muya -> ... -> ScrollPage) and each match carries a live `block`
// reference. The store deep-clones (JSON.stringify) its payload, so extract
// only the plain { index, matches, value } the search UI needs.
const toSearchMatches = (result: unknown) => {
  const r = (result ?? {}) as {
    index?: number
    value?: string
    matches?: Array<{ start: number; end: number; match: string }>
  }
  return {
    index: r.index ?? -1,
    matches: (r.matches ?? []).map((m) => ({ start: m.start, end: m.end, match: m.match })),
    value: r.value ?? ''
  }
}

const handleSearch = (payload: unknown) => {
  if (!editor.value) return
  const { value, opt } = payload as { value: string; opt?: ISearchOption }
  editorStore.SEARCH(toSearchMatches(editor.value.search(value, opt)))
  scrollToHighlight()
}

const handReplace = (payload: unknown) => {
  if (!editor.value) return
  const { value, opt } = payload as { value: string; opt?: IReplaceOption }
  editorStore.SEARCH(toSearchMatches(editor.value.replace(value, opt)))
}

const handleFindAction = (action: unknown) => {
  if (!editor.value) return
  editorStore.SEARCH(toSearchMatches(editor.value.find(action as 'previous' | 'next')))
  scrollToHighlight()
}

const handleUploadedImage = (url: unknown, deletionUrl?: unknown) => {
  insertImage(url)
  editorStore.SHOW_IMAGE_DELETION_URL(deletionUrl as string)
}

// `muya.domNode` is the contenteditable + scroll container (it inherits the
// `.editor-component` class from the original mount point and `overflow:auto`).
// The legacy engine exposed the same element as `muya.container`.
const getScrollContainer = (): HTMLElement | null =>
  (editor.value?.domNode as HTMLElement | undefined) ?? null

// Viewport-relative caret rect (mirrors the engine's `Selection.getCursorCoords`
// / legacy `cursorCoords`). Used for typewriter + keep-cursor-visible scrolling
// when we are not inside a `selection-change` event (which already supplies it).
const getCursorY = (): number | null => {
  const sel = window.getSelection()
  if (!sel || !sel.rangeCount) return null
  const range = sel.getRangeAt(0).cloneRange()
  let rects = range.getClientRects()
  if (rects.length === 0 && range.startContainer) {
    const parent =
      range.startContainer.nodeType === Node.ELEMENT_NODE
        ? (range.startContainer as Element)
        : range.startContainer.parentElement
    rects = parent ? parent.getClientRects() : rects
  }
  // Match Muya's caret geometry at soft wraps (#3510).
  return rects.length ? rects[range.collapsed ? rects.length - 1 : 0].y : null
}

// Only the slug-to-element pairing is cached. Positions are not: typing body
// text moves every later heading without changing the TOC, so a stored offset
// is stale within a keystroke and the highlight lands a section ahead.
interface CachedHeading {
  slug: string
  el: HTMLElement
}

let headingElementCache: CachedHeading[] = []

const rebuildHeadingCache = (): void => {
  const container = getScrollContainer()
  if (!container || editorStore.listToc.length === 0) {
    headingElementCache = []
    return
  }
  const headingEls = container.querySelectorAll(TOP_LEVEL_HEADINGS_SELECTOR)
  headingElementCache = editorStore.listToc
    .map((item, index) => {
      const el = headingEls[index] as HTMLElement | undefined
      if (!el || typeof item.slug !== 'string') return null
      return { slug: item.slug, el }
    })
    .filter((entry): entry is CachedHeading => entry != null)
}

// Measured with `getBoundingClientRect`, not `offsetTop`: the caret's position
// is fractional, and rounding the headings to whole pixels reports the one the
// caret sits in as the heading above it.
const updateActiveHeading = (viewportY: number): void => {
  if (headingElementCache.length === 0) return
  const positions: HeadingPosition[] = headingElementCache.map(({ slug, el }) => ({
    slug,
    top: el.getBoundingClientRect().top
  }))
  editorStore.SET_ACTIVE_HEADING(findActiveHeadingSlug(positions, viewportY))
}

const scrollToCursor = (duration = 300) => {
  nextTick(() => {
    const container = getScrollContainer()
    if (!container) return
    const y = getCursorY()
    if (y == null) return
    animatedScrollTo(container, container.scrollTop + y - STANDAR_Y, duration)
  })
}

const scrollToCords = (y: number) => {
  const container = getScrollContainer()
  if (!container) return
  // Depending on how much the user previously scrolled, sometimes the container has not fully rendered all elements.
  // Hence, container.scrollHeight < [saved scrollTop]
  // What we need to do is to temporarily add a padding to the container so that we can actually set the scrollTop without getting clamped.

  // 上次 restore 留下的临时 padding 必须先清掉再量高度：padding 没拆干净时
  // scrollHeight 被它垫高，y 永远「够得着」，下面的补设与拆除逻辑都不会再
  // 触发，文末拖着的空白就一直甩不掉（见 handleResetPaddingBottom）。
  const editorId = container.firstElementChild as HTMLElement | null
  if (editorId) {
    editorId.style.paddingBottom = ''
  }

  const maxScrollHeight = container.scrollHeight - container.clientHeight // max scroll height is actually calculated as such
  if (y > maxScrollHeight) {
    if (editorId) {
      editorId.style.paddingBottom = `${y - maxScrollHeight + 100}px` // 100px is the default editor padding
      // attach a resize observer so we know when to remove the padding when it is of the "correct" height
      resizeObserverForEditor.observe(editorId)
    }
  }
  requestAnimationFrame(() => {
    if (!container) return
    // wait for the padding to be applied (if any)
    container.style.visibility = 'visible'
    container.style.pointerEvents = 'auto'
    container.scrollTop = y
  })
}

// Smoothly scroll the editor so `anchor` sits at the standard caret offset.
// Shared by search highlights and non-heading in-document anchors.
const scrollElementIntoView = (anchor: Element | null | undefined, duration = 300) => {
  const container = getScrollContainer()
  if (!container || !anchor) return
  const { y } = anchor.getBoundingClientRect()
  animatedScrollTo(container, container.scrollTop + y - STANDAR_Y, duration)
}

const scrollToHighlight = () => {
  return scrollToElement('.mu-highlight')
}

/**
 * 把光标行对齐到剩余视口的竖直中点——执行面板点块行定位专用。
 *
 * 两个参照位都不对：
 * - `scrollToCursor` 对齐 STANDAR_Y（320px 打字机位）：底部工具窗口展开后
 *   视口只剩半截，那个位置正好落在面板背后，块「跳过去就看不见」；
 * - 视口顶部（旧做法）：块顶贴死太挤，且「定位」的自然语义是出现在眼前，
 *   居中比顶边更符合直觉。
 *
 * clientHeight 本身就是被面板占掉下半截之后的剩余视口（#2 真收缩），居中
 * 即「剩余空间的中点」；滚动目标越界由 scrollTop 的原生钳位兜底（贴文档
 * 顶/底时退化为尽力居中）。
 */
const scrollCursorToCenter = (duration = 200) => {
  nextTick(() => {
    const container = getScrollContainer()
    if (!container) return
    const y = getCursorY()
    if (y == null) return
    animatedScrollTo(
      container,
      Math.max(0, container.scrollTop + y - container.clientHeight / 2),
      duration
    )
  })
}

/**
 * 把编辑区滚到指定源码行（0 基）——mdcode2run 执行面板点块行时定位用。
 * 走引擎 sanctioned 的 `setCursorByOffset`（源码 {line,ch} → 块键光标），
 * 再把该行滚到剩余视口的竖直中点（见 scrollCursorToCenter）。
 */
const revealSourceLine = (payload: unknown) => {
  const line = (payload as { line?: unknown } | null)?.line
  if (typeof line !== 'number' || !editor.value) return
  const at = { line: Math.max(0, Math.floor(line)), ch: 0 }
  if (editor.value.setCursorByOffset({ anchor: at, focus: at })) {
    scrollCursorToCenter(200)
  }
}

/**
 * 执行面板结果卡图片的「弹大图」（#22 auto 面）：execPanel 在 app.vue 的
 * main-col 下、摸不到本组件的 MediaViewer 实例，走 bus 让本层开浮层。
 */
const handleExecImagePreview = (data: unknown) => {
  if (typeof data === 'string' && data) mediaViewer.value?.openImage(data)
}

// —— M0 跳转编辑（视图模型 §6.3）：栏/表双击哪块，跳回文的哪块 ——
// 同一活引擎实例，块即 muya 自己的块对象；但切回文会解锁、setOptions 的
// 整树重建让块对象失效——同一 state 重建出的树路径相同，先存 json1 路径，
// 切换后按路径重查。栏↔文是透镜切换（不重建组件），滚动走锚点恢复，锚点
// 先写成双击块，恢复目标即是它。
const contentPathAt = (target: Element): (string | number)[] | null => {
  const container = getScrollContainer()
  let el: Element | null = target
  while (el && el !== container && !getBlock(el)) el = el.parentElement
  if (!el || el === container) return null
  const block = getBlock(el)
  if (!block) return null
  const content = 'firstContentInDescendant' in block ? block.firstContentInDescendant() : block
  return content ? [...content.path] : null
}

// —— 码透镜点块定位（视图模型 §6.3）：单击代码块 → 执行窗打开并定位该块 ——
// 取文本/info 走 muya 块对象（与围栏 ▶ 的 detail 同源），面板侧 findFenceByCode
// 按原文 + info 精确反查才不落空；高亮走 mdcode2run-select-fence——绝不 revealBlock，
// 透镜里没有光标可扰。▶/复制按钮自带 stopPropagation，点它们不会进这里；
// 双击仍由 handleLensDblClick 跳回编辑面（面板已开不碍事）。
const handleLensCodeBlockClick = (event: MouseEvent): void => {
  if (props.lens !== 'code') return
  const target = event.target instanceof Element ? event.target : null
  const container = getScrollContainer()
  if (!target || !container || !container.contains(target)) return
  let el: Element | null = target
  while (el && el !== container && !getBlock(el)) el = el.parentElement
  if (!el || el === container) return
  const block = getBlock(el)
  if (!block || !('firstContentInDescendant' in block || 'text' in block)) return
  const content = 'firstContentInDescendant' in block ? block.firstContentInDescendant() : block
  const text = (content as { text?: string } | null)?.text ?? ''
  if (!text.trim()) return
  const info = (block as { meta?: { lang?: string } }).meta?.lang
    ?? (block as { parent?: { meta?: { lang?: string } } }).parent?.meta?.lang
    ?? ''
  execPanelStore.setOpen(true)
  bus.emit('mdcode2run-select-fence', { text, info })
}

const handleLensDblClick = (event: MouseEvent): void => {
  if (!isLensReadOnly()) return
  const target = event.target instanceof Element ? event.target : null
  const container = getScrollContainer()
  if (!target || !container || !container.contains(target)) return

  const blocks = contentBlocks(container)
  const topEl = blocks.find((b) => b.contains(target))
  const topIndex = topEl ? blocks.indexOf(topEl) : null
  const topText = topEl ? blockText(topEl) : undefined
  if (topIndex != null) writeDocAnchor({ topBlock: topIndex, text: topText, origin: 'scroll' })

  // 跳转目标（§6.3）：最近编辑面是本 → 经块首行表换算行号，锚写 topLine、
  // 切顶级视图 source（挂载恢复落在该行）；否则走文（下述同实例路径）。
  if (topIndex != null && lastEditingSurface() === 'source') {
    const line = blockIndexToLine(props.markdown ?? '', topIndex)
    if (line != null) writeDocAnchor({ topLine: line, topFrac: undefined, origin: 'reverse' })
    editorViewStore.toggleSourceMode()
    return
  }

  const path = contentPathAt(target)
  // 用户锁开着照常跳转，但不落光标（锁不变；非可编辑面上 setCursor 与表面
  // 打架——focus() 同理由此早退）。
  const userLocked = editorStore.readOnly
  editorViewStore.enterFlowEditor()
  if (!path || userLocked) return

  void nextTick().then(() => {
    requestAnimationFrame(() => {
      const content = editor.value?.editor?.scrollPage?.queryBlock([...path])
      if (content && 'setCursor' in content) {
        content.setCursor(0, 0, true)
        editor.value?.focus()
        scrollCursorToCenter(200)
      }
    })
  })
}

// —— M1 锚服务接线（§6.1/§6.3）——
const LINE_TABLE_DEBOUNCE_MS = 300
let lineTableTimer = 0

// 锚订阅（§6.2 双向滚动同步 2026-11-20 再裁决）：文是双向的对等面——
// ① reverse 锚（栏投影单击/双击）→ 块顶对齐（§6.3 粒度=块级）；② 栏投影
// 用户滚动发来的 scroll 锚（source=column）→ 按**行位比例**对齐（R_flow：
// 块顶 + 块内行进度×块高，与投影同一阅读进度）；连续锚用追赶节拍（近距
// 离瞬移、远距离平滑）。自己写的锚（source=flow）不吃——自身滚动引发的
// 回声由各面的宽限窗与 ε 幂等消化，这里再挡一层。
// 程序对齐动画窗：跟随/反向对齐发起后短窗内，本面的 scroll 锚是动画回声，
// 打 echo 标（接收面无条件丢弃）；用户在窗内的真实滚动也会被标——代价是
// 对面最多滞后一个窗长，换取不追动画中间帧（/causer 打标原则）。窗长必须
// 盖过 Chromium smooth 滚动全程（700ms 会在长距对齐的中后段漏标，对面逐帧
// 追动画——deck 双向真机 trace 抓出）。
let alignUntil = 0
// 点击驱动同步（§6.2 降级 2026-11-21）：mousedown 置位，selection-change 里
// 落光标时消费——打字/键盘移动光标不触发同步，点击是唯一触发。
let clickCursorPending = false

const offDocAnchor = onDocAnchorChange((anchor) => {
  if (!anchor || !POSITION_SYNC_ENABLED) return
  if (props.lens !== 'flow' && props.lens !== 'column') return
  if (anchor.source === 'flow') return // 自己的回声

  if (anchor.origin === 'reverse') {
    alignUntil = Date.now() + 1400
    requestAnimationFrame(() => {
      let index = anchor.topBlock
      if (anchor.topLine != null) {
        const at = lineToBlockIndex(props.markdown ?? '', Math.max(1, Math.floor(anchor.topLine)))
        if (at != null) index = at
      }
      scrollViewToAnchor(
        getScrollContainer(),
        { blockIndex: index, text: anchor.text },
        { behavior: 'smooth' }
      )
    })
    return
  }

  // §6.2 降级（2026-11-21）：滚动不再驱动同步——column/deck 的滚动锚不在
  // 此消费（无滚动跟随）。reverse（栏/览的点击）走上方分支。
})

/**
 * Scrolls the editor to the heading for a TOC entry. See
 * `resolveTocHeadingElement` for why the slug is resolved by document order
 * against the top-level headings only.
 * @param slug The TOC entry's slug from the `scroll-to-header` bus event.
 */
const scrollToHeader = (slug: unknown) => {
  const container = getScrollContainer()
  if (!container) return
  const heading = resolveTocHeadingElement(container, editorStore.listToc, slug)
  if (!heading) return
  animatedScrollTo(container, getTocHeadingScrollTop(container, heading), 300)
}

// Scrolls to a non-heading in-document anchor target (e.g. a custom
// `<a id="...">`) resolved by `FORMAT_LINK_CLICK` via `getElementById`.
const scrollToAnchorElement = (element: unknown) => {
  if (element instanceof Element) scrollElementIntoView(element)
}

const scrollToElement = (selector: string) => {
  // Scroll to search highlight word
  scrollElementIntoView(document.querySelector(selector))
}

interface ExportOptions {
  type: string
  header?: unknown
  footer?: unknown
  headerFooterStyled?: unknown
  htmlTitle?: string
  pageSize?: string
  pageSizeWidth?: number
  pageSizeHeight?: number
  isLandscape?: boolean
  [key: string]: unknown
}

const handleExport = async (options: unknown) => {
  const opts = options as ExportOptions
  const { type, headerFooterStyled, htmlTitle } = opts

  if (!/^pdf|print|styledHtml$/.test(type)) {
    throw new Error(`Invalid type to export: "${type}".`)
  }

  const muya = editor.value
  if (!muya) return

  const markdown = muya.getMarkdown()
  const formatSpec = parseFormatSpec(markdown)
  const extraCss = await getCssForOptions({
    ...(opts as unknown as PdfCssOptions),
    ...(formatSpec ? { formatSpec } : {})
  })
  const htmlToc = getHtmlToc(muya.getTOC(), opts as unknown as HtmlTocOptions)
  const header = (opts.header ?? null) as HeaderFooterPart | null
  const footer = (opts.footer ?? null) as HeaderFooterPart | null

  switch (type) {
    case 'styledHtml': {
      try {
        const content = await exportStyledHTML(muya, markdown, {
          title: htmlTitle || '',
          printOptimization: false,
          extraCss,
          toc: htmlToc,
          dir: props.textDirection
        })
        editorStore.EXPORT({ type, content })
      } catch (err) {
        log.error('Failed to export document:', err)
        notice.notify({
          title: t('editor.export.failed', { type: htmlTitle || 'html' }),
          type: 'error',
          message:
            (err as { message?: string } | null | undefined)?.message ?? t('editor.export.error')
        })
      }
      break
    }
    case 'pdf': {
      // NOTE: We need to set page size via Electron.
      try {
        const { pageSize, pageSizeWidth, pageSizeHeight, isLandscape } = opts
        const pageOptions = {
          pageSize,
          pageSizeWidth,
          pageSizeHeight,
          isLandscape
        }

        const html = await exportStyledHTML(muya, markdown, {
          title: '',
          printOptimization: true,
          extraCss,
          toc: htmlToc,
          header,
          footer,
          headerFooterStyled: headerFooterStyled as boolean | undefined,
          dir: props.textDirection
        })
        await printer!.renderMarkdown(html, props.textDirection)
        editorStore.EXPORT({ type, pageOptions })
      } catch (err) {
        log.error('Failed to export document:', err)
        notice.notify({
          title: t('editor.export.failed', { type: 'PDF' }),
          type: 'error',
          message: t('editor.export.errorExporting', { type: htmlTitle || 'PDF' })
        })
        handlePrintServiceClearup()
      }
      break
    }
    case 'print': {
      // NOTE: Print doesn't support page size or orientation.
      try {
        const html = await exportStyledHTML(muya, markdown, {
          title: '',
          printOptimization: true,
          extraCss,
          toc: htmlToc,
          header,
          footer,
          headerFooterStyled: headerFooterStyled as boolean | undefined,
          dir: props.textDirection
        })
        await printer!.renderMarkdown(html, props.textDirection)
        editorStore.PRINT_RESPONSE()
      } catch (err) {
        log.error('Failed to export document:', err)
        notice.notify({
          title: t('editor.print.failed'),
          type: 'error',
          message: t('editor.print.error', { title: htmlTitle || '' })
        })
        handlePrintServiceClearup()
      }
      break
    }
  }
}

const handlePrintServiceClearup = () => {
  printer!.clearup()
}

// Push the current selection to the application-menu / toolbar state. Called on
// every muya selection-change, and again right after a paragraph action: a no-op
// action (e.g. "Paragraph" inside a list/quote) fires no selection-change, so the
// clicked checkbox menu item's auto-toggled OS checkmark would otherwise linger.
const pushSelectionMenuState = (changes: MuyaChange) => {
  editorStore.SELECTION_CHANGE({
    ...adaptSelectionChange(changes),
    // Read the live block tree (O(1)) rather than getState(), which deep-clones
    // the whole document — this runs on every cursor move.
    hasFrontMatter: editor.value?.editor?.scrollPage?.firstChild?.blockName === 'frontmatter'
  })
  // The active inline formats ride along on selection-change — drive the format
  // menu/toolbar state from them.
  editorStore.SELECTION_FORMATS((changes.formats ?? []) as SelectionFormatLike[])
}

const handleEditParagraph = (type: unknown) => {
  // These commands act on the hidden WYSIWYG engine, so block them in
  // source-code mode (mirrors handleUndo/handleSelectAll) — otherwise e.g. the
  // Insert Table wizard opens and writes to the invisible editor (#3531).
  if (sourceCode.value) {
    return
  }
  if (type === 'table') {
    tableChecker.rows = 4
    tableChecker.columns = 3
    dialogTableVisible.value = true
    nextTick(() => {
      rowInput.value?.focus()
    })
  } else if (editor.value) {
    editor.value.updateParagraph(type as string)
    // Re-sync the menu so a no-op action (e.g. "Paragraph" inside a list/quote)
    // does not leave the clicked checkbox item checked. A real conversion fires
    // its own selection-change, which resyncs again.
    if (selectionChange.value) {
      pushSelectionMenuState(selectionChange.value as MuyaChange)
    }
  }
}

// handle `duplicate`, `delete`, `create paragraph below`
const handleParagraph = (type: unknown) => {
  if (sourceCode.value) {
    return
  }
  if (editor.value) {
    switch (type) {
      case 'duplicate': {
        return editor.value.duplicate()
      }
      case 'createParagraph': {
        return editor.value.insertParagraph('after', '', true)
      }
      case 'deleteParagraph': {
        return editor.value.deleteParagraph()
      }
      default:
        console.error(`unknown paragraph edit type: ${type}`)
    }
  }
}

const handleInlineFormat = (type: unknown) => {
  if (sourceCode.value) {
    return
  }
  editor.value && editor.value.format(type as string)
}

const handleDialogTableConfirm = () => {
  dialogTableVisible.value = false
  editor.value && editor.value.createTable(tableChecker)
}

interface FileLoadedPayload {
  id?: string
  markdown?: string
  cursor?: unknown
}

// listen for `open-single-file` event, it will call this method only when open a new file.
const setMarkdownToEditor = (payload: unknown) => {
  const { id, markdown: newMarkdown, cursor: newCursor } = (payload ?? {}) as FileLoadedPayload
  if (editor.value) {
    // `setContent` resets the document and clears the undo history; only set a
    // cursor afterwards (a freshly-opened file has no history to restore).
    editor.value.setContent(newMarkdown ?? '')
    // 行表随文件装载即时重建（§6.0）：运行中 mt::open-file / file-changed 换
    // 内容走本路径，不一定触发 json-change——行表缓存会滞留装载前的旧 md，
    // 跟随链路的行位换算（viewAnchorOf/块内插值）全部失效。与 json-change
    // 的防抖重建同源。
    try {
      updateLineTable(editor.value.getMarkdown(), editor.value.getBlockStartLines())
    } catch (e) {
      console.error('[editor] line table seed on file load failed:', e)
    }
    // The freshly loaded content is this tab's clean baseline (id 0). Re-seed
    // the monotonic save-tracking allocator so undoing an edit back to this
    // content reads as clean again (matches the store's `lastSavedHistoryId: 0`).
    // Seed from the engine's OWN serialization of the loaded document (not the
    // raw payload) so it matches the markdown later emitted on `json-change`
    // — the engine may normalize trailing newlines / whitespace on round-trip.
    if (id) {
      resetSyntheticHistory(id, editor.value.getMarkdown())
    }
    if (newCursor) {
      applyCursor(editor.value, newCursor)
      // A folder-search jump carries an index cursor; a freshly opened file
      // starts scrolled to the top, so reveal the resolved caret.
      if (isIndexCursor(newCursor)) {
        scrollToCursor()
      }
    }
    // `setContent` rebuilds the block tree synchronously but fires no
    // `json-change`, so seed the TOC explicitly (otherwise it stays empty until
    // the first edit, and a file switch keeps the previous file's TOC).
    editorStore.UPDATE_TOC(editor.value.getTOC())
    // A freshly created/opened tab should be ready to type into.
    if (editorStore.TAKE_OPEN_INTENT(currentFile.value?.pathname) !== false) focusFreshEditor()
  }
}

interface FileChangePayload {
  id?: string
  markdown?: string
  cursor?: unknown
  renderCursor?: boolean
  history?: unknown
  scrollTop?: number
  muyaIndexCursor?: unknown
  blocks?: unknown
  isReload?: boolean
}

// listen for markdown change form source mode or change tabs etc
const handleFileChange = (payload: unknown) => {
  const {
    id,
    markdown: newMarkdown,
    cursor: newCursor,
    muyaIndexCursor,
    history: payloadHistory,
    scrollTop,
    isReload
  } = (payload ?? {}) as FileChangePayload
  if (!editor.value) return
  aiBubbleVisible.value = false
  const container = getScrollContainer()
  if (!container) return

  if (typeof newMarkdown === 'string') {
    // Returning from source-code mode: the WYSIWYG engine is never unmounted
    // while source mode is up (index.vue overlays it via `v-if`), so it still
    // holds the PRE-source-mode document and undo history. Record the bulk
    // source-mode edit as a SINGLE engine undo boundary via `replaceContent`
    // (PG14 parity): the first Ctrl+Z after the handoff reverts the entire
    // source-mode change in one step, matching legacy muyajs' full-state
    // snapshot history. `replaceContent` builds a fully-invertible whole-document
    // ot-json1 op and applies undo/redo via a full block-tree rebuild (never the
    // incremental pick/drop walker), so arbitrary block-type changes round-trip
    // safely.
    //
    // Detection: only sourceCode.vue's onBeforeUnmount emits `file-changed` with
    // a source-mode index cursor AND no block-key `cursor` AND no `history`
    // (see sourceCode.vue ~L368). Every tab-switch / file-reload emitter in
    // editor.ts carries both `cursor` and `history` alongside, so requiring
    // those absent reliably isolates the WYSIWYG<-source handoff from a tab
    // activation that merely replays a tab's persisted `muyaIndexCursor`.
    const isSourceModeHandoff =
      isIndexCursor(muyaIndexCursor) && !newCursor && payloadHistory == null

    if (isSourceModeHandoff) {
      // Record the bulk source-mode edit as a single undo boundary. When the
      // document is unchanged this is a no-op (returns false) and the existing
      // history/content already match — either way the caret still needs
      // remapping below.
      editor.value.replaceContent(newMarkdown, preSourceModeSelection)
      preSourceModeSelection = null
      editorStore.UPDATE_TOC(editor.value.getTOC())
      // Map the CodeMirror `{ line, ch }` cursor onto a block-key cursor so the
      // WYSIWYG caret lands where the source-mode cursor was (PG2).
      editor.value.setCursorByOffset(muyaIndexCursor)
    } else if (isReload) {
      // External disk reload (`loadChange`): the tab is already the live engine
      // document, so record the new on-disk content as a SINGLE invertible undo
      // boundary via `replaceContent` (legacy muyajs full-state-snapshot parity)
      // — the first undo after the reload restores the pre-reload document in one
      // step. `setContent` would clear the engine history and lose that boundary;
      // restoring the per-tab engine history (the tab-switch path) would clobber
      // it too. `replaceContent` preserves the existing undo stack and pushes the
      // boundary on top.
      //
      // The new content is this tab's clean baseline (the store seeds
      // `lastSavedHistoryId: 0`), so re-seed the save-tracking allocator BEFORE
      // applying: `replaceContent` fires a SYNCHRONOUS `json-change` that would
      // otherwise mark the tab dirty against the stale (pre-reload) baseline.
      if (id) {
        resetSyntheticHistory(id, newMarkdown)
      }
      editor.value.replaceContent(newMarkdown)
      editorStore.UPDATE_TOC(editor.value.getTOC())
      if (newCursor) {
        applyCursor(editor.value, newCursor)
      }
    } else {
      // Tab switch / programmatic content swap: `setContent` replaces the
      // document and clears history, so restore the real engine history (kept
      // per-tab) afterwards — preserves undo/redo on in-session tab switch. The
      // `history` in the payload is the synthetic desktop-shaped history used
      // for save tracking, not the engine history.
      editor.value.setContent(newMarkdown)
      // Tab switch swaps content without firing `json-change`, so re-seed the
      // TOC (otherwise returning to an open tab keeps the other tab's TOC).
      editorStore.UPDATE_TOC(editor.value.getTOC())
      if (newCursor) {
        applyCursor(editor.value, newCursor)
      } else if (isIndexCursor(muyaIndexCursor)) {
        // Source-mode handoff for a tab the engine has no history for (e.g.
        // first interaction after load): fall back to a caret-only remap. The
        // engine runs its own setContent dance internally, so restore the
        // history after.
        editor.value.setCursorByOffset(muyaIndexCursor)
      }
      const savedEngineHistory = id ? readEngineHistory(id) : undefined
      if (savedEngineHistory) {
        editor.value.setHistory(savedEngineHistory)
      }
      // First activation of a tab the save-tracking allocator has never seen:
      // seed its clean baseline from the engine's serialization now, before
      // any edit. For a tab that already has a tracker this is a no-op —
      // switching back must keep the existing content -> id map.
      if (id) {
        getSyntheticHistory(id, editor.value.getMarkdown())
      }
    }
  } else if (newCursor) {
    applyCursor(editor.value, newCursor)
  }

  if (typeof scrollTop === 'number') {
    container.style.visibility = 'hidden'
    container.style.pointerEvents = 'none'
    scrollToCords(scrollTop)
  } else {
    container.style.visibility = 'visible'
    container.style.pointerEvents = 'auto'
    scrollToCursor(0)
  }
}

const handleInsertParagraph = (location: unknown) => {
  editor.value && editor.value.insertParagraph(location as Parameters<Muya['insertParagraph']>[0])
}

// §4.5 / §4.6 — column marker commands. Markers go inline: the comment is
// appended to the top-level paragraph at the cursor, where the inline renderer
// draws it as a trailing badge while the export pipeline still reads it as a
// top-level token. A cursor outside a top-level paragraph (heading / list /
// blockquote / code block) falls back to a standalone paragraph, which
// htmlPreview renders as a block badge (§4.6 fallback; §1.3 #7 stays intact).
// An empty string still inserts a plain paragraph — `columns.insert-group`
// uses one to open an empty first column.
const handleInsertColumns = (payload: unknown) => {
  if (!editor.value) return
  const texts = (payload as { texts?: unknown } | undefined)?.texts
  if (!Array.isArray(texts)) return
  for (const text of texts) {
    if (typeof text !== 'string') continue
    if (text === '') {
      editor.value.insertParagraph('after', '', true)
      continue
    }
    if (!editor.value.insertColumnMarker(text)) editor.value.insertParagraph('after', text, true)
  }
}

const blurEditor = () => {
  editor.value?.blur(false, true)
}

const flushActiveEditor = () => {
  editor.value?.flush()
}

// The engine's `focus()` only sets the selection range; the contenteditable
// also needs DOM focus or no caret blinks.
const focusEditor = () => {
  const ed = editor.value
  if (!ed) return
  ed.domNode.focus()
  ed.focus()
}

// Focus a freshly opened/created tab's editor. The sibling `file-changed`
// handler (emitted first, while the store commits the tab switch) hides the
// editor and queues a `requestAnimationFrame` via `scrollToCords` to restore
// it, and focus() is a no-op while the container is `visibility:hidden`. Our
// rAF is registered after that restore rAF, so it runs once the editor is
// visible; then take DOM focus (the engine's `focus()` only sets the selection
// range — the contenteditable also needs focus or no caret blinks) and place
// the caret at the document start.
const focusFreshEditor = () => {
  requestAnimationFrame(() => {
    const ed = editor.value
    if (!ed) return
    ed.domNode.focus()
    ed.focus()
  })
}

// When a focus-trapping modal (the command palette) opens, release the editor's
// contenteditable focus first. element-plus's el-dialog restores focus to the
// previously focused element on close; restoring it into the engine's
// contenteditable while its selection is uncommitted makes the focus-trap and
// the engine's selection handling fight, freezing the renderer. Blurring up
// front removes the editor as the restore target and avoids the loop.
const handleModalOpening = () => {
  if (editor.value && editor.value.hasFocus()) {
    editor.value.blur(true, true)
  }
}

// macOS Edit → Screenshot. The main process captures the region, saves it to a
// PNG, and hands us the path. `document.execCommand('paste')` no longer fires in
// Electron 42 Chromium, so insert the saved image at the cursor through the
// engine (routing via `imageAction` → upload/folder/path).
const handleScreenShot = (filePath?: unknown) => {
  if (editor.value && typeof filePath === 'string' && filePath) {
    editor.value.pasteImage(filePath)
  }
}

const handleResetPaddingBottom = () => {
  const container = getScrollContainer()
  if (!container) return
  const firstChild = container.firstElementChild as HTMLElement | null
  if (!firstChild) return
  const newScrollableHeightWithoutPadding =
    container.scrollHeight - container.clientHeight - parseFloat(firstChild.style.paddingBottom)

  if (currentFile.value && newScrollableHeightWithoutPadding > currentFile.value.scrollTop) {
    // 临时 padding 写在 firstElementChild（.mu-container）上，就得从它身上撤——
    // 原先清的是 container（从没被写过，纯上游化石），内联 padding 永久残留：
    // 内联样式盖过样式表里的 20px 尾距，文末拖出一段上次滚动深度长度的可滚
    // 空白（2026-11-21「文视图末尾非常多空白」根因，marktext 上游遗留）。
    firstChild.style.paddingBottom = ''
    resizeObserverForEditor.unobserve(firstChild) // padding 已撤，停止观察
  }
}

const handleLanguageChanged = (newLocale?: unknown) => {
  if (editor.value) {
    const locale = typeof newLocale === 'string' ? newLocale : language.value
    editor.value.locale(getMuyaLocale(locale))
  }
}
const resizeObserverForEditor = new ResizeObserver(handleResetPaddingBottom)

/** WenLan 代码块复制按钮：core 的 a.mu-code-copy 点击走 execCommand('copy')，
 *  无对外回调，复制成功后 UI 毫无反馈。这里在 document 捕获阶段抢先拦下，
 *  自己从代码块 DOM 取纯文本写剪贴板，再给按钮加 .wenlan-copied 就地变勾
 *  （CSS 在 wenlan.theme.css，1.2s 后自动移除）。仅在 WenLan 主题下接管，
 *  其他主题一律放行 core 原生行为，保持原封不动。
 *  监听挂 document 而非 editorRef：视图重建会换掉编辑器 DOM。 */
const WENLAN_COPIED_CLASS = 'wenlan-copied'
const WENLAN_COPIED_MS = 1200
const wenlanCopyTimers = new WeakMap<HTMLElement, number>()

const handleWenlanCodeCopy = (event: MouseEvent): void => {
  if (theme.value !== 'wenlan') return
  const target = event.target as HTMLElement | null
  const button = target?.closest?.('a.mu-code-copy') as HTMLElement | null
  if (!button) return
  // pre.mu-code-block > code.mu-code > span.mu-codeblock-content
  const block = button.closest('pre.mu-code-block, pre.mu-frontmatter')
  const content = block?.querySelector('.mu-codeblock-content')
  if (!content) return
  event.preventDefault()
  event.stopPropagation() // 拦掉 core 绑在按钮上的 click handler
  void window.electron.clipboard.writeText(content.textContent ?? '')
  // 就地变勾：同一按钮重复点击时重置计时器，避免提前复原
  button.classList.add(WENLAN_COPIED_CLASS)
  const prev = wenlanCopyTimers.get(button)
  if (prev) window.clearTimeout(prev)
  const timer = window.setTimeout(() => {
    button.classList.remove(WENLAN_COPIED_CLASS)
    wenlanCopyTimers.delete(button)
  }, WENLAN_COPIED_MS)
  wenlanCopyTimers.set(button, timer)
}

/** 围栏 ▶ 只发一个 DOM 事件；行号换算 / 展开面板由 execPanel 接手（issue #4）。
 *  空围栏也要把事件送出去：execPanel 至少会展开面板给出提示，静默 return
 *  会让用户以为按钮是坏的。 */
const handleCodeRunRequest = (event: Event): void => {
  // 多个 editor 实例可能同时挂 document 监听；同一事件只转发一次。
  const once = event as Event & { __codeRunHandled?: boolean }
  if (once.__codeRunHandled) return
  once.__codeRunHandled = true

  // 只读投影里按钮被 CSS 隐藏，归属校验仍做一层，避免别的 muya 实例误触。
  const target = event.target as Element | null
  if (!target || !target.closest('.editor-component') || target.closest('.leaf-projection')) return

  const detail = (event as CustomEvent<{ text?: string; info?: string }>).detail
  const text = detail?.text ?? ''
  const info = detail?.info ?? ''
  bus.emit('mdcode2run-run-fence', { text, info })
}

onMounted(() => {
  printer = new Printer()

  // issue #2：把「真实可用的编辑视口高度」发布成 CSS 变量。面板展开/拖拽时
  // .editor-wrapper 会跟着 .workspace 收缩，留白与打字机居中位随之收敛，不再
  // 按 100vh 把内容铺到面板背后。
  const wrapper = wrapperRef.value
  if (wrapper) {
    const publishViewportHeight = (): void => {
      wrapper.style.setProperty(
        '--editorViewportHeight',
        `${Math.round(wrapper.getBoundingClientRect().height)}px`
      )
    }
    viewportObserver = new ResizeObserver(publishViewportHeight)
    viewportObserver.observe(wrapper)
    publishViewportHeight()
  }

  const ele = editorRef.value
  if (!ele) return

  // Register the engine UI plugins once per renderer process (see
  // `muyaPluginsRegistered`). The image-edit tool receives the desktop's image
  // callbacks; LinkTools receives the ctrl/cmd-click jump handler.
  if (!muyaPluginsRegistered) {
    muyaPluginsRegistered = true
    Muya.use(TableChessboard)
    Muya.use(ParagraphQuickInsertMenu)
    Muya.use(CodeBlockLanguageSelector)
    Muya.use(EmojiSelector)
    Muya.use(ImagePathPicker)
    Muya.use(ImageEditTool, {
      imageAction: muyaImageAction,
      imagePathPicker,
      imagePathAutoComplete
    })
    // InlineFormatToolbar 也不注册：选中文字时不再浮出加粗/斜体工具条，
    // 渲染结果保持"直接编辑文字"的观感，格式操作一律走快捷键。
    Muya.use(LinkTools, {
      jumpClick
    })
    Muya.use(FootnoteTool)
    // 以下"元素级"浮层一律不注册：悬浮/激活块时在左侧显示类型图标与拖拽把手的
    // ParagraphFrontButton（连带只能由它点开的 ParagraphFrontMenu）、块右上角
    // view/edit/delete 的 PreviewToolBar、表格的列工具条与行列拖拽条（含它
    // emit 出来的 TableRowColumMenu）、以及粘贴图片后浮出的 ImageToolBar。
    // 渲染结果要像直接编辑文字一样干净，这些提示全部去掉；编辑图片改由点击展开
    // markdown 源码完成，插入图片仍走 ImageEditTool 的选图弹窗。
  }

  const options: Partial<IMuyaOptions> = {
    // Everything that affects how the document looks is shared with the
    // Columns view (§4.4 #3) so the two can never drift apart. Only
    // editing-only options stay inline below.
    ...buildMuyaViewOptions(),
    focusMode: focus.value,
    markdown: props.markdown,
    locale: getMuyaLocale(language.value),
    autoPairBracket: autoPairBracket.value,
    autoPairMarkdownSyntax: autoPairMarkdownSyntax.value,
    autoPairQuote: autoPairQuote.value,
    hideQuickInsertHint: hideQuickInsertHint.value,
    hideLinkPopup: hideLinkPopup.value,
    autoCheck: autoCheck.value,
    spellcheckEnabled: spellcheckerEnabled.value,
    spellcheckHideMarks: spellcheckerNoUnderline.value,
    // Resolve the OS clipboard to a local file path on paste (image-from-file).
    clipboardFilePath: guessClipboardFilePath,
    // Read the OS clipboard's plain text for "Paste as Plain Text" (execCommand('paste') no longer fires).
    clipboardText: () => window.electron.clipboard.readText(),
    fetchLinkHtml: (url) => window.electron.fetchLinkHtml(url),
    // Image-persist callbacks read by the engine's clipboard + drag-drop handlers
    // from `muya.options.*` (distinct from the ImageEditTool plugin option above).
    // Without these, local-file drag-drop, screenshot/binary clipboard paste, and
    // copy-to-assets on a pasted image file silently no-op or insert raw paths.
    imageAction: muyaImageAction,
    getPathForFile: (file: File) => window.electron.webUtils.getPathForFile(file)
  }

  // 考试内存卷 + 作业落盘副本（ASSESSMENT-DELIVERY §四/§五/§八）：quiz 卡交互态
  // 按「当前文件」动态推导。每窗口只有一个 muya 实例（切 tab 走 setContent 复用），
  // ctx 决不能在挂载时固化——否则先开考试卷再切作业副本，作答会记到错的 releaseId。
  // 教师版/普通文档 → ctx 为 null → quizInteraction 撤下，卡片保持展示态（秘密可见）。
  const assessmentCtxOf = (file: typeof currentFile.value): { releaseId: number; sessionId?: string } | null => {
    if (file?.virtual && file.examReleaseId) {
      return { releaseId: file.examReleaseId, sessionId: file.examSessionId }
    }
    // 作业副本（purpose 3，落盘可写）：卡片作答/草稿仍全走服务端 assessment 链，
    // 落盘只承载笔记与回填成果。
    const lab = useTeachingStore().openedLab
    if (lab && lab.purpose === 3 && file?.pathname === lab.docPath) {
      return { releaseId: lab.releaseId }
    }
    return null
  }

  // 同一文件的草稿只拉一次；切题后旧响应作废（seq 防串）。
  let draftLoadSeq = 0
  // 交互态应用记忆：muya 实例（透镜切换会重建）+ 上下文键。键变化或实例新建
  // 才 forceRender——题卡已在屏上（如同 tab 重复打开作业副本）时不重渲会维持展示态。
  let appliedOn: unknown = null
  let appliedKey: string | null | undefined
  const applyQuizInteraction = (file: typeof currentFile.value): void => {
    if (!editor.value) return
    const ctx = assessmentCtxOf(file)
    const key = ctx ? `${ctx.releaseId}:${ctx.sessionId ?? ''}` : null
    if (key === null && appliedKey === null && appliedOn === editor.value) return
    const force = appliedOn !== editor.value || key !== appliedKey
    appliedOn = editor.value
    appliedKey = key
    if (!ctx) {
      editor.value.setOptions({ quizInteraction: undefined }, force)
      return
    }
    const pushDraft = debounceByQuestion<IQuizAnswerPayload>(600, (payload) => {
      void saveDraft(ctx, payload)
    })
    const interaction = {
      onSelect: pushDraft,
      onSubmit: (payload: IQuizAnswerPayload) => { void submitAnswer(ctx, payload) }
    }
    editor.value.setOptions({ quizInteraction: interaction }, force)
    // 断线续答/崩溃恢复：草稿下行后按题锚点回填（quiz 查 selected、code 查 text）。
    const seq = ++draftLoadSeq
    void loadDrafts(ctx).then((drafts) => {
      if (seq !== draftLoadSeq || !editor.value || !Object.keys(drafts).length) return
      editor.value.setOptions({
        quizInteraction: {
          ...interaction,
          draftOf: (questionId: string) => drafts[questionId] as { selected?: number[]; text?: string } | undefined
        }
      })
    })
  }
  // currentFile 在 store action 里先于 bus 'file-changed' 赋值——sync watcher
  // 先换好交互态，随后的 setContent 用新 options 渲染题卡。切普通文档间快速
  // 路径直接跳过（见上方 fast-path）。
  watch(currentFile, (value) => { applyQuizInteraction(value) }, { flush: 'sync' })
  // 作业副本 tab 已是当前 tab 时（重开同副本），currentFile 不变——靠 openedLab
  // 变化补一次应用（内容已在屏，靠 force 重渲成交互态）。
  const teachingStoreRef = useTeachingStore()
  watch(() => teachingStoreRef.openedLab, () => { applyQuizInteraction(currentFile.value) })

  // `markRaw` keeps Vue from wrapping the Muya instance in a reactive Proxy.
  // The engine stores live DOM nodes and block-tree references and patches the
  // DOM via snabbdom; proxying them silently breaks identity checks so the
  // document tree never renders.
  const muya = markRaw(new Muya(ele, options))
  // The new engine requires an explicit init() after construction (it builds
  // the document tree and instantiates the registered UI plugins).
  muya.init({ focus: editorStore.TAKE_OPEN_INTENT(currentFile.value?.pathname) !== false })
  applyQuizInteraction(currentFile.value)
  editor.value = muya
  // e2e 诊断钩子：桌面 e2e 没有绕过 UI 直读引擎的通道（全部经由源码模式 CM），
  // 排查「往返前后引擎状态」需要直接拿实例。只挂 live 引用，随实例替换更新。
  ;(window as unknown as Record<string, unknown>).__mt_editor = muya
  applyLens()
  // 挂载即落在栏/表透镜（启动恢复持久化选择）时，初始 readOnly 只含用户锁
  // ——补一次，把透镜锁也叠上。
  applyReadOnlyLock()
  // 一文多览锚服务：本文擎是行表的唯一重建方 + 最近编辑面记忆 + 初始表。
  // 行表构建包防御：真机输入若触发解析异常，不得中断挂载后半段（TOC seed、
  // 滚动/双击监听）——那才是真白屏。
  rememberSurface('flow')
  try {
    updateLineTable(muya.getMarkdown(), muya.getBlockStartLines())
  } catch (e) {
    console.error('[editor] block start-line table failed:', e)
  }
  // The first document's content is set via constructor options, so no
  // `file-loaded` / `setMarkdownToEditor` runs for it — seed its TOC here.
  editorStore.UPDATE_TOC(muya.getTOC())

  // Seed the save-tracking baseline for the mount-loaded document (from the
  // engine's OWN serialization, same reason as setMarkdownToEditor). Without
  // this the allocator is created lazily on the first `json-change` — i.e.
  // after the first edit — so the pristine content never maps to id 0 and
  // undoing back to the on-disk content can never read as clean again (PG15).
  if (currentFile.value?.id) {
    getSyntheticHistory(currentFile.value.id, muya.getMarkdown())
  }

  // 视图切入（code/source 或占位视图 → document/page）：本组件被 index.vue 的
  // `v-if` 销毁过，muya 实例与 undo 栈随 destroy() 丢失。json-change handler
  // 持续把引擎历史存进 `tabHistory.ts` 的按 tab map（tab 切换恢复用同一机制），
  // 这里在挂载时恢复。注：document/page ↔ document/columns 已不再销毁组件——
  // columns 是同一引擎上的透镜，共用同一 undo 栈（TODO1 #3/#21）。首次打开
  // 该 tab 时 map 里没有条目，跳过。
  const savedEngineHistory = currentFile.value?.id
    ? readEngineHistory(currentFile.value.id)
    : undefined
  if (savedEngineHistory) {
    muya.setHistory(savedEngineHistory)
  }

  // 视图切回（code/source → 文档）的光标交接：本组件经兄弟 v-if 替换重建，
  // 源码模式退出时 bus 上的 file-changed 没有活着的监听者，源码光标唯一的
  // 存活通道是 sourceCode 卸载时直写 store 的 tab.muyaIndexCursor。在这里
  // 消费它，把光标放回源码光标处——否则新引擎默认落在文档首块，frontmatter
  // 文档里用户继续打字会把 fm 打成非法 YAML，整块塌缩成正文（视图切换丢内
  // 容的根因之一）。一次性令牌：消费即清。
  const pendingIndexCursor = currentFile.value?.muyaIndexCursor
  if (currentFile.value && isIndexCursor(pendingIndexCursor)) {
    currentFile.value.muyaIndexCursor = null
    muya.setCursorByOffset(pendingIndexCursor)
    muya.domNode.focus()
    muya.focus()
  }

  const container = getScrollContainer()!

  // 监听必须挂在 document：`editorRef` 指向的节点会被视图重建换掉（曾出现
  // 监听器留在已脱离文档的旧 .editor-component 上，点 ▶ 完全没反应）。
  // 事件本身 bubbles+composed，归属由 handleCodeRunRequest 校验。
  document.addEventListener(CODE_RUN_EVENT, handleCodeRunRequest)
  // WenLan 复制按钮：捕获阶段抢在 core 的 click handler 之前（第三参 true）
  document.addEventListener('click', handleWenlanCodeCopy, true)

  // Listen for language changes and update the engine locale.
  bus.on('language-changed', handleLanguageChanged)

  // Create spell check wrapper and enable spell checking if preferred.
  spellchecker = new SpellChecker(spellcheckerEnabled.value, spellcheckerLanguage.value)

  // Register command palette entry for switching spellchecker language.
  switchLanguageCommand = new SpellcheckerLanguageCommand(spellchecker)
  setTimeout(() => bus.emit('cmd::register-command', switchLanguageCommand), 100)

  if (typewriter.value) {
    scrollToCursor()
  }

  // listen for bus events.
  bus.on('file-loaded', setMarkdownToEditor)
  bus.on('invalidate-image-cache', handleInvalidateImageCache)
  bus.on('undo', handleUndo)
  bus.on('redo', handleRedo)
  bus.on('selectAll', handleSelectAll)
  bus.on('export', handleExport)
  bus.on('print-service-clearup', handlePrintServiceClearup)
  bus.on('paragraph', handleEditParagraph)
  bus.on('format', handleInlineFormat)
  bus.on('table-action', handleTableAction)
  bus.on('searchValue', handleSearch)
  bus.on('replaceValue', handReplace)
  bus.on('find-action', handleFindAction)
  bus.on('insert-image', insertImage)
  bus.on('image-uploaded', handleUploadedImage)
  bus.on('file-changed', handleFileChange)
  bus.on('flush-active-editor', flushActiveEditor)
  bus.on('editor-blur', blurEditor)
  bus.on('editor-focus', focusEditor)
  bus.on('copyAsRich', handleCopyPaste)
  bus.on('copyAsHtml', handleCopyPaste)
  bus.on('pasteAsPlainText', handleCopyPaste)
  bus.on('duplicate', handleParagraph)
  bus.on('createParagraph', handleParagraph)
  bus.on('deleteParagraph', handleParagraph)
  bus.on('insertParagraph', handleInsertParagraph)
  bus.on('columns.insert', handleInsertColumns)
  bus.on('scroll-to-header', scrollToHeader)
  bus.on('mdcode2run-reveal-line', revealSourceLine)
  bus.on('exec-image-preview', handleExecImagePreview)
  bus.on('scroll-to-anchor-element', scrollToAnchorElement)
  bus.on('screenshot-captured', handleScreenShot)
  bus.on('show-command-palette', handleModalOpening)
  bus.on('switch-spellchecker-language', switchSpellcheckLanguage)
  bus.on('open-command-spellchecker-switch-language', openSpellcheckerLanguageCommand)
  bus.on('replace-misspelling', replaceMisspelling)

  // The engine emits a low-level `json-change` ({ op, source, prevDoc, doc })
  // on every document mutation; the desktop's content-change pipeline wants the
  // derived document snapshot (markdown / word count / cursor / history / TOC /
  // block AST), so we compute it here — mirroring the legacy engine's
  // `dispatchChange` payload.
  editor.value.on('json-change', () => {
    // There is a chance that this event is fired AFTER the tab is switched. If we purely rely on this.currentFile later on
    // it can be invalid updates. Hence, we need the id to identify changes as part of each tab
    if (!currentFile.value || !editor.value) return
    const { id } = currentFile.value
    if (!id) return
    const markdown = editor.value.getMarkdown()
    // 块首行表随内容防抖重建（§6.1：O(文档) 全解析，不进打字热路径；表脏
    // 窗口内换算退 text 桥）。
    window.clearTimeout(lineTableTimer)
    lineTableTimer = window.setTimeout(() => {
      const engine = editor.value
      if (!engine) return
      try {
        updateLineTable(engine.getMarkdown(), engine.getBlockStartLines())
      } catch (e) {
        console.error('[editor] block start-line table failed:', e)
      }
    }, LINE_TABLE_DEBOUNCE_MS)
    // Stash the real engine history for in-session tab-switch restoration. The
    // synthetic save-tracking id is derived from the live document content (a
    // monotonic, never-reused id — see `syntheticHistory.ts`), NOT the engine
    // undo-stack depth, which is reused and falsely showed a divergently
    // re-edited tab as clean (Phase G — G6).
    const engineHistory = editor.value.getHistory()
    writeEngineHistory(id, engineHistory)
    editorStore.LISTEN_FOR_CONTENT_CHANGE({
      id,
      markdown,
      wordCount: muyaWordCount(markdown),
      cursor: serializeCursor(editor.value.getSelection()),
      // Synthetic, desktop-shaped history so the store's save/dirty tracking
      // keeps working (the engine history shape is incompatible).
      history: makeSyntheticHistory(id, markdown),
      toc: editor.value.getTOC(),
      blocks: editor.value.getState()
    })
  })

  // The engine does not emit `scroll`; listen on the scroll container directly
  // so the desktop can persist each tab's scroll position.
  scrollHandler = () => {
    // 选区浮层用 viewport 坐标定位，滚动会漂移——直接隐藏（用户再选中即重现）。
    if (aiBubbleVisible.value) aiBubbleVisible.value = false
    if (currentFile.value) {
      editorStore.updateScrollPosition(currentFile.value.id, container.scrollTop)
      // 视图间滚动同步（§6.0/§6.1 锚服务）：rAF 合帧写归一化量——视口顶块
      // （topBlock+text）+ 实数行位（topLine+topFrac，块内像素进度换算）。
      // origin 显式写 'scroll'——writeDocAnchor 是合并写，不显式覆盖会让单击
      // 右栏留下的 'reverse' 永久残留，反向订阅把自己的滚动回声又当成定位
      // 指令，自激循环卡死滚动。source='flow' 供双向滚动的各面识别回声。
      scheduleDocAnchorWrite(() => ({ ...viewAnchorOf(container, props.markdown ?? ''), origin: 'scroll' as const, source: 'flow' as const, echo: Date.now() < alignUntil }))
    }
  }
  container.addEventListener('scroll', scrollHandler, { passive: true })
  // 点击驱动同步：按下置位、抬起**延迟**清位——muya 的 selection-change 在
  // mousedown 后异步派发，立即清位会错过窗口（真机 trace 抓出）；300ms 内
  // 的落光标都算点击发起。**必须捕获阶段**（muya 在自己的 mousedown 处理器
  // 里就地落光标，冒泡监听晚于它）。
  container.addEventListener('mousedown', () => {
    clickCursorPending = true
    pointerDownInContainer = true
  }, true)
  container.addEventListener('mouseup', () => {
    window.setTimeout(() => { clickCursorPending = false }, 600)
  }, true)
  document.addEventListener('mouseup', handleDocumentMouseUp)

  // M0 跳转编辑：只读透镜（栏/表）上双击 → 跳回文的对应块。原生 dblclick
  // 不受引擎 readOnly 事件闸影响；handler 自带透镜判据，文/页透镜零开销早退。
  container.addEventListener('dblclick', handleLensDblClick)
  // 码透镜点块定位：单击代码块 → 执行窗打开并定位该块（§6.3）；handler
  // 自带透镜判据，其余透镜/文零开销早退。
  container.addEventListener('click', handleLensCodeBlockClick)

  // 视图切入（code/source 或占位视图 → document/page）：本组件由 `v-if` 重建，
  // tab 切换不会走到这里（那条路径由 file-changed 的 scrollTop 恢复），所以
  // 有锚点就意味着用户是从源码视图切回来的——停到同一个文档区域。无锚点时
  // 保持默认（顶部）。page ↔ columns 不经过这里：同一实例，由上面的 lens
  // watcher 恢复。rAF 一帧等布局稳定后再量位置。
  requestAnimationFrame(() => {
    const anchor = readDocAnchor()
    if (anchor !== null) {
      // 行位优先（§6.0）：本切回来的锚带 topLine（topBlock 可能是更早文会话
      // 的残留——合并写不清旧值），经本文覆盖换算；覆盖缺失退 topBlock。
      let index = anchor.topBlock
      if (anchor.topLine != null) {
        const at = lineToBlockIndex(props.markdown ?? '', Math.max(1, Math.floor(anchor.topLine)))
        if (at != null) index = at
      }
      alignUntil = Date.now() + 1400
      scrollViewToAnchor(getScrollContainer(), { blockIndex: index, text: anchor.text })
    }
  })

  editor.value.on(
    'format-click',
    ({ event, formatType, data }: { event: MouseEvent; formatType: string; data: unknown }) => {
      const ctrlOrMeta = (isMac && event.metaKey) || (!isMac && event.ctrlKey)
      if (formatType === 'link' && ctrlOrMeta) {
        editorStore.FORMAT_LINK_CLICK({
          data: data as { href: string; [key: string]: unknown },
          dirname: window.DIRNAME
        })
      } else if (formatType === 'image' && ctrlOrMeta) {
        mediaViewer.value?.openImage(data as string)
      }
    }
  )

  editor.value.on('preview-image', ({ data }: { data: string }) => {
    mediaViewer.value?.openImage(data)
  })

  // A preference toggle can change the result set under an open find bar; its
  // count/index come from a snapshot the search handlers own.
  editor.value.on('search-refreshed', (result: unknown) => {
    editorStore.SEARCH(toSearchMatches(result))
    scrollToHighlight()
  })

  editor.value.on('preview-diagram', (payload: IPreviewDiagramPayload) => {
    const options = editor.value?.options
    mediaViewer.value?.openDiagram(
      {
        type: payload.type,
        code: payload.code,
        preview: payload.preview,
        mermaidTheme: options?.mermaidTheme ?? 'default',
        vegaTheme: options?.vegaTheme ?? 'latimes',
        plantumlServer: options?.plantumlServer ?? DEFAULT_PLANTUML_SERVER,
        drawioServer: options?.drawioServer ?? 'https://embed.diagrams.net',
        sequenceTheme: toSequenceTheme(sequenceTheme.value)
      },
      payload.label
    )
  })

  // Ctrl+A 渐进选区：只到单元格 / 整表 / 整块时给一条「再按一次」提示，
  // 避免用户以为不支持全选。最多 3 次，之后不再打扰（#48 撤销后的体验补偿）。
  editor.value.on(SELECT_ALL_PARTIAL_EVENT, () => {
    if (selectAllHintCount >= 3) return
    selectAllHintCount += 1
    void notice.notify({
      type: 'info',
      message: t('editor.selectAllPartialHint'),
      time: 2500
    })
  })

  editor.value.on('selection-change', (changes: MuyaChange) => {
    const y = (changes.cursorCoords?.y ?? null) as number | null
    // Only a caret that physically lives in THIS container may drive
    // scroll-following: mid-re-render the native selection can still point at
    // a detached node (rect all zeros), and with split panes the rect can
    // belong to the other pane — either way scrolling would yank the viewport
    // away from the block being edited (#14).
    const selection = document.getSelection()
    const caretInContainer = !!selection?.anchorNode && container.contains(selection.anchorNode)
    if (y != null && caretInContainer) {
      // Before the scrolling below: a 0-duration `animatedScrollTo` assigns
      // `scrollTop` at once, moving the headings out from under `y`.
      updateActiveHeading(y)

      if (typewriter.value) {
        const startPosition = container.scrollTop
        const toPosition = startPosition + y - STANDAR_Y

        // Prevent micro shakes and unnecessary scrolling.
        if (Math.abs(startPosition - toPosition) > 2) {
          animatedScrollTo(container, toPosition, 100)
        }
      }

      // Used to fix #628: auto scroll cursor to visible if the cursor is too low.
      // `y` is the caret rect in *viewport* coordinates (a raw DOMRect from
      // muya), while `clientHeight`/`scrollTop` are container-local — compare
      // in container coordinates, and clamp the target. Otherwise a caret
      // merged into the trailing break of a document-final code/html block
      // (deleting the blank line after it, #23 #25 #29) overshoots past max
      // scrollTop and pins the viewport to the document bottom.
      const yLocal = y - container.getBoundingClientRect().top
      const maxScrollTop = container.scrollHeight - container.clientHeight
      if (container.clientHeight - yLocal < 100) {
        // editableHeight is the lowest cursor position(till to top) that editor allowed.
        const editableHeight = container.clientHeight - 100
        const target = container.scrollTop + (yLocal - editableHeight)
        animatedScrollTo(container, Math.min(target, maxScrollTop), 0)
      } else if (yLocal < 100) {
        // Symmetric to #628: scroll up when the cursor rises above the top edge
        // (e.g. Arrow-Up), otherwise the caret leaves the viewport (#3329).
        const target = container.scrollTop + (yLocal - 100)
        animatedScrollTo(container, Math.max(target, 0), 0)
      }
    }

    selectionChange.value = changes
    if (!sourceCode.value && editor.value) {
      setSelectionWordCountFromText(
        editor.value.getSelectedText() || editor.value.getSelectedMarkdown()
      )
    }
    updateAiBubble()
    // Emit cursor position for the status-bar line:column indicator.
    if (editor.value) {
      const offset = editor.value.getCursorOffset()
      const focus = offset?.focus
      if (focus) {
        bus.emit('cursor-position', { line: focus.line + 1, ch: focus.ch + 1 })
      }
    }
    // 点击驱动同步（§6.2 降级）：mousedown 后的落光标 → cursorLine 锚（块内
    // 进度由 cursorAnchorOf 从光标像素位置换算）。打字/键盘导航不写——点击
    // 是唯一同步触发；拖选（非折叠选区）也不写，避免拖选期间览面乱跳。
    console.debug('[trace][cursor] pending=', clickCursorPending, 'y=', y, 'caretInContainer=', caretInContainer)
    if (POSITION_SYNC_ENABLED && clickCursorPending && y != null && caretInContainer) {
      const sel = document.getSelection()
      const collapsed = !!sel && sel.anchorNode === sel.focusNode && sel.anchorOffset === sel.focusOffset
      if (collapsed) {
        // cursorLine 取 muya 自身的光标偏移（**永不过期**——行表缓存死亡也不会
        // 让点击同步失效，「点着点着不跟随」的根因）；cursorFrac 取像素几何
        // （行表脏时退 0，降级为行首对齐）。
        const offset = editor.value?.getCursorOffset()
        const focus = offset?.focus
        if (focus) {
          const patch = cursorAnchorOf(container, y, props.markdown ?? '')
          writeDocAnchor({
            cursorLine: focus.line + 1,
            cursorFrac: patch?.cursorFrac ?? 0,
            cursorSeq: bumpCursorSeq(),
            topBlock: patch?.topBlock,
            text: patch?.text,
            origin: 'scroll',
            source: 'flow'
          })
        }
      }
      clickCursorPending = false
    }
    // Persist the caret so a click/arrow-key move (which never fires
    // `json-change`) survives an in-session tab switch — `tab.cursor` is what
    // `handleFileChange` replays on re-activation. Cheap: serialized caret only.
    if (currentFile.value?.id && editor.value) {
      editorStore.PERSIST_CURSOR(currentFile.value.id, serializeCursor(editor.value.getSelection()))
    }
    pushSelectionMenuState(changes)

    // 「文」→ 执行面板反向联动（issue #4 反馈第二问）：光标落进代码围栏时，
    // 让底部面板块清单里对应的 block-row 高亮。判定条件：焦点叶是
    // codeblock.content 且祖先链上是 code-block——frontmatter 的内容叶与代码
    // 内容叶同名（见 codeBlockContent 的容器判断），靠祖先链区分，frontmatter
    // 不该点亮任何块行。块体原文与围栏 ▶ 的 detail.text 同源（focus 叶 text），
    // info 取祖先 code-block 的 meta.lang；面板侧按原文 + info 反查行号，
    // 此处绝不滚动编辑区。
    const focusLeafName = (changes.focusBlockInfo as { blockName?: string } | null)?.blockName
    if (
      focusLeafName === 'codeblock.content' &&
      ((changes.affiliation ?? []) as EngineAffiliationEntry[]).some(
        (e) => e.blockName === 'code-block'
      ) &&
      !sourceCode.value
    ) {
      const focusBlock = changes.focusBlock as { text?: string; parent?: { meta?: { lang?: string } } } | null
      const fenceText = focusBlock?.text
      if (fenceText) {
        const fenceInfo = focusBlock?.parent?.meta?.lang ?? ''
        bus.emit('mdcode2run-select-fence', { text: fenceText, info: fenceInfo })
      }
    }
  })

  document.addEventListener('keyup', keyup)
})

onBeforeUnmount(() => {
  document.removeEventListener(CODE_RUN_EVENT, handleCodeRunRequest)
  document.removeEventListener('click', handleWenlanCodeCopy, true)
  // 切到 code/source 或占位视图时本组件经 `v-if` 销毁，下面的 destroy() 会连
  // muya 实例与 undo 栈一起丢掉（page ↔ columns 已共用同一实例，不再销毁）。
  // json-change handler 每次都
  // 把最新历史存进 `tabHistory.ts`，这里再存一次做同帧编辑的兜底——
  // onMounted 靠它恢复撤销栈（TODO1 #3）。
  if (editor.value && currentFile.value?.id) {
    writeEngineHistory(currentFile.value.id, editor.value.getHistory())
  }

  bus.off('file-loaded', setMarkdownToEditor)
  bus.off('invalidate-image-cache', handleInvalidateImageCache)
  bus.off('undo', handleUndo)
  bus.off('redo', handleRedo)
  bus.off('selectAll', handleSelectAll)
  bus.off('export', handleExport)
  bus.off('print-service-clearup', handlePrintServiceClearup)
  bus.off('paragraph', handleEditParagraph)
  bus.off('format', handleInlineFormat)
  bus.off('searchValue', handleSearch)
  bus.off('replaceValue', handReplace)
  bus.off('find-action', handleFindAction)
  bus.off('insert-image', insertImage)
  bus.off('image-uploaded', handleUploadedImage)
  bus.off('file-changed', handleFileChange)
  bus.off('flush-active-editor', flushActiveEditor)
  bus.off('editor-blur', blurEditor)
  bus.off('editor-focus', focusEditor)
  bus.off('copyAsRich', handleCopyPaste)
  bus.off('copyAsHtml', handleCopyPaste)
  bus.off('pasteAsPlainText', handleCopyPaste)
  bus.off('duplicate', handleParagraph)
  bus.off('createParagraph', handleParagraph)
  bus.off('deleteParagraph', handleParagraph)
  bus.off('insertParagraph', handleInsertParagraph)
  bus.off('columns.insert', handleInsertColumns)
  bus.off('scroll-to-header', scrollToHeader)
  bus.off('mdcode2run-reveal-line', revealSourceLine)
  bus.off('exec-image-preview', handleExecImagePreview)
  bus.off('scroll-to-anchor-element', scrollToAnchorElement)
  bus.off('screenshot-captured', handleScreenShot)
  bus.off('show-command-palette', handleModalOpening)
  bus.off('switch-spellchecker-language', switchSpellcheckLanguage)
  bus.off('open-command-spellchecker-switch-language', openSpellcheckerLanguageCommand)
  bus.off('replace-misspelling', replaceMisspelling)
  bus.off('language-changed', handleLanguageChanged)

  document.removeEventListener('keyup', keyup)
  document.removeEventListener('mouseup', handleDocumentMouseUp)
  window.cancelAnimationFrame(aiBubbleRafId)
  aiBubbleRafId = 0
  pointerDownInContainer = false
  editorStore.SET_SELECTION_WORD_COUNT(null)

  // Remove the manual scroll listener; engine `on(...)` listeners are torn down
  // by `destroy()` → `eventCenter.unsubscribeAll()`.
  if (scrollHandler && editor.value) {
    const container = getScrollContainer()
    container?.removeEventListener('scroll', scrollHandler)
    container?.removeEventListener('dblclick', handleLensDblClick)
    container?.removeEventListener('click', handleLensCodeBlockClick)
  }
  scrollHandler = null

  // 视图切换销毁前同步 flush 锚点：rAF 版回调可能在 destroy() 后才跑、读到
  // 脱离的容器，这里取消 pending rAF 并同步记一次，保证切走时锚点是离开
  // 瞬间的位置（TODO1 #4）。
  if (currentFile.value?.id) {
    const container = getScrollContainer()
    if (container)
      flushDocAnchorWrite(() => ({ ...viewAnchorOf(container, props.markdown ?? ''), origin: 'scroll' as const, source: 'flow' as const, echo: Date.now() < alignUntil }))
  }
  window.clearTimeout(lineTableTimer)
  offDocAnchor()

  resizeObserverForEditor.disconnect()
  viewportObserver?.disconnect()
  viewportObserver = null

  if (editor.value) {
    editor.value.destroy()
    editor.value = null
  }
})
</script>

<style>
/* ... existing style ... */
.editor-wrapper {
  height: 100%;
  position: relative;
  /* Contain the editor's z-indexed children (e.g. the math/diagram preview
     popups at z-index 10000) in their own stacking context so they cannot
     paint above modal dialogs rendered outside the editor. */
  isolation: isolate;
  flex: 1;
  color: var(--editorColor);
}

.ag-insert-table-dialog {
  & .el-form--inline {
    display: flex;
    flex-wrap: nowrap;
    justify-content: space-between;
    align-items: center;
  }
  & .el-form--inline .el-form-item {
    margin-right: 0;
  }
  & .el-input-number {
    width: 100px;
    min-width: 0;
  }
  & .el-button {
    font-size: 13px;
    width: 70px;
  }
}

.editor-wrapper.source {
  position: absolute;
  z-index: -1;
  top: 0;
  left: 0;
  overflow: hidden;
  /* `z-index: -1` only hides the editor visually; `document.elementsFromPoint`
     ignores stacking, so muya's mousemove-driven float tools (front button/menu,
     table drag/column toolbars, preview toolbar) still re-trigger over the source
     editor. Drop the subtree from hit-testing too so they cannot (#4731). */
  pointer-events: none;
}

/* `document.elementsFromPoint` ignores stacking, so muya's mousemove-driven
   float tools would keep re-triggering under the open viewer (#4731 again). */
.editor-wrapper.viewer-open .editor-component {
  pointer-events: none;
}

.editor-component {
  height: 100%;
  overflow: auto;
  box-sizing: border-box;
  cursor: default;
  overflow-anchor: none !important;
}

/* 尾部留白只留与顶部对称的 20px：原先给一整屏（100vh→编辑视口高）是为了
   末行能滚到顶部，但代价是滚到文末后还能继续滚进一整屏空白。正文画布本身
   已由 .editor-component 铺满视口，不需要再用 padding 撑高。
   （--editorViewportHeight 仍供打字机居中位/纸面投影使用。） */
.editor-component .mu-container {
  padding-top: 20px;
  padding-bottom: 20px;
  zoom: var(--editor-zoom, 1);
}

/* Lens: show only the document's tables (TODO1 #26). The engine stays mounted
   and only an ancestor's `data-lens` flips, so switching between the document
   and table views never re-renders — no block tree rebuild, no lost undo
   stack. Top-level table blocks are `<figure class="mu-table">`, direct
   children of the engine's `.mu-container`. */
[data-lens='table'] .mu-container > *:not(.mu-table) {
  display: none;
}

/* Lens: show only the document's code blocks (2026-11-08, view-model §1).
   Same mechanism as the table lens — same live engine, CSS-only hiding, no
   rebuild. Diagram blocks (`figure.mu-diagram-block`) do NOT carry
   `mu-code-block`, so mermaid/echarts 等代码型图表自动归图、不进码透镜；
   frontmatter / math / html 同理被藏。Buttons (▶/copy) are forced visible:
   the hover-reveal depends on `mu-active` which a read-only lens rarely
   triggers, and run/locate is this lens's whole point. */
[data-lens='code'] .mu-container > *:not(.mu-code-block) {
  display: none;
}

[data-lens='code'] .mu-code-run,
[data-lens='code'] .mu-code-copy {
  opacity: 1;
}

/* Lens: show only the document's code-typed diagrams (2026-11-08, view-model
   §1) — mermaid/echarts/plantuml 等围栏图表块（`figure.mu-diagram-block`）。
   Same mechanism as the table/code lenses. Inline images do NOT enter this
   lens: muya has no image block state (评估后放弃——晋升时机与图片工具生态
   都 key 在行内选中态上)，they live inside paragraphs and stay hidden here. */
[data-lens='figure'] .mu-container > *:not(.mu-diagram-block) {
  display: none;
}

/* 打字机居中位同理：50vh 会把光标推到面板背后（面板越高越明显）。用实测视口
   的一半，max(0px, …) 防止面板拖到最大时算出负 padding。 */
.typewriter .editor-component {
  padding-top: max(
    0px,
    calc(var(--editorViewportHeight, var(--workspaceHeight, 100vh)) * 0.5 - 136px)
  );
  padding-bottom: max(
    0px,
    calc(var(--editorViewportHeight, var(--workspaceHeight, 100vh)) * 0.5 - 54px)
  );
}
</style>
