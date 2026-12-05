<template>
  <button
    class="update-badge"
    :class="[badgeKind, { fixed }]"
    :style="fixed ? positionStyle : undefined"
    :title="title"
    @click="emit('click')"
  >
    <span v-if="downloading">{{ percent }}</span>
    <svg
      v-else
      viewBox="0 0 24 24"
      width="16"
      height="16"
      fill="none"
      stroke="currentColor"
      stroke-width="2.2"
      stroke-linecap="round"
      stroke-linejoin="round"
    >
      <path d="M12 19V5M5 12l7-7 7 7" />
    </svg>
  </button>
</template>

<script setup lang="ts">
import { computed } from 'vue'
import { storeToRefs } from 'pinia'
import { useAutoUpdatesStore } from '@/store/autoUpdates'

/**
 * 更新入口圆标（28px）：下载/检查中显示百分数（busy 主题色），就绪绿色，
 * 其余态灰色箭头。侧栏底部行内用（fixed=false，账号栏均匀分布的一员）；
 * 侧栏整个隐藏时以 fixed=true 兜底成右下角浮标（updatePrompt 渲染），
 * 入口永不消失。点击打开更新卡片——卡片仍是 updatePrompt 的原始浮层设计。
 */
const props = defineProps<{ fixed?: boolean }>()
const emit = defineEmits<{ click: [] }>()

const autoUpdates = useAutoUpdatesStore()
const { stage, progress } = storeToRefs(autoUpdates)

const downloading = computed(() => stage.value === 'downloading' || stage.value === 'checking')
const percent = computed(() => Math.round(progress.value.percent))
const badgeKind = computed(() => {
  if (stage.value === 'ready') return 'ready'
  if (downloading.value) return 'busy'
  return 'warn'
})

const positionStyle = computed(() => ({
  left: 'auto',
  right: '12px'
}))

const title = computed(() => (downloading.value ? `${percent.value}%` : ''))
</script>

<style scoped>
.update-badge {
  display: flex;
  align-items: center;
  justify-content: center;
  flex-shrink: 0;
  width: 28px;
  height: 28px;
  padding: 0;
  border: none;
  border-radius: 50%;
  background: var(--el-color-success, #67c23a);
  color: #fff;
  font-size: 11px;
  cursor: pointer;
}

.update-badge.busy {
  background: var(--themeColor);
}

.update-badge.warn {
  background: var(--editorColor50);
}

.update-badge:hover {
  opacity: 0.9;
}

.update-badge.fixed {
  position: fixed;
  bottom: 10px;
  z-index: 10120;
}
</style>

