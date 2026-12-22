<script setup lang="ts">
import {
  Bold,
  Italic,
  Underline,
  CaseSensitive,
  Palette,
  RemoveFormatting,
  NotebookText,
  X,
} from '@lucide/vue'
import { computed, nextTick, ref, useId, watch } from 'vue'
import {
  canDecorate,
  decorate,
  expandTemplate,
  type Template,
  type Decoration,
  type Change,
} from '../compose-tools.ts'
import parseStyle from '../lounge/parseStyle.ts'
import MessageTemplates from './MessageTemplates.vue'
import { useMessageColors } from '../useThemes.ts'

const colorsFor = useMessageColors()
const props = defineProps<{
  entry?: HTMLTextAreaElement
  text: string
  target: string
  nick: string
  disabled?: boolean
}>()
const open = ref(false)
const panel = ref<HTMLElement>()
const trigger = ref<HTMLButtonElement>()
const id = useId()
const colors = ref(false)
const templates = ref(false)
const issue = ref('')
const enabled = computed(() => !props.disabled && canDecorate(props.text, props.target))
const formats = [
  { style: 'bold', name: 'Bold', key: 'B', icon: Bold },
  { style: 'italic', name: 'Italic', key: 'I', icon: Italic },
  { style: 'underline', name: 'Underline', key: 'U', icon: Underline },
] as const
const palette = [
  'White',
  'Black',
  'Navy',
  'Green',
  'Red',
  'Maroon',
  'Purple',
  'Orange',
  'Yellow',
  'Lime',
  'Teal',
  'Aqua',
  'Blue',
  'Pink',
  'Gray',
  'Silver',
]
// Render only styled text. Draft links must never trigger previews or loads.
const preview = computed(() => props.text.split('\n').map((line) => parseStyle(line)))
function outside(event: Event) {
  const target = event.target
  if (
    !(target instanceof Node) ||
    target === props.entry ||
    panel.value?.contains(target) ||
    trigger.value?.contains(target)
  )
    return
  open.value = false
}
watch(open, (shown, _, cleanup) => {
  colors.value = false
  if (!shown) return
  document.addEventListener('pointerdown', outside)
  document.addEventListener('focusin', outside)
  cleanup(() => {
    document.removeEventListener('pointerdown', outside)
    document.removeEventListener('focusin', outside)
  })
})
watch([enabled, () => props.text], ([ready, text]) => {
  if (!ready || !text) open.value = false
})
function showTemplates() {
  open.value = false
  templates.value = true
}
function close() {
  open.value = templates.value = false
  issue.value = ''
  void nextTick(() => props.entry?.focus({ preventScroll: true }))
}
function selection(): Change | undefined {
  const field = props.entry
  if (!field || !enabled.value || field.readOnly || field.value !== props.text) return
  return { text: field.value, start: field.selectionStart, end: field.selectionEnd }
}
function replace(change: Change) {
  const field = props.entry
  if (!field || !canDecorate(change.text, props.target)) return
  field.value = change.text
  field.setSelectionRange(change.start, change.end)
  field.dispatchEvent(new Event('input', { bubbles: true }))
  void nextTick(() => {
    if (field !== props.entry || field.value !== change.text) return
    field.focus({ preventScroll: true })
    field.setSelectionRange(change.start, change.end)
  })
}
function format(style: Decoration) {
  const selected = selection()
  if (!selected?.text) return
  colors.value = false
  open.value = true
  replace(decorate(selected, style))
}
function insert(template: Template) {
  const selected = selection()
  const change = selected && expandTemplate(selected, template, props.nick, props.target)
  if (!change) {
    issue.value = 'Choose a regular message and check the selected text before inserting.'
    return
  }
  close()
  replace(change)
}
function keydown(event: KeyboardEvent) {
  if (
    event.isComposing ||
    event.defaultPrevented ||
    !enabled.value ||
    event.altKey ||
    event.shiftKey
  )
    return false
  if (open.value && event.key === 'Escape') {
    event.preventDefault()
    event.stopPropagation()
    close()
    return true
  }
  if (!(event.ctrlKey || event.metaKey)) return false
  const style = formats.find((item) => item.key === event.key.toUpperCase())?.style
  if (!style) return false
  event.preventDefault()
  if (!event.repeat) format(style)
  return true
}
defineExpose({ keydown })
</script>
<template>
  <button
    type="button"
    class="icon"
    ref="trigger"
    :disabled="!enabled"
    :aria-controls="open ? id : undefined"
    :aria-expanded="open"
    aria-label="Formatting and templates"
    title="Formatting and templates"
    @click="open = !open"
  >
    <CaseSensitive />
  </button>
  <div
    v-if="open"
    class="tools"
    role="group"
    aria-label="Message formatting"
    :id="id"
    ref="panel"
    @keydown.esc.stop.prevent="close"
  >
    <div class="controls row">
      <button
        v-for="item of formats"
        :key="item.style"
        type="button"
        class="icon"
        :aria-label="item.name"
        :title="item.name + ' (⌘/Ctrl ' + item.key + ')'"
        :aria-keyshortcuts="'Control+' + item.key + ' Meta+' + item.key"
        :disabled="!text"
        @click="format(item.style)"
      >
        <component :is="item.icon" />
      </button>
      <button
        type="button"
        class="icon"
        title="Text color"
        aria-label="Text color"
        :aria-expanded="colors"
        :disabled="!text"
        @click="colors = !colors"
      >
        <Palette />
      </button>
      <button
        type="button"
        class="icon"
        title="Clear all formatting"
        aria-label="Clear all formatting"
        :disabled="!text"
        @click="format('clear')"
      >
        <RemoveFormatting />
      </button>
      <button
        type="button"
        class="quiet"
        title="Message templates"
        aria-label="Message templates"
        @click="showTemplates"
      >
        <NotebookText /><span>Templates</span>
      </button>
      <button
        type="button"
        class="icon"
        title="Close formatting"
        aria-label="Close formatting"
        @click="close"
      >
        <X />
      </button>
    </div>
    <div v-if="colors" class="swatches">
      <button
        v-for="(label, index) of palette"
        :key="label"
        type="button"
        class="icon"
        :aria-label="label"
        :title="label"
        @click="format(index)"
      >
        <span :class="'irc-bg' + index"></span>
      </button>
    </div>
    <div v-if="text" class="preview" role="region" aria-label="Formatting preview" tabindex="0">
      <div v-for="(line, i) of preview" :key="i">
        <span v-for="(part, j) of line" :key="j" :class="part.classes" :style="colorsFor(part)">{{
          part.text
        }}</span>
      </div>
    </div>
    <p v-else class="small">Type a message to format it, or insert a template.</p>
  </div>
  <MessageTemplates v-if="templates" :warning="issue" @close="close" @insert="insert" />
