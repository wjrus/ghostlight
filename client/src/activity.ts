import type { Message } from '../../contract.ts'
import { channelActivity } from '../../previews.ts'
import { calendarDay } from './chat.ts'

interface Row {
  message: Message
  summary?: string
  open?: boolean
}

const kinds = ['join', 'part', 'quit', 'nick', 'mode'] as const

// Group only the rendered timeline. History paging, read receipts and typed
// input history continue to work from the complete, ordered message list.
export function activityRows(
  messages: Message[],
  unreadIndex: number,
  expanded?: ReadonlySet<number>,
): Row[] {
  if (!expanded) return messages.map((message) => ({ message }))
  const rows: Row[] = []
  const pending: Message[] = []
  const counts = { join: 0, part: 0, quit: 0, nick: 0, mode: 0 }

  const flush = () => {
    const first = pending[0]
    if (!first) return
    if (pending.length === 1) rows.push({ message: first })
    else {
      const summary = kinds
        .filter((kind) => counts[kind])
        .map((kind) => {
          const label = kind === 'nick' || kind === 'mode' ? kind + ' change' : kind
          return counts[kind] + ' ' + label + (counts[kind] === 1 ? '' : 's')
        })
        .join(' · ')
      const open = expanded.has(first.id)
      rows.push({ message: first, summary, open })
      if (open) for (const message of pending.slice(1)) rows.push({ message })
    }
    pending.length = 0
    for (const kind of kinds) counts[kind] = 0
  }

  for (const [index, message] of messages.entries()) {
    const kind = channelActivity(message)
    const first = pending[0]
    if (
      first &&
      (!kind || index === unreadIndex || calendarDay(message.time) !== calendarDay(first.time))
    )
      flush()
    if (kind) {
      counts[kind]++
      pending.push(message)
    } else rows.push({ message })
  }
  flush()
  return rows
}
