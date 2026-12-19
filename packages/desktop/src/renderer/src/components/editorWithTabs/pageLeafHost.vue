<template>
  <!-- 页叶薄壳：Office 模式（页内 PDF 预览）/ 纸面模式，两种形态互斥。
       纸面分支不包额外 DOM，paperProjection 的布局契约保持原样。 -->
  <paper-projection
    v-if="mode === 'paper'"
    :markdown="markdown"
  />
  <div
    v-else
    class="office-panel"
  >
    <!-- 预览未成功时给一条紧凑的状态栏；PDF 已就绪则整块让给预览组件。 -->
    <office-pdf-view
      v-if="pdfData"
      :pdf-data="pdfData"
      :revision="revision"
      :engine="pdfEngine"
    />
    <div
      v-else
      class="office-card"
    >
      <div class="office-title">
        Office 模式
      </div>
      <div class="office-desc">
        把当前文档按论文排版导出为 PDF，直接在页中预览（由本机 Word 排版，所见即所得；需安装 Office 软件）。
      </div>
      <div class="office-note">
        md 仍是唯一真相源；预览是只读定稿，需要编辑请回「文」视图或点「在 Word 中打开」。
      </div>

      <div class="office-status">
        {{ status || '尚未生成预览' }}
      </div>
      <div
        v-if="errorMsg"
        class="office-error"
      >
        {{ errorMsg }}
      </div>

      <div
        v-if="pendingConfirm"
        class="office-confirm"
      >
        <span>刷新将重新导出，是否继续？</span>
        <button
          class="office-btn"
          @click="confirmRefresh"
        >
          继续
        </button>
        <button
          class="office-btn"
          @click="pendingConfirm = false"
        >
          取消
        </button>
      </div>

      <div class="office-actions">
        <button
          class="office-btn office-btn-primary"
          :disabled="busy"
          @click="retryPreview"
        >
          {{ busy ? '排版中…' : (current ? '刷新预览' : '生成预览') }}
        </button>
        <button
          v-if="current?.path"
          class="office-btn"
          :disabled="busy"
          @click="openExternal"
        >
          在 Word 中打开
        </button>
        <button
          v-if="current?.path"
          class="office-btn"
          @click="saveWord"
        >
          另存 Word
        </button>
        <button
          class="office-btn"
          @click="mode = 'paper'"
        >
          回退纸面
        </button>
      </div>
      <!-- TODO(i18n): 上述文案待排版任务收敛后补 12 语言键 + minify-locales。 -->
    </div>

    <!-- PDF 已就绪时，底部留一条轻操作条（预览组件占满主区）。 -->
    <div
      v-if="pdfData"
      class="office-footbar"
    >
      <button
        class="office-btn"
        :disabled="busy"
        @click="refreshPreview"
      >
        {{ busy ? '排版中…' : '刷新' }}
      </button>
      <button
        v-if="current?.path"
        class="office-btn"
        @click="openExternal"
      >
        在 Word 中打开
      </button>
      <div
        v-if="current?.path"
        class="save-menu"
      >
        <button
          class="office-btn"
          @click="toggleSaveMenu"
        >
          另存为 ▾
        </button>
        <div
          v-if="saveMenuOpen"
          class="save-menu-list"
        >
          <button
            @click="saveWord"
          >
            Word (.docx)
          </button>
          <button
            @click="savePdf"
          >
            PDF (.pdf)
          </button>
        </div>
      </div>
      <button
        class="office-btn"
        @click="backToPaper"
      >
        回退纸面
      </button>
      <span class="office-footbar-status">{{ status }}</span>
    </div>
  </div>
</template>

<script setup lang="ts">
/**
 * pageLeafHost — 页叶薄壳（视图模型 §5.1「Office 模式」）。
 *
 * `page` 叶仍指向这里，容器只在两种形态间切换：
 *  - Office 模式：导出 docx → 本机 Word COM 静默转 PDF → 页内嵌渲染；
 *    不再弹外部 Word 窗口，"在 Word 中打开"退为显式兜底操作；
 *  - 纸面模式：原 paperProjection 只读真分片投影，锚服务 / 分屏 / TOC 完整。
 * Word 不可用 / 转换失败不自动落纸面：停卡片给明确提示，由用户点「回退纸面」。
 *
 * 预览是只读定稿（一次性交付副本），不回写 md——md 仍是唯一真相源。
 */
