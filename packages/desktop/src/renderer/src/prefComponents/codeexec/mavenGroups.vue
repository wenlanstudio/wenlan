<template>
  <compound :notes="t('codeExec.mavenGroups.notes')">
    <template #head>
      <h6 class="title">
        {{ t('codeExec.mavenGroups.title') }}
      </h6>
    </template>
    <template #children>
      <div class="mvn-groups">
        <div
          v-if="!rows.length"
          class="mvn-empty"
        >
          {{ t('codeExec.mavenGroups.empty') }}
        </div>
        <div
          v-for="(row, index) in rows"
          :key="row.id"
          class="mvn-row"
        >
          <el-input
            v-model="row.name"
            class="mvn-name"
            :placeholder="t('codeExec.mavenGroups.namePlaceholder')"
            @update:model-value="emitChange"
          />
          <el-input
            v-model="row.coords"
            class="mvn-coords"
            type="textarea"
            :autosize="{ minRows: 2, maxRows: 6 }"
            :placeholder="t('codeExec.mavenGroups.coordsPlaceholder')"
            @update:model-value="emitChange"
          />
          <el-button
            class="mvn-del"
            link
            size="small"
            :title="t('codeExec.status.removeFamily')"
            @click="removeRow(index)"
          >
            ✕
          </el-button>
        </div>
        <div class="mvn-actions">
          <el-button
            size="small"
            @click="addRow"
          >
            {{ t('codeExec.mavenGroups.add') }}
          </el-button>
          <el-button
            size="small"
            :loading="prefetching"
            @click="prefetch"
          >
            {{ t('codeExec.mavenGroups.prefetch') }}
          </el-button>
          <span
            v-if="prefetchMsg"
            class="mvn-prefetch-msg"
          >{{ prefetchMsg }}</span>
        </div>
        <div class="notes mvn-hint">
          {{ t('codeExec.mavenGroups.prefetchHint') }}
        </div>
      </div>
    </template>
  </compound>
</template>

<script setup lang="ts">
import { ref } from 'vue'
import { useI18n } from 'vue-i18n'
import Compound from '../common/compound/index.vue'

interface Props {
  modelValue: Record<string, string>
}
const props = defineProps<Props>()
const emit = defineEmits<{
  (e: 'update:modelValue', value: Record<string, string>): void
}>()

const { t } = useI18n()

let nextId = 1
interface Row { id: number; name: string; coords: string }
const rows = ref<Row[]>([])

const fromValue = (value: Record<string, string>): void => {
  rows.value = Object.entries(value ?? {}).map(([name, coords]) => ({
    id: nextId++,
    name,
    coords: Array.isArray(coords) ? (coords as unknown as string[]).join('\n') : String(coords ?? ''),
  }))
}
// props 只在首次挂载时初始化；编辑中不让父级 v-model 回灌重建 rows，
// 否则每敲一个字都会丢焦点、新增的空行也会被立刻抹掉。
// 外部配置更新（加载/保存）由父级通过 :key 重新挂载本组件完成。
fromValue(props.modelValue)

const emitChange = (): void => {
  const out: Record<string, string> = {}
  for (const row of rows.value) {
    const name = row.name.trim()
    if (name) out[name] = row.coords
  }
  emit('update:modelValue', out)
}

const addRow = (): void => {
  rows.value.push({ id: nextId++, name: '', coords: '' })
  emitChange()
}
const removeRow = (index: number): void => {
  rows.value.splice(index, 1)
  emitChange()
}

const prefetching = ref(false)
const prefetchMsg = ref('')
const prefetch = async (): Promise<void> => {
  emitChange()
  prefetching.value = true
  prefetchMsg.value = t('codeExec.mavenGroups.prefetching')
  try {
    const res = await window.mdcode2run.prefetchMaven()
    const failed = (res.results ?? []).filter(r => !r.ok)
    const detail = failed.map(r => `${r.group} ${r.error ?? ''}`).join('; ') || (res.error ?? '')
    prefetchMsg.value = res.ok && !failed.length
      ? t('codeExec.mavenGroups.prefetchOk')
      : `${t('codeExec.mavenGroups.prefetchFail')}: ${detail}`
  } catch {
    prefetchMsg.value = t('codeExec.mavenGroups.prefetchFail')
  } finally {
    prefetching.value = false
  }
}
</script>

<style scoped>
.mvn-groups {
  display: flex;
  flex-direction: column;
  gap: 10px;
}
.mvn-empty {
  color: var(--editorColor50);
  font-size: 13px;
}
.mvn-row {
  display: grid;
  grid-template-columns: 160px minmax(0, 1fr) 28px;
  gap: 10px;
  align-items: start;
}
@media (max-width: 640px) {
  .mvn-row {
    grid-template-columns: minmax(0, 1fr) 28px;
  }
  .mvn-name {
    grid-column: 1 / 3;
  }
}
.mvn-del.el-button {
  color: var(--themeColor);
  font-style: normal;
  height: 32px;
}
.mvn-actions {
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  gap: 10px;
}
.mvn-prefetch-msg {
  font-size: 12px;
  color: var(--editorColor80);
}
.mvn-hint {
  font-size: 12px;
  line-height: 1.5;
}
</style>
