import { createHmac, randomBytes } from 'node:crypto'
import type { IncomingMessage, ServerResponse } from 'node:http'
import type { Readable } from 'node:stream'
import type { Auth } from './auth.ts'

// Snapshots can span many socket reads. Retain slices until the newline
// and join once, so each frame takes linear time and space to assemble.
export function sessionFrames(
  stream: Readable,
  limit: number,
  consume: (name: string, data: string) => void,
  fail: () => void,
) {
  const parts: Buffer[] = []
  let size = 0
  function read(chunk: Buffer) {
    try {
      let start = 0
      while (start < chunk.length) {
        const end = chunk.indexOf(10, start)
        const part = chunk.subarray(start, end === -1 ? chunk.length : end)
        size += part.length
        if (size > limit) throw new Error('Session frame too large')
        parts.push(part)
        if (end === -1) return
        const line = parts.length === 1 ? part : Buffer.concat(parts, size)
        parts.length = 0
        size = 0
        start = end + 1
        const bare = line.at(-1) === 13 ? line.subarray(0, -1) : line
        if (!bare.length) continue
        // A raw carriage return could inject a second browser event.
        if (bare.includes(0) || bare.includes(13)) throw new Error('Invalid session frame')
        const split = bare.indexOf(32)
        const name = bare.toString('utf8', 0, split)
        if (!['state', 'message', 'counts', 'sync'].includes(name))
          throw new Error('Invalid session event')
        consume(name, bare.toString('utf8', split + 1))
      }
    } catch {
      stream.off('data', read)
      fail()
    }
  }
  stream.on('data', read)
}

interface Feed {
  session: string
  upstream: IncomingMessage
  response?: ServerResponse
  identifier?: string
  sequence: number
  replay: Array<{ data: string; size: number; expires: number }>
  bytes: number
  timeout?: NodeJS.Timeout
}

// Replay only short interruptions. The authoritative fallback is always a
// fresh state and history fetch. Never try to apply a partial roster edit.
const maxEvents = 512
const maxBytes = 512 * 1024
const maxDetached = 4
const gracePeriod = 30_000

function trim(feed: Feed) {
  const now = Date.now()
  while (
    feed.replay.length &&
    (feed.bytes > maxBytes || feed.replay.length > maxEvents || feed.replay[0].expires <= now)
  )
    feed.bytes -= feed.replay.shift()!.size
}

function optedIn(params: URLSearchParams) {
  return params.get('sync') === '1' && params.has('cursor')
}

// One feed per browser connection. A disconnected browser can reattach to
// its own feed while the web process is alive. Nothing is written to disk.
export class Events {
  readonly #feeds = new Set<Feed>()
  readonly #auth: Auth
  readonly #heartbeat: NodeJS.Timeout
  readonly #secret = randomBytes(32)
  #resumed = 0
  #resets = 0

