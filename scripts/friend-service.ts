// The managed controller owns the signing key, coordinator register and
// synchronization loop. Only the IRC daemon gets the generated link files.
import { randomInt, randomUUID } from 'node:crypto'
import { once } from 'node:events'
import { existsSync, readFileSync, renameSync, rmSync, statSync } from 'node:fs'
import { createServer, type Server } from 'node:http'
import { join } from 'node:path'
import { previewHost, type Friends, type FriendChange, type FriendIdentity } from '../contract.ts'
import { friendChange } from '../server/hosting.ts'
import { bodyOf, json } from '../server/json.ts'
import { HttpError, check } from '../server/validation.ts'
import { Problem, pin } from './friend-identity.ts'
import {
  initializePeer,
  coordinate,
  peerNetwork,
  replace,
  type Snapshot,
} from './friend-network.ts'
import { routes, type Member } from './friend-routes.ts'
import { api, exchange, probe } from './friend-transport.ts'

interface Options {
  data: string
  runtime: string
  status: string
  control: string
  name: string
  origin: string
  linkHost?: string
}
type Network = ReturnType<typeof peerNetwork>
const read = (file: string) => readFileSync(file, 'utf8')

function describe({ name, sid, key, linkHost }: Member): FriendIdentity {
  return { name, sid, pin: pin({ name, sid, key }), ...(linkHost && { linkHost }) }
}

function summary(network: Network, snapshot: Snapshot): Friends {
  const { self, coordinator } = network
  const base = { self: describe(self), coordinator, serverName: self.name, updatedAt: Date.now() }
  if (snapshot.state !== 'member') {
    return {
      ...base,
      mode: snapshot.state === 'pending' ? 'pending' : 'outside',
      members: [],
      proposals: [],
    }
  }
  return {
    ...base,
    mode: snapshot.members.length > 1 ? 'member' : 'alone',
    needed: snapshot.needed,
    members: routes(self.name, snapshot.members, snapshot.reports).map(({ peer, primary }) => ({
      ...describe(peer),
      route: primary ? 'preferred' : 'backup',
    })),
    proposals: snapshot.proposals.map(({ member, id, kind, yes, no, voted, expires }) => ({
      ...describe(member),
      id,
      kind,
      yes,
      no,
      voted,
      expires,
    })),
  }
}

function liveNames(status: string, self: string) {
  try {
    const file = join(status, 'friend-links')
    const stat = statSync(file)
    if (!stat.isFile() || stat.size > 2048 || Date.now() - stat.mtimeMs > 20_000) return
    const names: unknown = JSON.parse(read(file))
    if (
      Array.isArray(names) &&
      names.length <= 9 &&
      names.includes(self) &&
      names.every(
        (name) =>
          typeof name === 'string' &&
          name.length <= 63 &&
          name === name.toLowerCase() &&
          previewHost(name),
      )
    )
      return names as string[]
  } catch {
    // A missing or partial daemon snapshot is not evidence of a split.
  }
}

function newIdentity({ data, name, linkHost }: Options, dir: string) {
  const temp = join(data, 'new-' + randomUUID())
  // UnrealIRCd uses a numeric first digit and two uppercase base36 digits.
  const sid =
    randomInt(1, 10).toString() +
    randomInt(36 ** 2)
      .toString(36)
      .toUpperCase()
      .padStart(2, '0')
  try {
    initializePeer(temp, ['peer', name, sid], linkHost)
    renameSync(temp, dir)
  } finally {
    rmSync(temp, { recursive: true, force: true })
  }
}

async function bind(server: Server, path: string) {
  rmSync(path, { force: true })
  server.listen(path)
  await once(server, 'listening')
}

