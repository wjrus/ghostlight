import assert from 'node:assert/strict'
import { generateKeyPairSync, privateDecrypt } from 'node:crypto'
import { test } from 'node:test'
import { newCloaks } from '../scripts/friend-identity.ts'
import type { Member } from '../scripts/friend-routes.ts'
import {
  envelope,
  handle,
  membership,
  newRegister,
  proposalId,
  review,
  vote,
  type Action,
  type Register,
} from '../scripts/friend-votes.ts'

// Use the production key size and signature format without writing keys to disk.
const peers = Array.from('abcde', (label, i) => {
  const { privateKey, publicKey } = generateKeyPairSync('rsa', { modulusLength: 3072 })
  const member: Member = {
    name: label + '.example.org',
    sid: '1A' + i,
    key: publicKey.export({ type: 'spki', format: 'der' }).toString('base64'),
  }
  return { member, key: Buffer.from(privateKey.export({ type: 'pkcs8', format: 'pem' })) }
})
type Peer = (typeof peers)[number]
const [a, b, c, d, e] = peers
const coordinator = a.member.name
const now = Date.UTC(2026, 0, 1)
const status = { type: 'status' } as const
const request = { type: 'request' } as const

function send(db: Register, sender: Peer, action: Action, at = now) {
  return handle(db, envelope(coordinator, sender.member, sender.key, action, at), at)
}
function view(db: Register, who = a, at = now) {
  const result = review(send(db, who, status, at), coordinator, who.member)
  assert.equal(result.state, 'member')
  return result
}
function apply(db: Register, who: Peer, id: string, yes = true) {
  return send(db, who, vote(who.key, id, yes))
}
function requestId(db: Register, who: Peer) {
  assert.deepEqual(send(db, who, request), { state: 'pending' })
  const proposal = view(db).proposals.find((p) => p.member.name === who.member.name)
  assert.ok(proposal)
  return proposal.id
}
function network(count: number) {
  const db = newRegister(a.member, newCloaks())
  for (let i = 1; i < count; i++) {
    const id = requestId(db, peers[i])
    for (const voter of peers.slice(0, Math.floor(i / 2) + 1)) apply(db, voter, id)
  }
  return db
}
function receiveKeys(peer: Peer, sealed: string) {
  return privateDecrypt(
    { key: peer.key, oaepHash: 'sha256' },
    Buffer.from(sealed, 'base64'),
  ).toString()
}

test('a signed join request waits for the founder and exposes no membership or secrets', () => {
  const db = network(1)
  assert.deepEqual(send(db, b, status), { state: 'outside' })
  const id = requestId(db, b)
  assert.equal(requestId(db, b), id)
  assert.deepEqual(send(db, b, status), { state: 'pending' })
  const before = view(db)
  assert.equal(before.needed, 1)
  assert.equal(before.proposals.length, 1)
  assert.equal(before.proposals[0].yes, 0)
  assert.throws(() => apply(db, b, id))
  apply(db, a, id)
  const accepted = view(db, b)
  assert.equal(accepted.revision, id)
  assert.deepEqual(accepted.members, [a.member, b.member])
  assert.equal(accepted.proposals.length, 0)
  assert.ok(receiveKeys(b, accepted.sealed) === JSON.stringify(db.cloaks))
  assert.deepEqual(membership(a.member, db.history, before.revision).members, accepted.members)
})

test('each admission needs a strict majority of the previous membership, including 2/2, 2/3 and 3/4', () => {
  const db = network(2)
  for (const [candidate, needed, approvers] of [
    [c, 2, [a, b]],
    [d, 2, [b, c]],
    [e, 3, [b, c, d]],
  ] as const) {
    const id = requestId(db, candidate)
    const before = view(db)
    assert.equal(before.needed, needed)
    if (needed < before.members.length) apply(db, a, id, false)
    for (const [index, peer] of approvers.entries()) {
      const current = view(db, peer)
      assert.equal(current.revision, before.revision)
      assert.equal(current.proposals[0].yes, index)
      assert.equal(current.proposals[0].voted, false)
      apply(db, peer, id)
    }
    assert.equal(view(db, candidate).revision, id)
    assert.equal(Object.keys(db.history.at(-1)!.proof).length, needed)
  }
})

test('ties reject a proposal and a new request cannot reuse a previous yes', () => {
  for (const count of [2, 4]) {
    const db = network(count)
    const before = view(db)
    const id = requestId(db, e)
    for (let i = 0; i < count; i++) apply(db, peers[i], id, i < count / 2)
    const after = view(db)
    assert.equal(after.revision, before.revision)
    assert.equal(after.proposals.length, 0)
    assert.deepEqual(send(db, e, status), { state: 'outside' })
    assert.notEqual(requestId(db, e), id)
    assert.throws(() => apply(db, a, id))
  }
})

