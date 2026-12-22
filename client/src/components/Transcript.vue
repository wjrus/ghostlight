<script setup lang="ts">
import {
  ArrowDown,
  ArrowLeft,
  ArrowRight,
  ArrowUp,
  Bell,
  Bookmark,
  CalendarDays,
  Images,
  ChevronDown,
  ChevronRight,
  Clock3,
  Hash,
  MessageCircle,
  MessagesSquare,
  Quote,
  Search,
  Terminal,
  Trash2,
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
import PrivateNote from './PrivateNote.vue'
import { useAppearance } from '../useLayout.ts'
import { groupedMessages } from '../layout.ts'
import { validNick, type Chat, type Message } from '../../../contract.ts'
import { errorText, get, post } from '../api.ts'
import { calendarDay, chatKey, mergedMessages, plainText, timestamp } from '../chat.ts'
import { colorClass, extractInputHistory } from '../lounge/helpers.ts'
import type { Preferences } from '../preferences.ts'
import { recentSpeakers } from '../navigation.ts'
import {
  reading,
  timelineRows,
  unreadMessage,
  type Position,
  type ReadingOrigin,
} from '../reading.ts'
import { expiredPreview } from '../usePreview.ts'
import { useSwipe } from '../useMobile.ts'
import type { MobileFilter } from '../mobile.ts'
import { useReading } from '../useReading.ts'
import { pendingSends } from '../pendingSends.ts'
import Formatted from './Formatted.vue'
import ReplyRow from './ReplyRow.vue'
import MessageAction from './MessageAction.vue'
import Modal from './Modal.vue'
import ActivityCalendar from './ActivityCalendar.vue'
import SharedLinks from './SharedLinks.vue'
import { inConversation } from '../history-tools.ts'

const props = defineProps<{
  chat: Chat
  networkId: string
  networkName: string
  ownNick?: string
  revision: number
  readable: boolean
  otherAlertChats?: number
  preferences: Preferences
  bookmarks?: ReadonlySet<number>
  reminders?: ReadonlySet<number>
}>()
const search = defineModel<boolean>('search', { required: true })
const emit = defineEmits<{
  moveMobile: [direction: 1 | -1, filter: MobileFilter]
  channel: [name: string]
  member: [name: string]
  history: [texts: string[]]
  quote: [message: Message]
  bookmark: [message: Message]
  remind: [message: Message]
  erase: [message: Message]
}>()

// The parent keys this component by network and chat.
const address = { networkId: props.networkId, target: props.chat.target }
const saved = reading(chatKey(address))
const origin = shallowRef<ReadingOrigin | undefined>(saved.origin)
const messages = shallowRef<Message[]>(saved.cached?.messages ?? [])
const { lines: pending, start, reconcile, clear: clearPending } = pendingSends(address.target)
watch(messages, reconcile)
const recent = shallowRef(saved.cached?.hasNewer ? [] : recentSpeakers(messages.value))
const searchBox = ref<HTMLInputElement>()
const searchText = ref('')
const browse = ref<'calendar' | 'links'>()
const focusedNick = ref('')
function focusOn(nick: string) {
  focusedNick.value = nick
}
const query = ref('')
// Local search uses the same bounded cursor paging as Catch up.
const searchPages = shallowRef<number[]>([])
const failed = ref('')
const loading = ref(false)
const hasMore = ref(!!saved.cached?.hasMore)
const viewer = ref('')
const selected = shallowRef<Message>()
const canMove = computed(
  () =>
    props.readable &&
    !search.value &&
    !query.value &&
    !loading.value &&
    !viewer.value &&
    !selected.value &&
    !browse.value &&
    !props.chat.history?.sensitive,
)
const swipe = useSwipe(
  () => canMove.value,
  (direction, unreadOnly) => emit('moveMobile', direction, unreadOnly ? 'unread' : 'all'),
)
const nextAlert = computed(() => canMove.value && !!props.otherAlertChats)
const highlight = ref<number>()
const missing = ref(false)
const backlog = ref(false)
const expanded = reactive(new Set<number>())
const collapsed = reactive(new Set<string>())
const through = ref(props.chat.readThrough)
const boundary = ref(saved.cached?.firstUnread)
// Keep the divider stationary even when this window advances the read marker.
const divider = ref<number>()
const clearedThrough = ref(saved.clearedThrough)
const unreadIndex = computed(() =>
  !divider.value || query.value
    ? -1
    : messages.value.findIndex((message) => message.id === divider.value),
)
const appearance = useAppearance()
const grouped = computed(() =>
  appearance.group && !query.value
    ? groupedMessages(messages.value, divider.value, clearedThrough.value)
    : undefined,
)
const timeline = computed<ReturnType<typeof timelineRows>>(() => {
  const group =
    props.chat.kind === 'channel' &&
    props.preferences.collapseActivity &&
    !search.value &&
    !query.value
  if (query.value || search.value) return messages.value.map((message) => ({ message }))
  return timelineRows(
    messages.value,
    unreadIndex.value,
    group ? expanded : undefined,
    collapsed,
    clearedThrough.value,
  )
})
const {
  viewport,
  rendered,
  reservation,
  updateFocus,
  atBottom,
  hasNewer,
  below,
  pauseRead,
  position,
  restore,
  onScroll,
  row,
  visible,
} = useReading(checkRead, save, timeline, clearedThrough, saved.position)
hasNewer.value = !!saved.cached?.hasNewer
pauseRead.value = !!saved.origin && !!saved.position
const unread = computed(() => {
  if (query.value || !props.chat.unread) return
  if (boundary.value && boundary.value > through.value) return boundary.value
  const pending = messages.value.filter(
    (message) => message.id > through.value && unreadMessage(message),
  )
  // A chat's IDs are interleaved with other chats. Never infer that the
  // oldest loaded message is the first unread one across a missing page.
  if (
    !hasMore.value ||
    (messages.value[0]?.id ?? Infinity) <= through.value ||
    (!hasNewer.value && pending.length === props.chat.unread)
  )
    return pending[0]?.id
  return undefined
})
let request: AbortController | undefined
let batch: Message[] = []
let skipped = 0
let batchTimer: number | undefined
let readTimer: number | undefined
let readingNow = false
let beforeSearch: Position | undefined
let retry = () => void fetchPage()
let jumpPending = false
let fetched = saved.cached?.fetched ?? 0

const readableNow = computed(
  () =>
    props.readable &&
    !query.value &&
    !search.value &&
    !loading.value &&
    !failed.value &&
    !viewer.value &&
    !browse.value &&
    !selected.value,
)
const live = computed(() => readableNow.value && atBottom.value && !hasNewer.value)

function canRead() {
  return readableNow.value && !document.hidden && document.hasFocus()
}

async function markThrough(id: number) {
  if (!canRead() || id <= through.value || readingNow) return
  readingNow = true
  try {
    await post('read', { ...address, through: id })
    through.value = Math.max(through.value, id)
  } catch {
    // Keep the unread boundary intact and retry on the next interaction.
    backlog.value = true
  } finally {
    readingNow = false
  }
}

function checkRead() {
  window.clearTimeout(readTimer)
  if (!props.chat.unread || through.value >= props.chat.lastId) {
    backlog.value = false
    return
  }
  if (!canRead() || pauseRead.value) return
  readTimer = window.setTimeout(() => {
    const node = viewport.value
    const id = unread.value
    const first = id && row(id)
    if (!canRead() || !node || pauseRead.value) return
    const view = node.getBoundingClientRect()
    const start = first && first.getBoundingClientRect()
    // Opening a chat at its live edge, jumping to a result or reconnecting
    // must never acknowledge a backlog that was outside the viewport.
    if (!id || !start || start.bottom <= view.top || start.top >= view.bottom) {
      // Keep the bar out of the way for ordinary live traffic.
      backlog.value = true
      return
    }
    const last = atBottom.value
      ? messages.value.at(-1)?.id
      : Number(visible(view.bottom - 1)?.previousElementSibling?.getAttribute('data-message-id'))
    if (last && last >= id) void markThrough(last)
  }, 300)
}

function save() {
  if (query.value || !messages.value.length) return
  saved.save(
    position(),
    {
      messages: messages.value,
      clearedThrough: clearedThrough.value,
      hasMore: hasMore.value,
      hasNewer: hasNewer.value,
      lastId: props.chat.lastId,
      through: props.chat.readThrough,
      revision: props.revision,
      fetched: loading.value || failed.value ? 0 : fetched,
      firstUnread: unread.value,
    },
    origin.value,
  )
}

function activityLabel(open?: boolean, command?: string, joined?: boolean) {
  const details = joined ? 'join details for ' + address.target : 'channel activity'
  return (open ? 'Hide ' : 'Show ') + (command ? command + ' output' : details)
}

async function toggleActivity(message: Message, event: MouseEvent, groupKey?: string) {
  const button = event.currentTarget as HTMLButtonElement
  if (groupKey) {
    if (!collapsed.delete(groupKey)) {
      collapsed.add(groupKey)
      return
    }
  } else {
    if (expanded.delete(message.id)) return
    expanded.add(message.id)
  }
  await nextTick()
  const node = viewport.value
  if (!node || !atBottom.value) return
  const distance = node.scrollHeight - node.clientHeight - node.scrollTop
  if (button.getBoundingClientRect().top < node.getBoundingClientRect().top + distance) onScroll()
}

function append(message: Message) {
  if (query.value || chatKey(message) !== chatKey(address)) return
  // During a slow history fetch or throttled background timers, retain the
  // newest window only. The server still owns the complete transcript.
  if (batch.length >= 500) {
    skipped += batch.length - 400
    batch = batch.slice(-400)
  }
  batch.push(message)
  batchTimer ??= window.setTimeout(flush, 25)
}

function flush() {
  batchTimer = undefined
  if (loading.value || !batch.length) return
  const last = messages.value.at(-1)?.id ?? 0
  const incoming = batch.filter((message) => message.id > last)
  const dropped = (batch[0]?.id ?? 0) > last ? skipped : 0
  batch = []
  skipped = 0
  if (!incoming.length) return
  recent.value = recentSpeakers(incoming, recent.value)
  if (!dropped && (!boundary.value || boundary.value <= through.value)) {
    boundary.value = unread.value ?? incoming.find(unreadMessage)?.id
  }
  if (!atBottom.value) below.value += incoming.length + dropped
  if (
    hasNewer.value ||
    (!atBottom.value && (dropped || messages.value.length + incoming.length > 500))
  ) {
    hasNewer.value = true
    return
  }
  if (dropped) {
    hasMore.value = true
    messages.value = incoming
  } else messages.value = messages.value.concat(incoming)
  if (messages.value.length > 500) {
    messages.value = messages.value.slice(-400)
    hasMore.value = true
  }
  if (atBottom.value)
    void nextTick(() => {
      if (atBottom.value) restore()
    })
}

type Page = 'refresh' | 'older' | 'newer' | 'latest' | 'jump' | 'return'
async function fetchPage(page: Page = 'refresh', location?: Position) {
  const older = page === 'older'
  const newer = page === 'newer'
  if ((older || newer) && loading.value) return
  request?.abort()
  const pending = new AbortController()
  request = pending
  retry = () => void fetchPage(page, location)
  loading.value = true
  failed.value = ''
  missing.value = false
  const params: Record<string, string> = { ...address }
  if (query.value) params.q = query.value
  const pages = !query.value
    ? []
    : older && messages.value[0]
      ? [...searchPages.value, messages.value[0].id]
      : newer
        ? searchPages.value.slice(0, -1)
        : searchPages.value
  const before = pages.at(-1)
  if (before) params.before = String(before)
  else if (older && messages.value[0]) params.before = String(messages.value[0].id)
  else if (newer && messages.value.length && !query.value)
    params.after = String(messages.value.at(-1)!.id)
  else if (location) params.around = String(location.id)
  try {
    const result = await get(
      'history',
      params,
      AbortSignal.any([pending.signal, AbortSignal.timeout(15000)]),
    )
    if (pending.signal.aborted) return
    if (!query.value) {
      if (!older && !result.hasNewer) recent.value = recentSpeakers(result.messages)
      boundary.value = result.firstUnread
      divider.value ??= result.firstUnread
    }
    if (query.value) {
      searchPages.value = pages
      messages.value = result.messages
      hasMore.value = result.hasMore
      hasNewer.value = false
      location = newer && result.messages[0] ? { id: result.messages[0].id, offset: 0 } : undefined
    } else if (older || newer) {
      location = position()
      if (older) {
        messages.value = mergedMessages(result.messages, messages.value)
        hasMore.value = result.hasMore
        if (messages.value.length > 500) {
          messages.value = messages.value.slice(0, 400)
          hasNewer.value = true
        }
      } else {
        messages.value = mergedMessages(messages.value, result.messages)
        hasNewer.value = !!result.hasNewer
        if (messages.value.length > 500) {
          messages.value = messages.value.slice(-400)
          hasMore.value = true
        }
      }
    } else {
      if (page === 'return') {
        origin.value = undefined
        pauseRead.value = false
        highlight.value = undefined
      }
      fetched = Date.now()
      messages.value = result.messages
      hasMore.value = result.hasMore
      hasNewer.value = !!result.hasNewer
      below.value = 0
      if (!query.value && !hasNewer.value) emit('history', extractInputHistory(result.messages, 60))
      if (location) {
        const target = result.messages.find((message) => message.id === location?.id)
        if (!target) {
          missing.value = page === 'jump' || page === 'return'
          highlight.value = undefined
          location =
            hasNewer.value && result.messages[0]
              ? { id: result.messages[0].id, offset: 0 }
              : undefined
        }
      }
    }
    loading.value = false
    await nextTick()
    if (pending.signal.aborted) return
    if (location && (page === 'jump' || !row(location.id))) {
      // A collapsed activity or reply may hide the selected message.
      const id = location.id
      const item = timeline.value.findLast((item) => item.message.id <= id)
      if (item?.groupKey) collapsed.delete(item.groupKey)
      else if (item?.summary) expanded.add(item.message.id)
      await nextTick()
    }
    if (!pending.signal.aborted) {
      if (page === 'jump') pauseRead.value = true
      restore(location)
    }
  } catch (error) {
    if (!pending.signal.aborted) failed.value = errorText(error)
  } finally {
    if (!pending.signal.aborted) {
      loading.value = false
      flush()
    }
  }
}

function newest() {
  origin.value = undefined
  pauseRead.value = false
  highlight.value = undefined
  missing.value = false
  if (query.value || hasNewer.value || loading.value) {
    search.value = false
    query.value = ''
    void fetchPage('latest')
  } else restore()
}

function previewSend(text: string, request: Promise<void>) {
  const through = Math.max(props.chat.lastId, messages.value.at(-1)?.id ?? 0, batch.at(-1)?.id ?? 0)
  if (!start(text, through, request)) return
  search.value = false
  newest()
}

function clearScreen() {
  clearPending()
  // Include queued events and unseen pages, but keep messages that arrive
  // after the command while a fresh live page is on its way.
  clearedThrough.value = Math.max(
    props.chat.lastId,
    messages.value.at(-1)?.id ?? 0,
    batch.at(-1)?.id ?? 0,
  )
  jumpPending = false
  search.value = false
  newest()
  void nextTick(() => {
    if (!loading.value) restore()
  })
}

function jump(id: number) {
  browse.value = undefined
  // Preserve the first origin across several jumps. Local search results
  // have their own scroll position and must not replace the chat's anchor.
  origin.value ??= (query.value ? beforeSearch : position()) ?? 'live'
  pauseRead.value = true
  selected.value = undefined
  query.value = ''
  search.value = false
  highlight.value = id
  void fetchPage('jump', { id, offset: Math.min(90, (viewport.value?.clientHeight ?? 0) / 4) })
}

function returnToReading() {
  if (!origin.value) return
  viewport.value?.focus({ preventScroll: true })
  // Always request the current tail for a live origin. Messages can have
  // arrived while the user was looking at an older page.
  void fetchPage('return', origin.value === 'live' ? undefined : origin.value)
}

function stayHere() {
  viewport.value?.focus({ preventScroll: true })
  origin.value = undefined
  highlight.value = undefined
}

function firstUnread() {
  if (unread.value) jump(unread.value)
  else if (props.chat.unread) {
    jumpPending = true
    if (query.value) search.value = false
    else if (!loading.value) void fetchPage('refresh', position())
  }
}

function applySearch() {
  const value = searchText.value.trim()
  if (!query.value && !value) return
  if (!query.value) {
    save()
    beforeSearch = position()
  }
  highlight.value = undefined
  query.value = value
  searchPages.value = []
  batch = []
  skipped = 0
  messages.value = []
  void fetchPage('refresh', value ? undefined : beforeSearch)
}

function action(name: 'quote' | 'bookmark' | 'remind' | 'erase') {
  const message = selected.value
  if (!message) return
  selected.value = undefined
  if (name === 'quote') {
    search.value = false
    emit('quote', message)
  } else if (name === 'erase') emit('erase', message)
  else if (name === 'bookmark') emit('bookmark', message)
  else emit('remind', message)
}

watch(
  () => props.revision,
  () => void fetchPage('refresh', query.value ? undefined : position()),
)
watch(
  () => props.chat.readThrough,
  (id) => {
    through.value = Math.max(through.value, id)
  },
)
watch(
  [() => props.readable, () => props.chat.unread, viewer, selected, unread, search],
  checkRead,
  { flush: 'post' },
)
watch(viewer, (_, previous) => {
  if (previous.startsWith('blob:')) URL.revokeObjectURL(previous)
})
watch(
  [loading, unread],
  () => {
    if (jumpPending && !loading.value) {
      jumpPending = false
      if (unread.value) jump(unread.value)
    }
  },
  { flush: 'post' },
)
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
  const cache = saved.cached
  if (cache) restore(saved.position)
  if (
    cache &&
    cache.revision === props.revision &&
    (!saved.position || row(saved.position.id)) &&
    cache.lastId === props.chat.lastId &&
    cache.through === props.chat.readThrough &&
    (cache.hasNewer || cache.messages.at(-1)?.id === props.chat.lastId)
  ) {
    divider.value = cache.firstUnread
    if (!cache.hasNewer) emit('history', extractInputHistory(cache.messages, 60))
  } else void fetchPage('refresh', saved.position)
})
onBeforeUnmount(() => {
  clearPending()
  if (viewer.value.startsWith('blob:')) URL.revokeObjectURL(viewer.value)
  save()
  request?.abort()
  window.clearTimeout(readTimer)
  window.clearTimeout(batchTimer)
})
defineExpose({ append, newest, previewSend, clearScreen, jump, firstUnread, live, recent, focusOn })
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
    <div v-if="search" class="search-tools row">
      <button type="button" class="quiet" @click="browse = 'calendar'">
        <CalendarDays /> Go to date
      </button>
      <button type="button" class="quiet" @click="browse = 'links'">
        <Images /> Links &amp; media
      </button>
    </div>
    <div v-if="focusedNick && !query" class="results row">
      <span class="grow truncate" role="status"
        >Focusing on <strong>{{ focusedNick }}</strong>, you and mentions</span
      >
      <button type="button" class="quiet" @click="focusOn('')">Clear focus</button>
    </div>
    <div v-if="origin && !query && !search" class="reading-return row">
      <button
        type="button"
        class="quiet"
        :disabled="loading"
        :title="
          origin === 'live' ? 'Resume following new messages' : 'Restore your previous position'
        "
        @click="returnToReading"
      >
        <ArrowLeft /> Return to reading
      </button>
      <button
        class="icon"
        type="button"
        :disabled="loading"
        aria-label="Dismiss return to reading"
        title="Stay here"
        @click="stayHere"
      >
        <X />
      </button>
    </div>
    <div v-if="query" class="results row">
      <span class="grow truncate"
        >{{ messages.length }}{{ hasMore ? '+' : '' }}
        {{ messages.length === 1 && !hasMore ? 'match' : 'matches' }} for “{{ query }}”</span
      >
      <button class="quiet" type="button" @click="search = false">Back to chat</button>
    </div>
    <div v-else-if="missing" class="results row" role="status">
      <span class="grow">That message is no longer in history.</span>
      <button type="button" class="icon" aria-label="Dismiss" @click="missing = false">
        <X />
      </button>
    </div>
    <div
      v-else-if="chat.unread && readable && (!atBottom || backlog)"
      class="results row unread-tools"
    >
      <button class="quiet" type="button" @click="firstUnread">
        <ArrowUp /> First unread · {{ chat.unread }}
      </button>
      <button class="quiet" type="button" @click="markThrough(chat.lastId)">Mark read</button>
    </div>
    <div
      ref="viewport"
      class="scroll"
      :class="{ seconds: preferences.seconds, monospace: preferences.monospace }"
      role="log"
      tabindex="0"
      :aria-label="chat.kind === 'server' ? networkName : chat.target"
      :aria-live="query || !atBottom ? 'off' : 'polite'"
      :aria-busy="loading"
      @touchstart.passive="swipe.start"
      @touchmove.passive="swipe.track"
      @touchend.passive="swipe.end"
      @touchcancel.passive="swipe.cancel"
      @scroll.passive="onScroll"
    >
      <div v-if="failed" class="loading">
        <p class="alert" role="alert">{{ failed }}</p>
        <button type="button" class="button" @click="retry">Try again</button>
      </div>
      <div v-else-if="loading || hasMore" class="loading">
        <button type="button" class="quiet" :disabled="loading" @click="fetchPage('older')">
          {{ loading ? 'Loading…' : query ? 'Earlier results' : 'Load earlier messages' }}
        </button>
      </div>
      <div
        v-if="
          !loading &&
          !messages.length &&
          !failed &&
          (query || (!pending.length && clearedThrough === undefined))
        "
        class="no-messages"
      >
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
                ? 'Server notices and EPIC5 output will appear here.'
                : 'No messages yet.'
          }}
        </p>
      </div>
      <div ref="rows" class="messages" @focusin="updateFocus" @focusout="updateFocus">
        <div
          v-for="(
            { message, summary, open, command, joined, reply, title, last, groupKey }, i
          ) in timeline"
          :key="message.id"
          :data-message-id="message.id"
          :style="reservation(i, message)"
          :class="{ destination: message.id === highlight, placeholder: !rendered(i, message.id) }"
          :aria-current="message.id === highlight ? 'location' : undefined"
          v-memo="[
            message.id,
            focusedNick,
            ownNick,
            rendered(i, message.id),
            preferences.seconds,
            appearance.clock,
            grouped?.has(message.id),
            preferences.imagePreviews,
            preferences.externalPreviews,
            preferences.linkPreviews,
            preferences.previewsCollapsed,
            timeline[i - 1]?.message.id,
            message.id === divider && !query,
            message.id === highlight,
            bookmarks?.has(message.id),
            reminders?.has(message.id),
            !!query,
            summary,
            open,
            reply?.type,
            reply?.type === 'whois' && reply.nick,
            last,
            groupKey,
          ]"
        >
          <template v-if="rendered(i, message.id)">
            <div
              v-if="
                !i || calendarDay(message.time) !== calendarDay(timeline[i - 1]?.message.time ?? 0)
              "
              class="date"
            >
              {{ calendarDay(message.time) }}
            </div>
            <div v-if="message.id === divider && !query" class="date unread">New messages</div>
            <ReplyRow
              v-if="reply"
              :message="message"
              :line="reply"
              :caption="title"
              :seconds="preferences.seconds"
              :open="open"
              :last="last"
              @toggle="toggleActivity(message, $event, groupKey)"
              @channel="emit('channel', $event)"
            >
              <MessageAction
                :bookmarked="bookmarks?.has(message.id)"
                :reminder="reminders?.has(message.id)"
                @click="selected = message"
              />
            </ReplyRow>
            <div
              v-else-if="summary"
              class="activity-group"
              :class="{ dimmed: focusedNick && !query }"
            >
              <time :datetime="new Date(message.time).toISOString()">{{
                timestamp(message.time, preferences.seconds, appearance.clock === '12h')
              }}</time>
              <span :id="'activity-' + message.id" class="activity-summary">
                <template v-for="(part, index) in summary.split(' · ')" :key="part">
                  {{ index ? ' · ' : '' }}<span>{{ part }}</span>
                </template>
              </span>
              <button
                type="button"
                :aria-label="activityLabel(open, command, joined)"
                :title="activityLabel(open, command, joined)"
                :aria-expanded="open"
                :aria-describedby="'activity-' + message.id"
                @click="toggleActivity(message, $event, groupKey)"
              >
                <ChevronDown v-if="open" /><ChevronRight v-else />
              </button>
            </div>
            <div
              v-if="!reply && (!summary || open)"
              class="line"
              :class="[
                message.kind,
                {
                  own: message.self,
                  dimmed: !query && !inConversation(message, focusedNick, ownNick),
                  highlight: message.highlight && !message.self,
                  'no-nick': !message.nick,
                },
              ]"
            >
              <time
                :datetime="new Date(message.time).toISOString()"
                :title="new Date(message.time).toLocaleString()"
                >{{
                  timestamp(message.time, preferences.seconds, appearance.clock === '12h')
                }}</time
              >
              <span
                v-if="grouped?.has(message.id) && message.id !== highlight"
                class="sr-only grouped-author"
                >{{ message.nick }}</span
              >
              <button
                v-else-if="message.nick && validNick(message.nick)"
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
              <MessageAction
                :bookmarked="bookmarks?.has(message.id)"
                :reminder="reminders?.has(message.id)"
                @click="selected = message"
              />
            </div>
            <button v-if="query" type="button" class="quiet context" @click="jump(message.id)">
              <MessagesSquare /> Show in context
            </button>
          </template>
        </div>
        <template v-if="!query && !hasNewer">
          <div v-for="line in pending" :key="'pending-' + line.key">
            <div class="line own pending-send" :class="line.kind" title="Sending…">
              <time aria-hidden="true">{{
                timestamp(line.time, preferences.seconds, appearance.clock === '12h')
              }}</time>
              <span
                aria-hidden="true"
                class="author nick truncate"
                :class="colorClass(ownNick ?? '')"
                >{{ line.kind === 'action' ? '∗ ' : '' }}{{ ownNick }}</span
              >
              <div class="body" aria-hidden="true">
                <span dir="auto">{{ line.text }}</span>
              </div>
              <span class="sr-only">Sending message…</span>
              <Clock3 aria-hidden="true" />
            </div>
          </div>
        </template>
      </div>
      <div
        v-if="clearedThrough !== undefined && !query && !hasNewer && !failed"
        ref="clearSpace"
        aria-hidden="true"
      ></div>
      <div v-if="query && searchPages.length" class="loading more">
        <button type="button" class="quiet" :disabled="loading" @click="fetchPage('newer')">
          Newer results
        </button>
      </div>
      <div v-else-if="hasNewer && !query" class="loading more">
        <button type="button" class="quiet" :disabled="loading" @click="fetchPage('newer')">
          Load newer messages
        </button>
      </div>
    </div>
    <div v-if="nextAlert || (!atBottom && !query)" class="jumps" :class="{ reserve: atBottom }">
      <button
        v-if="nextAlert"
        type="button"
        class="next-alert jump button"
        @click="emit('moveMobile', 1, 'alerts')"
        :aria-label="'Next chat with alerts · ' + otherAlertChats + ' remaining'"
      >
        <Bell /><span>{{ otherAlertChats && otherAlertChats > 99 ? '99+' : otherAlertChats }}</span>
        <ArrowRight />
      </button>
      <button v-if="!atBottom && !query" type="button" class="jump button" @click="newest">
        <ArrowDown /> {{ below ? below + ' new' : 'Jump to latest' }}
      </button>
    </div>
    <ActivityCalendar
      v-if="browse === 'calendar'"
      :address="address"
      @close="browse = undefined"
      @jump="jump"
      @keydown.esc.stop
    />
    <SharedLinks
      v-else-if="browse === 'links'"
      :address="address"
      :preferences="preferences"
      @close="browse = undefined"
      @jump="jump"
      @view="viewer = $event"
      @keydown.esc.stop
    />
    <Modal v-if="viewer" title="Image viewer" size="large" @keydown.esc.stop @close="viewer = ''">
      <img class="full-image" :src="viewer" alt="Full-size image" referrerpolicy="no-referrer" />
    </Modal>
    <Modal
      v-if="selected"
      title="Message actions"
      size="small"
      @keydown.esc.stop
      @close="selected = undefined"
    >
      <p class="excerpt">
        <strong v-if="selected.nick">{{ selected.nick + ' ' }}</strong>{{
          plainText(selected.text)
        }}
      </p>
      <div class="action-list">
        <button v-if="chat.kind !== 'server'" type="button" class="button" @click="action('quote')">
          <Quote /> Quote in reply
        </button>
        <button type="button" class="button" @click="action('bookmark')">
          <Bookmark /> {{ bookmarks?.has(selected.id) ? 'Remove bookmark' : 'Bookmark message' }}
        </button>
        <PrivateNote
          :item="{
            kind: 'message',
            target: selected.target,
            networkId: selected.networkId,
            messageId: selected.id,
          }"
        />
        <button type="button" class="button" @click="action('remind')">
          <Bell /> {{ reminders?.has(selected.id) ? 'Edit reminder' : 'Remind me' }}
        </button>
        <button type="button" class="quiet danger" @click="action('erase')">
          <Trash2 /> Delete local copy…
        </button>
      </div>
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
/* Keep timestamps, links and media controls legible during speaker focus. */
.messages > :not(.destination) > .dimmed:not(:hover, :focus-within) {
  color: var(--muted);
}
.messages > :not(.destination) > .dimmed:not(:hover, :focus-within) :is(.author, .body) {
  color: inherit;
  font-weight: 400;
}
.search-tools {
  flex-wrap: wrap;
}
.search-tools .lucide {
  width: 16px;
}
.destination :is(.line, .reply-frame) {
  outline: 2px solid var(--mint);
  outline-offset: -2px;
}
.messages > div {
  display: flow-root;
}
.messages .line {
  position: relative;
  padding-right: 36px;
  min-height: 24px;
}
.pending-send {
  opacity: 0.8;
}
.pending-send .body {
  white-space: pre-wrap;
}
.pending-send .lucide {
  position: absolute;
  right: 11px;
  top: 50%;
  transform: translateY(-50%);
  width: 14px;
  height: 14px;
}
@media (prefers-contrast: more), (forced-colors: active) {
  .pending-send {
    opacity: 1;
  }
}
.context .lucide,
.unread-tools .lucide {
  width: 16px;
  height: 16px;
}
@media (hover: hover) {
  .line:not(:hover, :focus-within) .message-action:not(.saved) {
    opacity: 0;
  }
}
.excerpt {
  display: -webkit-box;
  -webkit-line-clamp: 4;
  -webkit-box-orient: vertical;
  overflow: hidden;
  overflow-wrap: anywhere;
  margin-bottom: 16px;
  color: var(--subtle);
}
.excerpt strong {
  margin-inline-end: 0.5em;
  color: var(--ink);
}
.action-list > .danger {
  margin-top: 12px;
  padding-inline: 16px;
  justify-self: start;
}
.context {
  color: var(--mint);
  margin: 0 12px 8px;
  font-size: 13px;
}
.unread-tools,
.reading-return {
  justify-content: space-between;
}
.reading-return {
  padding: 3px 12px;
  background: var(--panel);
  border-bottom: 1px solid var(--line);
}
.reading-return .quiet {
  color: var(--mint);
}
.more {
  padding-bottom: 48px;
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
  padding: var(--row-padding) 36px var(--row-padding) 18px;
  min-height: 30px;
  color: var(--event);
  font-size: max(13px, var(--font-size) - 1px);
}
.activity-group time {
  flex: none;
}
.activity-summary {
  min-width: 0;
  overflow-wrap: anywhere;
  text-wrap: balance;
}
.activity-summary span {
  display: inline-block;
  max-width: 100%;
}
.activity-group button {
  margin-left: 4px;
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
.search-tools,
.results {
  padding: 10px 18px;
  border-bottom: 1px solid var(--line);
  background: var(--panel);
}
.search-tools,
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
.jumps {
  position: absolute;
  left: 12px;
  right: 22px;
  bottom: 10px;
  display: flex;
  align-items: center;
  justify-content: flex-end;
  pointer-events: none;
  gap: 6px;
}
.jumps.reserve {
  position: static;
  padding: 0 12px;
}
.jump {
  pointer-events: auto;
  border-radius: 40px;
  color: var(--mint);
  box-shadow: 0 5px 20px #06090e87;
}
.next-alert {
  margin-right: auto;
  font-size: 14px;
  white-space: nowrap;
}
.next-alert span {
  color: var(--mint-dark);
  background: var(--mint);
  min-width: 21px;
  padding: 1px 5px;
  border-radius: 999px;
  font-size: 13px;
  font-weight: 700;
}
@media (max-width: 800px) {
  /* Floating over a short line on a phone can obscure most of the message. */
  .jumps {
    position: static;
    padding: 4px 10px 0;
  }
  .jump {
    padding-inline: 10px;
    font-size: 14px;
  }
  :global(.chat:has(.composer:focus-within) .next-alert) {
    display: none;
  }
}
@container chat (max-height: 460px) {
  :global(.chat:has(.composer:focus-within) .jumps) {
    display: none;
  }
  .date {
    margin-block: 6px;
  }
  .scroll {
    padding-block: 4px;
  }
}
@media (max-width: 740px) {
  .activity-group {
    min-height: 40px;
    padding-left: 13px;
  }
  .messages .line {
    min-height: 32px;
  }
  .search,
  .search-tools,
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
