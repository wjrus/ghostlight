import assert from 'node:assert/strict'
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  utimesSync,
  writeFileSync,
} from 'node:fs'
import { join } from 'node:path'
import { test, type TestContext } from 'node:test'
import type { FriendChange } from '../contract.ts'
import { initializePeer } from '../scripts/friend-network.ts'
import { startFriends } from '../scripts/friend-service.ts'
import { friends } from '../server/hosting.ts'

// Use the real owner sockets, signed requests and generated IRC configuration.
// Only the peer transport and the daemon's observation file are synthetic.
function network(t: TestContext) {
  const root = mkdtempSync('/tmp/ghostlight-managed-')
  const services = new Map<string, Awaited<ReturnType<typeof startFriends>>>()
  const offline = new Set<string>()
  const probes = new Set<string>()
  t.after(async () => {
    await Promise.all(Array.from(services.values(), (service) => service.close()))
    rmSync(root, { recursive: true, force: true })
  })
  const transport = {
    async exchange(host: string, input: unknown) {
      const service = services.get(host)
      if (!service || offline.has(host)) throw new Error('private transport failure')
      return service.peer(structuredClone(input))
    },
    async probe(peer: { name: string }) {
      probes.add(peer.name)
      return { address: '192.0.2.10', ms: 10 }
    },
  }
  async function start(label: string, sid?: string) {
    const name = label + '.example.org'
    const linkHost = 'irc.' + name
    function dir(child: string) {
      const path = join(root, label + '-' + child)
      mkdirSync(path, { mode: 0o700 })
      return path
    }
    const options = {
      name,
      origin: 'https://' + name,
      linkHost,
      data: dir('data'),
      runtime: dir('runtime'),
      status: dir('status'),
      control: dir('control'),
    }
    // Assign distinct SIDs to multi-server fixtures to avoid random collisions.
    if (sid) initializePeer(join(options.data, 'identity'), ['peer', name, sid], linkHost)
    const service = await startFriends(options, transport)
    services.set(name, service)
    const owner = async (change?: FriendChange) => {
      const result = await friends(join(options.control, 'hosting.sock'), change)
      assert.ok(
        !/PRIVATE KEY|192\.0\.2\.|"(?:cloaks|key|signature|sealed|proof|address)"\s*:/.test(
          JSON.stringify(result),
        ),
      )
      return result
    }
    return {
      ...options,
      owner,
      async restart(origin = options.origin) {
        await services.get(name)!.close()
        services.set(name, await startFriends({ ...options, origin }, transport))
      },
      refresh: service.refresh,
      enable: () => owner({ action: 'enable' }),
      request: (name: string) => owner({ action: 'request', name }),
      vote: (id: string, yes = true) => owner({ action: 'vote', id, yes }),
      config: () => readFileSync(join(options.runtime, 'links.conf'), 'utf8'),
    }
  }
  return { start, offline, probes }
}

test('managed linking starts disabled and retains its identity across disable and re-enable', async (t) => {
  const { start } = network(t)
  const west = await start('west')
  const marker = join(west.runtime, 'enabled')
  assert.equal((await west.owner()).mode, 'disabled')
  assert.ok(!existsSync(marker))
  await assert.rejects(west.request('east.example.org'), { status: 403 })
  const first = await west.enable()
  assert.equal(first.mode, 'alone')
  assert.equal(first.self?.name, west.name)
  assert.equal(first.self?.linkHost, west.linkHost)
  assert.equal(readFileSync(marker, 'utf8'), '1\n')
  await assert.rejects(west.enable(), { status: 409 })
  await assert.rejects(west.request(west.name), { status: 400 })
  assert.equal((await west.owner({ action: 'disable' })).mode, 'disabled')
  assert.ok(!existsSync(marker))
  assert.deepEqual((await west.enable()).self, first.self)
  writeFileSync(join(west.data, 'identity', '.voting'), '1234\n')
  await west.restart()
  const restarted = await west.owner()
  assert.deepEqual(restarted.self, first.self)
  assert.ok(!restarted.stale)
  await west.restart('https://elsewhere.example.org')
  assert.equal((await west.owner()).mode, 'unavailable')
  assert.ok(!existsSync(marker))
  await assert.rejects(west.enable(), { status: 422 })
})

