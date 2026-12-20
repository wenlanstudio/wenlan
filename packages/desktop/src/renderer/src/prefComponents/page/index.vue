<template>
  <div class="pref-page">
    <h4>{{ t('preferences.page.title') }}</h4>
    <div class="notes pref-page-lead">
      {{ t('preferences.page.description') }}
    </div>

    <compound :notes="t('preferences.page.overrideNotes')">
      <template #head>
        <h6 class="title">
          {{ t('preferences.page.geometry') }}
        </h6>
      </template>
      <template #children>
        <cur-select
          :description="t('preferences.page.paper')"
          :value="docxPaper"
          :options="paperOptions"
          :on-change="(value) => onChange('docxPaper', value)"
        />
        <text-box
          v-for="field in lengthFields"
          :key="field.key"
          :description="t(field.labelKey)"
          :input="lengthValues[field.key]"
          :notes="t('preferences.page.lengthNotes')"
          :on-change="(value) => onChange(field.key, value)"
        />
        <text-box
          :description="t('preferences.page.headerText')"
          :input="docxHeaderText"
          :notes="t('preferences.page.headerTextNotes')"
          :on-change="(value) => onChange('docxHeaderText', value)"
        />
      </template>
    </compound>

    <compound :notes="t('preferences.page.numberingNotes')">
      <template #head>
        <h6 class="title">
          {{ t('preferences.page.numbering') }}
        </h6>
      </template>
      <template #children>
        <cur-select
          :description="t('preferences.page.abstractPageNumber')"
          :value="docxAbstractPageNumber"
          :options="abstractPageNumberOptions"
          :notes="t('preferences.page.abstractPageNumberNotes')"
          :on-change="(value) => onChange('docxAbstractPageNumber', value)"
        />
        <bool
          :description="t('preferences.page.tocContinue')"
          :bool="docxTocContinueAbstract"
          :notes="t('preferences.page.tocContinueNotes')"
          :on-change="(value) => onChange('docxTocContinueAbstract', value)"
        />
        <bool
          :description="t('preferences.page.alternateHeader')"
          :bool="docxAlternateHeader"
          :notes="t('preferences.page.alternateHeaderNotes')"
          :on-change="(value) => onChange('docxAlternateHeader', value)"
        />
      </template>
    </compound>
  </div>
</template>

<script setup lang="ts">
import { computed } from 'vue'
import { storeToRefs } from 'pinia'
import { useI18n } from 'vue-i18n'
import { usePreferencesStore } from '@/store/preferences'
import type { PreferencesState } from '@/store/preferences'
import Compound from '../common/compound/index.vue'
import CurSelect from '../common/select/index.vue'
import Bool from '../common/bool/index.vue'
import textBox from '../common/textBox/index.vue'
import type { PrefSelectOption } from '../common/types'

const { t } = useI18n()
const preferenceStore = usePreferencesStore()

type LengthKey =
  | 'docxMarginTop'
  | 'docxMarginRight'
  | 'docxMarginBottom'
  | 'docxMarginLeft'
  | 'docxGutter'
  | 'docxHeaderDistance'
  | 'docxFooterDistance'

const lengthFields: Array<{ key: LengthKey; labelKey: string }> = [
  { key: 'docxMarginTop', labelKey: 'preferences.page.marginTop' },
  { key: 'docxMarginRight', labelKey: 'preferences.page.marginRight' },
  { key: 'docxMarginBottom', labelKey: 'preferences.page.marginBottom' },
  { key: 'docxMarginLeft', labelKey: 'preferences.page.marginLeft' },
  { key: 'docxGutter', labelKey: 'preferences.page.gutter' },
  { key: 'docxHeaderDistance', labelKey: 'preferences.page.headerDistance' },
  { key: 'docxFooterDistance', labelKey: 'preferences.page.footerDistance' }
]

const {
  docxPaper,
  docxMarginTop,
  docxMarginRight,
  docxMarginBottom,
  docxMarginLeft,
  docxGutter,
  docxHeaderDistance,
  docxFooterDistance,
  docxHeaderText,
  docxAbstractPageNumber,
  docxTocContinueAbstract,
  docxAlternateHeader
} = storeToRefs(preferenceStore)

// 单一 computed 让模板按 key 取值时保留响应式（storeToRefs 的 ref 在这里解包）。
const lengthValues = computed(() => ({
  docxMarginTop: docxMarginTop.value,
  docxMarginRight: docxMarginRight.value,
  docxMarginBottom: docxMarginBottom.value,
  docxMarginLeft: docxMarginLeft.value,
  docxGutter: docxGutter.value,
  docxHeaderDistance: docxHeaderDistance.value,
  docxFooterDistance: docxFooterDistance.value
}))

const paperOptions = computed<Array<PrefSelectOption<string>>>(() => [
  { value: 'a4', label: t('preferences.page.paperA4') },
  { value: 'letter', label: t('preferences.page.paperLetter') }
])

const abstractPageNumberOptions = computed<Array<PrefSelectOption<string>>>(() => [
  { value: 'none', label: t('preferences.page.abstractNone') },
  { value: 'upperRoman', label: t('preferences.page.abstractUpperRoman') }
])

const onChange = (type: keyof PreferencesState, value: unknown): void => {
  preferenceStore.SET_SINGLE_PREFERENCE({ type, value })
}
</script>

<style scoped>
.pref-page-lead {
  margin-top: -12px;
}
</style>
