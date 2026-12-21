<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref } from 'vue'
import { paneRanges } from '../layout.ts'

const props = defineProps<{ pane: keyof typeof paneRanges; split?: boolean }>()
const size = defineModel<number>()
const handle = ref<HTMLElement>()
const labels = {
  sidebar: 'Sidebar width',
  members: 'Member list width',
  split: 'Watching pane width',
}
const direction = props.pane === 'sidebar' ? 1 : -1
const [minimum, limit] = paneRanges[props.pane]
const available = ref(0)
// Mirror the split grid's minimum tracks when moving the divider.
const min = computed(() =>
  available.value ? Math.max(minimum, Math.ceil((300 * 100) / available.value)) : minimum,
)
const viewport = ref(window.innerWidth)
const max = computed(() => {
  if (available.value) return Math.min(limit, Math.floor(100 - (380 * 100) / available.value))
  if (props.pane === 'split') return limit
  const fraction = props.pane === 'members' ? 0.25 : props.split ? 0.22 : 0.32
  return Math.min(limit, Math.floor(viewport.value * fraction))
})

const pixels = ref(0)
const current = computed(() =>
  props.pane === 'split'
    ? Math.max(min.value, Math.min(max.value, size.value ?? 50))
    : Math.round(pixels.value),
)
let drag: { pointer: number; origin: number; initial: number; scale: number } | undefined
let observer: ResizeObserver | undefined
function measure() {
  viewport.value = window.innerWidth
  const parent = handle.value?.parentElement
  pixels.value = parent?.getBoundingClientRect().width ?? minimum
  if (props.pane === 'split' && parent?.previousElementSibling)
    available.value = pixels.value + parent.previousElementSibling.getBoundingClientRect().width
}
onMounted(() => {
  measure()
  observer = new ResizeObserver(measure)
  const parent = handle.value!.parentElement!
  observer.observe(parent)
  if (props.pane === 'split' && parent.previousElementSibling)
    observer.observe(parent.previousElementSibling)
  window.addEventListener('resize', measure)
})
onBeforeUnmount(() => {
  observer?.disconnect()
  window.removeEventListener('resize', measure)
})

function set(value: number) {
  size.value = Math.round(Math.max(min.value, Math.min(max.value, value)))
}
function begin(event: PointerEvent) {
  if (!event.isPrimary || event.button !== 0 || !handle.value) return
  measure()
  handle.value.setPointerCapture(event.pointerId)
  drag = {
    pointer: event.pointerId,
    origin: event.clientX,
    initial: current.value,
    scale: props.pane === 'split' ? current.value / Math.max(1, pixels.value) : 1,
  }
}
function move(event: PointerEvent) {
  if (drag && event.pointerId === drag.pointer)
    set(drag.initial + (event.clientX - drag.origin) * direction * drag.scale)
}
function keydown(event: KeyboardEvent) {
  if (event.altKey || event.ctrlKey || event.metaKey || event.isComposing) return
  measure()
  const step = (props.pane === 'split' ? 1 : 10) * direction
  if (event.key === 'ArrowLeft') set(current.value - step)
  else if (event.key === 'ArrowRight') set(current.value + step)
  else if (event.key === 'Home') set(min.value)
  else if (event.key === 'End') set(max.value)
  else if (event.key === 'Enter') size.value = undefined
  else return
  event.preventDefault()
}
</script>

<template>
  <div
    ref="handle"
    role="separator"
    tabindex="0"
    class="resize"
    :class="{ right: pane === 'sidebar' }"
    title="Drag or use the arrow keys to resize. Double-click or press Enter to reset."
    aria-orientation="vertical"
    :aria-label="labels[pane]"
    :aria-controls="'pane-' + pane"
    :aria-valuemin="min"
    :aria-valuemax="max"
    :aria-valuenow="current"
    :aria-valuetext="current + (pane === 'split' ? '%' : ' pixels')"
    @keydown="keydown"
    @pointerdown="begin"
    @pointermove="move"
    @lostpointercapture="drag = undefined"
    @dblclick="size = undefined"
  ></div>
</template>

<style scoped>
.resize {
  position: absolute;
  inset-block: 0;
  left: -4px;
  width: 8px;
  cursor: col-resize;
  touch-action: none;
  user-select: none;
  z-index: 1;
}
.right {
  left: auto;
  right: -4px;
}
.resize:is(:hover, :focus-visible, :active)::after {
  content: '';
  position: absolute;
  inset: 0 3px;
  background: var(--mint);
}
</style>
