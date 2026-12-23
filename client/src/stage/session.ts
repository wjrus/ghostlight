import { computed, onMounted, onUnmounted, ref, shallowRef } from 'vue'
import type { StageState } from '../../../demo/contract.ts'

export class StageError extends Error {}

export function problem(reason: unknown, fallback = 'Connection interrupted. Please try again.') {
  return reason instanceof StageError ? reason.message : fallback
}

async function request(path: string, body?: object) {
  const response = await fetch('/api/' + path, {
    method: body ? 'POST' : 'GET',
    headers: body ? { 'Content-Type': 'application/json' } : undefined,
    body: body ? JSON.stringify(body) : undefined,
    cache: 'no-store',
    signal: AbortSignal.timeout(15_000),
  })
  const data = await response.json()
  if (!response.ok) throw new StageError(data.error || 'Request failed.')
  return data
}

export function post(path: string, body: object) {
  return request(path, body)
}

export function useStage() {
  const state = shallowRef<StageState>()
  const active = ref(false)
  const busy = ref<'checking' | 'joining' | 'leaving' | ''>('checking')
  const reconnecting = ref(false)
  const error = ref('')
  const notice = ref('')
  const available = computed(() => !reconnecting.value && !busy.value)
  const workspace = ref(0)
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
    active.value = reconnecting.value = false
    state.value = undefined
    busy.value = error.value = ''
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
    stop()
    active.value = true
    const events = new EventSource('/api/events')
    stream = events
    events.addEventListener('state', (event) => {
      if (stream !== events) return
      const next: StageState = JSON.parse(event.data)
      const previous = state.value
      // Discard tab-local drafts when another session takes over. In-place
      // signup changes the guest's nick but keeps their workspace.
      if (
        previous &&
        (previous.account
          ? previous.account !== next.account
          : !next.account && previous.nick !== next.nick)
      )
        workspace.value++
      state.value = next
      retryDelay = 500
      reconnecting.value = false
    })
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
      else reset(active.value ? 'Your session ended. Sign in or join again as a guest.' : '')
    } catch (reason) {
      if (generation !== current) return
      if (!active.value) error.value = problem(reason, 'Could not check your session. Retrying…')
      retry()
    }
  }

  async function join() {
    if (active.value || busy.value) return
    const current = generation
    busy.value = 'joining'
    error.value = notice.value = ''
    try {
      await post('join', {})
      if (current === generation) {
        busy.value = ''
        connect()
      }
    } catch (reason) {
      if (current === generation) {
        busy.value = ''
        error.value = problem(reason, 'Could not join. Please try again.')
      }
    }
  }

  async function leave(disconnect = false) {
    if (!active.value || busy.value) return
    busy.value = 'leaving'
    stop()
    const current = generation
    try {
      await post('leave', { disconnect })
      if (current === generation)
        reset(
          state.value?.account
            ? disconnect
              ? 'Signed out and disconnected until you sign in again.'
              : 'You signed out. Your account stays connected to IRC.'
            : 'You left #stage.',
        )
    } catch (reason) {
      if (current !== generation) return
      busy.value = ''
      error.value = problem(reason, 'Could not confirm you left.')
      retry()
    }
  }

  async function authenticate(mode: 'login' | 'signup', name: string, password: string) {
    // Signup rotates the cookie. Retire the old stream before it can
    // schedule a session check against the previous cookie.
    stop()
    const current = generation
    try {
      await post(mode, { name, password })
    } catch (reason) {
      if (current === generation && active.value) retry()
      throw reason
    }
    if (current !== generation) return
    busy.value = error.value = notice.value = ''
    reconnecting.value = true
    connect()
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
    workspace,
    active,
    busy,
    available,
    reconnecting,
    error,
    notice,
    authenticate,
    join,
    leave,
  }
}
