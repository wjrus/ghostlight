<script setup lang="ts">
import { ArrowUp, CornerDownLeft, Paperclip, Slash, X } from '@lucide/vue'
import { computed, nextTick, onBeforeUnmount, ref, shallowRef, useId, watch } from 'vue'
import type { Chat, EpicRuntime } from '../../../contract.ts'
import { errorText } from '../api.ts'
import { safeToRecall } from '../lounge/helpers.ts'
import {
  bytesLeft,
  completions,
  isClearCommand,
  suggestions,
  type Draft,
  type Suggestion,
} from '../composer.ts'
import { useAttachments } from '../useAttachments.ts'
import { canUse, canUseScripts, useStage } from '../useStage.ts'
import { pictures } from '../gallery.ts'
import { acceptedImages, expectedImageUrl, imageMessage } from '../uploads.ts'
import { containsSecret } from '../message-plan.ts'
import { useConfirm } from '../useConfirm.ts'
import { useDelivery } from '../useDelivery.ts'
import ComposeTools from './ComposeTools.vue'
import ReviewText from './ReviewText.vue'
import ComposerImage from './ComposerImage.vue'

const props = defineProps<{
  epic?: EpicRuntime
  recent?: string[]
  chat: Chat
  draft: Draft
  online: boolean
  nick: string
  send: (value: string) => Promise<void>
}>()
const emit = defineEmits<{ sent: []; clearScreen: [] }>()
const hosted = useStage()
const restricted = computed(() => !canUseScripts(hosted.value))
const entry = ref<HTMLTextAreaElement>()
const tools = ref<InstanceType<typeof ComposeTools>>()
const review = ref(false)
const ask = useConfirm()
const { countdown, cancel, beforeSend } = useDelivery(() => props.online)
watch([() => props.chat.joined, () => !!props.chat.history?.sensitive], cancel, { flush: 'sync' })
const multi = ref(false)
const remaining = ref(0)
let stopped = false
onBeforeUnmount(() => {
  stopped = true
})
watch(
  () => props.online,
  (online) => {
    if (!online && multi.value) stopped = true
  },
)
const allowTools = computed(
  () =>
    !props.chat.history?.sensitive &&
    !props.draft.private &&
    props.chat.kind !== 'server' &&
    safeToRecall('', props.chat.target),
)
const picker = ref<HTMLInputElement>()
const dragging = ref(false)
const editing = ref(false)
const hidden = ref(false)
const selected = ref(-1)
const menu = ref<HTMLElement>()
const menuId = useId()
const completionHint = useId()
const caret = ref<number>()
const historyPosition = ref(-1)
const cycle = shallowRef<ReturnType<typeof completions>>([])
let cycleIndex = -1
let skipCompletion = false
let savedText = ''
async function beforeImages(captions: string[]) {
  const draft = props.draft
  if (!(await beforeSend(captions)) || draft !== props.draft) return false
  const current = pictures(draft)
  return current.length === captions.length && current.every((item, i) => item.text === captions[i])
}

function refocus() {
  edit()
  focus()
}

