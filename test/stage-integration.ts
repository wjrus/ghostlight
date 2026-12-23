import assert from 'node:assert/strict'
import { randomBytes } from 'node:crypto'
import { once } from 'node:events'
import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { request, type IncomingMessage } from 'node:http'
import type { AddressInfo } from 'node:net'
import { join } from 'node:path'
import { test, type TestContext } from 'node:test'
import { getCACertificates, setDefaultCACertificates } from 'node:tls'
import type { Session, State } from '../contract.ts'
import { Accounts } from '../demo/accounts.ts'
import { createStage, registration } from '../demo/gateway.ts'
import { startEngine } from '../runner/main.ts'
import { seal } from '../server/seal.ts'
import type { Dial } from '../server/transport.ts'
import { api, fixture, network, origin } from './fixture.ts'
import { syntheticIRC } from './irc-server.ts'

const room = { networkId: 'stage', target: '#radio' }
const dm = { networkId: 'stage', target: 'bob' }
const proxy = '127.0.0.1'
const password = () => randomBytes(16).toString('hex')

async function setup(t: TestContext, managed = false) {
  let ip = '192.0.2.5'
  const directory = mkdtempSync('/tmp/ghostlight-stage-')
  const path = join(directory, 'accounts.sqlite')
  const previousSocket = process.env.STAGE_ENGINE_SOCKET
  const original = getCACertificates('default')
  const stage = await syntheticIRC()
  const stageDial =
    (ip: string, secure: boolean): Dial =>
    async (destination, signal) => {
      assert.equal(destination.host, 'irc.stage.test')
      assert.equal(destination.port, 6697)
      assert.equal(destination.tls, true)
      const socket = await stage.dial({ ...destination, host: 'irc.example.org' }, signal)
      socket.write(registration(ip, '0'.repeat(64), secure))
      return socket
    }
  process.env.STAGE_ENGINE_SOCKET = join(directory, 'guests.sock')
  const runner = startEngine(process.env.STAGE_ENGINE_SOCKET, true)
  await once(runner, 'listening')
  async function start() {
    const gateway = createStage(origin, undefined, proxy, {
      path,
      stageDial,
      control: managed ? directory : undefined,
    })
    await gateway.ready
    gateway.server.listen(0, proxy)
    await once(gateway.server, 'listening')
    return gateway
  }
  let gateway: ReturnType<typeof createStage>
  t.after(async () => {
    await gateway?.close()
    stage.stop()
    runner.close()
    await once(runner, 'close')
    if (previousSocket) process.env.STAGE_ENGINE_SOCKET = previousSocket
    else delete process.env.STAGE_ENGINE_SOCKET
    setDefaultCACertificates(original)
    rmSync(directory, { recursive: true, force: true })
  })
  gateway = await start()
  const identities = new Map<string, string>()
  async function call(
    route: string,
    body?: object,
    cookie = '',
    status = 200,
    identity = identities.get(cookie) ?? '',
  ) {
    const result = await api(gateway.server)(route, body, cookie, {
      'X-Real-IP': ip,
      'X-Ghostlight-Identity': identity,
    })
    assert.equal(
      result.status,
      status,
      route + ' ' + (result.status === status ? '' : result.raw.slice(0, 150)),
    )
    if (route !== 'logout' && result.cookie && status === 200) {
      const session = result.json as Session
      assert.ok(session.authenticated && session.stage?.identity && session.stage.localOnly)
      identities.set(result.cookie, session.stage.identity)
    }
    return result
  }
  async function wait(cookie: string, target = '#stage') {
    return t.waitFor(
      async () => {
        const state = (await call('state', undefined, cookie)).json as State
        assert.equal(state.networks.length, 1)
        const local = state.networks[0]
        assert.equal(local.status, 'online')
        assert.ok(local.chats.some((chat) => chat.target === target && chat.joined))
        return state
      },
      { timeout: 7000 },
    )
  }
  async function watch(cookie: string) {
    const req = request({
      host: proxy,
      port: (gateway.server.address() as AddressInfo).port,
      path: '/api/events?identity=' + identities.get(cookie),
      headers: { Host: new URL(origin).host, Origin: origin, Cookie: cookie, 'X-Real-IP': ip },
    })
    req.end()
    const [res] = (await once(req, 'response')) as [IncomingMessage]
    assert.equal(res.statusCode, 200)
    res.resume()
    await wait(cookie)
    return () => t.waitFor(() => assert.ok(res.readableEnded))
  }
  async function guest() {
    const { cookie } = await call('guest', {})
    await wait(cookie)
    return cookie
  }
  return {
    stage,
    path,
    call,
    watch,
    guest,
    wait,
    identities,
    directory,
    move: (address: string) => {
      ip = address
    },
    restart: async () => {
      await gateway.close()
      gateway = await start()
    },
    history: async (cookie: string, chat = dm) =>
      (await call('history?' + new URLSearchParams(chat), undefined, cookie)).raw,
  }
}

