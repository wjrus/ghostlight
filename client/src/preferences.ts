import { computed, onScopeDispose, reactive, ref, shallowRef, toRefs, watch, type Ref } from 'vue'
import { legacyNamespace } from '../../compat.ts'
import {
  displayDefaults as defaults,
  validNick,
  type AccountPreferences,
  type ChannelPreviewMode,
  type Message,
  type PreferencePatch,
  type SharedDisplay,
  type State,
} from '../../contract.ts'
import { errorText, post } from './api.ts'
import { chatKey, fold, type Address } from './chat.ts'
import type { NotifyOnce } from './push.ts'

export function nickMuted(list: readonly string[] | undefined, nick: string) {
  const key = fold(nick)
  return !!list?.some((name) => fold(name) === key)
}

export interface Preferences extends SharedDisplay {
  monospace: boolean
  notify: boolean
  members: boolean
}

export function displayPreferences(saved: unknown): Preferences {
  const prefs: Preferences = { ...defaults, monospace: false, notify: false, members: true }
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

const channelPrefixes = ['ghostlight-images-only:', legacyNamespace + '-images-only:']

function readBrowser(workspace?: string) {
  // Notification permission belongs to the origin. Enabling desktop alerts
  // here must still require a choice in this particular workspace.
  const storageKey = workspace ? 'ghostlight-display:' + workspace : 'ghostlight-display'
  const channels = new Set<string>()
  let saved: unknown
  try {
    for (let i = 0; i < localStorage.length; i++) {
      const key = localStorage.key(i)
      const prefix = channelPrefixes.find((prefix) => key?.startsWith(prefix))
      if (key && prefix && localStorage.getItem(key) === '1') channels.add(key.slice(prefix.length))
    }
    // A full browser store can prevent migration even when reads succeed.
    const stored = localStorage.getItem(storageKey)
    saved = JSON.parse(
      stored ??
        localStorage.getItem('ghostlight-display') ??
        localStorage.getItem(legacyNamespace + '-display') ??
        '{}',
    )
    if (workspace && !stored) saved = { ...displayPreferences(saved), notify: false }
  } catch {
    // Storage can be disabled or contain malformed settings.
  }
  const { monospace, members, notify, ...old } = displayPreferences(saved)
  const allowed = 'Notification' in window && Notification.permission === 'granted'
  const device = reactive({ monospace, members, notify: notify && allowed })
  // Import only non-default choices. Visiting from an empty browser must
  // leave room for another device's existing opt-outs.
  const legacy: Partial<SharedDisplay> = {}
  for (const key of Object.keys(defaults) as (keyof SharedDisplay)[]) {
    if (old[key] !== defaults[key]) legacy[key] = old[key]
  }

  function persist() {
    try {
      localStorage.setItem(storageKey, JSON.stringify({ ...device, ...legacy }))
    } catch {
      // Server preferences still work with storage disabled.
    }
  }
  watch(device, persist)
  return { device, channels, legacy, persist }
}

export function usePreferences(
  state: Readonly<Ref<State | undefined>>,
  active: Readonly<Ref<Address | undefined>>,
  workspace?: string,
) {
  const { device, channels, legacy, persist } = readBrowser(workspace)
  const saved = shallowRef<AccountPreferences>()
  const queue = shallowRef<PreferencePatch[]>([])
  const problem = ref('')
  const saving = ref(false)
  let disposed = false
  onScopeDispose(() => {
    disposed = true
  })

  // A broadcast can arrive before the POST returns. Never roll a newer
  // revision back, or write the whole snapshot over another device's edits.
  function accept(next: AccountPreferences) {
    if (!saved.value || saved.value.revision < next.revision) saved.value = next
  }

  async function flush() {
    if (saving.value || disposed) return
    problem.value = ''
    saving.value = true
    try {
      while (queue.value[0] && !disposed) {
        const patch = queue.value[0]
        const result = await post('preferences', patch)
        if (disposed) return
        accept(result)
        queue.value = queue.value.slice(1)
        if (patch.importOnly) clearImported()
      }
    } catch (error) {
      // Keep pending choices in effect until the owner retries or discards
      // them. A failed save must not silently enable external requests.
      problem.value = errorText(error)
    } finally {
      saving.value = false
    }
  }

  function change(patch: PreferencePatch) {
    queue.value = [...queue.value, patch]
    void flush()
  }

  function discard() {
    queue.value = []
    problem.value = ''
  }

  function clearImported() {
    const current = saved.value
    if (!current) return
    for (const key of channels) {
      if (current.imagesOnly[key] === undefined) continue
      channels.delete(key)
      // An older tab interprets removing this key as permission to fetch
      // page previews. Leave its opt-out in place until explicitly disabled.
      if (current.imagesOnly[key]) continue
      try {
        for (const prefix of channelPrefixes) localStorage.removeItem(prefix + key)
      } catch {
        // importOnly also protects against stale copies in other browsers.
      }
    }
    let changed = false
    for (const name of Object.keys(legacy) as (keyof SharedDisplay)[]) {
      if (current.display[name] !== undefined) {
        delete legacy[name]
        changed = true
      }
    }
    if (changed) persist()
  }

  // Apply legacy choices before the first transcript can request previews.
  // Closed channels wait until they reappear in an authenticated snapshot.
  watch(
    () => state.value?.preferences,
    (next) => {
      if (!next || !state.value) return
      accept(next)
      if (!channels.size && !Object.keys(legacy).length) return
      clearImported()
      if (queue.value.some((patch) => patch.importOnly)) return
      if (Object.keys(legacy).length) change({ importOnly: true, display: { ...legacy } })
      if (!channels.size) return
      const entries = state.value.networks.flatMap(({ id, chats }) =>
        chats.flatMap(({ target, kind }) =>
          kind === 'channel' && channels.has(chatKey({ networkId: id, target }))
            ? [{ networkId: id, target, imagesOnly: true }]
            : [],
        ),
      )
      // Leave room for JSON escaping and UTF-8 in the API's 32 KiB limit.
      while (entries.length) change({ importOnly: true, channels: entries.splice(0, 80) })
    },
    { immediate: true, flush: 'sync' },
  )

  function setting(key: keyof SharedDisplay) {
    return computed({
      get: () =>
        queue.value.findLast((item) => item.display?.[key] !== undefined)?.display?.[key] ??
        saved.value?.display[key] ??
        defaults[key],
      set: (value: boolean) => change({ display: { [key]: value } }),
    })
  }
  const preferences = reactive({
    ...toRefs(device),
    seconds: setting('seconds'),
    imagePreviews: setting('imagePreviews'),
    externalPreviews: setting('externalPreviews'),
    linkPreviews: setting('linkPreviews'),
    previewsCollapsed: setting('previewsCollapsed'),
    collapseActivity: setting('collapseActivity'),
  })
  // Both panes must honor pending opt-outs, including after a failed save
  // and while the acknowledged revision is ahead of the event stream.
  function channelModeFor(address?: Address): ChannelPreviewMode {
    if (!address || address.target === '*') return 'default'
    const key = chatKey(address)
    const pending = queue.value
      .flatMap((patch) => patch.channels ?? [])
      .findLast((entry) => chatKey(entry) === key)
    if (pending) return pending.mode ?? (pending.imagesOnly ? 'media' : 'default')
    return (
      saved.value?.channelPreviews?.[key] ?? (saved.value?.imagesOnly[key] ? 'media' : 'default')
    )
  }
  const channelMode = computed<ChannelPreviewMode>({
    get: () => channelModeFor(active.value),
    set(mode) {
      if (active.value && active.value.target !== '*')
        change({ channels: [{ ...active.value, mode }] })
    },
  })

  const rooms = computed(() => {
    const options = { ...saved.value?.rooms }
    for (const { room } of queue.value) if (room) options[chatKey(room)] = room.options
    return options
  })
  const mutedNicks = computed(() => {
    const lists = { ...saved.value?.mutedNicks }
    for (const { mute } of queue.value) {
      if (!mute) continue
      const { networkId, nick, muted } = mute
      const list = lists[networkId] ?? []
      if (nickMuted(list, nick) !== muted)
        lists[networkId] = muted
          ? [...list, nick]
          : list.filter((name) => fold(name) !== fold(nick))
    }
    return lists
  })

  function mute(networkId: string, nick: string, muted: boolean) {
    if (validNick(nick) && nickMuted(mutedNicks.value[networkId], nick) !== muted)
      change({ mute: { networkId, nick, muted } })
  }

  const reordering = computed(() => queue.value.some((patch) => patch.order))
  function reorder(order: string[]) {
    if (!reordering.value) change({ order })
  }
  const networks = computed(() => {
    const list = state.value?.networks ?? []
    // The snapshot is already ordered. Only sort during an optimistic move
    // or between its acknowledgement and the next server broadcast.
    const move = queue.value.find((item) => item.order)
    if (!move && state.value?.preferences?.revision === saved.value?.revision) return list
    const order = move?.order ?? saved.value?.order
    if (!order?.length) return list
    const ranks = new Map(order.map((id, index) => [id, index]))
    return list.toSorted(
      (a, b) => (ranks.get(a.id) ?? ranks.size) - (ranks.get(b.id) ?? ranks.size),
    )
  })

  return {
    preferences,
    rooms,
    change,
    channelMode,
    channelModeFor,
    mutedNicks,
    mute,
    networks,
    reorder,
    reordering,
    problem,
    saving,
    retry: flush,
    discard,
  }
}

export function alertMessage(
  message: Message,
  open: () => void,
  mutedNicks?: readonly string[],
  mode = 'default',
  notify?: NotifyOnce,
  desktop = true,
) {
  if (message.muted || nickMuted(mutedNicks, message.nick || message.target)) return
  if (
    mode === 'none' ||
    message.target === '*' ||
    (message.kind && !['message', 'action', 'notice'].includes(message.kind))
  )
    return
  if (message.self || !(mode === 'all' || message.highlight || !/^[#&*]/.test(message.target)))
    return
  function show(silent?: boolean, tag?: string) {
    if (!desktop || !('Notification' in window) || Notification.permission !== 'granted') return
    try {
      const notification = new Notification('Ghostlight', {
        icon: '/ghostlight-192.png',
        body: message.highlight
          ? 'You were mentioned on IRC.'
          : /^[#&]/.test(message.target)
            ? 'New activity on IRC.'
            : 'New direct message.',
        tag: 'ghostlight-' + (tag ?? message.id),
        ...(silent ? { silent: true } : {}),
      })
      notification.onclick = () => {
        notification.close()
        window.focus()
        open()
      }
      return notification
    } catch {
      // Some mobile browsers offer permissions but require a service worker.
      return undefined
    }
  }
  if (notify) notify(chatKey(message), message.id, show)
  else {
    const notification = show()
    if (notification) window.setTimeout(() => notification.close(), 8000)
  }
}
