<script setup lang="ts">
import { Bold, Italic, RemoveFormatting, Underline } from '@lucide/vue'
import { computed, nextTick, ref, useId } from 'vue'
import { defaultServerIdentity } from '../../../contract.ts'
import { identityError } from '../../../irc-rules.ts'
import { decorate, ircColorNames, type Decoration } from '../compose-tools.ts'
import parseStyle from '../lounge/parseStyle.ts'
import { useMessageColors } from '../useThemes.ts'

const text = defineModel<string>({ required: true })
const id = useId()
const editor = ref<HTMLTextAreaElement>()
const wrap = ref(false)
const colorsFor = useMessageColors()
const formats = [
  { style: 'bold', label: 'Bold', icon: Bold },
  { style: 'italic', label: 'Italic', icon: Italic },
  { style: 'underline', label: 'Underline', icon: Underline },
  { style: 'clear', label: 'Clear all formatting', icon: RemoveFormatting },
] as const
// Parse text only. URLs in a draft must never load images or previews.
const lines = computed(() => {
  if (!text.value || identityError({ ...defaultServerIdentity, motd: text.value })) return []
  return text.value.split('\n').map((line) => parseStyle(line))
})
async function format(style: Decoration) {
  const field = editor.value
  if (!field || !text.value) return
  const change = decorate(
    { text: text.value, start: field.selectionStart, end: field.selectionEnd },
    style,
  )
  text.value = change.text
  await nextTick()
  field.focus({ preventScroll: true })
  field.setSelectionRange(change.start, change.end)
}
function color(event: Event) {
  const select = event.currentTarget as HTMLSelectElement
  if (select.value) void format(Number(select.value))
  select.value = ''
}
</script>

<template>
  <div class="field" :class="{ wrap }">
    <label class="label" :for="id">Message of the day (MOTD)</label>
    <div class="row tools" role="group" aria-label="MOTD formatting">
      <button
        v-for="item in formats"
        :key="item.style"
        class="icon"
        type="button"
        :title="item.label"
        :aria-label="item.label"
        :disabled="!text"
        @click="format(item.style)"
      >
        <component :is="item.icon" />
      </button>
      <select aria-label="Text color" :disabled="!text" @change="color">
        <option value="">Text color</option>
        <option v-for="(name, index) in ircColorNames" :key="name" :value="index">
          {{ name }}
        </option>
      </select>
      <label class="check"><input v-model="wrap" type="checkbox" /> Wrap lines</label>
    </div>
    <textarea
      ref="editor"
      :id="id"
      v-model="text"
      rows="5"
      :wrap="wrap ? 'soft' : 'off'"
      autocomplete="off"
      autocapitalize="off"
      :spellcheck="false"
      :aria-describedby="id + '-help'"
      placeholder="Leave blank for default"
    ></textarea>
    <small :id="id + '-help'">
      Up to 16 lines of 300 UTF-8 bytes each, including formatting. Select text to style it or
      format the whole message.
    </small>
    <template v-if="lines.length">
      <span class="small">MOTD preview</span>
      <div class="preview" role="region" aria-label="MOTD preview" tabindex="0">
        <div v-for="(line, index) of lines" :key="index">
          <span v-for="(part, i) of line" :key="i" :class="part.classes" :style="colorsFor(part)">{{
            part.text
          }}</span>
        </div>
      </div>
    </template>
  </div>
</template>

<style scoped>
.tools {
  flex-wrap: wrap;
  gap: 4px;
}
.tools select {
  width: auto;
  padding-block: 6px;
}
.tools .check {
  margin-inline-start: auto;
  min-height: 32px;
}
.field textarea,
.preview {
  font: 14px/1.4 var(--mono);
  font-variant-ligatures: none;
  white-space: pre;
  overflow-wrap: normal;
  overflow: auto;
}
.field textarea {
  resize: vertical;
}
.wrap textarea,
.wrap .preview {
  white-space: pre-wrap;
  overflow-wrap: anywhere;
}
.preview {
  border-radius: var(--round);
  padding: 10px 12px;
  background: var(--chat-bg);
}
.preview div {
  min-height: 1lh;
}
@media (max-width: 720px) and (pointer: coarse) {
  .field textarea {
    font-size: 16px;
  }
}
</style>
