// Only the first server serializes membership decisions. It is not a required
// IRC hop. A signed request from a new identity is never itself a vote.
import { createHash, publicEncrypt, randomBytes, sign, verify } from 'node:crypto'
import { previewHost } from '../contract.ts'
import { identity, distinct, publicKey, requireValue, newCloaks } from './friend-identity.ts'
import type { Member, Report } from './friend-routes.ts'

type Change = { kind: 'add' | 'remove'; member: Member; expires: number; salt: string }
type Proposal = Change & { votes: Record<string, { yes: boolean; signature: string }> }
type Decision = Change & { proof: Record<string, string> }
type Timing = { at: number; reports: Report[] }
export type Register = {
  founder: Member
  history: Decision[]
  pending: Proposal[]
  timings: Timing[]
  cloaks: string[]
}
export type Action =
  | { type: 'request' | 'status' | 'withdraw' }
  | { type: 'remove'; name: string }
  | { type: 'vote'; id: string; yes: boolean; signature: string }
  | { type: 'report'; reports: Report[] }

export function newRegister(self: Member, cloaks: string[]): Register {
  return { founder: self, history: [], pending: [], timings: [], cloaks }
}

const digest = (value: unknown) => createHash('sha256').update(JSON.stringify(value)).digest('hex')
function same(a: Member, b: Member) {
  return a.name === b.name && a.sid === b.sid && a.key === b.key && a.linkHost === b.linkHost
}
function checked(value: unknown) {
  const node = identity(value)
  requireValue(
    previewHost(node.name) && (!node.linkHost || previewHost(node.linkHost)),
    'Use a public server hostname.',
  )
  return node
}
const majority = (n: number) => Math.floor(n / 2) + 1
export function proposalId(previous: string, p: Change) {
  return digest(['ghostlight-change-v1', previous, p.kind, checked(p.member), p.expires, p.salt])
}
function voteBytes(id: string, yes: boolean) {
  return Buffer.from(JSON.stringify(['ghostlight-vote-v1', id, yes]))
}
export function vote(key: Buffer, id: string, yes: boolean): Action {
  return {
    type: 'vote',
    id,
    yes,
    signature: sign('sha256', voteBytes(id, yes), key).toString('base64'),
  }
}
function authentic(voter: Member, id: string, yes: boolean, signature: string) {
  return (
    typeof signature === 'string' &&
    signature.length === 512 &&
    verify('sha256', voteBytes(id, yes), publicKey(voter), Buffer.from(signature, 'base64'))
  )
}
function changed(members: Member[], change: Change) {
  const candidate = checked(change.member)
  if (change.kind === 'add') {
    requireValue(members.length < 9, 'This network is full.')
    distinct([...members, candidate])
    return [...members, candidate]
  }
  requireValue(
    change.kind === 'remove' && members.slice(1).some((m) => same(m, candidate)),
    'Only non-coordinator members can be removed.',
  )
  return members.filter((m) => !same(m, candidate))
}

// Each proof is bound to the previous electorate and exact candidate. A
// coordinator cannot turn a rejection into an approval or count a key twice.
export type Checkpoint = { members: Member[]; revision: string }
export function membership(
  founder: Member,
  history: Decision[],
  expected?: string,
  base?: Checkpoint,
) {
  let members = base?.members ?? [checked(founder)]
  let revision = base?.revision ?? digest(['ghostlight-members-v1', members[0]])
  let seen = !expected || expected === revision
  requireValue(Array.isArray(history), 'Invalid membership history.')
  for (const change of history) {
    requireValue(
      Number.isSafeInteger(change.expires) &&
        typeof change.salt === 'string' &&
        /^[a-f0-9]{32}$/.test(change.salt),
      'Invalid membership record.',
    )
    const id = proposalId(revision, change)
    const approvals = members.filter((m) => authentic(m, id, true, change.proof[m.sid]))
    requireValue(
      approvals.length >= majority(members.length),
      'Membership update lacks a majority.',
    )
    members = changed(members, change)
    revision = id
    if (expected === revision) seen = true
  }
  requireValue(seen, 'Coordinator history changed. Keeping the last approved network.')
  return { members, revision }
}

