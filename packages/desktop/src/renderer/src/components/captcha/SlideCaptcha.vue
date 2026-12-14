<template>
  <el-dialog
    :model-value="modelValue"
    width="360px"
    align-center
    append-to-body
    :show-header="false"
    :close-on-click-modal="false"
    class="wenlan-slide-captcha"
    @update:model-value="emit('update:modelValue', $event)"
    @open="onOpen"
  >
    <div class="captcha-card">
      <h3 class="captcha-title">
        {{ t('account.captchaTitle') }}
      </h3>
      <p class="captcha-sub">
        {{ t('account.captchaTip') }}
      </p>

      <div
        ref="boardRef"
        class="captcha-board"
        @selectstart.prevent
      >
        <img
          v-if="originalImage"
          class="captcha-bg"
          :src="`data:image/png;base64,${originalImage}`"
          alt=""
          draggable="false"
        >
        <img
          v-if="jigsawImage && movingX >= 0"
          class="captcha-puzzle"
          :src="`data:image/png;base64,${jigsawImage}`"
          :style="{ left: `${movingX}px` }"
          alt=""
          draggable="false"
        >
        <span
          v-if="tip"
          class="captcha-tip"
          :class="{ ok: passed, fail: failed }"
        >{{ tip }}</span>
      </div>

      <div
        ref="barRef"
        class="captcha-bar"
      >
        <span class="captcha-bar-text">
          {{ passed ? t('account.captchaPassed') : t('account.captchaSlide') }}
        </span>
        <div
          class="captcha-handle"
          :class="{ passed, failed }"
          :style="{ left: `${handleLeft}px` }"
          @mousedown.prevent="startDrag"
          @touchstart.prevent="startDrag"
        >
          <svg
            viewBox="0 0 24 24"
            width="16"
            height="16"
            fill="none"
            stroke="currentColor"
            stroke-width="2"
            stroke-linecap="round"
            stroke-linejoin="round"
          >
            <path d="M5 12h14M13 6l6 6-6 6" />
          </svg>
        </div>
      </div>

      <div class="captcha-actions">
        <el-button
          size="small"
          @click="cancel"
        >
          {{ t('common.cancel') }}
        </el-button>
        <el-button
          size="small"
          :loading="loading"
          @click="reload"
        >
          {{ t('account.captchaReload') }}
        </el-button>
      </div>
      <div
        v-if="error"
        class="captcha-error"
      >
        {{ error }}
      </div>
    </div>
  </el-dialog>
</template>

<script setup lang="ts">
import { onBeforeUnmount, ref } from 'vue'
import { t } from '@/i18n'

const props = defineProps<{ modelValue: boolean }>()
const emit = defineEmits<{
  (e: 'update:modelValue', v: boolean): void
  (e: 'success', captchaVerification: string): void
  (e: 'cancel'): void
}>()

const CAPTCHA_TYPE = 'blockPuzzle'
const boardRef = ref<HTMLElement | null>(null)
const barRef = ref<HTMLElement | null>(null)

const originalImage = ref('')
const jigsawImage = ref('')
const token = ref('')
const secretKey = ref('')
const loading = ref(false)
const error = ref('')

const movingX = ref(0)
const handleLeft = ref(0)
const tip = ref('')
const passed = ref(false)
const failed = ref(false)

let dragging = false
let startX = 0
let startLeft = 0
let maxX = 0

async function reload(): Promise<void> {
  loading.value = true
  error.value = ''
  tip.value = ''
  passed.value = false
  failed.value = false
  movingX.value = 0
  handleLeft.value = 0
  try {
    // 滑块拉图是匿名接口（@PermitAll + @TenantIgnore）；经 auth 代理带 tenant 头无妨。
    const res = await window.auth.request<{
      repCode?: string
      repMsg?: string
      repData?: {
        originalImageBase64: string
        jigsawImageBase64: string
        token: string
        secretKey: string
      }
    }>({
      url: '/system/captcha/get',
      method: 'POST',
      anonymous: true,
      // AJ-Captcha 返回 {repCode,repData}，不走 CommonResult{code,data} 解包
      rawPayload: true,
      data: { captchaType: CAPTCHA_TYPE }
    })
    const data = res.data
    if (res.ok && data?.repCode === '0000' && data.repData) {
      originalImage.value = data.repData.originalImageBase64
      jigsawImage.value = data.repData.jigsawImageBase64
      token.value = data.repData.token
      secretKey.value = data.repData.secretKey ?? ''
    } else {
      error.value = data?.repMsg ?? res.error ?? t('account.captchaLoadFailed')
    }
  } finally {
    loading.value = false
  }
}

function onOpen(): void {
  void reload()
}

/** 取消验证：关闭弹窗并通知父组件丢弃待发码参数（否则残留会串到下次发码）。 */
function cancel(): void {
  emit('update:modelValue', false)
  emit('cancel')
}