test('cancelling and declining requests never grant membership or trigger a probe', async (t) => {
  const { start, probes, offline } = network(t)
  const west = await start('west', '1AA')
  const east = await start('east', '2BB')
  await west.enable()
  await east.enable()
  const standalone = east.config()
  assert.equal((await east.request(west.name)).mode, 'pending')
  assert.ok(east.config() === standalone)
  const [first] = (await west.owner()).proposals
  assert.equal(first.name, east.name)
  assert.equal((await east.owner({ action: 'cancel' })).mode, 'alone')
  assert.ok(east.config() === standalone)
  assert.deepEqual((await west.owner()).proposals, [])
  await east.request(west.name)
  const [second] = (await west.owner()).proposals
  assert.notEqual(first.id, second.id)
  await assert.rejects(west.vote(first.id), { status: 409 })
  assert.deepEqual((await west.vote(second.id, false)).proposals, [])
  await east.refresh()
  assert.equal((await east.owner()).mode, 'outside')
  offline.add(west.name)
  assert.equal((await east.owner({ action: 'cancel' })).mode, 'alone')
  assert.equal(probes.size, 0)
})

test('managed admission, live links, offline recovery and removal follow the elected roster', async (t) => {
  const { start, offline, probes } = network(t)
  const west = await start('west', '1AA')
  const east = await start('east', '2BB')
  const south = await start('south', '3CC')
  await west.enable()
  await east.enable()
  await south.enable()
  await east.request(west.name)
  const solo = await west.owner()
  assert.equal(solo.needed, 1)
  const pair = await west.vote(solo.proposals[0].id)
  assert.equal(pair.mode, 'member')
  assert.deepEqual(
    pair.members.map((m) => m.name),
    [east.name],
  )
  assert.equal(pair.needed, 2)
  // The approval landed before the pending screen could refresh.
  await assert.rejects(east.owner({ action: 'cancel' }), { status: 409 })
  await east.refresh()
  assert.equal((await east.owner()).mode, 'member')
  assert.ok(probes.has(east.linkHost))
  const pending = await south.request(west.name)
  assert.equal(pending.mode, 'pending')
  assert.deepEqual(pending.members, [])
  const [add] = (await west.owner()).proposals
  assert.equal(add.kind, 'add')
  assert.equal(add.name, south.name)
  const first = await west.vote(add.id)
  assert.equal(first.proposals[0].yes, 1)
  assert.equal(first.proposals[0].voted, true)
  await assert.rejects(west.vote(add.id), { status: 409 })
  await east.refresh()
  assert.equal((await east.owner()).proposals[0].voted, false)
  assert.ok(!probes.has(south.linkHost))
  assert.ok(!east.config().includes(south.name))
  const trio = await east.vote(add.id)
  assert.deepEqual(trio.members.map((m) => m.name).sort(), [south.name, west.name])
  assert.equal(trio.needed, 2)
  assert.ok(east.config().includes('link ' + south.name + ' {'))
  await south.refresh()
  assert.equal((await south.owner()).mode, 'member')
  assert.equal(trio.live, undefined)
  const observations = join(east.status, 'friend-links')
  const names = [east.name, west.name, south.name]
  writeFileSync(observations, JSON.stringify(names))
  assert.deepEqual((await east.owner()).live, names)
  const old = new Date(Date.now() - 60_000)
  utimesSync(observations, old, old)
  assert.equal((await east.owner()).live, undefined)
  writeFileSync(observations, JSON.stringify([west.name]))
  assert.equal((await east.owner()).live, undefined)

  const before = east.config()
  offline.add(west.name)
  await east.refresh()
  const stale = await east.owner()
  assert.equal(stale.stale, true)
  assert.deepEqual(stale.members, trio.members)
  assert.ok(east.config() === before)
  offline.clear()
  await east.refresh()
  assert.ok(!(await east.owner()).stale)
  const [remove] = (await west.owner({ action: 'remove', name: south.name })).proposals
  assert.equal(remove.kind, 'remove')
  await west.vote(remove.id)
  assert.equal((await east.vote(remove.id)).members.length, 1)
  await south.refresh()
  assert.equal((await south.owner()).mode, 'outside')
  assert.ok(!east.config().includes(south.name))
  assert.ok(!south.config().includes(west.name))
  const standalone = await south.owner({ action: 'cancel' })
  assert.equal(standalone.mode, 'alone')
  assert.equal(standalone.coordinator, south.name)
})