test(
  'The same workspace survives signup, sign-out, restart and password rotation',
  { timeout: 30000 },
  async (t) => {
    const { stage, guest, call, watch, restart, history, wait, path } = await setup(t)
    const profile = { name: 'Quinn', password: password() }
    await call('signup', profile, '', 401)
    const visitor = await guest()
    const closed = await watch(visitor)
    await call('input', { ...room, target: '#stage', text: '/join #radio' }, visitor)
    await wait(visitor, room.target)
    await call('query', dm, visitor)
    await call('input', { ...dm, text: 'private rehearsal' }, visitor)
    await t.waitFor(() => assert.ok(stage.received.includes('PRIVMSG bob :private rehearsal')))
    await call('preferences', { display: { seconds: true } }, visitor)
    const { cookie } = await call('signup', profile, visitor)
    assert.notEqual(cookie, visitor)
    await closed()
    await call('input', { ...dm, text: 'stale guest' }, visitor, 401)
    await t.waitFor(() => assert.ok(stage.received.includes('NICK Quinn')))
    assert.equal(stage.received.filter((line) => line.startsWith('WEBIRC ')).length, 1)
    assert.match(await history(cookie), /private rehearsal/)
    await call('logout', {}, cookie)
    stage.send(':bob!user@example.org PRIVMSG Quinn :after sign-out')
    const next = (await call('login', profile)).cookie
    await t.waitFor(async () => assert.match(await history(next), /after sign-out/))
    const replacement = password()
    const changed = await call(
      'password',
      { currentPassword: profile.password, password: replacement },
      next,
    )
    await call('state', undefined, next, 401)
    await restart()
    await call('state', undefined, changed.cookie, 401)
    await t.waitFor(() =>
      assert.equal(stage.received.filter((line) => line === 'JOIN #radio').length, 2),
    )
    stage.send(':bob!user@example.org PRIVMSG #radio :during restart')
    await call('login', profile, '', 401)
    profile.password = replacement
    const resumed = (await call('login', profile)).cookie
    const state = await wait(resumed, room.target)
    assert.equal(state.preferences.display?.seconds, true)
    await t.waitFor(async () => assert.match(await history(resumed, room), /during restart/))
    assert.match(await history(resumed), /private rehearsal/)
    await call('logout', { disconnect: true }, resumed)
    await restart()
    const db = new Accounts(path)
    assert.equal(db.resume().length, 0)
    db.close()
    assert.ok(!readFileSync(path).includes('private rehearsal'))
    const returned = (await call('login', profile)).cookie
    await wait(returned, room.target)
    assert.match(await history(returned), /after sign-out/)
  },
)

test('Public workspaces reject owner APIs, arbitrary networks and stale tabs, including after signup', async (t) => {
  const { call, guest, stage, history, identities } = await setup(t)
  const visitor = await guest()
  const other = await guest()
  const profile = { name: 'Riley', password: password() }
  for (const signedIn of [false, true]) {
    const cookie = signedIn ? (await call('signup', profile, visitor)).cookie : visitor
    for (const route of [
      'network',
      'remove',
      'certificate',
      'rename',
      'restore',
      'script',
      'trial',
      'load',
      'preview',
      'setup',
      'hosting',
      'passkey',
    ]) {
      await call(route, network, cookie, 403)
    }
    await call('input', { ...dm, text: '/server irc.example.org' }, cookie, 400)
    await call('input', { ...dm, text: '/nick Carol' }, cookie, 400)
    for (const text of ['/mode #STAGE +i', '//kick #stage bob', '/topic -#Stage']) {
      await call('input', { ...dm, text }, cookie, 403)
    }
    await call('input', { ...dm, text: '/exec pwd' }, cookie, 400)
    await call('input', { ...dm, text: 'wrong session' }, cookie, 401, identities.get(other))
    await call('state', undefined, cookie, 401, '')
    await call('query', dm, cookie)
    await call('input', { ...dm, text: 'separate account' }, cookie)
    await t.waitFor(async () => assert.match(await history(cookie), /separate account/))
    assert.doesNotMatch(await history(other), /separate account/)
  }
  assert.equal(stage.received.filter((s) => s.startsWith('WEBIRC ')).length, 2)
})

test('An address change requires authentication and rebinds only the local WEBIRC connection', async (t) => {
  const { call, guest, stage, watch, move, wait } = await setup(t)
  const visitor = await guest()
  const profile = { name: 'Rowan', password: password() }
  const { cookie } = await call('signup', profile, visitor)
  const closed = await watch(cookie)
  move('2001:db8::20')
  await call('input', { ...dm, text: 'stale address' }, cookie, 401)
  await closed()
  assert.equal(stage.received.filter((s) => s.startsWith('WEBIRC ')).length, 1)
  const resumed = await call('login', profile)
  await wait(resumed.cookie)
  const registrations = stage.received.filter((s) => s.startsWith('WEBIRC '))
  assert.equal(registrations.length, 2)
  assert.ok(registrations[1].endsWith('2001:db8::20 2001:db8::20 :secure'))
})

