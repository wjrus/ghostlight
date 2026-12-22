import type { Message, Network, ReadingList } from '../../contract.ts'
import { chatKey } from './chat.ts'
import { unreadMessage } from './reading.ts'

export const modes = {
  attention: 'Inbox',
  unread: 'All unread',
  mentions: 'Mentions',
  dm: 'Direct',
  all: 'Search',
  saved: 'Saved',
  reminders: 'Reminders',
}
export type Mode = keyof typeof modes

// Read receipts and Done arrive independently. Only subtract dismissals that
// still belong to the chat's unread range, never from a newer mention.
export function alertCounts(networks: Network[], dismissed?: ReadingList['dismissedAlerts']) {
  const byChat = new Map<string, number>()
  let total = 0
  for (const network of networks) {
    for (const chat of network.chats) {
      if (!chat.unread || chat.history?.sensitive) continue
      let count = chat.kind === 'query' ? chat.unread : Math.min(chat.mentions, chat.unread)
      if (!count) continue
      const key = chatKey({ networkId: network.id, target: chat.target })
      for (const id of dismissed?.[key] ?? []) {
        if (id > chat.readThrough && id <= chat.lastId) count--
      }
      if (count <= 0) continue
      byChat.set(key, count)
      total += count
    }
  }
  return { byChat, total }
}

export function searchParams(
  mode: Mode,
  network: string,
  query: string,
  unread: boolean,
  list: ReadingList,
) {
  const params: Record<string, string> = { q: query.trim(), mode: 'all' }
  if (network) params.networkId = network
  if (mode === 'saved' || mode === 'reminders') {
    const ids = mode === 'saved' ? list.bookmarks : list.reminders.map((item) => item.id)
    if (!ids.length) return
    params.ids = ids.join(',')
  } else if (mode === 'unread') params.unread = '1'
  else if (mode !== 'all') {
    params.mode = mode
    if (unread) {
      params.unread = '1'
      params.unhandled = '1'
    }
  }
  return params
}

// Search text and operators are evaluated on the server. For live, unfiltered
// views we can identify new items directly from the existing message stream.
export function eligible(message: Message, params: Record<string, string> | undefined) {
  if (
    !params ||
    params.ids ||
    params.q ||
    (params.networkId && params.networkId !== message.networkId)
  )
    return false
  if (params.mode === 'all') return !params.unread || unreadMessage(message)
  if (!unreadMessage(message)) return false
  const direct = !/^[#&*]/.test(message.target)
  if (params.mode === 'dm') return direct
  if (params.mode === 'mentions') return message.highlight
  return message.highlight || direct
}

export function readPositions(networks: Network[]) {
  const positions = new Map<string, number>()
  for (const net of networks)
    for (const room of net.chats)
      positions.set(chatKey({ networkId: net.id, target: room.target }), room.readThrough)
  return positions
}

export function visibleResults(
  items: Message[],
  params: Record<string, string> | undefined,
  positions: Map<string, number>,
  handled: Set<number>,
) {
  if (!params) return []
  if (params.ids) return items
  return items.filter((item) => {
    const through = positions.get(chatKey(item))
    return (
      through !== undefined &&
      (!params.unread || item.id > through) &&
      (!params.unhandled || !handled.has(item.id))
    )
  })
}

// Leave unknown operators in the text, matching the search worker.
export function parseFilters(query: string) {
  const fields = {
    from: '',
    in: '',
    before: '',
    after: '',
    images: false,
    mentions: false,
    text: '',
  }
  fields.text = query
    .replace(
      /(^|\s)(from|in|after|before|has):(\S+)/gi,
      (token: string, space: string, raw: string, value: string) => {
        const key = raw.toLowerCase()
        if (key === 'has' && value.toLowerCase() === 'image') fields.images = true
        else if (key === 'has' && value.toLowerCase() === 'mention') fields.mentions = true
        else if (key === 'from' || key === 'in' || key === 'after' || key === 'before')
          fields[key] = value
        else return token
        return space
      },
    )
    .trim()
    .replace(/ {2,}/g, ' ')
  return fields
}

export function filterQuery(fields: ReturnType<typeof parseFilters>) {
  return [
    fields.text.trim(),
    fields.from && 'from:' + fields.from,
    fields.in && 'in:' + fields.in,
    fields.after && 'after:' + fields.after,
    fields.before && 'before:' + fields.before,
    fields.images && 'has:image',
    fields.mentions && 'has:mention',
  ]
    .filter(Boolean)
    .join(' ')
}

export function searchExcerpt(text: string, phrase: string, short = false) {
  const at = phrase ? text.toLowerCase().indexOf(phrase.toLowerCase()) : -1
  if (at < 0) return { start: text, match: '', end: '' }
  // Include the match even when the result is a long line on a narrow phone.
  const leading =
    short && at > 34 ? '…' + Array.from(text.slice(0, at)).slice(-26).join('') : text.slice(0, at)
  return {
    start: leading,
    match: text.slice(at, at + phrase.length),
    end: text.slice(at + phrase.length),
  }
}
