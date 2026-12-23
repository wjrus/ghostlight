import assert from 'node:assert/strict'
import { once } from 'node:events'
import { mkdtempSync, rmSync } from 'node:fs'
import { createServer, type RequestListener } from 'node:http'
import { text } from 'node:stream/consumers'
import { test, type TestContext } from 'node:test'
import type { Friends } from '../contract.ts'
import { friendChange } from '../server/hosting.ts'
import { json } from '../server/json.ts'
import { fixture } from './fixture.ts'

const self = { name: 'west.example.org', sid: '1AA', pin: Buffer.alloc(32, 1).toString('base64') }
const peer = {
  name: 'east.example.org',
  sid: '2BB',
  pin: Buffer.alloc(32, 2).toString('base64'),
  linkHost: 'irc.east.example.org',
}
const id = 'a'.repeat(64)
const snapshot: Friends = {
  mode: 'member',
  self,
  serverName: self.name,
  coordinator: self.name,
  stale: false,
  updatedAt: 1750000000000,
  needed: 2,
  live: [peer.name],
  members: [{ ...peer, route: 'preferred' }],
  proposals: [{ ...peer, kind: 'remove', yes: 1, no: 0, voted: false, id, expires: 1750000010000 }],
}

async function managed(t: TestContext, controller?: RequestListener) {
  const dir = mkdtempSync('/tmp/ghostlight-friend-owner-')
  const hostingSocket = dir + '/hosting.sock'
  const settings = {
    enabled: true,
    signup: true,
    daemon: 'unrealircd',
    friends: false,
    serverName: self.name,
    clients: 0,
    url: 'https://west.example.org/chat',
  }
  const gateway = createServer((request, response) => {
    assert.equal(request.url, '/hosting')
    assert.equal(request.method, 'GET')
    json(response, settings)
  })
  const service = controller && createServer(controller)
  t.after(() => {
    gateway.close()
    service?.close()
    rmSync(dir, { recursive: true, force: true })
  })
  await once(gateway.listen(hostingSocket), 'listening')
  if (service) await once(service.listen(dir + '/friends.sock'), 'listening')
  const app = await fixture({ hostingSocket })
  t.after(app.stop)
  return { ...app, settings, cookie: await app.login() }
}

test('Friends requires an active owner, same origin and a password for changes, with no credentials on the control socket', async (t) => {
  const changes: unknown[] = []
  const { http, password, cookie, settings } = await managed(t, async (req, res) => {
    assert.equal(req.url, '/friends')
    assert.ok(
      !req.headers.cookie &&
        !req.headers.authorization &&
        !req.headers.origin &&
        !req.headers['x-ghostlight-session'],
    )
    changes.push(req.method === 'GET' ? 'read' : JSON.parse(await text(req)))
    const privateFields = { key: 'private', cloaks: ['private'], signature: 'private' }
    json(res, {
      ...snapshot,
      ...privateFields,
      self: { ...self, ...privateFields },
      members: [{ ...snapshot.members[0], ...privateFields }],
      proposals: [{ ...snapshot.proposals[0], ...privateFields }],
    })
  })
  const vote = { action: 'vote', id, yes: false }
  assert.equal((await http('friends')).status, 401)
  assert.equal((await http('friends', { ...vote, password })).status, 401)
  assert.equal(
    (await http('friends', { ...vote, password }, cookie, { Origin: 'https://other.example.org' }))
      .status,
    403,
  )
  assert.equal(
    (await http('friends', undefined, cookie, { 'Sec-Fetch-Site': 'cross-site' })).status,
    403,
  )
  assert.equal((await http('friends', { ...vote, password: 'incorrect' }, cookie)).status, 403)
  assert.equal((await http('friends', { ...vote, password, yes: 'no' }, cookie)).status, 400)
  settings.daemon = 'ergo'
  assert.equal((await http('friends', { action: 'enable', password }, cookie)).status, 422)
  assert.deepEqual(changes, [])
  settings.daemon = 'unrealircd'
  const read = await http('friends', undefined, cookie)
  assert.equal(read.status, 200)
  assert.deepEqual(read.json, snapshot)
  const write = await http(
    'friends',
    { ...vote, password, coordinator: 'other.example.org', signature: 'private' },
    cookie,
  )
  assert.equal(write.status, 200)
  assert.deepEqual(write.json, snapshot)
  assert.deepEqual(changes, ['read', vote])
})

