import { validNick, type Network, type NicknamePreferences } from '../../contract.ts'
import { fold } from './chat.ts'

export const delays = [0, 5, 10, 15, 30, 60]
export const defaults: NicknamePreferences = { nicks: [], recover: false }
export function nickList(raw: string) {
  return raw.split(/[\s,]+/).filter(Boolean)
}
export function issue({ nicks, recover }: NicknamePreferences) {
  if (
    !Array.isArray(nicks) ||
    nicks.length > 5 ||
    nicks.some((name) => typeof name !== 'string' || !validNick(name))
  )
    return 'Choose up to five valid IRC nicknames.'
  if (new Set(nicks.map(fold)).size !== nicks.length) return 'Remove duplicate nicknames.'
  if (typeof recover !== 'boolean' || (recover && !nicks.length))
    return 'Add a preferred nickname first.'
  return ''
}

export const server = (network: Network) => [network.host, network.port, network.tls].join(':')

// Older browsers stored both features together. Never offer an old list to
// another server or replace an explicit choice (even an empty list).
export function browserPresence(network: Network, raw: string | null, hosted: boolean) {
  let minutes = 0
  let status = begin(network)
  let stale = false
  let legacy: NicknamePreferences | undefined
  let migrated = false
  if (raw) {
    try {
      const item = JSON.parse(raw)
      if (item?.server === server(network) && delays.includes(item.minutes)) {
        minutes = item.minutes
        status = storedProgress(network, item.status)
        stale = item.status?.connection > Number(network.connectedAt ?? 0)
        if (!hosted && !issue(item) && item.nicks.length) {
          if (network.nicknames) migrated = true
          else legacy = { nicks: item.nicks, recover: item.recover }
        }
      }
    } catch {
      // A damaged entry shouldn't prevent other networks from loading.
    }
  }
  return { raw, minutes, status, stale, legacy, migrated }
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
  lastIdle: number
  changed: number
  away?: AwayStep
}
export function begin(network: Network): Progress {
  return { connection: network.connectedAt ?? 0, lastIdle: 0, changed: 0 }
}

const minute = 60000

// Clearing away requires the server's confirmation. Persist the attempt
// before submission so another tab cannot override a manual decision.
export function advance(
  network: Network,
  minutes: number,
  state: Progress,
  lastActive: number,
  now: number,
): string | undefined {
  const connection = network.connectedAt
  if (
    !connection ||
    network.status !== 'online' ||
    connection !== state.connection ||
    !minutes ||
    !delays.includes(minutes) ||
    state.away === 'paused'
  )
    return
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
    return '//away'
  }
  if (
    !state.away &&
    observed === false &&
    lastActive > state.lastIdle &&
    now - Math.max(lastActive, connection) >= minutes * minute
  ) {
    state.away = 'requested'
    state.lastIdle = lastActive
    state.changed = now
    return '//away Away from keyboard'
  }
  return
}

export function storedProgress(network: Network, raw: unknown): Progress {
  if (raw && typeof raw === 'object') {
    const { connection, away, lastIdle, changed } = raw as Progress
    if (
      connection === network.connectedAt &&
      (away === undefined || ['requested', 'away', 'returned', 'paused'].includes(away)) &&
      [lastIdle, changed].every((n) => Number.isSafeInteger(n) && n >= 0)
    )
      return { connection, lastIdle, changed, away }
  }
  return begin(network)
}
