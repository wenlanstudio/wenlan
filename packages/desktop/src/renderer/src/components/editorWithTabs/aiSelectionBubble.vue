<template>
  <div
    v-if="visible"
    ref="bubbleRef"
    class="ai-selection-bubble"
    :style="{ left: `${x}px`, top: `${y}px` }"
    @mousedown.prevent
  >
    <div class="ai-bubble-actions">
      <button
        type="button"
        class="ai-bubble-btn"
        :title="t('ai.copy')"
        @click="onCopy"
      >
        {{ t('ai.copy') }}
      </button>
      <span
        class="ai-bubble-divider"
        aria-hidden="true"
      />
      <button
        v-for="item in intents"
        :key="item.id"
        type="button"
        class="ai-bubble-btn"
        :title="t(item.labelKey)"
        @click="onIntent(item.id)"
      >
        {{ t(item.labelKey) }}
      </button>
      <span
        class="ai-bubble-divider"
        aria-hidden="true"
      />
      <button
        type="button"
        class="ai-bubble-btn ai-bubble-btn--agent"
        :title="t('ai.agent')"
        @click="onAgent"
      >
        ⚡ {{ t('ai.agent') }}
      </button>
      <select
        v-if="agents.length"
        class="ai-bubble-agent"
        :value="agentId"
        :title="t('aiPref.defaultAgent')"
        @mousedown.prevent.stop="openAgentPicker"
        @change="onAgentChange"
      >
        <option
          v-for="agent in agents"
          :key="agent.id"
          :value="agent.id"
          :disabled="!agent.available"
        >
          {{ agent.label || agent.id }}
        </option>
      </select>
      <button
        type="button"
        class="ai-bubble-btn ai-bubble-btn--icon"
        :title="t('ai.close')"
        @click="$emit('close')"
      >
        ✕
      </button>
    </div>
    <div
      v-if="customOpen"
      class="ai-bubble-custom"
    >
      <el-input
        v-model="customText"
        size="mini"
        :placeholder="t('ai.customPlaceholder')"
        @keyup.enter="onCustomConfirm"
      />
      <button
        type="button"
        class="ai-bubble-btn"
        @click="onCustomConfirm"
      >
        {{ t('common.ok') }}
      </button>
    </div>
  </div>
</template>

<script setup lang="ts">
import { computed, ref, watch, nextTick, onBeforeUnmount, toRaw } from 'vue'
import { useI18n } from 'vue-i18n'
import { ElMessage } from 'element-plus'
import type { AiChatIntent, AiDocMeta, AiExecContext, AiTaskIntent } from '@shared/types/ai'
import { useProjectStore } from '@/store/project'
import { usePreferencesStore } from '@/store/preferences'
import { useAiChatStore } from '@/store/aiChat'

const props = defineProps<{
  visible: boolean
  x: number
  y: number
  selection: string
  source: string
  dir: string
  /** 默认拉起的 agent id；由父组件按 defaultAgentId 优先计算。 */
  agentId: string
  /** 可用 agent 列表（含 label），供浮层直接切换默认。 */
  agents: Array<{ id: string; label: string; available: boolean }>
  /** 从控制台发起时带上产生输出的源代码块。 */
  codeBlock?: string
  /** 从控制台发起时带上块位置与输出摘录。 */
  execContext?: AiExecContext
  /** 文档 front-matter 元数据：站内问答读者立场的领域锚点。 */
  docMeta?: AiDocMeta
}>()

const emit = defineEmits<{
  (e: 'close'): void
  (e: 'agent-change', id: string): void
}>()

const { t } = useI18n()
const bubbleRef = ref<HTMLElement | null>(null)
const customOpen = ref(false)
const customText = ref('')
const busy = ref(false)
const projectStore = useProjectStore()
const preferencesStore = usePreferencesStore()
const aiChat = useAiChatStore()

