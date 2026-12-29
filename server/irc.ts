import { stripVTControlCharacters } from 'node:util'
import type { Member, Message } from '../contract.ts'
import { validChannel, validNick } from '../irc-rules.ts'
import { epicColors } from './epic-colors.ts'

export interface IrcChange {
  changed: boolean
  welcome?: boolean
  // Only report joins and departures that affect our own channel list.
  joined?: string
  parted?: string
  kicked?: string
  renamed?: { from: string; to: string }
  confirmedNick?: string
  manualNick?: boolean
  recovered?: boolean
  collision?: string
  invalidNick?: string
  quit?: string
  self?: boolean
}

export interface EpicDisplay {
  lookup?: Message['lookup']
  level: string
  target: string
  text: string
  kind?: 'message' | 'action' | 'notice'
  nick?: string
  message?: string
  self?: boolean
}

export function isEpicDisplay(value: unknown): value is EpicDisplay {
  if (!value || typeof value !== 'object') return false
  if (!('level' in value) || typeof value.level !== 'string' || value.level.length > 64)
    return false
  if (!('target' in value) || typeof value.target !== 'string' || value.target.length > 512)
    return false
  if (!('text' in value) || typeof value.text !== 'string' || value.text.length > 16384)
    return false
  if ('lookup' in value) {
    const lookup = value.lookup
    if (
      !lookup ||
      typeof lookup !== 'object' ||
      !('type' in lookup) ||
      (lookup.type !== 'whois' && lookup.type !== 'whowas' && lookup.type !== 'links') ||
      !('id' in lookup) ||
      typeof lookup.id !== 'string' ||
      !/^[0-9a-f]{32}-\d{1,20}$/.test(lookup.id)
    )
      return false
  }
  if (!('kind' in value)) return !('nick' in value || 'message' in value || 'self' in value)
  return (
    (value.kind === 'message' || value.kind === 'action' || value.kind === 'notice') &&
    'nick' in value &&
    typeof value.nick === 'string' &&
    value.nick.length <= 255 &&
    'message' in value &&
    typeof value.message === 'string' &&
    value.message.length <= 16384 &&
    'self' in value &&
    typeof value.self === 'boolean'
  )
}

// Tags are opaque here. Split only on protocol spaces, preserving an empty or
// space-prefixed trailing parameter (e.g. clearing a topic).
export function parseIrcLine(line: string) {
  if (line.length > 16384) return null
  const body = line.replace(/\r?\n$/, '')
  if (/[\0\r\n]/.test(body)) return null
  const match = /^(?:@[^ ]+ +)?(?::([^ ]+) +)?([a-zA-Z]+|\d{3})(?: +(.*))?$/s.exec(body)
  if (!match) return null
  const params: string[] = match[3]?.match(/:.*|[^ ]+/gs) ?? []
  const last = params.at(-1)
  if (last?.startsWith(':')) params[params.length - 1] = last.slice(1)
  return { prefix: match[1] ?? '', command: match[2].toUpperCase(), params }
}

export type CaseMap = 'ascii' | 'rfc1459' | 'rfc1459-strict'

export function fold(target: string, mapping: CaseMap = 'rfc1459') {
  const ascii = target.replace(/[A-Z]/g, (c) => c.toLowerCase())
  if (mapping === 'ascii') return ascii
  const strict = ascii.replaceAll('[', '{').replaceAll(']', '}').replaceAll('\\', '|')
  return mapping === 'rfc1459' ? strict.replaceAll('~', '^') : strict
}

function clean(text: string, display = false) {
  // Only display records carry normalized EPIC5 colors. Never pass terminal
  // escapes, line breaks or invisible direction overrides to the browser.
  const styled = display ? epicColors(text) : text.replaceAll('\x18', '')
  return stripVTControlCharacters(styled).replace(
    /[\x00\x01\x05-\x08\x0a-\x0e\x10\x12-\x15\x17\x19-\x1c\x7f-\x9f\u202a-\u202e\u2066-\u2069]/g,
    '',
  )
}

