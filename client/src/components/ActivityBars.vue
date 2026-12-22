<script setup lang="ts">
import { computed, ref } from 'vue'

const props = defineProps<{
  heading: string
  points: { label: string; messages: number }[]
}>()
const peak = computed(() => Math.max(0, ...props.points.map((p) => p.messages)))
const index = ref<number>()
const hover = ref<number>()
const selected = computed(
  () => index.value ?? props.points.findIndex((p) => p.messages === peak.value),
)
const active = computed(() => hover.value ?? selected.value)
const labels = computed(() =>
  props.points.map(
    ({ label, messages }) =>
      label + ' · ' + messages.toLocaleString() + (messages === 1 ? ' message' : ' messages'),
  ),
)

function select(i: number) {
  index.value = i
  hover.value = undefined
}

function move(event: KeyboardEvent) {
  const last = props.points.length - 1
  const next: Record<string, number> = {
    ArrowLeft: selected.value - 1,
    ArrowRight: selected.value + 1,
    Home: 0,
    End: last,
  }
  const position = next[event.key]
  if (typeof position !== 'number') return
  event.preventDefault()
  hover.value = undefined
  const target = Math.max(0, Math.min(last, position))
  const button = event.currentTarget as HTMLButtonElement
  button.parentElement?.querySelectorAll('button')[target]?.focus()
}
</script>
<template>
  <section :aria-label="heading" class="chart">
    <div class="row">
      <h3>{{ heading }}</h3>
      <!-- Dense charts can fit several bars under one fingertip. -->
      <select
        class="control"
        :aria-label="heading"
        :value="active"
        @change="select(($event.target as HTMLSelectElement).selectedIndex)"
      >
        <option v-for="(label, i) in labels" :key="i" :value="i">{{ label }}</option>
      </select>
    </div>
    <div class="bars" @mouseleave="hover = undefined">
      <button
        v-for="(bar, i) in points"
        :key="i"
        type="button"
        :aria-label="labels[i]"
        :aria-pressed="i === selected"
        :tabindex="i === selected ? 0 : -1"
        :class="{ selected: i === active }"
        @focus="select(i)"
        @click="select(i)"
        @mouseenter="hover = i"
        @keydown="move"
      >
        <span
          :class="{ zero: !bar.messages }"
          :style="{ height: (100 * bar.messages) / Math.max(1, peak) + '%' }"
        ></span>
      </button>
    </div>
    <div class="axis small">
      <span>{{ points[0]?.label }}</span>
      <span v-if="points.length > 2">{{ points[Math.floor(points.length / 2)]?.label }}</span>
      <span v-if="points.length > 1">{{ points.at(-1)?.label }}</span>
    </div>
  </section>
</template>

<style scoped>
.chart {
  display: grid;
  gap: 8px;
  min-width: 0;
  font-variant-numeric: tabular-nums;
}
.row,
.axis {
  display: flex;
  flex-wrap: wrap;
  justify-content: space-between;
  gap: 5px;
}
.chart select {
  width: auto;
  max-width: 100%;
  min-height: 34px;
  padding: 5px 8px;
  font-size: 14px;
}
.bars {
  display: flex;
  align-items: stretch;
  height: 104px;
  background: repeating-linear-gradient(to top, var(--line) 0 1px, transparent 1px 25%);
}
.bars button {
  display: flex;
  align-items: flex-end;
  justify-content: center;
  flex: 1;
  min-width: 0;
  padding: 0;
}
.bars span {
  width: 79%;
  max-width: 42px;
  min-height: 3px;
  background: color-mix(in srgb, var(--mint) 58%, var(--panel));
  border-radius: 3px 3px 0 0;
}
.bars .zero {
  background: var(--edge);
}
.bars .selected span,
.bars button:focus-visible span {
  background: var(--mint);
}
.axis {
  font-size: 12px;
}
</style>
