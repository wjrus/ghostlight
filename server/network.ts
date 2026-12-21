import { randomUUID } from 'node:crypto'
import {
  validChannel,
  validNick,
  type Counts,
  type Message,
  type Network,
  type ScriptFile,
  type State,
} from '../contract.ts'
import { Bridge, type BridgeOptions } from './bridge.ts'
import { Certificates, type SavedNetwork } from './certificates.ts'
import { IrcState, parseIrcLine, type EpicDisplay } from './irc.ts'
import type { Store } from './store.ts'
import { check, inputText, string } from './validation.ts'

export interface Updates {
  changed: () => void
  message: (message: Message) => void
  counts: (counts: Counts) => void
}

export class NetworkSession {
  readonly id: string
  readonly #store: Store
  readonly #options: BridgeOptions
  readonly #updates: Updates
  readonly #irc: IrcState
  #config: SavedNetwork
  #status: Network['status'] = 'offline'
  #error = ''
  #bridge?: Bridge
  #retry?: NodeJS.Timeout
  #joinTimer?: NodeJS.Timeout
  #joinPending = false
  #attempts = 0
  #connectedAt = 0

  constructor(
    id: string,
    config: SavedNetwork,
    store: Store,
    updates: Updates,
    options: BridgeOptions,
  ) {
    this.id = id
    this.#config = config
    this.#irc = new IrcState(config.nick)
    this.#store = store
    this.#updates = updates
    this.#options = options
  }

