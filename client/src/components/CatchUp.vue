<script setup lang="ts">
import {
  ArrowRight,
  ListPlus,
  Quote,
  SlidersHorizontal,
  ArrowUp,
  Bell,
  Bookmark,
  Check,
  ChevronDown,
  ChevronUp,
  RotateCw,
  Search,
} from '@lucide/vue'
import { computed, nextTick, ref, shallowRef, watch } from 'vue'
import type { Message, Network, ReadingList } from '../../../contract.ts'
import { get, errorText } from '../api.ts'
import { parseFilters, modes } from '../inbox.ts'
import { useInbox } from '../useInbox.ts'
import SearchLine from './SearchLine.vue'
import SearchFilters from './SearchFilters.vue'
import { timestamp, chatAt } from '../chat.ts'
import Modal from './Modal.vue'

const props = defineProps<{
  networks: Network[]
  list: ReadingList
  revision: number
  search: boolean
  problem: string
}>()
const emit = defineEmits<{
  close: []
  summary: []
  notes: []
  quote: [message: Message]
  saveSearch: [value: { query: string; networkId?: string }]
  jump: [message: Message]
  bookmark: [message: Message]
  remind: [message: Message]
  handle: [message: Message, handled: boolean]
}>()
const {
  mode,
  network,
  query,
  unread,
  busy,
  error,
  more,
  index,
  matches,
  incoming,
  stale,
  inbox,
  personal,
  reader,
  results,
  selected,
  previous,
  params,
  load,
  append,
  markRead,
  move,
} = useInbox(props)
defineExpose({ append })
const filtersOpen = ref(false)
const phrase = computed(() => parseFilters(query.value).text)
const activeRow = ref<HTMLElement>()
const context = shallowRef<Message[]>([])
const done = shallowRef<Message>()
function handle(item: Message) {
  const dismissed = props.list.handled.includes(item.id)
  done.value = dismissed ? undefined : item
  emit('handle', item, !dismissed)
}
watch([mode, network, query, unread], () => {
  done.value = undefined
})
function apply(queryText: string) {
  filtersOpen.value = false
  query.value = queryText
}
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
function keyboard(event: KeyboardEvent) {
  if (
    event.target instanceof HTMLSelectElement ||
    event.isComposing ||
    event.altKey ||
    event.ctrlKey ||
    event.metaKey ||
    event.shiftKey ||
    activeRow.value?.contains(event.target as Node)
  )
    return
  if (['ArrowDown', 'ArrowUp'].includes(event.key)) {
    event.preventDefault()
    move(event.key === 'ArrowDown' ? 1 : -1)
    if (matches.value?.contains(event.target as Node))
      void nextTick(() =>
        matches.value
          ?.querySelector<HTMLElement>('[aria-current=true]')
          ?.focus({ preventScroll: true }),
      )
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
        <button type="button" class="quiet" @click="emit('summary')">While you were away</button>
        <button type="button" class="quiet" @click="emit('notes')">Private notes</button>
      </div>
      <div class="filters row">
        <div class="search row grow">
          <Search /><input
            class="grow"
            type="search"
            aria-label="Search messages"
            maxlength="256"
            placeholder="Search messages…"
            :autofocus="search"
            autocomplete="off"
            v-model="query"
          /><button
            type="button"
            class="icon small-icon"
            aria-label="Search filters"
            title="Search filters"
            @click="filtersOpen = true"
          >
            <SlidersHorizontal />
          </button>
        </div>
        <select aria-label="Filter by network" class="control" v-model="network">
          <option value="">All networks</option>
          <option v-for="net in networks" :key="net.id" :value="net.id">{{ net.name }}</option>
        </select>
        <label v-if="inbox" class="check"><input type="checkbox" v-model="unread" />Unread</label>
        <button
          type="button"
          class="icon"
          v-if="mode === 'all'"
          aria-label="Save search"
          title="Save search"
          :disabled="!query.trim()"
          @click="emit('saveSearch', { query: query.trim(), networkId: network || undefined })"
        >
          <ListPlus />
        </button>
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
      <div
        class="updates row"
        aria-live="polite"
        v-if="incoming || stale || (done && params?.unhandled && list.handled.includes(done.id))"
      >
        <button
          class="quiet"
          type="button"
          v-if="incoming || stale"
          :disabled="busy"
          @click="load()"
        >
          <ArrowUp />{{
            stale
              ? 'Refresh after reconnect'
              : incoming === 1
                ? '1 new message'
                : incoming + ' new messages'
          }}
        </button>
        <button
          class="quiet"
          type="button"
          v-if="done && params?.unhandled && list.handled.includes(done.id)"
          @click="handle(done)"
        >
          Undo dismissal
        </button>
      </div>
      <p class="small tips" v-else-if="mode === 'all' && !query">
        Combine words with from:nick, in:#channel, has:image, has:mention, after:YYYY-MM-DD or
        before:YYYY-MM-DD (UTC).
      </p>
      <p class="alert" v-if="error || problem" role="alert">{{ error || problem }}</p>
      <div class="panes">
        <div ref="matches" class="results" :aria-busy="busy">
          <button
            type="button"
            v-if="previous"
            class="quiet"
            :disabled="busy"
            @click="load('newer')"
          >
            Newer results
          </button>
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
              ><SearchLine :nick="item.nick" :text="item.text" :phrase="phrase" short
            /></span>
            <small v-if="mode === 'reminders' && reader.get(item.id)"
              >Due {{ date.format(reader.get(item.id)) }}</small
            >
          </button>
          <p v-if="busy" role="status" class="small">Searching…</p>
          <button v-else-if="more" class="quiet" type="button" @click="load('older')">
            Older results
          </button>
        </div>
        <div v-if="selected" class="conversation">
          <div class="row tools">
            <strong class="grow truncate">{{ selected.target }}</strong>
            <span class="small counter" aria-live="polite" aria-atomic="true"
              >{{ index + 1 }} / {{ results.length }}{{ more ? '+' : '' }}</span
            >
            <button
              v-if="params?.unread"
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
              :disabled="busy || (!previous && index === 0)"
              @click="move(-1)"
            >
              <ChevronUp />
            </button>
            <button
              class="icon"
              type="button"
              :aria-label="params?.unread ? 'Next unread' : 'Next result'"
              :disabled="busy || (!more && index + 1 >= results.length)"
              @click="move(1)"
            >
              <ChevronDown />
            </button>
          </div>
          <div
            class="nearby"
            ref="activeRow"
            role="region"
            tabindex="0"
            aria-label="Conversation context"
          >
            <p
              v-for="item in context"
              :key="item.id"
              :class="{ selected: item.id === selected.id }"
            >
              <small>{{ timestamp(item.time, false) }}</small>
              <SearchLine :nick="item.nick" :text="item.text" :phrase="phrase" />
            </p>
          </div>
          <div class="row tools actions">
            <button
              type="button"
              v-if="
                open &&
                selected.target !== '*' &&
                ['message', 'action', 'notice'].includes(selected.kind)
              "
              class="icon"
              aria-label="Quote in reply"
              title="Quote in reply"
              @click="emit('quote', selected)"
            >
              <Quote />
            </button>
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
              :title="
                list.handled.includes(selected.id)
                  ? 'Restore this alert'
                  : 'Dismiss this alert without changing your reading position'
              "
              @click="handle(selected)"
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
        <div v-else-if="!busy && !more && !previous && !error" class="empty" role="status">
          <Check /><strong>{{ params?.unread && !query ? 'All caught up' : 'No results' }}</strong>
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
  <SearchFilters v-if="filtersOpen" :query="query" @close="filtersOpen = false" @apply="apply" />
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
  flex-wrap: wrap;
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
  border: 1px solid var(--control-edge);
  border-radius: var(--round);
  padding: 6px 10px;
}
.updates {
  justify-content: center;
  background: var(--highlight);
  color: var(--mint);
  flex-wrap: wrap;
  gap: 4px;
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
.results button:focus-visible {
  outline-offset: -3px;
}
.results button:hover {
  background: var(--raised);
}
.results b {
  color: var(--mint);
}
small {
  font-size: 12px;
  color: var(--muted);
  font-variant-numeric: tabular-nums;
}
.counter {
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
.nearby small {
  margin-inline-end: 0.55em;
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
@media (min-width: 721px) and (max-width: 920px) {
  .modes .quiet {
    padding-inline: 4px;
    font-size: 13px;
  }
}
@media (max-width: 720px) {
  .panes {
    grid-template-columns: 100%;
    grid-template-rows: fit-content(36%) minmax(0, 1fr);
    min-height: 290px;
  }
  .catch {
    overflow-y: auto;
  }
  .tools,
  .filters,
  .modes {
    flex-shrink: 0;
    padding: 6px 10px;
  }
  .filters {
    gap: 6px;
  }
  .filters .search {
    flex-basis: 100%;
    padding-block: 4px;
  }
  .filters select {
    flex: 1;
    max-width: 100%;
    padding-block: 5px;
    min-height: 38px;
  }
  .modes {
    display: grid;
    grid-template-columns: minmax(0, 1fr) minmax(0, 1.25fr) minmax(0, 1fr);
    gap: 2px;
  }
  .modes .quiet {
    font-size: 13px;
    padding: 4px 2px;
    min-height: 32px;
  }
  .counter {
    position: absolute;
    clip-path: inset(50%);
    width: 1px;
    height: 1px;
    overflow: hidden;
  }
  .updates .quiet {
    padding: 5px 8px;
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
@media (max-width: 365px) {
  .actions {
    gap: 2px;
  }
  .actions .quiet,
  .actions .button {
    padding-inline: 7px;
    gap: 4px;
  }
}
</style>
