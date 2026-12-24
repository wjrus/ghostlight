import type { Message } from '../contract.ts'
import { fold } from './irc.ts'
import type { Updates } from './network.ts'
import type { Store } from './store.ts'

type Entry = Omit<Message, 'id' | 'networkId' | 'time'>

interface Pending {
  entry: Entry
  time: number
  onlyOpen: boolean
  bytes: number
}

// The EPIC5 socket reader must not treat a local disk failure as a protocol
// failure. Keep a bounded, in-memory prefix of already redacted output, never
// commands. Publish IDs only after SQLite commits. If the buffer fills, append
// one visible gap after the prefix, then resume normal delivery.
export class PendingHistory {
  readonly #store: Store
  readonly #id: string
  readonly #updates: Updates
  readonly #saveProfile: () => void
  #pending: Pending[] = []
  readonly #opens = new Set<string>()
  #profileDirty = false
  #bytes = 0
  #dropped = 0
  #timer?: NodeJS.Timeout
  #delay = 1000

  constructor(store: Store, id: string, updates: Updates, saveProfile: () => void) {
    this.#store = store
    this.#id = id
    this.#updates = updates
    this.#saveProfile = saveProfile
  }

  get paused() {
    return this.#timer !== undefined
  }

  #retry() {
    if (this.paused) return
    this.#timer = setTimeout(() => this.#drain(), this.#delay).unref()
    if (this.#delay === 1000) this.#updates.changed()
    this.#delay = Math.min(15_000, this.#delay * 2)
  }

  // IRC-confirmed nick and membership changes take effect even if the disk
  // is full. Always retry the latest complete profile, never an older copy.
  profileChanged() {
    this.#profileDirty = true
    if (this.paused) return
    try {
      this.#saveProfile()
      this.#profileDirty = false
    } catch {
      this.#retry()
    }
  }

  // Explicit UI saves are synchronous. A successful one also includes any
  // pending IRC changes and supersedes the scheduled write.
  profileSaved() {
    this.#profileDirty = false
  }

  open(target: string) {
    if (!this.paused) {
      try {
        this.#store.openChat(this.#id, target)
        return
      } catch {
        this.#retry()
      }
    }
    if (this.#opens.size < 256) this.#opens.add(target)
  }

  closed(target: string) {
    this.#opens.delete(target)
  }

  // Both the retry timer and a graceful shutdown drain this queue. Match
  // SQLite's boundaries using the original arrival time. A single-message
  // deletion never matches a buffered line because it has no ID yet.
  erase(target: string, from: number, before: number) {
    if (!this.#pending.length) return 0
    const key = fold(target, 'ascii')
    const count = this.#pending.length
    this.#pending = this.#pending.filter(({ entry, time, bytes }) => {
      if (fold(entry.target, 'ascii') !== key) return true
      if (time < from || time >= before) return true
      this.#bytes -= bytes
      return false
    })
    return count - this.#pending.length
  }

  record(entry: Entry, onlyOpen = false) {
    const time = Date.now()
    // Check before the retry buffer. A line received while sensitive
    // must never be committed after a policy change or disk recovery.
    if (this.#store.historyPolicy.get(this.#id, entry.target)?.sensitive) {
      this.#updates.message(this.#store.append({ ...entry, networkId: this.#id }, time).message)
      return
    }
    if (!this.paused && this.#append(entry, time, onlyOpen)) return
    const bytes =
      Buffer.byteLength(entry.text) +
      Buffer.byteLength(entry.nick) +
      Buffer.byteLength(entry.target)
    if (this.#dropped || this.#pending.length >= 512 || this.#bytes + bytes > 512 * 1024) {
      this.#dropped++
    } else {
      this.#bytes += bytes
      this.#pending.push({ entry, time, onlyOpen, bytes })
    }
    this.#retry()
  }

  #append(entry: Entry, time: number, onlyOpen: boolean) {
    let result: ReturnType<Store['append']>
    try {
      if (onlyOpen && !this.#store.isOpen(this.#id, entry.target)) return true
      result = this.#store.append({ ...entry, networkId: this.#id }, time)
    } catch {
      return false
    }

    // A failed counter read after a committed write must not replay it.
    this.#updates.message(result.message)
    if (result.message.ephemeral) return true
    if (!result.changed) {
      try {
        this.#updates.counts(this.#store.counts(this.#id, result.message.target))
        return true
      } catch {
        // The next full state refresh will include the committed counters.
      }
    }
    this.#updates.changed()
    return true
  }

  #drain(limit = 32) {
    this.#timer = undefined
    try {
      if (this.#profileDirty) {
        this.#saveProfile()
        this.#profileDirty = false
      }
      for (const target of this.#opens) {
        this.#store.openChat(this.#id, target)
        this.#opens.delete(target)
      }
    } catch {
      return this.#retry()
    }

    // Yield to IRC between batches even if the whole buffer can be written.
    for (let i = 0; i < limit && this.#pending.length; i++) {
      const { entry, time, onlyOpen, bytes } = this.#pending[0]
      if (!this.#append(entry, time, onlyOpen)) return this.#retry()
      this.#bytes -= bytes
      this.#pending.shift()
    }
    if (this.#pending.length) {
      this.#timer = setTimeout(() => this.#drain(), 0).unref()
      return
    }
    if (this.#dropped) {
      const marker: Entry = {
        target: '*',
        kind: 'error',
        nick: '',
        self: false,
        highlight: false,
        text: `History gap. Unable to save ${this.#dropped} ${this.#dropped === 1 ? 'line' : 'lines'} while storage was unavailable.`,
      }
      if (!this.#append(marker, Date.now(), false)) return this.#retry()
      this.#dropped = 0
    }
    this.#delay = 1000
    this.#updates.changed()
  }

  stop(flush: boolean) {
    // If storage recovered while waiting for the next retry, make one
    // final attempt on graceful shutdown. Never recreate a removed network.
    if (flush && this.paused) {
      clearTimeout(this.#timer)
      this.#drain(this.#pending.length)
    }
    clearTimeout(this.#timer)
    this.#timer = undefined
  }
}
