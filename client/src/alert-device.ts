import { legacyNamespace } from '../../compat.ts'
import { onBeforeUnmount, onMounted, shallowRef } from 'vue'

export type Tone = 'off' | 'chime' | 'bell' | 'drop'
export interface AlertOptions {
  tone: Tone
  enabled: boolean
  start: string
  end: string
  until: number
}

export function alertOptions(value: unknown): AlertOptions {
  const input = value && typeof value === 'object' ? (value as Partial<AlertOptions>) : {}
  const time = (v?: string): v is string =>
    typeof v === 'string' && /^([01]\d|2[0-3]):[0-5]\d$/.test(v)
  const { start, end, until } = input
  const valid = time(start) && time(end) && start !== end
  return {
    tone:
      input.tone === 'chime' || input.tone === 'bell' || input.tone === 'drop' ? input.tone : 'off',
    enabled: valid && input.enabled === true,
    start: valid ? start : '22:00',
    end: valid ? end : '07:00',
    until:
      typeof until === 'number' && Number.isSafeInteger(until) && until > 0 && until <= 8.64e15
        ? until
        : 0,
  }
}

// Compare local clock minutes each time, so overnight hours follow DST and travel.
// Keep the small read-only check in the classic notifications worker in sync.
export function quietNow(options: AlertOptions, now = new Date()) {
  const { enabled, start, end, until } = options
  if (until > now.getTime()) return true
  if (!enabled) return false
  const time = now.toTimeString().slice(0, 5)
  return start < end ? time >= start && time < end : time >= start || time < end
}

// One local record per workspace shared with its service worker. Changes from
// different tabs merge in a read/write transaction. Never store a chat or ID.
function accessOptions(name: string, patch?: Partial<AlertOptions>, initial?: AlertOptions) {
  return new Promise<AlertOptions | undefined>((resolve, reject) => {
    const request = indexedDB.open(name, 1)
    request.onupgradeneeded = () => request.result.createObjectStore('settings')
    request.onerror = () => reject(request.error)
    request.onsuccess = () => {
      const db = request.result
      try {
        const tx = db.transaction('settings', patch || initial ? 'readwrite' : 'readonly')
        const store = tx.objectStore('settings')
        const current = store.get('options')
        let result: AlertOptions | undefined
        current.onsuccess = () => {
          if (!current.result && !initial) return
          result = alertOptions({ ...alertOptions(current.result ?? initial), ...patch })
          if (patch || !current.result) store.put(result, 'options')
        }
        tx.oncomplete = () => resolve(result)
        tx.onabort = () => reject(tx.error)
      } catch (error) {
        reject(error)
      } finally {
        db.close()
      }
    }
  })
}

let storageName = 'ghostlight-alerts'
async function readOptions(name: string, patch?: Partial<AlertOptions>) {
  if (name === 'ghostlight-member-alerts') {
    const initial = alertOptions(null)
    return (await accessOptions(name, patch, initial)) ?? initial
  }
  const current = await accessOptions(name, patch)
  if (current) return current

  // A background push can create the database before the first page load.
  // Import only if the record itself is missing. A concurrent edit wins.
  const previous = legacyNamespace + '-alerts'
  const databases = await indexedDB.databases?.()
  const saved =
    databases && !databases.some((db) => db.name === previous)
      ? undefined
      : await accessOptions(previous)
  const initial = saved ?? alertOptions(null)
  return (await accessOptions(name, patch, initial)) ?? initial
}

export const deviceAlerts = shallowRef(alertOptions(null))
export const storageFailed = shallowRef(false)
export const alertsReady = shallowRef(false)
let updates: BroadcastChannel | undefined
let generation = 0

export async function updateAlerts(patch?: Partial<AlertOptions>) {
  const request = ++generation
  try {
    const options = await readOptions(storageName, patch)
    if (request === generation) {
      deviceAlerts.value = options
      storageFailed.value = false
    }
    if (patch) updates?.postMessage('refresh')
    return true
  } catch {
    if (request === generation) storageFailed.value = true
    return false
  } finally {
    if (request === generation) alertsReady.value = true
  }
}

export function useDeviceAlerts(member: boolean) {
  storageName = member ? 'ghostlight-member-alerts' : 'ghostlight-alerts'
  const refresh = () => void updateAlerts()
  onMounted(() => {
    if (typeof BroadcastChannel !== 'undefined') {
      updates = new BroadcastChannel(storageName)
      updates.onmessage = refresh
    }
    refresh()
    window.addEventListener('pageshow', refresh)
    window.addEventListener('focus', refresh)
  })
  onBeforeUnmount(() => {
    generation++
    updates?.close()
    updates = undefined
    window.removeEventListener('pageshow', refresh)
    window.removeEventListener('focus', refresh)
    alertsReady.value = false
    deviceAlerts.value = alertOptions(null)
  })
}
