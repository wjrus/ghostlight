import { randomInt } from 'node:crypto'
import { connect, type Socket } from 'node:net'
import { validNick } from '../irc-rules.ts'
import { signoffs } from '../signoffs.ts'
import type { EpicRuntime, ScriptFile, ServerIdentity } from '../contract.ts'
import type { Inspector, SavedNetwork } from './certificates.ts'
import { IdentWindow } from './ident-window.ts'
import { EpicMetadata } from './epic-runtime.ts'
import {
  individualSocket,
  lines,
  send,
  socketPath,
  wireBytes,
  write,
  type ToRunner,
} from '../protocol.ts'
import { isEpicDisplay, parseIrcLine, type EpicDisplay } from './irc.ts'
import { ConnectionFailure, dial, Registration, type Dial } from './transport.ts'
import { check, object, string } from './validation.ts'

// Reconnecting creates a new bridge. Remember only the previous public phrase.
let previousSignoff = ''
function signoff() {
  const choices = signoffs.filter((text) => text !== previousSignoff)
  previousSignoff = choices[randomInt(choices.length)]
  return previousSignoff
}

export interface BridgeOptions {
  engineSocket?: string
  hostingSocket?: string
  guestId?: string
  member?: () => boolean
  allowStageNick?: (name: string) => boolean
  stageIdentity?: () => ServerIdentity
  identSocket?: string
  dial?: Dial
  inspectCertificate?: Inspector
}

interface Events {
  memberLine?: (line: string) => string | undefined
  scripts: () => ScriptFile[]
  incoming: (line: string) => boolean
  outgoing: (line: string, recovery?: boolean) => boolean
  display: (event: EpicDisplay) => void
  runtime?: (value: EpicRuntime) => void
  latency?: (ms: number) => void
  closed: (reason: string, permanent: boolean) => void
}

export class Bridge {
  readonly #config: SavedNetwork
  readonly #events: Events
  readonly #options: BridgeOptions
  readonly #abort = new AbortController()
  readonly #registration: Registration
  readonly #metadata: EpicMetadata
  readonly #ident = new IdentWindow()
  #update?: NodeJS.Timeout
  #worker?: Socket
  readonly #networkId?: string
  #individual = false

  get individualEngine() {
    return this.#individual
  }
  #server?: Socket
  #started = false
  #ready = false
  #registered = false
  #bareQuit = false
  #closed = false
  #deadline?: NodeJS.Timeout
  #lastTraffic = 0
  #pingSent?: number
  #idle?: NodeJS.Timeout
  #budget = 2500
  #budgetStart = 0
  #directory?: { expires: number; received: number; shown: number; limited: boolean }

  constructor(config: SavedNetwork, events: Events, options: BridgeOptions, networkId?: string) {
    this.#networkId = networkId
    this.#config = config
    this.#events = events
    this.#options = options
    this.#metadata = new EpicMetadata(config)
    this.#registration = new Registration(config, (line) => this.#sendIRC(line))
  }

