import type { History, Message } from '../../contract.ts'
import { activityRows } from './activity.ts'

export interface Position {
  id: number
  offset: number
}

interface Cached extends History {
  lastId: number
  through: number
  revision: number
  fetched: number
}
const storageKey = 'epic.reading'
const windows = new Map<string, Cached & { position?: Position }>()
let generation = 0

// Persist only an ID and viewport offset, never a copy of the transcript.
// Keep the last few visited windows in memory for immediate tab switches.
function positions(): Map<string, Position> {
  try {
    const data: unknown = JSON.parse(sessionStorage.getItem(storageKey) || '[]')
    if (Array.isArray(data)) {
      return new Map(
        data
          .slice(-48)
          .filter(
            (entry) =>
              Array.isArray(entry) &&
              typeof entry[0] === 'string' &&
              Number.isSafeInteger(entry[1]?.id) &&
              entry[1].id > 0 &&
              Number.isFinite(entry[1]?.offset),
          ) as [string, Position][],
      )
    }
  } catch {
    // Storage can be disabled.
  }
  return new Map()
}

export function reading(key: string) {
  const session = generation
  const prior = windows.get(key)
  windows.delete(key)
  const position = prior?.position ?? positions().get(key)
  // A busy neighbouring chat can cause old messages to be trimmed even
  // when this chat's last ID has not changed.
  const cached = prior && Date.now() - prior.fetched < 30_000 ? prior : undefined
  return {
    cached,
    position,
    save(location: Position | undefined, page: Cached) {
      // The workspace clears this cache before its children unmount on logout.
      if (session !== generation) return
      const saved = positions()
      saved.delete(key)
      if (location) saved.set(key, location)
      try {
        sessionStorage.setItem(storageKey, JSON.stringify([...saved].slice(-48)))
      } catch {
        // Browser storage is optional.
      }
      windows.delete(key)
      if (page.messages.length > 400) return
      windows.set(key, { ...page, position: location })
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
  try {
    sessionStorage.removeItem(storageKey)
  } catch {
    // Storage can be disabled.
  }
}

export function unreadMessage(message: Message) {
  return !message.self && !message.muted && ['message', 'action', 'notice'].includes(message.kind)
}

type Row = ReturnType<typeof activityRows>[number] & { command?: string }

// Only EPIC-labeled, contiguous response lines from the same lookup belong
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
    let end = i + 1
    while (
      rows[end]?.message.lookup?.id === lookup.id &&
      rows[end]?.message.lookup?.type === lookup.type
    )
      end++
    if (end === i + 1) result.push(current)
    else {
      const command = lookup.type.toUpperCase()
      const open = !collapsed.has(lookup.id)
      result.push({ ...current, command, summary: command + ' · ' + (end - i) + ' lines', open })
      if (open) result.push(...rows.slice(i + 1, end))
      i = end - 1
    }
  }
  return result
}
