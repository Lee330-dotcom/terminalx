<script setup lang="ts">
import { computed } from 'vue'

const props = withDefaults(
  defineProps<{
    /** 每条序列一组数值，最新在末尾 */
    series: number[][]
    /** 固定 Y 轴上限（如 100%）；不传则按窗口内峰值自适应 */
    max?: number | null
    height?: number
    colors?: string[]
  }>(),
  { max: null, height: 56, colors: () => [] }
)

const PAD = 3

const palette = computed(() => (props.colors.length ? props.colors : ['var(--tx-accent)']))

const scaleMax = computed(() => {
  if (props.max != null && props.max > 0) return props.max
  let peak = 0
  for (const s of props.series) {
    for (const v of s) peak = Math.max(peak, v)
  }
  if (peak <= 0) return 1
  const exp = Math.floor(Math.log10(peak))
  const base = Math.pow(10, exp)
  const norm = peak / base
  const step = norm <= 1 ? 1 : norm <= 2 ? 2 : norm <= 5 ? 5 : 10
  return step * base
})

const innerHeight = computed(() => Math.max(1, props.height - PAD * 2))
const midY = computed(() => PAD + innerHeight.value / 2)

function y(value: number): number {
  const ratio = Math.min(1, Math.max(0, value / scaleMax.value))
  return PAD + (1 - ratio) * innerHeight.value
}

function pointsOf(values: number[]): string {
  if (!values.length) return ''
  if (values.length === 1) return `0,${y(values[0])} 100,${y(values[0])}`
  return values
    .map((v, i) => `${((i / (values.length - 1)) * 100).toFixed(2)},${y(v).toFixed(2)}`)
    .join(' ')
}
</script>

<template>
  <svg
    class="metrics-chart"
    :viewBox="`0 0 100 ${props.height}`"
    preserveAspectRatio="none"
    :style="{ height: `${props.height}px` }"
    aria-hidden="true"
  >
    <line x1="0" :y1="midY" x2="100" :y2="midY" class="chart-grid" />
    <polyline
      v-for="(values, index) in props.series"
      :key="index"
      :points="pointsOf(values)"
      fill="none"
      :stroke="palette[index % palette.length]"
      stroke-width="1.5"
      stroke-linejoin="round"
      stroke-linecap="round"
      vector-effect="non-scaling-stroke"
    />
  </svg>
</template>

<style scoped>
.metrics-chart {
  display: block;
  width: 100%;
}

.chart-grid {
  stroke: var(--tx-border);
  stroke-width: 1;
  vector-effect: non-scaling-stroke;
  stroke-dasharray: 3 4;
}
</style>
