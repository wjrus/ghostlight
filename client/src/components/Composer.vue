<script setup lang="ts">
import { ArrowUp, CornerDownLeft, Slash, X } from '@lucide/vue'
import { computed, nextTick, ref } from 'vue'
import type { Chat } from '../../../contract.ts'
import { errorText } from '../api.ts'
import { safeToRecall } from '../lounge/helpers.ts'
import { bytesLeft, commands, completions, type Draft } from '../composer.ts'

const props = defineProps<{
  chat: Chat
  draft: Draft
  online: boolean
  nick: string
  send: (value: string) => Promise<void>
}>()
const emit = defineEmits<{ sent: [] }>()
const entry = ref<HTMLTextAreaElement>()
const hidden = ref(false)
const selected = ref(-1)
const historyPosition = ref(-1)
let cycle: ReturnType<typeof completions> = []
let cycleIndex = -1
let savedText = ''

const placeholder = computed(() => {
  if (!props.online) return 'Offline · draft a message'
  if (props.chat.kind === 'server') return 'Enter an EPIC command…'
  if (props.chat.kind === 'channel' && !props.chat.joined) return 'Join to send a message'
  return 'Message ' + props.chat.target
})
const left = computed(() => bytesLeft(props.chat.target, props.draft.text))
const suggestions = computed(() => {
  const value = props.draft.text.toLowerCase()
  if (hidden.value || !/^\/[a-z]*$/.test(value)) return []
  return commands.filter(([name]) => name.startsWith(value)).slice(0, 6)
})

function focus() {
  entry.value?.focus({ preventScroll: true })
}

function setValue(value: string, cursor = value.length) {
  props.draft.text = value
  void nextTick(() => {
    focus()
    entry.value?.setSelectionRange(cursor, cursor)
  })
}

function edit() {
  props.draft.text = props.draft.text.replace(/[\r\n]+/g, ' ')
  historyPosition.value = selected.value = -1
  hidden.value = false
  cycle = []
}

function showCommands() {
  if (!props.draft.text) {
    setValue('/')
    hidden.value = false
  } else {
    hidden.value = !hidden.value
    focus()
  }
}

function insertNick(nick: string) {
  const text = props.draft.text
  setValue(text ? text + (text.endsWith(' ') ? '' : ' ') + nick + ' ' : nick + ': ')
  edit()
}

function choose(value: string) {
  setValue(value + ' ')
  edit()
}

function complete(backwards: boolean) {
  if (selected.value >= 0) {
    const command = suggestions.value[selected.value]
    if (command) {
      choose(command[0])
      return true
    }
  }
  const text = props.draft.text
  const cursor = entry.value?.selectionStart ?? text.length
  const current = cycle[cycleIndex]
  if (!current || current.text !== text || current.cursor !== cursor) {
    cycle = completions(text, cursor, props.chat.members)
    cycleIndex = backwards ? 0 : -1
  }
  if (!cycle.length) return false
  cycleIndex = (cycleIndex + cycle.length + (backwards ? -1 : 1)) % cycle.length
  const next = cycle[cycleIndex]
  if (!next) return false
  setValue(next.text, next.cursor)
  return true
}

function navigate(direction: number) {
  const options = suggestions.value
  if (options.length) {
    selected.value = (selected.value + options.length + direction) % options.length
    return
  }
  const history = props.draft.previous
  if (!history.length) return
  if (historyPosition.value < 0) savedText = props.draft.text
  historyPosition.value = Math.max(
    -1,
    Math.min(history.length - 1, historyPosition.value - direction),
  )
  setValue(history[historyPosition.value] ?? savedText)
  hidden.value = true
}

function keydown(event: KeyboardEvent) {
  if (event.isComposing || event.altKey || event.metaKey || event.ctrlKey) return
  if (event.key === 'Tab') {
    if (complete(event.shiftKey)) event.preventDefault()
  } else if (event.key === 'Escape') {
    if (suggestions.value.length) {
      event.stopPropagation()
      hidden.value = true
      selected.value = -1
    }
  } else if (event.key === 'Enter') {
    event.preventDefault()
    const item = suggestions.value[selected.value]
    if (item) choose(item[0])
    else void submit()
  } else if (event.key === 'ArrowUp' || event.key === 'ArrowDown') {
    if (event.shiftKey) return
    event.preventDefault()
    navigate(event.key === 'ArrowUp' ? -1 : 1)
  }
}

async function submit() {
  const draft = props.draft
  const text = draft.text
  if (!text.trim() || draft.busy || draft.unsent || !props.online) return
  if (left.value < 0) {
    draft.failure = 'Shorten this line by ' + -left.value + ' UTF-8 bytes.'
    return
  }
  if (props.chat.kind === 'server' && !text.startsWith('/')) {
    draft.failure =
      'Choose a channel or conversation to send a message, or start an EPIC command with /.'
    return
  }
  draft.busy = true
  draft.failure = ''
  draft.text = ''
  edit()
  focus()
  try {
    await props.send(text)
    if (safeToRecall(text, props.chat.target) && draft.previous[0] !== text)
      draft.previous = [text, ...draft.previous].slice(0, 60)
    emit('sent')
  } catch (error) {
    draft.failure = errorText(error)
    if (!draft.text) draft.text = text
    else draft.unsent = text
  } finally {
    draft.busy = false
  }
}

