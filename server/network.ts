import { createHash, randomUUID } from 'node:crypto'
import type {
  ConnectionPeriod,
  Counts,
  EpicRuntime,
  Message,
  Network,
  ScriptFile,
  State,
} from '../contract.ts'
import { validChannel, validNick } from '../irc-rules.ts'
import { isIP } from 'node:net'
import { localDial } from './local-irc.ts'
import { Bridge, type BridgeOptions } from './bridge.ts'
import { Certificates, type SavedNetwork } from './certificates.ts'
import { IrcState, parseIrcLine, plainText, type EpicDisplay } from './irc.ts'
import { nicknamePreferences, NicknameRecovery } from './nicknames.ts'
import { PendingHistory } from './pending-history.ts'
import type { Store } from './store.ts'
import {
  check,
  HttpError,
  inputText,
  stageCommand,
  stageRoom,
  string,
  targetName,
} from './validation.ts'

export interface Updates {
  changed: () => void
  message: (message: Message) => void
  counts: (counts: Counts) => void
}

// Compare validated settings, including retained secrets. Older saved
// profiles can omit the default verification flag and empty passwords.
function sameConnection(a: SavedNetwork, b: SavedNetwork) {
  return (
    a.host === b.host &&
    a.port === b.port &&
    a.tls === b.tls &&
    (a.skipCertificateVerification ?? false) === (b.skipCertificateVerification ?? false) &&
    a.tlsFingerprint === b.tlsFingerprint &&
    a.pinnedCertificate === b.pinnedCertificate &&
    a.nick === b.nick &&
    a.username === b.username &&
    a.realname === b.realname &&
    a.saslUsername === b.saslUsername &&
    (a.saslPassword ?? '') === (b.saslPassword ?? '') &&
    (a.serverPassword ?? '') === (b.serverPassword ?? '') &&
    a.autoConnect === b.autoConnect
  )
}

function sameList(a: string[], b: string[]) {
  return a.length === b.length && a.every((value, i) => value === b[i])
}

function inputId(value: unknown) {
  check(
    typeof value === 'string' && /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/.test(value),
    'Invalid send ID.',
  )
  return value
}

