import {
  ircDaemons,
  type IrcDaemon,
  type Hosting,
  type Moderation,
  type ModerationChange,
} from '../contract.ts'
import { validHost, validNick } from '../irc-rules.ts'
import { SessionClient } from './session-client.ts'
import { check, object, integer, string } from './validation.ts'
import { publicOrigin } from './origin.ts'

// Never forward the owner's password, session or browser headers to Stage.
async function control(
  socket: string,
  path: '/hosting' | '/moderation',
  change?: Record<string, unknown>,
) {
  const client = new SessionClient(socket)
  try {
    const reply = await client.request(path, '', change)
    if (reply.statusCode !== 200) {
      reply.resume()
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
    let size = 0
    for await (const chunk of reply) {
      size += chunk.length
      check(size <= 256 * 1024, 'Hosting response too large.', 503)
      chunks.push(chunk)
    }
    return object(JSON.parse(Buffer.concat(chunks).toString()))
  } finally {
    client.stop()
  }
}

export async function hosting(
  socket: string,
  change?: { enabled: boolean; signup: boolean; daemon?: IrcDaemon; direct?: boolean },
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
