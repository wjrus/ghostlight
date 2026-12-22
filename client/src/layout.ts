import { legacyNamespace } from '../../compat.ts'
import { ranges } from '../../themes.ts'
import type { Message, Network } from '../../contract.ts'
import { chatAt, chatKey, type Address } from './chat.ts'

export interface LayoutOptions {
  sidebar?: number
  members?: number
  split?: number
  density: 'theme' | 'compact' | 'comfortable' | 'spacious'
  clock: 'theme' | '12h' | '24h' | 'hidden'
  group: boolean
}

export interface SavedLayout {
  name: string
  active: string
  watching?: string
  options: LayoutOptions
  members: boolean
  focus: boolean
}

export const layoutLimit = 16

export const paneRanges = {
  sidebar: ranges.sidebarWidth,
  members: ranges.membersWidth,
  split: [30, 65],
} as const

export const paneLabels = {
  sidebar: 'Sidebar width',
  members: 'Member list width',
  split: 'Watching pane width',
} as const

function width(value: unknown, [min, max]: readonly [number, number]) {
  return typeof value === 'number' && Number.isInteger(value) && value >= min && value <= max
    ? value
    : undefined
}

export function layoutOptions(data?: unknown): LayoutOptions {
  const value = data && typeof data === 'object' ? data : {}
  const density: unknown = Reflect.get(value, 'density')
  const clock: unknown = Reflect.get(value, 'clock')
  return {
    sidebar: width(Reflect.get(value, 'sidebar'), paneRanges.sidebar),
    members: width(Reflect.get(value, 'members'), paneRanges.members),
    split: width(Reflect.get(value, 'split'), paneRanges.split),
    density:
      density === 'compact' || density === 'comfortable' || density === 'spacious'
        ? density
        : 'theme',
    clock: clock === '12h' || clock === '24h' || clock === 'hidden' ? clock : 'theme',
    group: Reflect.get(value, 'group') === true,
  }
}

export function layoutName(name: string) {
  return name.trim().length > 0 && name.length <= 40 && !/[\p{Cc}\p{Cf}]/u.test(name)
}

export function savedLayouts(data: unknown) {
  if (!Array.isArray(data)) return []
  const result: SavedLayout[] = []
  const digest = (key: unknown) => typeof key === 'string' && /^[a-f0-9]{64}$/.test(key)
  for (const item of data.slice(0, layoutLimit)) {
    if (
      !item ||
      typeof item.name !== 'string' ||
      !layoutName(item.name) ||
      result.some(({ name }) => name.toLowerCase() === item.name.trim().toLowerCase()) ||
      !digest(item.active) ||
      (item.watching !== undefined && (!digest(item.watching) || item.watching === item.active))
    )
      continue
    result.push({
      name: item.name.trim(),
      active: item.active,
      watching: item.watching,
      options: layoutOptions(item.options),
      members: item.members === true,
      focus: item.focus === true,
    })
  }
  return result
}

const spacing = { compact: [1, 3], comfortable: [4, 6], spacious: [7, 9] } as const

export function layoutStyle(options: LayoutOptions) {
  const style: Record<string, string> = {}
  if (options.sidebar) style['--sidebar-width'] = options.sidebar + 'px'
  if (options.members) style['--members-width'] = options.members + 'px'
  if (options.split) {
    style['--primary-share'] = 100 - options.split + 'fr'
    style['--watch-share'] = options.split + 'fr'
  }
  if (options.density !== 'theme') {
    const [row, list] = spacing[options.density]
    style['--row-padding'] = row + 'px'
    style['--list-padding'] = list + 'px'
  }
  return style
}

// A saved layout only identifies an already open chat. Avoid persisting room
// names, network IDs or nicknames as plain text in local storage.
export async function layoutKey(address: Address) {
  // The digest domain is part of the saved layout format.
  const bytes = new TextEncoder().encode(legacyNamespace + '-layout:' + chatKey(address))
  const hash = await crypto.subtle.digest('SHA-256', bytes)
  return Array.from(new Uint8Array(hash), (byte) => byte.toString(16).padStart(2, '0')).join('')
}

export function availableRoom(networks: Network[], address: Address) {
  const network = networks.find((entry) => entry.id === address.networkId)
  const room = network && chatAt(network, address.target)
  return !!room && !room.history?.sensitive
}

export async function resolveLayout(networks: Network[], saved: SavedLayout) {
  const chats = networks.flatMap(({ id, chats }) =>
    chats
      .filter((chat) => !chat.history?.sensitive)
      .map(({ target }) => ({ networkId: id, target })),
  )
  let active: Address | undefined
  let watching: Address | undefined
  // Limit simultaneous Web Crypto operations even on large networks.
  for (let i = 0; i < chats.length; i += 64) {
    await Promise.all(
      chats.slice(i, i + 64).map(async (address) => {
        const key = await layoutKey(address)
        if (key === saved.active) active = address
        if (key === saved.watching) watching = address
      }),
    )
    if (active && (!saved.watching || watching)) return { active, watching }
  }
  return undefined
}

// Repeat the name periodically in a long run. Never group across a divider,
// day boundary, highlight, speaker change or non-chat event.
export function groupedMessages(messages: Message[], divider?: number, clearedThrough?: number) {
  const grouped = new Set<number>()
  let count = 1
  for (const [index, message] of messages.entries()) {
    const previous = messages[index - 1]
    if (
      count < 6 &&
      message.id !== divider &&
      previous &&
      !(
        clearedThrough !== undefined &&
        previous.id <= clearedThrough &&
        message.id > clearedThrough
      ) &&
      message.nick &&
      message.kind === 'message' &&
      previous.kind === 'message' &&
      !message.highlight &&
      !previous.highlight &&
      !message.muted &&
      !previous.muted &&
      message.nick === previous.nick &&
      message.self === previous.self &&
      message.time >= previous.time &&
      message.time - previous.time < 300_000 &&
      new Date(message.time).toDateString() === new Date(previous.time).toDateString()
    ) {
      grouped.add(message.id)
      count++
    } else count = 1
  }
  return grouped
}
