import type { AccountPreferences, ChannelPreviewMode, SharedDisplay } from '../contract.ts'
import { validChannel, validNick } from '../irc-rules.ts'
import { fold } from './irc.ts'
import { check, object, string, targetName } from './validation.ts'

const previewModes = [
  'default',
  'expanded',
  'media',
  'collapsed',
  'off',
] as const satisfies readonly ChannelPreviewMode[]

export function updatePreferences(
  current: AccountPreferences,
  patch: Record<string, unknown>,
  networkIds: string[],
  isOpen: (networkId: string, target: string) => boolean,
): AccountPreferences {
  const { display, channels, mute, order, room, importOnly = false } = patch
  check(
    typeof importOnly === 'boolean' &&
      Object.keys(patch).every((key) =>
        ['display', 'channels', 'mute', 'order', 'room', 'importOnly'].includes(key),
      ),
    'Invalid preferences.',
  )
  const next = structuredClone(current)
  let changed = false
  if (display !== undefined) {
    const values = object(display)
    check(Object.keys(values).length > 0, 'Choose a display setting.')
    for (const [name, value] of Object.entries(values)) {
      // Web validates the supported settings. Keep the storage format
      // forward-compatible while independently bounding keys and values.
      check(
        /^[a-z][a-zA-Z0-9]{0,47}$/.test(name) &&
          !Object.hasOwn(Object.prototype, name) &&
          typeof value === 'boolean',
        'Invalid display setting.',
      )
      const key = name as keyof SharedDisplay
      if (importOnly && next.display[key] !== undefined) continue
      if (next.display[key] !== value) {
        next.display[key] = value
        changed = true
      }
    }
    check(Object.keys(next.display).length <= 64, 'Too many display settings.')
  }
  if (channels !== undefined) {
    check(
      Array.isArray(channels) && channels.length > 0 && channels.length <= 100,
      'Invalid channels.',
    )
    for (const entry of channels) {
      const item = object(entry)
      const id = string(item.networkId, 'network id')
      const target = targetName(item.target)
      const mode = previewModes.find((value) => value === item.mode)
      check(
        (validChannel(target) || (validNick(target) && mode !== undefined && !importOnly)) &&
          (item.mode === undefined
            ? typeof item.imagesOnly === 'boolean'
            : mode !== undefined && item.imagesOnly === undefined),
        'Invalid channel setting.',
      )
      check(isOpen(id, target), 'Channel is no longer open.', 409)
      const key = id + '/' + fold(target, 'ascii')
      const previous = next.channelPreviews?.[key]
      if (importOnly && (previous !== undefined || next.imagesOnly[key] !== undefined)) continue
      // Older browsers can still skip card requests for restrictive modes.
      const imagesOnly = mode
        ? mode === 'media' || mode === 'collapsed' || mode === 'off'
        : item.imagesOnly === true
      if (previous === mode && next.imagesOnly[key] === imagesOnly) continue
      next.imagesOnly[key] = imagesOnly
      if (mode) {
        next.channelPreviews ??= {}
        next.channelPreviews[key] = mode
      } else delete next.channelPreviews?.[key]
      changed = true
    }
  }
  if (room !== undefined) {
    const item = object(room)
    const id = string(item.networkId, 'network id')
    const target = targetName(item.target)
    check(
      !importOnly && networkIds.includes(id) && isOpen(id, target),
      'Chat is no longer open.',
      409,
    )
    const { pinned, group, notifications, highlights } = object(item.options)
    check(
      typeof pinned === 'boolean' &&
        (notifications === 'default' || notifications === 'none' || notifications === 'all') &&
        Array.isArray(highlights) &&
        highlights.length <= 12,
      'Invalid chat options.',
    )
    const key = id + '/' + fold(target, 'ascii')
    const options = {
      pinned,
      group: string(group, 'group', 32, 0).trim(),
      highlights: [
        ...new Set(
          highlights.map((word) => string(word, 'highlight phrase', 64).trim()).filter(Boolean),
        ),
      ],
    }
    next.rooms ??= {}
    if (!pinned && !options.group && notifications === 'default' && !options.highlights.length)
      delete next.rooms[key]
    else next.rooms[key] = { ...options, notifications }
    check(Object.keys(next.rooms).length <= 512, 'You can customize up to 512 chats.')
    changed = true
  }
  if (mute !== undefined) {
    const item = object(mute)
    const id = string(item.networkId, 'network id')
    const nick = string(item.nick, 'nickname', 30)
    check(
      !importOnly && validNick(nick) && typeof item.muted === 'boolean',
      'Invalid mute setting.',
    )
    check(networkIds.includes(id), 'Network no longer exists.', 409)
    const names = next.mutedNicks?.[id] ?? []
    const key = fold(nick, 'ascii')
    const index = names.findIndex((name) => fold(name, 'ascii') === key)
    const alreadyMuted = index >= 0
    if (item.muted !== alreadyMuted) {
      if (item.muted) {
        check(names.length < 128, 'You can mute up to 128 nicknames per network.')
        names.push(nick)
      } else {
        names.splice(index, 1)
      }
      next.mutedNicks ??= {}
      if (names.length) next.mutedNicks[id] = names
      else delete next.mutedNicks[id]
      changed = true
    }
  }
  if (order !== undefined) {
    check(
      Array.isArray(order) && !importOnly && new Set(order).size === order.length,
      'Invalid network order.',
    )
    check(
      order.length === networkIds.length && networkIds.every((id) => order.includes(id)),
      'Networks changed elsewhere. Try moving the network again.',
      409,
    )
    if (order.some((id, index) => next.order[index] !== id)) {
      next.order = order
      changed = true
    }
  }
  check(
    display !== undefined ||
      channels !== undefined ||
      mute !== undefined ||
      order !== undefined ||
      room !== undefined,
    'No settings supplied.',
  )
  return changed ? next : current
}