test('owners can see an incompatible daemon before entering a password', async (t) => {
  const disabled = { mode: 'disabled', serverName: self.name, members: [], proposals: [] }
  const { http, cookie, settings } = await managed(t, (_req, res) => json(res, disabled))
  settings.daemon = 'inspircd'
  assert.deepEqual((await http('friends', undefined, cookie)).json, {
    ...disabled,
    needsUnreal: true,
  })
  settings.daemon = 'unrealircd'
  assert.deepEqual((await http('friends', undefined, cookie)).json, disabled)
})

test('only approved commands and bare public hostnames reach the friend controller', () => {
  for (const action of ['enable', 'disable', 'cancel'])
    assert.deepEqual(friendChange({ action, name: 'ignored' }), { action })
  for (const action of ['request', 'remove'])
    assert.deepEqual(friendChange({ action, name: ' East.Example.org ', extra: true }), {
      action,
      name: peer.name,
    })
  for (const name of [
    'private.local',
    'localhost',
    '127.0.0.1',
    'https://east.example.org',
    'east.example.org:6900',
    'east.example.org/path',
    'east.example.org\n',
    'a'.repeat(60) + '.org',
  ])
    assert.throws(() => friendChange({ action: 'request', name }))
  assert.throws(() => friendChange({ action: 'vote', id: 'old', yes: true }))
  assert.throws(() => friendChange({ action: 'report' }))
})

test('an absent controller distinguishes legacy links from unconfigured hosting without forwarding commands', async (t) => {
  const { http, cookie, password, settings } = await managed(t)
  for (const mode of ['unavailable', 'legacy']) {
    settings.friends = mode === 'legacy'
    assert.deepEqual((await http('friends', undefined, cookie)).json, {
      mode,
      serverName: self.name,
      members: [],
      proposals: [],
    })
  }
  assert.equal((await http('friends', { action: 'disable', password }, cookie)).status, 403)
  const app = await fixture()
  t.after(app.stop)
  const owner = await app.login()
  assert.equal((await app.http('friends', undefined, owner)).status, 404)
  assert.equal(
    (await app.http('friends', { action: 'enable', password: app.password }, owner)).status,
    404,
  )
})

test('invalid friend data, oversized replies and controller errors stay private', async (t) => {
  let status = 200
  let data: unknown
  const { http, cookie } = await managed(t, (_req, res) => json(res, data, status))
  for (const fields of [
    { members: [{ ...peer, route: 'private' }] },
    { live: ['bad private name'] },
    { updatedAt: Number.MAX_SAFE_INTEGER },
    { proposals: [{ ...snapshot.proposals[0], expires: Number.MAX_SAFE_INTEGER }] },
    { proposals: [{ ...snapshot.proposals[0], id: 'private' }] },
    { self: { ...self, pin: 'private' } },
    { mode: 'private' },
    { extra: 'private'.repeat(10000) },
  ]) {
    data = { ...snapshot, ...fields }
    const result = await http('friends', undefined, cookie)
    assert.ok(result.status === 502 || result.status === 503)
    assert.doesNotMatch(result.raw, /private/)
  }
  data = { error: 'private' }
  for (status of [400, 403, 409, 422, 429, 502, 503, 504]) {
    const result = await http('friends', undefined, cookie)
    assert.equal(result.status, status)
    assert.doesNotMatch(result.raw, /private/)
  }
})

test('revoking the owner session while awaiting a friend response hides the roster', async (t) => {
  const started = Promise.withResolvers<void>()
  const release = Promise.withResolvers<void>()
  const { http, cookie } = await managed(t, async (_req, res) => {
    started.resolve()
    await release.promise
    json(res, snapshot)
  })
  const inFlight = http('friends', undefined, cookie)
  await started.promise
  await http('logout', {}, cookie)
  release.resolve()
  assert.equal((await inFlight).status, 401)
})
