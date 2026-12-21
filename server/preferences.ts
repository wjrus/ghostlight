import { validChannel, type AccountPreferences, type SharedDisplay } from '../contract.ts'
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

export function updatePreferences(
  current: AccountPreferences,
  patch: Record<string, unknown>,
  networkIds: string[],
  isOpen: (networkId: string, target: string) => boolean,
): AccountPreferences {
  const { display, channels, order, importOnly = false } = patch
  check(
    typeof importOnly === 'boolean' &&
      Object.keys(patch).every((key) =>
        ['display', 'channels', 'order', 'importOnly'].includes(key),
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
      check(
        validChannel(target) && typeof item.imagesOnly === 'boolean',
        'Invalid channel setting.',
      )
      check(isOpen(id, target), 'Channel is no longer open.', 409)
      const key = id + '/' + fold(target, 'ascii')
      if (importOnly && next.imagesOnly[key] !== undefined) continue
      if (next.imagesOnly[key] !== item.imagesOnly) {
        next.imagesOnly[key] = item.imagesOnly
        changed = true
      }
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
    display !== undefined || channels !== undefined || order !== undefined,
    'No settings supplied.',
  )
  return changed ? next : current
}