  snapshot(): Network {
    const { serverPassword, saslPassword, pinnedCertificate, ...settings } = this.#config
    const chats = this.#store.chats(this.id).map((chat) => {
      const channel = this.#irc.channels.get(this.#irc.fold(chat.target))
      return {
        ...chat,
        topic: channel?.topic ?? '',
        joined: Boolean(channel),
        members: this.#irc.members(chat.target),
      }
    })
    return {
      ...settings,
      id: this.id,
      currentNick: this.#irc.nick,
      status: this.#status,
      error: this.#error,
      hasServerPassword: Boolean(serverPassword),
      hasSaslPassword: Boolean(saslPassword),
      chats,
    }
  }

  #save(config: SavedNetwork) {
    this.#store.saveNetwork(this.id, config)
    this.#config = config
  }

  configure(body: Record<string, unknown>, certificates: Certificates) {
    const config = certificates.settings(body, this.#config)
    this.#save(config)
    this.stop()
    this.start()
  }

  start() {
    if (this.#config.autoConnect) this.#connect()
    this.#updates.changed()
  }

  connect(enabled: boolean) {
    if (enabled && (this.#status === 'online' || this.#status === 'connecting')) return
    this.#save({ ...this.#config, autoConnect: enabled })
    this.stop()
    this.start()
  }

  #connect() {
    this.#error = ''
    this.#status = 'connecting'
    const bridge = new Bridge(
      this.#config,
      {
        scripts: () => this.#store.allScripts(),
        incoming: (line) => this.#incoming(line),
        outgoing: (line) => {
          const change = this.#irc.sent(line)
          if (change.changed) this.#updates.changed()
          return Boolean(change.self && change.quit)
        },
        display: (event) => this.#display(event),
        closed: (error, permanent) => this.#closed(error, permanent),
      },
      this.#options,
    )
    this.#bridge = bridge
    void bridge.connect()
    this.#updates.changed()
  }

  #incoming(line: string): boolean {
    const change = this.#irc.receive(line)
    if (change.welcome) {
      this.#status = 'online'
      this.#connectedAt = Date.now()
      this.#joinPending = true
      this.#joinTimer = setTimeout(() => this.#autojoin(), 5_000)
    } else if (this.#joinPending && /^(376|422)$/.test(parseIrcLine(line)?.command ?? '')) {
      this.#autojoin()
    }
    if (change.joined || change.parted || change.kicked) {
      const target = change.joined ?? change.parted ?? change.kicked
      if (target) this.#membership(target, Boolean(change.joined))
    }
    // A DM is addressed to a nickname, which could be reused by another
    // person. Warn in the original conversation without merging identities.
    const previous = change.renamed?.from ?? change.quit
    if (previous && !change.self && this.#store.isOpen(this.id, previous)) {
      this.#record({
        target: previous,
        kind: 'event',
        nick: '',
        self: false,
        highlight: false,
        text: change.renamed
          ? `${previous} is now ${change.renamed.to}. This chat still sends to ${previous}.`
          : `${previous} has left IRC.`,
      })
    }
    if (change.changed) this.#updates.changed()
    return Boolean(change.welcome)
  }

  #autojoin() {
    clearTimeout(this.#joinTimer)
    this.#joinPending = false
    const queue = [...this.#config.channels]
    const next = () => {
      const target = queue.shift()
      if (!target || !this.#bridge) return
      if (this.#config.channels.includes(target) && !this.#joined(target))
        this.#bridge.channel('JOIN', target)
      if (queue.length) this.#joinTimer = setTimeout(next, 700)
    }
    next()
  }

  #joined(target: string) {
    return this.#irc.channels.has(this.#irc.fold(target))
  }

  #membership(target: string, joined: boolean) {
    if (joined) this.#store.openChat(this.id, target)
    const channels = [...this.#config.channels]
    const index = channels.findIndex(
      (channel) => this.#irc.fold(channel) === this.#irc.fold(target),
    )
    if (joined && index === -1 && channels.length < 30) channels.push(target)
    else if (!joined && index !== -1) channels.splice(index, 1)
    else return
    this.#save({ ...this.#config, channels })
  }

  #display(event: EpicDisplay) {
    const message = this.#irc.display(event)
    if (!message) return
    for (const password of [this.#config.saslPassword, this.#config.serverPassword]) {
      if (password && message.text.includes(password))
        message.text = message.text.replaceAll(password, '[redacted]')
    }
    this.#record(message)
  }

  #record(entry: Omit<Message, 'id' | 'networkId' | 'time'>) {
    const { message, changed } = this.#store.append({ ...entry, networkId: this.id })
    this.#updates.message(message)
    if (changed) this.#updates.changed()
    else this.#updates.counts(this.#store.counts(this.id, message.target))
  }

  #closed(error: string, permanent: boolean) {
    if (this.#connectedAt && Date.now() - this.#connectedAt > 60_000) this.#attempts = 0
    this.#reset()
    this.#error = error
    if (permanent) this.#save({ ...this.#config, autoConnect: false })
    if (this.#config.autoConnect) {
      const delay = Math.min(300_000, 3_000 * 2 ** Math.min(7, this.#attempts++))
      this.#status = 'reconnecting'
      this.#retry = setTimeout(() => this.#connect(), delay + Math.random() * 1000)
    }
    this.#record({
      target: '*',
      kind: error ? 'error' : 'event',
      text: error || 'Disconnected.',
      nick: '',
      self: false,
      highlight: false,
    })
    this.#updates.changed()
  }

  #reset() {
    this.#status = 'offline'
    this.#bridge = undefined
    this.#irc.reset(this.#config.nick)
    this.#connectedAt = 0
    this.#joinPending = false
    clearTimeout(this.#joinTimer)
    clearTimeout(this.#retry)
  }

  stop() {
    this.#attempts = 0
    this.#error = ''
    this.#bridge?.stop()
    this.#reset()
  }

  #online(): Bridge {
    check(this.#bridge && this.#status === 'online', 'Connect this network first.', 409)
    return this.#bridge
  }

  input(target: string, value: unknown) {
    const text = inputText(target, value)
    if (validChannel(target) && (!text.startsWith('/') || /^\/me(?:\s|$)/i.test(text))) {
      check(this.#joined(target), 'Join this channel before sending a message.', 409)
    }
    this.#online().command({ type: 'input', target, text })
  }

  query(target: string) {
    check(validNick(target), 'Enter a valid nickname.')
    this.#store.openChat(this.id, target)
    this.#updates.changed()
  }

  channel(action: 'join' | 'part', target: string) {
    check(validChannel(target), 'Enter a valid IRC channel.')
    const bridge = this.#online()
    const joined = this.#joined(target)
    check(
      action === 'join' ? !joined : joined,
      joined ? 'Already joined.' : 'You are not in this channel.',
      409,
    )
    bridge.channel(action === 'join' ? 'JOIN' : 'PART', target)
  }

  close(target: string) {
    check(!this.#joined(target), 'Leave the channel before closing it.', 409)
    if (validChannel(target)) this.#membership(target, false)
    this.#store.hideChat(this.id, target)
    this.#updates.changed()
  }

  read(target: string, through: number) {
    if (this.#store.read(this.id, target, through))
      this.#updates.counts(this.#store.counts(this.id, target))
  }

  script(change: ScriptFile | string) {
    if (typeof change === 'string') this.#bridge?.command({ type: 'delete', name: change })
    else this.#bridge?.command({ type: 'put', script: change })
  }

  load(name: string, updatedAt?: number) {
    const script = this.#store.script(name)
    check(
      updatedAt === undefined || updatedAt === script.updatedAt,
      'This script changed elsewhere. Reopen it before loading.',
      409,
    )
    this.#online().command({ type: 'load', name })
  }
}

export class Networks {
  readonly certificates: Certificates
  readonly #sessions = new Map<string, NetworkSession>()
  readonly #store: Store
  readonly #updates: Updates
  readonly #options: BridgeOptions

  constructor(store: Store, updates: Updates, options: BridgeOptions = {}) {
    this.certificates = new Certificates(options.inspectCertificate)
    this.#store = store
    this.#updates = updates
    this.#options = options
    for (const { id, config } of store.networks()) this.#add(id, config)
  }

  #add(id: string, config: SavedNetwork) {
    const session = new NetworkSession(id, config, this.#store, this.#updates, this.#options)
    this.#sessions.set(id, session)
    session.start()
    return session
  }

  get(value: unknown): NetworkSession {
    const network = this.#sessions.get(string(value, 'network id'))
    check(network, 'Network not found.', 404)
    return network
  }

  save(body: Record<string, unknown>): Network {
    if (body.id !== undefined) {
      const session = this.get(body.id)
      session.configure(body, this.certificates)
      return session.snapshot()
    }
    check(this.#sessions.size < 12, 'You can configure up to 12 networks.')
    const id = randomUUID()
    const config = this.certificates.settings(body)
    this.#store.saveNetwork(id, config)
    return this.#add(id, config).snapshot()
  }

  remove(session: NetworkSession) {
    session.stop()
    this.#store.deleteNetwork(session.id)
    this.#sessions.delete(session.id)
    this.#updates.changed()
  }

  sync(change: ScriptFile | string) {
    for (const session of this.#sessions.values()) session.script(change)
    this.#updates.changed()
  }

  state(): State {
    return {
      networks: Array.from(this.#sessions.values(), (session) => session.snapshot()),
      scripts: this.#store.scripts(),
      themeRevision: this.#store.themeRevision(),
    }
  }

  stop() {
    for (const session of this.#sessions.values()) session.stop()
  }
}
