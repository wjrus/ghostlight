import assert from 'node:assert/strict'
import { randomBytes, randomUUID } from 'node:crypto'
import { once } from 'node:events'
import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { request, type IncomingMessage } from 'node:http'
import type { AddressInfo } from 'node:net'
import { join } from 'node:path'
import { test, type TestContext } from 'node:test'
import { getCACertificates, setDefaultCACertificates } from 'node:tls'
import type { Moderation, ModerationChange, Session, State } from '../contract.ts'
import { Accounts } from '../demo/accounts.ts'
import { createStage, registration } from '../demo/gateway.ts'
import { startEngine } from '../runner/main.ts'
import { signoffs } from '../signoffs.ts'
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
    assert.equal(
      stage.received.some((line) => line.startsWith('QUIT')),
      false,
    )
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

test('Stage /quit sends one literal line, keeps the workspace and supports reconnecting', async (t) => {
  const { stage, guest, call, wait, history } = await setup(t)
  const cookie = await guest()
  const { networkId } = room
  const origin = { networkId, target: '#stage' }
  const input = (text: string, sendId?: string) =>
    call('input', { ...origin, text, sendId }, cookie)
  const quits = () => stage.received.filter((line) => line.startsWith('QUIT'))
  const reconnect = async () => {
    const offline = ((await call('state', undefined, cookie)).json as State).networks[0]
    assert.equal(offline.status, 'offline')
    assert.equal(offline.autoConnect, false)
    await call('connect', { networkId }, cookie)
    await wait(cookie)
    assert.match(await history(cookie, origin), /Saved rehearsal/)
  }
  await input('Saved rehearsal')
  await t.waitFor(() => assert.ok(stage.received.includes('PRIVMSG #stage :Saved rehearsal')))
  const reason = 'See you $N ; /quote PRIVMSG Bob :literal 👋'
  const id = randomUUID()
  await input('/quit ' + reason, id)
  await input('/quit ' + reason, id)
  await t.waitFor(() => assert.deepEqual(quits(), ['QUIT :' + reason]))
  await reconnect()
  assert.ok(!stage.received.some((line) => line.startsWith('PRIVMSG Bob ')))
  await input('//QUIT')
  await t.waitFor(() => assert.equal(quits().length, 2))
  await reconnect()
  await call('logout', {}, cookie)
  await t.waitFor(() => assert.equal(quits().length, 3))
  for (const line of quits().slice(1)) assert.ok(signoffs.includes(line.slice('QUIT :'.length)))
  assert.notEqual(quits()[1], quits()[2])
  await call('state', undefined, cookie, 401)
})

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
    await call('input', { ...dm, text: '/nick Carol; /quit' }, cookie, 400)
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

test('Direct signup creates one persistent client with the verified address and no guest session', async (t) => {
  const { call, stage, wait, restart, guest } = await setup(t)
  const profile = { name: 'NewMember', password: password() }
  await call('register', { ...profile, name: 'Admin' }, '', 400)
  await call('register', profile, '', 409, 'stale')
  assert.equal(stage.received.length, 0)
  const { cookie, json } = await call('register', { ...profile, ip: '192.0.2.90' })
  assert.equal((json as Session).stage?.account, profile.name)
  assert.equal((await wait(cookie)).networks[0].currentNick, profile.name)
  assert.deepEqual(
    stage.received.filter((line) => line.startsWith('NICK ')),
    ['NICK NewMember'],
  )
  assert.ok(
    stage.received
      .find((line) => line.startsWith('WEBIRC '))
      ?.endsWith('192.0.2.5 192.0.2.5 :secure'),
  )
  await call('register', profile, cookie, 409)
  await call('register', profile, '', 409)
  await call('guest', { nick: 'newmember' }, '', 409)
  await call('register', profile, await guest(), 409)
  await restart()
  const next = await call('login', profile)
  assert.equal((await wait(next.cookie)).networks[0].currentNick, profile.name)
})

test('An optional guest nickname is checked before IRC registration', async (t) => {
  const { call, wait, stage } = await setup(t)
  await call('guest', { nick: 'bad\r\nQUIT' }, '', 400)
  await call('guest', { nick: 'Admin' }, '', 409)
  const { cookie } = await call('guest', { nick: 'Foxlight' })
  assert.equal((await wait(cookie)).networks[0].currentNick, 'Foxlight')
  await call('guest', { nick: 'foxlight' }, '', 409)
  assert.deepEqual(
    stage.received.filter((s) => s.startsWith('NICK ')),
    ['NICK Foxlight'],
  )
})

