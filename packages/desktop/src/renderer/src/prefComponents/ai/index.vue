<template>
  <div class="pref-ai">
    <h4>{{ t('aiPref.title') }}</h4>

    <!-- 站内问答：非秘密配置写偏好，key 走 main 的 keytar。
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
        <bool
          :description="t('aiPref.chatEnabled')"
          :bool="Boolean(preferences.aiProvider.enabled)"
          :on-change="onChatEnabledChange"
        />
        <bool
          :description="t('aiPref.conciseReplies')"
          :notes="t('aiPref.conciseRepliesHint')"
          :bool="preferences.aiConciseReplies !== false"
          :on-change="onConciseRepliesChange"
        />
        <!-- 供给模式（P1）：文枢供给 = 登录即用、服务器送额度；自带 key = 本机直连 -->
        <!-- data-pref-anchor：右栏 wenshu 芯片直达本行（切换供给方式的第一落点）。 -->
        <cur-select
          data-pref-anchor="ai-mode"
          :description="t('aiPref.mode')"
          :value="providerMode"
          :options="modeOptions"
          :notes="providerMode === 'wenshu' ? t('aiPref.modeWenshuHint') : t('aiPref.modeByokHint')"
          :on-change="onModeChange"
        />
        <!-- 文枢纽：只显示额度，无 key 配置 -->
        <section
          v-if="providerMode === 'wenshu'"
          class="pref-text-box-item"
        >
          <div class="description">
            <span>{{ t('aiPref.wenshuQuota') }}:</span>
          </div>
          <div class="notes">
            {{ quotaText }}
            <el-button
              link
              type="primary"
              @click="loadQuota"
            >
              {{ t('aiPref.refreshQuota') }}
            </el-button>
          </div>
        </section>
        <!-- BYOK 轨：baseURL / model / key / 测试连接（仅在自带 key 模式显示） -->
        <template v-if="providerMode === 'byok'">
          <text-box
            :description="t('aiPref.baseURL')"
            :input="preferences.aiProvider.baseURL"
            :on-change="(value: string) => onProviderChange('baseURL', value)"
          />
          <!-- data-pref-anchor：右栏模型芯片直达本行（换模型的第一落点）。 -->
          <text-box
            :description="t('aiPref.model')"
            :input="preferences.aiProvider.model"
            :on-change="(value: string) => onProviderChange('model', value)"
            data-pref-anchor="ai-model"
          />
          <!-- 密钥存系统钥匙串：输入框与保存按钮同一行，沿用 text-box 的行样式 -->
          <section class="pref-text-box-item">
            <div class="description">
              <span>{{ t('aiPref.apiKey') }}:</span>
            </div>
            <div class="pref-ai-inline">
              <el-input
                v-model="apiKeyInput"
                class="input"
                type="password"
                show-password
                :placeholder="t('aiPref.apiKeyPlaceholder')"
              />
              <el-button
                :disabled="!apiKeyInput.trim()"
                @click="onSaveKey"
              >
                {{ t('aiPref.saveKey') }}
              </el-button>
            </div>
            <div class="notes">
              {{ hasKey ? t('aiPref.keyConfigured') : t('aiPref.keyMissing') }}
            </div>
          </section>
          <section class="pref-text-box-item">
            <div class="description">
              <span>{{ t('aiPref.testConnection') }}:</span>
            </div>
            <div class="pref-ai-inline">
              <el-button
                :loading="testing"
                :disabled="!preferences.aiProvider.enabled || !hasKey"
                @click="onTest"
              >
                {{ t('aiPref.testConnection') }}
              </el-button>
              <span
                v-if="testMessage"
                class="notes"
              >{{ testMessage }}</span>
            </div>
            <div
              v-if="!preferences.aiProvider.enabled || !hasKey"
              class="notes"
            >
              {{ t('aiPref.disabledHint') }}
            </div>
          </section>
        </template>
      </template>
    </compound>

    <compound :notes="t('aiPref.defaultHint')">
      <template #head>
        <h6 class="title">
          {{ t('aiPref.defaultAgent') }}
        </h6>
      </template>
      <template #children>
        <cur-select
          :value="effectiveDefaultAgentId"
          :options="agentOptions"
          :notes="fallbackNote"
          :on-change="onDefaultChange"
        />
      </template>
    </compound>

    <compound :notes="t('aiPref.autoSpecHint')">
      <template #head>
        <h6 class="title">
          {{ t('aiPref.autoSpec') }}
        </h6>
      </template>
      <template #children>
        <bool
          :description="t('aiPref.autoSpec')"
          :bool="Boolean(preferences.aiAutoSpec)"
          :on-change="onAutoSpecChange"
        />
      </template>
    </compound>

    <compound :notes="agentListNotes">
      <template #head>
        <h6 class="title">
          {{ t('aiPref.list') }}
        </h6>
      </template>
      <template #children>
        <div
          v-for="agent in visibleAgents"
          :key="agent.id"
          class="pref-ai-card"
        >
          <text-box
            :description="t('aiPref.name')"
            :input="agent.label"
            :on-change="(value: string) => onLabelChange(agent, value)"
          />
          <bool
            :description="t('aiPref.enabled')"
            :bool="agent.enabled"
            :on-change="(value: boolean) => onEnabledChange(agent, value)"
          />
          <section class="pref-text-box-item">
            <div class="description">
              <span>{{ t('aiPref.commandPlaceholder') }}:</span>
            </div>
            <div class="pref-ai-inline">
              <el-input
                :model-value="agent.command || detectionCommand(agent.id)"
                class="input"
                @change="(value: string) => onCommandChange(agent, value)"
              />
              <el-button @click="browseCommand(agent)">
                {{ t('aiPref.browse') }}
              </el-button>
            </div>
            <div
              v-if="statusText(agent.id)"
              class="notes"
            >
              {{ statusText(agent.id) }}
            </div>
          </section>
          <text-box
            :description="t('aiPref.argsPlaceholder', { dir: '{dir}' })"
            :input="agent.args.join(', ')"
            :on-change="(value: string) => onArgsChange(agent, value)"
          />
          <div class="pref-ai-card-foot">
            <el-button
              link
              type="danger"
              @click="removeAgent(agent.id)"
            >
              {{ t('aiPref.remove') }}
            </el-button>
          </div>
        </div>
        <div class="pref-ai-actions">
          <el-button
            v-if="canAddAgent"
            @click="addAgent"
          >
            {{ t('aiPref.add') }}
          </el-button>
          <el-button @click="resetAgents">
            {{ t('aiPref.resetDefault') }}
          </el-button>
        </div>
      </template>
    </compound>
  </div>
