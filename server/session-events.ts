import type { ServerResponse } from 'node:http'
import type { Member, RosterSplice, State, SyncState } from '../contract.ts'
import { fold } from './irc.ts'
import type { Updates } from './network.ts'
import { check } from './validation.ts'

// One ordered stream per browser. Write the snapshot and subscribe in the
// same turn so no messages fall between loading state and receiving deltas.
function frame(event: string, data: unknown) {
  return event + ' ' + JSON.stringify(data) + '\n'
}

// Retain unchanged members in order. A mode change frequently moves one nick
// across an entire room, so describe both ends of the move instead of sending
// the hundreds of untouched members in between. Offsets refer to the original
// list, which lets the client rebuild it in one pass.
function roster(before: Member[] | undefined, after: Member[]) {
  if (!before) return after
  if (before === after || (!before.length && !after.length)) return
  if (!before.length || !after.length) return after

  const size = before.length
  const positions = new Map(after.map((member, i) => [member.nick, i]))
  const edits: RosterSplice[] = []
  let at = 0
  let start = 0
  let added = 0
  function edit(end: number, next: number) {
    if (end === at && start === next) return
    added += next - start
    edits.push({ at, remove: end - at, size, add: after.slice(start, next) })
  }
  for (let i = 0; i < before.length; i++) {
    const member = before[i]
    const next = positions.get(member.nick)
    if (next === undefined || next < start) continue
    if (member.prefix !== after[next].prefix || member.away !== after[next].away) continue
    edit(i, next)
    at = i + 1
    start = next + 1
  }
  edit(before.length, after.length)
  if (!edits.length) return
  return added + edits.length >= after.length ? after : edits
}

export function syncState(previous: State, state: State): SyncState {
  const previousNetworks = new Map(previous.networks.map((network) => [network.id, network]))
  return {
    ...state,
    networks: state.networks.map((network) => {
      const prior = previousNetworks.get(network.id)
      const members = new Map(prior?.chats.map((chat) => [chat.target, chat.members]))
      return {
        ...network,
        // Runtime metadata is replaced as a unit by the bridge. Omission
        // means unchanged. Explicit null clears aliases after disconnection.
        epic: prior?.epic === network.epic ? undefined : (network.epic ?? null),
        chats: network.chats.map((chat) => ({
          ...chat,
          members: roster(members.get(chat.target), chat.members),
        })),
      }
    }),
  }
}

function write(response: ServerResponse, data: string) {
  if (response.writableLength > 4 * 1024 * 1024) response.destroy()
  else response.write(data)
}

export class SessionEvents implements Updates {
  // Clients without sync support continue to receive complete snapshots.
  readonly #listeners = new Map<ServerResponse, State | undefined>()
  readonly #private = new Map<ServerResponse, { network: string; key: string }>()
  readonly #state: () => State
  #pending?: NodeJS.Timeout

  constructor(state: () => State) {
    this.#state = state
  }

  // Separate, foreground-only subscriptions carry no state, roster,
  // replay or ordinary messages, including to another tab of this session.
  openPrivate(response: ServerResponse, network: string, target: string) {
    check(this.#private.size < 16, 'Too many private views.', 429)
    response.writeHead(200, { 'Content-Type': 'application/octet-stream' })
    this.#private.set(response, { network, key: fold(target, 'ascii') })
    response.on('close', () => this.#private.delete(response))
    response.flushHeaders()
  }

  reset() {
    clearTimeout(this.#pending)
    this.#pending = undefined
    const state = this.#state()
    const snapshot = frame('state', state)
    for (const [response, prior] of this.#listeners) {
      write(response, snapshot)
      if (prior) this.#listeners.set(response, state)
    }
    for (const [response, scope] of this.#private) {
      const network = state.networks.find((item) => item.id === scope.network)
      if (
        network?.chats.some(
          (chat) => chat.history?.sensitive && fold(chat.target, 'ascii') === scope.key,
        )
      )
        continue
      this.#private.delete(response)
      response.end()
    }
  }

  open(response: ServerResponse, sync = false) {
    check(this.#listeners.size < 32, 'Too many open clients.', 429)
    const state = this.#state()
    const snapshot = frame('state', state)
    response.writeHead(200, { 'Content-Type': 'application/octet-stream' })
    this.#listeners.set(response, sync ? state : undefined)
    response.on('close', () => this.#listeners.delete(response))
    response.write(snapshot)
  }

  #broadcast(data: string) {
    for (const response of this.#listeners.keys()) write(response, data)
  }

  changed = () => {
    if (this.#pending || !this.#listeners.size) return
    this.#pending = setTimeout(() => {
      this.#pending = undefined
      if (!this.#listeners.size) return
      let state: State
      try {
        state = this.#state()
      } catch {
        // A failed snapshot read must not crash IRC or leave clients
        // applying subsequent deltas to a stale snapshot. Reauthenticate
        // and start with full state when storage is available again.
        this.stop()
        return
      }
      const frames = new Map<State | undefined, string>()
      for (const [response, previous] of this.#listeners) {
        let data = frames.get(previous)
        if (!data) {
          data = previous ? frame('sync', syncState(previous, state)) : frame('state', state)
          frames.set(previous, data)
        }
        write(response, data)
        if (previous && !response.destroyed) this.#listeners.set(response, state)
      }
    }, 150)
  }

  message: Updates['message'] = (message) => {
    if (message.ephemeral) {
      for (const [response, scope] of this.#private) {
        if (scope.network === message.networkId && scope.key === fold(message.target, 'ascii'))
          write(response, frame('message', message))
      }
      return
    }
    if (this.#listeners.size) this.#broadcast(frame('message', message))
  }

  counts: Updates['counts'] = (counts) => {
    if (this.#listeners.size) this.#broadcast(frame('counts', counts))
  }

  stop() {
    clearTimeout(this.#pending)
    this.#pending = undefined
    for (const response of this.#listeners.keys()) response.end()
    this.#listeners.clear()
    for (const response of this.#private.keys()) response.end()
    this.#private.clear()
  }
}
