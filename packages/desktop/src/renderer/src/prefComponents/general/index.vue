<template>
  <div class="pref-general">
    <h4>{{ t('preferences.general.title') }}</h4>
    <compound>
      <template #head>
        <h6 class="title">
          {{ t('preferences.general.autoSave.title') }}
        </h6>
      </template>
      <template #children>
        <bool
          :description="t('preferences.general.autoSave.description')"
          :bool="autoSave"
          :on-change="(value) => onSelectChange('autoSave', value)"
        />
        <range
          :description="t('preferences.general.autoSave.delayDescription')"
          :value="autoSaveDelay"
          :min="1000"
          :max="10000"
          unit="ms"
          :step="100"
          :on-change="(value) => onSelectChange('autoSaveDelay', value)"
        />
      </template>
    </compound>

    <compound>
      <template #head>
        <h6 class="title">
          {{ t('preferences.general.telemetryEnabled.title') }}
        </h6>
      </template>
      <template #children>
        <bool
          :description="t('preferences.general.telemetryEnabled.description')"
          :bool="telemetryEnabled"
          :on-change="(value) => onSelectChange('telemetryEnabled', value)"
        />
      </template>
    </compound>

    <compound>
      <template #head>
        <h6 class="title">
          {{ t('preferences.general.window.title') }}
        </h6>
      </template>
      <template #children>
        <cur-select
          v-if="!isMac"
          :description="t('preferences.general.window.titleBarStyle.title')"
          :notes="t('preferences.general.window.requiresRestart')"
          :value="titleBarStyle"
          :options="getTitleBarStyleOptions()"
          :on-change="(value) => onSelectChange('titleBarStyle', value)"
        />
        <bool
          :description="t('preferences.general.window.hideScrollbars')"
          :bool="hideScrollbar"
          :on-change="(value) => onSelectChange('hideScrollbar', value)"
        />
        <cur-select
          :description="t('preferences.general.window.interfaceMode.title')"
          :notes="interfaceModeNotes"
          :value="interfaceMode"
          :options="getInterfaceModeOptions()"
          :on-change="(value) => onSelectChange('interfaceMode', value)"
        />
        <cur-select
          v-if="interfaceMode === 'normal'"
          :description="t('preferences.general.window.menuBar.title')"
          :notes="t('preferences.general.window.menuBar.notes')"
          :value="menuBarAutoHide ? 'autoHide' : 'alwaysShow'"
          :options="getMenuBarBehaviorOptions()"
          :on-change="(value) => onSelectChange('menuBarAutoHide', value === 'autoHide')"
        />
        <bool
          :description="t('preferences.general.window.openFilesInNewWindow')"
          :bool="openFilesInNewWindow"
          :on-change="(value) => onSelectChange('openFilesInNewWindow', value)"
        />
        <bool
          :description="t('preferences.general.window.openFoldersInNewWindow')"
          :bool="openFolderInNewWindow"
          :on-change="(value) => onSelectChange('openFolderInNewWindow', value)"
        />
        <cur-select
          :description="t('preferences.general.window.zoom')"
          :value="zoom"
          :options="zoomOptions"
          :on-change="(value) => onSelectChange('zoom', value)"
        />
      </template>
    </compound>

    <!-- 开发模式是极客视图的子开关：普通视图不展示，也不提供多标签页入口。 -->
    <compound v-if="interfaceMode === 'geek'">
      <template #head>
        <h6 class="title">
          {{ t('preferences.general.devMode.title') }}
        </h6>
      </template>
      <template #children>
        <bool
          :description="t('preferences.general.devMode.description')"
          :bool="devMode"
          :on-change="(value) => onSelectChange('devMode', value)"
        />
      </template>
    </compound>

    <compound>
      <template #head>
        <h6 class="title">
          {{ t('preferences.general.sidebar.title') }}
        </h6>
      </template>
      <template #children>
        <bool
          :description="t('preferences.general.sidebar.wrapTextInToc')"
          :bool="wordWrapInToc"
          :on-change="(value) => onSelectChange('wordWrapInToc', value)"
        />
        <bool
          :description="t('preferences.general.sidebar.autoReveal')"
          :bool="autoRevealInSidebar"
          :on-change="(value) => onSelectChange('autoRevealInSidebar', value)"
        />

        <text-box
          :description="t('preferences.general.sidebar.excludePatterns')"
          :notes="t('preferences.general.sidebar.excludePatternsNotes')"
          :input="projectPaths.join(',')"
          :on-change="(value) => onSelectChange('treePathExcludePatterns', value.split(','))"
          more="https://github.com/isaacs/minimatch"
        />

        <cur-select
          :description="t('preferences.general.sidebar.fileSortBy.title')"
          :value="fileSortBy"
          :options="getFileSortByOptions()"
          :on-change="(value) => onSelectChange('fileSortBy', value)"
        />
        <cur-select
          :description="t('preferences.general.sidebar.fileSortOrder.title')"
          :value="fileSortOrder"
          :options="getFileSortOrderOptions(String(fileSortBy))"
          :on-change="(value) => onSelectChange('fileSortOrder', value)"
        />
      </template>
    </compound>

    <compound>
      <template #head>
        <h6 class="title">
          {{ t('preferences.general.startup.title') }}
        </h6>
      </template>
      <template #children>
        <h6>{{ t('preferences.general.startup.layoutOptions') }}</h6>
        <section>
          <el-radio-group
            v-model="restoreLayoutState"
            class="startup-action-ctrl"
          >
            <el-radio :label="true">
              {{ t('preferences.general.startup.restorePreviousState') }}
            </el-radio>
            <el-radio :label="false">
              {{ t('preferences.general.startup.openBlankState') }}
            </el-radio>
          </el-radio-group>
        </section>
        <h6>{{ t('preferences.general.startup.startupFilesFolders') }}</h6>
        <section>
          <el-radio-group
            v-model="startUpAction"
            class="startup-action-ctrl"
          >
            <!--
              Hide "lastState" for now (#2064).
            <el-radio class="ag-underdevelop" label="lastState">Restore last editor session</el-radio>
            -->
            <el-radio label="restoreAll">
              {{ t('preferences.general.startup.restoreAll') }}
            </el-radio>
            <el-radio label="openLastFolder">
              {{ t('preferences.general.startup.openLastFolder') }}
            </el-radio>
            <div>
              <el-radio label="folder">
                {{ t('preferences.general.startup.openDefaultDirectory')
                }}<span>: {{ defaultDirectoryToOpen }}</span>
              </el-radio>
              <el-button
                size="small"
                @click="selectDefaultDirectoryToOpen"
              >
                {{ t('preferences.general.startup.selectFolder') }}
              </el-button>
            </div>
            <div>
              <el-radio label="blank">
                {{ t('preferences.general.startup.openBlankPage') }}
              </el-radio>
            </div>
          </el-radio-group>
        </section>
      </template>
    </compound>

    <!-- Beside `<bool>` rather than on `compound`'s `notes` prop: the status needs its own
         markup for the button, and outside the switch it stays readable while it is greyed. -->
    <compound>
      <template #head>
        <h6 class="title">
          {{ t('preferences.general.pandoc.title') }}
        </h6>
      </template>
      <template #children>
        <bool
          :description="t('preferences.general.pandoc.description')"
          :detailed-description="t('preferences.general.pandoc.detailedDescription')"
          :bool="showPandocConvert"
          :disable="pandocDisabled"
          :on-change="(value) => onSelectChange('showPandocConvert', value)"
        />
        <div class="notes">
          {{ pandocStatus }}
          <el-button
            class="pandoc-recheck"
            size="small"
            :loading="isProbing"
            @click="probePandoc"
          >
            {{ t('preferences.general.pandoc.recheck') }}
          </el-button>
        </div>

        <!-- crossref 路径跟 pandoc 放一块：论文图表编号要两者版本匹配才工作。 -->
        <text-box
          :description="t('preferences.general.crossref.path')"
          :notes="t('preferences.general.crossref.pathNotes')"
          :input="crossrefPath"
          :emit-time="0"
          :on-change="(value) => onSelectChange('crossrefPath', value)"
        />
        <div class="notes">
          {{ crossrefStatusText }}
          <el-button
            class="pandoc-recheck"
            size="small"
            :loading="isCheckingCrossref"
            @click="probeCrossref"
          >
            {{ t('preferences.general.crossref.recheck') }}
          </el-button>
        </div>
        <div
          v-if="crossrefGuide"
          class="notes crossref-guide"
        >
          {{ crossrefGuide }}
        </div>
      </template>
    </compound>

    <compound>
      <template #head>
        <h6 class="title">
          {{ t('preferences.general.misc.title') }}
        </h6>
      </template>
      <template #children>
        <cur-select
          :description="t('preferences.general.misc.language.title')"
          :value="language"
          :options="getLanguageOptions()"
          :on-change="(value) => onSelectChange('language', value)"
        />
      </template>
    </compound>
  </div>
</template>

<script setup lang="ts">
import { computed, onMounted, ref } from 'vue'
import { storeToRefs } from 'pinia'
import { useI18n } from 'vue-i18n'
import { usePreferencesStore } from '@/store/preferences'
import type { PreferencesState } from '@/store/preferences'
import Compound from '../common/compound/index.vue'
import Range from '../common/range/index.vue'
import CurSelect from '../common/select/index.vue'
import Bool from '../common/bool/index.vue'
import textBox from '../common/textBox/index.vue'
import { pandocSwitchState } from './pandoc'
import { crossrefStatus } from './crossref'
import type { PandocCommandInfo } from '@shared/types/pandoc'
import type { CrossrefCheckInfo } from '@shared/types/crossref'
import { isMac } from '@/util'

import {
  getTitleBarStyleOptions,
  getInterfaceModeOptions,
  getMenuBarBehaviorOptions,
  zoomOptions,
  getFileSortByOptions,
  getFileSortOrderOptions,
  getLanguageOptions
} from './config'

const { t } = useI18n()
const preferenceStore = usePreferencesStore()

const {
  autoSave,
  telemetryEnabled,
  autoSaveDelay,
  titleBarStyle,
  defaultDirectoryToOpen,
  openFilesInNewWindow,
  openFolderInNewWindow,
  treePathExcludePatterns: projectPaths,
  zoom,
  hideScrollbar,
  interfaceMode,
  menuBarAutoHide,
  devMode,
  wordWrapInToc,
  fileSortBy,
  fileSortOrder,
  language,
  autoRevealInSidebar,
  showPandocConvert,
  crossrefPath
} = storeToRefs(preferenceStore)

// 极客模式把菜单栏收起来了：入口提示就挂在「界面模式」这一项下面，
// 用户刚做完选择时正好看到（Alt / 右键「文」唤出，Ctrl+Shift+P 命令面板）。
const interfaceModeNotes = computed<string>(() => {
  const notes = t('preferences.general.window.interfaceMode.notes')
  return interfaceMode.value === 'geek'
    ? `${notes} ${t('preferences.general.window.interfaceMode.geekMenuHint')}`
    : notes
})

const pandocProbe = ref<PandocCommandInfo | null>(null)
const isProbing = ref(false)

const pandocSwitch = computed(() => pandocSwitchState(pandocProbe.value, showPandocConvert.value))

const pandocStatus = computed<string>(() => {
  const { note, path } = pandocSwitch.value
  if (!note) return ''
  return path ? t(note, { path }) : t(note)
})

const pandocDisabled = computed<boolean>(() => pandocSwitch.value.disabled)

const probePandoc = async (): Promise<void> => {
  isProbing.value = true
  try {
    pandocProbe.value = await window.electron.ipcRenderer.invoke('mt::pandoc::command')
  } catch {
    // Main answers `{ command: null }` when its own lookup fails; a broken channel reads the same.
    pandocProbe.value = { command: null }
  } finally {
    isProbing.value = false
  }
}

const crossrefProbe = ref<CrossrefCheckInfo | null>(null)
const isCheckingCrossref = ref(false)

const probeCrossref = async (): Promise<void> => {
  isCheckingCrossref.value = true
  try {
    // 传当前输入框的值：还没落盘的新路径也要能测，不必先关设置窗。
    crossrefProbe.value = await window.electron.ipcRenderer.invoke(
      'mt::crossref::check',
      crossrefPath.value.trim()
    )
  } catch {
    crossrefProbe.value = null
  } finally {
    isCheckingCrossref.value = false
  }
}

const crossrefState = computed(() => crossrefStatus(crossrefProbe.value))
const crossrefStatusText = computed<string>(() => {
  const { note, params } = crossrefState.value
  return note ? t(note, params) : ''
})
const crossrefGuide = computed<string>(() => crossrefProbe.value?.guide ?? '')

onMounted(async () => {
  await Promise.all([probePandoc(), probeCrossref()])
})

const startUpAction = computed<string>({
  get: () => preferenceStore.startUpAction,
  set: (value: string) => {
    const type = 'startUpAction'
    preferenceStore.SET_SINGLE_PREFERENCE({ type, value })
  }
})

const restoreLayoutState = computed<boolean>({
  get: () => preferenceStore.restoreLayoutState,
  set: (value: boolean) => {
    const type = 'restoreLayoutState'
    preferenceStore.SET_SINGLE_PREFERENCE({ type, value })
  }
})

const onSelectChange = (type: keyof PreferencesState, value: unknown): void => {
  preferenceStore.SET_SINGLE_PREFERENCE({ type, value })
}

const selectDefaultDirectoryToOpen = (): void => {
  preferenceStore.SELECT_DEFAULT_DIRECTORY_TO_OPEN()
}
</script>

<style scoped>
.pref-general .startup-action-ctrl div {
  display: flex;
  align-items: center;
}
.pref-general .startup-action-ctrl {
  font-size: 14px;
  user-select: none;
  color: var(--editorColor);
  display: flex;
  flex-direction: column;
  align-items: flex-start;
}

.pref-general .startup-action-ctrl .el-button--small {
  margin-left: 10px;
}

.pref-general .startup-action-ctrl label {
  margin: 5px 0;
}

/* 说明文本已统一为正体；这里显式 normal 作防御，避免按钮被外层样式带斜。 */
.pref-general .pandoc-recheck {
  margin-left: 8px;
  font-style: normal;
}

/* 安装指引是 4 行文本，按行显示而不是挤成一行。 */
.pref-general .crossref-guide {
  white-space: pre-line;
  line-height: 1.5;
}
</style>