test('the envelope binds the coordinator, sender, action and time, and outsiders cannot participate', () => {
  const db = network(2)
  const signed = envelope(coordinator, c.member, c.key, request, now)
  for (const invalid of [
    { ...signed, at: now + 1 },
    { ...signed, sender: d.member },
    { ...signed, action: status },
    envelope(b.member.name, c.member, c.key, request, now),
    envelope(coordinator, c.member, d.key, request, now),
  ])
    assert.throws(() => handle(db, invalid, now))
  for (const skew of [-90_000, 90_000]) assert.throws(() => handle(db, signed, now + skew))
  assert.throws(() => send(db, c, { type: 'remove', name: b.member.name }))
  assert.throws(() => send(db, c, { type: 'report', reports: [] }))
  for (const member of [
    { ...c.member, sid: b.member.sid },
    { ...c.member, name: b.member.name },
    { ...c.member, name: 'local.internal' },
  ])
    assert.throws(() => send(db, { member, key: c.key }, request))
  assert.throws(() => send(db, { member: { ...c.member, key: b.member.key }, key: b.key }, request))
  assert.equal(db.pending.length, 0)
})

test('a fresh envelope cannot disguise a forged ballot, changed choice, duplicate or expired vote', () => {
  const db = network(2)
  const id = requestId(db, c)
  const negative = vote(b.key, id, false)
  assert.equal(negative.type, 'vote')
  assert.throws(() => send(db, b, { ...negative, yes: true }))
  assert.throws(() => send(db, b, vote(a.key, id, true)))
  const signed = envelope(coordinator, a.member, a.key, vote(a.key, id, true), now)
  handle(db, signed, now)
  assert.throws(() => handle(db, signed, now))
  assert.throws(() => apply(db, a, id, false))
  const pending = view(db).proposals[0]
  assert.equal(pending.yes, 1)
  assert.ok(pending.voted)
  assert.throws(() => send(db, b, vote(b.key, id, true), pending.expires + 1))
  assert.deepEqual(send(db, c, status, pending.expires + 1), { state: 'outside' })
})

test('changing the electorate invalidates outstanding votes and changes the proposal ID', () => {
  const db = network(2)
  const first = requestId(db, c)
  const second = requestId(db, d)
  apply(db, b, second)
  apply(db, a, first)
  apply(db, b, first)
  const pending = view(db, b).proposals[0]
  assert.notEqual(pending.id, second)
  assert.equal(pending.yes, 0)
  assert.equal(pending.voted, false)
  assert.throws(() => apply(db, a, second))
  apply(db, b, pending.id)
  apply(db, c, pending.id)
  assert.equal(view(db, d).members.length, 4)
})

test('membership proofs reject altered candidates, reused signatures, rollback and forks', () => {
  const db = network(3)
  const { revision } = view(db)
  const snapshot = send(db, a, status)
  assert.equal(snapshot.state, 'member')
  assert.throws(() => review(snapshot, b.member.name, a.member))
  assert.throws(() => review(snapshot, coordinator, d.member))
  assert.throws(() => membership(a.member, db.history.slice(0, 1), revision))
  assert.throws(() => membership(a.member, network(3).history, revision))
  for (const mutate of [
    (entry: Register['history'][number]) => {
      entry.member = d.member
    },
    (entry: Register['history'][number]) => {
      entry.expires++
    },
    (entry: Register['history'][number]) => {
      entry.kind = 'remove'
    },
    (entry: Register['history'][number]) => {
      entry.proof[b.member.sid] = entry.proof[a.member.sid]
    },
    (entry: Register['history'][number]) => {
      delete entry.proof[b.member.sid]
    },
  ]) {
    const altered = structuredClone(snapshot)
    mutate(altered.history[1])
    assert.throws(() => review(altered, coordinator, a.member))
  }
})

test('a new member verifies paged history and resumes from a recent or current checkpoint', () => {
  const db = network(2)
  function approve(...voters: Peer[]) {
    const { revision } = membership(a.member, db.history)
    const id = proposalId(revision, db.pending[0])
    for (const voter of voters) apply(db, voter, id)
  }
  for (let i = 0; i < 6; i++) {
    send(db, a, { type: 'remove', name: b.member.name })
    approve(a, b)
    send(db, b, request)
    approve(a)
  }
  assert.equal(db.history.length, 13)
  send(db, c, request)
  const page = (since?: string) =>
    handle(db, envelope(coordinator, b.member, b.key, status, now, since), now)
  const first = page()
  assert.equal(first.state, 'more')
  assert.deepEqual(first.history, db.history.slice(0, 8))
  for (const field of ['sealed', 'pending', 'reports']) assert.ok(!(field in first))
  const checkpoint = review(first, coordinator, b.member)
  assert.equal(checkpoint.state, 'more')
  // B is absent at decision eight. Only the last page needs to include B.
  assert.deepEqual(checkpoint.members, [a.member])
  const last = page(checkpoint.revision)
  assert.equal(last.state, 'member')
  assert.deepEqual(last.history, db.history.slice(8))
  const verified = review(last, coordinator, b.member, checkpoint)
  assert.equal(verified.state, 'member')
  assert.deepEqual(verified.members, [a.member, b.member])
  assert.equal(verified.proposals[0].member.name, c.member.name)
  assert.ok(receiveKeys(b, verified.sealed) === JSON.stringify(db.cloaks))
  for (const count of [5, 12, 13]) {
    const base = membership(a.member, db.history.slice(0, count))
    const reply = page(base.revision)
    assert.equal(reply.state, 'member')
    assert.deepEqual(reply.history, db.history.slice(count))
    const resumed = review(reply, coordinator, b.member, base)
    assert.equal(resumed.state, 'member')
    assert.equal(resumed.revision, verified.revision)
    assert.deepEqual(resumed.members, verified.members)
    assert.deepEqual(resumed.proposals, verified.proposals)
    assert.ok(receiveKeys(b, resumed.sealed) === JSON.stringify(db.cloaks))
  }
  assert.throws(() =>
    review({ ...first, history: first.history.slice(0, 7) }, coordinator, b.member),
  )
  assert.throws(() => review({ ...first, history: db.history.slice(0, 9) }, coordinator, b.member))
  assert.throws(() => review(last, coordinator, b.member))
  assert.throws(() => review(last, coordinator, b.member, verified))
  const impostor = { ...a.member, key: c.member.key }
  assert.throws(() => review({ ...last, founder: impostor }, coordinator, b.member, checkpoint))
})

