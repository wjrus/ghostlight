import type { Message } from '../../contract.ts'
import { channelActivity } from '../../previews.ts'
import { calendarDay, fold } from './chat.ts'

interface Row {
  message: Message
  summary?: string
  joined?: true
  open?: boolean
}

const kinds = ['join', 'part', 'quit', 'nick', 'mode'] as const

// EPIC5 prints "Users on" only while syncing a channel we joined. The join
// itself has no self flag and the current nick may differ from old history.
function joinEnd(messages: Message[], start: number, unreadIndex: number) {
  const first = messages[start]!
  const join = /^\*\*\* (\S+) \(\S*\) has joined channel (\S+)/.exec(first.text)
  const target = fold(first.target)
  if (!join || fold(join[2]!) !== target || first.nick || first.lookup) return
  const nick = fold(join[1]!)
  let end = start + 1
  function take(pattern: RegExp, kind: 'event' | 'output' = 'output') {
    const line = messages[end]
    if (
      !line ||
      end === unreadIndex ||
      line.kind !== kind ||
      line.nick ||
      line.highlight ||
      line.lookup ||
      line.networkId !== first.networkId ||
      fold(line.target) !== target ||
      line.time < first.time ||
      line.time - first.time > 5000 ||
      calendarDay(line.time) !== calendarDay(first.time)
    )
      return
    const match = pattern.exec(line.text)
    if (!match || (match[1] && fold(match[1]) !== target)) return
    end++
    return match
  }

  // Creating a room can produce an initial MODE from the server before
  // NAMES. A dotted server name distinguishes it from a user's mode change.
  // Commit this tentative match only if our nick appears in the list below.
  take(
    /^\*\*\* Mode change "\+[a-zA-Z]+" on channel (\S+) by [a-zA-Z0-9-]+(?:\.[a-zA-Z0-9-]+)+$/,
    'event',
  )
  if (take(/^\*\*\* Topic for (\S+): /)) take(/^\*\*\* The topic was set by \S+ -?\d+ sec ago$/)
  let listed = false
  for (;;) {
    const names = take(/^\*\*\* Users on (\S+): (.+)$/)
    if (!names) break
    listed ||= names[2]!.split(/\s+/).some((name) => fold(name.replace(/^[~&@%+]+/, '')) === nick)
  }
  if (!listed) return
  // EPIC can print one fallback per unadvertised mode before the 324 reply.
  // These lines have no target in their text, so require the matching reply.
  const beforeModes = end
  while (take(/^Defaulting [+-][a-zA-Z] to CHANMODE type D$/)) {
    // take advances the cursor.
  }
  if (!take(/^\*\*\* Mode for channel (\S+) is ".*"$/)) end = beforeModes
  take(/^\*\*\* Channel (\S+) was created at .+$/)
  return end
}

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

  for (let index = 0; index < messages.length; index++) {
    const message = messages[index]!
    const kind = channelActivity(message)
    if (kind === 'join') {
      const end = joinEnd(messages, index, unreadIndex)
      if (end) {
        flush()
        const open = expanded.has(message.id)
        rows.push({ message, summary: 'Joined ' + message.target, joined: true, open })
        if (open)
          for (const detail of messages.slice(index + 1, end)) rows.push({ message: detail })
        index = end - 1
        continue
      }
    }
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
