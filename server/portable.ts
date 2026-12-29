// Private IRC service only. The web service can request a safe export or
// ask to validate and seal settings for this installation. It never handles
// the storage key, saved IRC passwords, pins or certificate exceptions.
import type { Store } from './store.ts'
import { nicknamePreferences } from './nicknames.ts'
import { check, networkInput, object, scriptInput, string, targetName } from './validation.ts'

function profile(data: Record<string, unknown>) {
  const { name, host, port, tls, nick, nicknames, username, realname, channels } = data
  return { name, host, port, tls, nick, nicknames, username, realname, channels }
}

export function portableSettings(store: Store) {
  return {
    networks: store.networks().map(({ id, config }) => ({ id, ...profile({ ...config }) })),
    scripts: store.allScripts().map(({ name, content }) => ({ name, content })),
    preferences: store.preferences(),
    themes: store.themes(),
  }
}

function configure(staging: Store, source: Record<string, unknown>) {
  const { networks, scripts } = source
  check(Array.isArray(networks) && networks.length <= 12, 'Invalid network list.')
  check(Array.isArray(scripts) && scripts.length <= 32, 'Invalid script library.')
  const ids = new Set<string>()
  for (const entry of networks) {
    const row = object(entry)
    const id = string(row.id, 'network ID', 64)
    check(
      /^[a-zA-Z0-9-]+$/.test(id) && !Object.hasOwn(Object.prototype, id) && !ids.has(id),
      'Invalid network ID.',
    )
    ids.add(id)
    const config = networkInput({ ...profile(row), autoConnect: false, saslUsername: '' })
    staging.saveNetwork(id, {
      ...config,
      nicknames: row.nicknames === undefined ? undefined : nicknamePreferences(row.nicknames),
    })
  }
  for (const script of scripts) {
    const { name, content } = object(script)
    staging.saveScript(scriptInput({ name, content, autoload: false, updatedAt: 0 }))
  }
  staging.saveThemes({ ...object(source.themes), revision: 0 })
  const preferences = object(source.preferences)
  const display = object(preferences.display)
  const order = preferences.order
  check(Array.isArray(order) && order.length <= ids.size, 'Invalid network order.')
  staging.savePreferences({
    order: [...order, ...[...ids].filter((id) => !order.includes(id))],
    ...(Object.keys(display).length && { display }),
  })
  function room(key: string) {
    const index = key.indexOf('/')
    const networkId = key.slice(0, index)
    const target = targetName(key.slice(index + 1))
    check(index > 0 && ids.has(networkId), 'Unknown conversation.')
    // Validate preferences even for a window that has since been closed.
    // This temporary chat table is never copied into the destination.
    staging.openChat(networkId, target)
    return { networkId, target }
  }
  const previews = object(preferences.channelPreviews ?? {})
  const channels = Object.entries(object(preferences.imagesOnly)).map(([key, imagesOnly]) => ({
    ...room(key),
    ...(Object.hasOwn(previews, key) ? { mode: previews[key] } : { imagesOnly }),
  }))
  check(channels.length <= 4096, 'Too many channel settings.')
  for (let i = 0; i < channels.length; i += 100)
    staging.savePreferences({ channels: channels.slice(i, i + 100) })
  for (const [key, options] of Object.entries(object(preferences.rooms ?? {})))
    staging.savePreferences({ room: { ...room(key), options } })
  for (const [networkId, nicks] of Object.entries(object(preferences.mutedNicks ?? {}))) {
    check(
      ids.has(networkId) && Array.isArray(nicks) && nicks.length <= 128,
      'Invalid muted nicknames.',
    )
    for (const nick of nicks) staging.savePreferences({ mute: { networkId, nick, muted: true } })
  }
}

function sealed(bytes: unknown) {
  check(bytes instanceof Uint8Array, 'Missing settings.')
  return Buffer.from(bytes).toString('base64')
}

export function prepareSettings(store: Store, source: Record<string, unknown>) {
  check(
    !store.sql.get`SELECT 1 FROM networks LIMIT 1` && !store.sql.get`SELECT 1 FROM scripts LIMIT 1`,
    'Restore requires an empty installation.',
    409,
  )
  const staging = store.emptyCopy()
  try {
    configure(staging, source)
    const { sql } = staging
    return {
      networks: sql.all`SELECT id,settings FROM networks ORDER BY rowid`.map((row) => ({
        id: String(row.id),
        settings: sealed(row.settings),
      })),
      scripts: sql.all`SELECT name,content FROM scripts`.map((row) => ({
        name: String(row.name),
        content: sealed(row.content),
      })),
      themes: sealed(sql.get`SELECT library FROM theme_library WHERE id=1`?.library),
      preferences: staging.preferences().revision
        ? sealed(sql.get`SELECT settings FROM preferences WHERE id=1`?.settings)
        : undefined,
    }
  } finally {
    staging.close()
  }
}

export type PreparedSettings = ReturnType<typeof prepareSettings>