import { computed, onMounted, onUnmounted, ref, watch } from 'vue'
import { useEditorStore } from '@/store/editor'
import { usePreferencesStore } from '@/store/preferences'
import notice from '@/services/notification'
import { applyPageDefaults, parseFormatSpec } from '@/util/formatSpec'
import PaperProjection from './paperProjection.vue'
import OfficePdfView from './officePdfView.vue'
import {
  checkOfficeChanged,
  clearCachedPreview,
  exportOfficePreview,
  getCachedPreview,
  openOfficeExternal,
  previewFingerprint,
  saveOfficeCopy,
  saveOfficePdf,
  setCachedPreview,
  type OfficeCopy,
  type OfficePreviewResult,
  type PreviewCacheOptions
} from '@/util/officeExport'

const props = defineProps<{
  markdown: string
}>()

/**
 * 章末空白页提示次数：按文档计，本次会话内每份文档最多 3 次。
 * 模块级而非组件级——页叶在单/双视图切换时会卸载重建。
 */
const blankNoticeCounts = new Map<string, number>()
const BLANK_NOTICE_LIMIT = 3

const editorStore = useEditorStore()
const preferencesStore = usePreferencesStore()
const mode = ref<'office' | 'paper'>('office')
const busy = ref(false)
const status = ref('')
const errorMsg = ref('')
const current = ref<OfficeCopy | null>(null)
const pendingConfirm = ref(false)
const pdfData = ref<Uint8Array | null>(null)
const pdfEngine = ref<'word' | undefined>(undefined)
const revision = ref(0)
/** 底部「另存为」下拉：不新增常驻按钮，避免挤占纸张视口。 */
const saveMenuOpen = ref(false)

type PreviewStage = 'docx' | 'word' | 'pdf'
const STAGE_LABELS: Record<PreviewStage, string> = {
  docx: '正在生成 docx',
  word: 'Word 正在排版并导出 PDF',
  pdf: '正在加载 PDF'
}
const progressStage = ref<PreviewStage>('docx')
let previewStartedAt = 0
let progressTimer: ReturnType<typeof setInterval> | undefined

const renderProgressStatus = (): void => {
  const elapsed = Math.max(0, Math.round((Date.now() - previewStartedAt) / 1000))
  status.value = `${STAGE_LABELS[progressStage.value]} · ${elapsed}s`
}
const startProgress = (): void => {
  previewStartedAt = Date.now()
  progressStage.value = 'docx'
  renderProgressStatus()
  if (progressTimer !== undefined) clearInterval(progressTimer)
  progressTimer = setInterval(renderProgressStatus, 500)
}
const stopProgress = (): void => {
  if (progressTimer !== undefined) clearInterval(progressTimer)
  progressTimer = undefined
}
const offPreviewProgress = window.electron.ipcRenderer.on(
  'mt::office::preview-progress',
  (_e: unknown, stage: PreviewStage) => {
    if (!busy.value) return
    progressStage.value = stage
    renderProgressStatus()
  }
)
onUnmounted(offPreviewProgress)

const toggleSaveMenu = (): void => {
  saveMenuOpen.value = !saveMenuOpen.value
}
const closeSaveMenuOnOutsideClick = (event: MouseEvent): void => {
  if (!(event.target as HTMLElement).closest('.save-menu')) saveMenuOpen.value = false
}
onMounted(() => document.addEventListener('click', closeSaveMenuOnOutsideClick))
onUnmounted(() => document.removeEventListener('click', closeSaveMenuOnOutsideClick))

const currentTitle = computed(() => editorStore.documentTitle || '')
const currentPathname = computed(() => editorStore.currentFile?.pathname ?? '')

/** 只有开启奇偶页眉（每章起于奇数页）才会产生章末空白页，才需要解释。 */
const showBlankPageHint = computed((): boolean => {
  const spec = parseFormatSpec(props.markdown)
  if (!spec) return false
  const applied = applyPageDefaults(spec, preferencesStore)
  return applied.page?.['alternate-header'] === 'true'
})
/** 与预览缓存同规则：优先文档路径，无路径的临时文档用标题兜底。 */
const blankNoticeKey = computed(() => currentPathname.value || `title:${currentTitle.value}`)

/**
 * 只在用户显式在 Word 中打开、且该文档启用奇偶页眉时说明。
 * time=0 保持常驻；dismissOnClick=false 防误触，只让用户点 × 关闭。
 * notify 的 Promise 在关闭时 reject，吞掉避免 unhandled rejection。
 */
