import { ref } from 'vue'
import { get, post } from './api.ts'

export const available =
  typeof navigator !== 'undefined' &&
  'serviceWorker' in navigator &&
  'PushManager' in window &&
  'Notification' in window
export const pushEnabled = ref(false)
export const publicKey = ref('')
export async function refreshPush() {
  if (!available) return
  try {
    const status = await get('push')
    publicKey.value = status.publicKey
    pushEnabled.value =
      status.enabled &&
      Notification.permission === 'granted' &&
      !!(await (await navigator.serviceWorker.getRegistration('/'))?.pushManager.getSubscription())
  } catch {
    pushEnabled.value = false
  }
}
export async function setPush(enabled: boolean) {
  if (!enabled) {
    await post('push', { enabled: false })
    pushEnabled.value = false
    const registration = await navigator.serviceWorker.getRegistration('/')
    await (await registration?.pushManager.getSubscription())?.unsubscribe()
  } else {
    if ((await Notification.requestPermission()) !== 'granted') return false
    await navigator.serviceWorker.register('/notifications.js')
    const registration = await navigator.serviceWorker.ready
    const old = await registration.pushManager.getSubscription()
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
    await post('push', { subscription })
    pushEnabled.value = true
  }
  announceChange()
  return true
}
function announceChange() {
  if (!('BroadcastChannel' in window)) return
  const channel = new BroadcastChannel('epic-push')
  channel.postMessage('refresh')
  channel.close()
}

// Use a short, non-queued per-message lock. The notification tag also
// deliberately matches the service worker in browsers without Web Locks.
export function notifyOnce(id: number, show: () => void) {
  if (pushEnabled.value) return
  if (!navigator.locks) return show()
  void navigator.locks
    .request('epic-alert-' + id, { ifAvailable: true }, async (lock) => {
      if (!lock) return
      show()
      await new Promise((resolve) => setTimeout(resolve, 3000))
    })
    .catch(() => {})
}
