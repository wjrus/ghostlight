<script setup lang="ts">
import {
  ArrowDown,
  ChevronDown,
  ChevronRight,
  Hash,
  MessageCircle,
  Search,
  Terminal,
  X,
} from '@lucide/vue'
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
import { validNick, type Chat, type Message } from '../../../contract.ts'
import { errorText, get, post } from '../api.ts'
import { activityRows } from '../activity.ts'
import { calendarDay, chatKey, mergedMessages, timestamp } from '../chat.ts'
import { colorClass, extractInputHistory } from '../lounge/helpers.ts'
import type { Preferences } from '../preferences.ts'
import { expiredPreview } from '../usePreview.ts'
import Formatted from './Formatted.vue'
import Modal from './Modal.vue'

const props = defineProps<{
  chat: Chat
  networkId: string
  networkName: string
  revision: number
  readable: boolean
  preferences: Preferences
}>()
const search = defineModel<boolean>('search', { required: true })
const emit = defineEmits<{
  channel: [name: string]
  member: [name: string]
  history: [texts: string[]]
}>()

// The parent keys this component by network and chat. Snapshot the unread
// boundary on entry so marking it as read cannot move the divider.
const address = { networkId: props.networkId, target: props.chat.target }
const unreadAfter = props.chat.unread ? props.chat.readThrough : -1
const messages = shallowRef<Message[]>([])
const viewport = ref<HTMLDivElement>()
const rows = ref<HTMLElement>()
const searchBox = ref<HTMLInputElement>()
const searchText = ref('')
const query = ref('')
const atBottom = ref(true)
const below = ref(0)
const failed = ref('')
const loading = ref(false)
const hasMore = ref(false)
const viewer = ref('')
const unreadIndex = computed(() =>
  unreadAfter < 0 || query.value
    ? -1
    : messages.value.findIndex(
        (message) =>
          message.id > unreadAfter &&
          !message.muted &&
          !message.self &&
          ['message', 'action', 'notice'].includes(message.kind),
      ),
)
const unreadId = computed(() => messages.value[unreadIndex.value]?.id)
const expanded = reactive(new Set<number>())
const timeline = computed(() => {
  const group =
    props.chat.kind === 'channel' &&
    props.preferences.collapseActivity &&
    !search.value &&
    !query.value
  return activityRows(messages.value, unreadIndex.value, group ? expanded : undefined)
})
let request: AbortController | undefined
let readTimer: number | undefined
let readThrough = props.chat.readThrough
let observer: ResizeObserver | undefined
let adjustedTop: number | undefined
let anchor: { row: Element; offset: number } | undefined
let batch: Message[] = []
let batchTimer: number | undefined
let deferred = false

function markRead() {
  if (
    readTimer !== undefined ||
    viewer.value ||
    query.value ||
    loading.value ||
    failed.value ||
    !props.readable ||
    !atBottom.value ||
    !document.hasFocus() ||
    document.hidden
  )
    return
  const through = messages.value.at(-1)?.id
  if (!through || through <= Math.max(readThrough, props.chat.readThrough)) return
  readTimer = window.setTimeout(() => {
    readTimer = undefined
    if (
      !props.readable ||
      viewer.value ||
      !atBottom.value ||
      document.hidden ||
      !document.hasFocus() ||
      query.value
    )
      return
    const last = messages.value.at(-1)?.id
    if (!last || last <= Math.max(readThrough, props.chat.readThrough)) return
    readThrough = last
    void post('read', { ...address, through: last }).catch(() => {
      readThrough = props.chat.readThrough
    })
  }, 240)
}

// A scroll event can arrive after another preview has changed the layout,
// before ResizeObserver runs again. Remember the actual (clamped) position
// so our own adjustments never look like a user scrolling into history.
function adjustScroll(node: HTMLElement, top: number) {
  node.scrollTop = top
  adjustedTop = node.scrollTop
}

function newest() {
  if (deferred) {
    void fetchPage()
    return
  }
  const node = viewport.value
  if (!node) return
  adjustScroll(node, node.scrollHeight)
  anchor = undefined
  below.value = 0
  atBottom.value = true
  markRead()
}

// Keep the first visible message at the same offset as offscreen images
// acquire dimensions, fail to load or are disabled in Settings.
function rememberPosition(node: HTMLElement) {
  anchor = undefined
  const children = rows.value?.children
  if (!children?.length || atBottom.value) return
  const top = node.getBoundingClientRect().top
  let start = 0
  let end = children.length
  while (start < end) {
    const mid = Math.floor((start + end) / 2)
    if (children[mid]!.getBoundingClientRect().bottom <= top) start = mid + 1
    else end = mid
  }
  const row = children[start]
  if (row) anchor = { row, offset: row.getBoundingClientRect().top - top }
}

