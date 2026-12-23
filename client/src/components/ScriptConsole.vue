<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, onMounted, ref, shallowRef, watch } from 'vue'
import type { Network, Message } from '../../../contract.ts'
import { ApiError, errorText, get, post } from '../api.ts'
import { mergedMessages, plainText, timestamp } from '../chat.ts'
import { manualPresence } from '../usePresence.ts'
import { useStage } from '../useStage.ts'
import { commandIssue } from '../script-tools.ts'

const props = defineProps<{ network: Network }>()
const hosted = useStage()
const busy = defineModel<boolean>('busy', { required: true })
const emit = defineEmits<{ open: [] }>()
const pane = ref<HTMLElement>()
const field = ref<HTMLTextAreaElement>()
const output = shallowRef<Message[]>([])
const command = ref('')
const review = ref<{ text: string; connectedAt?: number }>()
const problem = ref('')
const historyError = ref('')
const result = ref('')
const online = computed(() => props.network.status === 'online')
const issue = computed(() => commandIssue(command.value))
const target = { networkId: props.network.id, target: '*' }
const history = new AbortController()
let following = true
const observer = new ResizeObserver(() => {
  if (following) bottom()
})
function scrolled() {
  const log = pane.value
  if (log) following = log.scrollHeight - log.scrollTop - log.clientHeight < 15
}
function append(message: Message) {
  if (message.networkId !== target.networkId || message.target !== target.target) return
  output.value = mergedMessages(output.value, [message]).slice(-100)
  if (following) void nextTick(bottom)
}
function bottom() {
  if (pane.value) pane.value.scrollTop = pane.value.scrollHeight
}
defineExpose({ append })
onMounted(async () => {
  if (pane.value) observer.observe(pane.value)
  try {
    const page = await get(
      'history',
      target,
      AbortSignal.any([history.signal, AbortSignal.timeout(15000)]),
    )
    if (history.signal.aborted) return
    output.value = mergedMessages(page.messages, output.value).slice(-100)
    await nextTick()
    bottom()
  } catch (error) {
    if (!history.signal.aborted) historyError.value = errorText(error)
  }
})
onBeforeUnmount(() => {
  observer.disconnect()
  history.abort()
})

function prepare() {
  if (!online.value || busy.value || issue.value) return
  review.value = { text: command.value, connectedAt: props.network.connectedAt }
  problem.value = result.value = ''
}
function edit() {
  review.value = undefined
  void nextTick(() => field.value?.focus())
}
watch([online, () => props.network.connectedAt], () => {
  if (review.value && !busy.value) {
    edit()
    problem.value = 'The connection changed. Review your command again.'
  }
})

async function run() {
  const item = review.value
  if (!item || busy.value || !online.value || item.connectedAt !== props.network.connectedAt) return
  const sendId = crypto.randomUUID()
  busy.value = true
  try {
    try {
      manualPresence(target.networkId, item.text)
      await post('input', { ...target, text: item.text, sendId, connectedAt: item.connectedAt })
    } catch (error) {
      if (error instanceof ApiError && error.status < 500) throw error
      const receipt = await get('input-status', { networkId: target.networkId, sendId }).catch(
        () => undefined,
      )
      if (!receipt?.accepted) {
        command.value = ''
        throw new ApiError(503, 'Delivery uncertain. Check the server window before trying again.')
      }
    }
    command.value = ''
    result.value = 'Sent to the IRC session. EPIC5 may display output in another chat.'
  } catch (error) {
    problem.value = errorText(error)
  } finally {
    busy.value = false
    edit()
  }
}
</script>
<template>
  <section class="console stack">
    <div class="row">
      <span class="small grow">Latest server output · {{ network.name }}</span>
      <button type="button" class="quiet" :disabled="busy" @click="emit('open')">
        Open server window
      </button>
    </div>
    <p v-if="historyError" class="alert" role="alert">{{ historyError }}</p>
    <div
      ref="pane"
      @scroll.passive="scrolled"
      role="log"
      aria-label="EPIC5 server output"
      tabindex="0"
      class="output"
    >
      <p v-if="!output.length" class="small">No server output yet.</p>
      <div v-for="item in output" :key="item.id" :class="{ danger: item.kind === 'error' }">
        <time>{{ timestamp(item.time, true) }}</time> {{ plainText(item.text) }}
      </div>
    </div>
    <p v-if="problem" class="alert" role="alert">{{ problem }}</p>
    <p v-if="result" class="small" role="status">{{ result }}</p>
    <p class="small" v-if="!online">Connect this network to run commands.</p>
    <template v-else-if="review">
      <p class="small">
        Run in the live server window on {{ network.name }} as {{ network.currentNick }}? Commands
        can send messages, change settings or disconnect you.
        <template v-if="hosted">Changes affect all your signed-in devices.</template>
        <template v-else-if="!network.individualEngine">
          Aliases, hooks and settings affect all networks sharing EPIC5.
        </template>
      </p>
      <pre dir="ltr">{{ review.text }}</pre>
      <div class="actions">
        <button type="button" class="quiet" :disabled="busy" @click="edit">Edit</button>
        <button type="button" class="button primary" :disabled="busy" @click="run">
          Run command
        </button>
      </div>
    </template>
    <template v-else>
      <label class="field"
        ><span>Live EPIC5 command</span>
        <textarea
          v-model="command"
          class="control"
          ref="field"
          rows="2"
          maxlength="4000"
          placeholder="/echo hello"
          autocomplete="off"
          spellcheck="false"
          autocapitalize="none"
          @keydown.enter.exact.prevent="!$event.isComposing && prepare()"
        ></textarea>
      </label>
      <p class="small" v-if="command && issue" role="status">{{ issue }}</p>
      <div class="actions">
        <span class="small grow"
          >One command at a time. Keep credentials out of scripts and commands.</span
        >
        <button type="button" class="button" :disabled="!!issue || busy" @click="prepare">
          Review command
        </button>
      </div>
    </template>
  </section>
</template>
<style scoped>
.console {
  gap: 12px;
  overflow-wrap: anywhere;
}
.console > .row {
  flex-wrap: wrap;
  justify-content: flex-end;
  row-gap: 4px;
}
.console .grow {
  flex-basis: 16em;
}
.output,
pre,
textarea {
  background: var(--input);
  font: 13px/1.5 var(--mono);
  padding: 12px;
  white-space: pre-wrap;
  overflow-wrap: anywhere;
  border-radius: var(--round);
  min-width: 0;
}
.output {
  height: clamp(135px, 28dvh, 324px);
  overscroll-behavior: contain;
  overflow: auto;
}
.output div + div {
  margin-top: 3px;
}
.output div {
  unicode-bidi: plaintext;
}
time {
  color: var(--muted);
  margin-right: 6px;
}
pre {
  color: var(--gold);
}
</style>