const intents: Array<{ id: AiTaskIntent; labelKey: string }> = [
  { id: 'ask', labelKey: 'ai.ask' },
  { id: 'rewrite', labelKey: 'ai.rewrite' },
  { id: 'explain', labelKey: 'ai.explain' },
  { id: 'translate', labelKey: 'ai.translate' },
  { id: 'custom', labelKey: 'ai.custom' }
]

/** 纯复制选区：不写任务文件、不拉起外部 AI，也不依赖工作目录与 agent。 */
const onCopy = async () => {
  if (busy.value || !props.selection) return
  busy.value = true
  try {
    await window.electron.clipboard.writeText(props.selection)
    ElMessage.success(t('ai.copied'))
    emit('close')
  } catch {
    ElMessage.warning(t('ai.copyFailed'))
  } finally {
    busy.value = false
  }
}

const outsideHandler = (event: MouseEvent) => {
  if (!props.visible || !bubbleRef.value) return
  if (bubbleRef.value.contains(event.target as Node)) return
  emit('close')
}

let unmounted = false

watch(() => props.visible, async visible => {
  if (visible) {
    customOpen.value = false
    customText.value = ''
    await nextTick()
    if (!unmounted && props.visible) {
      document.addEventListener('mousedown', outsideHandler, true)
    }
  } else {
    document.removeEventListener('mousedown', outsideHandler, true)
  }
}, { immediate: true })

onBeforeUnmount(() => {
  unmounted = true
  document.removeEventListener('mousedown', outsideHandler, true)
})

/**
 * 站内轨（v0.5）：意图按钮默认走右栏流式问答，不落任务文件、不拉起外部 app。
 * 未启用站内问答时提示去设置页配置；外部轨收敛到 Agent 按钮。
 */
const chatEnabled = computed(() => Boolean(preferencesStore.aiProvider?.enabled))

const runInApp = (intent: AiChatIntent, customTextValue?: string, label?: string) => {
  if (!chatEnabled.value) {
    ElMessage.warning(t('ai.chatNeedEnable'))
    return
  }
  emit('close')
  aiChat.openWithIntent({
    intent,
    selection: props.selection,
    source: props.source,
    text: customTextValue,
    label,
    docMeta: props.docMeta
  })
}

const run = async(intent: AiTaskIntent, customTextValue?: string) => {
  if (busy.value) return
  if (!props.dir) {
    ElMessage.warning(t('ai.noWorkspace'))
    return
  }
  if (!props.agentId) {
    ElMessage.warning(t('ai.noAgent'))
    return
  }
  busy.value = true
  try {
    // Tier 0：选区进剪贴板（兜底通道，AI 不读任务文件时用户可直接粘贴）。
    await window.electron.clipboard.writeText(props.selection)
    // Tier 1：任务文件（契约通道）。
    const result = await window.electron.ai.writeTask({
      dir: props.dir,
      intent,
      selection: props.selection,
      source: props.source,
      customText: customTextValue,
      codeBlock: props.codeBlock,
      // #46：execContext 来自父组件的 ref，是 Vue reactive Proxy；IPC 的
      // 结构化克隆不接受 Proxy，直接传会让 writeTask 抛
      // "An object could not be cloned"，浮窗的 AI 按钮全部静默失效。
      // 跨进程前 toRaw + 展开成纯对象（字段都是原始值，未来加字段自动跟随）。
      execContext: props.execContext ? { ...toRaw(props.execContext) } : undefined,
      ensureSpec: projectStore.IS_WORKSPACE_ROOT()
    })
    if (!result.ok) {
      ElMessage.warning(result.message || t('ai.taskFailed'))
      return
    }
    // 拉起外部桌面 AI（cwd = 工作目录，任务文件就在其中）。
    const launch = await window.electron.ai.launchExternal(
      props.agentId,
      props.dir,
      projectStore.IS_WORKSPACE_ROOT()
    )
    if (!launch.ok) {
      ElMessage.warning(launch.message || t('ai.launchFailed'))
      return
    }
    emit('close')
  } catch (err) {
    // 任何 IPC / 剪贴板异常都要露头：run() 以前只有 finally，异常会变成
    // unhandled rejection，用户看到的就是「点了按钮没反应」。
    console.error('[ai] task failed:', err)
    const detail = err instanceof Error ? err.message : String(err)
    ElMessage.error(detail ? `${t('ai.taskFailed')}: ${detail}` : t('ai.taskFailed'))
  } finally {
    busy.value = false
  }
}