test('Guests and members change nicknames without changing accounts or reconnecting', async (t) => {
  const { call, guest, stage, wait, restart } = await setup(t)
  const visitor = await guest()
  const first = (await wait(visitor)).networks[0]
  const nick = (cookie: string, name: string, status = 200) =>
    call('input', { networkId: 'stage', target: '#stage', text: '/nick ' + name }, cookie, status)
  const checkNick = async (cookie: string, name: string) =>
    t.waitFor(async () => {
      const current = ((await call('state', undefined, cookie)).json as State).networks[0]
      assert.equal(current.currentNick, name)
      assert.equal(current.nick, name)
      return current
    })
  const profile = { name: 'Hello', password: password() }
  await nick(visitor, 'admin', 409)
  await nick(visitor, 'Ghost1234abcd', 409)
  await nick(visitor, 'hello; /quit', 400)
  const confirmation = stage.holdNextNick()
  await nick(visitor, profile.name)
  const accept = await confirmation
  await checkNick(visitor, first.currentNick)
  accept()
  assert.equal((await checkNick(visitor, profile.name)).connectedAt, first.connectedAt)
  const other = await guest()
  await call('signup', { ...profile, name: 'hello' }, other, 409)
  const { cookie } = await call('signup', profile, visitor)
  await nick(cookie, 'Radio')
  await checkNick(cookie, 'Radio')
  await nick(cookie, 'Taken')
  await t.waitFor(() => assert.ok(stage.received.includes('NICK Taken')))
  await nick(other, 'hEllO', 409)
  assert.equal((await checkNick(cookie, 'Radio')).connectedAt, first.connectedAt)
  assert.equal(stage.received.filter((line) => line === 'NICK Hello').length, 1)
  assert.equal(stage.received.filter((line) => line.startsWith('WEBIRC ')).length, 2)
  await restart()
  const resumed = (await call('login', profile)).cookie
  await wait(resumed)
  await checkNick(resumed, 'Radio')
  await nick(resumed, 'Hello')
  await checkNick(resumed, 'Hello')
})

test('A returning member falls back to their account when a guest took their saved nick', async (t) => {
  const { call, wait, stage } = await setup(t)
  const profile = { name: 'Robin', password: password() }
  const member = await call('register', profile)
  await wait(member.cookie)
  await call('input', { networkId: 'stage', target: '#stage', text: '/nick Radio' }, member.cookie)
  await t.waitFor(async () => assert.equal((await wait(member.cookie)).networks[0].nick, 'Radio'))
  await call('logout', { disconnect: true }, member.cookie)
  const visitor = await call('guest', { nick: 'rADIO' })
  await wait(visitor.cookie)
  const resumed = await call('login', profile)
  assert.equal((await wait(resumed.cookie)).networks[0].currentNick, profile.name)
  assert.equal((await wait(visitor.cookie)).networks[0].currentNick, 'rADIO')
  assert.deepEqual(
    stage.received.filter((line) => line.startsWith('NICK ')),
    ['NICK Robin', 'NICK Radio', 'NICK rADIO', 'NICK Robin'],
  )
})

test('Sign in from a guest discards only that guest and only after successful authentication', async (t) => {
  const { call, guest, watch, wait, history, identities } = await setup(t)
  const profile = { name: 'Member', password: password() }
  const member = (await call('signup', profile, await guest())).cookie
  const original = (await wait(member)).networks[0]
  await call('logout', {}, member)
  const visitor = await guest()
  const closed = await watch(visitor)
  await call('query', dm, visitor)
  await call('input', { ...dm, text: 'Guest only' }, visitor)
  await t.waitFor(async () => assert.match(await history(visitor), /Guest only/))
  await call('login', profile, visitor, 401, 'stale')
  await call('login', { ...profile, password: password() }, visitor, 401)
  assert.match(await history(visitor), /Guest only/)
  const { cookie } = await call('login', profile, visitor)
  assert.notEqual(identities.get(cookie), identities.get(visitor))
  await closed()
  await call('state', undefined, visitor, 401)
  await call('state', undefined, cookie, 401, identities.get(visitor))
  assert.doesNotMatch(await history(cookie), /Guest only/)
  assert.equal((await wait(cookie)).networks[0].connectedAt, original.connectedAt)
  await call('login', profile, cookie, 409)
})