export class NetworkSession {
  readonly id: string
  readonly #store: Store
  readonly #options: BridgeOptions
  readonly #updates: Updates
  readonly #irc: IrcState
  readonly #recovery: NicknameRecovery
  #loginCollision = false
  readonly #history: PendingHistory
  readonly #accepted = new Map<string, { digest: string; expires: number }>()
  #config: SavedNetwork
  #connectionRevision = randomUUID()
  #epic?: EpicRuntime
  #status: Network['status'] = 'offline'
  #error = ''
  #bridge?: Bridge
  #retry?: NodeJS.Timeout
  #joinTimer?: NodeJS.Timeout
  #joinPending = false
  // A second channel-list edit can arrive before the server confirms the
  // first one. Match short-lived automatic changes against the latest list.
  readonly #channelChanges = new Map<string, { joined: boolean; expires: number }>()
  readonly #stageJoining = new Map<string, number>()
  readonly #sent: number[] = []
  readonly #commands: number[] = []
  readonly #changes: number[] = []
  readonly #starts: number[] = []
  #attempts = 0
  #connectedAt = 0
  #lastDisconnectAt = 0
  #registrations = 0
  #attemptStarted = 0
  readonly #connections: ConnectionPeriod[] = []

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
    this.#recovery = new NicknameRecovery(this.#irc, (nick) => this.#bridge?.recoverNick(nick))
    this.#store = store
    this.#updates = updates
    this.#options = options
    this.#history = new PendingHistory(store, id, updates, () =>
      store.saveNetwork(id, this.#config),
    )
  }

  snapshot(): Network {
    const { serverPassword, saslPassword, pinnedCertificate, webircAddress, ...settings } =
      this.#config
    const chats = this.#store.chats(this.id).map((chat) => {
      const channel = this.#irc.channels.get(this.#irc.fold(chat.target))
      const sensitive =
        this.#store.historyPolicy.sensitiveTarget(this.id, chat.target, this.#irc) !== undefined
      return {
        ...chat,
        topic: sensitive ? '' : (channel?.topic ?? ''),
        modes: !sensitive && channel?.modes ? '+' + channel.modes : undefined,
        joined: Boolean(channel),
        members: sensitive ? [] : this.#irc.members(chat.target),
      }
    })
    return {
      ...settings,
      name: this.#options.stageIdentity?.().networkName ?? settings.name,
      id: this.id,
      connectionRevision: this.#connectionRevision,
      history: this.#store.historyPolicy.get(this.id),
      historyPaused: this.#history.paused,
      individualEngine: this.#bridge?.individualEngine || undefined,
      connectedAt: this.#connectedAt || undefined,
      lastDisconnectAt: this.#lastDisconnectAt || undefined,
      reconnectCount: Math.max(0, this.#registrations - 1),
      connections: this.#connections.map((entry) => ({ ...entry })),
      features: this.#irc
        .features()
        .filter(
          ({ value }) =>
            ![serverPassword, saslPassword].some((secret) => secret && value?.includes(secret)),
        ),
      epic: this.#epic,
      currentNick: this.#irc.nick,
      status: this.#status,
      error: this.#error,
      hasServerPassword: Boolean(serverPassword),
      hasSaslPassword: Boolean(saslPassword),
      chats,
    }
  }

  #replace(config: SavedNetwork) {
    // Name, channels and confirmed nick are independently mergeable. Keep
    // credentials and the rest of the connection settings one opaque revision.
    if (!sameConnection({ ...this.#config, nick: config.nick }, config))
      this.#connectionRevision = randomUUID()
    this.#config = config
  }

  #save(config: SavedNetwork) {
    this.#store.saveNetwork(this.id, config)
    this.#replace(config)
    this.#history.profileSaved()
  }

  #observed(config: SavedNetwork) {
    this.#replace(config)
    this.#history.profileChanged()
  }

  // POST /api/rename {networkId, previousName, name} -> Network. Merge only
  // the label so a stale editor can't overwrite newer channels or credentials.
  rename(body: Record<string, unknown>) {
    const name = string(body.name, 'network name', 48).trim()
    check(name, 'Enter a network name.')
    check(
      body.previousName === this.#config.name,
      'Network name changed elsewhere. Reopen network settings.',
      409,
    )
    if (name !== this.#config.name) {
      this.#save({ ...this.#config, name })
      this.#updates.changed()
    }
    return this.snapshot()
  }

  nicknames(body: Record<string, unknown>) {
    check(!this.#options.guestId, 'Unavailable on this server.', 403)
    const next = nicknamePreferences(body.nicknames)
    const previous = body.previous === undefined ? undefined : nicknamePreferences(body.previous)
    const saved = this.#config.nicknames
    check(
      body.previousConnectionRevision === this.#connectionRevision &&
        previous?.recover === saved?.recover &&
        sameList(previous?.nicks ?? [], saved?.nicks ?? []),
      'Nickname preferences changed elsewhere. Reopen settings.',
      409,
    )
    if (next.recover !== saved?.recover || !sameList(next.nicks, saved.nicks)) {
      this.#save({ ...this.#config, nicknames: next })
      if (this.#status === 'online') this.#recover(0)
      this.#updates.changed()
    }
    return this.snapshot()
  }

  configure(body: Record<string, unknown>, certificates: Certificates) {
    const previous = this.#config
    check(
      body.previousConnectionRevision === undefined ||
        body.previousConnectionRevision === this.#connectionRevision,
      'Connection settings changed elsewhere. Reopen network settings.',
      409,
    )
    const config = certificates.settings(body, previous)
    // A form can stay open through a JOIN, /nick, or another device's edit.
    // Keep intervening edits to untouched fields, refuse conflicting changes
    // before saving anything or telling IRC to leave a channel.
    if (body.previousName !== undefined && body.previousName !== previous.name) {
      check(
        config.name === body.previousName || config.name === previous.name,
        'Network name changed elsewhere. Reopen network settings.',
        409,
      )
      config.name = previous.name
    }
    if (body.previousChannels !== undefined) {
      const original = body.previousChannels
      check(
        Array.isArray(original) &&
          original.length <= 30 &&
          original.every((value) => typeof value === 'string' && validChannel(value)),
        'Invalid previous channel list.',
      )
      if (!sameList(original, previous.channels)) {
        check(
          sameList(config.channels, original) || sameList(config.channels, previous.channels),
          'Channels changed elsewhere. Reopen network settings.',
          409,
        )
        config.channels = previous.channels
      }
    }
    if (body.previousNick !== undefined && body.previousNick !== previous.nick) {
      check(
        config.nick === body.previousNick || config.nick === previous.nick,
        'Nickname changed elsewhere. Reopen network settings.',
        409,
      )
      config.nick = previous.nick
    }
    // A profile edit must neither overwrite newer preferences nor send a
    // private list to a different destination. Editing the login nick wins.
    if (
      config.host === previous.host &&
      config.port === previous.port &&
      config.tls === previous.tls
    )
      config.nicknames =
        config.nick === previous.nick
          ? previous.nicknames
          : { nicks: previous.nicknames?.nicks ?? [], recover: false }
    if (sameConnection(previous, config)) {
      const changed = !sameList(previous.channels, config.channels)
      if (!changed && previous.name === config.name) return
      this.#save(config)
      if (changed && this.#status === 'online') {
        const wanted = new Set(config.channels.map((channel) => this.#irc.fold(channel)))
        for (const channel of previous.channels) {
          if (!wanted.has(this.#irc.fold(channel)) && this.#joined(channel))
            this.#applyChannel(channel, false)
        }
        if (!this.#joinPending) this.#autojoin()
      }
      this.#updates.changed()
      return
    }
    this.#save(config)
    this.stop()
    this.start()
  }

  start() {
    if (this.#config.autoConnect) this.#connect()
    this.#updates.changed()
  }

  // Keep Stage limits across reconnects. Automatic retries already back off.
  #limit(times: number[], count: number, window: number) {
    if (!this.#options.guestId) return
    const now = Date.now()
    while (times.length && now - times[0] >= window) times.shift()
    check(times.length < count, 'Please slow down.', 429)
    times.push(now)
  }

  rememberAddress(address: string) {
    if (this.id !== 'stage' || !this.#options.hostingSocket || !this.#config.autoConnect) return
    if (this.#config.webircAddress !== address)
      this.#observed({ ...this.#config, webircAddress: address })
  }

  connect(enabled: boolean, browserAddress?: unknown) {
    if (enabled && (this.#status === 'online' || this.#status === 'connecting')) return
    if (this.#options.guestId && !enabled && !this.#config.autoConnect) return
    if (enabled) this.#limit(this.#starts, 8, 60_000)
    if (this.id === 'stage' && !this.#options.guestId && enabled) {
      check(
        this.#options.hostingSocket && typeof browserAddress === 'string' && isIP(browserAddress),
        'Enable local server hosting first.',
        409,
      )
      this.#save({ ...this.#config, webircAddress: browserAddress, autoConnect: true })
    } else this.#save({ ...this.#config, autoConnect: enabled })
    this.stop()
    this.start()
  }

  restart(connectedAt: unknown) {
    check(
      this.#status === 'online' && this.#connectedAt === connectedAt && this.#config.autoConnect,
      'This connection has changed. Reopen network settings.',
      409,
    )
    check(!this.#history.paused, 'Wait for history storage to recover.', 503)
    this.#limit(this.#starts, 8, 60_000)
    // Do not toggle autoconnect. A shutdown mid-restart must not leave the
    // selected network permanently offline. Other bridges are independent.
    this.stop()
    this.start()
  }

  #connect() {
    this.#error = ''
    this.#status = 'connecting'
    this.#attemptStarted = performance.now()
    const { nicknames } = this.#config
    const bridge = new Bridge(
      !this.#options.guestId && nicknames?.recover
        ? { ...this.#config, nick: nicknames.nicks[0] }
        : this.#config,
      {
        memberLine: (line) => this.#memberLine(line),
        scripts: () =>
          this.#options.guestId && !this.#options.member?.() ? [] : this.#store.allScripts(),
        incoming: (line) => this.#incoming(line),
        outgoing: (line, recovery) => {
          const change = this.#irc.sent(line, recovery)
          if (change.manualNick) this.#manualNick()
          if (change.changed) this.#updates.changed()
          return Boolean(change.self && change.quit)
        },
        display: (event) => this.#display(event),
        latency: (ms) => {
          const current = this.#connections[0]
          if (!this.#connectedAt || !current) return
          current.latencyMs = ms
          current.measuredAt = Date.now()
          this.#updates.changed()
        },
        runtime: (runtime) => {
          this.#epic = runtime
          this.#updates.changed()
        },
        closed: (error, permanent) => this.#closed(error, permanent),
      },
      this.id === 'stage' && !this.#options.guestId
        ? {
            ...this.#options,
            dial:
              this.#options.hostingSocket && this.#config.webircAddress
                ? localDial(this.#options.hostingSocket, this.#config.webircAddress)
                : async () => {
                    throw new Error('Local hosting unavailable')
                  },
          }
        : this.#options,
      this.id,
    )
    this.#bridge = bridge
    void bridge.connect()
    this.#updates.changed()
  }

  #manualNick() {
    this.#loginCollision = false
    this.#recovery.stop()
    const { nicknames } = this.#config
    // An explicit empty list also prevents an older browser from enabling
    // a stale recovery preference after a manual nick change.
    if (!this.#options.guestId && (!nicknames || nicknames.recover)) {
      this.#observed({
        ...this.#config,
        nicknames: { nicks: nicknames?.nicks ?? [], recover: false },
      })
      this.#updates.changed()
    }
  }

  #recover(delay: number) {
    if (this.#options.guestId) return
    const { nicknames, nick } = this.#config
    const names = nicknames?.recover ? nicknames.nicks : this.#loginCollision ? [nick] : []
    this.#recovery.start(names, delay)
  }

  #incoming(line: string): boolean {
    const change = this.#irc.receive(line)
    if (change.collision && this.#irc.fold(change.collision) === this.#irc.fold(this.#config.nick))
      this.#loginCollision = true
    if (change.self && change.renamed) this.#loginCollision = false
    this.#recovery.observe(change)
    if (change.welcome) {
      this.#status = 'online'
      this.#recover(15_000)
      if (!this.#connectedAt) {
        this.#connectedAt = Date.now()
        this.#registrations++
        this.#connections.unshift({
          connectedAt: this.#connectedAt,
          registrationMs: Math.round(performance.now() - this.#attemptStarted),
        })
        if (this.#connections.length > 20) this.#connections.pop()
      }
      this.#joinPending = true
      this.#joinTimer = setTimeout(() => this.#autojoin(), 5_000)
    } else if (this.#joinPending && /^(376|422)$/.test(parseIrcLine(line)?.command ?? '')) {
      this.#autojoin()
    }
    if (change.confirmedNick && change.confirmedNick !== this.#config.nick)
      this.#observed({ ...this.#config, nick: change.confirmedNick })
    if (this.#stageJoining.size) {
      const reply = parseIrcLine(line)
      if (reply && /^(403|405|471|473|474|475|476|477|489)$/.test(reply.command))
        this.#stageJoining.delete(this.#irc.fold(reply.params[1] ?? ''))
    }
    if (change.joined || change.parted || change.kicked) {
      const target = change.joined ?? change.parted ?? change.kicked
      if (target) {
        const key = this.#irc.fold(target)
        this.#stageJoining.delete(key)
        const pending = this.#channelChanges.get(key)
        this.#channelChanges.delete(key)
        const joined = Boolean(change.joined)
        const wanted = this.#config.channels.some((channel) => this.#irc.fold(channel) === key)
        if (
          !change.kicked &&
          pending &&
          pending.expires > Date.now() &&
          pending.joined === joined &&
          wanted !== joined
        )
          this.#applyChannel(target, wanted)
        else this.#membership(target, joined)
      }
    }
    // EPIC5 sends our own nick change to the console. Keep it visible in
    // joined channels too, outside the collapsible activity for other users.
    if (change.self && change.renamed) {
      const { from, to } = change.renamed
      for (const { target } of this.#irc.channels.values()) {
        this.#record(
          {
            target,
            kind: 'event',
            nick: '',
            self: true,
            highlight: false,
            text: `*** Your nickname changed from ${from} to ${to}.`,
          },
          true,
        )
      }
    }
    // A DM is addressed to a nickname, which could be reused by another
    // person. Warn in the original conversation without merging identities.
    const previous = change.renamed?.from ?? change.quit
    if (previous && !change.self) {
      this.#record(
        {
          target: previous,
          kind: 'event',
          nick: '',
          self: false,
          highlight: false,
          text: change.renamed
            ? `${previous} is now ${change.renamed.to}. This chat still sends to ${previous}.`
            : `${previous} has left IRC.`,
        },
        true,
      )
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
        this.#applyChannel(target, true)
      if (queue.length) this.#joinTimer = setTimeout(next, 700)
    }
    next()
  }

  #applyChannel(target: string, joined: boolean) {
    const now = Date.now()
    for (const [key, pending] of this.#channelChanges)
      if (pending.expires <= now) this.#channelChanges.delete(key)
    const key = this.#irc.fold(target)
    if (this.#channelChanges.get(key)?.joined === joined) return
    this.#channelChanges.set(key, { joined, expires: now + 30_000 })
    this.#bridge?.channel(joined ? 'JOIN' : 'PART', target)
  }

  #joined(target: string) {
    return this.#irc.channels.has(this.#irc.fold(target))
  }

  #membership(target: string, joined: boolean) {
    const channels = [...this.#config.channels]
    const index = channels.findIndex(
      (channel) => this.#irc.fold(channel) === this.#irc.fold(target),
    )
    // A delayed JOIN may arrive after another channel took its reservation.
    if (
      this.#options.guestId &&
      joined &&
      index === -1 &&
      (!stageRoom(target) || channels.length >= 8)
    ) {
      this.#applyChannel(target, false)
      return
    }
    if (joined && index === -1 && channels.length < 30) channels.push(target)
    else if (!joined && index !== -1) channels.splice(index, 1)
    else {
      if (joined) this.#history.open(target)
      return
    }
    this.#observed({ ...this.#config, channels })
  }

  #display(event: EpicDisplay) {
    const message = this.#irc.display(event)
    if (message) this.#record(message)
  }

  #record(message: Omit<Message, 'id' | 'networkId' | 'time'>, onlyOpen = false) {
    // Resolve sensitive aliases before either the hosted or owner overflow
    // checks can redirect a line to the console, or a storage retry queues it.
    const sensitive = this.#store.historyPolicy.sensitiveTarget(this.id, message.target, this.#irc)
    if (sensitive === null) return
    if (sensitive) message.target = sensitive
    else if (
      !onlyOpen &&
      this.#options.guestId &&
      message.target !== '*' &&
      !this.#store.isOpen(this.id, message.target)
    ) {
      // An unsolicited DM or a numeric about a channel we never joined must
      // not open an unbounded number of conversations.
      if (!validNick(message.target) || !this.#queryAvailable()) {
        message.text = '[' + message.target + '] ' + message.text
        message.target = '*'
      }
    }
    for (const password of [this.#config.saslPassword, this.#config.serverPassword]) {
      if (!password) continue
      // Colors can split a credential across several styled fragments.
      const plain = plainText(message.text)
      if (plain.includes(password) || message.text.includes(password))
        message.text = plain.replaceAll(password, '[redacted]')
    }
    this.#history.record(message, onlyOpen)
  }

  #closed(error: string, permanent: boolean) {
    if (this.#connectedAt && Date.now() - this.#connectedAt > 60_000) this.#attempts = 0
    this.#reset()
    this.#error = error
    if (permanent) this.#observed({ ...this.#config, autoConnect: false })
    if (this.#config.autoConnect) {
      const delay = Math.min(300_000, 3_000 * 2 ** Math.min(7, this.#attempts++))
      this.#status = 'reconnecting'
      this.#retry = setTimeout(() => this.#connect(), delay + Math.random() * 1000)
    }
    this.#history.record({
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
    this.#recovery.stop()
    this.#loginCollision = false
    this.#bridge = undefined
    this.#epic = undefined
    this.#irc.reset(this.#config.nick)
    this.#channelChanges.clear()
    this.#stageJoining.clear()
    if (this.#connectedAt) {
      this.#lastDisconnectAt = Date.now()
      this.#connections[0].disconnectedAt = this.#lastDisconnectAt
    }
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

  dispose(flush: boolean) {
    this.stop()
    this.#history.stop(flush)
  }

  #online(): Bridge {
    check(this.#bridge && this.#status === 'online', 'Connect this network first.', 409)
    return this.#bridge
  }

  stageIdentityChanged() {
    this.#updates.changed()
  }

  promote() {
    check(this.#options.guestId && this.#options.member?.(), 'Sign up first.', 403)
    this.#online().command({ type: 'promote' })
  }

  // A hook, timer or alias can send a command without another HTTP request.
  // Check the final wire line and apply the same room and nick reservations
  // as the public UI. Never relay prefixes, tags or privileged commands.
  #memberLine(line: string) {
    try {
      const frame = parseIrcLine(line)
      check(frame && /^[a-zA-Z]/.test(line) && Buffer.byteLength(line) <= 510, 'Invalid IRC line.')
      const { command, params } = frame
      const [target = '', value = ''] = params
      this.#limit(this.#commands, 60, 10000)
      if (command === 'PING' || command === 'PONG') return command + ' :' + target
      if (command === 'QUIT') return line
      if (command === 'USER' && this.#status === 'connecting') return 'USER guest 0 * :Ghostlight'
      if (command === 'NICK') {
        check(
          params.length === 1 && validNick(target) && this.#options.allowStageNick?.(target),
          'That nickname is reserved.',
          409,
        )
        this.#limit(this.#changes, 12, 10000)
        return 'NICK ' + target
      }
      check(this.#status === 'online', 'Wait for IRC to connect.')
      if (command === 'JOIN' || command === 'PART') {
        check(params.length === 1 || command === 'PART', 'Use one channel at a time.')
        this.channel(command === 'JOIN' ? 'join' : 'part', target)
        return
      }
      if (command === 'PRIVMSG' || command === 'NOTICE') {
        check(
          params.length === 2 &&
            (validNick(target) || (stageRoom(target) && this.#joined(target))) &&
            value &&
            (!value.includes('\x01') || /^\x01ACTION [^\x01]+\x01$/.test(value)),
          'Use a nickname or a joined channel.',
        )
        this.#limit(this.#sent, 5, 5000)
        if (validNick(target) && !this.#store.isOpen(this.id, target)) this.query(target)
        return command + ' ' + target + ' :' + value
      }
      if (command === 'AWAY') return target ? 'AWAY :' + target : 'AWAY'
      if (command === 'USERHOST' && validNick(target) && params.length === 1)
        return 'USERHOST ' + target
      if (command === 'WHO' && target === '*' && params.length === 1) return 'WHO *'
      // Only explicit channels here. Avoid interpreting ambiguous arguments
      // differently in the interactive dispatcher and the IRC server.
      const lobby = this.#options.stageIdentity?.().channel ?? '#stage'
      if (['MODE', 'KICK', 'TOPIC'].includes(command)) {
        check(
          stageRoom(target) || (command === 'MODE' && validNick(target) && params.length === 1),
          'Invalid IRC target.',
        )
        check(
          target.toLowerCase() !== lobby.toLowerCase() ||
            (params.length === 1 && command !== 'KICK'),
          'Only the host can moderate ' + lobby + '.',
          403,
        )
      }
      check(
        [
          'WHO',
          'WHOIS',
          'WHOWAS',
          'NAMES',
          'MODE',
          'LIST',
          'LINKS',
          'LUSERS',
          'MOTD',
          'TIME',
          'VERSION',
          'INVITE',
          'KICK',
          'TOPIC',
        ].includes(command),
        'Command unavailable on this server.',
      )
      const parsed = stageCommand(
        '*',
        '/' + command + (params.length ? ' ' + params.join(' ') : ''),
        lobby,
      )
      if (parsed.action === 'input' && parsed.chat)
        check(this.#joined(parsed.chat), 'Join this channel first.')
      return line
    } catch (error) {
      this.#display({
        level: 'OTHER',
        target: '*',
        text: '*** ' + (error instanceof HttpError ? error.message : 'Command unavailable.'),
      })
      return
    }
  }

  // Signup sets the initial account nickname. Ordinary /nick requests
  // below only persist after the server confirms the change.
  claimNick(name: string) {
    check(this.#options.guestId && validNick(name), 'Invalid nickname.')
    if (name !== this.#irc.nick) this.#online().claimNick(name)
    this.#save({ ...this.#config, nick: name })
    this.#updates.changed()
  }

  // Confirmation means queued to this EPIC5 interpreter, not delivery by
  // an IRC server. Never store input text or retry a command automatically.
  accepted(sendId: unknown) {
    const id = inputId(sendId)
    const now = Date.now()
    for (const [key, entry] of this.#accepted) {
      if (entry.expires > now) break
      this.#accepted.delete(key)
    }
    return this.#accepted.has(id)
  }

  input(target: string, value: unknown, sendId?: unknown, connectedAt?: unknown) {
    const text = inputText(target, value)
    const id = sendId === undefined ? undefined : inputId(sendId)
    const digest = id
      ? createHash('sha256')
          .update(JSON.stringify([target, text]))
          .digest('hex')
      : ''
    if (id && this.accepted(id)) {
      check(
        this.#accepted.get(id)?.digest === digest,
        'Send ID already used for another input.',
        409,
      )
      return
    }
    if (connectedAt !== undefined)
      check(
        connectedAt === this.#connectedAt && this.#status === 'online',
        'The connection changed. Review this action again.',
        409,
      )
    // Keep /query as a workspace action. Members send other input through
    // native EPIC5, including aliases and /ON INPUT.
    const literal =
      this.#options.guestId && (!this.#options.member?.() || /^\/{1,2}query(?: |$)/i.test(text))
    const command = literal
      ? stageCommand(target, text, this.#options.stageIdentity?.().channel)
      : undefined
    if (
      !command &&
      validChannel(target) &&
      (!text.startsWith('/') || /^\/me(?:\s|$)/i.test(text))
    ) {
      check(this.#joined(target), 'Join this channel before sending a message.', 409)
    }
    if (command && command.action !== 'input') {
      if (command.action === 'query') this.query(command.target)
      else if (command.action === 'quit') {
        // Stage reasons are literal IRC trailing parameters, never EPIC input.
        this.#online().stop(command.reason)
        this.#closed('', true)
      } else if (command.action === 'nick') {
        this.#limit(this.#changes, 12, 10_000)
        check(this.#options.allowStageNick?.(command.target), 'That nickname is reserved.', 409)
        this.#online().claimNick(command.target)
      } else this.channel(command.action, command.target)
    } else {
      const bridge = this.#online()
      if (command) {
        check(this.#store.isOpen(this.id, target), 'Choose an open conversation.')
        const { chat } = command
        if (chat && stageRoom(chat))
          check(this.#joined(chat), 'Join this channel before sending a message.', 409)
        this.#limit(this.#sent, 5, 5000)
        if (chat && validNick(chat) && !this.#store.isOpen(this.id, chat)) this.query(chat)
      }
      bridge.command({ type: 'input', target, text })
    }
    if (id) {
      if (this.#accepted.size >= 1024) this.#accepted.delete(this.#accepted.keys().next().value!)
      this.#accepted.set(id, { digest, expires: Date.now() + 5 * 60_000 })
    }
  }

  #queryAvailable() {
    return this.#store.chats(this.id).filter((chat) => chat.kind === 'query').length < 16
  }

  query(target: string) {
    check(validNick(target), 'Enter a valid nickname.')
    if (this.#options.guestId && !this.#store.isOpen(this.id, target))
      check(this.#queryAvailable(), 'Close another conversation first.')
    this.#limit(this.#changes, 12, 10_000)
    this.#store.openChat(this.id, target)
    this.#updates.changed()
  }

  channel(action: 'join' | 'part', target: string) {
    check(
      this.#options.guestId ? stageRoom(target) : validChannel(target),
      'Enter a valid IRC channel.',
    )
    const bridge = this.#online()
    const joined = this.#joined(target)
    check(
      action === 'join' ? !joined : joined,
      joined ? 'Already joined.' : 'You are not in this channel.',
      409,
    )
    this.#limit(this.#changes, 12, 10_000)
    if (this.#options.guestId && action === 'join') {
      const key = this.#irc.fold(target)
      const now = Date.now()
      for (const [name, expires] of this.#stageJoining)
        if (expires <= now) this.#stageJoining.delete(name)
      check(!this.#stageJoining.has(key), 'Already joining this channel.', 409)
      const rooms = new Set(this.#config.channels.map((name) => this.#irc.fold(name)))
      for (const name of this.#stageJoining.keys()) rooms.add(name)
      check(rooms.has(key) || rooms.size < 8, 'Leave a room before joining another.')
      this.#stageJoining.set(key, now + 15_000)
    }
    bridge.channel(action === 'join' ? 'JOIN' : 'PART', target)
  }

  close(target: string) {
    check(!this.#joined(target), 'Leave the channel before closing it.', 409)
    this.#limit(this.#changes, 12, 10_000)
    if (validChannel(target)) {
      const channels = this.#config.channels.filter(
        (channel) => this.#irc.fold(channel) !== this.#irc.fold(target),
      )
      if (channels.length !== this.#config.channels.length)
        this.#save({ ...this.#config, channels })
    }
    this.#store.hideChat(this.id, target)
    this.#history.closed(target)
    this.#updates.changed()
  }

  read(target: string, through: number) {
    if (this.#store.read(this.id, target, through))
      this.#updates.counts(this.#store.counts(this.id, target))
  }

  changeHistory(body: Record<string, unknown>) {
    // The transaction validates the deletion and commits before we touch
    // the retry queue. A failed change leaves all pending messages intact.
    const result = this.#store.historyPolicy.change(this.id, body)
    const scope = body.action === 'erase' ? body.scope : body.eraseExisting ? 'all' : undefined
    if (scope === 'all' || scope === 'before' || scope === 'since') {
      const from = scope === 'since' ? Number(body.value) : 0
      const before = scope === 'before' ? Number(body.value) : Infinity
      result.removed += this.#history.erase(targetName(body.target), from, before)
    }
    return result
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

  adoptRestored() {
    if (this.#sessions.size) return
    const imported = this.#store.networks()
    check(
      imported.every(({ config }) => !config.autoConnect),
      'Restored networks must be offline.',
    )
    this.#store.reloadPolicies()
    for (const { id, config } of imported) this.#add(id, config)
    this.#updates.changed()
  }

  get(value: unknown): NetworkSession {
    const network = this.#sessions.get(string(value, 'network id'))
    check(network, 'Network not found.', 404)
    return network
  }

  rememberAddress(value: unknown) {
    check(typeof value === 'string' && !value.includes('%') && isIP(value), 'Invalid address.')
    this.#sessions.get('stage')?.rememberAddress(value)
  }

  local(body: Record<string, unknown>): Network {
    check(
      this.#options.hostingSocket && !this.#options.guestId,
      'Local hosting is unavailable.',
      403,
    )
    check(!this.#sessions.has('stage'), 'The local profile is already saved.', 409)
    check(this.#sessions.size < 12, 'You can configure up to 12 networks.')
    const { nick, channels, autoConnect, webircAddress } = body
    check(typeof webircAddress === 'string' && isIP(webircAddress), 'Invalid address.')
    const config = this.certificates.settings({
      name: 'Local IRC',
      host: 'irc.stage.test',
      port: 6697,
      tls: true,
      nick,
      username: 'owner',
      realname: 'Ghostlight',
      saslUsername: '',
      channels,
      autoConnect,
    })
    config.webircAddress = webircAddress
    this.#store.saveNetwork('stage', config)
    return this.#add('stage', config).snapshot()
  }

  save(body: Record<string, unknown>): Network {
    check(body.id !== 'stage', 'The local server address is fixed.', 403)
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
    this.#store.deleteNetwork(session.id)
    session.dispose(false)
    this.#sessions.delete(session.id)
    this.#updates.changed()
  }

  sync(change: ScriptFile | string) {
    for (const session of this.#sessions.values()) session.script(change)
    this.#updates.changed()
  }

  state(): State {
    const preferences = this.#store.preferences()
    const networks = Array.from(this.#sessions.values(), (session) => session.snapshot())
    // Sort the snapshot only. New networks follow ranked ones in creation order.
    const ranks = new Map(preferences.order.map((id, index) => [id, index]))
    const rank = (item: Network) => ranks.get(item.id) ?? ranks.size
    networks.sort((a, b) => rank(a) - rank(b))
    return {
      networks,
      scripts: this.#store.scripts(),
      themeRevision: this.#store.themeRevision(),
      preferences,
    }
  }

  stop() {
    for (const session of this.#sessions.values()) session.dispose(true)
  }
}
