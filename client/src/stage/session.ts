import { computed, onMounted, onUnmounted, ref, shallowRef } from 'vue'

interface StageState {
  nick: string
  online: boolean
  members: string[]
  messages: { id: number; at: number; nick: string; text: string; action: boolean }[]
}

class StageError extends Error {
  status: number
  constructor(status: number, message: string) {
    super(message)
    this.status = status
  }
}

async function request(path: string, body?: object) {
  const response = await fetch('/api/' + path, {
    method: body ? 'POST' : 'GET',
    headers: body ? { 'Content-Type': 'application/json' } : undefined,
    body: body ? JSON.stringify(body) : undefined,
    cache: 'no-store',
    signal: AbortSignal.timeout(12_000),
  })
  const data = await response.json()
  if (!response.ok) throw new StageError(response.status, data.error || 'Request failed.')
  return data
}

export function useStage() {
  const state = shallowRef<StageState>()
  const active = ref(false)
  const busy = ref<'checking' | 'joining' | 'leaving' | ''>('checking')
  const sending = ref(false)
  const reconnecting = ref(false)
  const draft = ref('')
  const error = ref('')
  const notice = ref('')
  const online = computed(() => state.value?.online && !reconnecting.value && !busy.value)
  let stream: EventSource | undefined
  let timer: number | undefined
  let retryDelay = 500
  let generation = 0

  function stop() {
    generation++
    window.clearTimeout(timer)
    stream?.close()
    stream = undefined
  }

  function reset(message: string) {
    stop()
    active.value = sending.value = reconnecting.value = false
    state.value = undefined
    draft.value = busy.value = error.value = ''
    notice.value = message
    retryDelay = 500
  }

  function retry() {
    stop()
    reconnecting.value = true
    timer = window.setTimeout(check, retryDelay)
    retryDelay = Math.min(retryDelay * 2, 5000)
  }

  function connect() {
    active.value = true
    const events = new EventSource('/api/events')
    stream = events
    events.addEventListener('state', (event) => {
      if (stream !== events) return
      const next: StageState = JSON.parse(event.data)
      if (state.value && next.nick !== state.value.nick) {
        draft.value = error.value = ''
        sending.value = false
      }
      state.value = next
      retryDelay = 500
      reconnecting.value = false
    })
    // Native EventSource retries indefinitely, including after guest expiry.
    // Check the existing cookie before opening another stream. Never auto-join.
    events.onerror = () => {
      if (stream === events) retry()
    }
  }

  async function check() {
    const current = generation
    try {
      const session = await request('session')
      if (generation !== current) return
      busy.value = ''
      if (session.active) connect()
      else reset(active.value ? 'Your guest session ended. Join again for a new nickname.' : '')
    } catch (reason) {
      if (generation !== current) return
      if (!active.value)
        error.value =
          reason instanceof StageError ? reason.message : 'Could not check your session. Retrying…'
      retry()
    }
  }

  async function join() {
    if (active.value || busy.value) return
    const current = generation
    busy.value = 'joining'
    error.value = notice.value = ''
    try {
      await request('join', {})
      if (current === generation) connect()
    } catch (reason) {
      if (current === generation)
        error.value =
          reason instanceof StageError ? reason.message : 'Could not join. Please try again.'
    } finally {
      if (current === generation) busy.value = ''
    }
  }

  async function leave() {
    if (!active.value || busy.value) return
    busy.value = 'leaving'
    stop()
    const current = generation
    try {
      await request('leave', {})
      if (current === generation) reset('You left #stage.')
    } catch (reason) {
      if (current !== generation) return
      busy.value = ''
      error.value =
        reason instanceof StageError ? reason.message : 'Could not confirm you left #stage.'
      retry()
    }
  }

  async function send() {
    if (!online.value || sending.value) return
    const nick = state.value?.nick
    const text = draft.value
    sending.value = true
    error.value = ''
    try {
      await request('input', { text })
      if (state.value?.nick === nick && draft.value === text) draft.value = ''
    } catch (reason) {
      if (state.value?.nick !== nick) return
      if (reason instanceof StageError && [401, 410].includes(reason.status)) {
        reset('Your guest session ended. Join again for a new nickname.')
        return
      }
      error.value =
        reason instanceof StageError
          ? reason.message
          : 'Send unconfirmed. Check the chat before trying again.'
    } finally {
      if (state.value?.nick === nick) sending.value = false
    }
  }

  function restore(event: PageTransitionEvent) {
    if (!event.persisted) return
    reconnecting.value = true
    void check()
  }
  onMounted(() => {
    window.addEventListener('pagehide', stop)
    window.addEventListener('pageshow', restore)
    void check()
  })
  onUnmounted(() => {
    stop()
    window.removeEventListener('pagehide', stop)
    window.removeEventListener('pageshow', restore)
  })

  return {
    state,
    active,
    busy,
    online,
    reconnecting,
    sending,
    draft,
    error,
    notice,
    join,
    leave,
    send,
  }
}
