import { validChannel, type Message } from '../../contract.ts'
import { directoryEntry, type DirectoryEntry } from './administration.ts'
import { calendarDay, fold } from './chat.ts'
import { whoisEnd, whoisNick } from './whois.ts'

export type TableLine =
  | { type: 'who'; nick: string; flags: string; address: string; name: string }
  | { type: 'list'; channel?: DirectoryEntry; truncated?: boolean }
  | { type: 'links'; server: string; uplink: string; hops: string; description: string }

export type ReplyLine = TableLine | { type: 'whois'; nick: string }

interface Group {
  key: string
  command: string
  title: string
  end: number
  lines?: ReplyLine[]
  complete?: boolean
}

type Rows = { message: Message }[]

function output(message: Message) {
  return message.kind === 'output' && !message.nick && !message.self && !message.highlight
}

// EPIC5's builtins print a padded WHO table, while the C formatter uses a
// tab and includes the hop count in parentheses. Builtins can truncate both
// channel and nick, so use the actual target and never act on the shown nick.
function who(message: Message): TableLine | undefined {
  const row = /^([#&]\S+)[ \t]+(\S+) +([HG]\S*) +([^\s@]+@\S+) \((.*)\) *$/.exec(message.text)
  if (!row || !validChannel(message.target)) return
  const channel = fold(row[1]!)
  const target = fold(message.target)
  if (channel !== target && !(channel.length === 15 && target.startsWith(channel))) return
  return { type: 'who', nick: row[2]!, flags: row[3]!, address: row[4]!, name: row[5]! }
}

function list(text: string, first = false): TableLine | undefined {
  if (text === '*** Channel list truncated. Request a narrower match.')
    return { type: 'list', truncated: true }
  // Without a header, require EPIC5's tab separator to start a list.
  if (first && !/^\*\*\* \S+\t/.test(text)) return
  const privateRow = /^\*\*\* Prv\s+(\d{1,9})(?:\s+(.*))?$/.exec(text)
  const channel = privateRow
    ? { name: 'Prv', users: Number(privateRow[1]), topic: privateRow[2] ?? '' }
    : directoryEntry(text)
  if (!channel) return
  return { type: 'list', channel }
}

function links(text: string): TableLine | undefined {
  const row = /^\*\*\* (\S+)\s+(\S+)\s+(\d{1,9})(?:\s+(.*))?$/.exec(text)
  if (!row) return
  return {
    type: 'links',
    server: row[1]!,
    uplink: row[2]!,
    hops: row[3]!,
    description: row[4] ?? '',
  }
}

function count(total: number, noun: string) {
  return total + ' ' + noun + (total === 1 ? '' : 's')
}

function endMarker(target: string, text: string) {
  if (target === '*') return /^\*\*\* End of \/?LIST(?: list)?\.?\s*$/i.test(text)
  const channel = /^\*\*\* (?:\S+ )?(\S+) End of \/?WHO(?: list)?\.?\s*$/i.exec(text)?.[1]
  return !!channel && fold(channel) === fold(target)
}

function lookupGroup(
  rows: Rows,
  start: number,
  lookup: NonNullable<Message['lookup']>,
): Group | undefined {
  let end = start + 1
  while (
    rows[end]?.message.lookup?.id === lookup.id &&
    rows[end]?.message.lookup?.type === lookup.type
  )
    end++
  if (end === start + 1) return
  const group = { key: lookup.id, command: lookup.type.toUpperCase(), end }
  const messages = rows.slice(start, end).map((row) => row.message)
  if (messages.every(output)) {
    const first = messages[0]!
    const last = messages.at(-1)!
    if (lookup.type === 'whois') {
      // A comma-separated lookup may include several identities.
      const nick = whoisNick(first.text)
      if (nick && !messages.slice(1).some((message) => whoisNick(message.text)))
        return {
          ...group,
          title: nick,
          lines: messages.map(() => ({ type: 'whois', nick })),
          complete: whoisEnd(nick, last.text),
        }
    }
    if (lookup.type === 'links') {
      const complete = /^\*\*\* \S+ End of \/?LINKS(?: list)?\.?\s*$/i.test(last.text)
      const lines = (complete ? messages.slice(0, -1) : messages).map((message) =>
        links(message.text),
      )
      if (lines.every((line) => line !== undefined))
        return { ...group, title: count(lines.length, 'server'), lines, complete }
    }
  }
  return { ...group, title: count(messages.length, 'line') }
}

// WHO and LIST have no request ID. Recognize only contiguous stock output
// in its original buffer. Long LIST windows can start or end mid-response.
export function replyGroup(rows: Rows, start: number, unreadId?: number): Group | undefined {
  const first = rows[start]!.message
  if (first.lookup) return lookupGroup(rows, start, first.lookup)
  if (!output(first)) return
  const directory = first.target === '*'
  const header = directory && first.text.trimEnd() === '*** Channel Users Topic'
  const line: TableLine | undefined = header
    ? { type: 'list' }
    : directory
      ? list(first.text, true)
      : who(first)
  if (!line) return
  const lines = [line]
  let complete = false
  let end = start + 1
  const day = calendarDay(first.time)
  for (; end < rows.length; end++) {
    const next = rows[end]!.message
    if (
      next.lookup ||
      !output(next) ||
      next.target !== first.target ||
      next.networkId !== first.networkId ||
      next.id === unreadId ||
      next.time < first.time ||
      next.time - first.time > 30_000 ||
      calendarDay(next.time) !== day
    )
      break
    if (endMarker(first.target, next.text)) {
      complete = true
      end++
      break
    }
    const item = directory ? list(next.text) : who(next)
    if (!item) break
    lines.push(item)
  }
  if (end === start + 1) return
  const command = directory ? 'LIST' : 'WHO'
  const title = !directory
    ? first.target
    : header && complete && !lines.some((line) => line.type === 'list' && line.truncated)
      ? count(lines.length - 1, 'channel')
      : 'Channels'
  return { key: command + ':' + first.id, command, title, lines, end, complete }
}
