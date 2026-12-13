<template>
  <div class="ai-chat-msg-inner">
    <!-- 流式输出中 / 用户消息 / 失败帧：轻量渲染，逐帧更新极便宜。 -->
    <div
      v-if="!useMuya"
      class="ai-chat-md"
      v-html="renderMiniMarkdown(content)"
    />
    <!-- 已定稿的 assistant 消息：只读 muya 实例，代码块复制按钮 / 语言标签 /
         语法高亮 / 表格 / 图表全部复用正文渲染，不自行实现。
         复制接管在 mountMuya 里用原生 addEventListener 绑到 muya 新根节点
         ——宿主 div 会被 getContainer.replaceWith 换掉，Vue 事件绑不住。 -->
    <div
      v-else
      ref="hostEl"
      class="ai-chat-muya"
    />

    <!-- 消息级复制：复制原始 Markdown（含代码，正是用户想搬走的内容）。
         ai.copy 键全 12 语言已有，无需新增 i18n。 -->
    <button
      v-if="!failed"
      type="button"
      class="ai-chat-msg-copy"
      :class="{ copied }"
      :title="t('ai.copy')"
      :aria-label="t('ai.copy')"
      @click="onCopy"
    >
      <svg
        viewBox="0 0 24 24"
        fill="none"
        stroke="currentColor"
        stroke-width="2"
        stroke-linecap="round"
        stroke-linejoin="round"
      >
        <rect
          x="9"
          y="9"
          width="13"
          height="13"
          rx="2"
          ry="2"
        />
        <path d="M5 15H4a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h9a2 2 0 0 1 2 2v1" />
      </svg>
    </button>
  </div>
</template>

<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import { useI18n } from 'vue-i18n'
import { markRaw } from 'vue'
import { Muya } from '@muyajs/core'
import { renderMiniMarkdown } from '@/util/miniMarkdown'
import { buildAiChatMuyaOptions } from '@/util/muyaViewOptions'

const props = withDefaults(defineProps<{
  role: 'user' | 'assistant'
  content: string
  /** 该消息正在流式追加；流式期间不挂 muya，done 后再渲染最终态。 */
  streaming?: boolean
  failed?: boolean
}>(), {
  streaming: false,
  failed: false
})

const { t } = useI18n()
const hostEl = ref<HTMLElement | null>(null)
let muya: Muya | null = null
let copyTimer: ReturnType<typeof setTimeout> | undefined
const copied = ref(false)

/** 仅定稿的 assistant 消息走 muya；流式/用户/失败帧用轻量渲染。 */
const useMuya = computed<boolean>(() =>
  props.role === 'assistant' && !props.streaming && !props.failed
)

const mountMuya = (): void => {
  if (!useMuya.value || muya || !hostEl.value) return
  const options = buildAiChatMuyaOptions()
  options.markdown = props.content
  const instance = new Muya(hostEl.value, options)
  instance.init({ focus: false })
  muya = markRaw(instance)
  // getContainer 会 replaceWith 换掉宿主节点，Vue 模板上的事件绑不到新根，
  // 必须在 muya domNode 上用原生捕获监听接管代码块复制按钮。
  instance.domNode?.addEventListener('click', onMuyaClick, true)
}

const unmountMuya = (): void => {
  muya?.domNode?.removeEventListener('click', onMuyaClick, true)
  muya?.destroy()
  muya = null
}

onMounted(() => {
  if (useMuya.value) {
    // 等 v-if 切到 muya 分支、ref 落地后再挂。
    void nextTick(mountMuya)
  }
})

// 流式 done：streaming true→false 时 v-if 切分支，下一帧挂 muya。
watch(useMuya, (enabled) => {
  if (enabled) {
    void nextTick(mountMuya)
  } else {
    unmountMuya()
  }
})

// 定稿后内容理论上不再变；防御性同步，避免持久化恢复/重放造成漂移。
watch(() => props.content, (md) => {
  if (muya) muya.setContent(md)
})

onBeforeUnmount(() => {
  unmountMuya()
  if (copyTimer) clearTimeout(copyTimer)
})

const onCopy = (): void => {
  void window.electron.clipboard.writeText(props.content)
  copied.value = true
  if (copyTimer) clearTimeout(copyTimer)
  copyTimer = setTimeout(() => { copied.value = false }, 1200)
}

/**
 * 接管 muya 代码块的复制按钮（a.mu-code-copy）。
 *
 * muya 自带的复制走 `editor.clipboard.copy()` → document.execCommand('copy')
 * → document 上的 copy handler，而那个 handler 第一行就 `hasFocus()` 守卫。
 * 聊天里的只读实例 focus:false、永不聚焦 ⇒ 复制被吞。这里在捕获阶段抢先
 * 拦下，直接从代码块 DOM 取纯文本走 electron clipboard，不依赖焦点。
 */
