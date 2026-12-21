import { validNick, type Network } from '../../contract.ts'
import { fold } from './chat.ts'

export const delays = [0, 5, 10, 15, 30, 60]
export interface Choices {
  nicks: string[]
  recover: boolean
  minutes: number
}
export const defaults: Choices = { nicks: [], recover: false, minutes: 0 }
export function nickList(raw: string) {
  return raw.split(/[\s,]+/).filter(Boolean)
}
export function issue(options: Choices) {
  const { nicks, recover, minutes } = options
  if (
    !Array.isArray(nicks) ||
    nicks.length > 5 ||
    nicks.some((name) => typeof name !== 'string' || !validNick(name))
  )
    return 'Choose up to five valid IRC nicknames.'
  if (new Set(nicks.map(fold)).size !== nicks.length) return 'Remove duplicate nicknames.'
  if (typeof recover !== 'boolean' || (recover && !nicks.length))
    return 'Add a preferred nickname first.'
  if (!delays.includes(minutes)) return 'Choose an idle delay.'
  return ''
}

export function localAway(network: Network) {
  const key = fold(network.currentNick)
  for (const room of network.chats) {
    if (!room.joined) continue
    const me = room.members.find((item) => fold(item.nick) === key)
    if (me) return me.away
  }
  return undefined
}

type AwayStep = 'requested' | 'away' | 'returned' | 'paused'
export interface Progress {
  connection: number
  nick: string
  attempts: number
  nextAttempt: number
  lastIdle: number
  changed: number
  away?: AwayStep
  nickError?: boolean
}
export function begin(network: Network): Progress {
  return {
    connection: network.connectedAt ?? 0,
    nick: network.currentNick,
    attempts: 0,
    nextAttempt: 0,
    lastIdle: 0,
    changed: 0,
  }
}

export interface Action {
  kind: 'nick' | 'away'
  text: string
}
const minute = 60000

// Changing a nickname or clearing away requires the server's confirmation.
// Attempts are persisted before submission. A retry after an uncertain
// result could run a command twice or override a manual decision.
export function advance(
  network: Network,
  options: Choices,
  state: Progress,
  lastActive: number,
  now: number,
): Action | undefined {
  const connection = network.connectedAt
  if (
    !connection ||
    network.status !== 'online' ||
    connection !== state.connection ||
    issue(options)
  )
    return
  if (options.minutes && state.away !== 'paused') {
    const observed = localAway(network)
    if ((state.away === 'requested' || state.away === 'returned') && now - state.changed > minute)
      state.away = 'paused'
    if (state.away === 'requested' && observed === true) {
      state.away = 'away'
      state.changed = now
    }
    if (state.away === 'returned' && observed === false) state.away = undefined
    // Other tabs may have the persisted state before the roster event.
    if (state.away === 'away' && observed === false && now - state.changed > minute)
      state.away = 'paused'
    if (observed === true && state.away === 'away' && lastActive > state.lastIdle) {
      state.away = 'returned'
      state.changed = now
      return { kind: 'away', text: '//away' }
    }
    if (
      !state.away &&
      observed === false &&
      lastActive > state.lastIdle &&
      now - Math.max(lastActive, connection) >= options.minutes * minute
    ) {
      state.away = 'requested'
      state.lastIdle = lastActive
      state.changed = now
      return { kind: 'away', text: '//away Away from keyboard' }
    }
  }
  const { nicks } = options
  if (!options.recover || state.nickError || state.attempts >= nicks.length) return
  // One pass per connection. A successful request or an unrelated NICK
  // stops recovery. Never displace an already higher-ranked selection.
  const current = fold(network.currentNick)
  if (
    current !== fold(state.nick) ||
    nicks.slice(0, state.attempts + 1).some((name) => fold(name) === current)
  ) {
    state.attempts = nicks.length
    return
  }
  if (now < Math.max(state.nextAttempt, connection + 15000)) return
  const name = nicks[state.attempts]
  if (!name || !validNick(name)) return
  state.attempts++
  state.nextAttempt = now + minute
  return { kind: 'nick', text: '//nick ' + name }
}

export function storedProgress(network: Network, raw: unknown): Progress {
  if (raw && typeof raw === 'object') {
    const item = raw as Progress
    if (
      item.connection === network.connectedAt &&
      typeof item.nick === 'string' &&
      validNick(item.nick) &&
      (item.away === undefined ||
        ['requested', 'away', 'returned', 'paused'].includes(item.away)) &&
      [item.attempts, item.nextAttempt, item.lastIdle, item.changed].every(
        (n) => Number.isSafeInteger(n) && n >= 0,
      )
    )
      return item
  }
  return begin(network)
}
