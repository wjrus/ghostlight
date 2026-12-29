import type { NicknamePreferences } from '../contract.ts'
import { validNick } from '../irc-rules.ts'
import type { IrcChange, IrcState } from './irc.ts'
import { check, object } from './validation.ts'

export function nicknamePreferences(value: unknown): NicknamePreferences {
  const { nicks, recover } = object(value)
  check(
    Array.isArray(nicks) &&
      nicks.length <= 5 &&
      nicks.every((name) => typeof name === 'string' && validNick(name)),
    'Choose up to five valid IRC nicknames.',
  )
  check(
    new Set(nicks.map((name) => name.toLowerCase())).size === nicks.length,
    'Remove duplicate nicknames.',
  )
  check(
    typeof recover === 'boolean' && (!recover || nicks.length),
    'Add a preferred nickname first.',
  )
  return { nicks, recover }
}

// One timer per live connection. A shared channel gives us an early signal
// when a nick is freed. Without one, keep polling at a bounded rate.
export class NicknameRecovery {
  readonly #irc: IrcState
  readonly #request: (nick: string) => void
  #names: string[] = []
  #released?: number
  #timer?: NodeJS.Timeout
  #next = 0
  #round = 0
  #earliest = 0

  constructor(irc: IrcState, request: (nick: string) => void) {
    this.#irc = irc
    this.#request = request
  }

  start(names: string[], delay: number) {
    this.stop()
    this.#names = names
    if (names.length) this.#schedule(delay)
  }

  stop() {
    clearTimeout(this.#timer)
    this.#names = []
    this.#released = undefined
    this.#next = this.#round = 0
  }

  #higher() {
    const current = this.#irc.fold(this.#irc.nick)
    const rank = this.#names.findIndex((name) => this.#irc.fold(name) === current)
    return rank < 0 ? this.#names : this.#names.slice(0, rank)
  }

  #schedule(delay: number) {
    clearTimeout(this.#timer)
    const wait = Math.max(delay, this.#earliest - Date.now())
    this.#timer = setTimeout(() => this.#attempt(), wait).unref()
  }

  #attempt() {
    const choices = this.#higher()
    if (!choices.length) return
    // A QUIT or a settings change can arrive before a pending NICK reply.
    // Never queue a second choice that could undo an earlier success.
    if (this.#irc.nickPending) return this.#schedule(10_000)
    const index = (this.#released ?? this.#next) % choices.length
    this.#released = undefined
    this.#next = (index + 1) % choices.length
    if (!this.#next) this.#round++
    this.#earliest = Date.now() + 10_000
    // Space attempts out, but keep even a full pass within five minutes.
    const interval = Math.max(1, this.#round - 1) * 60_000
    this.#schedule(Math.min(interval, 300_000 / choices.length))
    this.#request(choices[index])
  }

  observe(change: IrcChange) {
    if (!this.#names.length) return
    if (change.self && change.renamed) {
      this.#released = undefined
      if (!change.recovered || !this.#higher().length) this.stop()
      else this.#next = this.#round = 0
      return
    }
    if (change.invalidNick) {
      this.#released = undefined
      const invalid = this.#irc.fold(change.invalidNick)
      this.#names = this.#names.filter((name) => this.#irc.fold(name) !== invalid)
      return
    }
    const released = change.quit ?? change.renamed?.from
    if (!released || change.self) return
    const key = this.#irc.fold(released)
    if (change.renamed && this.#irc.fold(change.renamed.to) === key) return
    const index = this.#higher().findIndex((name) => this.#irc.fold(name) === key)
    if (index < 0) return
    // Several clients can time out together. Prefer the best available name.
    this.#released = Math.min(this.#released ?? index, index)
    this.#schedule(0)
  }
}
