import { inject, onScopeDispose, provide, ref, shallowRef, type InjectionKey } from 'vue'
import {
  shortcutChanges,
  shortcutDefaults,
  shortcutHint,
  validShortcuts,
  type ShortcutTarget,
  type Shortcuts,
} from './shortcuts.ts'

const key = 'ghostlight-shortcuts'
const context: InjectionKey<ReturnType<typeof provideShortcuts>> = Symbol('workspace shortcuts')

function read() {
  try {
    const text = localStorage.getItem(key)
    if (text && text.length <= 4096) return validShortcuts(JSON.parse(text)) ?? shortcutDefaults
  } catch {
    // Continue with defaults when browser storage is unavailable or malformed.
  }
  return shortcutDefaults
}

export function provideShortcuts() {
  const shortcuts = shallowRef<Shortcuts>(read())
  const temporary = ref(false)

  function sync(event: StorageEvent) {
    if (event.key !== key && event.key !== null) return
    shortcuts.value = read()
    temporary.value = false
  }
  window.addEventListener('storage', sync)
  onScopeDispose(() => window.removeEventListener('storage', sync))

  function save(name?: ShortcutTarget, chord = '') {
    const next = name
      ? validShortcuts({ ...shortcutChanges(shortcuts.value), [name]: chord })
      : shortcutDefaults
    if (!next) return false
    shortcuts.value = next
    const changes = shortcutChanges(next)
    try {
      if (Object.keys(changes).length) localStorage.setItem(key, JSON.stringify(changes))
      else localStorage.removeItem(key)
      temporary.value = false
    } catch {
      temporary.value = true
    }
    return true
  }

  function hint(name: ShortcutTarget, title: string) {
    return shortcutHint(title, shortcuts.value[name])
  }
  const settings = { shortcuts, temporary, save, hint }
  provide(context, settings)
  return settings
}

export function useShortcuts() {
  return inject(context)!
}
