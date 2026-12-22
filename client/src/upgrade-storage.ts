import { legacyNamespace } from '../../compat.ts'

// Some settings are read as soon as their modules load. Move only keys
// owned by this client, before importing the workspace. Never overwrite a
// newer choice, or remove the original if the destination write failed.
function migrate(area: 'localStorage' | 'sessionStorage', keys: string[], prefixes: string[] = []) {
  try {
    const storage = window[area]
    const entries: string[] = []
    for (let index = 0; index < storage.length; index++) {
      const key = storage.key(index)
      if (!key?.startsWith(legacyNamespace)) continue
      const suffix = key.slice(legacyNamespace.length)
      if (keys.includes(suffix) || prefixes.some((prefix) => suffix.startsWith(prefix)))
        entries.push(suffix)
    }
    for (const suffix of entries) {
      try {
        const source = legacyNamespace + suffix
        const dest = 'ghostlight' + suffix
        const value = storage.getItem(source)
        if (value === null) continue
        if (storage.getItem(dest) === null) storage.setItem(dest, value)
        storage.removeItem(source)
      } catch {
        // Leave this item in place and try the remaining settings.
      }
    }
  } catch {
    // Blocked or full storage must not prevent startup.
  }
}

migrate(
  'localStorage',
  ['-display', '-layout', '-layouts', '-send-delay', '-shortcuts', '-swipe', '.message-templates'],
  // Channel opt-outs stay in place for old tabs. preferences.ts reads them.
  ['-presence-v1:'],
)
migrate('sessionStorage', [
  '-active-chat',
  '-watch',
  '-collapsed-previews',
  '.preview-sizes',
  '.reading',
])