  async connect() {
    this.#deadline = setTimeout(() => this.#fail('IRC registration timed out.'), 60_000)
    const { host, port, tls, skipCertificateVerification, tlsFingerprint, pinnedCertificate } =
      this.#config
    try {
      if (this.#options.identSocket) {
        await this.#ident.start(this.#options.identSocket).catch(() => this.#ident.close())
        if (this.#closed) return
      }
      const server = await (this.#options.dial ?? dial)(
        { host, port, tls, skipCertificateVerification, tlsFingerprint, pinnedCertificate },
        this.#abort.signal,
      )
      if (this.#closed) {
        server.destroy()
        return
      }
      this.#server = server
      this.#ident.connected(server, this.#config.username)
      server.setNoDelay()
      server.on('error', () => this.#fail('Lost the IRC connection.'))
      server.once('close', () => this.#fail('The IRC server closed the connection.'))
      const primary = this.#options.engineSocket ?? socketPath
      const alternate = this.#networkId && individualSocket(this.#networkId, primary)
      this.#openEngine(alternate || primary, alternate ? primary : undefined)
    } catch (error) {
      if (error instanceof ConnectionFailure) this.#fail(error.message, error.permanent)
      else this.#fail('Failed to connect to the IRC server.')
    }
  }

  #openEngine(path: string, fallback?: string) {
    if (this.#closed) return
    const { host, port, nick, username, realname } = this.#config
    const worker = connect(path)
    this.#worker = worker
    const engineFailure = () => {
      if (this.#worker === worker) this.#fail('The EPIC5 process stopped.')
    }
    worker.on('error', (error: NodeJS.ErrnoException) => {
      // Fail over only before a runner has accepted the connection. Never
      // replay EPIC5 startup scripts or commands against a second process.
      if (
        fallback &&
        !this.#individual &&
        !this.#started &&
        (error.code === 'ENOENT' || error.code === 'ECONNREFUSED')
      )
        this.#openEngine(fallback)
      else engineFailure()
    })
    worker.once('close', engineFailure)
    worker.once('connect', () => {
      if (this.#closed) return
      try {
        this.#individual = Boolean(fallback)
        const scripts = this.#events.scripts()
        for (const script of scripts) this.#metadata.put(script)
        send(worker, {
          type: 'start',
          guestId: this.#options.guestId,
          member: this.#options.member?.(),
          host,
          port,
          nick,
          username,
          realname,
          scripts,
        })
        this.#started = true
      } catch {
        engineFailure()
      }
    })
    lines(
      worker,
      256 * 1024,
      (line) => this.#fromEngine(object(JSON.parse(line.toString()))),
      engineFailure,
    )
  }

  #sendIRC(data: string | Buffer) {
    if (!this.#server || this.#closed) throw new Error('No IRC connection')
    write(this.#server, Buffer.concat([Buffer.from(data), Buffer.from('\r\n')]))
  }

  // Aggregate declarations and aliases from a script into one network update.
  #publishRuntime() {
    if (this.#update || !this.#events.runtime) return
    this.#update = setTimeout(() => {
      this.#update = undefined
      if (!this.#closed) this.#events.runtime?.(this.#metadata.snapshot())
    }, 100).unref()
  }

  // A large LIST is normal server output. Bound the standard EPIC5 rows,
  // keeping room for chat and control messages. Only forgive one row per
  // preceding server line, so an alias cannot bypass loop protection.
  #truncateDirectory(event: EpicDisplay) {
    const list = this.#directory
    if (
      !list ||
      list.expires < Date.now() ||
      event.kind ||
      event.lookup ||
      event.level !== 'OTHER' ||
      event.target !== '*'
    )
      return false
    if (/^\*\*\* End of \/?LIST\b/i.test(event.text)) {
      this.#directory = undefined
      return false
    }
    if (!list.received || !/^\*\*\*\s+(?:[#&!+]\S+|Prv)\s+\d+\b/.test(event.text)) return false
    list.received--
    if (!list.limited && list.shown++ < 1000 && this.#budget > 500) return false
    if (!list.limited) {
      list.limited = true
      this.#events.display({
        level: 'OTHER',
        target: '*',
        text: '*** Channel list truncated. Request a narrower match.',
      })
    }
    return true
  }

  #fromEngine(frame: Record<string, unknown>) {
    if (this.#closed || !this.#server) return
    // A looping alias or malicious script must not fill the history disk.
    if (Date.now() - this.#budgetStart > 10_000) {
      this.#budget = 2500
      this.#budgetStart = Date.now()
    }
    const display = frame.type === 'display' && isEpicDisplay(frame.event) ? frame.event : undefined
    if (display && this.#truncateDirectory(display)) return
    if (--this.#budget < 0)
      return this.#fail('EPIC5 output limit exceeded. Check startup scripts.', true)
    if (frame.type === 'runtime') {
      if (this.#metadata.receive(frame.event)) this.#publishRuntime()
      return
    }
    if (frame.type === 'display') {
      if (display) this.#events.display(display)
      return
    }
    if (frame.type === 'ready' && !this.#ready) {
      this.#ready = true
      this.#registration.begin()
      lines(
        this.#server,
        16_384,
        (line) => this.#fromServer(line),
        () => this.#fail('Invalid IRC traffic.'),
      )
      this.#lastTraffic = Date.now()
      this.#idle = setInterval(() => {
        const idle = Date.now() - this.#lastTraffic
        if (idle > 180_000) this.#fail('The IRC server stopped responding.')
        else if (idle > 120_000 && this.#registered && this.#pingSent === undefined) {
          try {
            this.#sendIRC('PING :ghostlight')
            this.#pingSent = performance.now()
          } catch {
            this.#fail('The IRC connection stalled.')
          }
        }
      }, 30_000)
      return
    }
    check(this.#ready && frame.type === 'send', 'Invalid EPIC5 event.')
    let bytes = wireBytes(frame.data, 16_384)
    let text = bytes.toString()
    if (!this.#registration.allowOutgoing(text)) return
    if (this.#options.guestId && this.#options.member?.()) {
      const allowed = this.#events.memberLine?.(text)
      if (!allowed) return
      bytes = Buffer.from(allowed)
      text = allowed
    }
    // Let EPIC handle the original /quit first. An input hook may cancel it,
    // an alias may replace it, or QUIT_MESSAGE may supply a custom reason.
    const stock =
      this.#bareQuit &&
      (text === 'QUIT :ircII EPIC5-3.0.3 -- Are we there yet?' || /^QUIT : +$/.test(text))
    const quit = stock ? 'QUIT :' + signoff() : undefined
    this.#sendIRC(quit ?? bytes)
    if (this.#events.outgoing(quit ?? text)) this.#fail('', true)
  }

  #fromServer(bytes: Buffer) {
    if (this.#closed || !this.#worker) return
    this.#lastTraffic = Date.now()
    const text = bytes.toString()
    if (this.#pingSent !== undefined) {
      const irc = parseIrcLine(text)
      if (irc?.command === 'PONG' && irc.params.at(-1) === 'ghostlight') {
        const elapsed = performance.now() - this.#pingSent
        this.#pingSent = undefined
        // Other traffic may have kept the link alive past the heartbeat timeout.
        if (elapsed <= 60_000) this.#events.latency?.(Math.round(elapsed))
        return
      }
    }
    try {
      if (!this.#registered && this.#registration.consume(text)) return
    } catch (error) {
      if (error instanceof ConnectionFailure) return this.#fail(error.message, error.permanent)
      throw error
    }
    if (this.#directory) {
      if (this.#directory.expires < Date.now()) this.#directory = undefined
      else this.#directory.received++
    }
    send(this.#worker, { type: 'receive', data: bytes.toString('base64') })
    if (this.#events.incoming(text)) {
      this.#registered = true
      this.#ident.close()
      clearTimeout(this.#deadline)
    }
  }

  command(command: Exclude<ToRunner, { type: 'start' | 'receive' }>) {
    const library = command.type === 'put' || command.type === 'delete'
    if (library && !this.#started) return // Will be included in the start frame.
    check(
      this.#worker && !this.#closed && (library || this.#registered),
      'Connect this network first.',
      409,
    )
    try {
      if (command.type === 'input') {
        this.#bareQuit = /^\/{1,2}quit *$/i.test(command.text)
        if (/^\/{1,2}list(?:\s|$)/i.test(command.text))
          this.#directory = { expires: Date.now() + 120000, received: 0, shown: 0, limited: false }
      }
      send(this.#worker, command)
      if (command.type === 'put') this.#metadata.put(command.script)
      if (command.type === 'delete' && this.#metadata.remove(command.name)) this.#publishRuntime()
    } catch {
      this.#fail('EPIC5 is unavailable.')
      check(library, 'EPIC5 is unavailable. Try again after reconnecting.', 503)
    }
  }

  // Both /nick and Stage signup change the live nickname without interpreting input
  // as script source or disconnecting the guest's existing chats.
  claimNick(nick: string) {
    check(this.#options.guestId, 'Not a hosted session.')
    this.#sendNick(nick, false)
  }

  // Saved names are literal data. Never run them through aliases or input hooks.
  recoverNick(nick: string) {
    check(!this.#options.guestId, 'Nickname recovery is unavailable.')
    this.#sendNick(nick, true)
  }

  #sendNick(nick: string, recovery: boolean) {
    check(this.#registered && validNick(nick), 'Invalid nickname.')
    try {
      this.#sendIRC('NICK ' + nick)
      this.#events.outgoing('NICK ' + nick, recovery)
    } catch {
      this.#fail('The IRC connection stalled.')
    }
  }

  channel(action: 'JOIN' | 'PART', target: string) {
    // Stored channels are data, not commands to expand in the script language.
    try {
      this.#sendIRC(action + ' ' + target)
    } catch {
      this.#fail('The IRC connection stalled.')
    }
  }

  #fail(reason: string, permanent = false) {
    if (this.#closed) return
    this.stop(false)
    this.#events.closed(reason, permanent)
  }

  stop(reason: string | false = '') {
    if (this.#closed) return
    if (reason) string(reason, 'quit reason', 400)
    this.#closed = true
    this.#ident.close()
    clearTimeout(this.#deadline)
    clearTimeout(this.#update)
    clearInterval(this.#idle)
    this.#worker?.destroy()
    const server = this.#server
    if (!server) this.#abort.abort()
    else if (server.writable) {
      server.end(
        reason !== false && this.#registered ? 'QUIT :' + (reason || signoff()) + '\r\n' : '',
      )
      const timeout = setTimeout(() => server.destroy(), 1500).unref()
      server.once('close', () => clearTimeout(timeout))
    } else server.destroy()
  }
}
