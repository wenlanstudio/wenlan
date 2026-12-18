<template>
  <!-- 页内 PDF 预览：把导出的 docx 经本机 Word COM 排成 PDF，逐页渲染。
       只读、不进锚服务（页 Office 模式裁决 §5.1）；翻页/缩放是纯本地行为。 -->
  <div class="pdf-view">
    <div
      v-if="loading"
      class="pdf-state"
    >
      正在排版预览…
    </div>
    <div
      v-else-if="errorMsg"
      class="pdf-state pdf-error"
    >
      {{ errorMsg }}
    </div>
    <template v-else>
      <div class="pdf-toolbar">
        <button
          class="pdf-btn"
          :disabled="prevDisabled"
          title="上一页 / 上一组"
          @click="goPage(pageNum - step)"
        >
          ‹
        </button>
        <span class="pdf-page">
          {{ pageLabel }}
        </span>
        <button
          class="pdf-btn"
          :disabled="nextDisabled"
          title="下一页 / 下一组"
          @click="goPage(pageNum + step)"
        >
          ›
        </button>
        <span class="pdf-toolbar-sep" />
        <button
          class="pdf-btn"
          :class="{ active: pageMode === 'single' }"
          title="单页视图"
          @click="setPageMode('single')"
        >
          单页
        </button>
        <button
          class="pdf-btn"
          :class="{ active: pageMode === 'double' }"
          title="双页并排"
          @click="setPageMode('double')"
        >
          双页
        </button>
        <span class="pdf-toolbar-sep" />
        <button
          class="pdf-btn"
          title="缩小"
          @click="setScale(scale - 0.25)"
        >
          −
        </button>
        <span class="pdf-scale">
          {{ Math.round(scale * 100) }}%
        </span>
        <button
          class="pdf-btn"
          title="放大"
          @click="setScale(scale + 0.25)"
        >
          +
        </button>
        <button
          class="pdf-btn"
          title="适合宽度"
          @click="fitWidth"
        >
          适宽
        </button>
        <span
          v-if="engine"
          class="pdf-engine"
        >
          Word 排版
        </span>
      </div>
      <div
        ref="scroller"
        class="pdf-scroll"
        @wheel.prevent="onWheel"
      >
        <canvas
          v-show="pageMode === 'single'"
          ref="canvas"
          class="pdf-canvas"
        />
        <div
          v-show="pageMode === 'double'"
          class="pdf-spread"
          :class="{ 'pdf-spread-single': !hasRightPage }"
        >
          <canvas
            ref="canvasLeft"
            class="pdf-canvas"
          />
          <canvas
            v-show="hasRightPage"
            ref="canvasRight"
            class="pdf-canvas"
          />
        </div>
      </div>
    </template>
  </div>
</template>

<script setup lang="ts">
/**
 * officePdfView — 页叶 Office 模式的页内 PDF 渲染面。
 *
 * 输入 = 主进程回传的 PDF 字节（本机 Word 已排好版），用 pdfjs 渲染
 * 当前页到 canvas。只渲染当前页而非整篇：论文几十页时整篇渲染会吃掉内存，
 * 逐页渲染 + 翻页才跟得上。缩放以「适合宽度」为基线，用户可逐级调整。
 */
import { computed, nextTick, onBeforeUnmount, ref, watch } from 'vue'
import * as pdfjsLib from 'pdfjs-dist'
import pdfWorkerUrl from 'pdfjs-dist/build/pdf.worker.min.mjs?url'
import type { PDFDocumentProxy, PDFPageProxy, RenderTask } from 'pdfjs-dist'

pdfjsLib.GlobalWorkerOptions.workerSrc = pdfWorkerUrl

const props = defineProps<{
  /** 每次刷新给新对象，触发重新加载。 */
  pdfData: Uint8Array | null
  /** 触发 key：docx 路径或时间戳，用于区分同一数据的两次刷新。 */
  revision: number
  /** 排版后端，显示在工具栏。 */
  engine?: 'word'
}>()

const loading = ref(true)
const errorMsg = ref('')
const pageNum = ref(1)
const pageCount = ref(0)
const scale = ref(1)
/** 单页 / 双页并排；双页按物理页简单配对（1|2、3|4）。 */
const pageMode = ref<'single' | 'double'>('single')
const canvas = ref<HTMLCanvasElement | null>(null)
const canvasLeft = ref<HTMLCanvasElement | null>(null)
const canvasRight = ref<HTMLCanvasElement | null>(null)
const scroller = ref<HTMLDivElement | null>(null)

let doc: PDFDocumentProxy | null = null
let renderTasks: RenderTask[] = []
let loadToken = 0
/** 滚轮连续触发的节流时间戳。 */
let lastWheelAt = 0
/** 上次布局稳定时的容器宽度，ResizeObserver 用它过滤抖动。 */
let lastScrollerWidth = 0
/** 期望渲染的页码（双页模式下始终是 grouped 的左页）。 */
const wantedPage = ref(1)

