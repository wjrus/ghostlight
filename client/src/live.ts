import { onBeforeUnmount, onMounted, ref, shallowRef } from 'vue'
import type { Counts, Message, State } from '../../contract.ts'
import { get } from './api.ts'
import { chatKey } from './chat.ts'
import { applySync } from './roster.ts'
import { expiredUploads, expirePreview } from './usePreview.ts'

export function useLive(onMessage: (message: Message) => void, expired: () => void) {
  const state = shallowRef<State>()
  const connected = ref(false)
  const revision = ref(0)
  const retrying = ref(false)
  let stream: EventSource | undefined
  let retry: number | undefined
  let timeout: number | undefined
  let mounted = false
  let failures = 0

  // A burst often changes the same unread counter repeatedly. Render only
  // the last value for each conversation in the current short batch.
  const counts = new Map<string, Counts>()
  let receiptTimer: number | undefined

  function publishCounts() {
    receiptTimer = undefined
    if (!counts.size || !state.value) return
    const networks = state.value.networks.map((network) => {
      let changed = false
      const chats = network.chats.map((chat) => {
        const update = counts.get(chatKey({ networkId: network.id, target: chat.target }))
        if (!update) return chat
        changed = true
        const { unread, mentions, readThrough, lastId } = update
        return { ...chat, unread, mentions, readThrough, lastId }
      })
      return changed ? { ...network, chats } : network
    })
    counts.clear()
    state.value = { ...state.value, networks }
  }

  function stop() {
    window.clearTimeout(receiptTimer)
    receiptTimer = undefined
    counts.clear()
    window.clearTimeout(retry)
    window.clearTimeout(timeout)
    stream?.close()
    stream = undefined
    connected.value = false
  }

  function interrupted(logout = false) {
    stop()
    retrying.value = true
    // The server also retires the old stream on password rotation. Let the
    // browser apply Set-Cookie, then recheck shared credentials across tabs.
    const delay = logout ? 100 : Math.min(15000, 1000 * 2 ** failures++)
    retry = window.setTimeout(async () => {
      const session = await get('session').catch(() => undefined)
      if (!mounted || stream) return
      if (session?.authenticated === false || (!session && logout)) expired()
      else start()
    }, delay)
  }

  function start() {
    stop()
    if (!mounted) return
    const current = new EventSource('/api/events?sync=1')
    stream = current
    timeout = window.setTimeout(interrupted, 15000)
    current.addEventListener('state', (event) => {
      if (stream !== current) return
      window.clearTimeout(timeout)
      counts.clear()
      const next: State = JSON.parse(event.data)
      state.value = next
      if (!connected.value) {
        // The reading list has its own endpoint. Recover any missed edits
        // along with chat history after a dropped connection or a page restore.
        if (revision.value) window.dispatchEvent(new Event('epic-reading'))
        revision.value++
      }
      connected.value = true
      retrying.value = false
      failures = 0
    })
    current.addEventListener('sync', (event) => {
      if (stream !== current) return
      if (!state.value || !connected.value) return interrupted()
      try {
        counts.clear()
        state.value = applySync(state.value, JSON.parse(event.data))
      } catch {
        interrupted()
      }
    })
    current.addEventListener('counts', (event) => {
      if (stream !== current || !state.value) return
      const update: Counts = JSON.parse(event.data)
      counts.set(chatKey(update), update)
      receiptTimer ??= window.setTimeout(publishCounts, 50)
    })
    current.addEventListener('message', (event) => {
      if (stream === current) onMessage(JSON.parse(event.data))
    })
    current.addEventListener('upload-expired', (event) => {
      if (stream === current) expirePreview(JSON.parse(event.data).name)
    })
    current.addEventListener('reading', () => {
      if (stream === current) window.dispatchEvent(new Event('epic-reading'))
    })
    current.addEventListener('logout', () => {
      if (stream === current) interrupted(true)
    })
    current.onerror = () => {
      if (stream === current) interrupted()
    }
  }

  function resume() {
    if (!stream) start()
  }
  onMounted(() => {
    mounted = true
    window.addEventListener('online', resume)
    window.addEventListener('pagehide', stop)
    window.addEventListener('pageshow', resume)
    start()
  })
  onBeforeUnmount(() => {
    mounted = false
    expiredUploads.clear()
    window.removeEventListener('online', resume)
    window.removeEventListener('pagehide', stop)
    window.removeEventListener('pageshow', resume)
    stop()
  })
  return { state, connected, revision, retrying, reconnect: start }
}
