<template>
  <section class="pref-config-field">
    <div class="field-head">
      <span class="field-label">{{ field.key }}</span>
      <el-button
        v-if="modelValue"
        link
        size="small"
        class="field-clear"
        @click="clear"
      >
        {{ clearLabel }}
      </el-button>
    </div>
    <el-select
      v-if="field.type === 'select'"
      v-model="text"
      class="field-input"
      size="small"
      @change="update"
    >
      <el-option
        v-for="option in field.options"
        :key="option"
        :label="option"
        :value="option"
      />
    </el-select>
    <el-input
      v-else
      v-model="text"
      class="field-input"
      :placeholder="placeholder"
      :show-password="field.type === 'password'"
      size="small"
      clearable
      @input="update"
    />
    <div
      v-if="notes"
      class="notes"
    >
      {{ notes }}
    </div>
  </section>
</template>

<script setup lang="ts">
import { ref, watch } from 'vue'
import type { ConfigField } from '@shared/mdcode2runConfig'

const props = defineProps<{
  field: ConfigField
  modelValue: string
  notes?: string
  placeholder?: string
  clearLabel?: string
}>()

const emit = defineEmits<{
  (event: 'update:modelValue', value: string): void
}>()

const text = ref(props.modelValue)

watch(
  () => props.modelValue,
  (value) => {
    if (value !== text.value) text.value = value
  }
)

const update = (value: string): void => {
  emit('update:modelValue', value)
}

/** 清空 = 显式删除该键（保存时写成 null），不是留一个空串在文件里。 */
const clear = (): void => {
  text.value = ''
  emit('update:modelValue', '')
}
</script>

<style scoped>
.pref-config-field {
  margin: 10px 0;
  min-width: 0;
}

.field-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  margin-bottom: 4px;
}

.field-label {
  font-size: 12px;
  letter-spacing: 0.02em;
  color: var(--secondaryTextColor, #888);
}

.field-clear {
  height: 18px;
  padding: 0;
  font-size: 12px;
}

.field-input {
  width: 100%;
}

.notes {
  margin-top: 4px;
  font-size: 12px;
  color: var(--secondaryTextColor, #888);
  line-height: 1.4;
}
</style>