</template>
<style scoped>
.tools {
  position: absolute;
  right: 20px;
  bottom: calc(100% - 3px);
  z-index: 2;
  width: min(370px, calc(100% - 40px));
  background: var(--panel);
  border: 1px solid var(--edge);
  border-radius: var(--round);
  box-shadow: var(--shadow);
  padding: 6px;
  max-height: min(45dvh, var(--popup-room));
  overflow: auto;
  container-type: inline-size;
}
.controls {
  gap: 1px;
  justify-content: space-between;
  flex-wrap: wrap;
}
.tools .small,
.preview {
  margin: 4px;
  padding: 8px;
}
.preview {
  border-radius: var(--round);
  background: var(--chat-bg);
  max-height: 12dvh;
  overflow: auto;
  overflow-wrap: anywhere;
  white-space: pre-wrap;
  font: var(--font-size)/var(--line-height) var(--chat-font);
}
.preview div:empty {
  height: 1lh;
}
.swatches {
  display: grid;
  grid-template-columns: repeat(8, minmax(0, 1fr));
  margin-block: 4px;
}
.swatches button {
  width: 100%;
  min-height: 34px;
}
.swatches span {
  width: 21px;
  height: 21px;
  border-radius: 50%;
  border: 1px solid var(--edge);
}
@container (max-width: 354px) {
  .controls .quiet span {
    display: none;
  }
}
@media (max-width: 740px) {
  .tools {
    right: 10px;
    width: min(370px, calc(100% - 20px));
  }
}
</style>
