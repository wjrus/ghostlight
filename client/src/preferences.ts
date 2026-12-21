import { computed, onScopeDispose, reactive, ref, watch, type Ref } from 'vue'
import { validChannel, type Message } from '../../contract.ts'
import { chatKey, type Address } from './chat.ts'

export interface Preferences {
  seconds: boolean
  monospace: boolean
  notify: boolean
  members: boolean
  imagePreviews: boolean
  externalPreviews: boolean
  linkPreviews: boolean
  previewsCollapsed: boolean
  collapseActivity: boolean
}

export function displayPreferences(saved: unknown): Preferences {
  const prefs: Preferences = {
    seconds: false,
    monospace: false,
    notify: false,
    members: true,
    imagePreviews: true,
    externalPreviews: true,
    linkPreviews: true,
    previewsCollapsed: false,
    collapseActivity: true,
  }
  if (saved && typeof saved === 'object') {
    for (const name of Object.keys(prefs) as (keyof Preferences)[]) {
      const value: unknown = Reflect.get(saved, name)
      if (typeof value === 'boolean') prefs[name] = value
    }
    // Before cards, disabling images was the only way to stop external
    // requests. Keep that choice until the user opts into page previews.
    if (
      typeof Reflect.get(saved, 'linkPreviews') !== 'boolean' &&
      (!prefs.imagePreviews || !prefs.externalPreviews)
    )
      prefs.linkPreviews = false
  }
  return prefs
}

export function usePreferences() {
  const key = 'epic-display'
  let saved: unknown
  try {
    saved = JSON.parse(localStorage.getItem(key) || '{}')
  } catch {
    // Storage can be disabled or contain settings from an older version.
  }
  const prefs = reactive(displayPreferences(saved))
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

// Store each channel separately so changing a preference in one tab cannot
// overwrite another tab's exceptions. An absent key follows the global setting.
export function useImagesOnly(active: Readonly<Ref<Address | undefined>>) {
  const key = computed(() => {
    const chat = active.value
    return chat && validChannel(chat.target) ? 'epic-images-only:' + chatKey(chat) : ''
  })
  const temporary = new Map<string, boolean>()
  const enabled = ref(false)
  function read() {
    const name = key.value
    try {
      enabled.value = temporary.get(name) ?? (!!name && localStorage.getItem(name) === '1')
    } catch {
      enabled.value = temporary.get(name) ?? false
    }
  }
  function sync(event: StorageEvent) {
    if (event.key === key.value || event.key === null) read()
  }
  watch(key, read, { immediate: true, flush: 'sync' })
  window.addEventListener('storage', sync)
  onScopeDispose(() => window.removeEventListener('storage', sync))
  return computed({
    get: () => enabled.value,
    set(value: boolean) {
      const name = key.value
      if (!name) return
      enabled.value = value
      try {
        if (value) localStorage.setItem(name, '1')
        else localStorage.removeItem(name)
        temporary.delete(name)
      } catch {
        temporary.set(name, value)
      }
    },
  })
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