const step = computed(() => (pageMode.value === 'double' ? 2 : 1))
const lastLeftPage = computed(() =>
  pageCount.value % 2 === 0 ? Math.max(pageCount.value - 1, 1) : Math.max(pageCount.value, 1)
)
const hasRightPage = computed(() => pageMode.value === 'double' && wantedPage.value + 1 <= pageCount.value)
const prevDisabled = computed(() => pageNum.value <= 1)
const nextDisabled = computed(() =>
  pageMode.value === 'double'
    ? pageNum.value + 1 >= pageCount.value
    : pageNum.value >= pageCount.value
)
const pageLabel = computed(() =>
  pageMode.value === 'double' && hasRightPage.value
    ? `${pageNum.value}-${pageNum.value + 1} / ${pageCount.value}`
    : `${pageNum.value} / ${pageCount.value}`
)

const cancelRenderTasks = (): void => {
  for (const task of renderTasks) {
    try {
      task.cancel()
    } catch {
      // noop
    }
  }
  renderTasks = []
}

const destroyDoc = async(): Promise<void> => {
  loadToken++
  cancelRenderTasks()
  if (doc) {
    try {
      await doc.destroy()
    } catch {
      // noop
    }
    doc = null
  }
}

/** 可用总宽：双页模式扣掉中缝。scale 是相对这个总宽的倍率。 */
const measureBase = (): number => {
  const el = scroller.value
  if (!el) return 600
  const gap = pageMode.value === 'double' ? 16 : 0
  return Math.max(el.clientWidth - 48 - gap, 200)
}

const clampTarget = (n: number): number => {
  if (pageMode.value === 'double') {
    const odd = n % 2 === 0 ? n - 1 : n
    return Math.min(Math.max(odd, 1), lastLeftPage.value)
  }
  return Math.min(Math.max(n, 1), pageCount.value)
}

const renderPage = async(): Promise<void> => {
  if (!doc) return
  const double = pageMode.value === 'double'
  const cvLeft = double ? canvasLeft.value : canvas.value
  const cvRight = double ? canvasRight.value : null
  if (!cvLeft) return
  cancelRenderTasks()
  const token = loadToken
  const left = clampTarget(wantedPage.value)
  const targets = double && left + 1 <= pageCount.value ? [left, left + 1] : [left]
  let pages: PDFPageProxy[]
  try {
    pages = await Promise.all(targets.map(n => doc!.getPage(n)))
  } catch {
    return
  }
  if (token !== loadToken || !doc) return

  const base = measureBase()
  const widths = pages.map(p => p.getViewport({ scale: 1 }).width)
  const totalWidth = widths.reduce((sum, w) => sum + w, 0)
  if (totalWidth <= 0) return
  const effectiveScale = (base / totalWidth) * scale.value
  const canvases = [cvLeft, ...(pages.length > 1 && cvRight ? [cvRight] : [])]
  const dpr = window.devicePixelRatio || 1

  for (let i = 0; i < pages.length; i++) {
    const viewport = pages[i].getViewport({ scale: effectiveScale })
    const cv = canvases[i]
    const ctx = cv.getContext('2d')
    if (!ctx) continue
    cv.width = Math.floor(viewport.width * dpr)
    cv.height = Math.floor(viewport.height * dpr)
    cv.style.width = `${Math.floor(viewport.width)}px`
    cv.style.height = `${Math.floor(viewport.height)}px`
    ctx.scale(dpr, dpr)
    try {
      const task = pages[i].render({ canvasContext: ctx, viewport })
      renderTasks.push(task)
      await task.promise
    } catch {
      // 取消渲染或文档销毁属于正常流程，不报错。
    }
  }
  if (token === loadToken) pageNum.value = left
}

const load = async(): Promise<void> => {
  await destroyDoc()
  loading.value = true
  errorMsg.value = ''
  const token = loadToken
  if (!props.pdfData || props.pdfData.length === 0) {
    errorMsg.value = '没有可预览的 PDF 数据'
    loading.value = false
    return
  }
  try {
    // pdfjs 会转移传入的 buffer，给副本以免后续刷新复用同一引用时失效。
    const data = props.pdfData.slice()
    doc = await pdfjsLib.getDocument({ data }).promise
    if (token !== loadToken) return
    pageCount.value = doc.numPages
    wantedPage.value = clampTarget(1)
    pageNum.value = wantedPage.value
    // canvas 在 `v-else` 分支里，loading=true 时它不在 DOM（canvas.value 为 null）。
    // 必须先关 loading + 等一帧让 canvas 挂载，否则 renderPage 拿不到 canvas 直接
    // 返回，canvas 永远是默认 300×150 空白——真机实测踩过。
    loading.value = false
    await nextTick()
    if (token !== loadToken) return
    lastScrollerWidth = scroller.value?.clientWidth ?? 0
    observeResize()
    await renderPage()
  } catch (err) {
    if (token !== loadToken) return
    errorMsg.value = err instanceof Error ? err.message : String(err)
    loading.value = false
  }
}

