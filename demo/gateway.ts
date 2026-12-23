import { randomBytes } from 'node:crypto'
import { once } from 'node:events'
import { readFileSync } from 'node:fs'
import type { IncomingMessage, ServerResponse } from 'node:http'
import { isIP } from 'node:net'
import { connect } from 'node:tls'
import { Bridge } from '../server/bridge.ts'
import { createSite } from '../server/http-site.ts'
import { IrcState, plainText } from '../server/irc.ts'
import { bodyOf, json } from '../server/json.ts'
import { publicOrigin } from '../server/origin.ts'
import type { Dial } from '../server/transport.ts'
import { check, HttpError, string } from '../server/validation.ts'

const host = 'irc.stage.test'
const port = 6697
const channel = '#stage'
const grace = 30_000
const maxGuests = 16

function address(text: unknown) {
  check(
    typeof text === 'string' && !text.includes('%') && isIP(text),
    'Invalid client address.',
    403,
  )
  if (isIP(text) === 4) return text
  const canonical = new URL('http://[' + text + ']').hostname.slice(1, -1)
  const mapped = /^::ffff:([a-f0-9]+):([a-f0-9]+)$/.exec(canonical)
  if (!mapped) return canonical
  return mapped
    .slice(1)
    .flatMap((x) => [parseInt(x, 16) >> 8, parseInt(x, 16) & 255])
    .join('.')
}

// Forwarding is opt-in. Only an exact, operator-configured proxy may set the
// single client address. Never accept a chain or take an IP from a JSON body.
export function clientAddress(
  request: {
    socket: Pick<IncomingMessage['socket'], 'remoteAddress'>
    headers: IncomingMessage['headers']
  },
  proxy?: string,
) {
  const peer = address(request.socket.remoteAddress)
  if (!proxy) return peer
  check(peer === address(proxy), 'Unexpected proxy.', 403)
  return address(request.headers['x-real-ip'])
}

export function registration(ip: string, password: string, secure: boolean) {
  check(/^[a-f0-9]{64}$/.test(password), 'Invalid stage configuration.', 503)
  const value = address(ip)
  // IRC treats a leading colon as the start of a trailing parameter.
  const literal = value.startsWith(':') ? '0' + value : value
  return (
    'WEBIRC ' +
    password +
    ' ghostlight ' +
    literal +
    ' ' +
    literal +
    (secure ? ' :secure' : '') +
    '\r\n'
  )
}

// The only private destination is fixed in this separate executable. The
// owner's public-address dialer and EPIC5 never see the gateway credential.
function stageDial(ip: string, secure: boolean): Dial {
  return async (destination, signal) => {
    check(
      destination.host === host && destination.port === port && destination.tls,
      'Invalid stage destination.',
    )
    const line = registration(ip, readFileSync('/run/stage/webirc', 'utf8').trim(), secure)
    const endpoint = { host, port, signal }
    const socket = connect({
      ...endpoint,
      servername: host,
      ca: readFileSync('/run/stage/cert.pem'),
      minVersion: 'TLSv1.2',
    })
    try {
      await once(socket, 'secureConnect', { signal: AbortSignal.timeout(8000) })
      socket.write(line)
      return socket
    } catch (error) {
      socket.destroy()
      throw error
    }
  }
}

type Line = { id: number; nick: string; text: string; at: number; action: boolean }
class Guest {
  readonly ip: string
  readonly #remove: () => void
  readonly #irc = new IrcState('Ghost' + randomBytes(4).toString('hex'))
  readonly #bridge: Bridge
  readonly #streams = new Set<ServerResponse>()
  readonly #messages: Line[] = []
  #id = 0
  #online = false
  #closed = false
  #timer?: NodeJS.Timeout
  #sent: number[] = []

