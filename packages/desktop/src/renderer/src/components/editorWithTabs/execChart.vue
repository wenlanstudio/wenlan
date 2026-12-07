<template>
  <div
    ref="host"
    class="exec-chart-host"
    :style="hostStyle"
  />
</template>

<script setup lang="ts">
/** pyecharts 执行结果的交互图表（kind=echarts）：option JSON 挂真 echarts 活实例。
 *  与 ```echarts 围栏共用 muya 的 echarts 模块（loadRenderer 深导入，同一份缓存）；
 *  dispose-before-init 与卸载清理沿用 render.ts 的 chartRegistry 纪律。 */
import { computed, onBeforeUnmount, onMounted, ref } from 'vue'
import loadRenderer from '@muyajs/core/utils/diagram'
import type { Md2rEchartsPayload } from '@shared/types/mdcode2run'

const props = defineProps<{
  payload: Md2rEchartsPayload
}>()

interface EchartsInstance {
  setOption: (option: unknown) => void
  resize: () => void
  dispose: () => void
}
interface EchartsModule {
  init: (el: HTMLElement) => EchartsInstance
  dispose: (el: HTMLElement) => void
}

const host = ref<HTMLElement>()
let chart: EchartsInstance | null = null
let observer: ResizeObserver | null = null

const hostStyle = computed(() => ({
  width: props.payload.w || '100%',
  height: props.payload.h || '300px',
  maxWidth: '100%'
}))

onMounted(async () => {
  if (!host.value) return
  let echarts: EchartsModule
  try {
    echarts = (await loadRenderer('echarts')) as unknown as EchartsModule
  } catch {
    return
  }
  echarts.dispose(host.value)
  chart = echarts.init(host.value)
  try {
    chart.setOption(JSON.parse(props.payload.option))
  } catch {
    // 坏载荷不致命：容器留白
  }
  observer = new ResizeObserver(() => {
    // 容器宽随面板变（w 缺省 100% 时），echarts 画布需要同步 resize
    if (chart && host.value?.clientWidth) chart.resize()
  })
  observer.observe(host.value)
})

onBeforeUnmount(() => {
  observer?.disconnect()
  observer = null
  chart?.dispose()
  chart = null
})
</script>

<style scoped>
.exec-chart-host {
  background: #ffffff;
  border: 1px solid var(--editorColor10, #e0e0e0);
  border-radius: 4px;
  overflow: hidden;
}
</style>
