<script setup lang="ts">
import { ArrowUpRight, Crop, Highlighter, Pencil, Square, Undo2 } from '@lucide/vue'
import { computed, onBeforeUnmount, onMounted, ref, shallowRef } from 'vue'
import {
  boxBetween,
  clampPoint,
  render,
  viewport,
  type Point,
  type Stroke,
  type Tool,
} from '../annotation.ts'
import { protectImage } from '../draftImages.ts'
import { encodeImage, ImageError, type PreparedImage } from '../uploads.ts'
import { useConfirm } from '../useConfirm.ts'
import Modal from './Modal.vue'

const ask = useConfirm()
const props = defineProps<{ image: PreparedImage }>()
const emit = defineEmits<{ apply: [image: PreparedImage]; close: [] }>()
const tools = [
  { name: 'redact', label: 'Redact', icon: Square },
  { name: 'crop', label: 'Crop', icon: Crop },
  { name: 'arrow', label: 'Arrow', icon: ArrowUpRight },
  { name: 'draw', label: 'Draw', icon: Pencil },
  { name: 'highlight', label: 'Highlight', icon: Highlighter },
] as const
const palette = [
  ['Coral', '#ff5b4b'],
  ['Gold', '#ffce3a'],
  ['Blue', '#298dff'],
  ['White', '#ffffff'],
  ['Black', '#000000'],
] as const
const canvas = ref<HTMLCanvasElement>()
const tool = ref<Tool>('redact')
const ink = ref('#ff5b4b')
const steps = shallowRef<Stroke[]>([])
const box = computed(() => viewport(props.image, steps.value))
const busy = ref(true)
const error = ref('')
const drawing = ref(false)
let source: ImageBitmap | undefined
let pending: Stroke | undefined
let cursor: Point | undefined
let pointer: { id: number; start?: Point } | undefined
let nextFrame = 0
let mounted = true

function paint() {
  nextFrame = 0
  if (canvas.value && source) render(canvas.value, source, steps.value, pending, cursor)
}
function schedule() {
  if (!nextFrame) nextFrame = requestAnimationFrame(paint)
}

onMounted(async () => {
  try {
    const image = await createImageBitmap(props.image.blob)
    if (!mounted) return image.close()
    source = image
    paint()
    busy.value = false
  } catch {
    error.value = 'Couldn’t open this image for editing.'
  }
})
onBeforeUnmount(() => {
  mounted = false
  cancelAnimationFrame(nextFrame)
  source?.close()
  if (canvas.value) canvas.value.width = canvas.value.height = 0
})

