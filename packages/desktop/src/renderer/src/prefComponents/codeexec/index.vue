<template>
  <div class="pref-codeexec">
    <h4>{{ t('codeExec.title') }}</h4>

    <!-- 诊断提示：仅在配置含未知/废弃段时出现，用主题色而非硬编码警示色。 -->
    <div
      v-if="summary.issues.length"
      class="config-warning"
    >
      <div
        v-for="(issue, index) in summary.issues"
        :key="`${issue.kind}-${issue.family}-${index}`"
        class="warning-row"
      >
        <span>{{ issueText(issue) }}</span>
        <el-button
          v-if="issue.kind !== 'unknownKey'"
          link
          size="small"
          @click="removeFamily(issue.family)"
        >
          {{ t('codeExec.status.removeFamily') }}
        </el-button>
      </div>
    </div>

    <!-- 表单区：宽窗口两列，窗口拖窄自动降为单列；分组用 compound，与其他设置页同构。 -->
    <compound
      v-for="section in sections"
      :key="section.key"
      :notes="t(section.notesKey)"
    >
      <template #head>
        <h6 class="title">
          {{ t(section.titleKey) }}
        </h6>
      </template>
      <template #children>
        <div class="field-list">
          <template
            v-for="group in section.groups"
            :key="group.family"
          >
            <field-row
              v-for="field in group.fields"
              :key="`${group.family}.${field.key}`"
              :field="field"
              :model-value="form[group.family][field.key]"
              :notes="field.notesKey ? t(field.notesKey) : ''"
              :placeholder="field.placeholderKey ? t(field.placeholderKey) : ''"
              @update:model-value="(value) => setField(group.family, field.key, value)"
            />
          </template>
        </div>
      </template>
    </compound>

    <!-- Maven 依赖组：mvn:<组名> 围栏写 Java，动态注册执行器（无内置对应族）。 -->
    <maven-groups
      :key="configVersion"
      v-model="mavenGroups"
      class="mvn-section"
    />

    <!-- 落盘位置与「引擎认了什么」：面板只管自己那几族，外族 / 未知键照旧点名。 -->
    <div class="config-block">
      <div class="notes config-status">
        {{ t('codeExec.status.loadedLabel') }} {{ loadedText || t('codeExec.status.none') }}
      </div>
      <div class="notes config-path">
        {{ t('codeExec.configPath') }}: {{ configPath }}
        <el-button
          link
          size="small"
          class="config-open"
          @click="openConfigFile"
        >
          {{ t('codeExec.status.openFile') }}
        </el-button>
      </div>
    </div>

    <div class="actions">
      <el-button
        type="primary"
        :loading="saving"
        @click="save"
      >
        {{ t('codeExec.save') }}
      </el-button>
      <el-button
        :loading="reloading"
        @click="reload"
      >
        {{ t('codeExec.status.reload') }}
      </el-button>
      <span
        v-if="dirty"
        class="status-dirty"
      >{{ t('codeExec.status.dirty') }}</span>
      <span
        v-if="saveOk"
        class="save-ok"
      >{{ statusOk || t('codeExec.saveOk') }}</span>
      <span
        v-if="saveError"
        class="save-error"
      >{{ saveError }}</span>
    </div>
    <div class="effective notes">
      {{ t('codeExec.status.effective') }}
    </div>
  </div>
</template>

<script setup lang="ts">
import { computed, onMounted, reactive, ref } from 'vue'
import { useI18n } from 'vue-i18n'
import Compound from '../common/compound/index.vue'
import FieldRow from './fieldRow.vue'
import MavenGroups from './mavenGroups.vue'
import {
  PANEL_FIELD_GROUPS,
  type ConfigFieldGroup
} from '@shared/mdcode2runConfig'
import type {
  Md2rConfigIssue,
  Md2rConfigSummary,
  Md2rEngineConfig,
  Md2rEngineConfigPatch
} from '@shared/types/mdcode2run'

const { t } = useI18n()

/** 面板编辑的起点 = 落盘原文（saved），不含自动探测打底，避免保存时把探测结果固化。 */
const form = reactive<Record<string, Record<string, string>>>({})
for (const group of PANEL_FIELD_GROUPS) {
  const fields: Record<string, string> = {}
  for (const field of group.fields) fields[field.key] = ''
  form[group.family] = fields
}

/** Maven 依赖组：组名 → 坐标文本（多行）；落盘在 maven.GROUPS。 */
const mavenGroups = ref<Record<string, string>>({})
/** 配置加载/保存后递增，重挂载依赖组面板以回填外部值。 */
const configVersion = ref(0)

const saved = ref<Md2rEngineConfig>({})
const summary = ref<Md2rConfigSummary>({ loaded: [], issues: [] })

