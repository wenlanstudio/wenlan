<template>
  <div class="pref-ai">
    <h4>{{ t('aiPref.title') }}</h4>

    <!-- 站内问答（§4.5 v0.5）：非秘密配置写偏好，key 走 main 的 keytar。
         data-pref-anchor：站内问答的 ⚙ 直达本条目（设置页锚点机制）。 -->
    <compound
      :notes="t('aiPref.chatHint')"
      data-pref-anchor="ai-chat"
    >
      <template #head>
        <h6 class="title">
          {{ t('aiPref.chatTitle') }}
        </h6>
      </template>
      <template #children>
        <div class="pref-ai-row">
          <span class="pref-ai-label">{{ t('aiPref.chatEnabled') }}</span>
          <el-switch
            :model-value="Boolean(preferences.aiProvider.enabled)"
            size="small"
            @change="onChatEnabledChange"
          />
        </div>
        <div class="pref-ai-row">
          <el-input
            :model-value="preferences.aiProvider.baseURL"
            size="small"
            :placeholder="t('aiPref.baseURL')"
            @change="(v: string) => onProviderChange('baseURL', v)"
          />
        </div>
        <!-- data-pref-anchor：右栏模型芯片直达本行（换模型的第一落点）。 -->
        <div
          class="pref-ai-row"
          data-pref-anchor="ai-model"
        >
          <el-input
            :model-value="preferences.aiProvider.model"
            size="small"
            :placeholder="t('aiPref.model')"
            @change="(v: string) => onProviderChange('model', v)"
          />
        </div>
        <div class="pref-ai-row">
          <el-input
            v-model="apiKeyInput"
            size="small"
            type="password"
            show-password
            :placeholder="t('aiPref.apiKeyPlaceholder')"
          />
          <el-button
            size="small"
            :disabled="!apiKeyInput.trim()"
            @click="onSaveKey"
          >
            {{ t('aiPref.saveKey') }}
          </el-button>
        </div>
        <div class="pref-ai-row">
          <span class="pref-ai-dim">{{ hasKey ? t('aiPref.keyConfigured') : t('aiPref.keyMissing') }}</span>
          <el-button
            size="small"
            :loading="testing"
            :disabled="!preferences.aiProvider.enabled || !hasKey"
            @click="onTest"
          >
            {{ t('aiPref.testConnection') }}
          </el-button>
        </div>
        <p
          v-if="testMessage"
          class="pref-ai-hint"
        >
          {{ testMessage }}
        </p>
      </template>
    </compound>

    <compound :notes="t('aiPref.defaultHint')">
      <template #head>
        <h6 class="title">
          {{ t('aiPref.defaultAgent') }}
        </h6>
      </template>
      <template #children>
        <div class="pref-ai-row">
          <el-select
            :model-value="preferences.defaultAgentId"
            size="small"
            @change="onDefaultChange"
          >
            <el-option
              v-for="agent in preferences.externalAgents"
              :key="agent.id"
              :label="agent.label || agent.id"
              :value="agent.id"
            >
              <span>{{ agent.label || agent.id }}</span>
              <span
                v-if="!isAvailable(agent.id)"
                class="pref-ai-dim"
              >
                · {{ t('aiPref.source.none') }}
              </span>
            </el-option>
          </el-select>
          <span
            v-if="fallbackId"
            class="pref-ai-dim"
          >
            {{ t('aiPref.fallback') }}: {{ fallbackId }}
          </span>
        </div>
      </template>
    </compound>

    <compound :notes="t('aiPref.autoSpecHint')">
      <!-- 开关与标题同行、右端对齐（原在 children 行左侧，观感不平衡）。 -->
      <template #head>
        <div class="pref-ai-head-row">
          <h6 class="title">
            {{ t('aiPref.autoSpec') }}
          </h6>
          <el-switch
            :model-value="Boolean(preferences.aiAutoSpec)"
            size="small"
            @change="onAutoSpecChange"
          />
        </div>
      </template>
    </compound>

    <compound :notes="t('aiPref.listHint')">
      <template #head>
        <h6 class="title">
          {{ t('aiPref.list') }}
        </h6>
      </template>
      <template #children>
        <div
          v-for="(agent, index) in preferences.externalAgents"
          :key="agent.id"
          class="pref-ai-card"
        >
          <div class="pref-ai-card-head">
            <span class="pref-ai-index">{{ index + 1 }}</span>
            <el-input
              v-model="agent.label"
              size="small"
              :placeholder="t('aiPref.name')"
              @change="persistAgents"
            />
            <el-switch
              v-model="agent.enabled"
              size="small"
              :active-text="t('aiPref.enabled')"
              @change="persistAgents"
            />
            <el-button
              link
              size="small"
              type="danger"
              :title="t('aiPref.remove')"
              @click="removeAgent(index)"
            >
              ✕
            </el-button>
          </div>
          <div class="pref-ai-row">
            <el-input
              v-model="agent.command"
              size="small"
              :placeholder="t('aiPref.commandPlaceholder')"
              @change="persistAgents"
            />
            <el-button
              size="small"
              @click="browseCommand(agent)"
            >
              {{ t('aiPref.browse') }}
            </el-button>
          </div>
          <div class="pref-ai-row">
            <el-input
              :model-value="agent.args.join(', ')"
              size="small"
              :placeholder="t('aiPref.argsPlaceholder')"
              @change="(value: string) => onArgsChange(agent, value)"
            />
            <span class="pref-ai-status">{{ statusText(agent.id) }}</span>
          </div>
        </div>
        <el-button
          size="small"
          @click="addAgent"
        >
          {{ t('aiPref.add') }}
        </el-button>
        <el-button
          size="small"
          @click="resetAgents"
        >
          {{ t('aiPref.resetDefault') }}
        </el-button>
      </template>
    </compound>

    <p class="pref-ai-hint">
      {{ t('aiPref.dshHint') }}
    </p>
  </div>
