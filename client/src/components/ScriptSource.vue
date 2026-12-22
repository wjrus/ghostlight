<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import { highlight } from '../epic-script.ts'

const source = defineModel<string>({ required: true })
defineProps<{ disabled: boolean; errorLine?: number; wrap: boolean }>()
const emit = defineEmits<{ line: [value: string] }>()
const input = ref<HTMLTextAreaElement>()
function cursor() {
  const field = input.value
  if (!field) return
  const end = field.value.indexOf('\n', field.selectionStart)
  const start = field.selectionStart
    ? field.value.lastIndexOf('\n', field.selectionStart - 1) + 1
    : 0
  emit('line', field.value.slice(start, Math.min(start + 128, end < 0 ? field.value.length : end)))
}
const lines = computed(() => source.value.split(/\r\n?|\n/))
const lineHeight = 24
const left = ref(0)
const top = ref(0)
const height = ref(420)
const width = ref(0)
const first = computed(() => Math.max(0, Math.floor(top.value / lineHeight) - 1))
const offset = computed(() => first.value * lineHeight - top.value)
const visible = computed(() =>
  highlight(lines.value, first.value, Math.ceil(height.value / lineHeight) + 3),
)

function sync() {
  const field = input.value
  if (!field) return
  left.value = field.scrollLeft
  top.value = field.scrollTop
  height.value = field.clientHeight
  width.value = field.clientWidth
}

function goTo(line: number) {
  const field = input.value
  if (!field || line < 1 || line > lines.value.length) return
  let start = 0
  for (let i = 0; i < line - 1; i++) start += lines.value[i]!.length + 1
  field.focus()
  field.setSelectionRange(start, start)
  field.scrollTop = Math.max(0, (line - 3) * lineHeight)
  field.scrollLeft = 0
  sync()
  cursor()
}

defineExpose({ goTo })
const observer = new ResizeObserver(sync)
onMounted(() => {
  observer.observe(input.value!)
  sync()
})
watch(source, sync, { flush: 'post' })
onBeforeUnmount(() => observer.disconnect())
</script>

<template>
  <div class="source" :class="{ wrap }" :style="{ '--line-height': lineHeight + 'px' }">
    <div
      v-if="!wrap"
      class="gutter"
      aria-hidden="true"
      :style="{ width: Math.max(2, String(lines.length).length) + 'ch' }"
    >
      <div :style="{ transform: 'translateY(' + offset + 'px)' }">
        <div
          v-for="line in visible"
          :key="line.number"
          :class="{ diagnostic: errorLine === line.number }"
        >
          {{ line.number }}
        </div>
      </div>
    </div>
    <div class="surface">
      <div
        v-if="!wrap"
        class="mirror"
        aria-hidden="true"
        :style="{ height: height + 'px', width: width + 'px' }"
      >
        <div :style="{ transform: 'translate(' + -left + 'px,' + offset + 'px)' }">
          <div v-for="line in visible" :key="line.number" class="code">
            <span v-for="(token, index) in line.tokens" :key="index" :class="token.kind">{{
              token.text
            }}</span>
          </div>
        </div>
      </div>
      <textarea
        ref="input"
        v-model="source"
        aria-label="EPIC5 script"
        :disabled="disabled"
        placeholder="Write, paste or drop an EPIC5 script here…"
        autocomplete="off"
        autocorrect="off"
        autocapitalize="none"
        spellcheck="false"
        :wrap="wrap ? 'soft' : 'off'"
        @scroll="sync"
        @input="cursor"
        @keyup="cursor"
        @click="cursor"
        @focus="cursor"
      ></textarea>
    </div>
  </div>
</template>

<style scoped>
.source {
  display: flex;
  font: 14px / var(--line-height) var(--mono);
  font-variant-ligatures: none;
  tab-size: 2;
}
.gutter {
  flex: none;
  position: relative;
  box-sizing: content-box;
  padding-inline: 9px;
  border-right: 1px solid var(--line);
  background: var(--panel);
  text-align: right;
  color: var(--muted);
  overflow: hidden;
  user-select: none;
}
.gutter > div {
  position: absolute;
  right: 9px;
  top: 12px;
}
.surface {
  position: relative;
  min-width: 0;
  flex: 1;
}
.mirror,
textarea {
  padding: 12px;
  white-space: pre;
  overflow-wrap: normal;
}
.mirror {
  position: absolute;
  pointer-events: none;
  user-select: none;
  overflow: hidden;
  color: var(--text);
}
.code {
  height: var(--line-height);
  unicode-bidi: plaintext;
}
.comment {
  color: var(--muted);
}
.command {
  color: var(--mint);
}
.variable {
  color: var(--gold);
}
.block {
  color: var(--blue);
}
.string,
.diagnostic {
  color: var(--red);
}
textarea {
  width: 100%;
  height: clamp(180px, 33dvh, 420px);
  display: block;
  position: relative;
  border: 0;
  outline: none;
  resize: vertical;
  background: transparent;
  color: transparent;
  caret-color: var(--text);
  overflow: auto;
}
textarea::placeholder {
  white-space: pre-wrap;
}
.wrap textarea {
  white-space: pre-wrap;
  overflow-wrap: anywhere;
  color: var(--text);
}
@media (max-width: 720px) {
  .source {
    font-size: 16px;
  }
  textarea {
    height: 220px;
  }
}
@media (forced-colors: active) {
  .mirror {
    display: none;
  }
  textarea {
    color: CanvasText;
  }
}
</style>
