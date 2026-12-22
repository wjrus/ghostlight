import type { History, Message } from '../../contract.ts'
import { activityRows } from './activity.ts'
import { clearMediaSizes, saveMediaSizes } from './mediaSize.ts'
import { whoisEnd, whoisNick } from './whois.ts'

export interface Position {
  id: number
  offset: number
}

export type ReadingOrigin = Position | 'live'

interface ReadingState {
  position?: Position
  origin?: ReadingOrigin
}

interface Cached extends History {
  lastId: number
  through: number
  revision: number
  fetched: number
}
const storageKey = 'ghostlight.reading'
const windows = new Map<string, Cached & ReadingState>()
let generation = 0

function point(value: unknown): Position | undefined {
  if (!value || typeof value !== 'object') return
  const { id, offset } = value as Partial<Position>
  if (
    typeof id === 'number' &&
    Number.isSafeInteger(id) &&
    id > 0 &&
    typeof offset === 'number' &&
    Number.isFinite(offset)
  )
    return { id, offset }
  return undefined
}

// Persist only message IDs, offsets and the live-edge flag. Never store text.
// Keep the last few visited windows in memory for immediate tab switches.
function positions() {
  const result = new Map<string, ReadingState>()
  try {
    const data: unknown = JSON.parse(sessionStorage.getItem(storageKey) || '[]')
    if (Array.isArray(data)) {
      for (const entry of data.slice(-48)) {
        if (!Array.isArray(entry) || typeof entry[0] !== 'string') continue
        const [key, saved] = entry
        // Older tabs saved just the current point.
        const position = point(saved?.position) ?? point(saved)
        const origin = saved?.origin === 'live' ? 'live' : point(saved?.origin)
        if (position || origin) result.set(key, { position, origin })
      }
    }
  } catch {
    // Storage can be disabled.
  }
  return result
}

export function reading(key: string) {
  const session = generation
  const prior = windows.get(key)
  windows.delete(key)
  const { position, origin } = prior ?? positions().get(key) ?? {}
  // A busy neighbouring chat can cause old messages to be trimmed even
  // when this chat's last ID has not changed.
  const cached = prior && Date.now() - prior.fetched < 30_000 ? prior : undefined
  return {
    cached,
    position,
    origin,
    save(location: Position | undefined, page: Cached, origin?: ReadingOrigin) {
      // The workspace clears this cache before its children unmount on logout.
      if (session !== generation) return
      saveMediaSizes()
      const saved = positions()
      saved.delete(key)
      if (location || origin) saved.set(key, { position: location, origin })
      try {
        sessionStorage.setItem(storageKey, JSON.stringify([...saved].slice(-48)))
      } catch {
        // Browser storage is optional.
      }
      windows.delete(key)
      if (page.messages.length > 400) return
      windows.set(key, { ...page, position: location, origin })
      if (windows.size > 8) windows.delete(windows.keys().next().value!)
      let remaining = 1_000_000
      for (const [name, entry] of [...windows].reverse()) {
        for (const message of entry.messages) remaining -= message.text.length
        if (remaining < 0) windows.delete(name)
      }
    },
  }
}

export function clearReading() {
  generation++
  windows.clear()
  clearMediaSizes()
  try {
    sessionStorage.removeItem(storageKey)
  } catch {
    // Storage can be disabled.
  }
}

export function unreadMessage(message: Message) {
  return !message.self && !message.muted && ['message', 'action', 'notice'].includes(message.kind)
}

type Row = ReturnType<typeof activityRows>[number] & {
  command?: string
  whois?: string
  whoisLast?: 'complete' | 'partial'
}

// Only EPIC5-labeled, contiguous response lines from the same lookup belong
// together. Search and the underlying message list always retain every line.
export function timelineRows(
  messages: Message[],
  unreadIndex: number,
  expanded: ReadonlySet<number> | undefined,
  collapsed: ReadonlySet<string>,
): Row[] {
  const rows = activityRows(messages, unreadIndex, expanded)
  if (!messages.some((message) => message.lookup)) return rows
  const result: Row[] = []
  for (let i = 0; i < rows.length; i++) {
    const current = rows[i]!
    const lookup = current.message.lookup
    if (!lookup) {
      result.push(current)
      continue
    }
    // A comma-separated lookup can cover several nicks. Keep its original
    // grouping instead of attributing nickless channel/server lines to one.
    let whois =
      lookup.type === 'whois' && current.message.kind === 'output'
        ? whoisNick(current.message.text)
        : undefined
    let end = i + 1
    while (
      rows[end]?.message.lookup?.id === lookup.id &&
      rows[end]?.message.lookup?.type === lookup.type
    ) {
      const next = rows[end]!.message
      if (whois && (next.kind !== 'output' || whoisNick(next.text))) whois = undefined
      end++
    }
    if (end === i + 1) result.push(current)
    else {
      const command = lookup.type.toUpperCase()
      const open = !collapsed.has(lookup.id)
      const summary = command + ' · ' + (whois ?? end - i + ' lines')
      result.push({ ...current, command, summary, open, whois })
      if (open && whois) {
        for (let j = i + 1; j < end; j++) {
          const row = rows[j]!
          const item: Row = { ...row, whois }
          if (j === end - 1)
            item.whoisLast = whoisEnd(whois, row.message.text) ? 'complete' : 'partial'
          result.push(item)
        }
      } else if (open) result.push(...rows.slice(i + 1, end))
      i = end - 1
    }
  }
  return result
}