const goPage = (n: number): void => {
  const target = clampTarget(n)
  wantedPage.value = target
  pageNum.value = target
  void renderPage()
  if (scroller.value) scroller.value.scrollTop = 0
}

const setPageMode = (mode: 'single' | 'double'): void => {
  if (pageMode.value === mode) return
  pageMode.value = mode
  wantedPage.value = clampTarget(pageNum.value)
  pageNum.value = wantedPage.value
  lastScrollerWidth = 0
  void renderPage()
}

const setScale = (s: number): void => {
  scale.value = Math.min(Math.max(s, 0.5), 3)
  void renderPage()
}

const fitWidth = (): void => {
  scale.value = 1
  void renderPage()
}

/** 滚轮翻页（整页/整组预览，不做连续滚动）；350ms 节流防止一次滑动连翻多组。 */
const onWheel = (event: WheelEvent): void => {
  const now = Date.now()
  if (now - lastWheelAt < 350) return
  if (Math.abs(event.deltaY) < 4) return
  lastWheelAt = now
  goPage(wantedPage.value + (event.deltaY > 0 ? step.value : -step.value))
}

/**
 * 容器宽度变化（全屏↔分屏、窗口缩放）时重新适宽。首次渲染发生在组件刚挂载
 * 那一帧，scroller 可能还没布局出真实宽度，baseWidth 会偏小 → 页被渲成小方块；
 * ResizeObserver 在布局稳定后再触发一次，修正到正确宽度。
 */
let resizeObserver: ResizeObserver | null = null
const observeResize = (): void => {
  if (typeof ResizeObserver === 'undefined' || !scroller.value) return
  resizeObserver?.disconnect()
  resizeObserver = new ResizeObserver(entries => {
    if (loading.value || !doc) return
    const w = entries[0]?.contentRect.width ?? 0
    if (w < 40) return
    if (Math.abs(w - lastScrollerWidth) < 8) return
    lastScrollerWidth = w
    void renderPage()
  })
  resizeObserver.observe(scroller.value)
}

watch(
  () => [props.pdfData, props.revision],
  () => {
    void load()
  },
  { immediate: true }
)

onBeforeUnmount(() => {
  resizeObserver?.disconnect()
  resizeObserver = null
  void destroyDoc()
})
</script>

<style scoped>
.pdf-view {
  width: 100%;
  height: 100%;
  display: flex;
  flex-direction: column;
  color: var(--editor-color);
  min-height: 0;
}
.pdf-state {
  flex: 1;
  display: flex;
  align-items: center;
  justify-content: center;
  font-size: 13px;
  color: var(--editor-color-60);
}
.pdf-error {
  color: var(--editor-color-80);
  padding: 0 24px;
  text-align: center;
}
.pdf-toolbar {
  flex: 0 0 auto;
  display: flex;
  align-items: center;
  justify-content: center;
  gap: 8px;
  padding: 8px 12px;
  border-bottom: 1px solid var(--editor-color-20);
  font-size: 12px;
}
.pdf-page,
.pdf-scale {
  min-width: 52px;
  text-align: center;
  font-variant-numeric: tabular-nums;
}
.pdf-toolbar-sep {
  width: 1px;
  height: 16px;
  background: var(--editor-color-20);
  margin: 0 4px;
}
.pdf-engine {
  margin-left: 12px;
  padding: 2px 8px;
  border: 1px solid var(--editor-color-20);
  border-radius: 10px;
  color: var(--editor-color-60);
}
.pdf-btn {
  min-width: 26px;
  height: 24px;
  padding: 0 8px;
  border: 1px solid var(--editor-color-30);
  border-radius: 5px;
  background: transparent;
  color: inherit;
  font-size: 13px;
  cursor: pointer;
}
.pdf-btn:disabled {
  opacity: 0.4;
  cursor: default;
}
.pdf-btn.active {
  background: var(--editorColor30);
  border-color: var(--editorColor50);
}
.pdf-spread {
  display: flex;
  gap: 16px;
  justify-content: center;
  align-items: flex-start;
}
.pdf-spread-single {
  justify-content: center;
}
.pdf-scroll {
  flex: 1;
  min-height: 0;
  overflow-y: auto;
  overflow-x: auto;
  display: flex;
  justify-content: center;
  align-items: flex-start;
  padding: 24px;
  /* 中性灰底衬托恒白的纸张边界：跟随主题会在浅色下与白纸融成一片，
     故固定一档偏冷灰（深色主题下白纸靠对比仍清晰可辨）。 */
  background: #d8dce2;
}
.pdf-canvas {
  background: #fff;
  border: 1px solid rgba(0, 0, 0, 0.16);
  box-shadow: 0 2px 14px rgba(0, 0, 0, 0.22);
}
</style>
