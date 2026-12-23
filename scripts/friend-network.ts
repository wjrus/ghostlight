// Local operator commands and the optional membership coordinator. The
// private directory is never served by the application or the HTTPS proxy.
import { privateDecrypt, randomUUID } from 'node:crypto'
import { once } from 'node:events'
import { existsSync, lstatSync, readFileSync, renameSync, unlinkSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { setTimeout as sleep } from 'node:timers/promises'
import { previewHost } from '../contract.ts'
import { identity, pin, requireValue, validateName, Problem } from './friend-identity.ts'
import { linkBlocks, routes, type Member, type Report } from './friend-routes.ts'
import { api, exchange, probe } from './friend-transport.ts'
import {
  envelope,
  handle,
  membership,
  newRegister,
  review,
  vote,
  type Checkpoint,
  type Register,
  type Action,
} from './friend-votes.ts'
import { configuration, initialize } from './friend-config.ts'

type Settings = { self: Member; coordinator: string; cloaks: string[] }
export type Snapshot = Exclude<ReturnType<typeof review>, { state: 'more' }>
type Cache = { revision: string; at: number; addresses: Map<string, string> }

function read(file: string) {
  return readFileSync(file, 'utf8')
}
export function replace(file: string, data: string) {
  if (existsSync(file) && read(file) === data) return
  const temp = file + '.' + randomUUID()
  writeFileSync(temp, data, { flag: 'wx', mode: 0o600 })
  renameSync(temp, file)
}
function locked<T>(file: string, work: () => T): T {
  // Never hold a lock while doing network I/O. The coordinator and local
  // operator may update the register from separate processes.
  try {
    writeFileSync(file, process.pid + '\n', { flag: 'wx', mode: 0o600 })
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'EEXIST')
      throw new Problem(
        'Another process holds a friends lock. If it persists, follow the recovery steps in demo/friends.md.',
      )
    throw error
  }
  try {
    return work()
  } finally {
    unlinkSync(file)
  }
}
function write(file: string, data: unknown) {
  replace(file, JSON.stringify(data) + '\n')
}

export function coordinate(dir: string, input: unknown) {
  return locked(join(dir, '.voting'), () => {
    const file = join(dir, 'register.json')
    const register: Register = JSON.parse(read(file))
    const response = handle(register, input)
    write(file, register)
    return response
  })
}

export function initializePeer(dir: string, args: string[], linkHost?: string) {
  const [, name, sid, coordinator = name] = args
  requireValue(
    args[0] === 'peer' && (args.length === 3 || args.length === 4),
    'Use init peer SERVER.NAME SID [COORDINATOR.NAME].',
  )
  validateName(name, sid)
  validateName(coordinator, '1AA')
  if (linkHost) validateName(linkHost, sid)
  requireValue(
    previewHost(name) && previewHost(coordinator) && (!linkHost || previewHost(linkHost)),
    'Use public DNS names for both servers.',
  )
  const settings = initialize(dir, ['hub', name, sid])
  const { self, cloaks } = settings
  if (linkHost && linkHost !== name) self.linkHost = linkHost
  let token = 'outside'
  if (coordinator === self.name) {
    write(join(dir, 'register.json'), newRegister(self, cloaks))
    const checkpoint = membership(self, [])
    write(join(dir, 'checkpoint'), checkpoint)
    token = checkpoint.revision
  }
  replace(join(dir, 'links.conf'), configuration(settings, true))
  replace(join(dir, 'restart'), token + '\n')
  write(join(dir, 'auto'), { coordinator, self, cloaks })
  return { self, coordinator }
}

function describe(peer: Member) {
  return [peer.name, peer.sid, pin(peer), ...(peer.linkHost ? ['via', peer.linkHost] : [])].join(
    ' ',
  )
}

function show(self: Member, snapshot: Snapshot) {
  console.log(snapshot.state, describe(self))
  if (snapshot.state !== 'member') return
  console.log(
    snapshot.members.length,
    snapshot.members.length === 1 ? 'server,' : 'servers,',
    snapshot.needed,
    snapshot.needed === 1 ? 'yes vote required.' : 'yes votes required.',
  )
  for (const { peer, primary, dial } of routes(self.name, snapshot.members, snapshot.reports))
    console.log(primary ? 'preferred' : 'backup', dial ? 'dial' : 'accept', describe(peer))
  for (const p of snapshot.proposals)
    console.log(
      p.id,
      p.kind,
      describe(p.member),
      p.yes,
      'yes',
      p.no,
      'no',
      p.voted ? 'voted' : 'open',
      'expires',
      new Date(p.expires).toISOString(),
    )
}

