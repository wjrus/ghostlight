<script setup lang="ts">
import { ArrowDown, ArrowLeft, RotateCw } from '@lucide/vue'
import { computed, nextTick, onBeforeUnmount, onMounted, ref, shallowRef, watch } from 'vue'
import type { Message, Network, SavedSearch } from '../../../contract.ts'
import { get, errorText } from '../api.ts'
import { fold } from '../chat.ts'
import { parseFilters } from '../inbox.ts'
import { savedParams, watchAddress } from '../watch-ui.ts'
import SearchLine from './SearchLine.vue'

const props = defineProps<{ search: SavedSearch; networks: Network[]; revision: number }>()
const emit = defineEmits<{ back: []; jump: [item: Message] }>()
const names = computed(() => new Map(props.networks.map((item) => [item.id, item.name])))
const filters = computed(() => parseFilters(props.search.query))
const rows = shallowRef<Message[]>([])
const pane = ref<HTMLElement>()
const cursors = shallowRef<number[]>([])
const more = ref(false)
const following = ref(true)
const loading = ref(false)
const problem = ref('')
const date = new Intl.DateTimeFormat([], {
  month: 'short',
  day: 'numeric',
  hour: 'numeric',
  minute: '2-digit',
})
let timer: number | undefined
let stale = false
let request: AbortController | undefined
function scroll() {
  const log = pane.value
  if (!log || cursors.value.length || (loading.value && !rows.value.length)) return
  following.value = log.scrollHeight - log.scrollTop - log.clientHeight <= 20
  if (following.value && stale) schedule()
}

async function load(action: 'live' | 'older' | 'newer' | 'refresh' = 'live') {
  if (action === 'refresh' && (!following.value || document.hidden || request)) return
  clearTimeout(timer)
  timer = undefined
  request?.abort()
  const task = (request = new AbortController())
  const before = rows.value[0]?.id
  const pages =
    action === 'older' && before
      ? [...cursors.value, before]
      : action === 'newer'
        ? cursors.value.slice(0, -1)
        : []
  loading.value = true
  stale = false
  problem.value = ''
  try {
    const result = await get(
      'search',
      savedParams(props.search, pages.at(-1)),
      AbortSignal.any([task.signal, AbortSignal.timeout(15000)]),
    )
    if (task.signal.aborted) return
    if (action === 'refresh' && !following.value) {
      stale = true
      return
    }
    const prior = rows.value
    const latest = result.messages.reverse()
    if (
      action === 'refresh' &&
      latest.length === prior.length &&
      latest.every((m, i) => m.id === prior[i]?.id)
    )
      return
    rows.value = latest
    cursors.value = pages
    more.value = result.hasMore && latest.length > 0
    following.value = !pages.length && action !== 'newer'
    await nextTick()
    if (task.signal.aborted) return
    const log = pane.value
    if (log) {
      log.scrollTop = action === 'newer' ? 0 : log.scrollHeight
      if (!pages.length) scroll()
    }
  } catch (error) {
    if (!task.signal.aborted) problem.value = errorText(error)
  } finally {
    if (request === task) {
      request = undefined
      loading.value = false
      if (stale && following.value) schedule()
    }
  }
}

// A bounded, trailing refresh keeps the server authoritative for operators
// and filtering. Stop refreshing when the reader leaves the live edge.
function schedule() {
  stale = true
  if (!following.value || document.hidden || request) return
  timer ??= window.setTimeout(() => {
    timer = undefined
    void load('refresh')
  }, 700)
}
function append(item: Message) {
  if (props.search.networkId && props.search.networkId !== item.networkId) return
  const { from, in: target } = filters.value
  if (from && fold(from) !== fold(item.nick)) return
  if (target && fold(target) !== fold(item.target)) return
  schedule()
}
function open(item: Message) {
  if (watchAddress(props.networks, item)) emit('jump', item)
  else problem.value = 'That chat is closed.'
}
watch(() => props.revision, schedule)
onMounted(() => {
  document.addEventListener('visibilitychange', schedule)
  void load()
})
onBeforeUnmount(() => {
  request?.abort()
  request = undefined
  clearTimeout(timer)
  document.removeEventListener('visibilitychange', schedule)
})
defineExpose({ append })
</script>
<template>
  <div class="saved-channel">
    <div class="row">
      <button class="icon" type="button" aria-label="Back to saved searches" @click="emit('back')">
        <ArrowLeft />
      </button>
      <div class="grow">
        <h3 class="truncate">{{ search.name }}</h3>
        <p class="small truncate">
          {{ search.networkId ? names.get(search.networkId) : 'All networks' }} · {{ search.query }}
        </p>
      </div>
      <button
        class="icon"
        type="button"
        aria-label="Refresh saved search"
        :disabled="loading"
        @click="load()"
      >
        <RotateCw />
      </button>
    </div>
    <p v-if="problem" class="alert" role="alert">{{ problem }}</p>
    <div
      ref="pane"
      class="matches"
      role="log"
      tabindex="0"
      :aria-label="search.name"
      :aria-live="following ? 'polite' : 'off'"
      :aria-busy="loading"
      @scroll.passive="scroll"
    >
      <button type="button" v-if="more" class="quiet" :disabled="loading" @click="load('older')">
        Earlier matches
      </button>
      <button v-for="item in rows" :key="item.id" type="button" class="entry" @click="open(item)">
        <span class="row">
          <strong class="truncate grow">{{ item.target }} · {{ names.get(item.networkId) }}</strong>
          <time class="small">{{ date.format(item.time) }}</time>
        </span>
        <b v-if="item.nick">{{ item.nick + ' ' }}</b>
        <SearchLine :text="item.text" :phrase="filters.text" />
      </button>
      <p class="small empty" role="status" v-if="!rows.length && !problem">
        {{ loading ? 'Searching…' : 'New matches will appear here.' }}
      </p>
      <button
        type="button"
        v-if="cursors.length"
        class="quiet"
        :disabled="loading"
        @click="load('newer')"
      >
        Newer matches
      </button>
    </div>
    <div class="row foot">
      <span class="small grow"
        >{{ following ? 'Following live' : 'Updates paused' }} · Open a match to read in
        context.</span
      >
      <button class="quiet" v-if="!following" type="button" @click="load()">
        <ArrowDown /> Latest
      </button>
    </div>
  </div>
</template>
<style scoped>
.saved-channel {
  display: flex;
  flex-direction: column;
  min-width: 0;
  gap: 10px;
}
h3 {
  font-size: 16px;
}
.matches {
  overflow: auto;
  height: min(510px, 52dvh);
  background: var(--chat-bg);
  border-radius: var(--round);
  overflow-anchor: none;
  overscroll-behavior: contain;
}
.entry {
  width: 100%;
  padding: 10px 13px;
  text-align: left;
  overflow-wrap: anywhere;
  display: block;
}
.entry + .entry {
  border-top: 1px solid var(--line);
}
.entry:hover {
  background: var(--raised);
}
.entry strong,
.foot button {
  color: var(--mint);
}
.entry time {
  white-space: nowrap;
}
.entry .row {
  margin-bottom: 3px;
}
.empty {
  padding: 20px;
}
</style>
