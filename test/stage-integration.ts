import assert from 'node:assert/strict'
import { createECDH, randomBytes, randomUUID } from 'node:crypto'
import { once } from 'node:events'
import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { request, type IncomingMessage } from 'node:http'
import { connect, type AddressInfo } from 'node:net'
import { join } from 'node:path'
import { buffer } from 'node:stream/consumers'
import { test, type TestContext } from 'node:test'
import { getCACertificates, setDefaultCACertificates } from 'node:tls'
import { defaultServerIdentity } from '../contract.ts'
import type { Moderation, ModerationChange, SecurityInfo, Session, State } from '../contract.ts'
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

async function setup(t: TestContext, managed = false, scripts = true) {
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
  // A runner unavailable during the startup probe can still serve literal
  // commands once it comes online. Scripting stays off until a fresh probe.
  const unprobed = scripts ? undefined : await start()
  const runner = startEngine(process.env.STAGE_ENGINE_SOCKET, true)
  await once(runner, 'listening')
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
  gateway = unprobed ?? (await start())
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
    return Object.assign(() => t.waitFor(() => assert.ok(res.readableEnded)), {
      open: () => assert.ok(!res.readableEnded && !res.destroyed),
    })
  }
  async function guest() {
    const { cookie } = await call('guest', {})
    await wait(cookie)
    return cookie
  }
  return {
    stage,
    server: () => gateway.server,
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
    const second = (await call('login', profile)).cookie
    const secondClosed = await watch(second)
    const replacement = password()
    const changed = await call(
      'password',
      { currentPassword: profile.password, password: replacement },
      next,
    )
    await call('state', undefined, next, 401)
    await secondClosed()
    await call('state', undefined, second, 401)
    await wait(changed.cookie)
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
    const phone = (await call('login', profile)).cookie
    const phoneClosed = await watch(phone)
    await call('logout', { disconnect: true }, resumed)
    await phoneClosed()
    await call('state', undefined, phone, 401)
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

test('A failed sandbox probe keeps signed-in members on literal commands and refuses script APIs', async (t) => {
  const { call, guest, stage, history, identities } = await setup(t, false, false)
  const visitor = await guest()
  const other = await guest()
  const profile = { name: 'Riley', password: password() }
  for (const signedIn of [false, true]) {
    const cookie = signedIn ? (await call('signup', profile, visitor)).cookie : visitor
    assert.equal(
      ((await call('session', undefined, cookie)).json as Session).stage?.scripts,
      undefined,
    )
    for (const route of [
      'network',
      'remove',
      'certificate',
      'rename',
      'restore',
      'script',
      'trial',
      'load',
      'setup',
      'hosting',
      'passkey',
    ]) {
      await call(route, network, cookie, 403)
    }
    // Losing script support does not remove member previews. A request
    // without a URL returns no content and never contacts an external host.
    await call('preview', {}, cookie, signedIn ? 204 : 403)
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

test('Member devices share one IRC connection and can sign out or be revoked independently', async (t) => {
  const { call, watch, stage, wait, history, identities } = await setup(t)
  const profile = { name: 'Player', password: password() }
  const desktop = (await call('register', profile)).cookie
  const desktopClosed = await watch(desktop)
  const initial = (await wait(desktop)).networks[0]
  const phone = (await call('login', profile)).cookie
  const phoneClosed = await watch(phone)
  assert.notEqual(desktop, phone)
  assert.equal(identities.get(desktop), identities.get(phone))
  assert.equal((await wait(phone)).networks[0].connectedAt, initial.connectedAt)
  const security = async (cookie: string, body?: object) =>
    (await call('security', body, cookie)).json as SecurityInfo
  const { devices } = await security(desktop)
  assert.equal(devices.length, 2)
  assert.equal(devices[0].current, true)
  assert.equal(devices[1].current, false)
  assert.equal(devices[1].id, (await security(phone)).devices[0].id)
  assert.equal(devices[1].expiresAt - devices[1].createdAt, 7 * 24 * 3600_000)
  await call('query', dm, desktop)
  await call('input', { ...dm, text: 'Read on the phone' }, desktop)
  await t.waitFor(async () => assert.match(await history(phone), /Read on the phone/))
  desktopClosed.open()
  await call('logout', {}, phone)
  await phoneClosed()
  await call('state', undefined, phone, 401)
  assert.equal((await security(desktop)).devices.length, 1)
  desktopClosed.open()
  const tablet = (await call('login', profile)).cookie
  const tabletClosed = await watch(tablet)
  const { id: revoke } = (await security(tablet)).devices[0]
  await call('security', { password: 'wrong', revoke }, desktop, 403)
  await wait(tablet)
  const updated = await security(desktop, { password: profile.password, revoke })
  assert.equal(updated.devices.length, 1)
  await tabletClosed()
  await call('state', undefined, tablet, 401)
  desktopClosed.open()
  assert.equal((await wait(desktop)).networks[0].connectedAt, initial.connectedAt)
  assert.equal(stage.received.filter((line) => line.startsWith('WEBIRC ')).length, 1)
  await call('logout', {}, desktop)
  await desktopClosed()
})

test('Idle and seven-day deadlines expire only the affected member browser', async (t) => {
  const { call, wait, watch } = await setup(t)
  const profile = { name: 'Away', password: password() }
  const active = (await call('register', profile)).cookie
  const activeClosed = await watch(active)
  const quiet = (await call('login', profile)).cookie
  const quietClosed = await watch(quiet)
  t.mock.timers.enable({ apis: ['Date'], now: Date.now() })
  await call('security', { password: profile.password, lockMinutes: 1 }, active)
  t.mock.timers.tick(40000)
  await call('activity', {}, active)
  await call('state', undefined, quiet)
  t.mock.timers.tick(20000)
  await call('state', undefined, quiet, 401)
  await quietClosed()
  await wait(active)
  activeClosed.open()
  await call('security', { password: profile.password, lockMinutes: 0 }, active)
  t.mock.timers.tick(6 * 24 * 3600_000)
  const late = (await call('login', profile)).cookie
  await call('activity', {}, active)
  t.mock.timers.tick(24 * 3600_000)
  await call('state', undefined, active, 401)
  await activeClosed()
  await wait(late)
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
  const second = await call('login', profile)
  assert.equal((await wait(second.cookie)).networks[0].connectedAt, original.connectedAt)
  move('192.0.2.40')
  assert.equal((await wait(cookie)).networks[0].connectedAt, original.connectedAt)
  closed.open()
  const registrations = () => stage.received.filter((s) => s.startsWith('WEBIRC '))
  assert.equal(registrations().length, 1)
  move('2001:db8::45')
  await call('session', undefined, second.cookie)
  await restart()
  await closed()
  await call('state', undefined, cookie, 401)
  await call('state', undefined, second.cookie, 401)
  await t.waitFor(() => assert.equal(registrations().length, 2))
  assert.ok(registrations()[1].endsWith('2001:db8::45 2001:db8::45 :secure'))
})

test('Only the private owner can open the server, pause signup and stop public clients', async (t) => {
  const { directory, call, guest, watch, restart } = await setup(t, true)
  const owner = await fixture({ hostingSocket: directory + '/hosting.sock' })
  t.after(() => owner.stop())
  const credentials = await owner.login()
  const open = { enabled: true, signup: true }
  assert.equal((await owner.http('hosting', open)).status, 401)
  assert.equal(
    (await owner.http('hosting', open, credentials, { Origin: 'https://other.example.org' }))
      .status,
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
    identity: defaultServerIdentity,
    memberFeatures: { uploads: true, pastes: true, previews: true, push: true },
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

test('the owner can customize new arrivals without moving connected or returning users', async (t) => {
  const { directory, stage, call, wait, restart } = await setup(t, true)
  const owner = await fixture({ hostingSocket: directory + '/hosting.sock' })
  t.after(() => owner.stop())
  const credentials = await owner.login()
  const host = (body: object, headers = {}) => owner.http('hosting', body, credentials, headers)
  const identity = {
    networkName: 'Radio',
    channel: '#radio',
    welcome: 'On air',
    motd: '\x02Tonight\x0f\nMusic',
  }
  const command = { action: 'identity', identity }
  const announce = { action: 'announce', message: 'Hello', address: '192.0.2.1' }
  const peer = { 'X-Real-IP': '192.0.2.4' }
  assert.equal((await host(command, { 'Sec-Fetch-Site': 'cross-site' })).status, 403)
  assert.equal((await host(announce)).status, 403)
  assert.equal((await host({ ...announce, message: 'hi\r\nMODE #radio +i' }, peer)).status, 400)
  assert.equal((await host(announce, { ...peer, Origin: 'https://other.example.org' })).status, 403)
  assert.equal((await host(announce, peer)).status, 409)
  assert.equal((await host({ enabled: true, signup: true })).status, 200)
  const profile = { name: 'Returning', password: password() }
  const { cookie } = await call('register', profile)
  await wait(cookie)
  await call('hosting', command, cookie, 403)
  await call('hosting', announce, cookie, 403)
  assert.equal((await host(command)).status, 200)
  assert.equal((await wait(cookie)).networks[0].name, 'Radio')
  assert.equal(stage.received.filter((line) => line.startsWith('WEBIRC ')).length, 1)
  const visitor = await call('guest', {})
  await wait(visitor.cookie, '#radio')
  for (const text of ['/mode #RADIO +i', '/kick #radio bob', '/topic -#Radio'])
    await call('input', { ...room, text }, visitor.cookie, 403)
  await call(
    'input',
    { ...room, target: '#stage', text: '/alias lock {quote MODE #radio +i;msg #stage here}' },
    cookie,
  )
  await call('input', { ...room, target: '#stage', text: '/lock' }, cookie)
  await t.waitFor(() => assert.ok(stage.received.includes('PRIVMSG #stage :here')))
  assert.ok(!stage.received.includes('MODE #radio +i'))
  await restart()
  const saved = await wait((await call('login', profile)).cookie)
  assert.equal(saved.networks[0].name, 'Radio')
  assert.ok(!saved.networks[0].chats.some((chat) => chat.target === '#radio' && chat.joined))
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
  const status = await owner.http('hosting', { enabled: true, signup: true }, cookie)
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
  const open = await owner.http('hosting', { enabled: true, signup: true }, credentials)
  assert.equal(open.status, 200)
  async function roster(change?: ModerationChange, status = 200) {
    const response = await owner.http('moderation', change, credentials)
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

test('only members manage their own shared files, and anonymous links respect host controls and bans', async (t) => {
  const { call, guest, server, identities, owner, credentials, restart, roster } =
    await moderatedStage(t)
  const image = Buffer.from(
    'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABAQAAAAA3bvkkAAAACklEQVQI12NoAAAAggCB3UNq9AAAAABJRU5ErkJggg==',
    'base64',
  )
  const paste = Buffer.from('Example <script>inert()</script>\n')
  const publish = (cookie: string, type: 'upload' | 'paste', identity = identities.get(cookie)) =>
    api(server())(type, type === 'paste' ? paste : image, cookie, {
      'Content-Type': type === 'paste' ? 'text/plain' : 'image/png',
      'X-Ghostlight-Lifetime': '24',
      'X-Real-IP': '192.0.2.5',
      'X-Ghostlight-Identity': identity ?? '',
    })
  async function read(path: string, method = 'GET') {
    const req = request({
      host: proxy,
      port: (server().address() as AddressInfo).port,
      method,
      path,
      headers: { Host: new URL(origin).host, 'Sec-Fetch-Site': 'cross-site' },
    })
    req.end()
    const [res] = (await once(req, 'response')) as [IncomingMessage]
    return { status: res.statusCode, data: await buffer(res), headers: res.headers }
  }
  async function setFeatures(uploads: boolean, pastes: boolean) {
    const features = { uploads, pastes, previews: true, push: true }
    const result = await owner.http('hosting', { action: 'features', features }, credentials)
    assert.equal(result.status, 200)
  }
  const visitor = await guest()
  assert.equal((await publish(visitor, 'upload')).status, 403)
  assert.equal((await publish(visitor, 'paste')).status, 403)
  await call('uploads', undefined, visitor, 403)
  await call('expire-paste', {}, visitor, 403)
  const profile = { name: 'Artist', password: password() }
  const { cookie, json } = await call('signup', profile, visitor)
  const id = (json as Session).stage?.shareId
  assert.ok(id && /^[a-f0-9]{32}$/.test(id))
  assert.notEqual(id, identities.get(cookie))
  const other = await call('register', { name: 'Reader', password: password() })
  assert.equal((await publish(cookie, 'paste', identities.get(other.cookie))).status, 401)
  const png = await publish(cookie, 'upload')
  const txt = await publish(cookie, 'paste')
  assert.equal(png.status, 200)
  assert.equal(txt.status, 200)
  const prefix = '/shared/' + id + '/'
  const pngPath = new URL((png.json as { url: string }).url).pathname
  const txtPath = new URL((txt.json as { url: string }).url).pathname
  const pngName = pngPath.slice(prefix.length)
  const txtName = txtPath.slice(prefix.length)
  assert.match(pngName, /^[A-Za-z0-9_-]{32}\.png$/)
  assert.match(txtName, /^[A-Za-z0-9_-]{32}\.txt$/)
  assert.equal(pngPath, prefix + pngName)
  assert.equal(txtPath, prefix + txtName)
  assert.deepEqual((await read(pngPath)).data, image)
  assert.deepEqual((await read(txtPath)).data, paste)
  const head = await read(pngPath, 'HEAD')
  assert.equal(head.status, 200)
  assert.equal(head.data.length, 0)
  assert.equal(head.headers['cache-control'], 'no-store')
  const page = await read(prefix + 'p/' + txtName.slice(0, -4))
  assert.ok(page.data.toString().includes('href="' + txtPath + '?raw=1"'))
  assert.match(page.data.toString(), /&lt;script&gt;/)
  assert.match(String(page.headers['content-security-policy']), /sandbox/)
  assert.equal((await read(pngPath + '.1d')).status, 404)
  assert.equal((await read('/shared/' + identities.get(cookie) + '/' + pngName)).status, 404)
  assert.deepEqual((await call('uploads', undefined, other.cookie)).json, { uploads: [] })
  await call('expire-upload', { name: pngName }, other.cookie, 404)
  await call('expire-paste', { name: txtName }, other.cookie, 404)
  const pending = request({
    host: proxy,
    port: (server().address() as AddressInfo).port,
    path: '/api/upload',
    method: 'POST',
    headers: {
      Host: new URL(origin).host,
      Origin: origin,
      Cookie: cookie,
      'X-Real-IP': '192.0.2.5',
      'X-Ghostlight-Identity': identities.get(cookie)!,
      'Content-Type': 'image/png',
      'Content-Length': image.length,
    },
  })
  const response = once(pending, 'response')
  pending.write(image.subarray(0, 8))
  await setFeatures(false, true)
  pending.end(image.subarray(8))
  const [blocked] = (await response) as [IncomingMessage]
  blocked.resume()
  assert.equal(blocked.statusCode, 403)
  assert.equal((await publish(cookie, 'upload')).status, 403)
  assert.equal((await read(pngPath)).status, 404)
  assert.equal((await read(txtPath)).status, 200)
  await setFeatures(true, false)
  assert.equal((await publish(cookie, 'paste')).status, 403)
  assert.equal((await read(txtPath)).status, 404)
  await setFeatures(true, true)
  await call('logout', { disconnect: true }, cookie)
  await restart()
  assert.deepEqual((await read(pngPath)).data, image)
  assert.deepEqual((await read(txtPath)).data, paste)
  const member = (await roster()).people.find((person) => person.account === profile.name)!
  const banned = await roster({ action: 'ban', id: member.id })
  assert.equal((await read(pngPath)).status, 404)
  assert.equal((await read(txtPath)).status, 404)
  await roster({ action: 'unban', id: banned.bans[0].id })
  const returned = await call('login', profile)
  assert.equal((returned.json as Session).stage?.shareId, id)
  assert.ok((await call('uploads', undefined, returned.cookie)).raw.includes(pngName))
  assert.ok((await call('pastes', undefined, returned.cookie)).raw.includes(txtName))
  await call('expire-upload', { name: pngName }, returned.cookie)
  await call('expire-paste', { name: txtName }, returned.cookie)
  assert.equal((await read(pngPath)).status, 404)
  assert.equal((await read(txtPath)).status, 404)
})

test('only the authenticated private owner can kick a guest', async (t) => {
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
    (await owner.http('moderation', change, credentials, { 'Sec-Fetch-Site': 'cross-site' }))
      .status,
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
  const second = (await call('login', profile)).cookie
  const secondClosed = await watch(second)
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
  await secondClosed()
  await call('state', undefined, second, 401)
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
  // A login elsewhere must not conceal the first device's banned address.
  const second = (await call('login', profile)).cookie
  const secondClosed = await watch(second)
  const survivor = await guest()
  const result = await roster({ action: 'ban', id: current.id })
  await Promise.all([closed(), memberClosed(), neighborClosed(), secondClosed()])
  await call('state', undefined, second, 401)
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

test('A signed-in member can look up IRC details and join rooms from EPIC5', async (t) => {
  const { call, stage, wait } = await setup(t)
  const { cookie } = await call('register', { name: 'Atlas', password: password() })
  await wait(cookie)
  const input = (text: string) =>
    call('input', { networkId: 'stage', target: '#stage', text }, cookie)
  await input('/whois carol')
  await input('/who *')
  await input('/list')
  await input('/links')
  await input('/join #radio')
  await t.waitFor(() => assert.ok(stage.received.includes('JOIN #radio')))
  const sent = stage.received.map((line) => line.trim())
  for (const expected of ['WHOIS carol', 'WHO #stage', 'LIST', 'LINKS'])
    assert.ok(sent.includes(expected), 'Expected ' + expected)
})

test('Owner and community runners reject legacy draft starts before attaching EPIC5', async (t) => {
  const directory = mkdtempSync('/tmp/ghostlight-runner-')
  t.after(() => rmSync(directory, { recursive: true, force: true }))
  for (const guests of [false, true]) {
    const path = join(directory, guests ? 'community.sock' : 'owner.sock')
    const runner = startEngine(path, guests)
    await once(runner, 'listening')
    const client = connect(path)
    try {
      client.setTimeout(2000, () => client.destroy(new Error('Runner accepted a draft')))
      client.resume()
      const frame = {
        type: 'start',
        isolated: true,
        ...(guests && { guestId: randomBytes(16).toString('hex'), member: true }),
        host: 'irc.example.org',
        port: 6697,
        nick: 'Alice',
        username: 'alice',
        realname: 'Alice',
        scripts: [],
      }
      client.write(JSON.stringify(frame) + '\n')
      await once(client, 'close')
      assert.equal(client.bytesRead, 0)
    } finally {
      client.destroy()
      runner.close()
      await once(runner, 'close')
    }
  }
})

test('A signed-in member can program one confined EPIC5 across devices', async (t) => {
  const { call, stage, wait, guest, restart, path, history } = await setup(t)
  const profile = { name: 'Cooper', password: password() }
  const visitor = await guest()
  const script = {
    name: 'hello.epic',
    content:
      'alias greet {msg #stage private-greeting $*}\non ^public "carol *" {msg #stage member-hook}\n',
    autoload: true,
  }
  const target = { networkId: 'stage', target: '#stage' }
  await call('script', script, visitor, 403)
  await call('trial', { ...script, inputs: [] }, visitor, 403)
  const member = await call('signup', profile, visitor)
  assert.equal((member.json as Session).stage?.scripts, true)
  const cookie = member.cookie
  for (const route of [
    'network',
    'restore',
    'local',
    'hosting',
    'friends',
    'moderation',
    'certificate',
    'remove',
  ])
    await call(route, network, cookie, 403)
  const saved = (await call('script', script, cookie)).json as { updatedAt: number }
  await call('load', { ...target, name: script.name, updatedAt: saved.updatedAt }, cookie)
  const input = (text: string, device = cookie) => call('input', { ...target, text }, device)
  await input('/greet live')
  await t.waitFor(() => assert.ok(stage.received.includes('PRIVMSG #stage :private-greeting live')))
  stage.send(':carol!c@example.org PRIVMSG #stage :hello')
  await t.waitFor(() => assert.ok(stage.received.includes('NOTICE #stage :member-hook')))
  const second = (await call('login', profile)).cookie
  await input('/greet together', second)
  await t.waitFor(() =>
    assert.ok(stage.received.includes('PRIVMSG #stage :private-greeting together')),
  )
  assert.equal(stage.received.filter((s) => s.startsWith('WEBIRC ')).length, 1)
  await call('trial', { ...script, inputs: ['/greet rehearsal'] }, second, 403)
  await input('/exec echo example')
  await t.waitFor(async () =>
    assert.match(
      await history(second, target),
      /Running programs is unavailable on hosted accounts/,
    ),
  )
  assert.ok(!stage.received.some((line) => line.includes('rehearsal')))
  await input(
    '/alias forbidden {quote NICK Admin;quote MODE #stage +i;quote JOIN &other;quote OPER ignored none;quote PRIVMSG #other :unjoined;quote KICK #stage bob;msg #stage still-here}',
  )
  await input('/forbidden')
  await t.waitFor(() => assert.ok(stage.received.includes('PRIVMSG #stage :still-here')))
  assert.ok(
    !stage.received.some((s) =>
      /^NICK Admin|^MODE #stage \+i|^JOIN &other|^OPER |^PRIVMSG #other|^KICK #stage/i.test(s),
    ),
  )
  const other = (await call('register', { name: 'Unrelated', password: password() })).cookie
  await wait(other)
  await call('script?name=hello.epic', undefined, other, 404)
  await call('load', { ...target, name: script.name }, other, 404)
  await call(
    'script',
    {
      ...script,
      updatedAt: saved.updatedAt,
      content: 'alias greet {msg #stage saved-after-restart}',
    },
    cookie,
  )
  assert.match((await call('script-versions?name=hello.epic', undefined, second)).raw, /updatedAt/)
  await restart()
  const returned = (await call('login', profile)).cookie
  await wait(returned)
  await input('/greet', returned)
  await t.waitFor(() => assert.ok(stage.received.includes('PRIVMSG #stage :saved-after-restart')))
  assert.ok(!readFileSync(path).includes('saved-after-restart'))
  await call('delete-script', { name: script.name }, returned)
  await call('script?name=hello.epic', undefined, returned, 404)
})

test('Full member defaults, opt-in Web Push, and owner feature switches persist without reconnecting', async (t) => {
  const { call, guest, stage, wait, directory, restart } = await setup(t, true)
  const owner = await fixture({ hostingSocket: directory + '/hosting.sock' })
  t.after(owner.stop)
  const token = await owner.login()
  const all = { uploads: true, pastes: true, previews: true, push: true }
  const disabled = { uploads: false, pastes: false, previews: false, push: false }
  const config = { action: 'features', features: disabled }
  const host = (body?: object) => owner.http('hosting', body, token)
  assert.equal((await host({ enabled: true, signup: true })).status, 200)
  const visitor = await guest()
  await call('push', undefined, visitor, 403)
  await call('uploads', undefined, visitor, 403)
  await call('pastes', undefined, visitor, 403)
  const profile = { name: 'Merlin', password: password() }
  const { cookie } = await call('signup', profile, visitor)
  const state = async () => ((await call('session', undefined, cookie)).json as Session).stage!
  assert.deepEqual((await state()).features, all)
  const connected = (await wait(cookie)).networks[0].connectedAt
  const status = async (device: string) =>
    (await call('push', undefined, device)).json as { enabled: boolean; publicKey: string }
  const first = await status(cookie)
  assert.ok(first.publicKey && !first.enabled)
  const subscribe = (device: string, code = 200) =>
    call(
      'push',
      {
        subscription: {
          endpoint: 'https://web.push.apple.com/test/' + randomBytes(12).toString('hex'),
          keys: {
            p256dh: createECDH('prime256v1').generateKeys().toString('base64url'),
            auth: randomBytes(16).toString('base64url'),
          },
        },
      },
      device,
      code,
    )
  await subscribe(cookie)
  const security = (await call('security', undefined, cookie)).json as SecurityInfo
  assert.equal(security.passkeysEnabled, false)
  assert.equal(security.devices[0].push, true)
  for (let i = 0; i < 4; i++) {
    const device = (await call('login', profile)).cookie
    assert.equal((await status(device)).enabled, false)
    await subscribe(device, i === 3 ? 400 : 200)
  }
  assert.ok((await status(cookie)).enabled)
  await call('hosting', config, cookie, 403)
  assert.equal((await host({ ...config, features: { uploads: true } })).status, 400)
  assert.equal((await owner.http('hosting', config)).status, 401)
  assert.deepEqual((await state()).features, all)
  assert.equal((await host(config)).status, 200)
  assert.deepEqual((await state()).features, disabled)
  assert.deepEqual(await status(cookie), { enabled: false, publicKey: '' })
  await subscribe(cookie, 403)
  for (const route of ['upload', 'paste', 'preview', 'link-preview', 'link-thumbnail'])
    await call(route, {}, cookie, 403)
  assert.equal((await wait(cookie)).networks[0].connectedAt, connected)
  assert.equal(stage.received.filter((line) => line.startsWith('WEBIRC ')).length, 1)
  await restart()
  assert.deepEqual(((await host()).json as { memberFeatures: unknown }).memberFeatures, disabled)
  const next = (await call('login', profile)).cookie
  assert.equal((await host({ ...config, features: all })).status, 200)
  assert.deepEqual(await status(next), first)
})