  constructor(auth: Auth) {
    this.#auth = auth
    this.#heartbeat = setInterval(() => {
      this.expire()
      for (const feed of this.#feeds) {
        trim(feed)
        if (feed.response)
          this.#write(
            feed.response,
            feed.identifier ? 'event: pulse\ndata: {}\n\n' : ': keepalive\n\n',
          )
      }
    }, 15_000).unref()
  }

  // A same-session rendezvous name for SharedWorker, never a credential.
  // Rotates on web restart, password change and every new session.
  key(session: string) {
    return createHmac('sha256', this.#secret).update(session).digest('hex')
  }

  stats() {
    let streams = 0
    let replayBytes = 0
    for (const feed of this.#feeds) {
      if (feed.response) streams++
      replayBytes += feed.bytes
    }
    return {
      streams,
      detached: this.#feeds.size - streams,
      replayBytes,
      resumed: this.#resumed,
      resets: this.#resets,
    }
  }

  resume(response: ServerResponse, session: string, params: URLSearchParams) {
    if (!optedIn(params)) return false
    const cursor = response.req.headers['last-event-id'] ?? params.get('cursor')
    if (typeof cursor !== 'string' || cursor === 'new') return false
    const match = /^([a-f0-9]{32})\.([1-9]\d{0,14})$/.exec(cursor)
    const feed =
      match &&
      [...this.#feeds].find((item) => item.identifier === match[1] && item.session === session)
    const sequence = Number(match?.[2])
    if (feed) trim(feed)
    if (!feed || sequence > feed.sequence || sequence < feed.sequence - feed.replay.length) {
      this.#resets++
      return false
    }
    // No awaits between ownership transfer, replay and live forwarding.
    // A broken link may still look connected at the reverse proxy.
    this.#attach(feed, response, true)
    for (const { data } of feed.replay.slice(feed.replay.length - (feed.sequence - sequence)))
      this.#write(response, data)
    this.#resumed++
    return true
  }

  open(
    response: ServerResponse,
    session: string,
    upstream: IncomingMessage,
    params = new URLSearchParams(),
  ) {
    const feed: Feed = {
      session,
      upstream,
      identifier: optedIn(params) ? randomBytes(16).toString('hex') : undefined,
      sequence: 0,
      replay: [],
      bytes: 0,
    }
    this.#feeds.add(feed)
    this.#attach(feed, response, false)
    const end = () => this.#drop(feed)
    upstream.on('error', end)
    upstream.on('close', end)
    // A private stream carries exactly one name and JSON value per line.
    // Only interleave local events at frame boundaries.
    sessionFrames(
      upstream,
      64 * 1024 * 1024,
      (name, data) => {
        if (!this.#feeds.has(feed)) return
        if (!this.#auth.active(session)) return this.expire()
        this.#publish(feed, name, data)
      },
      end,
    )
  }

  #attach(feed: Feed, response: ServerResponse, resumed: boolean) {
    clearTimeout(feed.timeout)
    const previous = feed.response
    feed.response = response
    previous?.end()
    response.writeHead(200, {
      'Content-Type': 'text/event-stream; charset=utf-8',
      'Cache-Control': 'no-cache, no-store, no-transform',
      'X-Accel-Buffering': 'no',
    })
    response.on('close', () => {
      if (feed.response !== response || !this.#feeds.has(feed)) return
      feed.response = undefined
      if (!feed.identifier || !feed.sequence) return this.#drop(feed)
      const detached = [...this.#feeds].filter((item) => !item.response)
      if (detached.length > maxDetached) this.#drop(detached.find((item) => item !== feed)!)
      feed.timeout = setTimeout(() => this.#drop(feed), gracePeriod).unref()
    })
    if (feed.identifier) {
      const metadata = { key: this.key(feed.session), resumed }
      this.#write(response, 'event: stream\ndata: ' + JSON.stringify(metadata) + '\n\n')
    }
  }

  #drop(feed: Feed, logout = false) {
    if (!this.#feeds.delete(feed)) return
    clearTimeout(feed.timeout)
    feed.upstream.destroy()
    feed.replay.length = 0
    if (feed.response && !feed.response.writableEnded)
      feed.response.end(logout ? 'event: logout\ndata: {}\n\n' : '')
  }

  expire(rotated?: string) {
    for (const feed of this.#feeds) {
      try {
        // A password change refreshes the initiating browser's cookie.
        // Drop its old feed and let it reconnect with the new session.
        if (!this.#auth.active(feed.session)) this.#drop(feed, feed.session !== rotated)
      } catch {
        this.#drop(feed)
      }
    }
  }

  #write(response: ServerResponse, data: string) {
    if (response.writableLength > 4 * 1024 * 1024) response.destroy()
    else if (!response.destroyed && !response.writableEnded) response.write(data)
  }

  #publish(feed: Feed, name: string, payload: string) {
    let data = 'event: ' + name + '\ndata: ' + payload + '\n\n'
    if (feed.identifier && (feed.sequence || name === 'state')) {
      data = 'id: ' + feed.identifier + '.' + ++feed.sequence + '\n' + data
      if (name !== 'state') {
        const size = Buffer.byteLength(data)
        feed.replay.push({ data, size, expires: Date.now() + gracePeriod })
        feed.bytes += size
        trim(feed)
      }
    }
    if (feed.response) this.#write(feed.response, data)
  }

  #broadcast(name: string, data: string) {
    this.expire()
    for (const feed of this.#feeds) this.#publish(feed, name, data)
  }

  watchesChanged() {
    this.#broadcast('watches', '{}')
  }

  readingChanged() {
    this.#broadcast('reading', '{}')
  }
  uploadExpired(name: string) {
    this.#broadcast('upload-expired', JSON.stringify({ name }))
  }

  stop() {
    clearInterval(this.#heartbeat)
    for (const feed of this.#feeds) this.#drop(feed)
  }
}