const notifyBlankPage = (): void => {
  if (!showBlankPageHint.value) return
  const key = blankNoticeKey.value
  const seen = blankNoticeCounts.get(key) ?? 0
  if (seen >= BLANK_NOTICE_LIMIT) return
  const count = seen + 1
  blankNoticeCounts.set(key, count)
  void notice.notify({
    type: 'info',
    title: `排版说明 (${count}/${BLANK_NOTICE_LIMIT})`,
    message: '已开启「奇偶页不同」页眉，每章从奇数页开始；章末若落在奇数页，Word 会自动补一张不标页码的空白偶数页；该空白页在Word中不可见，但是在PDF打印时可见。这是Word正常排版，不是缺页。',
    time: 0,
    dismissOnClick: false,
    contentLayout: 'balanced'
  }).catch(() => {})
}

watch(() => props.markdown, () => {
  if (pdfData.value) status.value = '文档已修改，点「刷新」更新预览'
})

const previewOptions = (): PreviewCacheOptions => ({
  pathname: currentPathname.value,
  title: currentTitle.value,
  fingerprint: previewFingerprint()
})

/** 把一次预览结果填进组件状态（缓存命中与实时生成共用）。 */
const applyResult = (result: OfficePreviewResult, fromCache: boolean): void => {
  if (!result.ok || !result.pdfBytes) {
    // Word 不可用：停在卡片给出明确提示，由用户点「回退纸面」——不自动落纸面，
    // 也不静默降级，避免用户以为预览正常（需求：else 提示装 Office + 备用按钮）。
    if (result.docxPath) {
      current.value = {
        path: result.docxPath,
        mtimeMs: result.mtimeMs ?? 0,
        size: result.size ?? 0
      }
    }
    errorMsg.value = `Word 不可用或排版失败，请检查或安装 Office 软件后重试。${result.error ? `（${result.error}）` : ''}`
    status.value = ''
    return
  }
  current.value = {
    path: result.docxPath ?? '',
    mtimeMs: result.mtimeMs ?? 0,
    size: result.size ?? 0
  }
  pdfData.value = result.pdfBytes
  pdfEngine.value = result.engine
  revision.value++
  status.value = fromCache
    ? '已排版（复用缓存）'
    : `已排版 · ${new Date().toLocaleTimeString()}`
  errorMsg.value = ''
  notifyLiteFallback(result.warning)
}

/** lite 回退提示每文档只弹一次，切视图/刷新不重复轰炸。 */
const liteFallbackNotified = new Set<string>()
const notifyLiteFallback = (warning: string | undefined): void => {
  if (!warning) return
  const key = currentPathname.value || `title:${currentTitle.value}`
  if (liteFallbackNotified.has(key)) return
  liteFallbackNotified.add(key)
  void notice.notify({
    type: 'info',
    title: '排版降级',
    message: `${warning}。声明 format（如 preset: thesis）可获得完整论文排版。`,
    time: 0,
    dismissOnClick: true
  }).catch(() => {})
}

/**
 * 挂载时先查模块级缓存：同文档 + markdown 未变就直接复用，切视图组合零重排。
 * 未命中才真正导出。缓存按文档路径存，全屏/分屏两个互斥挂载点共享同一份。
 */
onMounted(() => {
  const cached = getCachedPreview(props.markdown, previewOptions())
  if (cached) {
    applyResult(cached, true)
    return
  }
  void doPreview(false)
})

/** force=true 用于手动刷新：清缓存后强制重排。 */
const doPreview = async(force: boolean): Promise<void> => {
  busy.value = true
  errorMsg.value = ''
  startProgress()
  try {
    if (force) clearCachedPreview(previewOptions())
    const result = await exportOfficePreview(props.markdown, previewOptions())
    applyResult(result, false)
    setCachedPreview(props.markdown, previewOptions(), result)
  } catch (err) {
    errorMsg.value = err instanceof Error ? err.message : String(err)
    status.value = ''
  } finally {
    busy.value = false
    stopProgress()
  }
}

/** 首次直接生成；已有副本时先问改动（用户在外部 Word 里可能改过）。 */
const retryPreview = async(): Promise<void> => {
  if (busy.value) return
  if (current.value?.path) {
    const changed = await checkOfficeChanged(current.value).catch(() => false)
    if (changed) {
      pendingConfirm.value = true
      return
    }
  }
  await doPreview(true)
}

const refreshPreview = async(): Promise<void> => {
  if (busy.value) return
  const cached = getCachedPreview(props.markdown, previewOptions())
  if (cached) {
    // 同一份 PDF 仍在显示时只改状态：走 applyResult 会 revision++，
    // 让 pdfjs 无谓重载并闪出「正在排版预览…」。
    if (cached.docxPath === current.value?.path && pdfData.value) {
      status.value = '已排版（复用缓存）'
      return
    }
    applyResult(cached, true)
    return
  }
  await doPreview(true)
}

