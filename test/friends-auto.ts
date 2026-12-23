// scripts/verify-friends supplies two fresh peer identities and a private
// Docker bridge. Only coordinator HTTPS and public address discovery are
// substituted. The actual server connections use UnrealIRCd on both ends.
import assert from 'node:assert/strict'
import { chmodSync, copyFileSync, readFileSync, renameSync } from 'node:fs'
import { isIPv4 } from 'node:net'
import { coordinate, operate } from '../scripts/friend-network.ts'
import { membership, proposalId, type Register } from '../scripts/friend-votes.ts'

const dir = process.argv[2]
assert.match(dir, /^\/tmp\/ghostlight-friends\.[A-Za-z0-9]{8}\/auto$/)
const hub = dir + '/hub-private'
const leaf = dir + '/leaf-private'
function address(role: string) {
  const ip = readFileSync(dir + '/' + role + '.ip', 'utf8').trim()
  assert.ok(isIPv4(ip))
  return ip
}
function publish(role: string, file: string, target = file) {
  const path = dir + '/' + role + '/' + target
  copyFileSync(dir + '/' + role + '-private/' + file, path + '.new')
  chmodSync(path + '.new', 0o644)
  renameSync(path + '.new', path)
}

let reachable = false
const transport = {
  async exchange(host: string, input: unknown) {
    assert.equal(host, 'hub.example.org')
    return coordinate(hub, input)
  },
  async probe({ name }: { name: string }) {
    assert.match(name, /^(hub|leaf)\.example\.org$/)
    if (reachable) return { address: address(name.split('.')[0]), ms: 10 }
  },
}

await operate(leaf, 'request', [], transport)
const db: Register = JSON.parse(readFileSync(hub + '/register.json', 'utf8'))
assert.equal(db.pending.length, 1)
assert.equal(db.pending[0].member.name, 'leaf.example.org')
const { revision } = membership(db.founder, db.history)
await operate(hub, 'vote', [proposalId(revision, db.pending[0]), 'yes'], transport)

// Install membership first, while neither site has a usable dial address.
for (const role of ['hub', 'leaf']) {
  await operate(dir + '/' + role + '-private', 'sync', [], transport)
  const config = readFileSync(dir + '/' + role + '-private/links.conf', 'utf8')
  assert.ok(config.includes('spkifp;') && !config.includes('outgoing {'))
  publish(role, 'links.conf')
  publish(role, 'restart')
}

// Stage the first usable route. The TLS test publishes it once both guests
// have registered, so any unexpected daemon restart fails the exchange.
reachable = true
for (const peer of [hub, leaf]) await operate(peer, 'sync', [], transport)
const next = readFileSync(leaf + '/links.conf', 'utf8')
assert.ok(next.includes('hostname ' + address('hub') + '; port 6900;'))
assert.ok(readFileSync(leaf + '/restart').equals(readFileSync(dir + '/leaf/restart')))
publish('leaf', 'links.conf', 'links.next')
