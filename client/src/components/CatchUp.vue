<script setup lang="ts">
import {
  ArrowRight,
  Bell,
  Bookmark,
  Check,
  ChevronDown,
  ChevronUp,
  RotateCw,
  Search,
} from '@lucide/vue'
import { computed, nextTick, onBeforeUnmount, ref, shallowRef, watch } from 'vue'
import type { Message, Network, ReadingList } from '../../../contract.ts'
import { get, post, errorText } from '../api.ts'
import { plainText, timestamp, chatAt, chatKey } from '../chat.ts'
import Modal from './Modal.vue'

const props = defineProps<{
  networks: Network[]
  list: ReadingList
  search: boolean
  problem: string
}>()
const emit = defineEmits<{
  close: []
  jump: [message: Message]
  bookmark: [message: Message]
  remind: [message: Message]
  handle: [message: Message, handled: boolean]
}>()
const modes = {
  attention: 'Inbox',
  mentions: 'Mentions',
  dm: 'Direct',
  all: 'Search',
  saved: 'Saved',
  reminders: 'Reminders',
}
type Mode = keyof typeof modes
const mode = ref<Mode>(props.search ? 'all' : 'attention')
const network = ref('')
const query = ref('')
const unread = ref(true)
const results = shallowRef<Message[]>([])
const context = shallowRef<Message[]>([])
const busy = ref(false)
const error = ref('')
const more = ref(false)
const index = ref(0)
const selected = computed(() => results.value[index.value])
const activeRow = ref<HTMLElement>()
const matches = ref<HTMLElement>()
const personal = computed(() => mode.value === 'saved' || mode.value === 'reminders')
const inbox = computed(() => !personal.value && mode.value !== 'all')
const ids = computed(() =>
  mode.value === 'saved'
    ? props.list.bookmarks.join(',')
    : mode.value === 'reminders'
      ? props.list.reminders.map((item) => item.id).join(',')
      : '',
)
const reader = computed(() => new Map(props.list.reminders.map((item) => [item.id, item.due])))
const names = computed(() => new Map(props.networks.map((n) => [n.id, n.name])))
const date = new Intl.DateTimeFormat([], {
  month: 'short',
  day: 'numeric',
  hour: 'numeric',
  minute: '2-digit',
})
const open = computed(() => {
  const item = selected.value
  const owner = item && props.networks.find((n) => n.id === item.networkId)
  return !!owner && !!chatAt(owner, item.target)
})
let pending: AbortController | undefined
let timer: number
async function load(append = false) {
  clearTimeout(timer)
  pending?.abort()
  const request = (pending = new AbortController())
  busy.value = true
  error.value = ''
  try {
    if (personal.value && !ids.value) {
      results.value = []
      more.value = false
      return
    }
    const params: Record<string, string> = {
      q: query.value.trim(),
      mode: personal.value ? 'all' : mode.value,
    }
    if (network.value) params.networkId = network.value
    if (personal.value) params.ids = ids.value
    if (inbox.value && unread.value) {
      params.unread = '1'
      params.unhandled = '1'
    }
    if (append && results.value.length) params.before = String(results.value.at(-1)!.id)
    const page = await get(
      'search',
      params,
      AbortSignal.any([request.signal, AbortSignal.timeout(15000)]),
    )
    if (request.signal.aborted) return
    results.value = append ? results.value.concat(page.messages) : page.messages
    more.value = page.hasMore
    if (mode.value === 'reminders')
      results.value.sort((a, b) => (reader.value.get(a.id) ?? 0) - (reader.value.get(b.id) ?? 0))
    if (!append) {
      index.value = 0
      matches.value?.scrollTo(0, 0)
    }
  } catch (e) {
    if (!request.signal.aborted) error.value = errorText(e)
  } finally {
    if (!request.signal.aborted) busy.value = false
  }
}
watch(
  [mode, network, query, unread, ids],
  () => {
    clearTimeout(timer)
    pending?.abort()
    results.value = []
    more.value = false
    busy.value = true
    timer = window.setTimeout(() => void load(), query.value ? 240 : 0)
  },
  { immediate: true },
)
onBeforeUnmount(() => {
  clearTimeout(timer)
  pending?.abort()
})
watch(selected, async (item, _, cleanup) => {
  context.value = item ? [item] : []
  if (!item || !open.value) return
  const request = new AbortController()
  cleanup(() => request.abort())
  try {
    const page = await get(
      'history',
      { networkId: item.networkId, target: item.target, around: String(item.id) },
      AbortSignal.any([request.signal, AbortSignal.timeout(15000)]),
    )
    if (request.signal.aborted) return
    const at = page.messages.findIndex((m) => m.id === item.id)
    if (at >= 0) context.value = page.messages.slice(Math.max(0, at - 7), at + 8)
    await nextTick()
    activeRow.value?.querySelector('.selected')?.scrollIntoView({ block: 'center' })
  } catch (e) {
    if (!request.signal.aborted) error.value = errorText(e)
  }
})
async function markRead() {
  const item = selected.value
  if (!item || busy.value) return
  error.value = ''
  try {
    await post('read', { networkId: item.networkId, target: item.target, through: item.id })
    if (!unread.value || !inbox.value) return
    results.value = results.value.filter(
      (row) => row.id > item.id || chatKey(row) !== chatKey(item),
    )
    index.value = Math.max(0, Math.min(index.value, results.value.length - 1))
  } catch (e) {
    error.value = errorText(e)
  }
}
function move(direction: number) {
  index.value = Math.max(0, Math.min(results.value.length - 1, index.value + direction))
  void nextTick(() => matches.value?.children[index.value]?.scrollIntoView({ block: 'nearest' }))
}
function keyboard(event: KeyboardEvent) {
  if (event.target instanceof HTMLSelectElement || event.isComposing) return
  if (['ArrowDown', 'ArrowUp'].includes(event.key)) {
    event.preventDefault()
    move(event.key === 'ArrowDown' ? 1 : -1)
  }
  if (
    event.key === 'Enter' &&
    event.target instanceof HTMLInputElement &&
    event.target.type === 'search' &&
    selected.value &&
    open.value
  ) {
    event.preventDefault()
    emit('jump', selected.value)
  }
}
watch(
  () => props.list.handled,
  (ids) => {
    if (!inbox.value || !unread.value) return
    results.value = results.value.filter((item) => !ids.includes(item.id))
    index.value = Math.max(0, Math.min(index.value, results.value.length - 1))
  },
)
</script>
<template>
  <Modal title="Catch up" size="themes" @close="emit('close')">
    <div class="catch" @keydown="keyboard">
      <div class="modes row">
        <button
          type="button"
          v-for="(label, key) in modes"
          :key="key"
          class="quiet"
          :aria-pressed="mode === key"
          @click="mode = key"
        >
          {{ label }}
        </button>
      </div>
      <div class="filters row">
        <label class="search row grow"
          ><Search /><input
            class="grow"
            type="search"
            aria-label="Search messages"
            maxlength="256"
            placeholder="Search messages…"
            autofocus
            autocomplete="off"
            v-model="query"
        /></label>
        <select aria-label="Filter by network" class="control" v-model="network">
          <option value="">All networks</option>
          <option v-for="net in networks" :key="net.id" :value="net.id">{{ net.name }}</option>
        </select>
        <label v-if="inbox" class="check"><input type="checkbox" v-model="unread" />Unread</label>
        <button
          class="icon"
          type="button"
          aria-label="Refresh results"
          :disabled="busy"
          @click="load()"
        >
          <RotateCw />
        </button>
      </div>
      <p class="small tips" v-if="mode === 'all'">
        Combine words with from:nick, in:#channel, has:image, has:mention, after:YYYY-MM-DD or
        before:YYYY-MM-DD (UTC).
      </p>
      <p class="alert" v-if="error || problem" role="alert">{{ error || problem }}</p>
      <div class="panes">
        <div ref="matches" class="results">
          <button
            v-for="(item, i) in results"
            type="button"
            :key="item.id"
            :aria-current="selected?.id === item.id"
            @click="index = i"
            @dblclick="open && emit('jump', item)"
          >
            <span class="row"
              ><b class="grow truncate">{{ item.target }} · {{ names.get(item.networkId) }}</b
              ><small>{{ date.format(item.time) }}</small></span
            >
            <span class="truncate"
              >{{ item.nick ? item.nick + '  ' : '' }}{{ plainText(item.text) }}</span
            >
            <small v-if="mode === 'reminders' && reader.get(item.id)"
              >Due {{ date.format(reader.get(item.id)) }}</small
            >
          </button>
          <p v-if="busy" role="status" class="small">Searching…</p>
          <button v-else-if="more" class="quiet" type="button" @click="load(true)">
            Older results
          </button>
        </div>
        <div v-if="selected" class="conversation">
          <div class="row tools">
            <strong class="grow truncate">{{ selected.target }}</strong>
            <button
              v-if="inbox && unread"
              type="button"
              class="quiet"
              title="Mark this chat read through this message"
              @click="markRead"
            >
              Read to here
            </button>
            <button
              class="icon"
              type="button"
              aria-label="Previous result"
              :disabled="index === 0"
              @click="move(-1)"
            >
              <ChevronUp />
            </button>
            <button
              class="icon"
              type="button"
              :aria-label="inbox && unread ? 'Next unread' : 'Next result'"
              :disabled="index + 1 >= results.length"
              @click="move(1)"
            >
              <ChevronDown />
            </button>
          </div>
          <div class="nearby" ref="activeRow" tabindex="0" aria-label="Conversation context">
            <p
              v-for="item in context"
              :key="item.id"
              :class="{ selected: item.id === selected.id }"
            >
              <small>{{ timestamp(item.time, false) }}</small> <b>{{ item.nick }}</b>
              {{ plainText(item.text) }}
            </p>
          </div>
          <div class="row tools actions">
            <button
              type="button"
              class="icon"
              aria-label="Save message"
              :aria-pressed="list.bookmarks.includes(selected.id)"
              @click="emit('bookmark', selected)"
            >
              <Bookmark />
            </button>
            <button
              type="button"
              class="icon"
              aria-label="Remind me"
              :aria-pressed="reader.has(selected.id)"
              @click="emit('remind', selected)"
            >
              <Bell />
            </button>
            <button
              v-if="inbox"
              type="button"
              class="quiet"
              title="Hide this result from the unread inbox"
              @click="emit('handle', selected, !list.handled.includes(selected.id))"
            >
              <Check />{{ list.handled.includes(selected.id) ? 'Undo' : 'Done' }}
            </button>
            <button
              type="button"
              class="button primary"
              :disabled="!open"
              @click="emit('jump', selected)"
            >
              {{ open ? 'Open chat' : 'Closed chat' }}<ArrowRight />
            </button>
          </div>
        </div>
        <div v-else-if="!busy && !more && !error" class="empty" role="status">
          <Check /><strong>{{ inbox && unread ? 'All caught up' : 'No results' }}</strong>
          <span class="small">{{
            mode === 'attention'
              ? 'Mentions, highlights and direct messages appear here.'
              : personal
                ? 'Use the actions on a message to add it here.'
                : 'Try another filter or network.'
          }}</span>
        </div>
      </div>
    </div>
  </Modal>