const {
  attached,
  preparing,
  uploading,
  canAttach,
  allowUploads,
  count,
  attach,
  removeImage,
  sendImages,
} = useAttachments(props, beforeImages, refocus, () => {
  refocus()
  emit('sent')
})
const placeholder = computed(() => {
  if (!props.online) return 'Offline · draft a message'
  if (props.chat.kind === 'server') return 'Enter an EPIC5 command…'
  if (props.chat.kind === 'channel' && !props.chat.joined) return 'Join to send a message'
  if (count.value > 1) return 'Caption for image ' + ((props.draft.gallery?.index ?? 0) + 1) + '…'
  if (attached.value) return 'Add a caption…'
  return 'Message ' + props.chat.target
})
const left = computed(() => {
  const image = attached.value
  const text =
    image?.state === 'ready' && allowUploads.value
      ? imageMessage(
          expectedImageUrl(location.origin, image.type, hosted.value?.shareId),
          props.draft.text,
          image.linkAt,
        )
      : props.draft.text
  return bytesLeft(props.chat.target, text)
})
const needsReview = computed(
  () =>
    !attached.value &&
    (props.draft.text.includes('\n') || (left.value < 0 && !props.draft.text.startsWith('/'))),
)
const clearCommand = computed(() => !attached.value && isClearCommand(props.draft.text))
const canSend = computed(
  () =>
    !props.draft.busy &&
    !preparing.value &&
    !props.draft.editingImage &&
    !props.draft.unsent &&
    (clearCommand.value || props.online) &&
    (attached.value
      ? allowUploads.value && attached.value.state === 'ready'
      : !!props.draft.text.trim()) &&
    (left.value >= 0 || needsReview.value),
)
const options = computed(() =>
  hidden.value || !editing.value
    ? []
    : suggestions(props.draft.text, caret.value, !!attached.value, props.epic, restricted.value),
)
const currentOption = computed(() => options.value[selected.value])
const menuLabel = computed(() => {
  if (options.value[0]?.signoff) return 'Signoff suggestions'
  return options.value[0]?.emoji ? 'Emoji suggestions' : 'Command suggestions'
})
watch(
  currentOption,
  (item) => {
    if (item) menu.value?.children[selected.value]?.scrollIntoView({ block: 'nearest' })
  },
  { flush: 'post' },
)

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
  if (attached.value) props.draft.text = props.draft.text.replace(/[\r\n]+/g, ' ')
  if (!props.draft.text.trimStart().startsWith('/')) props.draft.pastedCommand = undefined
  caret.value = undefined
  historyPosition.value = selected.value = -1
  hidden.value = false
  cycle.value = []
  skipCompletion = false
}

function input(event: Event) {
  if (event instanceof InputEvent && event.isComposing) return
  edit()
  const node = entry.value
  if (node && node.selectionStart === node.selectionEnd) {
    caret.value = node.selectionStart
    if (options.value[0]?.emoji) selected.value = 0
  }
}

function checkCaret() {
  const node = entry.value
  // Switching browser tabs can blur the textarea without moving the caret.
  if (
    node !== document.activeElement ||
    node?.selectionStart !== caret.value ||
    node?.selectionEnd !== caret.value
  ) {
    caret.value = undefined
  }
}

function blur() {
  if (document.activeElement === entry.value) return
  editing.value = false
  caret.value = undefined
  cycle.value = []
  skipCompletion = false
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
  if (uploading.value) return
  const text = props.draft.text
  setValue(text ? text + (text.endsWith(' ') ? '' : ' ') + nick + ' ' : nick + ': ')
  edit()
}

function choose(item: Suggestion) {
  setValue(item.text, item.cursor)
  edit()
}

function candidates() {
  const text = props.draft.text
  return completions(
    text,
    entry.value?.selectionStart ?? text.length,
    props.chat.members,
    props.epic,
    props.recent,
    restricted.value,
  )
}

function complete(backwards: boolean) {
  if (currentOption.value) {
    choose(currentOption.value)
    return true
  }
  const text = props.draft.text
  const cursor = entry.value?.selectionStart ?? text.length
  const current = cycle.value[cycleIndex]
  if (!current || current.text !== text || current.cursor !== cursor) {
    cycle.value = candidates()
    cycleIndex = backwards ? 0 : -1
  }
  const count = cycle.value.length
  if (!count) return false
  cycleIndex = (cycleIndex + count + (backwards ? -1 : 1)) % count
  const next = cycle.value[cycleIndex]
  if (!next) return false
  setValue(next.text, next.cursor)
  // With only one match, the next Tab should leave the field.
  if (count === 1) cycle.value = []
  return true
}