/** 用户动过的机器路径不再被探测回填；清空后保存仍按 null 删除落盘键。 */
const editedHomes = reactive<Record<'MAVEN_HOME' | 'HADOOP_HOME', boolean>>({
  MAVEN_HOME: false,
  HADOOP_HOME: false
})

const configPath = ref('')
const saving = ref(false)
const reloading = ref(false)
const saveOk = ref(false)
const saveError = ref('')
const statusOk = ref('')

interface ConfigSection {
  key: string
  titleKey: string
  notesKey: string
  groups: ConfigFieldGroup[]
}

/** 同 section 的族合进一个分组框（运行环境 = java + python）。 */
const sections = computed<ConfigSection[]>(() => {
  const result: ConfigSection[] = []
  for (const group of PANEL_FIELD_GROUPS) {
    let section = result.find((item) => item.key === group.section)
    if (!section) {
      section = {
        key: group.section,
        titleKey: group.titleKey,
        notesKey: group.notesKey,
        groups: []
      }
      result.push(section)
    }
    section.groups.push(group)
  }
  return result
})

const loadedText = computed(() =>
  summary.value.loaded.map((item) => `${item.family}(${item.count})`).join(' · ')
)

const dirty = computed(() => {
  const fieldsDirty = PANEL_FIELD_GROUPS.some((group) =>
    group.fields.some(
      (field) =>
        (form[group.family]?.[field.key] ?? '') !==
        asString(saved.value[group.family]?.[field.key])
    )
  )
  if (fieldsDirty) return true
  const savedGroups = saved.value.maven?.GROUPS
  const savedMap = savedGroups && typeof savedGroups === 'object' && !Array.isArray(savedGroups)
    ? savedGroups
    : {}
  return JSON.stringify(mavenGroups.value) !== JSON.stringify(savedMap)
})

const issueText = (issue: Md2rConfigIssue): string => {
  if (issue.kind === 'unknownKey') {
    return t('codeExec.status.unknownKey', {
      family: issue.family,
      key: issue.key ?? ''
    })
  }
  const key = issue.kind === 'deprecatedFamily'
    ? 'codeExec.status.deprecatedFamily'
    : 'codeExec.status.unknownFamily'
  return t(key, { family: issue.family, count: issue.count ?? 0 })
}

const asString = (v: unknown): string =>
  v === undefined || v === null ? '' : String(v)

const applyResult = (res: {
  path: string
  saved: Md2rEngineConfig
  detected?: { mavenHome?: string; hadoopHome?: string }
  summary?: Md2rConfigSummary
}): void => {
  configPath.value = res.path
  saved.value = res.saved ?? {}
  summary.value = res.summary ?? { loaded: [], issues: [] }
  for (const group of PANEL_FIELD_GROUPS) {
    for (const field of group.fields) {
      form[group.family][field.key] = asString(
        saved.value[group.family]?.[field.key]
      )
    }
  }
  const groups = saved.value.maven?.GROUPS
  mavenGroups.value = groups && typeof groups === 'object' && !Array.isArray(groups)
    ? Object.fromEntries(Object.entries(groups).map(([k, v]) => [k, asString(v)]))
    : {}
  // 子组件只在挂载时读 props；配置来源变了就换 key 让它重建本地 rows。
  configVersion.value++

  const fillDetected = (
    family: string,
    key: 'MAVEN_HOME' | 'HADOOP_HOME',
    detected?: string
  ): void => {
    const value = String(detected ?? '').trim()
    if (!value || editedHomes[key] || form[family]?.[key]) return
    form[family][key] = value
  }
  fillDetected('maven', 'MAVEN_HOME', res.detected?.mavenHome)
  fillDetected('hadoop', 'HADOOP_HOME', res.detected?.hadoopHome)
}

const load = async (): Promise<void> => {
  const res = await window.mdcode2run.getEngineConfig()
  applyResult(res)
}

const resetStatus = (): void => {
  saveOk.value = false
  saveError.value = ''
  statusOk.value = ''
}

const setField = (family: string, key: string, value: string): void => {
  resetStatus()
  if (family === 'maven' && key === 'MAVEN_HOME') editedHomes.MAVEN_HOME = true
  if (family === 'hadoop' && key === 'HADOOP_HOME') editedHomes.HADOOP_HOME = true
  form[family][key] = value
}

/**
 * 只 diff 面板管理的键：空串写成 null（删键），数值键保持 number 类型，
 * 其余族（secrets / 用户手写的外族）一个字节都不碰。
 */