</template>
<style scoped>
.catch,
.conversation {
  display: flex;
  flex-direction: column;
  min-height: 0;
  flex: 1;
}
.modes {
  overflow: auto;
  flex: none;
  padding: 10px 16px 4px;
  gap: 4px;
}
.modes button {
  flex: none;
}
[aria-pressed='true'],
.selected,
.results [aria-current='true'] {
  color: var(--mint);
  background: var(--highlight);
}
.filters {
  padding: 8px 18px 14px;
  flex-wrap: wrap;
}
.filters select {
  width: auto;
  max-width: 36%;
}
.search {
  min-width: 120px;
  border: 1px solid var(--edge);
  border-radius: var(--round);
  padding: 9px 10px;
}
.search:focus-within {
  border-color: var(--mint);
}
.search input {
  background: transparent;
  color: var(--text);
  border: 0;
  outline: none;
  font: inherit;
  width: 100%;
  min-width: 0;
}
.tips {
  padding: 0 20px 12px;
}
.panes {
  flex: 1;
  min-height: 0;
  display: grid;
  grid-template-columns: 37% minmax(0, 1fr);
  grid-template-rows: minmax(0, 1fr);
  border-top: 1px solid var(--line);
}
.results,
.nearby {
  overflow: auto;
  overscroll-behavior: contain;
}
.results {
  border-right: 1px solid var(--line);
  padding: 6px;
}
.results button {
  width: 100%;
  display: grid;
  text-align: left;
  grid-template-columns: minmax(0, 1fr);
  gap: 4px;
  padding: 12px;
  border-radius: var(--round);
  font-size: 14px;
}
.results button:hover {
  background: var(--raised);
}
.results b,
.nearby b {
  color: var(--mint);
}
small {
  font-size: 12px;
  color: var(--muted);
  font-variant-numeric: tabular-nums;
}
.tools {
  padding: 10px 16px;
  gap: 5px;
}
.nearby {
  flex: 1;
  background: var(--chat-bg);
  padding: 12px;
}
.nearby p {
  padding: 6px 10px;
  line-height: 1.5;
  overflow-wrap: anywhere;
  border-left: 3px solid transparent;
  font-size: 14px;
  color: var(--text);
}
.nearby .selected {
  border-color: var(--mint);
  padding-block: 12px;
}
.empty {
  margin: auto;
  text-align: center;
  display: grid;
  gap: 12px;
  justify-items: center;
  max-width: 260px;
  grid-column: 1/-1;
  grid-row: 1;
  pointer-events: none;
  padding: 12px;
}
.empty svg {
  color: var(--mint);
}
@media (max-width: 720px) {
  .panes {
    grid-template-columns: 100%;
    grid-template-rows: minmax(0, 36%) minmax(0, 1fr);
  }
  .tools,
  .filters,
  .modes {
    padding: 6px 10px;
  }
  .filters {
    display: grid;
    grid-template-columns: minmax(0, 1fr) auto auto;
    gap: 6px;
  }
  .filters .search {
    grid-column: 1/-1;
  }
  .filters select {
    max-width: 100%;
    padding-block: 5px;
  }
  .filters .icon {
    grid-column: 3;
    grid-row: 2;
  }
  .modes {
    flex-wrap: wrap;
    gap: 2px;
  }
  .modes .quiet {
    font-size: 13px;
    padding: 4px 6px;
    min-height: 32px;
  }
  .results {
    border-right: 0;
    border-bottom: 1px solid var(--line);
  }
  .results button,
  .nearby {
    padding: 7px;
  }
  .empty {
    grid-row: 1/-1;
  }
  .actions {
    justify-content: space-between;
    flex-wrap: wrap;
  }
}
</style>