function onScroll(event?: Event) {
  const node = viewport.value
  if (!node) return
  const atEnd = node.scrollHeight - node.clientHeight - node.scrollTop <= 20
  if (event && !atEnd && node.scrollTop === adjustedTop) return
  adjustedTop = undefined
  atBottom.value = atEnd
  rememberPosition(node)
  if (atBottom.value) {
    if (deferred) {
      void fetchPage()
      return
    }
    below.value = 0
    markRead()
  }
}

async function toggleActivity(id: number, event: MouseEvent) {
  if (expanded.delete(id)) return
  const button = event.currentTarget as HTMLButtonElement
  expanded.add(id)
  await nextTick()
  const node = viewport.value
  if (!node || !atBottom.value) return
  // Expanding a large burst should leave the toggle and first events in
  // view, even if the log was following the newest message.
  const distance = node.scrollHeight - node.clientHeight - node.scrollTop
  if (button.getBoundingClientRect().top < node.getBoundingClientRect().top + distance) onScroll()
}

function append(message: Message) {
  if (query.value || chatKey(message) !== chatKey(address)) return
  batch.push(message)
  batchTimer ??= window.setTimeout(flush, 25)
}

// Apply a burst in one layout pass. Bound the number of live rows even
// when reading backscroll, then catch up from SQLite on return to the end.
function flush() {
  batchTimer = undefined
  const last = messages.value.at(-1)?.id ?? 0
  const incoming = batch.filter((message) => message.id > last)
  batch = []
  if (!incoming.length) return
  const follow = atBottom.value
  if (!follow) {
    below.value += incoming.length
    if (below.value > 200) deferred = true
  }
  if (deferred) {
    if (follow) newest()
    return
  }
  const next = messages.value.concat(incoming)
  if (follow && next.length > 500) {
    messages.value = next.slice(-400)
    hasMore.value = true
  } else messages.value = next
  if (follow) void nextTick(newest)
}

async function fetchPage(older = false) {
  if (older && loading.value) return
  request?.abort()
  const pending = new AbortController()
  request = pending
  loading.value = true
  failed.value = ''
  const params: Record<string, string> = { ...address }
  if (query.value) params.q = query.value
  if (older && messages.value[0]) params.before = String(messages.value[0].id)
  else {
    batch = []
    deferred = false
    messages.value = []
    hasMore.value = false
    atBottom.value = true
    below.value = 0
  }
  try {
    const result = await get(
      'history',
      params,
      AbortSignal.any([pending.signal, AbortSignal.timeout(15000)]),
    )
    if (pending.signal.aborted) return
    const node = viewport.value
    const offset = node ? node.scrollHeight - node.scrollTop : 0
    messages.value = mergedMessages(result.messages, messages.value)
    hasMore.value = result.hasMore
    if (!older && !query.value) emit('history', extractInputHistory(result.messages, 60))
    loading.value = false
    await nextTick()
    if (pending.signal.aborted) return
    if (older && node) {
      node.scrollTop = node.scrollHeight - offset
      onScroll()
    } else newest()
  } catch (error) {
    if (!pending.signal.aborted) failed.value = errorText(error)
  } finally {
    if (!pending.signal.aborted) loading.value = false
  }
}

function applySearch() {
  const value = searchText.value.trim()
  if (!query.value && !value) return
  query.value = value
  void fetchPage()
}

function resize() {
  if (atBottom.value) newest()
  else if (anchor?.row.isConnected && viewport.value) {
    const node = viewport.value
    const offset = anchor.row.getBoundingClientRect().top - node.getBoundingClientRect().top
    const change = offset - anchor.offset
    if (Math.abs(change) > 0.5) adjustScroll(node, node.scrollTop + change)
  }
}

function resume() {
  if (!document.hidden && atBottom.value) newest()
}

watch(
  () => props.revision,
  () => void fetchPage(),
)
watch(() => props.readable, markRead)
watch(viewer, markRead)
watch(
  () => expiredPreview(viewer.value),
  (expired) => {
    if (expired) viewer.value = ''
  },
)
watch(search, (open) => {
  if (open) void nextTick(() => searchBox.value?.focus())
  else {
    searchText.value = ''
    if (query.value) applySearch()
  }
})
onMounted(() => {
  observer = new ResizeObserver(resize)
  if (viewport.value) observer.observe(viewport.value)
  if (rows.value) observer.observe(rows.value)
  window.addEventListener('focus', resume)
  document.addEventListener('visibilitychange', resume)
  void fetchPage()
})
onBeforeUnmount(() => {
  observer?.disconnect()
  request?.abort()
  window.clearTimeout(readTimer)
  window.clearTimeout(batchTimer)
  window.removeEventListener('focus', resume)
  document.removeEventListener('visibilitychange', resume)
})
defineExpose({ append, newest })
</script>

