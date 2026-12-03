<template>
  <Teleport to="body">
    <div
      v-if="visible"
      class="update-layer"
    >
      <div
        v-if="cardOpen"
        class="update-card"
        :class="{ compact }"
        :style="cardStyle"
      >
        <div class="card-head">
          <span class="card-icon">
            <svg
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
          </span>
          <span class="card-title">{{ title }}</span>
          <button
            class="card-close"
            title="收起"
            @click="autoUpdates.closeCard()"
          >
            <svg
              viewBox="0 0 24 24"
              width="13"
              height="13"
              fill="none"
              stroke="currentColor"
              stroke-width="2"
              stroke-linecap="round"
            >
              <path d="M18 6L6 18M6 6l12 12" />
            </svg>
          </button>
        </div>

        <div
          v-if="!compact"
          class="card-sub"
        >
          {{ subtitle }}
        </div>

        <div
          v-if="stage === 'downloading'"
          class="card-progress"
        >
          <div class="progress-track">
            <div
              class="progress-fill"
              :style="{ width: `${percent}%` }"
            />
          </div>
          <span class="progress-percent">{{ percent }}%</span>
        </div>

        <button
          class="card-action"
          :class="{ secondary: actionKind === 'cancel' }"
          @click="onAction"
        >
          {{ actionLabel }}
        </button>
      </div>

      <button
        class="update-badge"
        :class="badgeKind"
        :style="badgeStyle"
        :title="title"
        @click="autoUpdates.openCard()"
      >
        <span v-if="stage === 'downloading' || stage === 'checking'">{{ percent }}</span>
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
    </div>
  </Teleport>
</template>

<script setup lang="ts">
import { computed } from 'vue'
import { storeToRefs } from 'pinia'
import { useAutoUpdatesStore } from '@/store/autoUpdates'
import { useLayoutStore } from '@/store/layout'

/**
 * 自动更新卡片 + 账号栏徽标（2026-12-03）。
 *
 * 卡片浮在侧栏底部账号栏上方，宽度跟随 --sideBarWidth；侧栏被拖窄时
 * 收掉副文案，侧栏整个隐藏时降级成右下角定宽浮层 + 右下徽标，
 * 保证「已下载待安装」的入口在任何布局下都不会消失。
 * 一个组件通过 Teleport 同时承载两处 UI，不侵入 accountBar / statusBar。
 */

const autoUpdates = useAutoUpdatesStore()
const { stage, version, progress, phaseText, message, cardOpen } = storeToRefs(autoUpdates)
const layoutStore = useLayoutStore()

const visible = computed(() => stage.value !== 'idle')
const sidebarWidth = computed(() => layoutStore.effectiveSideBarWidth)
const collapsed = computed(() => sidebarWidth.value <= 0)
const compact = computed(() => !collapsed.value && sidebarWidth.value < 300)

const cardStyle = computed(() =>
  collapsed.value
    ? { left: 'auto', right: '12px', width: '260px' }
    : { left: '8px', width: `${Math.max(204, sidebarWidth.value - 16)}px` }
)

const badgeStyle = computed(() =>
  collapsed.value
    ? { left: 'auto', right: '12px' }
    : { left: `${Math.max(180, sidebarWidth.value - 38)}px` }
)

const percent = computed(() => Math.round(progress.value.percent))
const speed = computed(() => Math.round(progress.value.bytesPerSecond / 1024))

const title = computed(() => {
  switch (stage.value) {
    case 'ready':
      return '新版本已就绪'
    case 'downloading':
      return '正在下载更新'
    case 'checking':
      return '正在检查更新'
    case 'cancelled':
      return '下载已取消'
    case 'error':
      return '更新失败'
    case 'slow':
      return '网络不佳，已暂缓下载'
    case 'save-data':
      return '已跳过自动下载'
    default:
      return '更新'
  }
})