  constructor(ip: string, secure: boolean, remove: () => void) {
    this.ip = ip
    this.#remove = remove
    this.#bridge = new Bridge(
      {
        name: 'Stage',
        host,
        port,
        tls: true,
        nick: this.#irc.nick,
        username: 'guest',
        realname: 'Ghostlight guest',
        channels: [channel],
        autoConnect: false,
        saslUsername: '',
      },
      {
        scripts: () => [],
        incoming: (line) => {
          const change = this.#irc.receive(line)
          if (change.welcome) this.#bridge.channel('JOIN', channel)
          if (change.joined === channel) {
            this.#online = true
            this.#schedule()
          }
          if (change.kicked || change.parted) this.close()
          if (change.changed) this.#publish()
          return !!change.welcome
        },
        outgoing: (line) => !!this.#irc.sent(line).quit,
        display: (event) => {
          const row = this.#irc.display(event)
          if (!row || row.target !== channel || (row.kind !== 'message' && row.kind !== 'action'))
            return
          this.#messages.push({
            id: ++this.#id,
            nick: row.nick,
            text: plainText(row.text),
            at: Date.now(),
            action: row.kind === 'action',
          })
          if (this.#messages.length > 100) this.#messages.shift()
          this.#publish()
        },
        closed: () => this.close(),
      },
      { dial: stageDial(ip, secure), guestId: randomBytes(16).toString('hex') },
    )
    this.#schedule()
    void this.#bridge.connect()
  }

  #schedule() {
    clearTimeout(this.#timer)
    if (!this.#closed && (!this.#online || !this.#streams.size))
      this.#timer = setTimeout(() => this.close(), grace).unref()
  }

  #write(response: ServerResponse, frame: string) {
    if (response.writableLength > 128 * 1024) response.destroy()
    else response.write(frame)
  }
  #publish() {
    if (!this.#streams.size) return
    const frame =
      'event: state\ndata: ' +
      JSON.stringify({
        nick: this.#irc.nick,
        online: this.#online,
        members: this.#irc.members(channel).map((m) => m.nick),
        messages: this.#messages,
      }) +
      '\n\n'
    for (const stream of this.#streams) this.#write(stream, frame)
  }

  subscribe(response: ServerResponse) {
    check(this.#streams.size < 5, 'Too many tabs for this guest.', 429)
    response.writeHead(200, { 'Content-Type': 'text/event-stream', 'X-Accel-Buffering': 'no' })
    this.#streams.add(response)
    this.#schedule()
    const heartbeat = setInterval(() => this.#write(response, ': ping\n\n'), 10_000).unref()
    response.once('close', () => {
      clearInterval(heartbeat)
      this.#streams.delete(response)
      this.#schedule()
    })
    this.#publish()
  }

  input(value: unknown) {
    check(this.#online, 'Wait until you have joined the channel.', 409)
    const text = string(value, 'message', 400).trim()
    check(text && Buffer.byteLength(text) <= 400, 'Enter up to 400 bytes.')
    check(!text.startsWith('/') || text.startsWith('/me '), 'Stage supports messages and /me only.')
    const now = Date.now()
    this.#sent = this.#sent.filter((at) => now - at < 5000)
    check(this.#sent.length < 5, 'Please slow down.', 429)
    this.#sent.push(now)
    this.#bridge.command({ type: 'input', target: channel, text })
  }

  close() {
    if (this.#closed) return
    this.#closed = true
    this.#remove()
    clearTimeout(this.#timer)
    this.#bridge.stop()
    for (const stream of this.#streams) stream.end()
    this.#streams.clear()
    this.#messages.length = 0
  }
}

export function createStage(origin: string, publicDir: string, proxy?: string) {
  const secure = publicOrigin(origin).protocol === 'https:'
  if (proxy) address(proxy)
  check(!secure || proxy, 'An HTTPS stage requires an explicit trusted proxy.')
  const guests = new Map<string, Guest>()
  const starts: number[] = []
  const cookieName = secure ? '__Host-ghostlight-stage' : 'ghostlight-stage'
  const cookie = new RegExp('(?:^|; *)' + cookieName + '=([a-f0-9]{64})(?:;|$)')
  const flags = '; Path=/; HttpOnly; SameSite=Strict' + (secure ? '; Secure' : '')
  const site = createSite(
    { origin, publicDir },
    () => {},
    async (req, res, url) => {
      const post = req.method === 'POST'
      check(post || req.method === 'GET', 'Unsupported request.', 405)
      const body = post ? await bodyOf(req, 2048) : {}
      check(!site.closing && !res.destroyed, 'Request ended.', 503)
      const ip = clientAddress(req, proxy)
      const key = cookie.exec(req.headers.cookie ?? '')?.[1]
      let guest = key ? guests.get(key) : undefined
      if (guest && guest.ip !== ip) {
        guest.close()
        guest = undefined
      }
      if (!post && url.pathname === '/api/session') return json(res, { active: !!guest })
      if (post && url.pathname === '/api/join') {
        if (!guest) {
          const now = Date.now()
          while (starts.length && now - starts[0] > 60000) starts.shift()
          check(
            guests.size < maxGuests && starts.length < 24,
            'The stage is full. Try again shortly.',
            429,
          )
          starts.push(now)
          const token = randomBytes(32).toString('hex')
          guest = new Guest(ip, secure, () => guests.delete(token))
          guests.set(token, guest)
          res.setHeader('Set-Cookie', cookieName + '=' + token + flags)
        }
        return json(res, { ok: true })
      }
      if (post && url.pathname === '/api/leave') {
        guest?.close()
        res.setHeader('Set-Cookie', cookieName + '=; Max-Age=0' + flags)
        return json(res, { ok: true })
      }
      check(guest, 'Join the stage to continue.', 401)
      if (!post && url.pathname === '/api/events') return guest.subscribe(res)
      if (post && url.pathname === '/api/input') {
        guest.input(body.text)
        return json(res, { ok: true })
      }
      throw new HttpError(404, 'Not found.')
    },
  )
  return {
    server: site.server,
    close: async () => {
      for (const guest of guests.values()) guest.close()
      await site.close()
    },
  }
}

if (import.meta.main) {
  const stage = createStage(
    process.env.ORIGIN ?? 'http://127.0.0.1:8788',
    'public',
    process.env.TRUSTED_PROXY,
  )
  stage.server.listen(8080, '0.0.0.0')
  process.once('SIGTERM', () => void stage.close())
  process.once('SIGINT', () => void stage.close())
}