</template>

<script setup lang="ts">
import { computed, onMounted, ref } from 'vue'
import { useI18n } from 'vue-i18n'
import { ElMessage } from 'element-plus'
import Compound from '../common/compound/index.vue'
import Bool from '../common/bool/index.vue'
import CurSelect from '../common/select/index.vue'
import TextBox from '../common/textBox/index.vue'
import { usePreferencesStore } from '@/store/preferences'
import {
  DEFAULT_AGENTS, DEFAULT_AI_PROVIDER, VISIBLE_EXTERNAL_AGENT_IDS,
  isExternalAgentVisible,
  type AiQuotaInfo, type ExternalAgent, type ExternalAgentDetection
} from '@shared/types/ai'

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

/** 供给模式（P1）：老配置没 mode 时按 byok，保证既有用户不失效 */
const providerMode = computed<'byok' | 'wenshu'>(() =>
  preferences.aiProvider?.mode === 'wenshu' ? 'wenshu' : 'byok')
const modeOptions = [
  { value: 'wenshu', label: '文枢供给（推荐：登录即用，免配 key）' },
  { value: 'byok', label: '自带 key（本机直连 AI 平台）' }
]
const quota = ref<AiQuotaInfo | null>(null)
const quotaText = computed(() => {
  if (!quota.value) return t('aiPref.quotaUnavailable')
  const p = quota.value.personal
  const base = `${t('aiPref.personalRemaining')}: ${Math.max(0, p.granted - p.used).toLocaleString()}`
  return quota.value.tenant
    ? `${base} · ${t('aiPref.tenantRemaining')}: ${Math.max(0, quota.value.tenant.granted - quota.value.tenant.used).toLocaleString()}`
    : base
})
const loadQuota = async (): Promise<void> => {
  try {
    quota.value = await window.electron.ai.quota()
  } catch {
    quota.value = null
  }
}
const onModeChange = (value: string | number | boolean): void => {
  const mode = value === 'wenshu' ? 'wenshu' : 'byok'
  preferences.aiProvider.mode = mode
  // 切到文枢纽强制开启问答开关：否则用户选了模式却以为没生效
  if (mode === 'wenshu') preferences.aiProvider.enabled = true
  persistProvider()
  if (mode === 'wenshu') loadQuota()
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

/** 探测到的可执行路径：仅作展示，agent.command 留空仍表示自动探测。 */
const detectionCommand = (id: string): string =>
  detectionOf(id)?.command || ''

/**
 * 「Agent 列表」分组说明：限制提示 + 手填说明。
 * {dir} 传给 vue-i18n 作字面量，否则会被当插值变量吞掉（界面只剩「= 工作目录」）。
 */
const agentListNotes = computed(() =>
  `${t('aiPref.dshHint')} ${t('aiPref.listHint', { dir: '{dir}' })}`
)

/** 只暴露白名单 agent；其余配置与探测结果原样保留，随时可恢复。 */
const visibleAgents = computed(() =>
  preferences.externalAgents.filter(a => isExternalAgentVisible(a.id))
)
/** 白名单放开多个 agent 时才需要「添加」按钮；当前只留一个，添加出来也看不到。 */
const canAddAgent = computed(() => VISIBLE_EXTERNAL_AGENT_IDS.length > 1)
/** 存量 defaultAgentId 可能指向被隐藏的 agent：展示时回落到可见项，不改偏好值。 */
const effectiveDefaultAgentId = computed(() =>
  visibleAgents.value.some(a => a.id === preferences.defaultAgentId)
    ? preferences.defaultAgentId
    : (visibleAgents.value[0]?.id ?? '')
)

const fallbackId = computed<string>(() => {
  const current = visibleAgents.value.find(
    a => a.id === effectiveDefaultAgentId.value && a.enabled && isAvailable(a.id)
  )
  if (current) return ''
  const first = visibleAgents.value.find(a => a.enabled && isAvailable(a.id))
  return first?.id || ''
})

/** 探测不到的 agent 在选项里直接标出来，省得选完才发现用不了。 */
const agentOptions = computed(() =>
  visibleAgents.value.map(agent => ({
    label: isAvailable(agent.id)
      ? (agent.label || agent.id)
      : `${agent.label || agent.id} · ${t('aiPref.source.none')}`,
    value: agent.id
  }))
)

const fallbackNote = computed(() =>
  fallbackId.value ? `${t('aiPref.fallback')}: ${fallbackId.value}` : ''
)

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

const onDefaultChange = (value: string | number | boolean): void => {
  preferences.SET_SINGLE_PREFERENCE({ type: 'defaultAgentId', value: String(value) })
}

const onAutoSpecChange = (value: boolean): void => {
  preferences.SET_SINGLE_PREFERENCE({ type: 'aiAutoSpec', value })
}

const onConciseRepliesChange = (value: boolean): void => {
  preferences.SET_SINGLE_PREFERENCE({ type: 'aiConciseReplies', value: Boolean(value) })
}

const onLabelChange = (agent: ExternalAgent, value: string): void => {
  agent.label = value
  persistAgents()
}

const onEnabledChange = (agent: ExternalAgent, value: boolean): void => {
  agent.enabled = Boolean(value)
  persistAgents()
}

const onCommandChange = (agent: ExternalAgent, value: string): void => {
  agent.command = value
  persistAgents()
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

const removeAgent = (id: string): void => {
  const index = preferences.externalAgents.findIndex(a => a.id === id)
  if (index < 0) return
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
  // 老配置补 mode（P1）：没写就按 byok，不覆盖用户已有的 baseURL/model/key
  if (!preferences.aiProvider.mode) {
    preferences.aiProvider.mode = 'byok'
    persistProvider()
  }
  loadQuota()
  window.electron.ai.hasApiKey()
    .then(result => { hasKey.value = Boolean(result.hasKey) })
    .catch(() => { /* 钥匙串不可用时只显示「未配置」，不阻断设置页 */ })
  window.electron.ai.detectAgents()
    .then(list => { detections.value = list })
    .catch(() => { /* 探测失败不阻断设置页 */ })
})
</script>

<style scoped>
/* 与其它设置页同构：分组用 compound，控件用共享的 bool / text-box / select。
   这里只补共享控件没有的两样：输入框与按钮同行、agent 卡片之间的分隔。 */
.pref-ai-inline {
  display: flex;
  align-items: center;
  gap: 8px;

  & .el-input {
    flex: 1;
  }
}

.pref-ai-card {
  padding: 4px 0 12px;
  border-bottom: 1px solid var(--editorColor10);
}

.pref-ai-card:last-of-type {
  border-bottom: none;
}

.pref-ai-card-foot {
  display: flex;
  justify-content: flex-end;
}

.pref-ai-actions {
  display: flex;
  gap: 8px;
  margin-top: 12px;
}
</style>