function startDrag(e: MouseEvent | TouchEvent): void {
  if (loading.value || passed.value) return
  const clientX = 'touches' in e ? e.touches[0].clientX : e.clientX
  dragging = true
  startX = clientX
  startLeft = handleLeft.value
  const barWidth = barRef.value?.clientWidth ?? 310
  maxX = Math.max(1, barWidth - 40)
  window.addEventListener('mousemove', onDrag)
  window.addEventListener('mouseup', endDrag)
  window.addEventListener('touchmove', onDrag)
  window.addEventListener('touchend', endDrag)
}

function onDrag(e: MouseEvent | TouchEvent): void {
  if (!dragging) return
  const clientX = 'touches' in e ? e.touches[0].clientX : e.clientX
  const delta = Math.min(maxX, Math.max(0, clientX - startX))
  handleLeft.value = startLeft + delta
  // 拼图块与手柄同步位移（与文枢 admin 的 VerifySlide 一致）
  movingX.value = handleLeft.value
}

async function endDrag(): Promise<void> {
  if (!dragging) return
  dragging = false
  window.removeEventListener('mousemove', onDrag)
  window.removeEventListener('mouseup', endDrag)
  window.removeEventListener('touchmove', onDrag)
  window.removeEventListener('touchend', endDrag)
  if (!token.value || maxX <= 0) return

  loading.value = true
  // AJ-Captcha 后端按基准图片宽度 310 比对；admin VerifySlide: x = moveBlockLeft * 310 / imgWidth。
  // handleLeft 就是手柄位移像素，按图片实际宽度归一化回 310 基准。
  const boardWidth = boardRef.value?.clientWidth ?? 310
  const x = Math.round((handleLeft.value * 310) / boardWidth)
  try {
    const res = await window.auth.verifyCaptcha({
      captchaType: CAPTCHA_TYPE,
      x,
      token: token.value,
      secretKey: secretKey.value
    })
    if (res.ok && res.captchaVerification) {
      passed.value = true
      tip.value = t('account.captchaPassed')
      emit('success', res.captchaVerification)
      window.setTimeout(() => emit('update:modelValue', false), 400)
    } else {
      failed.value = true
      tip.value = res.error ?? t('account.captchaFail')
      window.setTimeout(() => void reload(), 600)
    }
  } finally {
    loading.value = false
  }
}

onBeforeUnmount(() => {
  window.removeEventListener('mousemove', onDrag)
  window.removeEventListener('mouseup', endDrag)
  window.removeEventListener('touchmove', onDrag)
  window.removeEventListener('touchend', endDrag)
})
</script>

<style scoped>
.captcha-card {
  padding: 20px 22px 18px;
  background: var(--floatBgColor);
  color: var(--editorColor);
}
.captcha-title {
  margin: 0;
  font-size: 16px;
  font-weight: 600;
}
.captcha-sub {
  margin: 6px 0 14px;
  color: var(--editorColor50);
  font-size: 12px;
}
.captcha-board {
  position: relative;
  width: 100%;
  height: 155px;
  overflow: hidden;
  border-radius: 8px;
  background: var(--editorColor04);
}
.captcha-bg {
  display: block;
  width: 100%;
  height: 100%;
  object-fit: fill;
}
.captcha-puzzle {
  position: absolute;
  top: 0;
  height: 100%;
  width: auto;
  pointer-events: none;
}
.captcha-tip {
  position: absolute;
  left: 50%;
  bottom: 8px;
  transform: translateX(-50%);
  padding: 3px 10px;
  border-radius: 12px;
  background: rgba(0, 0, 0, 0.55);
  color: #fff;
  font-size: 12px;
  white-space: nowrap;
}
.captcha-tip.ok {
  background: #5cb85c;
}
.captcha-tip.fail {
  background: #d9534f;
}
.captcha-bar {
  position: relative;
  margin-top: 12px;
  height: 38px;
  border: 1px solid var(--editorColor10);
  border-radius: 19px;
  background: var(--editorColor04);
  overflow: hidden;
}
.captcha-bar-text {
  position: absolute;
  inset: 0;
  display: flex;
  align-items: center;
  justify-content: center;
  color: var(--editorColor40);
  font-size: 12px;
  user-select: none;
}
.captcha-handle {
  position: absolute;
  top: 0;
  left: 0;
  display: flex;
  align-items: center;
  justify-content: center;
  width: 38px;
  height: 38px;
  border-radius: 50%;
  background: var(--themeColor, #409eff);
  color: #fff;
  cursor: grab;
  user-select: none;
}
.captcha-handle:active {
  cursor: grabbing;
}
.captcha-handle.passed {
  background: #5cb85c;
}
.captcha-handle.failed {
  background: #d9534f;
}
.captcha-actions {
  display: flex;
  justify-content: space-between;
  margin-top: 12px;
}
.captcha-error {
  margin-top: 8px;
  color: var(--errorColor, #f56c6c);
  font-size: 12px;
}
</style>

<style>
.wenlan-slide-captcha .el-dialog__header {
  display: none;
}
.wenlan-slide-captcha .el-dialog__body {
  padding: 0;
}
</style>
