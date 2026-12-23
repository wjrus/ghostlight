import assert from 'node:assert/strict'
import { createHash, generateKeyPairSync } from 'node:crypto'
import { test } from 'node:test'
import { linkBlocks, routes, type Member, type Report } from '../scripts/friend-routes.ts'

const members = Array.from('abcdefghi', (label, i) => ({
  name: label + '.example.test',
  sid: '1A' + i,
  key: generateKeyPairSync('ed25519')
    .publicKey.export({ format: 'der', type: 'spki' })
    .toString('base64'),
}))
const [a, b, c, d, e] = members

function pair(x: Member, y: Member, ms: number, reverse = ms): Report[] {
  return [
    { from: x.name, to: y.name, ms },
    { from: y.name, to: x.name, ms: reverse },
  ]
}

test('directional averages produce a minimum tree with one upstream at each noncentral member', () => {
  // A-B-C-D-E costs 10+4+5+4. B-D would look cheapest using only B's report.
  const reports = [
    ...pair(a, b, 10),
    ...pair(a, c, 20),
    ...pair(a, d, 17),
    ...pair(a, e, 26),
    ...pair(b, c, 4),
    ...pair(b, d, 1, 29),
    ...pair(b, e, 25),
    ...pair(c, d, 5),
    ...pair(c, e, 22),
    ...pair(d, e, 4),
  ]
  const group = [a, b, c, d, e]
  const plan = (node: Member) => routes(node.name, group, reports)
  for (const [i, node] of group.entries()) {
    assert.deepEqual(plan(node), routes(node.name, group.toReversed(), reports.toReversed()))
    const upstream = plan(node).filter((r) => r.primary && r.dial)
    const parent = [b, c, undefined, c, d][i]
    assert.deepEqual(
      upstream.map((r) => r.peer),
      parent ? [parent] : [],
    )
  }
  // D dials C, then B as backup. E's cheaper incoming link doesn't preempt either.
  assert.deepEqual(
    plan(d).map((r) => r.peer),
    [c, b, e, a],
  )
  assert.deepEqual(
    plan(a).map((r) => r.peer),
    [b, d, c, e],
  )
})

test('missing measurements retain connectivity with stable tie breaks and one dialer per pair', () => {
  assert.deepEqual(routes(a.name, [a], []), [])
  const partial = [...pair(a, b, 30_000), ...pair(b, c, 25_000), pair(a, c, 1)[0]]
  const plan = routes(a.name, [a, b, c], partial)
  assert.deepEqual(
    plan.filter((r) => r.primary).map((r) => r.peer),
    [b],
  )
  for (const node of members) {
    const result = routes(node.name, members.toReversed(), [])
    assert.deepEqual(result, routes(node.name, members, []))
    assert.equal(result.length, 8)
    for (const { peer, dial, primary } of result) {
      const reverse = routes(peer.name, members, []).find((r) => r.peer.name === node.name)
      assert.ok(reverse)
      assert.notEqual(reverse.dial, dial)
      assert.equal(reverse.primary, primary)
      assert.equal(primary, node === a || peer === a)
    }
  }
})

test('a one-way TLS route dials from the reachable direction even at the tree center', () => {
  for (const report of pair(a, b, 5)) {
    for (const peer of [a, b]) {
      assert.equal(routes(peer.name, [a, b], [report])[0].dial, report.from === peer.name)
    }
  }
})

test('each link pins its peer and only the dialer uses a resolved IP', () => {
  const group = [a, b]
  const addresses = new Map([
    [a.name, '192.0.2.8'],
    [b.name, '192.0.2.9'],
  ])
  for (const [local, peer] of [
    [a, b],
    [b, a],
  ]) {
    const [block] = linkBlocks(local.name, group, [], addresses)
    const pin = createHash('sha256').update(Buffer.from(peer.key, 'base64')).digest('base64')
    assert.ok(block.startsWith('link ' + peer.name + ' {'))
    assert.ok(block.includes('password "' + pin + '" { spkifp; }'))
    assert.match(block, /incoming \{ mask \*; \}/)
    assert.match(block, /hub \*;\s+class friends;/)
    assert.doesNotMatch(block, /leaf-depth|hostname \w+\.example\.test/)
    if (local === a) assert.doesNotMatch(block, /outgoing/)
    else assert.ok(block.includes('hostname 192.0.2.8; port 6900; options { tls; autoconnect; }'))
  }
  assert.doesNotMatch(linkBlocks(b.name, group, [], new Map())[0], /outgoing/)
  for (const invalid of ['peer.example.test', 'fe80::1%en0', '192.0.2.9; port 1234'])
    assert.throws(() => linkBlocks(b.name, group, [], new Map([[a.name, invalid]])))
})

test('ambiguous membership and invalid directional measurements fail closed', () => {
  assert.throws(() => routes(c.name, [a, b], []))
  for (const field of ['name', 'sid', 'key'] as const)
    assert.throws(() => routes(a.name, [a, { ...b, [field]: a[field] }], []))
  assert.throws(() => linkBlocks(a.name, [a, { ...b, name: 'b; include bogus' }], [], new Map()))
  for (const ms of [0, 1.5, 30_001, NaN])
    assert.throws(() => routes(a.name, [a, b], pair(a, b, ms)))
  assert.throws(() => routes(a.name, [a, b], [...pair(a, b, 20), ...pair(a, b, 15)]))
})
