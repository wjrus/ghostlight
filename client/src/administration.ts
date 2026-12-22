import { validChannel, validNick, type Message, type Network } from '../../contract.ts'
import { fold, plainText } from './chat.ts'

export const switches = [
  ['i', 'Invite only'],
  ['m', 'Moderated'],
  ['n', 'Block outside messages'],
  ['p', 'Private'],
  ['s', 'Secret'],
  ['t', 'Operators set the topic'],
] as const

export const accessLists = [
  ['b', 'Bans'],
  ['e', 'Ban exceptions'],
  ['I', 'Invite exceptions'],
  ['q', 'Quiets'],
] as const

export const memberActions = [
  ['invite', 'Invite'],
  ['+o', 'Give operator status'],
  ['-o', 'Remove operator status'],
  ['+v', 'Give voice'],
  ['-v', 'Remove voice'],
  ['kick', 'Kick'],
  ['ban', 'Ban this nickname'],
  ['quiet', 'Quiet this nickname'],
] as const

export type AccessList = (typeof accessLists)[number][0]
export type MemberAction = (typeof memberActions)[number][0]
export type Change =
  | { kind: 'topic'; text: string }
  | { kind: 'clear' }
  | { kind: 'switch'; mode: (typeof switches)[number][0]; enable: boolean }
  | { kind: 'mask'; mode: AccessList; mask: string; add: boolean }
  | { kind: 'member'; action: MemberAction; nick: string; reason?: string }

// The client submits ordinary EPIC5 input only. Each argument which must fit
// one word is validated separately, including server-provided masks.
const unsafe = /[\x00-\x1f\x7f-\x9f\u2028-\u202e\u2066-\u2069\ud800-\udfff]/u
function argument(value: string) {
  return !unsafe.test(value) && !/[\s,;]/.test(value)
}
function maskAllowed(value: string) {
  return !!value && argument(value) && !/^[:+-]/.test(value) && value.length <= 256
}

// A +letter without arguments changes a flag on some servers and lists
// masks on others. Require a single, unambiguous advertised role. Never
// guess from the letter alone or interpret a member status as a list.
export function channelModes(features: Network['features']) {
  const prefix = /^\(([A-Za-z]+)\)([!-~]+)$/.exec(
    features?.find((item) => item.name === 'PREFIX')?.value ?? '',
  )
  const groups = features?.find((item) => item.name === 'CHANMODES')?.value?.split(',') ?? []
  const statuses = prefix?.[1] ?? ''
  const advertised =
    groups.length === 4 &&
    groups.every((group) => /^[a-zA-Z]*$/.test(group)) &&
    !!prefix &&
    statuses.length === prefix[2]?.length
  const all = statuses + groups.join('')
  function role(group: string | undefined, letter: string) {
    return (
      advertised &&
      letter.length === 1 &&
      !!group?.includes(letter) &&
      all.indexOf(letter) === all.lastIndexOf(letter)
    )
  }
  function list(letter: AccessList) {
    return accessLists.some(([key]) => key === letter) && role(groups[0], letter)
  }
  function flag(letter: string) {
    return switches.some(([key]) => key === letter) && role(groups[3], letter)
  }
  function member(action: MemberAction) {
    if (action === 'invite' || action === 'kick') return true
    if (action === 'ban' || action === 'quiet') return list(action === 'ban' ? 'b' : 'q')
    return memberActions.some(([key]) => key === action) && role(statuses, action.slice(1))
  }
  return { list, flag, member }
}

export function readModes(
  channel: string,
  kind: 'modes' | AccessList,
  features: Network['features'],
) {
  if (!validChannel(channel) || !argument(channel)) throw Error('Choose a single joined channel.')
  if (kind !== 'modes' && !channelModes(features).list(kind))
    throw Error('This network does not advertise that access list unambiguously.')
  return '//mode ' + channel + (kind === 'modes' ? '' : ' +' + kind)
}

export function changeCommand(
  channel: string,
  change: Change,
  features: Network['features'],
): string {
  if (!validChannel(channel) || !argument(channel)) throw Error('Choose a single joined channel.')
  const supported = channelModes(features)
  const mode = '/mode ' + channel + ' '
  let result: string
  switch (change.kind) {
    case 'topic':
      if (!change.text.trim()) throw Error('Enter a topic or use Clear topic.')
      result = '/topic ' + channel + ' ' + change.text
      break
    case 'clear':
      result = '/topic -' + channel
      break
    case 'switch':
      if (!supported.flag(change.mode)) throw Error('Unsupported channel mode.')
      result = mode + (change.enable ? '+' : '-') + change.mode
      break
    case 'mask':
      if (!supported.list(change.mode))
        throw Error('This network does not advertise that access list unambiguously.')
      if (!maskAllowed(change.mask))
        throw Error('Use one mask without spaces, commas or command separators.')
      if (change.mode === 'q' && !/[!@]/.test(change.mask))
        throw Error('Use a host mask for quiets. Some networks use +q for owners.')
      result = mode + (change.add ? '+' : '-') + change.mode + ' ' + change.mask
      break
    case 'member': {
      const { action, nick, reason } = change
      if (!supported.member(action)) throw Error('Unsupported member action on this network.')
      if (!validNick(nick)) throw Error('Choose a valid nickname and action.')
      if (action === 'invite') result = '/invite ' + nick + ' ' + channel
      else if (action === 'kick')
        result = '/kick ' + channel + ' ' + nick + (reason ? ' ' + reason : '')
      else if (action === 'ban' || action === 'quiet')
        result = mode + (action === 'ban' ? '+b' : '+q') + ' ' + nick + '!*@*'
      else result = mode + action + ' ' + nick
      break
    }
  }
  if (unsafe.test(result)) throw Error('Use one line without control characters.')
  if (new TextEncoder().encode(result).length > 500)
    throw Error('Shorten this command to 500 UTF-8 bytes or less.')
  return result
}