export async function startFriends(options: Options, transport = { exchange, probe }) {
  const { data, runtime, status, control, name, linkHost } = options
  const dir = join(data, 'identity')
  const enabled = join(runtime, 'enabled')
  const destination = join(dir, 'destination')
  const cache = join(dir, 'display')
  const valid = (host: string) =>
    host.length <= 63 && host === host.toLowerCase() && previewHost(host)
  const available =
    valid(name) && options.origin === 'https://' + name && (!linkHost || valid(linkHost))
  const empty: Friends = {
    mode: available ? 'disabled' : 'unavailable',
    serverName: available ? name : undefined,
    members: [],
    proposals: [],
  }
  let view: Friends = empty
  let network: Network | undefined
  let changing = false
  let dirty = true
  let refreshing: Promise<void> | undefined
  let closed = false

  function current(target?: string) {
    check(available, 'Check the public server name.', 422)
    const next = peerNetwork(
      dir,
      transport,
      target ?? (existsSync(destination) ? read(destination).trim() : name),
    )
    check(
      next.self.name === name && (next.self.linkHost ?? name) === (linkHost || name),
      'Stored identity does not match deployment.',
      422,
    )
    return next
  }

  function statusView(): Friends {
    return { ...view, live: existsSync(enabled) ? liveNames(status, name) : undefined }
  }

  // The managed volume belongs to this single service. A crash can leave
  // CLI-style lock files, but register and config writes are atomic.
  for (const lock of ['.voting', '.updating']) rmSync(join(dir, lock), { force: true })
  if (existsSync(enabled)) {
    try {
      network = current()
      if (existsSync(cache)) view = { ...JSON.parse(read(cache)), stale: true }
    } catch {
      // Don't let a renamed installation serve the previous host's links.
      rmSync(enabled, { force: true })
      network = undefined
      view = { ...empty, mode: 'unavailable' }
    }
  }

  function publish(next: Network, snapshot: Snapshot) {
    const updated = summary(next, snapshot)
    // Publish a complete identity before the enable marker. On subsequent
    // changes the supervisor sees the new config before the restart token.
    for (const file of ['cert.pem', 'key.pem', 'server-name', 'links.conf', 'restart'])
      replace(join(runtime, file), read(join(dir, file)))
    replace(join(runtime, 'auto'), '1\n')
    replace(destination, next.coordinator + '\n')
    replace(cache, JSON.stringify(updated) + '\n')
    replace(enabled, '1\n')
    view = updated
    network = next
    dirty = false
  }

  function peer(input: unknown) {
    check(!closed && !changing && existsSync(enabled) && network?.local, 'Linking inactive.', 403)
    const result = coordinate(dir, input)
    dirty = true
    return result
  }

  async function refresh() {
    if (closed || changing || !existsSync(enabled)) return
    if (refreshing) return refreshing
    refreshing = (async () => {
      try {
        const next = network ?? current()
        const snapshot = await next.sync()
        if (!closed) publish(next, snapshot)
      } catch {
        view = { ...view, stale: true }
      }
    })()
    try {
      await refreshing
    } finally {
      refreshing = undefined
    }
  }

  async function change(action: FriendChange) {
    check(!changing && !closed, 'Another change is in progress.', 409)
    changing = true
    try {
      await refreshing
      if (action.action === 'disable') {
        rmSync(enabled, { force: true })
        view = empty
        network = undefined
        return
      }
      if (action.action === 'enable') {
        check(available, 'Configure the public hostname.', 422)
        check(!existsSync(enabled), 'Already enabled.', 409)
        if (!existsSync(dir)) newIdentity(options, dir)
        const next = current()
        publish(next, await next.sync())
        return
      }
      check(existsSync(enabled) && network, 'Server linking is off.', 403)
      let next = network
      let snapshot: Snapshot
      switch (action.action) {
        case 'request': {
          check(
            next.local && action.name !== name && action.name !== linkHost,
            'Choose another server.',
            400,
          )
          const before = await next.send({ type: 'status' })
          check(
            before.state === 'member' && before.members.length === 1 && !before.proposals.length,
            'Resolve outstanding votes first.',
            409,
          )
          next = current(action.name)
          snapshot = await next.send({ type: 'request' })
          check(
            snapshot.state === 'pending' || snapshot.state === 'member',
            'Request rejected.',
            502,
          )
          break
        }
        case 'cancel': {
          check(
            !next.local && (view.mode === 'pending' || view.mode === 'outside'),
            'No pending request.',
            409,
          )
          if (view.mode === 'pending') {
            const result = await next.send({ type: 'withdraw' })
            // If the final vote raced withdrawal, never silently abandon a
            // network that already regards this identity as a trusted member.
            check(
              result.state === 'outside' || result.state === 'removed',
              'Membership changed.',
              409,
            )
          }
          next = current(name)
          snapshot = await next.send({ type: 'status' })
          break
        }
        case 'remove':
          snapshot = await next.send({ type: 'remove', name: action.name })
          break
        case 'vote':
          snapshot = await next.cast(action.id, action.yes)
          break
        default:
          throw new HttpError(400, 'Invalid command.')
      }
      publish(next, await next.sync(snapshot))
    } catch (error) {
      // A coordinator may have recorded a vote before the response failed.
      // Reconcile on the next read instead of serving the pre-action cache.
      dirty = true
      throw error
    } finally {
      changing = false
    }
  }

  // The HTTPS gateway can only relay signed peer messages. This separate
  // owner socket is called after authentication and password confirmation.
  const owner = createServer({ requestTimeout: 10_000, headersTimeout: 5000 }, async (req, res) => {
    res.setHeader('Cache-Control', 'no-store')
    try {
      check(
        req.url === '/friends' && (req.method === 'GET' || req.method === 'POST'),
        'Unknown command.',
        404,
      )
      if (req.method === 'POST') await change(friendChange(await bodyOf(req, 2048)))
      else if (dirty || Date.now() - (view.updatedAt ?? 0) > 10_000) await refresh()
      json(res, statusView())
    } catch (error) {
      const code = error instanceof HttpError ? error.status : error instanceof Problem ? 409 : 502
      json(res, { error: 'Request failed.' }, code)
    }
  })
  const peers = api(available ? name : 'disabled.example.org', peer)
  await bind(owner, join(control, 'friends.sock'))
  try {
    await bind(peers, join(control, 'friend-peer.sock'))
  } catch (error) {
    owner.close()
    throw error
  }
  const timer = setInterval(() => void refresh(), 30_000)
  void refresh()
  return {
    refresh,
    peer,
    async close() {
      closed = true
      clearInterval(timer)
      await Promise.all([
        refreshing,
        ...[owner, peers].map((server) => new Promise<void>((done) => server.close(() => done()))),
      ])
    },
  }
}

if (import.meta.main) {
  process.umask(0o077)
  const service = await startFriends({
    data: '/data',
    control: '/run/hosting',
    runtime: '/run/friends',
    status: '/run/friend-status',
    name: process.env.GHOSTLIGHT_SERVER_NAME ?? '',
    origin: process.env.ORIGIN ?? '',
    linkHost: process.env.GHOSTLIGHT_LINK_HOST || undefined,
  })
  process.once('SIGTERM', () => void service.close())
  process.once('SIGINT', () => void service.close())
}