test('A roaming guest keeps the session and the next natural registration uses the last verified address', async (t) => {
  const { call, guest, stage, move, wait, watch } = await setup(t)
  const cookie = await guest()
  const closed = await watch(cookie)
  const initial = (await wait(cookie)).networks[0]
  move('2001:db8::20')
  await call('activity', { ip: '192.0.2.90' }, cookie)
  await call('input', { ...dm, target: '#stage', text: 'Still here' }, cookie)
  await t.waitFor(() => assert.ok(stage.received.includes('PRIVMSG #stage :Still here')))
  const current = (await wait(cookie)).networks[0]
  assert.equal(current.currentNick, initial.currentNick)
  assert.equal(current.connectedAt, initial.connectedAt)
  const registrations = () => stage.received.filter((s) => s.startsWith('WEBIRC '))
  assert.equal(registrations().length, 1)
  assert.ok(registrations()[0].endsWith('192.0.2.5 192.0.2.5 :secure'))
  // A stale tab cannot replace the address, even when it has the new cookie.
  move('192.0.2.91')
  await call('activity', {}, cookie, 401, 'old-workspace')
  stage.drop()
  await t.waitFor(() => assert.equal(registrations().length, 2), { timeout: 8000 })
  assert.ok(registrations()[1].endsWith('2001:db8::20 2001:db8::20 :secure'))
  await wait(cookie)
  assert.equal(
    stage.received.some((line) => line.startsWith('QUIT')),
    false,
  )
  await call('logout', {}, cookie)
  await closed()
})

test('A saved client stays on IRC through roaming and a new login, and remembers the latest address on restart', async (t) => {
  const { call, guest, stage, move, wait, watch, restart } = await setup(t)
  const profile = { name: 'Rowan', password: password() }
  const { cookie } = await call('signup', profile, await guest())
  const closed = await watch(cookie)
  const original = (await wait(cookie)).networks[0]
  move('192.0.2.40')
  assert.ok(((await call('session', undefined, cookie)).json as Session).authenticated)
  assert.equal((await wait(cookie)).networks[0].connectedAt, original.connectedAt)
  move('2001:db8::30')
  const replacement = await call('login', profile)
  await closed()
  await call('state', undefined, cookie, 401)
  assert.equal((await wait(replacement.cookie)).networks[0].connectedAt, original.connectedAt)
  const registrations = () => stage.received.filter((s) => s.startsWith('WEBIRC '))
  assert.equal(registrations().length, 1)
  move('2001:db8::45')
  await call('session', undefined, replacement.cookie)
  await restart()
  await t.waitFor(() => assert.equal(registrations().length, 2))
  assert.ok(registrations()[1].endsWith('2001:db8::45 2001:db8::45 :secure'))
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
  assert.deepEqual(status.json, {
    enabled: true,
    signup: true,
    daemon: 'unrealircd',
    clients: 0,
    url: origin + '/chat',
  })
  assert.equal(
    (await owner.http('hosting', { ...open, daemon: 'unknown' }, credentials)).status,
    400,
  )
  assert.equal((await owner.http('hosting', { ...open, daemon: 'ergo' }, credentials)).status, 409)
  assert.equal(readFileSync(directory + '/active', 'utf8').trim(), 'unrealircd')
  assert.ok(existsSync(directory + '/active'))
  const cookie = await guest()
  const closed = await watch(cookie)
  await call('hosting', open, cookie, 403)
  assert.equal((await owner.http('hosting', { ...open, signup: false }, credentials)).status, 200)
  await call('signup', { name: 'Sky', password: password() }, cookie, 403)
  await call('register', { name: 'Sky', password: password() }, '', 403)
  assert.equal(
    (await owner.http('hosting', { ...open, enabled: false, signup: false }, credentials)).status,
    200,
  )
  await closed()
  assert.ok(!existsSync(directory + '/active'))
  await restart()
  await call('guest', {}, '', 403)
  assert.equal((await owner.http('network', network, credentials)).status, 200)
  const change = await owner.http('hosting', { ...open, daemon: 'inspircd' }, credentials)
  assert.equal(change.status, 200)
  assert.equal(readFileSync(directory + '/active', 'utf8').trim(), 'inspircd')
  await restart()
  assert.equal(readFileSync(directory + '/active', 'utf8').trim(), 'inspircd')
  assert.equal((await owner.http('hosting', { ...open, enabled: false }, credentials)).status, 200)
  assert.equal((await owner.http('hosting', { ...open, daemon: 'ergo' }, credentials)).status, 200)
  assert.equal(readFileSync(directory + '/active', 'utf8').trim(), 'ergo')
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
  const closed = await owner.http(
    'local',
    { nick: 'Director', channels: ['#stage'], autoConnect: true },
    cookie,
  )
  assert.equal(closed.status, 409)
  assert.match(closed.raw, /Enable it in Settings/)
  assert.equal(owner.store.networks().length, 0)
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
  const browserIp = '2001:db8::41'
  const moved = await owner.http('activity', {}, cookie, { 'X-Real-IP': browserIp })
  assert.equal(moved.status, 200)
  assert.equal(stage.received.filter((line) => line.startsWith('WEBIRC ')).length, 1)
  stage.drop()
  await t.waitFor(
    () => assert.equal(stage.received.filter((line) => line.startsWith('WEBIRC ')).length, 2),
    { timeout: 8000 },
  )
  assert.ok(
    stage.received
      .filter((line) => line.startsWith('WEBIRC '))[1]
      .endsWith(browserIp + ' ' + browserIp + ' :secure'),
  )
  const guest = await call('guest', {})
  await call('local', profile, guest.cookie, 403)
})