// Formatting removal from The Lounge shared/irc.ts. Mention detection and
// privilege ordering adapt server/plugins/irc-events/message.ts and
// server/models/chan.ts (MIT, see licenses/the-lounge.txt).
const formatting =
  /[\x02\x1D\x1F\x16\x0F\x11\x1E]|\x03(?:[0-9]{1,2}(?:,[0-9]{1,2})?)?|\x04(?:[0-9a-f]{6}(?:,[0-9a-f]{6})?)?|\x18\{#(?:[0-9a-f]{6})?,(?:[0-9a-f]{6})?\}/gi

export function plainText(text: string) {
  return text.replace(formatting, '')
}

const eventLevels = new Set([
  'JOINS',
  'PARTS',
  'KICKS',
  'QUITS',
  'NICKS',
  'MODES',
  'TOPICS',
  'INVITES',
])
const serverLevels = new Set(['SNOTES', 'OPNOTES', 'WALLOPS', 'OPERWALL'])
const service = /^(?:nickserv|chanserv|authserv|ns|cs|q|x)(?:@|,|$)/i
const serviceCommand =
  /^(?:identify|id|register|confirm|group|ghost|recover|release|regain|auth|login|set\s+(?:[#&]\S+\s+)?(?:pass(?:word)?|key|mlock))\s/i

export function sensitive(event: EpicDisplay, plain: string) {
  if (event.kind) {
    return (
      event.self &&
      event.target.split(',').some((name) => service.test(name)) &&
      serviceCommand.test(plain)
    )
  }
  // EPIC5 can display mode changes (including +k keys) and raw commands from
  // scripts or debugging. Preserve server guidance like "please identify".
  const serviceEcho =
    /(?:^|[\s/*\[])(?:nickserv|chanserv|authserv|ns|cs|q|x)(?:@\S+)?(?:\*?>)?\s+:?(.+)/i.exec(plain)
  return (
    /(?:^|[/<>\[]|\b(?:quote|raw)\b)\s*(?:PASS|OPER|AUTHENTICATE|SASL_AUTH|IDENTIFY)\s+\S/i.test(
      plain,
    ) ||
    (serviceEcho && serviceCommand.test(serviceEcho[1])) ||
    /(?:^|[\s/\[<])JOIN\s+[#&]\S+\s+\S/i.test(plain) ||
    ((event.level === 'MODES' || /\bmode\b/i.test(plain)) &&
      plain
        .split(/[\s"']+/)
        .some((word) => /^[+-][A-Za-z+-]+$/.test(word) && word.includes('k'))) ||
    (service.test(event.target) && serviceCommand.test(plain))
  )
}

interface ChannelUser {
  nick: string
  modes: string
  away: boolean
}

interface Channel {
  target: string
  topic: string
  modes: string
  users: Map<string, ChannelUser>
  // Keep published lists immutable. Session streams can then recognize
  // unchanged rosters without sorting and comparing them on every update.
  roster?: Member[]
  // During a multi-line NAMES reply, live JOIN/NICK/PART/QUIT changes win
  // over later chunks. At 366, discard users missing from the refresh.
  names?: Set<string>
}

const maxMembers = 32768
const maxChannels = 256
const defaults = {
  prefixModes: 'ov',
  symbols: '@+',
  chanModes: ['beI', 'k', 'l', 'imnpst'],
  channelTypes: '#&',
}

// Only keep bounded, displayable tokens from the existing ISUPPORT stream.
// Never retain an entire reply, network name, URLs or descriptive text.
function displayFeature(name: string, value: string) {
  if (value.length > 106) return false
  if (name === 'PREFIX') {
    const match = /^\(([A-Za-z]{1,52})\)([!-~]+)$/.exec(value)
    return match && match[1].length === match[2].length
  }
  if (name === 'CASEMAPPING') return /^(ascii|rfc1459|strict-rfc1459|rfc1459-strict)$/.test(value)
  if (name === 'CHANTYPES') return /^[#!&+]{1,4}$/.test(value)
  if (name === 'CHANMODES') return /^(?:[A-Za-z]*,){3}[A-Za-z]*$/.test(value)
  if (name === 'CHANLIMIT') return /^[#!&+]+:\d{0,6}(?:,[#!&+]+:\d{0,6})*$/.test(value)
  if (name === 'MAXLIST') return /^[A-Za-z]+:\d{1,6}(?:,[A-Za-z]+:\d{1,6})*$/.test(value)
  if (/^(NICKLEN|CHANNELLEN|MAXCHANNELS|TOPICLEN|KICKLEN|AWAYLEN|MODES|MAXTARGETS)$/.test(name))
    return /^\d{1,6}$/.test(value)
  return !value && /^(SAFELIST|WHOX|KNOCK|UTF8ONLY)$/.test(name)
}

// One instance per IRC connection. The wire drives presence and membership only.
// All chat text comes from an unsuppressed EPIC5 display, including script output.
export class IrcState {
  nick: string
  readonly channels = new Map<string, Channel>()
  private registered = false
  private readonly pendingNicks: { nick: string; expires: number; recovery: boolean }[] = []
  private mapping: CaseMap = 'rfc1459'
  private options = { ...defaults }
  private readonly advertised = new Map<string, string>()

  readonly #memberLimit: number

  constructor(nick: string, memberLimit = maxMembers) {
    this.#memberLimit = memberLimit
    this.nick = nick
  }

  reset(nick = this.nick) {
    this.nick = nick
    this.channels.clear()
    this.registered = false
    this.pendingNicks.length = 0
    this.mapping = 'rfc1459'
    this.options = { ...defaults }
    this.advertised.clear()
  }

  fold(target: string) {
    return fold(target, this.mapping)
  }

  isChannel(target: string) {
    return validChannel(target) && this.options.channelTypes.includes(target[0])
  }

  members(target: string): Member[] {
    const channel = this.channels.get(this.fold(target))
    if (!channel) return []
    if (channel.roster) return channel.roster
    const priorities = [...this.options.prefixModes]
    channel.roster = Array.from(channel.users, ([key, { nick, modes, away }]) => {
      const rank = priorities.findIndex((mode) => modes.includes(mode))
      return {
        key,
        rank: rank === -1 ? priorities.length : rank,
        member: { nick, prefix: this.options.symbols[rank] ?? '', away },
      }
    })
      .sort((a, b) => a.rank - b.rank || a.key.localeCompare(b.key))
      .map(({ member }) => member)
    return channel.roster
  }

  features() {
    return Array.from(this.advertised, ([name, value]) => (value ? { name, value } : { name }))
  }

  private support(tokens: string[]) {
    let mapping = this.mapping
    for (const token of tokens.slice(0, 64)) {
      const [name, value = ''] = token.split('=', 2)
      if (name.startsWith('-')) this.advertised.delete(name.slice(1))
      else if (token === (value ? `${name}=${value}` : name) && displayFeature(name, value))
        this.advertised.set(name, value)
      else this.advertised.delete(name)
      if (name === 'CASEMAPPING') {
        const next = value === 'strict-rfc1459' ? 'rfc1459-strict' : value
        if (next === 'ascii' || next === 'rfc1459' || next === 'rfc1459-strict') mapping = next
      } else if (name === 'PREFIX') {
        const parsed = /^\(([A-Za-z]{1,52})\)([!-~]+)$/.exec(value)
        if (!value || (parsed && parsed[1].length === parsed[2].length)) {
          this.options.prefixModes = parsed?.[1] ?? ''
          this.options.symbols = parsed?.[2] ?? ''
        }
      } else if (name === 'CHANMODES') {
        const groups = value.split(',')
        if (groups.length >= 4) this.options.chanModes = groups
      } else if (name === 'CHANTYPES') this.options.channelTypes = value
      else if (name === '-CASEMAPPING') mapping = 'rfc1459'
      else if (name === '-CHANTYPES') this.options.channelTypes = defaults.channelTypes
      else if (name === '-CHANMODES') this.options.chanModes = defaults.chanModes
      else if (name === '-PREFIX') {
        this.options.prefixModes = defaults.prefixModes
        this.options.symbols = defaults.symbols
      }
    }
    this.remap(mapping)
    for (const channel of this.channels.values()) {
      delete channel.roster
      channel.modes = [...channel.modes]
        .filter(
          (flag) =>
            !this.options.prefixModes.includes(flag) && !this.options.chanModes[0].includes(flag),
        )
        .join('')
    }
  }

  private remap(next: CaseMap) {
    if (next === this.mapping) return
    this.mapping = next
    const channels = [...this.channels.values()]
    this.channels.clear()
    for (const channel of channels) {
      this.channels.set(this.fold(channel.target), channel)
      channel.users = new Map(
        [...channel.users.values()].map((user) => [this.fold(user.nick), user]),
      )
      delete channel.names
    }
  }

  private available() {
    let remaining = this.#memberLimit
    for (const channel of this.channels.values()) remaining -= channel.users.size
    return remaining
  }

  private names(channel: Channel, list: string) {
    const { symbols, prefixModes } = this.options
    channel.names ??= new Set()
    let remaining = this.available()
    for (const item of list.split(' ')) {
      let i = 0,
        modes = ''
      while (i < symbols.length && i < item.length && symbols.includes(item[i])) {
        modes += prefixModes[symbols.indexOf(item[i++])]
      }
      const nick = item.slice(i).split('!', 1)[0]
      if (!validNick(nick)) continue
      const key = this.fold(nick)
      if (channel.names.has(key)) continue
      const old = channel.users.get(key)
      if (!old && remaining-- <= 0) continue
      if (old?.nick !== nick || old.modes !== modes) delete channel.roster
      channel.users.set(key, { nick, modes, away: old?.away ?? false })
      channel.names.add(key)
    }
  }

  private mode(channel: Channel, flags: string, params: string[], snapshot: boolean) {
    if (!/^[+-][A-Za-z+-]*$/.test(flags)) return false
    const [list, always, onlyAdding] = this.options.chanModes
    // A 324 replaces the channel flags. Only live MODE changes affect members.
    // Never keep parameters here: they may include the channel key.
    const modes = new Set(snapshot ? '' : channel.modes)
    let adding = true,
      i = 0,
      changed = false
    for (const flag of flags) {
      if (flag === '+' || flag === '-') {
        adding = flag === '+'
      } else if (this.options.prefixModes.includes(flag)) {
        if (snapshot) continue
        const key = this.fold(params[i++] ?? '')
        const user = channel.users.get(key)
        if (!user || user.modes.includes(flag) === adding) continue
        user.modes = adding ? user.modes + flag : user.modes.replaceAll(flag, '')
        delete channel.roster
        channel.names?.add(key)
        changed = true
      } else if (list.includes(flag)) {
        i++
      } else {
        if (always.includes(flag) || (adding && onlyAdding.includes(flag))) i++
        if (adding) modes.add(flag)
        else modes.delete(flag)
      }
    }
    const next = [...modes].join('')
    if (next === channel.modes) return changed
    channel.modes = next
    return true
  }

  private away(nick: string, away: boolean) {
    const key = this.fold(nick)
    let changed = false
    for (const channel of this.channels.values()) {
      const user = channel.users.get(key)
      if (user && user.away !== away) {
        user.away = away
        delete channel.roster
        changed = true
      }
    }
    return changed
  }

  sent(line: string, recovery = false): IrcChange {
    const irc = parseIrcLine(line)
    if (irc?.command === 'QUIT') return { changed: false, quit: this.nick, self: true }
    if (irc?.command === 'NICK' && validNick(irc.params[0] ?? '')) {
      const nick = irc.params[0]
      // Registration retries (e.g. Alice_ after 433) are temporary. Once
      // online, wait for the server to confirm a request EPIC5 actually sent.
      if (!this.registered) {
        this.nick = nick
        return { changed: true, self: true }
      }
      if (this.pendingNicks.length >= 16) this.pendingNicks.shift()
      this.pendingNicks.push({ nick, expires: Date.now() + 30_000, recovery })
      if (!recovery) return { changed: false, manualNick: true }
    }
    return { changed: false }
  }

  get nickPending() {
    return this.pendingNicks.some((request) => request.expires > Date.now())
  }

  private finishNick(nick?: string) {
    const now = Date.now()
    while (this.pendingNicks.length && this.pendingNicks[0].expires <= now)
      this.pendingNicks.shift()
    // Some refusals identify only the command, not the attempted nickname.
    if (!nick) return this.pendingNicks.shift()
    const key = this.fold(nick)
    const index = this.pendingNicks.findIndex((request) => this.fold(request.nick) === key)
    if (index >= 0) return this.pendingNicks.splice(index, 1)[0]
  }

  receive(line: string): IrcChange {
    const irc = parseIrcLine(line)
    if (!irc) return { changed: false }
    const { command, prefix, params: p } = irc
    const actor = prefix.split(/[!@]/, 1)[0]
    const self = this.fold(actor) === this.fold(this.nick)
    switch (command) {
      case '001':
        if (this.registered || !validNick(p[0] ?? '')) break
        this.registered = true
        this.nick = p[0]
        return { changed: true, welcome: true, self: true }
      case '005':
        this.support(p.slice(1))
        return { changed: true }
      case 'JOIN':
        return this.join(p[0], actor, self)
      case 'KICK':
      case 'PART':
        return this.depart(p[0], command === 'KICK' ? p[1] : actor, command === 'KICK')
      case 'NICK': {
        const change = this.renameOrQuit(actor, p[0] ?? '', self)
        if (change.self && change.renamed) {
          const request = this.finishNick(change.renamed.to)
          if (request?.recovery) change.recovered = true
          else if (request) change.confirmedNick = change.renamed.to
        }
        return change
      }
      case 'QUIT':
        return this.renameOrQuit(actor, undefined, self)
      case '433':
      case '436':
      case '437':
        if (!this.registered && this.fold(p[1] ?? '') === this.fold(this.nick))
          return { changed: false, collision: this.nick }
        this.finishNick(p[1])
        break
      case '432': {
        const request = this.finishNick(p[1])
        if (request?.recovery) return { changed: false, invalidNick: request.nick }
        break
      }
      case '438':
      case '439':
      case '453':
        this.finishNick(p[1])
        break
      case '447':
      case '484':
        this.finishNick()
        break
      case 'FAIL':
        if (p[0]?.toUpperCase() === 'NICK') this.finishNick()
        break
      case '353': {
        const channel = this.channels.get(this.fold(p[2] ?? ''))
        if (channel && p[3]) this.names(channel, p[3])
        break
      }
      case '366': {
        const channel = this.channels.get(this.fold(p[1] ?? ''))
        if (!channel?.names) break
        for (const key of channel.users.keys()) {
          if (!channel.names.has(key)) {
            channel.users.delete(key)
            delete channel.roster
          }
        }
        delete channel.names
        return { changed: true }
      }
      case '324':
      case 'MODE': {
        const index = command === '324' ? 1 : 0
        const channel = this.channels.get(this.fold(p[index] ?? ''))
        const flags = p[index + 1]
        if (channel && flags)
          return { changed: this.mode(channel, flags, p.slice(index + 2), command === '324') }
        break
      }
      case '331':
      case '332':
      case 'TOPIC': {
        const index = command === 'TOPIC' ? 0 : 1
        const channel = this.channels.get(this.fold(p[index] ?? ''))
        const topic = command === '331' ? '' : p[index + 1]
        if (!channel || topic === undefined) break
        channel.topic = clean(topic)
        return { changed: true }
      }
      case 'AWAY':
        return { changed: this.away(actor, Boolean(p[0])) }
      case '301':
        return { changed: this.away(p[1] ?? '', true) }
      case '305':
      case '306':
        return { changed: this.away(this.nick, command === '306') }
      case '352':
        if (p[5] && /^[GH]/.test(p[6] ?? '')) return { changed: this.away(p[5], p[6][0] === 'G') }
    }
    return { changed: false }
  }

  private join(target: string, nick: string, self: boolean): IrcChange {
    if (!validNick(nick) || !this.isChannel(target ?? '')) return { changed: false }
    const key = this.fold(target)
    let channel = this.channels.get(key)
    if (!channel && self && this.channels.size < maxChannels) {
      channel = { target, topic: '', modes: '', users: new Map() }
      this.channels.set(key, channel)
    }
    if (!channel || (!self && this.available() <= 0)) return { changed: false }
    const userKey = this.fold(nick)
    channel.users.set(userKey, { nick, away: false, modes: '' })
    delete channel.roster
    channel.names?.add(userKey)
    return self ? { changed: true, joined: channel.target, self } : { changed: true }
  }

  private depart(target: string, nick: string, kick: boolean): IrcChange {
    const key = this.fold(target ?? '')
    const channel = this.channels.get(key)
    if (!channel || !nick || !validNick(nick)) return { changed: false }
    const userKey = this.fold(nick)
    if (userKey === this.fold(this.nick)) {
      this.channels.delete(key)
      return { changed: true, self: true, [kick ? 'kicked' : 'parted']: channel.target }
    }
    if (channel.names && channel.names.size < this.#memberLimit) channel.names.add(userKey)
    const changed = channel.users.delete(userKey)
    if (changed) delete channel.roster
    return { changed }
  }

  private renameOrQuit(from: string, to: string | undefined, self: boolean): IrcChange {
    if (!validNick(from) || (to !== undefined && !validNick(to))) return { changed: false }
    const oldKey = this.fold(from)
    let changed = self
    if (self) {
      if (to) this.nick = to
      else this.channels.clear()
    }
    for (const channel of this.channels.values()) {
      if (channel.names && channel.names.size < this.#memberLimit) channel.names.add(oldKey)
      const user = channel.users.get(oldKey)
      if (!user) continue
      changed = true
      channel.users.delete(oldKey)
      delete channel.roster
      if (to) {
        user.nick = to
        channel.users.set(this.fold(to), user)
        channel.names?.add(this.fold(to))
      }
    }
    if (to) return { changed, self, renamed: { from, to } }
    return { changed, self, quit: from }
  }

  display(event: EpicDisplay): Omit<Message, 'id' | 'networkId' | 'time'> | null {
    const text = clean(event.message ?? event.text, true)
    const plain = plainText(text).trim()
    if (!plain || sensitive(event, plain)) return null
    const { level, self = false } = event
    const nick = clean(event.nick ?? '')
    let target = event.target
    if (!self && event.kind && this.fold(target) === this.fold(this.nick)) target = nick
    if (
      !this.channels.has(this.fold(target)) &&
      this.options.symbols.includes(target[0]) &&
      this.isChannel(target.slice(1))
    )
      target = target.slice(1)
    if (serverLevels.has(level) || (!validNick(target) && !this.isChannel(target))) target = '*'
    // /msg nick1,nick2 and service addresses like Name@host have no single
    // chat. EPIC5's own rendering keeps the recipients attached to the text.
    if (self && target === '*' && event.target !== '*') {
      return {
        target,
        kind: 'output',
        nick: '',
        text: clean(event.text, true),
        self,
        highlight: false,
      }
    }
    target = this.channels.get(this.fold(target))?.target ?? target
    const kind =
      event.kind ?? (eventLevels.has(level) ? 'event' : level === 'SYSERR' ? 'error' : 'output')
    const chat = Boolean(event.kind) || ['PUBLICS', 'MSGS', 'ACTIONS', 'NOTICES'].includes(level)
    const words = plain.match(/[\p{L}\p{N}_\[\]{}\\|^~`-]+/gu)
    const me = this.fold(this.nick)
    const highlight =
      !self &&
      chat &&
      target !== '*' &&
      (!this.isChannel(target) || Boolean(words?.some((word) => this.fold(word) === me)))
    const result = { target, kind, nick, text, self, highlight } as const
    if (event.lookup) {
      const { type, id } = event.lookup
      return { ...result, lookup: { type, id } }
    }
    return result
  }
}
