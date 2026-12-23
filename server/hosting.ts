import { lstatSync } from 'node:fs'
import { dirname, join } from 'node:path'
import {
  ircDaemons,
  previewHost,
  type FriendChange,
  type FriendIdentity,
  type Friends,
  type IrcDaemon,
  type Hosting,
  type MemberFeatures,
  type ServerIdentity,
  type Moderation,
  type ModerationChange,
} from '../contract.ts'
import { announcementError, identityError, validHost, validNick } from '../irc-rules.ts'
import { SessionClient } from './session-client.ts'
import { check, HttpError, object, integer, string } from './validation.ts'
import { publicOrigin } from './origin.ts'

// Never forward the owner's password, session or browser headers to Stage.
async function control(
  socket: string,
  path: '/hosting' | '/moderation' | '/friends',
  change?: Record<string, unknown>,
) {
  const client = new SessionClient(socket)
  try {
    const reply = await client.request(path, '', change).catch((error: unknown) => {
      if (path === '/friends') throw friendError(503)
      if (error instanceof HttpError && error.status === 503)
        throw new HttpError(
          503,
          'Can’t reach the public IRC gateway. Start the managed community services and check that both projects share the hosting volume.',
        )
      throw error
    })
    if (reply.statusCode !== 200) {
      reply.resume()
      if (path === '/friends') throw friendError(reply.statusCode)
      if (change?.action === 'announce') {
        check(reply.statusCode !== 429, 'Wait a minute before sending another announcement.', 429)
        check(reply.statusCode !== 409, 'Enable local IRC before announcing.', 409)
        throw new HttpError(
          503,
          'Could not confirm the announcement. Check IRC before sending it again.',
        )
      }
      if (change?.action === 'identity')
        throw new HttpError(
          503,
          'Could not apply the server identity. Check the public IRC service.',
        )
      check(reply.statusCode !== 429, 'Ban list full. Remove an old ban first.', 429)
      check(
        reply.statusCode !== 409,
        path === '/moderation'
          ? 'This entry changed. Refresh the list and try again.'
          : 'Stop the current server before choosing another.',
        409,
      )
      check(false, 'The public IRC service is unavailable.', 503)
    }
    const chunks: Buffer[] = []
    if (path === '/friends') reply.setTimeout(8000, () => reply.destroy())
    let size = 0
    for await (const chunk of reply) {
      size += chunk.length
      check(size <= (path === '/friends' ? 64 : 256) * 1024, 'Hosting response too large.', 503)
      chunks.push(chunk)
    }
    return object(JSON.parse(Buffer.concat(chunks).toString()))
  } finally {
    client.stop()
  }
}

// The controller can relay HTTPS failures from another host. Only forward
// known outcomes, never private paths, exception text or a remote message.
function friendError(status?: number) {
  switch (status) {
    case 400:
      return new HttpError(400, 'Check the server name and request details.')
    case 403:
      return new HttpError(403, 'Server linking has not been configured on this host.')
    case 409:
      return new HttpError(
        409,
        'The network changed or another action is in progress. Refresh Friends and try again.',
      )
    case 422:
      return new HttpError(
        422,
        'Choose UnrealIRCd and set a public DNS name for your server before enabling links.',
      )
    case 429:
      return new HttpError(429, 'Too many friend requests. Try again in a minute.')
    case 502:
      return new HttpError(
        502,
        'The coordinator did not accept this request. Check the address and refresh Friends.',
      )
    case 504:
      return new HttpError(504, 'The coordinator timed out. Refresh Friends to check the result.')
    default:
      return new HttpError(
        503,
        'Server linking is unavailable. Check the coordinator and the local service.',
      )
  }
}

const proposalId = /^[a-f0-9]{64}$/

// Build a fresh command so a browser cannot supply keys, peer votes, an
// arbitrary transport destination, or owner credentials to the controller.
export function friendChange(body: Record<string, unknown>): FriendChange {
  const { action, id, yes } = body
  switch (action) {
    case 'enable':
    case 'disable':
    case 'cancel':
      return { action }
    case 'request':
    case 'remove': {
      const name = string(body.name, 'server name', 63).trim().toLowerCase()
      check(previewHost(name), 'Enter a public server name without a protocol, port or path.')
      return { action, name }
    }
    case 'vote':
      check(
        typeof id === 'string' && proposalId.test(id) && typeof yes === 'boolean',
        'Invalid vote.',
      )
      return { action, id, yes }
    default:
      throw new HttpError(400, 'Invalid server linking action.')
  }
}