const confirmRefresh = (): void => {
  pendingConfirm.value = false
  void doPreview(true)
}

/** 显式兜底：把当前 docx 交给系统默认 Office 打开（外部窗口）。 */
const openExternal = async(): Promise<void> => {
  if (!current.value?.path) return
  const result = await openOfficeExternal(current.value.path)
  if (!result.ok) {
    errorMsg.value = `无法在 Office 中打开：${result.error || '未知错误'}`
    return
  }
  notifyBlankPage()
}

const saveWord = async(): Promise<void> => {
  saveMenuOpen.value = false
  if (!current.value?.path) return
  const result = await saveOfficeCopy(current.value.path)
  if (!result.ok) {
    errorMsg.value = result.error || '另存 Word 失败'
  } else if (result.filePath) {
    status.value = `已另存 ${window.path.basename(result.filePath)}`
  }
}

const savePdf = async(): Promise<void> => {
  saveMenuOpen.value = false
  if (!current.value?.path) return
  const result = await saveOfficePdf(current.value.path)
  if (!result.ok) {
    errorMsg.value = result.error || '另存 PDF 失败'
  } else if (result.filePath) {
    status.value = `已另存 ${window.path.basename(result.filePath)}`
  }
}

const backToPaper = (): void => {
  pdfData.value = null
  mode.value = 'paper'
}
</script>

<style scoped>
.office-panel {
  width: 100%;
  height: 100%;
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  color: var(--editor-color);
  min-height: 0;
  /* 全屏页叶直接挂在 container 下、没有 pane 包裹，内容从 y=0 起会被
     无边框窗口的标题栏标签条盖住（PDF 工具栏尤其明显），留顶部安全区。 */
  padding-top: 24px;
  box-sizing: border-box;
}
.office-panel:has(.pdf-view) {
  justify-content: flex-start;
}
.office-card {
  max-width: 560px;
  padding: 24px 28px;
  border: 1px solid var(--editor-color-30);
  border-radius: 8px;
  font-size: 13px;
  line-height: 1.7;
}
.office-title {
  font-size: 15px;
  font-weight: 500;
  margin-bottom: 8px;
}
.office-desc {
  color: var(--editor-color-80);
}
.office-note {
  margin-top: 8px;
  color: var(--editor-color-50);
}
.office-status {
  margin-top: 16px;
  color: var(--editor-color-50);
}
.office-error {
  margin-top: 8px;
  color: var(--editor-color-80);
  word-break: break-all;
}
.office-confirm {
  margin-top: 12px;
  padding: 10px 12px;
  border: 1px solid var(--editor-color-30);
  border-radius: 6px;
  display: flex;
  align-items: center;
  gap: 8px;
}
.office-actions {
  margin-top: 18px;
  display: flex;
  gap: 10px;
  flex-wrap: wrap;
}
.office-btn {
  padding: 6px 14px;
  border: 1px solid var(--editor-color-30);
  border-radius: 6px;
  background: transparent;
  color: inherit;
  font-size: 13px;
  cursor: pointer;
}
.office-btn:disabled {
  opacity: 0.5;
  cursor: default;
}
.office-btn-primary {
  border-color: var(--editor-color-80);
}
.office-footbar {
  flex: 0 0 auto;
  width: 100%;
  display: flex;
  align-items: center;
  gap: 8px;
  padding: 6px 12px;
  border-top: 1px solid var(--editor-color-20);
}
.office-footbar .office-btn {
  padding: 4px 10px;
  font-size: 12px;
}
.save-menu {
  position: relative;
}
.save-menu-list {
  position: absolute;
  bottom: calc(100% + 6px);
  right: 0;
  min-width: 148px;
  padding: 4px;
  border: 1px solid var(--editorColor30);
  border-radius: 6px;
  background: var(--editorBgColor);
  box-shadow: 0 4px 16px rgba(0, 0, 0, 0.18);
  z-index: 20;
}
.save-menu-list button {
  display: block;
  width: 100%;
  padding: 6px 10px;
  border: 0;
  border-radius: 4px;
  background: transparent;
  color: inherit;
  font-size: 12px;
  text-align: left;
  cursor: pointer;
}
.save-menu-list button:hover {
  background: var(--editorColor10, rgba(0, 0, 0, 0.06));
}
.office-footbar-status {
  margin-left: auto;
  font-size: 12px;
  color: var(--editor-color-50);
}
</style>