async function moderatedStage(t: TestContext) {
  const stage = await setup(t, true)
  const engineSocket = stage.directory + '/owner.sock'
  const runner = startEngine(engineSocket)
  await once(runner, 'listening')
  const owner = await fixture({ hostingSocket: stage.directory + '/hosting.sock', engineSocket })
  t.after(async () => {
    await owner.stop()
    runner.close()
    await once(runner, 'close')
  })
  const credentials = await owner.login()
  const open = await owner.http(
    'hosting',
    { enabled: true, signup: true, password: owner.password },
    credentials,
  )
  assert.equal(open.status, 200)
  async function roster(change?: ModerationChange, status = 200) {
    const response = await owner.http(
      'moderation',
      change && { ...change, password: owner.password },
      credentials,
    )
    assert.equal(response.status, status)
    assert.doesNotMatch(
      response.raw,
      /192\.0\.2\.|2001:db8|address_key|#stage|identity|sessionToken/,
    )
    return response.json as Moderation
  }
  const quits = () => stage.stage.received.filter((line) => line.startsWith('QUIT')).length
  return { ...stage, owner, credentials, roster, quits }
}

test('only the private owner with a fresh password check can kick a guest', async (t) => {
  const { call, watch, owner, credentials, roster, quits, identities } = await moderatedStage(t)
  const { cookie: visitor } = await call('guest', { nick: 'Visitor' })
  const closed = await watch(visitor)
  const [person] = (await roster()).people
  assert.equal(person.status, 'online')
  assert.ok(person.nick && person.signedIn && person.connectedAt)
  assert.notEqual(person.id, identities.get(visitor))
  const change = { action: 'kick', id: person.id } as const
  assert.equal((await owner.http('moderation')).status, 401)
  assert.equal((await owner.http('moderation', change)).status, 401)
  assert.equal(
    (await owner.http('moderation', { ...change, password: 'incorrect' }, credentials)).status,
    403,
  )
  await call('moderation', undefined, visitor, 403)
  await call('moderation', change, visitor, 403)
  assert.equal(
    ((await call('session', undefined, credentials)).json as Session).authenticated,
    false,
  )
  assert.equal(quits(), 0)
  assert.deepEqual(await roster(change), { people: [], bans: [] })
  await closed()
  await t.waitFor(() => assert.equal(quits(), 1))
  await call('state', undefined, visitor, 401)
  const replacement = await call('guest', { nick: person.nick })
  await roster(change, 409)
  assert.notEqual((await roster()).people[0].id, person.id)
  await call('logout', {}, replacement.cookie)
})

