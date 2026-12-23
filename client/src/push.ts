import { onBeforeUnmount, onMounted, ref, watch } from 'vue'
import { ownerPage } from './routes.ts'
import { get, post } from './api.ts'
import { alertsReady, deviceAlerts, quietNow, useDeviceAlerts } from './alert-device.ts'
import { canPlayTone, playTone, useAlertAudio } from './alert-audio.ts'

export const available =
  typeof navigator !== 'undefined' &&
  'serviceWorker' in navigator &&
  'PushManager' in window &&
  'Notification' in window
export const pushEnabled = ref(false)
export const publicKey = ref('')
let generation = 0
export function resetPush() {
  generation++
  publicKey.value = ''
  pushEnabled.value = false
}

export function pushChannel(member: boolean) {
  return new BroadcastChannel(member ? 'ghostlight-member-push' : 'ghostlight-push')
}

// Same-origin owner and member tabs may both have a subscription. A lookup
// for /chat falls back to the root registration unless we check the scope.
function pushScope(member: boolean) {
  return member ? '/chat' : '/'
}
export async function pushRegistration(member: boolean) {
  const scope = pushScope(member)
  const registration = await navigator.serviceWorker.getRegistration(scope)
  return registration?.scope === new URL(scope, location.origin).href ? registration : undefined
}

async function registerWorker(member: boolean) {
  const script = member
    ? '/notifications.js?member'
    : ownerPage
      ? '/notifications.js?owner'
      : '/notifications.js'
  const registration = await navigator.serviceWorker.register(script, { scope: pushScope(member) })
  // serviceWorker.ready can resolve with a different, already active worker.
  const worker = registration.installing ?? registration.waiting
  if (!registration.active && worker) {
    await new Promise<void>((resolve, reject) => {
      const timeout = setTimeout(() => finish(false), 10_000)
      const finish = (active: boolean) => {
        clearTimeout(timeout)
        worker.removeEventListener('statechange', check)
        if (active) resolve()
        else reject(new Error('Notification worker unavailable'))
      }
      const check = () => {
        if (worker.state === 'activated' || worker.state === 'redundant')
          finish(worker.state === 'activated')
      }
      worker.addEventListener('statechange', check)
      check()
    })
  }
  return registration
}

export async function refreshPush(member: boolean) {
  const session = generation
  if (!available) return
  try {
    const status = await get('push')
    const enabled =
      status.enabled &&
      Notification.permission === 'granted' &&
      !!(await (await pushRegistration(member))?.pushManager.getSubscription())
    if (session !== generation) return
    publicKey.value = status.publicKey
    pushEnabled.value = enabled
  } catch {
    if (session === generation) pushEnabled.value = false
  }
}
export async function setPush(enabled: boolean, member: boolean) {
  const session = generation
  if (!enabled) {
    await post('push', { enabled: false })
    if (session !== generation) return false
    pushEnabled.value = false
    const registration = await pushRegistration(member)
    const subscription = await registration?.pushManager.getSubscription()
    if (session !== generation) return false
    await subscription?.unsubscribe()
  } else {
    if ((await Notification.requestPermission()) !== 'granted') return false
    if (session !== generation) return false
    const registration = await registerWorker(member)
    const old = await registration.pushManager.getSubscription()
    if (session !== generation) return false
    const key = Uint8Array.from(atob(publicKey.value.replace(/-/g, '+').replace(/_/g, '/')), (s) =>
      s.charCodeAt(0),
    )
    const prior = old?.options.applicationServerKey
    if (old && (!prior || new Uint8Array(prior).toString() !== key.toString()))
      await old.unsubscribe()
    const subscription = await registration.pushManager.subscribe({
      userVisibleOnly: true,
      applicationServerKey: key,
    })
    if (session !== generation) return false
    await post('push', { subscription })
    if (session !== generation) return false
    pushEnabled.value = true
  }
  announceChange(member)
  return true
}
function announceChange(member: boolean) {
  if (!('BroadcastChannel' in window)) return
  const channel = pushChannel(member)
  channel.postMessage('refresh')
  channel.close()
}

// Owner and public clients can both use stage/#stage with identical message
// IDs. Scope public receipts before hashing, keeping identities out of locks,
// broadcast messages and notification tags.
async function token(value: string, identity?: string) {
  if (identity) value = identity + '\0' + value
  const bytes = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(value))
  return btoa(String.fromCharCode(...new Uint8Array(bytes)))
}

interface Reader {
  room: string
  token?: string
  release?: () => void
}
type Show = (silent?: boolean, tag?: string) => Notification | undefined
export type NotifyOnce = (room: string, id: number, show: Show) => void

// Each signed-in workspace owns its own SSE connection. A visible, focused
// transcript holds an exclusive lock for as long as it can show live messages,
// even if that tab has desktop notifications disabled. Shared probes allow
// unrelated messages in the same room to be processed concurrently.
export class DesktopAlerts {
  readonly #locks: LockManager | null
  readonly #identity?: string
  readonly #channel?: BroadcastChannel
  readonly #seen = new Set<string>()
  readonly #open = new Set<() => void>()
  #reader?: Reader
  #peer?: { key: string; expires: number }
  #closed = false