function content(host: string, sender: Member, at: number, action: Action, since?: string) {
  return Buffer.from(JSON.stringify(['ghostlight-friends-v1', host, sender, at, action, since]))
}
export function envelope(
  host: string,
  sender: Member,
  key: Buffer,
  action: Action,
  at = Date.now(),
  since?: string,
) {
  const signature = sign('sha256', content(host, sender, at, action, since), key).toString('base64')
  return { sender, action, at, signature, since }
}
function updateReports(
  db: Register,
  sender: Member,
  action: Extract<Action, { type: 'report' }>,
  members: Member[],
  at: number,
) {
  const { reports } = action
  requireValue(Array.isArray(reports) && reports.length < members.length, 'Invalid report.')
  const seen = new Set<string>()
  const cleaned = reports.map(({ to, ms }) => {
    requireValue(
      members.some((m) => m.name === to) &&
        to !== sender.name &&
        !seen.has(to) &&
        Number.isInteger(ms) &&
        ms >= 1 &&
        ms <= 30000,
      'Invalid measurement.',
    )
    seen.add(to)
    return { from: sender.name, to, ms }
  })
  const previous = db.timings.find((t) => t.reports[0]?.from === sender.name)
  if (previous && previous.at >= at) return
  db.timings = db.timings.filter((t) => t !== previous)
  if (cleaned.length) db.timings.push({ at, reports: cleaned })
}

export function handle(db: Register, input: unknown, now = Date.now()) {
  const { sender: raw, action, at, signature, since } = input as ReturnType<typeof envelope>
  const sender = checked(raw)
  requireValue(
    Number.isSafeInteger(at) &&
      Math.abs(now - at) < 90_000 &&
      typeof signature === 'string' &&
      signature.length === 512 &&
      verify(
        'sha256',
        content(db.founder.name, sender, at, action, since),
        publicKey(sender),
        Buffer.from(signature, 'base64'),
      ),
    'Invalid or expired peer request.',
  )
  let { members, revision } = membership(db.founder, db.history)
  db.pending = db.pending.filter((p) => p.expires > now)
  db.timings = db.timings.filter((t) => t.at > now - 10 * 60_000)
  const enrolled = members.some((m) => same(m, sender))
  function propose(kind: Change['kind'], member: Member) {
    if (db.pending.some((p) => p.kind === kind && same(p.member, member))) return
    requireValue(db.pending.filter((p) => p.kind === kind).length < 8, 'Proposal capacity reached.')
    const proposal: Proposal = {
      kind,
      member,
      expires: now + 24 * 60 * 60_000,
      salt: randomBytes(16).toString('hex'),
      votes: {},
    }
    changed(members, proposal)
    db.pending.push(proposal)
  }
  // Page proofs from the caller's last verified roster. Keep the HTTPS reply
  // bounded even after years of additions and removals.
  let offset = 0
  if (since !== undefined) {
    let cursor = membership(db.founder, []).revision
    while (cursor !== since && offset < db.history.length)
      cursor = proposalId(cursor, db.history[offset++])
    requireValue(cursor === since, 'Unknown membership checkpoint.')
  }
  function outside() {
    // Prove the removal to a previously enrolled watcher. Never give it
    // newer decisions, pending candidates, measurements or shared keys.
    if (since !== undefined) {
      const end = db.history.findIndex(
        (d, i) => i >= offset && d.kind === 'remove' && same(d.member, sender),
      )
      if (end >= offset) {
        const history = db.history.slice(offset, Math.min(offset + 8, end + 1))
        if (end >= offset + 8) return { state: 'more', founder: db.founder, history } as const
        return { state: 'removed', founder: db.founder, history } as const
      }
    }
    return {
      state: db.pending.some((p) => same(p.member, sender)) ? 'pending' : 'outside',
    } as const
  }
  if (!enrolled) {
    if (action.type === 'request') propose('add', sender)
    else if (action.type === 'withdraw')
      db.pending = db.pending.filter((p) => p.kind !== 'add' || !same(p.member, sender))
    else requireValue(action.type === 'status', 'Only members may participate.')
    return outside()
  }
  switch (action.type) {
    case 'request':
    case 'withdraw': // A deciding vote may already have admitted this server.
    case 'status':
      break
    case 'report':
      updateReports(db, sender, action, members, at)
      break
    case 'remove': {
      const peer = members.find((m) => m.name === action.name)
      requireValue(peer, 'Unknown member.')
      propose('remove', peer)
      break
    }
    case 'vote': {
      const p = db.pending.find((p) => proposalId(revision, p) === action.id)
      requireValue(
        p &&
          typeof action.yes === 'boolean' &&
          authentic(sender, action.id, action.yes, action.signature),
        'Invalid vote or stale proposal.',
      )
      requireValue(!p.votes[sender.sid], 'This server already voted.')
      p.votes[sender.sid] = { yes: action.yes, signature: action.signature }
      const proof = Object.fromEntries(
        Object.entries(p.votes)
          .filter(([, v]) => v.yes)
          .map(([sid, v]) => [sid, v.signature]),
      )
      const needed = majority(members.length)
      if (Object.keys(proof).length >= needed) {
        const { kind, member, salt, expires } = p
        db.history.push({ kind, member, salt, expires, proof })
        members = changed(members, p)
        revision = action.id
        if (kind === 'remove') db.cloaks = newCloaks()
        // Other requests must be voted on again by the new electorate.
        db.pending = db.pending.filter(
          (other) =>
            other !== p &&
            (other.kind === 'remove' ||
              (members.length < 9 &&
                !members.some(
                  (m) =>
                    m.name === other.member.name ||
                    m.sid === other.member.sid ||
                    m.key === other.member.key,
                ))),
        )
        for (const next of db.pending) next.votes = {}
        db.timings = []
      } else if (
        Object.keys(p.votes).length - Object.keys(proof).length >
        members.length - needed
      ) {
        db.pending = db.pending.filter((next) => next !== p)
      }
      break
    }
    default:
      throw new Error('Unknown action')
  }
  if (!members.some((m) => same(m, sender))) return outside()
  const history = db.history.slice(offset, offset + 8)
  if (offset + history.length < db.history.length)
    return { state: 'more', founder: db.founder, history } as const
  const pending = db.pending.map((p) => ({
    kind: p.kind,
    member: p.member,
    salt: p.salt,
    expires: p.expires,
    yes: Object.values(p.votes).filter((v) => v.yes).length,
    no: Object.values(p.votes).filter((v) => !v.yes).length,
    voted: !!p.votes[sender.sid],
  }))
  const sealed = publicEncrypt(
    { key: publicKey(sender), oaepHash: 'sha256' },
    Buffer.from(JSON.stringify(db.cloaks)),
  ).toString('base64')
  return {
    state: 'member',
    founder: db.founder,
    history,
    sealed,
    pending,
    reports: db.timings.flatMap((t) => t.reports),
  } as const
}

