import { computed, nextTick, onBeforeUnmount, ref, shallowRef, watch } from 'vue'
import type { Message, Network, ReadingList } from '../../contract.ts'
import { get, post, errorText } from './api.ts'
import { chatKey } from './chat.ts'
import { eligible, readPositions, searchParams, visibleResults, type Mode } from './inbox.ts'

interface Source {
  networks: Network[]
  list: ReadingList
  revision: number
  search: boolean
}

export function useInbox(props: Source) {
  const mode = ref<Mode>(props.search ? 'all' : 'attention')
  const network = ref('')
  const query = ref('')
  const unread = ref(true)
  const busy = ref(false)
  const error = ref('')
  const more = ref(false)
  const index = ref(0)
  const matches = ref<HTMLElement>()
  const incoming = ref(0)
  const stale = ref(false)
  const inbox = computed(() => ['attention', 'dm', 'mentions'].includes(mode.value))
  const personal = computed(() => mode.value === 'saved' || mode.value === 'reminders')
  const params = computed(() =>
    searchParams(mode.value, network.value, query.value, unread.value, props.list),
  )
  const handled = computed(() => new Set(props.list.handled))
  const positions = computed(() => readPositions(props.networks))
  const reader = computed(() => new Map(props.list.reminders.map((item) => [item.id, item.due])))
  const page = shallowRef<Message[]>([])
  const results = computed(() => {
    const items = visibleResults(page.value, params.value, positions.value, handled.value)
    return mode.value === 'reminders'
      ? items.toSorted((a, b) => (reader.value.get(a.id) ?? 0) - (reader.value.get(b.id) ?? 0))
      : items
  })
  const selected = computed(() => results.value[index.value])
  const cursors = shallowRef<number[]>([])
  const previous = computed(() => cursors.value.length > 0)

  // Keep the same selection if earlier rows are acknowledged in another tab,
  // or select the neighbour if the current item itself leaves the list.
  watch(
    results,
    (rows, was) => {
      const id = was[index.value]?.id
      const found = rows.findIndex((item) => item.id === id)
      index.value = found >= 0 ? found : Math.max(0, Math.min(index.value, rows.length - 1))
    },
    { flush: 'sync' },
  )

  let pending: AbortController | undefined
  let timer: number | undefined
  let newest = 0
  let oldest = 0
  async function load(direction: 'latest' | 'older' | 'newer' = 'latest') {
    clearTimeout(timer)
    pending?.abort()
    const request = (pending = new AbortController())
    const stack =
      direction === 'older'
        ? [...cursors.value, oldest]
        : direction === 'newer'
          ? cursors.value.slice(0, -1)
          : []
    busy.value = true
    error.value = ''
    const before = stack.at(-1)
    const filters = params.value
    const atStart = newest
    if (direction === 'latest') {
      stale.value = false
      incoming.value = 0
    }
    try {
      const data = filters
        ? await get(
            'search',
            before ? { ...filters, before: String(before) } : filters,
            AbortSignal.any([request.signal, AbortSignal.timeout(15000)]),
          )
        : { messages: [], hasMore: false }
      if (request.signal.aborted) return
      oldest = data.messages.at(-1)?.id ?? 0
      page.value = data.messages
      cursors.value = stack
      more.value = data.hasMore && oldest > 0
      index.value = direction === 'newer' ? Math.max(0, results.value.length - 1) : 0
      if (direction === 'latest' && newest !== atStart && newest <= (page.value[0]?.id ?? 0))
        incoming.value = 0
      await nextTick()
      if (!request.signal.aborted)
        matches.value?.scrollTo(0, direction === 'newer' ? matches.value.scrollHeight : 0)
    } catch (e) {
      if (!request.signal.aborted) error.value = errorText(e)
    } finally {
      if (!request.signal.aborted) busy.value = false
    }
  }

  // List changes emit a fresh snapshot even when the filter is unchanged.
  // Watching scalar parameters avoids unnecessary requests after bookmarking.
  watch(
    [mode, network, query, unread, () => params.value?.ids],
    () => {
      clearTimeout(timer)
      pending?.abort()
      cursors.value = []
      page.value = []
      more.value = false
      busy.value = true
      error.value = ''
      newest = 0
      incoming.value = 0
      stale.value = false
      timer = window.setTimeout(() => void load(), query.value ? 220 : 0)
    },
    { immediate: true },
  )
  watch(
    () => props.revision,
    () => {
      if (!page.value.length) void load()
      else stale.value = true
    },
  )
  watch(
    () => props.networks.map((net) => net.id).join(','),
    () => {
      if (network.value && !props.networks.some((net) => net.id === network.value))
        network.value = ''
    },
  )
  onBeforeUnmount(() => {
    clearTimeout(timer)
    pending?.abort()
  })

  function append(message: Message) {
    if (
      !eligible(message, params.value) ||
      message.id <= newest ||
      message.id <= (page.value[0]?.id ?? 0)
    )
      return
    newest = message.id
    if (!busy.value && !more.value && !previous.value && !results.value.length && !error.value) {
      page.value = [message]
      return
    }
    // The server remains the source of truth. Avoid storing an unbounded
    // tail of incoming messages or moving a selected conversation.
    incoming.value++
  }
  async function markRead() {
    const item = selected.value
    if (!item || busy.value) return
    const original = page.value
    error.value = ''
    try {
      await post('read', { networkId: item.networkId, target: item.target, through: item.id })
      if (original === page.value && params.value?.unread)
        page.value = original.filter((row) => row.id > item.id || chatKey(row) !== chatKey(item))
    } catch (e) {
      if (original === page.value) error.value = errorText(e)
    }
  }
  function move(direction: 1 | -1) {
    if (busy.value) return
    const next = index.value + direction
    if (next < 0 && previous.value) return void load('newer')
    if (next >= results.value.length && more.value) return void load('older')
    if (next < 0 || next >= results.value.length) return
    index.value = next
    void nextTick(() =>
      matches.value?.querySelector('[aria-current=true]')?.scrollIntoView({ block: 'nearest' }),
    )
  }
  return {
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
  }
}
