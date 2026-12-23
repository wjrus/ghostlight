import type { EpicRuntime, Member } from '../../contract.ts'
import { signoffs } from '../../signoffs.ts'
import { fold } from './chat.ts'
import emojiMap from './lounge/simplemap.json' with { type: 'json' }
import type { ImageAttachment } from './uploads.ts'

export interface CaptionedImage {
  image: ImageAttachment
  text: string
  lifetime?: number
}

export interface Draft {
  private?: boolean // Never include this draft in a reload snapshot or overview.
  text: string
  previous: string[]
  pastedCommand?: boolean
  busy: boolean
  failure: string
  unsent: string
  image?: ImageAttachment
  lifetime?: number
  gallery?: { index: number; others: CaptionedImage[] }
  preparingImages?: boolean
  editingImage?: boolean
}

export function emptyDraft(): Draft {
  return { text: '', previous: [], busy: false, failure: '', unsent: '' }
}

// Tab completion adds a space. Keep arguments and //clear available to EPIC5.
export function isClearCommand(text: string) {
  return /^\/clear[ \t]*$/i.test(text)
}

const commands = [
  ['/join', '#channel', 'Join a channel'],
  ['/query', 'nick', 'Open a direct message'],
  ['/me', 'action', 'Send an action'],
  ['/nick', 'nick', 'Change nickname'],
  ['/whois', 'nick', 'Look up a user'],
  ['/quit', '[message]', 'Disconnect with a signoff'],
  ['/whowas', 'nick', 'Look up a previous nickname'],
  ['/who', '*', 'List people in this channel'],
  ['/names', '#channel', 'List channel nicknames'],
  ['/list', '', 'List channels in the network console'],
  ['/links', '', 'List linked IRC servers'],
  ['/clear', '', 'Clear the screen and keep scrollback'],
  ['/load', 'file.epic', 'Load a saved script'],
  ['/msg', 'nick message', 'Send a private message'],
  ['/notice', 'nick message', 'Send a notice'],
  ['/say', 'message', 'Send text to this chat'],
  ['/part', '#channel', 'Leave a channel'],
  ['/topic', '#channel', 'See the topic'],
  ['/mode', '#channel', 'Check channel modes'],
  ['/invite', 'nick #channel', 'Invite someone to a channel'],
  ['/kick', '#channel nick', 'Remove a member as a channel operator'],
  ['/time', '', 'Show server time'],
  ['/lusers', '', 'Show IRC network statistics'],
  ['/motd', '', 'Read the message of the day'],
  ['/version', '', 'Show server version'],
  ['/away', 'message', 'Set yourself away'],
  ['/echo', 'text', 'Display local output'],
  ['/alias', 'name { ... }', 'Define an alias'],
] as const

export function commandChoices(epic?: EpicRuntime, restricted = false) {
  const choices = new Map<string, { name: string; args: string; detail: string }>()
  for (const [name, args, detail] of commands) {
    if (restricted && ['/alias', '/load'].includes(name)) continue
    choices.set(name, { name, args, detail })
  }
  if (epic && !restricted) {
    const descriptions = new Map(
      epic.commands.map((command) => [command.name, command.description]),
    )
    // EPIC5 resolves a live alias ahead of a built-in command of the same name.
    for (const alias of epic.aliases) {
      if (alias === 'query' || alias === 'clear') continue // Handled locally.
      const name = '/' + alias
      choices.set(name, { name, args: '', detail: descriptions.get(alias) ?? 'EPIC5 alias' })
    }
  }
  return [...choices.values()]
}

export interface Suggestion {
  name: string
  args?: string
  detail?: string
  emoji?: string
  signoff?: boolean
  text: string
  cursor?: number
}

const emojis = Object.entries(emojiMap)

function emojiRank(name: string, query: string) {
  if (name === query) return 0
  // Single-letter aliases like :v: need an exact match. Leave :D: alone.
  if (query.length === 1) return -1
  if (name.startsWith(query)) return 1
  if (name.includes(query)) return 2
  // Also allow abbreviations like :hrey for :heart_eyes:.
  let offset = 0
  for (const letter of query) {
    const index = name.indexOf(letter, offset)
    if (index < 0) return -1
    offset = index + 1
  }
  return 3
}

export function suggestions(
  text: string,
  cursor: number | undefined,
  caption: boolean,
  epic?: EpicRuntime,
  restricted = false,
): Suggestion[] {
  if (!caption && /^\/[a-z0-9_.-]*$/i.test(text)) {
    const prefix = text.toLowerCase()
    return commandChoices(epic, restricted)
      .filter(({ name }) => name.startsWith(prefix))
      .sort((a, b) => Number(b.name === prefix) - Number(a.name === prefix))
      .slice(0, 6)
      .map(({ name, args, detail }) => ({ name, args, detail, text: name + ' ' }))
  }
  // Offer signoffs only for an empty reason. Never replace a custom draft
  // or guess the arguments of a custom /quit alias.
  if (!caption && /^\/quit[ \t]+$/i.test(text) && (restricted || !epic?.aliases.includes('quit'))) {
    return signoffs.map((name) => ({ name, signoff: true, text: '/quit ' + name }))
  }
  if (cursor === undefined) return []
  const token = text.slice(0, cursor).match(/(?:^|\s):([\w+-]+:?)$/)?.[1]
  if (!token || token.length < 2) return []
  const query = token.replace(/:$/, '').toLowerCase()
  const before = text.slice(0, cursor - token.length - 1)
  const after = text.slice(!token.endsWith(':') && text[cursor] === ':' ? cursor + 1 : cursor)
  return emojis
    .map(([name, emoji]) => ({ name, emoji, rank: emojiRank(name, query) }))
    .filter(({ rank }) => rank >= 0)
    .sort((a, b) => a.rank - b.rank || a.name.length - b.name.length)
    .slice(0, 10)
    .map(({ name, emoji }) => ({
      name: ':' + name + ':',
      emoji,
      text: before + emoji + after,
      cursor: before.length + emoji.length,
    }))
}

export function completions(
  text: string,
  cursor: number,
  members: Member[],
  epic?: EpicRuntime,
  recent: string[] = [],
  restricted = false,
) {
  const before = text.slice(0, cursor)
  const prefix = before.match(/\S+$/)?.[0] ?? ''
  if (!prefix) return []
  const start = cursor - prefix.length
  const nickPrefix = prefix.startsWith('@') ? '@' : ''
  const token = fold(prefix.slice(nickPrefix.length))
  const command = start === 0 && token.startsWith('/')
  const names = command
    ? commandChoices(epic, restricted).map(({ name }) => name)
    : members.map((member) => member.nick)
  const end = text.slice(cursor)
  const suffix = start === 0 && !command && !nickPrefix ? ':' : ''
  const candidates = names.filter((name) => fold(name).startsWith(token))
  if (!command && recent.length) {
    const ranks = new Map(recent.map((name, index) => [fold(name), index]))
    candidates.sort(
      (a, b) => (ranks.get(fold(a)) ?? recent.length) - (ranks.get(fold(b)) ?? recent.length),
    )
  }
  return candidates.map((name) => {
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