export function review(
  response: unknown,
  coordinator: string,
  self: Member,
  previous?: string | Checkpoint,
) {
  const snapshot = response as ReturnType<typeof handle>
  const base = typeof previous === 'object' ? previous : undefined
  if (snapshot.state === 'outside' || snapshot.state === 'pending') {
    requireValue(!base?.members.some((m) => same(m, self)), 'Missing removal proof.')
    return { state: snapshot.state } as const
  }
  requireValue(
    (snapshot.state === 'member' || snapshot.state === 'more' || snapshot.state === 'removed') &&
      snapshot.founder.name === coordinator &&
      (!base || same(base.members[0], snapshot.founder)) &&
      snapshot.history.length <= 8,
    'Unexpected network coordinator.',
  )
  const { members, revision } = membership(
    snapshot.founder,
    snapshot.history,
    typeof previous === 'string' ? previous : undefined,
    base,
  )
  if (snapshot.state === 'more') {
    requireValue(snapshot.history.length === 8, 'Incomplete membership page.')
    return { state: 'more', members, revision } as const
  }
  if (snapshot.state === 'removed') {
    const last = snapshot.history.at(-1)
    requireValue(last?.kind === 'remove' && same(last.member, self), 'Missing removal proof.')
    return { state: 'removed', members, revision } as const
  }
  requireValue(
    members.some((m) => same(m, self)),
    'Not a member.',
  )
  const proposals = snapshot.pending.map((p) => {
    requireValue(
      (p.kind === 'add' || p.kind === 'remove') &&
        Number.isInteger(p.expires) &&
        Number.isInteger(p.yes) &&
        Number.isInteger(p.no),
      'Invalid proposal.',
    )
    return {
      id: proposalId(revision, p),
      kind: p.kind,
      member: checked(p.member),
      yes: p.yes,
      no: p.no,
      voted: p.voted === true,
      expires: p.expires,
    }
  })
  const names = members.map((m) => m.name)
  const reports = snapshot.reports.map(({ from, to, ms }) => {
    requireValue(
      names.includes(from) && names.includes(to) && Number.isInteger(ms) && ms >= 1 && ms <= 30000,
      'Invalid latency report.',
    )
    return { from, to, ms }
  })
  return {
    state: 'member',
    members,
    revision,
    proposals,
    reports,
    sealed: snapshot.sealed,
    needed: majority(members.length),
  } as const
}