function navigate(direction: number) {
  const count = options.value.length
  if (count) {
    selected.value = (selected.value + count + direction) % count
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
  if (tools.value?.keydown(event)) return
  if (countdown.value && event.key === 'Escape') {
    event.stopPropagation()
    event.preventDefault()
    cancel()
    return
  }
  if (multi.value || countdown.value) return
  if (event.isComposing || event.altKey || event.metaKey || event.ctrlKey || uploading.value) return
  checkCaret()
  if (event.key === 'Tab') {
    if (!skipCompletion && complete(event.shiftKey)) event.preventDefault()
  } else if (event.key === 'Escape') {
    // Escape also lets a partially typed nickname survive Tab unchanged.
    if (!skipCompletion && (cycle.value.length || options.value.length || candidates().length)) {
      event.stopPropagation()
      hidden.value = true
      selected.value = -1
      cycle.value = []
      skipCompletion = true
    } else if (attached.value) {
      event.stopPropagation()
      removeImage()
    }
  } else if (event.key === 'Enter') {
    if (event.shiftKey && !attached.value) return
    event.preventDefault()
    if (event.repeat) return
    if (currentOption.value) choose(currentOption.value)
    else void submit()
  } else if (event.key === 'ArrowUp' || event.key === 'ArrowDown') {
    if (
      event.shiftKey ||
      ((attached.value || props.draft.text.includes('\n')) && !options.value.length)
    )
      return
    event.preventDefault()
    navigate(event.key === 'ArrowUp' ? -1 : 1)
  }
}

function pick(event: Event) {
  const input = event.currentTarget as HTMLInputElement
  if (input.files) void attach(input.files)
  input.value = ''
}

function paste(event: ClipboardEvent) {
  const files = event.clipboardData?.files
  if (!files?.length) {
    const value = event.clipboardData?.getData('text/plain')
    if (value && !attached.value && !props.draft.busy) {
      if (value.trimStart().startsWith('/') || props.draft.text.trimStart().startsWith('/'))
        props.draft.pastedCommand = true
      if (/[\r\n]/.test(value) || bytesLeft(props.chat.target, value) < 0)
        void nextTick(() => {
          if (needsReview.value && allowTools.value) review.value = true
        })
    }
    return
  }
  event.preventDefault()
  void attach(files, entry.value)
}

function drag(event: DragEvent) {
  if (!event.dataTransfer?.types.includes('Files')) return
  event.preventDefault()
  dragging.value = canAttach.value
  event.dataTransfer.dropEffect = dragging.value ? 'copy' : 'none'
}

function drop(event: DragEvent) {
  dragging.value = false
  const files = event.dataTransfer?.files
  if (!files?.length) return
  event.preventDefault()
  void attach(files)
}

async function submit() {
  const draft = props.draft
  if (draft.image) return sendImages()
  const text = draft.text
  if (!text.trim() || draft.busy || draft.unsent) return
  if (clearCommand.value) {
    draft.text = draft.failure = ''
    if (!props.chat.history?.sensitive) draft.private = false
    refocus()
    emit('clearScreen')
    return
  }
  if (!props.online) return
  if (needsReview.value) {
    if (!allowTools.value) draft.failure = 'Enter one line at a time in this conversation.'
    else review.value = true
    return
  }
  if (left.value < 0) {
    draft.failure = 'Shorten this line by ' + -left.value + ' UTF-8 bytes.'
    return
  }
  if (props.chat.kind === 'server' && !text.startsWith('/')) {
    draft.failure =
      'Choose a channel or conversation to send a message, or start an EPIC5 command with /.'
    return
  }
  draft.busy = true
  draft.failure = ''
  try {
    const ready = await beforeSend([text], {
      saveToHistory: draft.private && !props.chat.history?.sensitive,
      pastedCommand: draft.pastedCommand && text.trimStart().startsWith('/'),
      command: text.startsWith('/') && !/^\/me\s/i.test(text),
    })
    if (!ready || stopped || draft !== props.draft || text !== draft.text) return
    draft.text = ''
    edit()
    focus()
    await props.send(text)
    if (
      !draft.private &&
      !props.chat.history?.sensitive &&
      !containsSecret(text) &&
      safeToRecall(text, props.chat.target) &&
      draft.previous[0] !== text
    )
      draft.previous = [text, ...draft.previous].slice(0, 60)
    if (!props.chat.history?.sensitive && !draft.text && !draft.unsent) draft.private = false
    emit('sent')
  } catch (error) {
    draft.failure = errorText(error)
    if (!draft.text) draft.text = text
    else draft.unsent = text
  } finally {
    draft.busy = false
  }
}

function closeReview(text?: string) {
  review.value = false
  if (text !== undefined) {
    setValue(text)
    edit()
  }
  void nextTick(focus)
}

async function sendLines(lines: string[]) {
  const draft = props.draft
  if (
    !review.value ||
    !allowTools.value ||
    !lines.length ||
    draft.busy ||
    draft.unsent ||
    draft.image ||
    !props.online
  )
    return
  const original = draft.text
  draft.busy = multi.value = true
  stopped = false
  draft.failure = ''
  try {
    const ready = await beforeSend(lines, {
      onApproved() {
        closeReview()
        remaining.value = lines.length
      },
    })
    if (!ready || draft !== props.draft || original !== draft.text) return
    for (let i = 0; i < lines.length; i++) {
      if (i) await new Promise((resolve) => window.setTimeout(resolve, 1000))
      if (
        stopped ||
        !allowTools.value ||
        !props.online ||
        document.hidden ||
        (props.chat.kind === 'channel' && !props.chat.joined)
      )
        break
      const text = lines[i]!
      await props.send(text)
      remaining.value--
      draft.text = lines.slice(i + 1).join('\n')
      if (
        !containsSecret(text) &&
        safeToRecall(text, props.chat.target) &&
        draft.previous[0] !== text
      )
        draft.previous = [text, ...draft.previous].slice(0, 60)
      if (!stopped) emit('sent')
    }
  } catch (error) {
    draft.failure = errorText(error)
  } finally {
    remaining.value = 0
    draft.busy = multi.value = false
    if (!stopped && !review.value) refocus()
    stopped = false
  }
}

async function restore() {
  const draft = props.draft
  const { text, unsent } = draft
  if (
    text &&
    !(await ask({
      title: 'Replace current draft?',
      message: 'Restoring the unsent line will discard what you have typed.',
      action: 'Replace draft',
      danger: true,
    }))
  )
    return
  if (draft !== props.draft || text !== draft.text || unsent !== draft.unsent) return
  setValue(unsent)
  dismiss()
}
function dismiss() {
  props.draft.unsent = props.draft.failure = ''
}
function insert(value: string) {
  const draft = props.draft
  if (draft.busy) return
  if (
    draft.text.trimStart().startsWith('/') ||
    (value.startsWith('/') && (draft.text || draft.image))
  ) {
    draft.failure = 'Finish this draft before inserting another command or quotation.'
    focus()
    return
  }
  setValue(value + draft.text)
}
defineExpose({ focus, insertNick, insert })
</script>

<template>
  <form
    class="composer"
    @submit.prevent="submit"
    @dragover="drag"
    @dragleave="dragging = false"
    @drop="drop"
  >
    <div v-if="countdown || remaining" class="waiting row" role="status">
      <span class="grow">{{
        countdown ? 'Sending in ' + countdown + ' s' : remaining + ' remaining'
      }}</span>
      <button type="button" class="quiet" @click="countdown ? cancel() : (stopped = true)">
        {{ countdown ? 'Cancel send' : 'Stop after current line' }}
      </button>
    </div>
    <div v-if="draft.failure" class="alert row" role="alert">
      <span class="grow">{{ draft.failure }}</span>
      <button v-if="draft.unsent" type="button" class="button" @click="restore">Restore</button>
      <button type="button" class="icon" aria-label="Dismiss error" @click="dismiss"><X /></button>
    </div>
    <p v-if="cycle.length" class="small" role="status">
      Tab cycles through matches. Press Escape then Tab to leave.
    </p>
    <div v-if="options.length" :key="menuLabel" class="suggestions">
      <p v-if="options[0]?.signoff" class="small signoff-hint">
        Pick a signoff to edit, or send <code>/quit</code> for a random one.
      </p>
      <div :id="menuId" ref="menu" role="listbox" :aria-label="menuLabel">
        <button
          v-for="(item, index) in options"
          :id="menuId + '-' + index"
          :key="item.name"
          class="row"
          type="button"
          role="option"
          tabindex="-1"
          :aria-selected="index === selected"
          :class="{ active: index === selected }"
          @click="choose(item)"
          @pointerdown.prevent
        >
          <span v-if="item.emoji" class="emoji" aria-hidden="true">{{ item.emoji }}</span>
          <span v-if="item.signoff" class="grow">{{ item.name }}</span>
          <code v-else :class="{ 'grow truncate': item.emoji }">{{ item.name }}</code>
          <template v-if="!item.emoji && !item.signoff">
            <span class="args">{{ item.args }}</span>
            <span class="small">{{ item.detail }}</span>
          </template>
          <CornerDownLeft />
        </button>
      </div>
    </div>
    <div class="compose-box" :class="{ dragging }">
      <p v-if="attached && !allowUploads" role="alert" class="alert">
        This server has paused image uploads. Remove the attachment to send your text.
      </p>
      <ComposerImage v-if="attached" :draft="draft" @select="refocus" @remove="removeImage" />
      <div class="compose-line row" :class="{ multiline: needsReview }">
        <button
          v-if="!attached"
          type="button"
          class="icon slash"
          aria-label="EPIC5 command suggestions"
          title="EPIC5 commands"
          :disabled="!!draft.text && !/^\/[a-z]*$/i.test(draft.text)"
          @click="showCommands"
        >
          <Slash />
        </button>
        <ComposeTools
          v-if="allowTools"
          ref="tools"
          :entry="entry"
          :text="draft.text"
          :target="chat.target"
          :nick="nick"
          :disabled="draft.busy || preparing"
        />
        <span :id="completionHint" class="sr-only"
          >Tab completes a nickname or command. Press Escape then Tab to leave without
          completing.</span
        >
        <textarea
          ref="entry"
          v-model="draft.text"
          rows="1"
          :aria-label="'Compose as ' + nick"
          :aria-describedby="completionHint"
          aria-autocomplete="list"
          :aria-controls="options.length ? menuId : undefined"
          :aria-activedescendant="currentOption ? menuId + '-' + selected : undefined"
          :placeholder="placeholder"
          autocomplete="off"
          :spellcheck="chat.history?.sensitive ? false : undefined"
          autocapitalize="sentences"
          enterkeyhint="send"
          :readonly="uploading || preparing || multi || countdown > 0"
          @paste="paste"
          @input="input"
          @selectionchange="checkCaret"
          @focus="editing = true"
          @blur="blur"
          @compositionstart="caret = undefined"
          @keydown="keydown"
        ></textarea>
        <span
          v-if="left < 70 && !needsReview"
          class="remaining"
          :class="{ danger: left < 0 }"
          title="Remaining UTF-8 bytes"
          >{{ left }}</span
        >
        <button
          v-if="
            allowUploads &&
            !chat.history?.sensitive &&
            !draft.private &&
            chat.kind !== 'server' &&
            (!attached || canAttach)
          "
          type="button"
          class="icon attach"
          title="Attach image (PNG, JPEG or WebP, up to 8 MiB)"
          aria-label="Attach image"
          :disabled="!canAttach"
          @click="picker?.click()"
        >
          <Paperclip />
        </button>
        <input
          v-if="allowUploads"
          ref="picker"
          hidden
          type="file"
          multiple
          :accept="acceptedImages"
          aria-label="Choose image"
          @change="pick"
        />
        <button
          class="send"
          :disabled="!canSend"
          :title="
            clearCommand ? 'Clear screen (Enter)' : needsReview ? 'Review message' : 'Send (Enter)'
          "
          :aria-label="
            clearCommand ? 'Clear screen' : count > 1 ? 'Send ' + count + ' images' : 'Send'
          "
        >
          <span v-if="count > 1">{{ count }}</span><ArrowUp />
        </button>
      </div>
    </div>
  </form>
  <ReviewText
    v-if="review"
    :value="draft.text"
    :target="chat.target"
    :allow-paste="canUse(hosted, 'pastes') && allowTools"
    @close="closeReview()"
    @send="sendLines"
    @insert="closeReview"
  />
</template>

<style scoped>
.waiting {
  color: var(--mint);
  padding: 4px 10px;
  font-size: 13px;
}
.composer {
  /* Absolute panels sit above the form. Reserve the form's full height, including attachments. */
  --popup-room: calc(var(--mobile-height, 100dvh) - 100% - 6px);
  position: relative;
  container-type: inline-size;
  padding: 8px 20px var(--bottom);
  flex: none;
}
.alert {
  margin-bottom: 9px;
  padding: 6px 10px 6px 14px;
}
.compose-box {
  border: 1px solid var(--control-edge);
  border-radius: calc(var(--round) * 1.5);
  background: var(--composer);
}
.compose-box.dragging {
  outline: 2px dashed var(--mint);
  outline-offset: 3px;
}
.compose-line {
  --control-size: max(34px, var(--font-size) * 1.5);
  padding: 8px;
  gap: 8px;
  align-items: flex-end;
}
.compose-line > :deep(.icon) {
  min-height: var(--control-size);
  width: var(--control-size);
}
.compose-box:focus-within {
  border-color: var(--mint);
  box-shadow: 0 0 0 2px color-mix(in srgb, var(--mint) 5%, transparent);
}
.compose-box:has(textarea:focus-visible) {
  outline: 2px solid var(--mint);
  outline-offset: 1px;
}
.compose-box:has(textarea:focus-visible) textarea {
  outline: none;
}
.attach,
.slash {
  color: var(--muted);
}
.slash .lucide {
  width: 17px;
  height: 17px;
  transform: rotate(-22deg);
}
.attach:hover:enabled,
.slash:hover:enabled {
  color: var(--mint);
}
textarea {
  background: transparent;
  border: 0;
  resize: none;
  min-width: 0;
  color: var(--ink);
  padding: calc((var(--control-size) - 1lh) / 2) 0;
  flex: 1;
  min-height: var(--control-size);
  max-height: min(150px, calc(var(--mobile-height, 100dvh) / 4));
  field-sizing: content;
  font: var(--font-size)/1.5 var(--chat-font);
}
textarea:placeholder-shown,
textarea::placeholder {
  text-overflow: ellipsis;
}
textarea::placeholder {
  white-space: nowrap;
  overflow: hidden;
}
.attachment + .compose-line {
  padding-left: 14px;
}
.remaining {
  font: 12px/var(--control-size) var(--mono);
  color: var(--gold);
}
.remaining.danger {
  color: var(--red);
}
.send {
  display: grid;
  place-items: center;
  height: var(--control-size);
  width: var(--control-size);
  flex: none;
  border-radius: var(--round);
  background: var(--mint);
  color: var(--mint-dark);
}
.send:has(span) {
  width: auto;
  padding-inline: 9px;
  display: flex;
  gap: 4px;
  font-weight: 600;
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
  max-height: min(calc(var(--mobile-height, 100dvh) * 0.42), var(--popup-room));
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
.suggestions button:not(.active) .lucide {
  visibility: hidden;
}
.signoff-hint {
  margin: 0;
  padding: 6px 10px 10px;
  border-bottom: 1px solid var(--edge);
}
.suggestions button .small {
  margin-left: auto;
  text-align: right;
  text-wrap: balance;
  overflow-wrap: anywhere;
}
.emoji {
  font-size: 20px;
  line-height: 1.2;
  width: 1.5em;
  text-align: center;
}
.suggestions .active,
.suggestions button:hover {
  background: var(--highlight);
}
code {
  color: var(--mint);
}
code:not(.grow) {
  flex: none;
  max-width: 60%;
  overflow-wrap: anywhere;
}
.args {
  flex: 1 0 auto;
  font: 12px var(--mono);
  color: var(--muted);
}
.args:empty {
  display: none;
}
@container (max-width: 440px) {
  .compose-line {
    gap: 4px;
    padding-left: 4px;
  }
  .multiline {
    flex-wrap: wrap;
  }
  .multiline textarea {
    order: -1;
    flex-basis: 100%;
    padding-inline: 8px 4px;
  }
  .multiline .attach,
  .multiline:not(:has(.attach)) .send {
    margin-left: auto;
  }
}
@media (max-width: 740px) {
  .composer {
    padding-inline: 10px;
  }
  .compose-line {
    --control-size: 36px;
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