test('a kicked member stays offline and an offline account ban survives a restart', async (t) => {
  const { guest, call, watch, wait, restart, roster, quits, stage, history } =
    await moderatedStage(t)
  const visitor = await guest()
  const initial = (await roster()).people[0]
  const profile = { name: 'Rowan', password: password() }
  const { cookie } = await call('signup', profile, visitor)
  const closed = await watch(cookie)
  await call('input', { target: '#stage', networkId: 'stage', text: '/msg bob save this' }, cookie)
  await t.waitFor(async () => assert.match(await history(cookie), /save this/))
  await roster({ action: 'ban', id: initial.id }, 409)
  const [member] = (await roster()).people
  assert.equal(member.account, profile.name)
  assert.equal(member.nick, profile.name)
  assert.ok(member.signedIn && !member.banned)
  const kicked = await roster({ action: 'kick', id: member.id })
  assert.equal(kicked.people[0].status, 'offline')
  assert.ok(!kicked.people[0].signedIn)
  await closed()
  await t.waitFor(() => assert.equal(quits(), 1))
  await call('state', undefined, cookie, 401)
  await restart()
  const [offline] = (await roster()).people
  assert.equal(offline.status, 'offline')
  assert.equal(offline.nick, undefined)
  const banned = await roster({ action: 'ban', id: offline.id })
  assert.ok(banned.people[0].banned)
  const [ban] = banned.bans
  assert.equal(ban.name, profile.name)
  assert.equal(ban.kind, 'account')
  await restart()
  await call('login', { ...profile, name: 'ROWAN' }, '', 403)
  assert.deepEqual((await roster()).bans, [ban])
  const lifted = await roster({ action: 'unban', id: ban.id })
  assert.ok(!lifted.people[0].banned && !lifted.bans.length)
  assert.equal(stage.received.filter((line) => line.startsWith('WEBIRC ')).length, 1)
  const next = await call('login', profile)
  await wait(next.cookie)
  assert.match(await history(next.cookie), /save this/)
  await roster({ action: 'kick', id: member.id }, 409)
  await call('logout', {}, next.cookie)
  const [background] = (await roster()).people
  assert.ok(!background.signedIn && background.status === 'online')
  await roster({ action: 'ban', id: background.id })
  await t.waitFor(() => assert.equal(quits(), 2))
  await call('login', profile, '', 403)
})

test('guest bans follow the verified address, spare the private owner, and survive a restart', async (t) => {
  const { guest, call, watch, wait, move, restart, owner, credentials, roster, quits, stage } =
    await moderatedStage(t)
  const address = '192.0.2.44'
  const local = await owner.http(
    'local',
    { nick: 'Director', channels: ['#stage'], autoConnect: true },
    credentials,
    { 'X-Real-IP': address },
  )
  assert.equal(local.status, 200)
  await t.waitFor(() => assert.ok(stage.received.includes('JOIN #stage')))
  const traveler = await guest()
  const [old] = (await roster()).people
  move('::ffff:' + address)
  await call('session', undefined, traveler)
  const closed = await watch(traveler)
  await roster({ action: 'ban', id: old.id }, 409)
  const [current] = (await roster()).people
  assert.notEqual(current.id, old.id)
  const profile = { name: 'Sky', password: password() }
  move(address)
  const member = await call('register', profile)
  const memberClosed = await watch(member.cookie)
  const neighborClosed = await watch(await guest())
  move('192.0.2.5')
  const survivor = await guest()
  const result = await roster({ action: 'ban', id: current.id })
  await Promise.all([closed(), memberClosed(), neighborClosed()])
  await t.waitFor(() => assert.equal(quits(), 3))
  assert.equal(result.people.length, 2)
  assert.equal(result.bans.length, 1)
  const [ban] = result.bans
  assert.equal(ban.name, current.nick)
  assert.equal(ban.kind, 'address')
  assert.ok(result.people.every((person) => !person.banned))
  await wait(survivor)
  const send = await owner.http(
    'input',
    { networkId: 'stage', target: '#stage', text: 'still here' },
    credentials,
    { 'X-Real-IP': address },
  )
  assert.equal(send.status, 200)
  await t.waitFor(() => assert.ok(stage.received.includes('PRIVMSG #stage :still here')))
  move(address)
  const entrance = (await call('session', undefined, traveler)).json as Session
  assert.ok(!entrance.authenticated && entrance.stage?.enabled)
  await call('guest', {}, '', 403)
  await call('register', { name: 'Other', password: password() }, '', 403)
  await call('login', profile, '', 403)
  await restart()
  move('::ffff:' + address)
  await call('guest', {}, '', 403)
  assert.deepEqual((await roster()).bans, [ban])
  await roster({ action: 'unban', id: ban.id })
  await wait((await call('login', profile)).cookie)
})
