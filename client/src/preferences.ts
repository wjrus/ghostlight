import { reactive, watch } from 'vue'
import type { Message } from '../../contract.ts'

export interface Preferences {
  seconds: boolean
  monospace: boolean
  notify: boolean
  members: boolean
  imagePreviews: boolean
  externalPreviews: boolean
}

export function usePreferences() {
  const prefs = reactive<Preferences>({
    seconds: false,
    monospace: false,
    notify: false,
    members: true,
    imagePreviews: true,
    externalPreviews: true,
  })
  const key = 'epic-display'
  try {
    const saved: unknown = JSON.parse(localStorage.getItem(key) || '{}')
    if (saved && typeof saved === 'object') {
      for (const name of Object.keys(prefs) as (keyof Preferences)[]) {
        const value: unknown = Reflect.get(saved, name)
        if (typeof value === 'boolean') prefs[name] = value
      }
    }
  } catch {
    // Storage can be disabled or contain settings from an older version.
  }
  if (!('Notification' in window) || Notification.permission !== 'granted') prefs.notify = false
  watch(prefs, () => {
    try {
      localStorage.setItem(key, JSON.stringify(prefs))
    } catch {
      // Preferences still apply for the lifetime of this page.
    }
  })
  return prefs
}

export function alertMessage(message: Message, open: () => void) {
  if (!('Notification' in window) || Notification.permission !== 'granted') return
  if (message.self || !(message.highlight || !/^[#&*]/.test(message.target))) return
  try {
    const notification = new Notification('EPIC', {
      body: message.highlight ? 'You were mentioned on IRC.' : 'New direct message.',
      tag: 'epic-' + message.id,
    })
    notification.onclick = () => {
      notification.close()
      window.focus()
      open()
    }
    window.setTimeout(() => notification.close(), 8000)
  } catch {
    // Some mobile browsers offer permissions but require a service worker.
  }
}
