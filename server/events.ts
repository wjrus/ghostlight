import type { ServerResponse } from 'node:http'
import type { State } from '../contract.ts'
import type { Auth } from './auth.ts'
import type { Updates } from './network.ts'
import { check } from './validation.ts'

function encode(event: string, data: unknown): string {
  return `event: ${event}\ndata: ${JSON.stringify(data)}\n\n`
}

// Downstream only. Each browser reads the same server-owned state. A slow or
// disconnected client catches up via SQLite when reopening the event stream.
export class Events implements Updates {
  readonly #listeners = new Map<ServerResponse, string>()
  readonly #auth: Auth
  readonly #state: () => State
  readonly #heartbeat: NodeJS.Timeout
  #pending?: NodeJS.Timeout

  constructor(auth: Auth, state: () => State) {
    this.#auth = auth
    this.#state = state
    this.#heartbeat = setInterval(() => this.#broadcast(': keepalive\n\n'), 15_000).unref()
  }

  open(response: ServerResponse, session: string) {
    check(this.#listeners.size < 32, 'Too many open clients.', 429)
    const snapshot = encode('state', this.#state())
    response.writeHead(200, {
      'Content-Type': 'text/event-stream; charset=utf-8',
      'Cache-Control': 'no-cache, no-store, no-transform',
      'X-Accel-Buffering': 'no',
    })
    this.#listeners.set(response, session)
    response.on('close', () => this.#listeners.delete(response))
    response.write(snapshot)
  }

  expire(rotated?: string) {
    for (const [response, session] of this.#listeners) {
      if (!this.#auth.active(session)) {
        this.#listeners.delete(response)
        // A password change also refreshes the initiating browser's cookie.
        // Drop its old stream and let it reconnect with the new session.
        response.end(session === rotated ? '' : encode('logout', {}))
      }
    }
  }

  #broadcast(data: string) {
    this.expire()
    for (const response of this.#listeners.keys()) {
      if (response.writableLength > 4 * 1024 * 1024) response.destroy()
      else response.write(data)
    }
  }

  changed = () => {
    if (this.#pending || !this.#listeners.size) return
    this.#pending = setTimeout(() => {
      this.#pending = undefined
      if (this.#listeners.size) this.#broadcast(encode('state', this.#state()))
    }, 150)
  }

  message: Updates['message'] = (message) => {
    if (this.#listeners.size) this.#broadcast(encode('message', message))
  }

  counts: Updates['counts'] = (counts) => {
    if (this.#listeners.size) this.#broadcast(encode('counts', counts))
  }

  uploadExpired(name: string) {
    if (this.#listeners.size) this.#broadcast(encode('upload-expired', { name }))
  }

  stop() {
    clearInterval(this.#heartbeat)
    clearTimeout(this.#pending)
    for (const response of this.#listeners.keys()) response.end()
    this.#listeners.clear()
  }
}
