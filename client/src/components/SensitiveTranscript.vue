<script setup lang="ts">
import { useStage } from '../useStage.ts'
import { ShieldCheck } from '@lucide/vue'
import {
  computed,
  nextTick,
  onBeforeUnmount,
  onMounted,
  reactive,
  ref,
  shallowRef,
  watch,
} from 'vue'
import type { Message } from '../../../contract.ts'
import { apiRoot } from '../routes.ts'
import { post } from '../api.ts'
import { chatKey, timestamp } from '../chat.ts'
import { colorClass } from '../lounge/helpers.ts'
import Formatted from './Formatted.vue'
import ReplyRow from './ReplyRow.vue'
import { timelineRows } from '../reading.ts'
import { useAppearance } from '../useLayout.ts'
import { groupedMessages } from '../layout.ts'
import { useClearSpace } from '../useReading.ts'

const props = defineProps<{
  networkId: string
  target: string
  connected: boolean
  seconds: boolean
}>()
const emit = defineEmits<{ ready: [value: boolean]; channel: [name: string] }>()
const log = ref<HTMLElement>()
const rows = ref<HTMLElement>()
const clearedThrough = ref<number>()
const entries = shallowRef<Message[]>([])
const collapsed = reactive(new Set<string>())
const timeline = computed(() =>
  timelineRows(entries.value, -1, undefined, collapsed, clearedThrough.value),
)
const fitSpace = useClearSpace(timeline, clearedThrough)
const appearance = useAppearance()
const grouped = computed(() =>
  appearance.group ? groupedMessages(entries.value, undefined, clearedThrough.value) : undefined,
)
const status = ref('')
const hosted = useStage()
let stream: EventSource | undefined
let retry: number | undefined
let generation = 0
let following = true

function scroll() {
  const node = log.value
  if (node) following = node.scrollHeight - node.clientHeight - node.scrollTop < 36
}

function resize() {
  fitSpace()
  if (following && log.value) log.value.scrollTop = log.value.scrollHeight
}

function clearScreen() {
  clearedThrough.value = entries.value.at(-1)?.id ?? 0
  following = true
  void nextTick(resize)
}
defineExpose({ clearScreen })

function toggle(key?: string) {
  if (key && !collapsed.delete(key)) collapsed.add(key)
}

function stop() {
  generation++
  window.clearTimeout(retry)
  stream?.close()
  stream = undefined
  emit('ready', false)
}

async function connect() {
  stop()
  if (!props.connected || document.hidden || !document.hasFocus()) {
    status.value = 'Paused while this chat is offline or in the background.'
    return
  }
  status.value = 'Opening live view…'
  const attempt = generation
  function interrupted() {
    if (attempt !== generation) return
    stop()
    status.value = 'Live view interrupted. Trying again…'
    retry = window.setTimeout(() => void connect(), 3000)
  }
  let ticket: string
  try {
    ticket = (await post('private-stream', { networkId: props.networkId, target: props.target }))
      .ticket
  } catch {
    return interrupted()
  }
  if (attempt !== generation) return
  const query = new URLSearchParams({ private: ticket })
  if (hosted.value?.identity) query.set('identity', hosted.value.identity)
  const source = new EventSource(apiRoot() + 'events?' + query)
  stream = source
  source.onopen = () => {
    if (stream !== source) return
    status.value = 'Live only. Messages received while away are skipped.'
    emit('ready', true)
  }
  source.onmessage = ({ data }) => {
    if (stream !== source || document.hidden || !document.hasFocus()) return
    const message: Message = JSON.parse(data)
    if (!message.ephemeral || chatKey(message) !== chatKey(props)) return
    entries.value = [...entries.value.slice(-199), message]
    void nextTick(resize)
  }
  source.onerror = interrupted
  source.addEventListener('logout', () => {
    if (stream === source) {
      stop()
      entries.value = []
      collapsed.clear()
    }
  })
}
watch(() => props.connected, connect)
let observer: ResizeObserver | undefined
onMounted(() => {
  observer = new ResizeObserver(resize)
  observer.observe(log.value!)
  observer.observe(rows.value!)
  document.addEventListener('visibilitychange', connect)
  window.addEventListener('focus', connect)
  window.addEventListener('blur', connect)
  window.addEventListener('pagehide', stop)
  window.addEventListener('pageshow', connect)
  connect()
})
onBeforeUnmount(() => {
  observer?.disconnect()
  stop()
  document.removeEventListener('visibilitychange', connect)
  window.removeEventListener('focus', connect)
  window.removeEventListener('blur', connect)
  window.removeEventListener('pagehide', stop)
  window.removeEventListener('pageshow', connect)
})
</script>

<template>
  <section class="transcript">
    <p class="privacy row" role="status">
      <ShieldCheck /><span><strong>Sensitive chat</strong> · {{ status }}</span>
    </p>
    <div
      ref="log"
      class="scroll"
      :class="{ seconds }"
      role="log"
      :aria-label="target"
      tabindex="0"
      @scroll.passive="scroll"
    >
      <div ref="rows" class="messages">
        <template
          v-for="{ message, reply, title, last, groupKey, open } in timeline"
          :key="message.id"
        >
          <ReplyRow
            v-if="reply"
            :message="message"
            :line="reply"
            :caption="title"
            :seconds="seconds"
            :open="open"
            :last="last"
            @toggle="toggle(groupKey)"
            @channel="emit('channel', $event)"
          />
          <div
            v-else
            class="line"
            :class="[message.kind, { own: message.self, 'no-nick': !message.nick }]"
          >
            <time :datetime="new Date(message.time).toISOString()">{{
              timestamp(message.time, seconds, appearance.clock === '12h')
            }}</time>
            <span v-if="grouped?.has(message.id)" class="sr-only grouped-author">{{
              message.nick
            }}</span>
            <span
              v-else-if="message.nick"
              class="author nick truncate"
              :class="colorClass(message.nick)"
              >{{ message.nick }}</span
            >
            <div class="body">
              <Formatted :text="message.text" @channel="emit('channel', $event)" />
            </div>
          </div>
        </template>
      </div>
      <div v-if="clearedThrough !== undefined" ref="clearSpace" aria-hidden="true"></div>
      <p v-else-if="!entries.length" class="muted">
        Only new messages appear here. Switching chats clears this view.
      </p>
    </div>
  </section>
</template>

<style scoped>
.transcript {
  display: flex;
  flex-direction: column;
  min-height: 0;
  flex: 1;
}
.privacy {
  padding: 10px 16px;
  background: var(--highlight);
  color: var(--mint);
  font-size: 14px;
}
.privacy svg {
  flex: none;
}
.scroll {
  flex: 1;
  overflow: auto;
  overflow-anchor: none;
  padding-block: 12px;
}
.muted {
  padding: 24px;
  text-align: center;
}
</style>
