<script setup lang="ts">
export interface SettingsSegmentOption {
  label: string
  value: string
}

defineProps<{
  modelValue: string
  options: SettingsSegmentOption[]
  ariaLabel: string
}>()

const emit = defineEmits<{ 'update:modelValue': [value: string] }>()
</script>

<template>
  <div class="settings-segmented" role="radiogroup" :aria-label="ariaLabel">
    <button
      v-for="option in options"
      :key="option.value"
      type="button"
      role="radio"
      class="settings-segment"
      :class="{ active: modelValue === option.value }"
      :aria-checked="modelValue === option.value"
      :title="option.label"
      @click="emit('update:modelValue', option.value)"
    >
      {{ option.label }}
    </button>
  </div>
</template>

<style scoped>
.settings-segmented {
  display: inline-flex;
  align-items: center;
  gap: 3px;
  padding: 3px;
  border-radius: 9px;
  background: color-mix(in srgb, var(--tx-hover) 76%, transparent);
}
.settings-segment {
  min-height: 30px;
  padding: 5px 11px;
  border: 0;
  border-radius: 7px;
  background: transparent;
  color: var(--tx-text-2);
  font: inherit;
  font-size: 12px;
  white-space: nowrap;
  cursor: pointer;
  transition:
    color 140ms ease,
    background 140ms ease,
    box-shadow 140ms ease;
}
.settings-segment:hover:not(.active) {
  color: var(--tx-text);
  background: color-mix(in srgb, var(--tx-text) 6%, transparent);
}
.settings-segment.active {
  background: var(--tx-accent);
  color: var(--tx-on-accent);
  box-shadow: 0 1px 3px color-mix(in srgb, var(--tx-bg) 20%, transparent);
  font-weight: 600;
}
.settings-segment:focus-visible {
  outline: 2px solid var(--tx-accent-hover);
  outline-offset: 1px;
}
</style>
