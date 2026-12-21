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

// The HTTP service owns browser authentication. Closing a browser or
// replacing web only detaches its subscription from the IRC process.
export class Events {
  readonly #listeners = new Map<ServerResponse, string>()
  readonly #auth: Auth
  readonly #heartbeat: NodeJS.Timeout

  constructor(auth: Auth) {
    this.#auth = auth
    this.#heartbeat = setInterval(() => this.#broadcast(': keepalive\n\n'), 15_000).unref()
  }

  open(response: ServerResponse, session: string, upstream: IncomingMessage) {
    response.writeHead(200, {
      'Content-Type': 'text/event-stream; charset=utf-8',
      'Cache-Control': 'no-cache, no-store, no-transform',
      'X-Accel-Buffering': 'no',
    })
    this.#listeners.set(response, session)
    response.on('close', () => {
      this.#listeners.delete(response)
      upstream.destroy()
    })
    const end = () => {
      this.#listeners.delete(response)
      if (!response.writableEnded) response.end()
    }
    upstream.on('error', end)
    upstream.on('close', end)
    // A private stream carries exactly one name and JSON value per line.
    // Only interleave local events at frame boundaries.
    sessionFrames(
      upstream,
      64 * 1024 * 1024,
      (name, data) => {
        if (!this.#listeners.has(response)) return
        if (!this.#auth.active(session)) return this.expire()
        this.#write(response, 'event: ' + name + '\ndata: ' + data + '\n\n')
      },
      end,
    )
  }

  expire(rotated?: string) {
    for (const [response, session] of this.#listeners) {
      let active = false
      try {
        active = this.#auth.active(session)
      } catch {
        this.#listeners.delete(response)
        response.end()
        continue
      }
      if (!active) {
        this.#listeners.delete(response)
        // A password change also refreshes the initiating browser's cookie.
        // Drop its old stream and let it reconnect with the new session.
        response.end(session === rotated ? '' : 'event: logout\ndata: {}\n\n')
      }
    }
  }

  #write(response: ServerResponse, data: string) {
    if (response.writableLength > 4 * 1024 * 1024) response.destroy()
    else response.write(data)
  }

  #broadcast(data: string) {
    this.expire()
    for (const response of this.#listeners.keys()) this.#write(response, data)
  }

  readingChanged() {
    this.#broadcast('event: reading\ndata: {}\n\n')
  }
  uploadExpired(name: string) {
    this.#broadcast('event: upload-expired\ndata: ' + JSON.stringify({ name }) + '\n\n')
  }

  stop() {
    clearInterval(this.#heartbeat)
    for (const response of this.#listeners.keys()) response.end()
    this.#listeners.clear()
  }
}
