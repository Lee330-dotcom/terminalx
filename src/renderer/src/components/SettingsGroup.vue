<script setup lang="ts">
withDefaults(
  defineProps<{
    title?: string
    description?: string
    flush?: boolean
  }>(),
  { flush: false }
)
</script>

<template>
  <section class="settings-group" :class="{ flush }">
    <header v-if="title || description" class="settings-group-heading">
      <div class="settings-group-heading-copy">
        <h3 v-if="title">{{ title }}</h3>
        <p v-if="description">{{ description }}</p>
      </div>
      <slot name="actions" />
    </header>
    <div class="settings-group-panel">
      <slot />
    </div>
  </section>
</template>

<style scoped>
.settings-group {
  min-width: 0;
}
.settings-group-heading {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
  margin: 0 0 8px;
}
.settings-group-heading h3 {
  color: var(--tx-text-2);
  font-size: 13px;
  font-weight: 600;
}
.settings-group-heading p {
  margin-top: 3px;
  color: var(--tx-text-3);
  font-size: 11px;
  line-height: 1.5;
}
.settings-group-panel {
  overflow: hidden;
  border: 1px solid color-mix(in srgb, var(--tx-border) 78%, transparent);
  border-radius: 11px;
  background: color-mix(in srgb, var(--tx-fill) 74%, transparent);
  padding: 0 14px;
}
.settings-group-panel :slotted(.setting-row) {
  min-height: 58px;
  padding: 11px 0;
}
.settings-group-panel :slotted(.setting-row + .setting-row) {
  border-top: 1px solid color-mix(in srgb, var(--tx-border) 72%, transparent);
}
.settings-group-panel :slotted(.card-title) {
  display: block;
  padding: 12px 0 5px;
  margin-bottom: 0;
}
.settings-group-panel :slotted(.setting-desc) {
  padding-bottom: 8px;
}
.settings-group-panel :slotted(.card-title-row) {
  padding-top: 12px;
}
.settings-group-panel :slotted(.token-row) {
  padding: 10px 0;
}
.settings-group-panel :slotted(.diagnose-head) {
  padding-top: 12px;
}
.settings-group-panel :slotted(.diagnose-summary),
.settings-group-panel :slotted(.diagnose-grid),
.settings-group-panel :slotted(.diagnose-line),
.settings-group-panel :slotted(.diagnose-probes),
.settings-group-panel :slotted(.diagnose-note) {
  margin-right: 0;
  margin-left: 0;
}
.settings-group.flush .settings-group-panel {
  padding: 0;
}
</style>