</template>

<script setup lang="ts">
import { computed, onMounted, ref } from 'vue'
import { useI18n } from 'vue-i18n'
import { ElMessage } from 'element-plus'
import Compound from '../common/compound/index.vue'
import { usePreferencesStore } from '@/store/preferences'
import { DEFAULT_AGENTS, DEFAULT_AI_PROVIDER, type ExternalAgent, type ExternalAgentDetection } from '@shared/types/ai'

const { t } = useI18n()
const preferences = usePreferencesStore()
const detections = ref<ExternalAgentDetection[]>([])
const apiKeyInput = ref('')
const hasKey = ref(false)
const testing = ref(false)
const testMessage = ref('')

const persistProvider = (): void => {
  preferences.SET_SINGLE_PREFERENCE({ type: 'aiProvider', value: { ...preferences.aiProvider } })
}

const onChatEnabledChange = (value: boolean): void => {
  preferences.aiProvider.enabled = Boolean(value)
  persistProvider()
}

const onProviderChange = (field: 'baseURL' | 'model', value: string): void => {
  preferences.aiProvider[field] = String(value || '').trim()
  if (field === 'baseURL' && !preferences.aiProvider.baseURL) {
    preferences.aiProvider.baseURL = DEFAULT_AI_PROVIDER.baseURL
  }
  if (field === 'model' && !preferences.aiProvider.model) {
    preferences.aiProvider.model = DEFAULT_AI_PROVIDER.model
  }
  persistProvider()
}

const onSaveKey = async (): Promise<void> => {
  const key = apiKeyInput.value.trim()
  if (!key) return
  const result = await window.electron.ai.setApiKey(key)
  if (result.ok) {
    hasKey.value = true
    apiKeyInput.value = ''
    ElMessage.success(t('aiPref.keySaved'))
  } else {
    ElMessage.warning(result.message || t('aiPref.keySaveFailed'))
  }
}

const onTest = async (): Promise<void> => {
  testing.value = true
  testMessage.value = ''
  try {
    const result = await window.electron.ai.testProvider()
    testMessage.value = result.ok ? t('aiPref.testOk') : (result.message || t('aiPref.testFail'))
  } catch (err) {
    testMessage.value = String(err instanceof Error ? err.message : err)
  } finally {
    testing.value = false
  }
}

const detectionOf = (id: string): ExternalAgentDetection | undefined =>
  detections.value.find(d => d.id === id)

const isAvailable = (id: string): boolean =>
  Boolean(detectionOf(id)?.available)

const fallbackId = computed<string>(() => {
  const current = preferences.externalAgents.find(
    a => a.id === preferences.defaultAgentId && a.enabled && isAvailable(a.id)
  )
  if (current) return ''
  const first = preferences.externalAgents.find(a => a.enabled && isAvailable(a.id))
  return first?.id || ''
})