export function peerNetwork(dir: string, transport = { exchange, probe }, target?: string) {
  requireValue((lstatSync(dir).mode & 0o077) === 0, 'The directory must be private (chmod 700).')
  const settings: Settings = JSON.parse(read(join(dir, 'auto')))
  const self = identity(settings.self)
  const coordinator = target ?? settings.coordinator
  validateName(coordinator, '1AA')
  requireValue(previewHost(coordinator), 'Choose a public coordinator name.')
  const local = coordinator === self.name
  const key = readFileSync(join(dir, 'key.pem'))
  // Never apply a previous network's proof chain to a new coordinator.
  const file = join(dir, !target || local ? 'checkpoint' : 'checkpoint-' + coordinator)
  const checkpoint = (): Checkpoint | undefined =>
    existsSync(file) ? JSON.parse(read(file)) : undefined
  async function send(action: Action, base = checkpoint()): Promise<Snapshot> {
    while (true) {
      const signed = envelope(coordinator, self, key, action, Date.now(), base?.revision)
      const response = local
        ? coordinate(dir, signed)
        : await transport.exchange(coordinator, signed)
      const next = review(response, coordinator, self, base)
      if (next.state !== 'more') return next
      base = { members: next.members, revision: next.revision }
      action = { type: 'status' }
    }
  }

  let cache: Cache | undefined
  async function sync(initial?: Snapshot) {
    const previous = checkpoint()
    const token = join(dir, 'restart')
    const before = read(token)
    let snapshot = initial ?? (await send({ type: 'status' }, previous))
    // A pending or declined application leaves the existing standalone
    // daemon untouched. Only a verified removal may tear down real links.
    if (snapshot.state === 'pending' || snapshot.state === 'outside') return snapshot
    let cloaks = settings.cloaks
    let revision = 'outside'
    let blocks: string[] = []
    if (snapshot.state === 'member') {
      if (!cache || cache.revision !== snapshot.revision || Date.now() - cache.at >= 300_000) {
        const peers = snapshot.members.filter((peer) => peer.name !== self.name)
        const reports: Report[] = []
        const addresses = new Map<string, string>()
        await Promise.all(
          peers.map(async (peer) => {
            const result = await transport.probe({
              name: peer.linkHost ?? peer.name,
              key: peer.key,
            })
            if (!result) return
            addresses.set(peer.name, result.address)
            if (result.ms) reports.push({ from: self.name, to: peer.name, ms: result.ms })
          }),
        )
        const fresh = await send({ type: 'report', reports }, previous)
        requireValue(
          fresh.state === 'member' && fresh.revision === snapshot.revision,
          'Membership changed. Sync again.',
        )
        snapshot = fresh
        cache = { revision: snapshot.revision, at: Date.now(), addresses }
      }
      revision = snapshot.revision
      requireValue(
        local || before.trim() !== 'outside' || previous?.revision !== revision,
        'Missing readmission proof.',
      )
      cloaks = JSON.parse(
        privateDecrypt(
          { key, oaepHash: 'sha256' },
          Buffer.from(snapshot.sealed, 'base64'),
        ).toString(),
      )
      blocks = linkBlocks(self.name, snapshot.members, snapshot.reports, cache.addresses)
    }
    const header = configuration({ self, role: 'hub', cloaks, peers: [], port: 6900 }, true)
    const config = header + blocks.map((block) => block + '\n').join('')
    locked(join(dir, '.updating'), () => {
      requireValue(
        read(token) === before && checkpoint()?.revision === previous?.revision,
        'Network changed. Sync again.',
      )
      // Publish in this order. The supervisor must have the new pins and
      // cloak keys before it can restart for a membership change.
      replace(join(dir, 'links.conf'), config)
      replace(token, revision + '\n')
      if (snapshot.state === 'member' || snapshot.state === 'removed')
        write(file, { members: snapshot.members, revision: snapshot.revision })
    })
    return snapshot
  }

  async function cast(id: string, yes: boolean) {
    const current = await send({ type: 'status' })
    requireValue(
      current.state === 'member' &&
        current.proposals.some((p) => p.id === id && !p.voted && p.expires > Date.now()),
      'Unknown, closed or already voted proposal. Check status.',
    )
    return send(vote(key, id, yes))
  }
  return { self, local, coordinator, send, sync, cast }
}

export async function operate(
  dir: string,
  command: string,
  args: string[],
  transport = { exchange, probe },
) {
  if (command === 'init') {
    const { self, coordinator } = initializePeer(dir, args, process.env.GHOSTLIGHT_LINK_HOST)
    return console.log(coordinator === self.name ? 'Coordinator' : 'Peer', describe(self))
  }
  const { self, local, send, sync, cast } = peerNetwork(dir, transport)
  if (command === 'vote') {
    const [id, choice] = args
    requireValue(
      args.length === 2 && (choice === 'yes' || choice === 'no'),
      'Use vote PROPOSAL yes|no.',
    )
    return show(self, await cast(id, choice === 'yes'))
  }
  if (command === 'propose-remove' && args.length === 1)
    return show(self, await send({ type: 'remove', name: args[0] }))
  requireValue(!args.length, 'Unexpected arguments.')
  if (command === 'status' || command === 'show') return show(self, await send({ type: 'status' }))
  if (command === 'request') {
    requireValue(!local, 'The coordinator is already a member.')
    return show(self, await send({ type: 'request' }))
  }
  if (command === 'sync') return show(self, await sync())
  requireValue(command === 'watch', 'Use request, status, vote, propose-remove, sync or watch.')
  if (local) {
    const server = api(self.name, (input) => coordinate(dir, input))
    server.listen(8790, '127.0.0.1')
    await once(server, 'listening')
  }
  let failed = false
  for (;;) {
    try {
      await sync()
      if (failed) console.log('Friend synchronization resumed.')
      failed = false
    } catch {
      if (!failed)
        console.error(
          'Friend synchronization failed. Check the coordinator, clock, identity and private directory. Retrying.',
        )
      failed = true
    }
    await sleep(30_000)
  }
}
