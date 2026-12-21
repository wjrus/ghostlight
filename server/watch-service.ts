import type { IncomingMessage } from 'node:http'
import type { State } from '../contract.ts'
import { applySync } from '../roster.ts'
import type { Database } from './database.ts'
import { sessionFrames } from './events.ts'
import type { SessionClient } from './session-client.ts'
import type { Watches } from './watches.ts'

// One private subscription for the owner, independent of visible browser tabs.
// Use an existing authenticated session. Expiring the last session releases
// the stream, and signing back in resumes from durable message cursors.
export class WatchService {
  readonly #database: Database
  readonly #sessions: SessionClient
  readonly #watches: Watches
  readonly #notify: () => void
  readonly #timer: NodeJS.Timeout
  #stream?: IncomingMessage
  #session = ''
  #state?: State
  #pending?: NodeJS.Timeout
  #stopped = false

  constructor(database: Database, sessions: SessionClient, watches: Watches, notify: () => void) {
    this.#database = database
    this.#sessions = sessions
    this.#watches = watches
    this.#notify = notify
    this.#timer = setInterval(() => this.refresh(), 10000).unref()
    this.refresh()
  }

  stop() {
    this.#stopped = true
    clearInterval(this.#timer)
    this.#disconnect()
  }

  #disconnect() {
    this.#session = ''
    this.#state = undefined
    this.#stream?.destroy()
    this.#stream = undefined
    clearTimeout(this.#pending)
    this.#pending = undefined
  }

  refresh() {
    if (this.#stopped) return
    try {
      if (this.#watches.expire()) this.#notify()
      if (!this.#watches.active()) return this.#disconnect()
      if (this.#database.active(this.#session)) return
      this.#disconnect()
      const row = this.#database.sql
        .get`SELECT hash FROM sessions WHERE expires>${Date.now()} ORDER BY expires DESC LIMIT 1`
      if (!row) return
      this.#session = String(row.hash)
      void this.#open(this.#session)
    } catch {
      this.#disconnect()
      console.error('Watch monitoring paused.')
    }
  }

  async #open(session: string) {
    try {
      const stream = await this.#sessions.request('/api/events?sync=1', session)
      if (this.#session !== session || this.#stream || this.#stopped) return stream.destroy()
      this.#stream = stream
      const end = () => {
        if (stream === this.#stream) this.#disconnect()
      }
      stream.on('error', end)
      stream.on('close', end)
      if (stream.statusCode !== 200) return end()
      sessionFrames(
        stream,
        64 * 1024 * 1024,
        (kind, data) => {
          if (this.#stream !== stream) return
          if (kind === 'message') return this.#schedule(250)
          if (kind === 'counts') return
          if (!this.#database.active(session)) return end()
          if (kind === 'state') {
            this.#state = JSON.parse(data)
            this.#schedule(0)
          } else if (kind === 'sync' && this.#state) {
            const previous = this.#state
            this.#state = applySync(previous, JSON.parse(data))
            if (this.#watches.observe(previous, this.#state)) this.#changed()
          }
        },
        end,
      )
    } catch {
      if (this.#session === session && !this.#stream) this.#disconnect()
    }
  }

  #changed() {
    this.#notify()
    if (!this.#watches.active()) this.#disconnect()
  }

  #schedule(delay: number) {
    this.#pending ??= setTimeout(() => {
      this.#pending = undefined
      try {
        if (!this.#state || !this.#database.active(this.#session)) return this.#disconnect()
        const { changed, more } = this.#watches.scan(this.#state.preferences)
        if (changed) this.#changed()
        if (more && this.#state) this.#schedule(10)
      } catch {
        this.#disconnect()
        console.error('Watch matching paused.')
      }
    }, delay).unref()
  }
}