function friendName(value: unknown) {
  const name = string(value, 'server name', 63)
  check(validHost(name) && name === name.toLowerCase(), 'Invalid server name.')
  return name
}

function friendIdentity(entry: Record<string, unknown>): FriendIdentity {
  const { name, pin, sid, linkHost } = entry
  check(
    typeof sid === 'string' && /^[0-9][0-9A-Z]{2}$/.test(sid) && sid !== '000',
    'Invalid server ID.',
  )
  check(typeof pin === 'string' && /^[a-zA-Z0-9+/]{43}=$/.test(pin), 'Invalid server fingerprint.')
  return {
    name: friendName(name),
    sid,
    pin,
    linkHost: linkHost === undefined ? undefined : friendName(linkHost),
  }
}

function timestamp(value: unknown) {
  const time = integer(value)
  check(Number.isFinite(new Date(time).getTime()), 'Invalid date.')
  return time
}

// Return only the view fields, even when a newer controller adds metadata.
function friendView(data: Record<string, unknown>): Friends {
  const {
    mode,
    serverName,
    self,
    coordinator,
    updatedAt,
    stale,
    live,
    members,
    proposals,
    needed,
  } = data
  check(
    (mode === 'disabled' ||
      mode === 'alone' ||
      mode === 'pending' ||
      mode === 'outside' ||
      mode === 'member' ||
      mode === 'unavailable' ||
      mode === 'legacy') &&
      (stale === undefined || typeof stale === 'boolean') &&
      (live === undefined || (Array.isArray(live) && live.length <= 9)) &&
      Array.isArray(members) &&
      members.length <= 8 &&
      Array.isArray(proposals) &&
      proposals.length <= 16 &&
      (needed === undefined ||
        (typeof needed === 'number' && Number.isInteger(needed) && needed >= 1 && needed <= 5)),
    'Invalid friends status.',
  )
  return {
    mode,
    stale,
    needed,
    serverName: serverName === undefined ? undefined : friendName(serverName),
    self: self === undefined ? undefined : friendIdentity(object(self)),
    coordinator: coordinator === undefined ? undefined : friendName(coordinator),
    updatedAt: updatedAt === undefined ? undefined : timestamp(updatedAt),
    live: live?.map(friendName),
    members: members.map((value) => {
      const entry = object(value)
      const { route } = entry
      check(route === 'preferred' || route === 'backup', 'Invalid route.')
      return { ...friendIdentity(entry), route }
    }),
    proposals: proposals.map((value) => {
      const entry = object(value)
      const { id, kind, yes, no, voted, expires } = entry
      check(
        typeof id === 'string' &&
          proposalId.test(id) &&
          (kind === 'add' || kind === 'remove') &&
          typeof voted === 'boolean',
        'Invalid proposal.',
      )
      const counts = { yes: integer(yes), no: integer(no) }
      check(counts.yes + counts.no <= 9, 'Invalid vote count.')
      return { ...friendIdentity(entry), id, kind, ...counts, voted, expires: timestamp(expires) }
    }),
  }
}

export async function friends(hostingSocket: string, change?: FriendChange): Promise<Friends> {
  const socket = join(dirname(hostingSocket), 'friends.sock')
  if (!lstatSync(socket, { throwIfNoEntry: false })?.isSocket()) {
    if (change) throw friendError(403)
    const info = await hosting(hostingSocket)
    return {
      mode: info.friends ? 'legacy' : 'unavailable',
      serverName: info.serverName,
      members: [],
      proposals: [],
    }
  }
  const data = await control(socket, '/friends', change).catch((error: unknown) => {
    if (error instanceof HttpError) throw error
    throw friendError(502)
  })
  try {
    return friendView(data)
  } catch {
    throw new HttpError(502, 'Invalid server linking response.')
  }
}

export function memberFeatures(input: unknown): MemberFeatures {
  const { uploads, pastes, previews, push } = object(input)
  check(
    typeof uploads === 'boolean' &&
      typeof pastes === 'boolean' &&
      typeof previews === 'boolean' &&
      typeof push === 'boolean',
    'Invalid member features.',
  )
  return { uploads, pastes, previews, push }
}

export function serverIdentity(value: unknown): ServerIdentity {
  const { networkName, channel, welcome, motd } = object(value)
  check(
    typeof networkName === 'string' &&
      typeof channel === 'string' &&
      typeof welcome === 'string' &&
      typeof motd === 'string',
    'Invalid server identity.',
  )
  const identity = { networkName, channel, welcome, motd }
  const error = identityError(identity)
  check(!error, error)
  return identity
}