const buildPatch = (): Md2rEngineConfigPatch => {
  const patch: Md2rEngineConfigPatch = {}
  for (const group of PANEL_FIELD_GROUPS) {
    for (const field of group.fields) {
      const value = form[group.family]?.[field.key] ?? ''
      const original = asString(saved.value[group.family]?.[field.key])
      if (value === original) continue
      let family = patch[group.family]
      if (!family) {
        family = {}
        patch[group.family] = family
      }
      if (value === '') {
        family[field.key] = null
      } else if (field.type === 'number') {
        const number = Number(value)
        family[field.key] = Number.isFinite(number) ? number : value
      } else {
        family[field.key] = value
      }
    }
  }
  // Maven 依赖组：整段对象写入 maven.GROUPS（有差异才写，避免无谓落盘）。
  const savedGroups = saved.value.maven?.GROUPS
  const savedMap = savedGroups && typeof savedGroups === 'object' && !Array.isArray(savedGroups)
    ? savedGroups
    : {}
  if (JSON.stringify(mavenGroups.value) !== JSON.stringify(savedMap)) {
    patch.maven = { ...(patch.maven ?? {}), GROUPS: mavenGroups.value }
  }
  return patch
}

const save = async (): Promise<void> => {
  saving.value = true
  resetStatus()
  try {
    const res = await window.mdcode2run.setEngineConfig(buildPatch())
    if (!res.ok) {
      saveError.value = res.error ?? t('codeExec.saveFailed')
      return
    }
    await load()
    saveOk.value = true
    const keys = summary.value.loaded.reduce((total, item) => total + item.count, 0)
    statusOk.value = t('codeExec.status.saveOkDetail', {
      families: summary.value.loaded.length,
      keys
    })
  } catch {
    saveError.value = t('codeExec.saveFailed')
  } finally {
    saving.value = false
  }
}

/** 黄条上的「删除该段」：整族写 null，用户手写内容由用户自己确认后清掉。 */
const removeFamily = async (family: string): Promise<void> => {
  resetStatus()
  try {
    const res = await window.mdcode2run.setEngineConfig({ [family]: null })
    if (!res.ok) {
      saveError.value = res.error ?? t('codeExec.saveFailed')
      return
    }
    await load()
    saveOk.value = true
  } catch {
    saveError.value = t('codeExec.saveFailed')
  }
}

/** 配置不热更新：显式重建已打开文档的引擎实例，让新值立刻生效。 */
const reload = async (): Promise<void> => {
  reloading.value = true
  resetStatus()
  try {
    const res = await window.mdcode2run.reloadEngineConfig()
    saveOk.value = true
    statusOk.value = res.count > 0
      ? t('codeExec.status.reloaded', { count: res.count })
      : t('codeExec.status.reloadNone')
  } catch {
    saveError.value = t('codeExec.saveFailed')
  } finally {
    reloading.value = false
  }
}

const openConfigFile = (): void => {
  if (configPath.value) window.electron.shell.showItemInFolder(configPath.value)
}

onMounted(async () => {
  try {
    await load()
  } catch {
    saveError.value = t('codeExec.loadFailed')
  }
})
</script>

<style scoped>
/* 与 general / editor 等面板同构：compound 分组 + 单列控件 + 全局斜体 notes。
   只使用主题里真实定义的变量；不设宽度上限，让内容跟随 pref-setting。 */
.pref-codeexec {
  font-size: 14px;
  user-select: none;
  color: var(--editorColor);
}

/* Element Plus 的 link 按钮默认是蓝色，不跟随应用主题。 */
.pref-codeexec :deep(.el-button.is-link) {
  color: var(--themeColor);
}

.pref-codeexec :deep(.el-button.is-link:hover) {
  color: var(--themeColor80);
}

/* 字段多（hive 9 / mysql 6 / shell 5），宽窗口默认两列以减少纵向滚动；
   窗口拖窄到内容区约 520px 时降为单列，避免输入框被压成半截。
   换算：视口 = 内容区 + 侧栏 220 + 左右 padding 40×2 = 820px。 */
.field-list {
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  gap: 0 24px;
}

@media (max-width: 820px) {
  .field-list {
    grid-template-columns: minmax(0, 1fr);
  }
}

.config-warning {
  margin: 20px 0 0;
  padding: 8px 12px;
  border-left: 2px solid var(--themeColor);
  border-radius: 0;
  background: var(--themeColor10);
  font-size: 13px;
  line-height: 1.6;
  color: var(--editorColor80);
}

.warning-row {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
}

.config-status {
  margin-top: 0;
}

.config-block {
  margin: 32px 0 0;
}

.config-path {
  margin-top: 12px;
}

.config-open.el-button {
  vertical-align: baseline;
  font-style: normal;
}

.actions {
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  gap: 12px;
  margin: 32px 0 0;
}

.effective {
  font-size: 12px;
  line-height: 1.5;
}

.status-dirty {
  color: var(--editorColor50);
  font-size: 13px;
}

.save-ok {
  color: var(--themeColor);
  font-size: 13px;
}

/* --deleteColor 在 dark 主题里被设成了蓝色，不能当错误色用；
   沿用项目里 studentQuiz.vue 的 EP 内置 danger 变量。 */
.save-error {
  color: var(--el-color-danger);
  font-size: 13px;
}
</style>
