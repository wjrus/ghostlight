import { randomBytes, randomUUID } from 'node:crypto'
import type { ServerResponse } from 'node:http'
import type { Dial } from '../server/transport.ts'
import { check, HttpError, serverAddress, string } from '../server/validation.ts'
import type { StageLine, StageState } from './contract.ts'
import { Network, nickname, type Profile } from './network.ts'

export interface Snapshot {
  ip?: string
  networks: Profile[]
  messages: StageLine[]
}

interface Options {
  ip: string
  stageDial: Dial
  dial?: Dial
  account?: string
  snapshot?: Snapshot
  remove: () => void
  save: (name: string, snapshot: Snapshot, active: boolean) => void
}

const grace = 30000

// A client owns one interpreter even when its browser has gone away. Temporary
// guests are the only clients whose lifetime is tied to an event stream.
export class Client {
  account?: string
  ip: string
  readonly stage: Network
  readonly #networks = new Map<string, Network>()
  readonly #options: Options
  readonly #guestId = randomBytes(16).toString('hex')
  readonly #streams = new Set<ServerResponse>()
  #messages: StageLine[]
  #id: number
  #closed = false
  #expiry?: NodeJS.Timeout
  #flush?: NodeJS.Timeout
  #dirty = false
  #sent: number[] = []
  #changes: number[] = []
  #attempts: number[] = []

  constructor(options: Options) {
    this.#options = options
    this.account = options.account
    this.ip = options.ip
    this.#messages = options.snapshot?.messages ?? []
    this.#id = this.#messages.at(-1)?.id ?? 0
    const builtIn: Profile = {
      id: 'stage',
      host: 'irc.stage.test',
      port: 6697,
      nick: this.account ?? 'Ghost' + randomBytes(4).toString('hex'),
      rooms: options.snapshot?.networks[0].rooms ?? ['#stage'],
      queries: options.snapshot?.networks[0].queries ?? [],
      autoConnect: true,
    }
    this.stage = this.#add(builtIn)
    for (const profile of options.snapshot?.networks.slice(1) ?? []) this.#add(profile)
    this.#schedule()
  }

  #add(profile: Profile) {
    const network = new Network(
      profile,
      {
        guestId: this.#guestId,
        changed: (save) => this.#changed(save),
        end: () => this.close(),
        persistent: () => !!this.account,
        message: (line) => {
          this.#messages.push({ ...line, id: ++this.#id, at: Date.now() })
          if (this.#messages.length > 100) this.#messages.shift()
          this.#changed(true)
        },
        rename: (from, to) => {
          for (const line of this.#messages) {
            if (line.networkId === profile.id && line.target === from) line.target = to
          }
        },
      },
      profile.id === 'stage' ? this.#options.stageDial : this.#options.dial,
    )
    this.#networks.set(profile.id, network)
    if (profile.autoConnect) network.connect()
    return network
  }

