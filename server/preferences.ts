import type { AccountPreferences, ChannelPreviewMode, SharedDisplay } from '../contract.ts'
import { validChannel, validNick } from '../irc-rules.ts'
import { fold } from './irc.ts'
import { check, object, string, targetName } from './validation.ts'

const displayKeys = [
  'seconds',
  'imagePreviews',
  'externalPreviews',
  'linkPreviews',
  'previewsCollapsed',
  'collapseActivity',
] as const satisfies readonly (keyof SharedDisplay)[]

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
  const { display, channels, mute, order, importOnly = false } = patch
  check(
    typeof importOnly === 'boolean' &&
      Object.keys(patch).every((key) =>
        ['display', 'channels', 'mute', 'order', 'importOnly'].includes(key),
      ),
    'Invalid preferences.',
  )
  const next = structuredClone(current)
  let changed = false
  if (display !== undefined) {
    const values = object(display)
    check(Object.keys(values).length > 0, 'Choose a display setting.')
    for (const [name, value] of Object.entries(values)) {
      const key = displayKeys.find((item) => item === name)
      check(key && typeof value === 'boolean', 'Invalid display setting.')
      if (importOnly && next.display[key] !== undefined) continue
      if (next.display[key] !== value) {
        next.display[key] = value
        changed = true
      }
    }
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
        validChannel(target) &&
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
    display !== undefined || channels !== undefined || mute !== undefined || order !== undefined,
    'No settings supplied.',
  )
  return changed ? next : current
}