export function announcementText(value: unknown) {
  check(typeof value === 'string', 'Enter an announcement.')
  const error = announcementError(value)
  check(!error, error)
  return value.trim()
}

export async function hosting(
  socket: string,
  change?:
    | { enabled: boolean; signup: boolean; daemon?: IrcDaemon; direct?: boolean }
    | { action: 'identity'; identity: ServerIdentity }
    | { action: 'announce'; message: string; address: string }
    | { action: 'features'; features: MemberFeatures },
): Promise<Hosting> {
  const data = await control(socket, '/hosting', change)
  const { enabled, signup, clients, url } = data
  const daemon = ircDaemons.find(
    (id) => id === (data.daemon === undefined ? 'unrealircd' : data.daemon),
  )
  check(daemon, 'Unknown IRC server.', 503)
  check(
    typeof enabled === 'boolean' &&
      typeof signup === 'boolean' &&
      typeof clients === 'number' &&
      Number.isSafeInteger(clients) &&
      clients >= 0 &&
      typeof url === 'string',
    'Invalid hosting response.',
    503,
  )
  const origin = publicOrigin(new URL(url).origin)
  check(url === new URL('/chat', origin).href, 'Invalid public chat address.', 503)
  const { serverName, directHost, directPort } = data
  check(
    (serverName === undefined || (typeof serverName === 'string' && validHost(serverName))) &&
      (directHost === undefined || (typeof directHost === 'string' && validHost(directHost))) &&
      (directPort === undefined ||
        (typeof directPort === 'number' &&
          Number.isInteger(directPort) &&
          directPort >= 1 &&
          directPort <= 65535)),
    'Invalid IRC endpoint.',
    503,
  )
  return {
    enabled,
    signup,
    clients,
    url,
    daemon,
    ...(data.identity !== undefined && { identity: serverIdentity(data.identity) }),
    ...(data.announcements === true && { announcements: true }),
    ...(data.memberFeatures !== undefined && {
      memberFeatures: memberFeatures(data.memberFeatures),
    }),
    ...(data.friends === true && { friends: true }),
    ...(serverName && { serverName }),
    ...(data.directAvailable === true
      ? { directAvailable: true, direct: data.direct === true, directHost, directPort }
      : data.direct === true && { direct: true }),
  }
}

function target(value: unknown) {
  check(
    typeof value === 'string' && /^[A-Za-z0-9_-]{1,128}$/.test(value),
    'Invalid moderation target.',
  )
  return value
}

export function moderationChange(body: Record<string, unknown>): ModerationChange {
  const { action } = body
  check(action === 'kick' || action === 'ban' || action === 'unban', 'Invalid moderation action.')
  return { action, id: target(body.id) }
}

function name(value: unknown) {
  const text = string(value, 'name', 30)
  check(validNick(text), 'Invalid public nickname.', 503)
  return text
}

// Return only roster fields. Private workspace details, browser credentials
// and user addresses must never be included, even by a newer gateway.
export async function moderate(socket: string, change?: ModerationChange): Promise<Moderation> {
  const { people, bans } = await control(
    socket,
    '/moderation',
    change && { action: change.action, id: change.id },
  )
  check(Array.isArray(people) && Array.isArray(bans), 'Invalid public roster.', 503)
  return {
    people: people.map((entry) => {
      const { id, account, nick, status, signedIn, connectedAt, banned, direct } = object(entry)
      check(
        (status === 'offline' || status === 'connecting' || status === 'online') &&
          typeof signedIn === 'boolean' &&
          typeof banned === 'boolean' &&
          (account !== undefined || nick !== undefined),
        'Invalid public account.',
        503,
      )
      return {
        id: target(id),
        ...(direct === true && account === undefined && { direct: true }),
        account: account === undefined ? undefined : name(account),
        nick: nick === undefined ? undefined : name(nick),
        status,
        signedIn,
        banned,
        connectedAt: connectedAt === undefined ? undefined : integer(connectedAt),
      }
    }),
    bans: bans.map((entry) => {
      const { id, kind, name: subject, createdAt } = object(entry)
      check(kind === 'address' || kind === 'account', 'Invalid public ban.', 503)
      return { id: target(id), kind, name: name(subject), createdAt: integer(createdAt) }
    }),
  }
}