const onIntent = (id: AiTaskIntent) => {
  if (id === 'custom') {
    customOpen.value = true
    return
  }
  // label：无自定义文本时右栏合成用户气泡，历史里能看出问的是什么。
  runInApp(id, undefined, t(`ai.${id}`))
}

/** 外部轨入口（v0.5）：Agent 按钮复用原任务文件 + spawn 链路。 */
const onAgent = () => {
  void run('ask')
}

const onAgentChange = (event: Event): void => {
  const id = (event.target as HTMLSelectElement).value
  if (id && id !== props.agentId) emit('agent-change', id)
}

/**
 * 浮层根节点用 @mousedown.prevent 保住编辑器选区，但 preventDefault 会同时
 * 吃掉原生 <select> 展开下拉所依赖的 mousedown 默认行为 ⇒ 点在下拉上没反应。
 * 这里 .stop 阻止冒泡到根节点，保留 prevent 不让焦点离开编辑器，再显式调用
 * showPicker() 打开下拉（Chromium 121+，Electron 42 自带）。
 */
const openAgentPicker = (event: MouseEvent): void => {
  const select = event.currentTarget as HTMLSelectElement | null
  if (!select) return
  try {
    select.showPicker?.()
  } catch { /* 平台不支持时保持静默，不阻断其它操作 */ }
}

const onCustomConfirm = () => {
  const text = customText.value.trim()
  if (!text) return
  customOpen.value = false
  runInApp('custom', text)
}
</script>

<style scoped>
.ai-selection-bubble {
  position: fixed;
  z-index: 10000;
  transform: translate(-50%, -100%);
  padding: 4px;
  background: var(--el-bg-color-overlay, #fff);
  border: 1px solid var(--el-border-color-light, #e4e7ed);
  border-radius: 6px;
  box-shadow: 0 4px 16px rgba(0, 0, 0, 0.12);
  font-size: 12px;
  white-space: nowrap;
}

.ai-bubble-actions {
  display: flex;
  align-items: center;
  gap: 2px;
}

.ai-bubble-btn {
  border: 0;
  background: transparent;
  color: var(--el-text-color-primary, #303133);
  padding: 4px 8px;
  border-radius: 4px;
  cursor: pointer;
  font-size: 12px;
}

.ai-bubble-btn:hover {
  background: var(--el-fill-color-light, #f5f7fa);
}

.ai-bubble-divider {
  width: 1px;
  align-self: stretch;
  margin: 2px 3px;
  background: var(--el-border-color-light, #e4e7ed);
}

.ai-bubble-btn--icon {
  color: var(--el-text-color-secondary, #909399);
}

.ai-bubble-btn--agent {
  color: var(--themeColor, #409eff);
}

.ai-bubble-agent {
  max-width: 110px;
  border: 1px solid var(--el-border-color-light, #e4e7ed);
  border-radius: 4px;
  background: var(--el-bg-color-overlay, #fff);
  color: var(--el-text-color-primary, #303133);
  padding: 3px 2px;
  font-size: 12px;
  cursor: pointer;
}

.ai-bubble-custom {
  display: flex;
  align-items: center;
  gap: 4px;
  margin-top: 4px;
  padding-top: 4px;
  border-top: 1px solid var(--el-border-color-lighter, #ebeef5);
}
</style>