<template>
  <div class="transcript">
    <form
      v-if="search"
      class="search row"
      @submit.prevent="applySearch"
      @keydown.esc="search = false"
    >
      <Search />
      <input
        ref="searchBox"
        v-model="searchText"
        class="control grow"
        placeholder="Search this chat…"
        aria-label="Search this chat"
        type="search"
        maxlength="256"
        autocomplete="off"
      />
      <button class="button" :disabled="loading">Search</button>
      <button class="icon" type="button" aria-label="Close search" @click="search = false">
        <X />
      </button>
    </form>
    <div v-if="query" class="results row">
      <span class="grow truncate"
        >{{ messages.length }}{{ hasMore ? '+' : '' }}
        {{ messages.length === 1 && !hasMore ? 'match' : 'matches' }} for “{{ query }}”</span
      >
      <button class="quiet" type="button" @click="search = false">Back to chat</button>
    </div>
    <div
      ref="viewport"
      class="scroll"
      :class="{ seconds: preferences.seconds, monospace: preferences.monospace }"
      role="log"
      tabindex="0"
      :aria-label="chat.kind === 'server' ? networkName : chat.target"
      :aria-live="query ? 'off' : 'polite'"
      :aria-busy="loading"
      @scroll.passive="onScroll"
    >
      <div v-if="failed" class="loading">
        <p class="alert" role="alert">{{ failed }}</p>
        <button type="button" class="button" @click="fetchPage(messages.length > 0)">
          Try again
        </button>
      </div>
      <div v-else-if="loading || hasMore" class="loading">
        <button type="button" class="quiet" :disabled="loading" @click="fetchPage(true)">
          {{ loading ? 'Loading…' : query ? 'Earlier results' : 'Load earlier messages' }}
        </button>
      </div>
      <div v-if="!loading && !messages.length && !failed" class="no-messages">
        <Search v-if="query" />
        <Hash v-else-if="chat.kind === 'channel'" />
        <MessageCircle v-else-if="chat.kind === 'query'" />
        <Terminal v-else />
        <h2>
          {{ query ? 'No matching messages' : chat.kind === 'server' ? networkName : chat.target }}
        </h2>
        <p>
          {{
            query
              ? 'Try a different search.'
              : chat.kind === 'server'
                ? 'Server notices and EPIC output will appear here.'
                : 'No messages yet.'
          }}
        </p>
      </div>
      <div ref="rows" class="messages">
        <div
          v-for="({ message, summary, open }, i) in timeline"
          :key="message.id"
          v-memo="[
            message.id,
            preferences.seconds,
            preferences.imagePreviews,
            preferences.externalPreviews,
            preferences.linkPreviews,
            preferences.previewsCollapsed,
            timeline[i - 1]?.message.id,
            message.id === unreadId,
            summary,
            open,
          ]"
        >
          <div
            v-if="
              !i || calendarDay(message.time) !== calendarDay(timeline[i - 1]?.message.time ?? 0)
            "
            class="date"
          >
            {{ calendarDay(message.time) }}
          </div>
          <div v-if="message.id === unreadId" class="date unread">New messages</div>
          <div v-if="summary" class="activity-group">
            <time :datetime="new Date(message.time).toISOString()">{{
              timestamp(message.time, preferences.seconds)
            }}</time>
            <button
              type="button"
              :aria-label="open ? 'Hide channel activity' : 'Show channel activity'"
              :title="open ? 'Hide channel activity' : 'Show channel activity'"
              :aria-expanded="open"
              :aria-describedby="'activity-' + message.id"
              @click="toggleActivity(message.id, $event)"
            >
              <ChevronDown v-if="open" /><ChevronRight v-else />
            </button>
            <span :id="'activity-' + message.id" class="activity-summary">
              <template v-for="(count, index) in summary.split(' · ')" :key="count">
                {{ index ? ' · ' : '' }}<span>{{ count }}</span>
              </template>
            </span>
          </div>
          <div
            v-if="!summary || open"
            class="line"
            :class="[
              message.kind,
              {
                own: message.self,
                highlight: message.highlight && !message.self,
                'no-nick': !message.nick,
              },
            ]"
          >
            <time
              :datetime="new Date(message.time).toISOString()"
              :title="new Date(message.time).toLocaleString()"
              >{{ timestamp(message.time, preferences.seconds) }}</time
            >
            <button
              v-if="message.nick && validNick(message.nick)"
              class="author nick truncate"
              :class="colorClass(message.nick)"
              type="button"
              :title="message.nick"
              @click="emit('member', message.nick)"
            >
              {{ message.kind === 'action' ? '∗ ' : '' }}{{ message.nick }}
            </button>
            <span v-else-if="message.nick" class="author truncate" :title="message.nick">{{
              message.nick
            }}</span>
            <div class="body">
              <Formatted
                :text="message.text"
                :message-id="message.id"
                :preferences="
                  ['message', 'action', 'notice'].includes(message.kind) ? preferences : undefined
                "
                @channel="emit('channel', $event)"
                @view="viewer = $event"
              />
            </div>
          </div>
        </div>
      </div>
    </div>
    <button v-if="!atBottom && !query" type="button" class="jump button" @click="newest">
      <ArrowDown /> {{ below ? below + ' new' : 'Jump to latest' }}
    </button>
    <Modal v-if="viewer" title="Image viewer" size="large" @keydown.esc.stop @close="viewer = ''">
      <img class="full-image" :src="viewer" alt="Full-size image" referrerpolicy="no-referrer" />
    </Modal>
  </div>