  constructor(locks: LockManager | null = navigator.locks ?? null, identity?: string) {
    this.#locks = locks
    this.#identity = identity
    if (typeof BroadcastChannel !== 'undefined') {
      const channel = new BroadcastChannel('ghostlight-desktop')
      this.#channel = channel
      channel.onmessage = ({ data }) => {
        if (this.#closed) return
        if (data === 'hello' && this.#reader?.token && !this.#locks)
          channel.postMessage({ reading: this.#reader.token })
        if (typeof data?.seen === 'string') this.#remember(data.seen)
        if (!this.#locks) {
          if (typeof data?.reading === 'string')
            this.#peer = { key: data.reading, expires: Date.now() + 60_000 }
          if (data?.left === this.#peer?.key) this.#peer = undefined
        }
      }
      if (!locks) channel.postMessage('hello')
    }
  }

  async read(room?: string) {
    if (this.#closed || room === this.#reader?.room) return
    this.#reader?.release?.()
    this.#reader = undefined
    if (!room) return
    const reader: Reader = { room }
    this.#reader = reader
    const key = await token(room, this.#identity)
    if (this.#reader !== reader) return
    reader.token = key
    if (!this.#locks) {
      if (!this.#channel) return
      // A crashed tab may never send a release. Only the fallback needs
      // renewals. Web Locks are automatically released by the browser.
      const announce = () => this.#channel?.postMessage({ reading: key })
      announce()
      const renewal = setInterval(announce, 20_000)
      reader.release = () => {
        clearInterval(renewal)
        this.#channel?.postMessage({ left: key })
      }
      return
    }
    const held = new Promise<void>((release) => {
      reader.release = release
    })
    void this.#locks.request('ghostlight-view-' + key, () => held).catch(() => {})
  }

  #remember(key: string) {
    this.#seen.add(key)
    if (this.#seen.size > 256) this.#seen.delete(this.#seen.values().next().value!)
  }

  #display(show: Show, key: string) {
    if (quietNow(deviceAlerts.value)) return
    const played = playTone()
    const notice = show(played, this.#identity ? key : undefined)
    if (!notice && !played) return
    // Also hold the per-message lock while its desktop alert is outstanding.
    // A tab receiving a late SSE event uses the in-memory receipt instead.
    return new Promise<void>((resolve) => {
      const close = () => {
        if (!this.#open.delete(close)) return
        clearTimeout(timer)
        if (notice) {
          notice.onclick = null
          notice.onclose = null
          notice.close()
        }
        resolve()
      }
      const timer = setTimeout(close, notice ? 8000 : 500)
      if (notice) notice.onclose = close
      this.#open.add(close)
    })
  }

  async notify(room: string, id: number, show: Show) {
    if (this.#closed || pushEnabled.value) return
    const here = () => this.#reader?.room === room
    const visible = here()
    // Give a tab with user-activated audio first claim. A tab without Web
    // Locks also has a chance to receive another tab's receipt before showing.
    const delay = deviceAlerts.value.tone !== 'off' && !canPlayTone() ? 120 : 0
    const wait = this.#locks ? delay : delay + Math.random() * 90
    const [chat, key] = await Promise.all([
      token(room, this.#identity),
      token(room + '\0' + id, this.#identity),
      wait ? new Promise((resolve) => setTimeout(resolve, wait)) : undefined,
    ])
    if (this.#closed || this.#seen.has(key) || pushEnabled.value) return
    this.#remember(key)
    const decide = async () => {
      if (this.#closed) return
      this.#channel?.postMessage({ seen: key })
      if (visible || here()) return
      const available = this.#locks
        ? await this.#locks.request(
            'ghostlight-view-' + chat,
            { mode: 'shared', ifAvailable: true },
            (lock) => !!lock,
          )
        : chat !== this.#peer?.key || this.#peer.expires <= Date.now()
      if (available && !this.#closed && !here() && !pushEnabled.value)
        await this.#display(show, key)
    }
    if (this.#locks) {
      await this.#locks.request('ghostlight-alert-' + key, { ifAvailable: true }, (lock) =>
        lock ? decide() : undefined,
      )
    } else await decide()
  }

  close() {
    this.#closed = true
    this.#reader?.release?.()
    this.#reader = undefined
    this.#channel?.close()
    this.#seen.clear()
    for (const close of this.#open) close()
  }
}

export function useDesktopAlerts(room: () => string | undefined, identity?: string): NotifyOnce {
  useDeviceAlerts(!!identity)
  useAlertAudio()
  let alerts: DesktopAlerts | undefined
  function update() {
    void alerts?.read(!document.hidden && document.hasFocus() ? room() : undefined).catch(() => {})
  }
  function blur() {
    void alerts?.read()
  }
  function resume() {
    if (!crypto.subtle) return
    alerts ??= new DesktopAlerts(undefined, identity)
    update()
  }
  function stop() {
    alerts?.close()
    alerts = undefined
  }
  watch(room, update, { flush: 'sync' })
  onMounted(() => {
    resume()
    window.addEventListener('focus', update)
    window.addEventListener('blur', blur)
    window.addEventListener('pageshow', resume)
    window.addEventListener('pagehide', stop)
    document.addEventListener('visibilitychange', update)
  })
  onBeforeUnmount(() => {
    stop()
    window.removeEventListener('focus', update)
    window.removeEventListener('blur', blur)
    window.removeEventListener('pageshow', resume)
    window.removeEventListener('pagehide', stop)
    document.removeEventListener('visibilitychange', update)
  })
  return (room, id, show) => {
    if (alertsReady.value) void alerts?.notify(room, id, show).catch(() => {})
  }
}
