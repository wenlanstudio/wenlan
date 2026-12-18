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
          :disabled="pageNum <= 1"
          title="上一页"
          @click="goPage(pageNum - 1)"
        >
          ‹
        </button>
        <span class="pdf-page">
          {{ pageNum }} / {{ pageCount }}
        </span>
        <button
          class="pdf-btn"
          :disabled="pageNum >= pageCount"
          title="下一页"
          @click="goPage(pageNum + 1)"
        >
          ›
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
          ref="canvas"
          class="pdf-canvas"
        />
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
import { nextTick, onBeforeUnmount, ref, watch } from 'vue'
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
const canvas = ref<HTMLCanvasElement | null>(null)
const scroller = ref<HTMLDivElement | null>(null)

let doc: PDFDocumentProxy | null = null
let renderTask: RenderTask | null = null
let loadToken = 0
/** 滚轮连续触发的节流时间戳。 */
let lastWheelAt = 0
/** 适宽基线的容器宽度；scale 是相对这个基线的倍率。 */
let baseWidth = 0
/** 期望渲染的页码（渲染可能被防抖，onScroll 用期望值校正）。 */
const wantedPage = ref(1)

const destroyDoc = async(): Promise<void> => {
  loadToken++
  if (renderTask) {
    try {
      renderTask.cancel()
    } catch {
      // noop
    }
    renderTask = null
  }
  if (doc) {
    try {
      await doc.destroy()
    } catch {
      // noop
    }
    doc = null
  }
}

const measureBase = (): number => {
  const el = scroller.value
  return el ? Math.max(el.clientWidth - 48, 200) : 600
}

const renderPage = async(): Promise<void> => {
  if (!doc || !canvas.value) return
  if (renderTask) {
    try {
      renderTask.cancel()
    } catch {
      // noop
    }
    renderTask = null
  }
  const target = Math.min(Math.max(wantedPage.value, 1), pageCount.value)
  const token = loadToken
  let page: PDFPageProxy
  try {
    page = await doc.getPage(target)
  } catch {
    return
  }
  if (token !== loadToken) return
  const viewport = page.getViewport({ scale: 1 })
  const effectiveScale = (baseWidth / viewport.width) * scale.value
  const scaled = page.getViewport({ scale: effectiveScale })
  const cv = canvas.value
  const ctx = cv.getContext('2d')
  if (!ctx) return
  const dpr = window.devicePixelRatio || 1
  cv.width = Math.floor(scaled.width * dpr)
  cv.height = Math.floor(scaled.height * dpr)
  cv.style.width = `${Math.floor(scaled.width)}px`
  cv.style.height = `${Math.floor(scaled.height)}px`
  ctx.scale(dpr, dpr)
  try {
    renderTask = page.render({ canvasContext: ctx, viewport: scaled })
    await renderTask.promise
  } catch {
    // 取消渲染或文档销毁属于正常流程，不报错。
  }
  if (token === loadToken) pageNum.value = target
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
    wantedPage.value = 1
    pageNum.value = 1
    // canvas 在 `v-else` 分支里，loading=true 时它不在 DOM（canvas.value 为 null）。
    // 必须先关 loading + 等一帧让 canvas 挂载，否则 renderPage 拿不到 canvas 直接
    // 返回，canvas 永远是默认 300×150 空白——真机实测踩过。
    loading.value = false
    await nextTick()
    if (token !== loadToken) return
    baseWidth = measureBase()
    observeResize()
    await renderPage()
  } catch (err) {
    if (token !== loadToken) return
    errorMsg.value = err instanceof Error ? err.message : String(err)
    loading.value = false
  }
}

const goPage = (n: number): void => {
  const target = Math.min(Math.max(n, 1), pageCount.value)
  wantedPage.value = target
  pageNum.value = target
  void renderPage()
  if (scroller.value) scroller.value.scrollTop = 0
}

const setScale = (s: number): void => {
  scale.value = Math.min(Math.max(s, 0.5), 3)
  void renderPage()
}

const fitWidth = (): void => {
  scale.value = 1
  baseWidth = measureBase()
  void renderPage()
}

/** 滚轮翻页（整页预览，不做连续滚动）；350ms 节流防止一次滑动连翻多页。 */
const onWheel = (event: WheelEvent): void => {
  const now = Date.now()
  if (now - lastWheelAt < 350) return
  if (Math.abs(event.deltaY) < 4) return
  lastWheelAt = now
  goPage(wantedPage.value + (event.deltaY > 0 ? 1 : -1))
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
    if (loading.value || !doc || !canvas.value) return
    const w = entries[0]?.contentRect.width ?? 0
    if (w < 40) return
    const next = Math.max(w - 48, 200)
    if (Math.abs(next - baseWidth) < 8) return
    baseWidth = next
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