</template>

<style scoped>
.transcript {
  flex: 1;
  position: relative;
  min-height: 0;
  display: flex;
  flex-direction: column;
}
.full-image {
  display: block;
  width: 100%;
  max-height: calc(100dvh - 160px);
  object-fit: contain;
}
.activity-group {
  display: flex;
  align-items: center;
  position: relative;
  padding: var(--row-padding) 15px var(--row-padding) 18px;
  min-height: 34px;
  gap: 5px;
  color: var(--event);
  font-size: max(13px, var(--font-size) - 1px);
}
.activity-group time {
  flex: none;
  width: var(--time-width);
  margin-right: 5px;
}
.activity-summary {
  text-wrap: balance;
}
.activity-summary span {
  white-space: nowrap;
}
.activity-group button {
  display: grid;
  place-items: center;
  flex: none;
  width: 24px;
  height: 24px;
  color: var(--muted);
  border-radius: var(--round);
}
.activity-group button::after {
  position: absolute;
  inset: 0;
  content: '';
}
.activity-group:hover {
  background: var(--hover);
  color: var(--ink);
}
.activity-group:hover button {
  color: var(--mint);
}
.scroll {
  overflow-y: auto;
  overflow-anchor: none;
  overscroll-behavior: contain;
  min-height: 0;
  flex: 1;
  padding: 10px 0 13px;
}
.scroll:focus-visible {
  outline-offset: -3px;
}
.search,
.results {
  padding: 10px 18px;
  border-bottom: 1px solid var(--line);
  background: var(--panel);
}
.results {
  font-size: 14px;
  color: var(--subtle);
  padding-block: 3px;
}
.loading,
.no-messages {
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  gap: 9px;
  padding-inline: 25px;
}
.no-messages {
  min-height: 100%;
  text-align: center;
  color: var(--muted);
  overflow-wrap: anywhere;
}
.no-messages h2 {
  font-size: 20px;
  max-width: 100%;
}
.no-messages .lucide {
  width: 32px;
  height: 32px;
  color: var(--mint);
  margin-bottom: 5px;
}
.date {
  display: flex;
  align-items: center;
  gap: 14px;
  color: var(--muted);
  margin: 15px 22px;
  font: 11px var(--mono);
  letter-spacing: 0.03em;
}
.date::before,
.date::after {
  content: '';
  height: 1px;
  flex: 1;
  background: var(--line);
}
.unread {
  color: var(--mint);
}
.unread::before,
.unread::after {
  background: color-mix(in srgb, var(--mint) 42%, var(--chat-bg));
}
.jump {
  position: absolute;
  right: 22px;
  bottom: 10px;
  border-radius: 40px;
  color: var(--mint);
  box-shadow: 0 5px 20px #06090e87;
}
@media (max-width: 740px) {
  .activity-group {
    min-height: 40px;
    padding-inline: 10px 14px;
  }
  .activity-group time {
    order: 1;
    margin-left: auto;
    margin-right: 0;
  }
  .search,
  .results {
    padding: 7px 10px;
    gap: 6px;
  }
  .search > .lucide {
    display: none;
  }
  .date {
    margin-inline: 14px;
    letter-spacing: 0;
  }
}
</style>