const subtitle = computed(() => {
  switch (stage.value) {
    case 'ready':
      return `V${version.value} · 更新已下载完成，可在方便时安装`
    case 'downloading':
      return `${phaseText.value} · ${speed.value} KB/s`
    case 'cancelled':
      return '重新下载会从头开始'
    case 'slow':
    case 'save-data':
    case 'error':
      return message.value || phaseText.value
    default:
      return phaseText.value
  }
})

const actionKind = computed(() =>
  stage.value === 'downloading' || stage.value === 'checking' ? 'cancel' : 'primary'
)

const actionLabel = computed(() => {
  if (stage.value === 'ready') return '开始更新'
  if (actionKind.value === 'cancel') return '取消下载'
  return '重新下载'
})

const badgeKind = computed(() => {
  if (stage.value === 'ready') return 'ready'
  if (stage.value === 'downloading' || stage.value === 'checking') return 'busy'
  return 'warn'
})

function onAction(): void {
  if (stage.value === 'ready') autoUpdates.install()
  else if (actionKind.value === 'cancel') autoUpdates.cancel()
  else autoUpdates.retry()
}
</script>

<style scoped>
.update-layer {
  pointer-events: none;
}

.update-card,
.update-badge {
  pointer-events: auto;
}

.update-card {
  position: fixed;
  bottom: 48px;
  z-index: 10120;
  box-sizing: border-box;
  padding: 14px;
  border: 1px solid var(--floatBorderColor);
  border-radius: 12px;
  background: var(--floatBgColor);
  color: var(--editorColor);
  font-size: 13px;
  line-height: 1.5;
}

.update-card.compact {
  padding: 10px;
  font-size: 12px;
}

.card-head {
  display: flex;
  align-items: center;
  gap: 8px;
  min-width: 0;
}

.card-icon {
  display: flex;
  flex-shrink: 0;
  align-items: center;
  justify-content: center;
  width: 24px;
  height: 24px;
  border-radius: 50%;
  background: var(--themeColor10);
  color: var(--themeColor);
}

.card-title {
  flex: 1;
  min-width: 0;
  overflow: hidden;
  font-size: 14px;
  font-weight: 500;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.update-card.compact .card-title {
  font-size: 13px;
}

.card-close {
  display: flex;
  flex-shrink: 0;
  align-items: center;
  justify-content: center;
  width: 20px;
  height: 20px;
  padding: 0;
  border: none;
  border-radius: 4px;
  background: transparent;
  color: var(--editorColor50);
  cursor: pointer;
}

.card-close:hover {
  background: var(--floatHoverColor);
  color: var(--editorColor);
}

.card-sub {
  margin: 8px 0 4px;
  overflow: hidden;
  color: var(--editorColor50);
  font-size: 12px;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.card-progress {
  display: flex;
  align-items: center;
  gap: 8px;
  margin: 12px 0 2px;
}

.progress-track {
  flex: 1;
  height: 5px;
  overflow: hidden;
  border-radius: 3px;
  background: var(--editorColor10);
}

.progress-fill {
  height: 100%;
  border-radius: 3px;
  background: var(--themeColor);
  transition: width 0.3s ease;
}

.progress-percent {
  flex-shrink: 0;
  min-width: 32px;
  color: var(--editorColor50);
  font-size: 12px;
  text-align: right;
}

.card-action {
  width: 100%;
  height: 34px;
  margin-top: 12px;
  border: none;
  border-radius: 8px;
  background: var(--el-color-success, #67c23a);
  color: #fff;
  font-size: 14px;
  cursor: pointer;
}

.card-action:hover {
  opacity: 0.9;
}

.card-action.secondary {
  background: var(--themeColor);
}

.update-card.compact .card-action {
  height: 30px;
  font-size: 13px;
}

.update-badge {
  position: fixed;
  bottom: 10px;
  z-index: 10120;
  display: flex;
  align-items: center;
  justify-content: center;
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
</style>