const onMuyaClick = (event: MouseEvent): void => {
  const target = event.target as HTMLElement | null
  const button = target?.closest?.('a.mu-code-copy')
  if (!button) return
  // muya 代码块：pre.mu-code-block > code.mu-code > span.mu-codeblock-content
  const block = button.closest('pre.mu-code-block')
  const content = block?.querySelector('.mu-codeblock-content')
  if (!content) return
  event.preventDefault()
  event.stopPropagation() // 拦掉 muya 自己绑在按钮上的 click handler
  void window.electron.clipboard.writeText(content.textContent ?? '')
}
</script>

<style scoped>
.ai-chat-msg-inner {
  position: relative;
}

.ai-chat-msg-copy {
  position: absolute;
  top: 2px;
  right: 2px;
  width: 20px;
  height: 20px;
  padding: 3px;
  border: 0;
  border-radius: 4px;
  background: transparent;
  color: var(--editorColor50);
  cursor: pointer;
  opacity: 0;
  transition: opacity 0.15s ease;
}

.ai-chat-msg-inner:hover .ai-chat-msg-copy {
  opacity: 0.7;
}

.ai-chat-msg-copy:hover {
  opacity: 1 !important;
  background: var(--itemBgColor);
}

.ai-chat-msg-copy.copied {
  opacity: 1;
  color: var(--themeColor, #409eff);
}

/* 给复制按钮让出右上角，避免压住消息首行文字。 */
.ai-chat-msg-inner :deep(.ai-chat-md),
.ai-chat-msg-inner :deep(.ai-chat-muya) {
  padding-right: 22px;
}

/* muya 根即 .ai-chat-muya 自身（getContainer 复制原容器 attributes 后
   replaceWith），字号由行内 --mu-font-size 变量控制，见 buildAiChatMuyaOptions。
   内部的 .mu-container 是正文「居中写作列」（padding 0 50px 100px / margin
   0 auto / max-width 800px），在 shrink-to-fit 的聊天气泡里会把文字挤成竖排
   ——气泡场景必须清零这套布局，让正文铺满气泡宽度。 */
.ai-chat-muya :deep(.mu-container) {
  max-width: none;
  min-height: 0;
  margin: 0;
  padding: 0;
}

/* ▶ 运行按钮是正文编辑器能力（发 CODE_RUN_EVENT 打开执行面板），
   聊天消息是 AI 输出、不可执行，CSS 隐藏；复制按钮 a.mu-code-copy 保留。 */
.ai-chat-muya :deep(a.mu-code-run) {
  display: none !important;
}


/* miniMarkdown 渲染的气泡内元素（scoped 下用 :deep 穿透）。
   块级元素间的 join('\n') 文本节点在 pre-wrap 下会变成多余空隙，恢复 normal：
   miniMarkdown 段内换行已转 <br>，<pre> 自带 pre-wrap 不受影响。 */
.ai-chat-md {
  white-space: normal;
}

.ai-chat-md :deep(h1),
.ai-chat-md :deep(h2),
.ai-chat-md :deep(h3),
.ai-chat-md :deep(h4),
.ai-chat-md :deep(h5),
.ai-chat-md :deep(h6) {
  margin: 8px 0 4px;
  font-size: 13px;
  line-height: 1.5;
}

.ai-chat-md :deep(h1) {
  font-size: 15px;
}

.ai-chat-md :deep(p) {
  margin: 0 0 6px;
}

.ai-chat-md :deep(p:last-child) {
  margin-bottom: 0;
}

.ai-chat-md :deep(pre) {
  margin: 6px 0;
  padding: 8px 10px;
  overflow-x: auto;
  border-radius: 4px;
  background: var(--editorBgColor, rgba(0, 0, 0, 0.06));
  font-size: 12px;
  line-height: 1.6;
}

.ai-chat-md :deep(code) {
  font-family: var(--codeFontFamily, monospace);
  font-size: 12px;
}

.ai-chat-md :deep(:not(pre) > code) {
  padding: 1px 4px;
  border-radius: 3px;
  background: var(--itemBgColor);
}

.ai-chat-md :deep(ul),
.ai-chat-md :deep(ol) {
  margin: 4px 0 6px;
  padding-left: 20px;
}

.ai-chat-md :deep(li) {
  margin: 2px 0;
}

.ai-chat-md :deep(blockquote) {
  margin: 6px 0;
  padding: 4px 10px;
  border-left: 3px solid var(--itemBgColor);
  color: var(--editorColor50);
}

.ai-chat-md :deep(table) {
  border-collapse: collapse;
  margin: 6px 0;
  font-size: 12px;
}

.ai-chat-md :deep(th),
.ai-chat-md :deep(td) {
  border: 1px solid var(--itemBgColor);
  padding: 3px 8px;
  text-align: left;
}

.ai-chat-md :deep(a) {
  color: var(--themeColor, #409eff);
}

.ai-chat-md :deep(hr) {
  border: 0;
  border-top: 1px solid var(--itemBgColor);
  margin: 8px 0;
}
</style>