const statusText = (id: string): string => {
  const detection = detectionOf(id)
  if (!detection) return ''
  return `${t('aiPref.status')}: ${t(`aiPref.source.${detection.source}`)}`
}

const persistAgents = (): void => {
  preferences.SET_SINGLE_PREFERENCE({
    type: 'externalAgents',
    value: preferences.externalAgents.map(a => ({ ...a, args: [...a.args] }))
  })
}

const onDefaultChange = (id: string): void => {
  preferences.SET_SINGLE_PREFERENCE({ type: 'defaultAgentId', value: id })
}

const onAutoSpecChange = (value: boolean): void => {
  preferences.SET_SINGLE_PREFERENCE({ type: 'aiAutoSpec', value })
}

const onArgsChange = (agent: ExternalAgent, value: string): void => {
  agent.args = value.split(',').map(s => s.trim()).filter(Boolean)
  persistAgents()
}

const browseCommand = async(agent: ExternalAgent): Promise<void> => {
  const picked = await window.electron.dialog.showOpen({
    title: t('aiPref.browseTitle'),
    filters: [
      { name: t('aiPref.executableFilter'), extensions: ['exe', 'app', 'sh', 'cmd'] },
      { name: t('aiPref.allFilesFilter'), extensions: ['*'] }
    ]
  })
  if (!picked) return
  agent.command = picked
  persistAgents()
}

const addAgent = (): void => {
  preferences.externalAgents.push({
    id: `custom-${Date.now()}`,
    label: t('aiPref.newAgent'),
    command: '',
    args: ['{dir}'],
    enabled: true
  })
  persistAgents()
}

const removeAgent = (index: number): void => {
  preferences.externalAgents.splice(index, 1)
  persistAgents()
}

const resetAgents = (): void => {
  preferences.SET_SINGLE_PREFERENCE({
    type: 'externalAgents',
    value: DEFAULT_AGENTS.map(a => ({ ...a, args: [...a.args] }))
  })
  preferences.SET_SINGLE_PREFERENCE({ type: 'defaultAgentId', value: DEFAULT_AGENTS[0].id })
}

onMounted(() => {
  // 老配置的 externalAgents 可能是空数组（schema 曾默认 []），回填默认项，
  // 否则列表/状态徽标都没地方显示，看起来像「一个都探测不到」。
  if (preferences.externalAgents.length === 0) resetAgents()
  if (!preferences.aiProvider) preferences.aiProvider = { ...DEFAULT_AI_PROVIDER }
  window.electron.ai.hasApiKey()
    .then(result => { hasKey.value = Boolean(result.hasKey) })
    .catch(() => { /* 钥匙串不可用时只显示「未配置」，不阻断设置页 */ })
  window.electron.ai.detectAgents()
    .then(list => { detections.value = list })
    .catch(() => { /* 探测失败不阻断设置页 */ })
})
</script>

<style scoped>
/* 自动生成 AI 规范：标题在左、开关在右同一行（原开关在 children 行左侧，
   与标题错开、显得空）。把 h6.title 原本的 padding-bottom 挪到行容器，
   免得 flex 居中时开关比标题文字低几像素，notes 的上方间距保持不变。 */
.pref-ai-head-row {
  display: flex;
  align-items: center;
  justify-content: space-between;
  padding-bottom: 6px;
}

.pref-ai-head-row .title {
  padding-bottom: 0;
}

.pref-ai-card {
  padding: 10px 0;
  border-bottom: 1px solid var(--el-border-color-lighter);
}

.pref-ai-card-head,
.pref-ai-row {
  display: flex;
  align-items: center;
  gap: 8px;
  margin-bottom: 6px;
}

.pref-ai-card-head .el-input {
  flex: 1;
}

.pref-ai-row .el-input {
  flex: 1;
}

.pref-ai-index {
  width: 18px;
  color: var(--editorColor50);
  font-size: 12px;
}

.pref-ai-label {
  min-width: 88px;
  color: var(--editorColor);
  font-size: 12px;
}

.pref-ai-dim,
.pref-ai-status,
.pref-ai-hint {
  color: var(--editorColor50);
  font-size: 12px;
}

.pref-ai-status {
  white-space: nowrap;
}

.pref-ai-hint {
  margin-top: 16px;
  line-height: 1.5;
}
</style>
