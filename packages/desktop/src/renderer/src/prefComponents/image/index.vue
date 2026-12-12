<template>
  <div class="pref-image">
    <h4>{{ t('preferences.image.title') }}</h4>
    <section class="image-ctrl">
      <div>{{ t('preferences.image.defaultBehavior') }}</div>
      <CurSelect
        :value="imageInsertAction"
        :options="imageActions"
        :on-change="(value) => onSelectChange('imageInsertAction', value)"
      />
    </section>
    <Separator />
    <FolderSetting v-if="imageInsertAction === 'folder' || imageInsertAction === 'path'" />
    <Uploader v-if="imageInsertAction === 'upload'" />

    <!-- 图表渲染器：探测结果直接回填路径框，用户可清空后自行配置；提示说明回退的后果。 -->
    <compound
      :notes="t('preferences.image.diagrams.notes')"
      data-pref-anchor="diagram-renderers"
    >
      <template #head>
        <h6 class="title">
          {{ t('preferences.image.diagrams.title') }}
        </h6>
      </template>
      <template #children>
        <text-box
          :description="t('preferences.image.diagrams.graphviz.title')"
          :input="graphvizDotPath"
          :default-value="t('preferences.image.diagrams.graphviz.placeholder')"
          :notes="graphvizHint"
          :on-change="(value: string) => onToolPathChange('graphvizDotPath', value)"
          @user-input="(value: string) => markEdited('graphvizDotPath', value)"
        />
        <text-box
          :description="t('preferences.image.diagrams.plantumlJar.title')"
          :input="plantumlJarPath"
          :default-value="t('preferences.image.diagrams.plantumlJar.placeholder')"
          :notes="plantumlHint"
          :error-notes="detection.plantuml.error"
          :on-change="(value: string) => onToolPathChange('plantumlJarPath', value)"
          @user-input="(value: string) => markEdited('plantumlJarPath', value)"
        />
        <text-box
          :description="t('preferences.image.diagrams.plantumlJava.title')"
          :input="plantumlJavaPath"
          :default-value="t('preferences.image.diagrams.plantumlJava.placeholder')"
          :on-change="(value: string) => onToolPathChange('plantumlJavaPath', value)"
          @user-input="(value: string) => markEdited('plantumlJavaPath', value)"
        />

        <el-button
          link
          size="small"
          :loading="detecting"
          @click="() => refresh(true, true)"
        >
          {{ t('preferences.image.diagrams.redetect') }}
        </el-button>
      </template>
    </compound>
  </div>
</template>

<script setup lang="ts">
import { computed, onMounted, reactive, ref } from 'vue'
import { storeToRefs } from 'pinia'
import { useI18n } from 'vue-i18n'
import { usePreferencesStore } from '@/store/preferences'
import type { PreferencesState } from '@/store/preferences'
import type { DiagramDetection } from '@shared/types/ipc'
import { clearGraphvizExeCache } from '@/util/graphvizRender'
import { clearPlantumlCache } from '@/util/plantumlRender'
import { clearMd2slidesDiagramCache } from '@/util/md2slidesDiagram'
import Separator from '../common/separator/index.vue'
import Compound from '../common/compound/index.vue'
import TextBox from '../common/textBox/index.vue'
import Uploader from './components/uploader/index.vue'
import CurSelect from '../common/select/index.vue'
import FolderSetting from './components/folderSetting/index.vue'
import { getImageActions } from './config'

const { t } = useI18n()

const preferenceStore = usePreferencesStore()

const {
  imageInsertAction,
  graphvizDotPath,
  plantumlJarPath,
  plantumlJavaPath
} = storeToRefs(preferenceStore)

const imageActions = getImageActions()

const onSelectChange = (type: keyof PreferencesState, value: unknown): void => {
  preferenceStore.SET_SINGLE_PREFERENCE({ type, value })
}

type ToolPathKey = 'graphvizDotPath' | 'plantumlJarPath' | 'plantumlJavaPath'
const toolPathKeys: ToolPathKey[] = [
  'graphvizDotPath',
  'plantumlJarPath',
  'plantumlJavaPath'
]

/** 用户碰过的输入框不再被探测结果覆盖；清空立即落盘，「重新检测」才会重新回填。 */
const editedPaths = reactive<Record<ToolPathKey, boolean>>({
  graphvizDotPath: false,
  plantumlJarPath: false,
  plantumlJavaPath: false
})

const markEdited = (type: ToolPathKey, value: string): void => {
  editedPaths[type] = true
  if (!value.trim() && preferenceStore[type].trim()) onSelectChange(type, '')
}

const detection = reactive<DiagramDetection>({
  graphviz: { dot: '' },
  plantuml: { ok: false, jar: '', java: '', javaMajor: 0, error: '' }
})
const detecting = ref(false)

/** 只回填仍为空、且用户没有碰过的路径；手填的坏路径也不会被悄悄抹掉。 */
const applyDetectedPaths = (result: DiagramDetection): void => {
  const detected: Record<ToolPathKey, string> = {
    graphvizDotPath: result.graphviz.dot,
    plantumlJarPath: result.plantuml.jar,
    plantumlJavaPath: result.plantuml.java
  }

  for (const key of toolPathKeys) {
    const path = detected[key].trim()
    if (!path || editedPaths[key] || preferenceStore[key].trim()) continue
    preferenceStore.SET_SINGLE_PREFERENCE({ type: key, value: path })
  }
}

const refresh = async(
  fillInputs = false,
  allowRefillCleared = false
): Promise<void> => {
  detecting.value = true
  try {
    // 浏览器宿主没有主进程，桥接层给的是「全部不可用」的结构化兜底。
    const result = (await window.diagram.detect()) as DiagramDetection | undefined
    if (result) {
      Object.assign(detection.graphviz, result.graphviz)
      Object.assign(detection.plantuml, result.plantuml)
      if (allowRefillCleared) {
        for (const key of toolPathKeys) {
          if (!preferenceStore[key].trim()) editedPaths[key] = false
        }
      }
      if (fillInputs) applyDetectedPaths(result)
    }
  } catch {
    // 探测失败只影响提示：渲染链路自己会回退，不在这里报错。
  } finally {
    detecting.value = false
  }
}

/**
 * 改了路径就把渲染层缓存清掉：成功的渲染按源码缓存，不清的话换工具后旧图会一直
 * 留在屏幕上。主进程按配置路径做探测键，新路径立即重新探测（不必重启）。
 */
const onToolPathChange = (type: ToolPathKey, value: string): void => {
  if (value !== preferenceStore[type]) onSelectChange(type, value)
  clearGraphvizExeCache()
  clearPlantumlCache()
  clearMd2slidesDiagramCache()
  void refresh()
}

const graphvizHint = computed(() =>
  detection.graphviz.dot
    ? t('preferences.image.diagrams.hint.graphvizLocal')
    : t('preferences.image.diagrams.hint.graphvizFallback')
)

const plantumlHint = computed(() =>
  detection.plantuml.ok
    ? t('preferences.image.diagrams.hint.plantumlLocal')
    : t('preferences.image.diagrams.hint.plantumlFallback')
)

onMounted(() => {
  void refresh(true)
})
</script>

<style>
.pref-image {
  & .image-ctrl {
    font-size: 14px;
    margin: 20px 0;
    color: var(--editorColor);
    & label {
      display: block;
      margin: 20px 0;
    }
  }
}
</style>
