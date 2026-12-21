import type { ServerResponse } from 'node:http'
import type { State } from '../contract.ts'
import type { Updates } from './network.ts'
import { check } from './validation.ts'

// One ordered stream per browser. Write the snapshot and subscribe in the
// same turn so no messages fall between loading state and receiving deltas.
function frame(event: string, data: unknown) {
  return event + ' ' + JSON.stringify(data) + '\n'
}

export class SessionEvents implements Updates {
  readonly #listeners = new Set<ServerResponse>()
  readonly #state: () => State
  #pending?: NodeJS.Timeout

  constructor(state: () => State) {
    this.#state = state
  }

  open(response: ServerResponse) {
    check(this.#listeners.size < 32, 'Too many open clients.', 429)
    const snapshot = frame('state', this.#state())
    response.writeHead(200, { 'Content-Type': 'application/octet-stream' })
    this.#listeners.add(response)
    response.on('close', () => this.#listeners.delete(response))
    response.write(snapshot)
  }

  #broadcast(data: string) {
    for (const response of this.#listeners) {
      if (response.writableLength > 4 * 1024 * 1024) response.destroy()
      else response.write(data)
    }
  }

  changed = () => {
    if (this.#pending || !this.#listeners.size) return
    this.#pending = setTimeout(() => {
      this.#pending = undefined
      if (this.#listeners.size) this.#broadcast(frame('state', this.#state()))
    }, 150)
  }

  message: Updates['message'] = (message) => {
    if (this.#listeners.size) this.#broadcast(frame('message', message))
  }

  counts: Updates['counts'] = (counts) => {
    if (this.#listeners.size) this.#broadcast(frame('counts', counts))
  }

  stop() {
    clearTimeout(this.#pending)
    for (const response of this.#listeners) response.end()
    this.#listeners.clear()
  }
}