function restore() {
  const value = props.draft.unsent
  if (props.draft.text && !window.confirm('Replace the current draft with the unsent line?')) return
  setValue(value)
  dismiss()
}
function dismiss() {
  props.draft.unsent = props.draft.failure = ''
}
defineExpose({ focus, insertNick })
</script>

<template>
  <form class="composer" @submit.prevent="submit">
    <div v-if="draft.failure" class="alert row" role="alert">
      <span class="grow">{{ draft.failure }}</span>
      <button v-if="draft.unsent" type="button" class="button" @click="restore">Restore</button>
      <button type="button" class="icon" aria-label="Dismiss error" @click="dismiss"><X /></button>
    </div>
    <div v-if="suggestions.length" class="suggestions">
      <button
        v-for="([name, args, detail], index) in suggestions"
        :key="name"
        class="row"
        type="button"
        :class="{ active: index === selected }"
        @click="choose(name)"
        @pointerdown.prevent
      >
        <code>{{ name }}</code>
        <span class="args grow truncate">{{ args }}</span>
        <span class="small truncate">{{ detail }}</span>
        <CornerDownLeft v-if="selected === index" />
      </button>
    </div>
    <div class="compose-line row">
      <button
        type="button"
        class="icon slash"
        aria-label="EPIC command suggestions"
        title="EPIC commands"
        :disabled="!!draft.text && !/^\/[a-z]*$/i.test(draft.text)"
        @click="showCommands"
      >
        <Slash />
      </button>
      <textarea
        ref="entry"
        v-model="draft.text"
        rows="1"
        :aria-label="'Compose as ' + nick"
        :placeholder="placeholder"
        autocomplete="off"
        autocapitalize="sentences"
        enterkeyhint="send"
        @input="edit"
        @keydown="keydown"
      ></textarea>
      <span
        v-if="left < 70"
        class="remaining"
        :class="{ danger: left < 0 }"
        title="Remaining UTF-8 bytes"
        >{{ left }}</span
      >
      <button
        class="send"
        :disabled="draft.busy || !!draft.unsent || !online || !draft.text.trim() || left < 0"
        title="Send (Enter)"
        aria-label="Send"
      >
        <ArrowUp />
      </button>
    </div>
  </form>
</template>

<style scoped>
.composer {
  position: relative;
  padding: 8px 20px var(--bottom);
  flex: none;
}
.alert {
  margin-bottom: 9px;
  padding: 6px 10px 6px 14px;
}
.compose-line {
  min-height: 53px;
  padding: 8px 9px;
  gap: 8px;
  border: 1px solid var(--edge);
  border-radius: calc(var(--round) * 1.5);
  background: var(--composer);
  align-items: flex-end;
}
.compose-line:focus-within {
  border-color: color-mix(in srgb, var(--mint) 52%, var(--edge));
  box-shadow: 0 0 0 2px color-mix(in srgb, var(--mint) 5%, transparent);
}
.slash {
  color: var(--muted);
}
.slash .lucide {
  width: 17px;
  height: 17px;
  transform: rotate(-22deg);
}
.slash:hover:enabled {
  color: var(--mint);
}
textarea {
  background: transparent;
  border: 0;
  resize: none;
  color: var(--ink);
  padding: 5px 0;
  flex: 1;
  outline: none;
  min-height: 34px;
  max-height: min(150px, 25dvh);
  field-sizing: content;
  font: var(--font-size)/1.6 var(--chat-font);
}
.remaining {
  font: 12px/34px var(--mono);
  color: var(--gold);
}
.remaining.danger {
  color: var(--red);
}
.send {
  display: grid;
  place-items: center;
  height: 34px;
  width: 34px;
  border-radius: var(--round);
  background: var(--mint);
  color: var(--mint-dark);
}
.send .lucide {
  width: 20px;
  height: 20px;
  stroke-width: 2.35;
}
.send:disabled {
  background: color-mix(in srgb, var(--mint) 24%, var(--composer));
  color: var(--mint);
  opacity: 1;
}
.send:hover:enabled {
  background: var(--accent-hover);
}
.suggestions {
  position: absolute;
  bottom: calc(100% - 2px);
  left: 20px;
  width: min(424px, calc(100% - 40px));
  max-height: 42dvh;
  overflow: auto;
  padding: 6px;
  background: var(--raised);
  border: 1px solid var(--edge);
  box-shadow: var(--shadow);
  border-radius: var(--round);
}
.suggestions button {
  width: 100%;
  border-radius: var(--round);
  padding: 9px 10px;
  text-align: left;
  color: var(--ink);
  font-size: 14px;
}
.suggestions .active,
.suggestions button:hover {
  background: var(--highlight);
}
code {
  color: var(--mint);
}
.args {
  font: 12px var(--mono);
  color: var(--muted);
}
@media (max-width: 740px) {
  .composer {
    padding-inline: 10px;
  }
  .compose-line {
    gap: 4px;
    padding-left: 2px;
  }
  .slash {
    min-height: 34px;
  }
  textarea {
    font-size: max(16px, var(--font-size));
  }
  .remaining {
    font-size: 11px;
  }
  .suggestions {
    left: 10px;
    width: calc(100% - 20px);
  }
}
</style>