test('checkpoint requests reject an unknown revision and bind the cursor to the signature', () => {
  const db = network(3)
  const initial = membership(a.member, []).revision
  const current = view(db).revision
  const signed = envelope(coordinator, a.member, a.key, status, now, initial)
  assert.throws(() => handle(db, { ...signed, since: current }, now))
  assert.throws(() => handle(db, { ...signed, since: undefined }, now))
  for (const since of ['', '0'.repeat(64), view(network(3)).revision])
    assert.throws(() => handle(db, envelope(coordinator, a.member, a.key, status, now, since), now))
})

test('a voted removal rotates cloaks, excludes the former member and preserves the founder', () => {
  const db = network(3)
  const checkpoint = membership(a.member, db.history)
  for (const state of ['pending', 'outside']) {
    assert.throws(() => review({ state }, coordinator, c.member, checkpoint))
  }
  const previous = [...db.cloaks]
  assert.throws(() => send(db, c, { type: 'remove', name: coordinator }))
  assert.throws(() => send(db, c, { type: 'remove', name: e.member.name }))
  send(db, b, { type: 'remove', name: c.member.name })
  const change = view(db).proposals[0]
  assert.equal(change.kind, 'remove')
  apply(db, b, change.id)
  assert.ok(previous.every((key, i) => key === db.cloaks[i]))
  assert.deepEqual(apply(db, c, change.id), { state: 'outside' })
  assert.ok(db.cloaks.every((key) => !previous.includes(key)))
  assert.deepEqual(send(db, c, status), { state: 'outside' })
  const removed = handle(
    db,
    envelope(coordinator, c.member, c.key, status, now, checkpoint.revision),
    now,
  )
  assert.equal(removed.state, 'removed')
  assert.ok(!('sealed' in removed))
  const verified = review(removed, coordinator, c.member, checkpoint)
  assert.equal(verified.state, 'removed')
  assert.deepEqual(verified.members, [a.member, b.member])
  assert.throws(() => review({ ...removed, history: [] }, coordinator, c.member, checkpoint))
  assert.throws(() =>
    handle(
      network(1),
      envelope(coordinator, c.member, c.key, status, now, checkpoint.revision),
      now,
    ),
  )
  assert.throws(() => send(db, c, { type: 'remove', name: b.member.name }))
  for (const peer of [a, b]) {
    const active = view(db, peer)
    assert.deepEqual(active.members, [a.member, b.member])
    assert.ok(receiveKeys(peer, active.sealed) === JSON.stringify(db.cloaks))
  }
})

test('approval binds a separate DNS-only link address to its IRC server identity', () => {
  const db = network(1)
  const peer = { ...b, member: { ...b.member, linkHost: 'irc.b.example.org' } }
  assert.throws(() =>
    send(db, { ...b, member: { ...b.member, linkHost: 'private.local' } }, request),
  )
  const id = requestId(db, peer)
  apply(db, a, id)
  assert.equal(view(db, peer).members[1].linkHost, peer.member.linkHost)
  assert.deepEqual(send(db, b, status), { state: 'outside' })
  const change = db.history[0]
  change.member.linkHost = 'other.example.org'
  assert.throws(() => membership(a.member, db.history))
})

test('timing reports are attributed to the signer, validated and expired', () => {
  const db = network(3)
  const report = { from: b.member.name, to: c.member.name, ms: 22 }
  const action = (...reports: (typeof report)[]): Action => ({ type: 'report', reports })
  send(db, a, action(report))
  send(db, a, action({ ...report, ms: 35 }), now - 1)
  for (const invalid of [
    action(report, report),
    action({ ...report, to: a.member.name }),
    action({ ...report, to: d.member.name }),
    action({ ...report, ms: 0 }),
    action({ ...report, ms: 1.5 }),
    action({ ...report, ms: 30_001 }),
  ])
    assert.throws(() => send(db, a, invalid))
  assert.deepEqual(view(db, b).reports, [{ ...report, from: a.member.name }])
  assert.deepEqual(view(db, b, now + 600_001).reports, [])
})
