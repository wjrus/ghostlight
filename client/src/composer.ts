import type { Member } from '../../contract.ts'
import { fold } from './chat.ts'
import type { ImageAttachment } from './uploads.ts'

export interface Draft {
  text: string
  previous: string[]
  busy: boolean
  failure: string
  unsent: string
  image?: ImageAttachment
}

export function emptyDraft(): Draft {
  return { text: '', previous: [], busy: false, failure: '', unsent: '' }
}

export const commands = [
  ['/join', '#channel', 'Join a channel'],
  ['/query', 'nick', 'Open a direct message'],
  ['/me', 'action', 'Send an action'],
  ['/nick', 'nick', 'Change nickname'],
  ['/whois', 'nick', 'Look up a user'],
  ['/load', 'file.epic', 'Load a saved script'],
  ['/msg', 'nick message', 'Send a private message'],
  ['/part', '#channel', 'Leave a channel'],
  ['/topic', '#channel', 'See the topic'],
  ['/away', 'message', 'Set yourself away'],
  ['/echo', 'text', 'Display local output'],
  ['/alias', 'name { ... }', 'Define an alias'],
] as const

export function completions(text: string, cursor: number, members: Member[]) {
  const before = text.slice(0, cursor)
  const prefix = before.match(/\S+$/)?.[0] ?? ''
  if (!prefix) return []
  const start = cursor - prefix.length
  const nickPrefix = prefix.startsWith('@') ? '@' : ''
  const token = fold(prefix.slice(nickPrefix.length))
  const command = start === 0 && token.startsWith('/')
  const names = command ? commands.map(([name]) => name) : members.map((member) => member.nick)
  const end = text.slice(cursor)
  const suffix = start === 0 && !command && !nickPrefix ? ':' : ''
  return names
    .filter((name) => fold(name).startsWith(token))
    .map((name) => {
      const left = text.slice(0, start) + nickPrefix + name + suffix + (/^\s/.test(end) ? '' : ' ')
      return { text: left + end, cursor: left.length }
    })
}

export function bytesLeft(target: string, value: string) {
  const size = (part: string) => new TextEncoder().encode(part).length
  const action = /^\/me\s(.*)$/i.exec(value)
  if (action?.[1] !== undefined) return 491 - size(target) - size(action[1])
  if (!value.startsWith('/')) return 500 - size(target) - size(value)
  return Math.min(4000, 4093 - size(target)) - size(value)
}