function point(event: PointerEvent) {
  const bounds = canvas.value!.getBoundingClientRect()
  const { x, y, width, height } = box.value
  return clampPoint(
    x + ((event.clientX - bounds.left) * width) / bounds.width,
    y + ((event.clientY - bounds.top) * height) / bounds.height,
    box.value,
  )
}
function begin(from: Point) {
  if (steps.value.length >= 50) {
    error.value = 'Apply these changes or undo an edit before drawing more.'
    return
  }
  error.value = ''
  const width = Math.max(1, (box.value.width / Math.max(1, canvas.value!.clientWidth)) * 4)
  pending = { tool: tool.value, from, to: from, path: [], width, color: ink.value }
  drawing.value = true
}
function extend(to: Point) {
  if (!pending) return
  if (pending.tool === 'draw' && pending.path.length < 2048) pending.path.push(pending.to)
  pending.to = to
  schedule()
}
function cancel() {
  pending = undefined
  drawing.value = false
  pointer = undefined
  cursor = undefined
  schedule()
}
function finish() {
  if (pending) {
    const { width, height } = boxBetween(pending)
    if (
      (pending.tool === 'crop' || pending.tool === 'redact' || pending.tool === 'highlight') &&
      (!width || !height)
    )
      error.value = 'Select a larger rectangle.'
    else steps.value = [...steps.value, pending]
  }
  cancel()
}
function start(event: PointerEvent) {
  if (!event.isPrimary || event.button !== 0 || busy.value || pointer !== undefined) return
  canvas.value!.setPointerCapture(event.pointerId)
  cursor = undefined
  if (pending) {
    pointer = { id: event.pointerId }
    extend(point(event))
  } else {
    pointer = { id: event.pointerId, start: { x: event.clientX, y: event.clientY } }
    begin(point(event))
  }
}
function drag(event: PointerEvent) {
  if (pointer?.id !== event.pointerId) return
  // Allow a little pointer jitter while tapping the first endpoint.
  const start = pointer.start
  if (start && Math.hypot(event.clientX - start.x, event.clientY - start.y) < 3) return
  pointer.start = undefined
  extend(point(event))
}
function end(event: PointerEvent) {
  if (pointer?.id !== event.pointerId) return
  drag(event)
  if (pending && pointer.start) {
    cursor = pending.from
    pointer = undefined
    schedule()
    return
  }
  finish()
}
function keyboard(event: KeyboardEvent) {
  if (busy.value || pointer !== undefined) return
  const { x, y, width, height } = box.value
  cursor ??= { x: x + Math.floor(width / 2), y: y + Math.floor(height / 2) }
  const stride = event.shiftKey ? Math.max(10, Math.round(width / 30)) : 1
  if (event.key.startsWith('Arrow')) {
    event.preventDefault()
    const dx = event.key === 'ArrowLeft' ? -stride : event.key === 'ArrowRight' ? stride : 0
    const dy = event.key === 'ArrowUp' ? -stride : event.key === 'ArrowDown' ? stride : 0
    cursor = clampPoint(cursor.x + dx, cursor.y + dy, box.value)
    extend(cursor)
    schedule()
  } else if (event.key === ' ' || event.key === 'Enter') {
    event.preventDefault()
    if (!event.repeat) {
      if (pending) finish()
      else begin(cursor)
      schedule()
    }
  } else if (event.key === 'Escape' && pending) {
    event.preventDefault()
    event.stopPropagation()
    cancel()
  } else if (event.key === 'Tab') cancel()
}
function undo() {
  steps.value = steps.value.slice(0, -1)
  error.value = ''
  cancel()
}
async function close() {
  if (busy.value && !error.value) return
  if (steps.value.length || pending) {
    const image = props.image
    const approved = await ask({
      title: 'Discard edits?',
      message: 'Your changes will be lost. The original image will stay attached.',
      action: 'Discard edits',
      danger: true,
    })
    if (!approved || !mounted || props.image !== image) return
  }
  emit('close')
}
async function apply() {
  const output = canvas.value
  if (busy.value || pending || !steps.value.length || !source || !output) return
  busy.value = true
  error.value = ''
  try {
    cancelAnimationFrame(nextFrame)
    nextFrame = 0
    // Paint only committed pixels. Preview outlines and pointers never
    // enter the flattened upload or its encrypted recovery copy.
    render(output, source, steps.value)
    const result = await protectImage(await encodeImage(output, 'image/png'))
    if (mounted) emit('apply', result)
  } catch (cause) {
    error.value =
      cause instanceof ImageError ? cause.message : 'Couldn’t save these edits. Try a smaller crop.'
    busy.value = false
  }
}
</script>
<template>
  <Modal title="Edit image" size="large" @close="close">
    <div class="stack editor">
      <div class="row tools" role="group" aria-label="Image tools">
        <button
          v-for="item in tools"
          :key="item.name"
          type="button"
          class="quiet"
          :aria-pressed="tool === item.name"
          :disabled="drawing || busy"
          @click="tool = item.name"
        >
          <component :is="item.icon" />{{ item.label }}
        </button>
        <button
          class="quiet"
          type="button"
          :disabled="(!steps.length && !drawing) || busy"
          @click="drawing ? cancel() : undo()"
        >
          <Undo2 />{{ drawing ? 'Clear' : 'Undo' }}
        </button>
      </div>
      <div
        v-if="tool === 'draw' || tool === 'arrow'"
        class="row inks"
        role="group"
        aria-label="Ink"
      >
        <button
          v-for="[name, color] in palette"
          :key="color"
          type="button"
          :title="name"
          :aria-label="name"
          :style="{ '--ink-color': color }"
          :aria-pressed="ink === color"
          :disabled="drawing || busy"
          @click="ink = color"
        ></button>
      </div>
      <div class="surface">
        <canvas
          ref="canvas"
          tabindex="0"
          aria-label="Edit pixels. Move with arrows, Shift for larger steps, Space to begin or finish, Escape to clear."
          @pointerdown="start"
          @pointermove="drag"
          @pointerup="end"
          @pointercancel="cancel"
          @keydown="keyboard"
        ></canvas>
      </div>
      <p class="small" aria-live="polite">
        {{ box.width }} × {{ box.height }} · Drag or tap the start and end points
        {{
          tool === 'redact'
            ? 'to permanently cover an area in black.'
            : tool === 'crop'
              ? 'to select a rectangle to keep.'
              : tool === 'arrow'
                ? 'to place an arrow.'
                : tool === 'highlight'
                  ? 'to highlight an area. Use Redact to hide details.'
                  : 'to draw a line.'
        }}
        Apply edits to replace the draft image. Nothing uploads until you send.
      </p>
      <p v-if="error" class="alert" role="alert">{{ error }}</p>
      <div class="actions">
        <button type="button" class="quiet" @click="close">Cancel</button>
        <button
          class="button primary"
          type="button"
          :disabled="!steps.length || drawing || busy"
          @click="apply"
        >
          Apply edits
        </button>
      </div>
    </div>
  </Modal>
</template>
<style scoped>
.editor {
  gap: 14px;
}
.tools {
  gap: 4px;
  flex-wrap: wrap;
}
.tools button[aria-pressed='true'] {
  color: var(--mint);
  background: var(--highlight);
}
.inks button {
  width: 30px;
  height: 30px;
  border-radius: 50%;
  background: var(--ink-color);
  border: 2px solid var(--edge);
}
.inks [aria-pressed='true'] {
  outline: 2px solid var(--mint);
  outline-offset: 2px;
}
.surface {
  display: grid;
  place-items: center;
  min-height: 90px;
  background: var(--chat-bg);
  border: 1px solid var(--line);
  border-radius: var(--round);
  padding: 8px;
}
canvas {
  display: block;
  max-width: 100%;
  max-height: 48dvh;
  min-width: 0;
  cursor: crosshair;
  touch-action: none;
}
@media (max-width: 620px) {
  .tools {
    display: grid;
    grid-template-columns: repeat(3, minmax(0, 1fr));
  }
}
@media (max-width: 480px) {
  .tools button {
    font-size: 13px;
    padding: 7px;
  }
  .tools button .lucide {
    display: none;
  }
  .editor {
    gap: 10px;
  }
}
</style>
