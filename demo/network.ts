import { validNick } from '../irc-rules.ts'
import { Bridge } from '../server/bridge.ts'
import { IrcState, parseIrcLine, plainText, type EpicDisplay } from '../server/irc.ts'
import type { Dial } from '../server/transport.ts'
import { check, string } from '../server/validation.ts'
import type { StageLine, StageNetwork } from './contract.ts'

export interface Profile {
  id: string
  host: string
  port: number
  nick: string
  rooms: string[]
  queries: string[]
  autoConnect: boolean
}

interface Handlers {
  guestId: string
  changed: (save: boolean) => void
  message: (line: Omit<StageLine, 'id' | 'at'>) => void
  rename: (from: string, to: string) => void
  persistent: () => boolean
  end: () => void
}

export function roomName(value: unknown) {
  const name = string(value, 'channel', 50)
  check(/^#[a-zA-Z0-9_.-]+$/.test(name), 'Enter a channel like #stage or #music.')
  return name
}

export function nickname(value: unknown) {
  const nick = string(value, 'nickname', 30)
  check(validNick(nick), 'Enter a valid IRC nickname.')
  return nick
}

// One bridge per network, sharing the same server-assigned EPIC5 session ID.
// Persist only desired connections and conversations, never transient rosters.
export class Network {
  readonly profile: Profile
  readonly #irc: IrcState
  readonly #handlers: Handlers
  #dial?: Dial
  #joinDeadline?: NodeJS.Timeout
  #bridge?: Bridge
  #connecting = false
  #error?: string
  #retry?: NodeJS.Timeout
  #delay = 5000
  readonly #pending = new Map<string, number>()

  constructor(profile: Profile, handlers: Handlers, dial?: Dial) {
    this.profile = profile
    this.#handlers = handlers
    this.#dial = dial
    this.#irc = new IrcState(profile.nick, 500)
  }

  get builtIn() {
    return this.profile.id === 'stage'
  }
  get online() {
    return !!this.#bridge && !this.#connecting
  }
  get nick() {
    return this.#irc.nick
  }
  get members() {
    return this.#irc.members('#stage').map((member) => member.nick)
  }

  state(): StageNetwork {
    const { id, host, port, rooms, queries } = this.profile
    return {
      id,
      name: this.builtIn ? 'Ghostlight' : host,
      host,
      port,
      nick: this.nick,
      online: this.online,
      connecting: this.#connecting,
      error: this.#error,
      queries,
      channels: rooms.map((name) => ({
        name,
        topic: plainText(this.#irc.channels.get(this.#irc.fold(name))?.topic ?? '').slice(0, 400),
        members: this.#irc.members(name).map(({ nick, prefix }) => ({ nick, prefix })),
      })),
    }
  }

  #find(items: string[], name: string) {
    return items.find((item) => this.#irc.fold(item) === this.#irc.fold(name))
  }

  connect() {
    check(!this.#bridge, 'This network is already connecting or online.', 409)
    clearTimeout(this.#retry)
    this.#connecting = true
    this.#error = undefined
    this.profile.autoConnect = true
    const { nick, host, port, rooms } = this.profile
    this.#irc.reset(nick)
    this.#bridge = new Bridge(
      {
        name: this.builtIn ? 'Stage' : host,
        host,
        port,
        tls: true,
        nick,
        username: 'guest',
        realname: 'Ghostlight',
        channels: rooms,
        autoConnect: false,
        saslUsername: '',
      },
      {
        scripts: () => [],
        incoming: (line) => this.#incoming(line),
        outgoing: (line) => !!this.#irc.sent(line).quit,
        display: (event) => this.#display(event),
        closed: (reason, permanent) => this.#failed(reason, permanent),
      },
      {
        guestId: this.#handlers.guestId,
        dial: this.#dial,
        engineSocket: process.env.STAGE_ENGINE_SOCKET,
      },
    )
    void this.#bridge.connect()
  }

  reconnectStage(dial: Dial) {
    check(this.builtIn, 'Expected the Stage network.')
    this.disconnect()
    this.#dial = dial
    this.connect()
  }

  disconnect() {
    clearTimeout(this.#joinDeadline)
    clearTimeout(this.#retry)
    this.#pending.clear()
    this.#bridge?.stop()
    this.#bridge = undefined
    this.#connecting = false
    this.#error = undefined
    this.#irc.reset(this.profile.nick)
  }

  #failed(reason: string, permanent: boolean) {
    this.disconnect()
    if (!this.#handlers.persistent()) return this.#handlers.end()
    this.#error = reason || 'Connection closed.'
    if (this.profile.autoConnect && (!permanent || this.builtIn)) {
      this.#retry = setTimeout(() => {
        this.connect()
        this.#handlers.changed(false)
      }, this.#delay).unref()
      this.#delay = Math.min(300000, this.#delay * 2)
    }
    this.#handlers.changed(false)
  }

  claim(name: string) {
    this.profile.nick = name
    if (this.online) this.#bridge!.claimNick(name)
  }

  #incoming(line: string) {
    const change = this.#irc.receive(line)
    const irc = parseIrcLine(line)
    if (!irc) return false
    const { params, command } = irc
    const { rooms, queries } = this.profile
    let save = false
    if (change.welcome) {
      if (this.builtIn) {
        this.#joinDeadline = setTimeout(
          () => this.#failed('Timed out joining #stage.', false),
          15000,
        ).unref()
      } else {
        this.#connecting = false
        this.#delay = 5000
      }
      for (const room of rooms) this.#bridge?.channel('JOIN', room)
    }
    if (change.joined) {
      const room = change.joined
      this.#pending.delete(this.#irc.fold(room))
      if (this.builtIn && room.toLowerCase() === '#stage') {
        clearTimeout(this.#joinDeadline)
        this.#connecting = false
        this.#delay = 5000
      }
      if (!this.#find(rooms, room) && /^#[a-zA-Z0-9_.-]{1,49}$/.test(room) && rooms.length < 8) {
        rooms.push(room)
        save = true
      }
    }
    const departed = change.parted ?? change.kicked
    if (departed) {
      if (this.builtIn && departed.toLowerCase() === '#stage') {
        this.#failed('Disconnected from #stage.', false)
        return false
      }
      this.profile.rooms = rooms.filter((room) => this.#irc.fold(room) !== this.#irc.fold(departed))
      save = true
    }
    if (change.renamed && !change.self) {
      const { from, to } = change.renamed
      const prior = this.#find(queries, from)
      if (prior && validNick(to)) {
        this.profile.queries = queries.filter((query) => query !== prior)
        if (!this.#find(this.profile.queries, to)) this.profile.queries.push(to)
        this.#handlers.rename(prior, to)
        save = true
      }
    }
    if (['403', '405', '471', '473', '474', '475', '476', '477', '489'].includes(command)) {
      const target = params[1] ?? ''
      if (this.builtIn && target.toLowerCase() === '#stage') {
        this.#failed('Could not join #stage.', false)
        return false
      }
      this.#pending.delete(this.#irc.fold(target))
      this.#error =
        'Could not join ' + plainText(target).slice(0, 50) + '. Check the channel name and access.'
    } else if (command === '401' || command === '404') {
      this.#error = 'Message refused. Check the nickname or channel.'
    } else if (['432', '433', '436', '438'].includes(command)) {
      this.#error = 'The network did not accept that nickname.'
    } else if (!change.changed) return false
    this.#handlers.changed(save)
    return !!change.welcome
  }

  #display(event: EpicDisplay) {
    const row = this.#irc.display(event)
    if (!row || row.target === '*' || !['message', 'action', 'notice'].includes(row.kind)) return
    const { queries, rooms, id } = this.profile
    let target = this.#find(rooms, row.target) ?? this.#find(queries, row.target)
    if (!target) {
      if (queries.length >= 16 || !validNick(row.target) || row.kind === 'notice') return
      queries.push(row.target)
      target = row.target
    }
    const text = Array.from(plainText(row.text)).slice(0, 1024).join('')
    this.#handlers.message({
      networkId: id,
      target,
      nick: row.nick,
      text,
      action: row.kind === 'action',
      self: row.self,
    })
  }

  channel(action: unknown, value: unknown) {
    check(this.#bridge && this.online, 'Connect to the network first.', 409)
    const name = roomName(value)
    const current = this.#find(this.profile.rooms, name)
    this.#error = undefined
    if (action === 'join') {
      const key = this.#irc.fold(name)
      const now = Date.now()
      for (const [room, expires] of this.#pending) if (expires <= now) this.#pending.delete(room)
      check(
        !this.#irc.channels.has(key) && !this.#pending.has(key),
        'Already joining this channel.',
        409,
      )
      check(
        current || this.profile.rooms.length + this.#pending.size < 8,
        'Join up to eight channels per network.',
      )
      this.#pending.set(key, now + 15000)
      this.#bridge.channel('JOIN', name)
    } else {
      check(action === 'part' && current, 'Choose a joined channel.')
      check(
        !this.builtIn || current.toLowerCase() !== '#stage',
        'Stay in #stage while using the demo.',
      )
      if (this.#irc.channels.has(this.#irc.fold(current))) this.#bridge.channel('PART', current)
      else this.profile.rooms = this.profile.rooms.filter((room) => room !== current)
    }
  }

  query(action: unknown, value: unknown) {
    const nick = nickname(value)
    const { queries } = this.profile
    const prior = this.#find(queries, nick)
    if (action === 'open') {
      check(this.#irc.fold(nick) !== this.#irc.fold(this.nick), 'Select someone else to message.')
      if (prior) return
      check(queries.length < 16, 'Close another direct message first.')
      queries.push(nick)
    } else {
      check(action === 'close' && prior, 'Choose an open conversation.')
      this.profile.queries = queries.filter((query) => query !== prior)
    }
  }

  input(value: unknown, body: unknown) {
    check(this.online, 'Wait for the network to connect.', 409)
    const target = string(value, 'target', 50)
    const current =
      this.#find(this.profile.queries, target) ??
      this.#irc.channels.get(this.#irc.fold(target))?.target
    check(
      current && (validNick(current) || this.#find(this.profile.rooms, current)),
      'Choose a joined channel or open conversation.',
    )
    const text = string(body, 'message', 400).trim()
    check(text && Buffer.byteLength(text) <= 400, 'Enter up to 400 bytes.')
    check(!text.startsWith('/') || text.startsWith('/me '), 'Use plain text or /me.')
    this.#error = undefined
    this.#bridge!.command({ type: 'input', target: current, text })
  }
}
