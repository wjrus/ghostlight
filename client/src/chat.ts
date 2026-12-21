import { validChannel, type Chat, type Message, type Network } from '../../contract.ts'
import parseStyle, { type Fragment } from './lounge/parseStyle.ts'

export interface Address {
  networkId: string
  target: string
}

export function fold(value: string): string {
  return value.replace(/[A-Z]/g, (letter) => letter.toLowerCase())
}

export function chatKey(address: Address): string {
  return address.networkId + '/' + fold(address.target)
}

export function chatAt(network: Network, target: string): Chat | undefined {
  const key = fold(target)
  return network.chats.find((chat) => fold(chat.target) === key)
}

export function channelName(raw: string): string {
  return /^[#&]/.test(raw) ? raw : '#' + raw
}

export function channelList(raw: string): string[] {
  return raw.trim()
    ? raw
        .trim()
        .split(/[\s,]+/)
        .filter(Boolean)
        .map(channelName)
    : []
}

export function parseCommand(text: string) {
  const [, command = '', args = ''] = /^\/([a-z]+)(?:\s+(.*))?$/i.exec(text) ?? []
  return { command: command.toLowerCase(), args: args.trim() }
}

export function mergedMessages(older: Message[], newer: Message[]): Message[] {
  const last = older.at(-1)?.id ?? 0
  return older.concat(newer.filter((message) => message.id > last))
}

const shortTime = new Intl.DateTimeFormat([], {
  hour: '2-digit',
  minute: '2-digit',
  hourCycle: 'h23',
})
const longTime = new Intl.DateTimeFormat([], {
  hour: '2-digit',
  minute: '2-digit',
  second: '2-digit',
  hourCycle: 'h23',
})
const twelveHour = new Intl.DateTimeFormat([], {
  hour: 'numeric',
  minute: '2-digit',
  hourCycle: 'h12',
})
const twelveHourSeconds = new Intl.DateTimeFormat([], {
  hour: 'numeric',
  minute: '2-digit',
  second: '2-digit',
  hourCycle: 'h12',
})
const day = new Intl.DateTimeFormat([], {
  weekday: 'long',
  month: 'short',
  day: 'numeric',
  year: 'numeric',
})

export function timestamp(time: number, seconds: boolean, ampm = false) {
  if (ampm) return (seconds ? twelveHourSeconds : twelveHour).format(time)
  return (seconds ? longTime : shortTime).format(time)
}

export function calendarDay(time: number) {
  return day.format(time)
}

export function plainText(text: string) {
  return parseStyle(text)
    .map((part) => part.text)
    .join('')
}

interface TextRun {
  fragments: Fragment[]
  link?: string
  channel?: string
}

// Leave unknown protocols, credentials and deceptive bidirectional URLs as text.
export function httpLink(raw: string): string | undefined {
  if (
    !/^https?:\/\//i.test(raw) ||
    /[\s\u0000-\u001f\u007f\\\u202a-\u202e\u2066-\u2069]/u.test(raw)
  )
    return
  try {
    const url = new URL(raw)
    return !url.username && !url.password ? url.href : undefined
  } catch {
    return
  }
}

// Identify links after removing IRC decoration, then restore styles even when
// a control code bisects the visible URL. Never interpolate text into HTML.
export function textRuns(text: string): TextRun[] {
  const fragments = parseStyle(text)
  const plain = fragments.map((part) => part.text).join('')
  const runs: TextRun[] = []
  let cursor = 0
  let index = 0

  function emit(end: number, target?: Pick<TextRun, 'link' | 'channel'>) {
    if (end <= cursor) return
    const parts = []
    while (index < fragments.length) {
      const part = fragments[index]
      if (!part || part.start >= end) break
      parts.push({
        ...part,
        text: part.text.slice(Math.max(0, cursor - part.start), end - part.start),
      })
      if (part.end > end) break
      index++
    }
    runs.push({ ...target, fragments: parts })
    cursor = end
  }

  for (const match of plain.matchAll(/(?:^|[\s(<])((?:https?:\/\/|[#&])[^\s<>"]+)/gi)) {
    const original = match[1]
    if (!original) continue
    let token = original.replace(/[.,!:;?]+$/, '')
    if (token.endsWith(')') && token.split('(').length < token.split(')').length)
      token = token.slice(0, -1)
    const link = httpLink(token)
    const channel = validChannel(token) ? token : undefined
    if (!link && !channel) continue
    const start = match.index + match[0].length - original.length
    emit(start)
    emit(start + token.length, { link, channel })
  }
  emit(plain.length)
  return runs
}