test('Only the private owner can open the server, pause signup and stop public clients', async (t) => {
  const { directory, call, guest, watch, restart } = await setup(t, true)
  const owner = await fixture({ hostingSocket: directory + '/hosting.sock' })
  t.after(() => owner.stop())
  const credentials = await owner.login()
  const open = { enabled: true, signup: true, password: owner.password }
  assert.equal((await owner.http('hosting', open)).status, 401)
  assert.equal(
    (await owner.http('hosting', { ...open, password: 'wrong' }, credentials)).status,
    403,
  )
  assert.equal(
    ((await owner.http('session', undefined, credentials)).json as Session).hosting,
    true,
  )
  await call('guest', {}, '', 403)
  const status = await owner.http('hosting', open, credentials)
  assert.deepEqual(status.json, { enabled: true, signup: true, clients: 0, url: origin + '/chat' })
  assert.ok(existsSync(directory + '/active'))
  const cookie = await guest()
  const closed = await watch(cookie)
  await call('hosting', open, cookie, 403)
  assert.equal((await owner.http('hosting', { ...open, signup: false }, credentials)).status, 200)
  await call('signup', { name: 'Sky', password: password() }, cookie, 403)
  assert.equal(
    (await owner.http('hosting', { ...open, enabled: false, signup: false }, credentials)).status,
    200,
  )
  await closed()
  assert.ok(!existsSync(directory + '/active'))
  await restart()
  await call('guest', {}, '', 403)
  assert.equal((await owner.http('network', network, credentials)).status, 200)
})

test('Legacy accounts import local history without dialing saved external networks', async (t) => {
  const { path, stage, history, call, restart, wait } = await setup(t)
  const profile = { name: 'Sky', password: password() }
  const db = new Accounts(path)
  const legacy = {
    ip: '192.0.2.5',
    networks: [
      { id: 'stage', rooms: ['#stage', '#radio'], queries: ['bob'] },
      { id: 'old', host: 'irc.example.org', autoConnect: true },
    ],
    messages: [
      {
        networkId: 'stage',
        target: 'bob',
        text: 'earlier chat',
        at: Date.now(),
        nick: 'bob',
        self: false,
      },
    ],
  }
  await db.register(legacy.ip, profile.name, profile.password, () =>
    seal(readFileSync(path + '.key'), 'stage:sky', JSON.stringify(legacy)).toString('base64'),
  )
  db.close()
  await restart()
  const { cookie } = await call('login', profile)
  await wait(cookie, '#radio')
  assert.match(await history(cookie), /earlier chat/)
  assert.equal(stage.received.filter((s) => s.startsWith('WEBIRC ')).length, 1)
})

test('The owner local profile travels over WEBIRC without changing external profiles or leaking the browser address', async (t) => {
  const { directory, stage, call } = await setup(t, true)
  const engineSocket = directory + '/owner.sock'
  const runner = startEngine(engineSocket)
  await once(runner, 'listening')
  const owner = await fixture({ hostingSocket: directory + '/hosting.sock', engineSocket })
  t.after(async () => {
    await owner.stop()
    runner.close()
    await once(runner, 'close')
  })
  const cookie = await owner.login()
  const status = await owner.http(
    'hosting',
    { enabled: true, signup: true, password: owner.password },
    cookie,
  )
  assert.equal(status.status, 200)
  const outside = await owner.http(
    'network',
    { ...network, saslUsername: 'alice', saslPassword: password() },
    cookie,
  )
  assert.equal(outside.status, 200)
  const address = '192.0.2.47'
  const profile = {
    nick: 'Director',
    channels: ['#stage'],
    autoConnect: true,
    host: network.host,
    webircAddress: '198.51.100.12',
    saslPassword: 'ignored',
  }
  const local = await owner.http('local', profile, cookie, { 'X-Real-IP': address })
  assert.equal(local.status, 200)
  assert.doesNotMatch(local.raw, /192\.0\.2|198\.51\.100|webircAddress|ignored/)
  assert.equal((await owner.http('local', profile, cookie)).status, 409)
  assert.equal((await owner.http('network', { ...network, id: 'stage' }, cookie)).status, 403)
  await t.waitFor(() => assert.ok(stage.received.includes('JOIN #stage')))
  const webirc = stage.received.filter((line) => line.startsWith('WEBIRC '))
  assert.equal(webirc.length, 1)
  assert.ok(webirc[0].endsWith(address + ' ' + address + ' :secure'))
  const { networks } = (await owner.http('state', undefined, cookie)).json as State
  assert.equal(networks.length, 2)
  assert.ok(networks[0].hasSaslPassword)
  assert.equal(networks[1].id, 'stage')
  assert.equal(networks[1].host, 'irc.stage.test')
  assert.equal(networks[1].hasSaslPassword, false)
  const guest = await call('guest', {})
  await call('local', profile, guest.cookie, 403)
})
