<template>
  <div class="pref-codeexec">
    <h4>{{ t('codeExec.title') }}</h4>

    <!-- 配错无反馈是旧面板最大的坑：未知族 / 未知键 / 废弃段在这里点名。 -->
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

    <div class="config-summary">
      <span class="summary-label">{{ t('codeExec.status.loadedLabel') }}</span>
      <span>{{ loadedText || t('codeExec.status.none') }}</span>
    </div>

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
        <div class="field-grid">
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
              :clear-label="t('codeExec.status.clear')"
              @update:model-value="(value) => setField(group.family, field.key, value)"
            />
          </template>
        </div>
      </template>
    </compound>

    <compound :notes="t('codeExec.detected.notes')">
      <template #head>
        <h6 class="title">
          {{ t('codeExec.detected.title') }}
        </h6>
      </template>
      <template #children>
        <dl class="detected-list">
          <div class="detected-row">
            <dt>{{ t('codeExec.detected.hadoopHome') }}</dt>
            <dd :class="{ unset: !detected.hadoopHome }">
              {{ detected.hadoopHome || t('codeExec.detected.unset') }}
            </dd>
          </div>
          <div class="detected-row">
            <dt>{{ t('codeExec.detected.dotPath') }}</dt>
            <dd :class="{ unset: !detected.dotPath }">
              {{ detected.dotPath || t('codeExec.detected.unset') }}
            </dd>
          </div>
          <div class="detected-row">
            <dt>{{ t('codeExec.detected.plantumlServer') }}</dt>
            <dd>{{ detected.plantumlServer }}</dd>
          </div>
        </dl>
      </template>
    </compound>

    <div class="config-path notes">
      {{ t('codeExec.configPath') }}: {{ configPath }}
      <el-button
        link
        size="small"
        @click="openConfigFile"
      >
        {{ t('codeExec.status.openFile') }}
      </el-button>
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
import {
  PANEL_FIELD_GROUPS,
  type ConfigFieldGroup
} from '@shared/mdcode2runConfig'
import type {
  Md2rConfigIssue,
  Md2rConfigSummary,
  Md2rDetectedEnv,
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

const saved = ref<Md2rEngineConfig>({})
const summary = ref<Md2rConfigSummary>({ loaded: [], issues: [] })
const detected = reactive<Md2rDetectedEnv>({
  hadoopHome: '',
  dotPath: '',
  plantumlServer: ''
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

const dirty = computed(() =>
  PANEL_FIELD_GROUPS.some((group) =>
    group.fields.some(
      (field) =>
        (form[group.family]?.[field.key] ?? '') !==
        asString(saved.value[group.family]?.[field.key])
    )
  )
)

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
  detected?: Md2rDetectedEnv
  summary?: Md2rConfigSummary
}): void => {
  configPath.value = res.path
  saved.value = res.saved ?? {}
  summary.value = res.summary ?? { loaded: [], issues: [] }
  if (res.detected) Object.assign(detected, res.detected)
  for (const group of PANEL_FIELD_GROUPS) {
    for (const field of group.fields) {
      form[group.family][field.key] = asString(
        saved.value[group.family]?.[field.key]
      )
    }
  }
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
.pref-codeexec {
  max-width: 640px;
}

.config-warning {
  margin: 12px 0;
  padding: 8px 12px;
  border-left: 3px solid #e6a23c;
  border-radius: 3px;
  background: rgba(230, 162, 60, 0.1);
  font-size: 13px;
  line-height: 1.6;
}

.warning-row {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
}

.config-summary {
  margin: 12px 0 20px;
  font-size: 13px;
  color: var(--editorColor);
  word-break: break-all;
}

.summary-label {
  margin-right: 8px;
  color: var(--secondaryTextColor, #888);
}

.field-grid {
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  gap: 0 16px;
}

.detected-list {
  margin: 0;
}

.detected-row {
  display: flex;
  gap: 12px;
  padding: 6px 0;
  font-size: 13px;
}

.detected-row dt {
  flex: 0 0 120px;
  color: var(--secondaryTextColor, #888);
}

.detected-row dd {
  margin: 0;
  flex: 1;
  word-break: break-all;
}

.detected-row dd.unset {
  color: var(--secondaryTextColor, #888);
  font-style: italic;
}

.config-path {
  margin: 20px 0 8px;
  word-break: break-all;
}

.actions {
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  gap: 12px;
  margin-top: 16px;
}

.effective {
  margin-top: 8px;
  font-size: 12px;
  line-height: 1.5;
}

.status-dirty,
.save-ok {
  color: var(--successColor, #67c23a);
  font-size: 13px;
}

.status-dirty {
  color: var(--secondaryTextColor, #888);
}

.save-error {
  color: var(--errorColor, #f56c6c);
  font-size: 13px;
}
</style>