  snapshot(active = true): Snapshot {
    return {
      ip: active ? this.ip : undefined,
      networks: [...this.#networks.values()].map((network) => network.profile),
      messages: this.#messages,
    }
  }

  move(ip: string, stageDial: Dial) {
    this.ip = ip
    this.stage.reconnectStage(stageDial)
    this.#save()
    this.#changed(false)
  }

  promote(name: string) {
    this.account = name
    clearTimeout(this.#expiry)
    this.stage.claim(name)
    this.#changed(true)
  }

  #schedule() {
    clearTimeout(this.#expiry)
    if (!this.#closed && !this.account && !this.#streams.size)
      this.#expiry = setTimeout(() => this.close(), grace).unref()
  }

  #save(active = true) {
    if (!this.account) return
    this.#options.save(this.account, this.snapshot(active), active)
    this.#dirty = false
  }

  #changed(save: boolean) {
    if (this.#closed) return
    this.#dirty ||= save && !!this.account
    if (this.#flush) return
    // Bound disk writes and SSE updates during bursts of IRC traffic.
    this.#flush = setTimeout(() => {
      this.#flush = undefined
      try {
        if (this.#dirty) this.#save()
      } catch {
        console.error('Could not persist a Stage account.')
        this.close(false, false)
        return
      }
      this.#publish()
    }, 50).unref()
  }

  #write(response: ServerResponse, frame: string) {
    if (response.writableLength > 512 * 1024) response.destroy()
    else response.write(frame)
  }
  #publish() {
    if (!this.#streams.size) return
    const state: StageState = {
      account: this.account,
      nick: this.stage.nick,
      online: this.stage.online,
      members: this.stage.members,
      networks: [...this.#networks.values()].map((link) => link.state()),
      messages: this.#messages,
    }
    const frame = 'event: state\ndata: ' + JSON.stringify(state) + '\n\n'
    for (const response of this.#streams) this.#write(response, frame)
  }

  subscribe(response: ServerResponse) {
    check(this.#streams.size < 5, 'Too many tabs for this session.', 429)
    response.writeHead(200, { 'Content-Type': 'text/event-stream', 'X-Accel-Buffering': 'no' })
    this.#streams.add(response)
    this.#schedule()
    const heartbeat = setInterval(() => this.#write(response, ': ping\n\n'), 10000).unref()
    response.once('close', () => {
      clearInterval(heartbeat)
      this.#streams.delete(response)
      this.#schedule()
    })
    this.#publish()
  }
  detach() {
    for (const stream of this.#streams) stream.end()
    this.#streams.clear()
  }

  #limit(times: number[], n: number, window: number) {
    const now = Date.now()
    while (times.length && now - times[0] >= window) times.shift()
    check(times.length < n, 'Please slow down.', 429)
    times.push(now)
  }

  #get(value: unknown) {
    const network = this.#networks.get(string(value, 'network', 36))
    check(network, 'Unknown network.', 404)
    return network
  }

  command(path: string, body: Record<string, unknown>) {
    if (path === '/api/input') {
      const network = this.#get(body.networkId ?? 'stage')
      this.#limit(this.#sent, 5, 5000)
      network.input(body.target ?? '#stage', body.text)
      return { ok: true }
    }
    if (path === '/api/network') {
      check(this.account, 'Sign up to add another network.', 403)
      const { action } = body
      if (action === 'add') {
        const { host, port } = serverAddress(body)
        const nick = nickname(body.nick)
        check(
          host !== 'irc.stage.test' && !host.endsWith('.localhost') && !host.endsWith('.local'),
          'Choose a public IRC host.',
        )
        check(this.#networks.size < 4, 'Add up to three IRC networks.', 409)
        check(
          ![...this.#networks.values()].some(
            ({ profile }) => profile.host === host && profile.port === port,
          ),
          'This network is already saved.',
          409,
        )
        this.#limit(this.#attempts, 8, 60000)
        const id = randomUUID()
        this.#add({ id, host, port, nick, rooms: [], queries: [], autoConnect: true })
        this.#changed(true)
        return { id }
      }
      const network = this.#get(body.networkId)
      check(!network.builtIn, 'The Stage network is managed by Ghostlight.')
      if (action === 'connect') {
        this.#limit(this.#attempts, 8, 60000)
        network.connect()
      } else {
        check(action === 'remove' || action === 'disconnect', 'Choose a network action.')
        network.disconnect()
        network.profile.autoConnect = false
        if (action === 'remove') {
          this.#networks.delete(network.profile.id)
          this.#messages = this.#messages.filter((line) => line.networkId !== network.profile.id)
        }
      }
    } else if (path === '/api/channel' || path === '/api/query') {
      const network = this.#get(body.networkId)
      this.#limit(this.#changes, 12, 10000)
      if (path === '/api/channel') network.channel(body.action, body.target)
      else network.query(body.action, body.target)
    } else throw new HttpError(404, 'Not found.')
    this.#changed(true)
    return { ok: true }
  }

  close(pause = false, save = true) {
    if (this.#closed) return
    this.#closed = true
    clearTimeout(this.#flush)
    clearTimeout(this.#expiry)
    try {
      if (save) this.#save(!pause)
    } finally {
      this.#options.remove()
      this.detach()
      for (const network of this.#networks.values()) network.disconnect()
    }
  }
}
