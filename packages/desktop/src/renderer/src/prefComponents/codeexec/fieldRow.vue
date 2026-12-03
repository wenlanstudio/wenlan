<template>
  <section class="pref-config-field">
    <div class="field-head">
      <span class="field-label">{{ field.key }}:</span>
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
      popper-class="pref-codeexec-field-dropdown"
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
/* 复用设置页控件的视觉：14px 描述 + 冒号、透明无边框 30px 输入框、全局斜体 notes。 */
.pref-config-field {
  margin: 12px 0;
  min-width: 0;
  font-size: 14px;
  color: var(--editorColor);
  user-select: none;
}

.field-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  min-height: 20px;
  margin-bottom: 6px;
}

.field-label {
  color: var(--editorColor);
}

.field-clear.el-button {
  height: 18px;
  padding: 0;
  font-size: 12px;
  color: var(--themeColor);
}

.field-input {
  width: 100%;
}

/* 与 common/textBox、common/select 同形：透明底 + 1px 细框 + 30px 高，
   只把 EP 默认的写死边框色换成主题变量。 */
.pref-config-field :deep(.el-input__wrapper),
.pref-config-field :deep(.el-select__wrapper) {
  min-height: 30px;
  background: transparent;
  box-shadow: 0 0 0 1px var(--editorColor10) inset;
}

.pref-config-field :deep(.el-input__wrapper.is-focus),
.pref-config-field :deep(.el-select__wrapper.is-focused) {
  box-shadow: 0 0 0 1px var(--themeColor) inset;
}

.pref-config-field :deep(input.el-input__inner) {
  height: 30px;
  line-height: 30px;
  background: transparent;
  border: none;
  color: var(--editorColor);
  font-size: 14px;
}

.pref-config-field :deep(input.el-input__inner::placeholder) {
  color: var(--editorColor30);
}

.pref-config-field :deep(.el-select__placeholder),
.pref-config-field :deep(.el-select__selected-item) {
  color: var(--editorColor);
  font-size: 14px;
}

.pref-config-field :deep(.el-input__icon) {
  color: var(--iconColor);
}
</style>

<style>
/* 下拉层挂在 body 上，scoped 样式够不到；与其他设置页的 select 保持同一套配色。 */
.pref-codeexec-field-dropdown {
  background: var(--floatBgColor);
  border-color: var(--floatBorderColor);
}

.pref-codeexec-field-dropdown li.el-select-dropdown__item {
  height: 30px;
  line-height: 30px;
  color: var(--editorColor);
}

.pref-codeexec-field-dropdown li.el-select-dropdown__item.is-hovering,
.pref-codeexec-field-dropdown li.el-select-dropdown__item:hover {
  background: var(--floatHoverColor);
}

.pref-codeexec-field-dropdown li.el-select-dropdown__item.is-selected {
  color: var(--themeColor);
  background: var(--themeColor10);
}
</style>
