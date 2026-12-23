import { onBeforeUnmount, onMounted, reactive, ref, shallowRef } from 'vue'
import type { Counts, Message, Session, State } from '../../contract.ts'
import { get } from './api.ts'
import { useStage } from './useStage.ts'
import { chatKey } from './chat.ts'
import { applySync } from './roster.ts'
import { expiredUploads, expirePreview } from './usePreview.ts'
import { applyCounts, eventStream, streamKey, type Frame } from './stream-source.ts'
import { ownerPage } from './routes.ts'
import StreamWorker from './stream-worker.ts?sharedworker'

export const streamStats = reactive({ reconnects: 0, resumes: 0, shared: false, lastEvent: 0 })

export function useLive(
  onMessage: (message: Message) => void,
  expired: () => void,
  refreshSession: (session: Session) => void,
) {
  const hosted = useStage()
  const identity = hosted.value?.identity
  const state = shallowRef<State>()
  const connected = ref(false)
  const revision = ref(0)
  const retrying = ref(false)
  let close: (() => void) | undefined
  let retry: number | undefined
  let timeout: number | undefined
  let mounted = false
  let failures = 0
  let generation = 0
  let sharing = typeof SharedWorker === 'function'
  const counts = new Map<string, Counts>()
  let receiptTimer: number | undefined

  function publishCounts() {
    window.clearTimeout(receiptTimer)
    receiptTimer = undefined
    if (state.value) state.value = applyCounts(state.value, counts)
  }

  function stop() {
    generation++
    publishCounts()
    counts.clear()
    window.clearTimeout(retry)
    window.clearTimeout(timeout)
    timeout = undefined
    close?.()
    close = undefined
    connected.value = false
    streamStats.shared = false
  }

  function interrupted(logout = false) {
    stop()
    const attempt = generation
    retrying.value = true
    // The server also retires the old stream on password rotation. Let the
    // browser apply Set-Cookie, then recheck shared credentials across tabs.
    const delay = logout ? 100 : Math.min(15000, 1000 * 2 ** failures++)
    retry = window.setTimeout(async () => {
      const session = await get('session').catch(() => undefined)
      if (!mounted || attempt !== generation) return
      if (session?.stage && !session.authenticated) return refreshSession(session)
      if (
        session?.authenticated === false ||
        (!session && logout) ||
        (session && session.stage?.identity !== identity)
      )
        return expired()
      if (session?.stage) refreshSession(session)
      void start()
    }, delay)
  }

  function ready(resumed: boolean) {
    window.clearTimeout(timeout)
    timeout = undefined
    if (!connected.value) {
      if (revision.value) streamStats.reconnects++
      if (resumed) streamStats.resumes++
      else {
        // A fresh snapshot means the cursor was unavailable. Reload
        // history and saved items only when the replay window was missed.
        if (revision.value) {
          window.dispatchEvent(new Event('ghostlight-reading'))
          window.dispatchEvent(new Event('ghostlight-watches'))
          window.dispatchEvent(new Event('ghostlight-security'))
        }
        revision.value++
      }
    }
    connected.value = true
    retrying.value = false
    failures = 0
  }

  function receive({ type, data }: Frame) {
    streamStats.lastEvent = Date.now()
    try {
      switch (type) {
        case 'unsupported':
          sharing = false
          return void start()
        case 'closed':
        case 'logout':
          return interrupted(type === 'logout')
        case 'pause':
          publishCounts()
          connected.value = false
          retrying.value = true
          timeout ??= window.setTimeout(interrupted, 15_000)
          return
        case 'resume':
          if (!state.value) return interrupted()
          ready(true)
          return
        case 'state':
          counts.clear()
          state.value = JSON.parse(data)
          if (connected.value) {
            // A server-side privacy change invalidates old reading lists,
            // watch alerts and pages even without a transport reconnect.
            revision.value++
            window.dispatchEvent(new Event('ghostlight-reading'))
            window.dispatchEvent(new Event('ghostlight-watches'))
          }
          ready(false)
          return
        case 'sync':
          if (!state.value || !connected.value) return interrupted()
          counts.clear()
          state.value = applySync(state.value, JSON.parse(data))
          return
        case 'counts': {
          if (!state.value) return
          const update: Counts = JSON.parse(data)
          counts.set(chatKey(update), update)
          receiptTimer ??= window.setTimeout(publishCounts, 50)
          return
        }
        case 'message':
          return onMessage(JSON.parse(data))
        case 'upload-expired':
          expirePreview(JSON.parse(data).name, hosted.value?.shareId)
          return
        case 'security':
          window.dispatchEvent(new Event('ghostlight-security'))
          return
        case 'watches':
          window.dispatchEvent(new Event('ghostlight-watches'))
          return
        case 'reading':
          window.dispatchEvent(new Event('ghostlight-reading'))
      }
    } catch {
      interrupted()
    }
  }

  async function start() {
    stop()
    if (!mounted) return
    const attempt = generation
    const deliver = (frame: Frame) => {
      if (attempt === generation) receive(frame)
    }
    timeout = window.setTimeout(interrupted, 15_000)
    if (sharing) {
      // This identifier is separate from the HttpOnly session cookie and
      // never appears on a URL or in local storage.
      const key = await streamKey(identity).catch(() => undefined)
      if (generation !== attempt) return
      if (key) {
        try {
          const worker = new StreamWorker({ name: 'ghostlight-' + key })
          const port = worker.port
          streamStats.shared = true
          worker.onerror = port.onmessageerror = () => {
            if (generation !== attempt) return
            sharing = false
            void start()
          }
          port.onmessage = ({ data }) => deliver(data)
          port.postMessage({ key, identity, owner: ownerPage })
          close = () => {
            port.postMessage('leave')
            port.close()
          }
          return
        } catch {
          // Workers can be disabled or blocked by browser policy.
          sharing = false
        }
      }
    }
    close = eventStream(deliver, undefined, identity)
  }

  function resume() {
    if (!close && !timeout) void start()
  }
  function resetStats() {
    Object.assign(streamStats, { reconnects: 0, resumes: 0, lastEvent: 0, shared: false })
  }
  onMounted(() => {
    mounted = true
    resetStats()
    window.addEventListener('online', resume)
    window.addEventListener('pagehide', stop)
    window.addEventListener('pageshow', resume)
    void start()
  })
  onBeforeUnmount(() => {
    mounted = false
    expiredUploads.clear()
    window.removeEventListener('online', resume)
    window.removeEventListener('pagehide', stop)
    window.removeEventListener('pageshow', resume)
    stop()
    resetStats()
  })
  return { state, connected, revision, retrying, reconnect: start }
}