export interface DirectoryEntry {
  name: string
  users: number
  topic: string
}
export interface Mask {
  value: string
  by?: string
  age?: string
}
export type Query = 'directory' | 'modes' | AccessList | 'action'
const labels = { b: 'bans', e: 'exceptions', I: 'invites' } as const

// These are EPIC5's *displayed* lines. Do not parse IRC frames, infer
// permissions or treat matching lines from a chat participant as replies.
export function directoryEntry(text: string): DirectoryEntry | undefined {
  const match = /^\*\*\*\s+([#&]\S+)\s+(\d{1,9})(?:\s+(.*))?$/.exec(text)
  if (!match?.[1] || !validChannel(match[1]) || !argument(match[1])) return
  return { name: match[1], users: Number(match[2]), topic: match[3] ?? '' }
}

export function modeMask(mode: AccessList, channel: string, text: string): Mask | undefined {
  const match =
    mode === 'q'
      ? /^\*\*\* (\S+) q (\S+)(?: (\S+) (\d{1,12}))?$/.exec(text)
      : /^\*\*\* (\S+) (\S+)(?:\s+set by\s+(\S+)\s+(-?\d{1,12}) sec ago)?$/.exec(text)
  if (!match?.[1] || !match[2] || fold(match[1]) !== fold(channel) || !maskAllowed(match[2])) return
  const seconds = Number(match[4])
  const age =
    match[4] &&
    new Date(mode === 'q' ? seconds * 1000 : Date.now() - seconds * 1000).toLocaleString()
  return { value: match[2], by: match[3], age }
}

export class Reply {
  readonly query: Query
  readonly networkId: string
  readonly target: string
  readonly channels = new Map<string, DirectoryEntry>()
  readonly masks = new Map<string, Mask>()
  readonly output: string[] = []
  modes = ''
  done = false
  truncated = false
  conflict = false

  constructor(query: Query, networkId: string, target: string) {
    this.query = query
    this.networkId = networkId
    this.target = target
  }

  append(message: Message) {
    if (
      this.done ||
      this.networkId !== message.networkId ||
      message.ephemeral ||
      message.lookup ||
      (message.kind !== 'output' && message.kind !== 'error') ||
      (message.target !== '*' && fold(message.target) !== fold(this.target))
    )
      return false
    const text = plainText(message.text).trimEnd()
    if (this.output.length >= 80) this.output.shift()
    this.output.push(text.slice(0, 1500))
    if (message.kind === 'error' || this.query === 'action') return true
    if (this.query === 'directory') {
      if (/^\*\*\* End of (?:\/)?LIST\b/i.test(text)) this.done = true
      if (text.startsWith('*** Channel list truncated.')) this.truncated = true
      const row = directoryEntry(text)
      if (row) {
        if (this.channels.size < 1000) this.channels.set(fold(row.name), row)
        else this.truncated = true
      }
    } else if (this.query === 'modes') {
      const row = /^\*\*\* Mode for channel (\S+) is "([+-][a-zA-Z+-]+)(?: [^"]*)?"$/.exec(text)
      if (row?.[1] && row[2] && fold(row[1]) === fold(this.target) && !row[2].includes('k')) {
        this.modes = row[2]
        this.done = true
      }
    } else {
      const end = /^\*\*\* Total number of (bans|invites|exceptions) on (\S+) - (\d+)$/.exec(text)
      const quietEnd = /^\*\*\* (\S+) q End of (?:Channel )?Quiet List\b/i.exec(text)
      if (end?.[2] && fold(end[2]) === fold(this.target)) {
        this.conflict =
          this.query === 'q' || end[1] !== labels[this.query] || Number(end[3]) !== this.masks.size
        this.done = true
      } else if (quietEnd?.[1] && this.query === 'q' && fold(quietEnd[1]) === fold(this.target))
        this.done = true
      else {
        const mask = modeMask(this.query, this.target, text)
        if (mask) {
          if (this.masks.size < 1000) this.masks.set(mask.value, mask)
          else this.truncated = true
        }
      }
    }
    return true
  }
}
