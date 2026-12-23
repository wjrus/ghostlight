import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { randomBytes } from 'node:crypto'
import { once } from 'node:events'
import { mkdtempSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs'
import { request } from 'node:http'
import { connect as tcp, type AddressInfo } from 'node:net'
import { createInterface } from 'node:readline'
import { test, type TestContext } from 'node:test'
import { connect, getCACertificates, setDefaultCACertificates } from 'node:tls'
import { defaultServerIdentity } from '../contract.ts'
import type { Hosting, Moderation, Session } from '../contract.ts'
import { Accounts } from '../demo/accounts.ts'
import { createStage, registration } from '../demo/gateway.ts'
import { Database } from '../server/database.ts'
import { localDial } from '../server/local-irc.ts'
import { api, origin } from './fixture.ts'
import { syntheticIRC } from './irc-server.ts'

const loopback = '127.0.0.1'
const peer = { 'X-Real-IP': loopback }

async function fixture(
  t: TestContext,
  { friends = false, managed = true, overlay = true, runtime = false } = {},
) {
  const directory = mkdtempSync('/tmp/ghostlight-direct-')
  const path = directory + '/accounts.sqlite'
  const keyPath = directory + '/stage.key'
  writeFileSync(keyPath, randomBytes(32), { mode: 0o600 })
  if (runtime) {
    writeFileSync(directory + '/ready', 'unrealircd\n')
    const accounts = new Accounts(path)
    accounts.configure(true, true, 'unrealircd')
    accounts.close()
  }
  if (friends) {
    const accounts = new Accounts(path)
    await accounts.register(loopback, 'Member', randomBytes(16).toString('hex'), () => '')
    accounts.pause('Member')
    accounts.close()
  }
  execFileSync(
    'openssl',
    [
      'req',
      '-x509',
      '-newkey',
      'ec',
      '-pkeyopt',
      'ec_paramgen_curve:P-256',
      '-nodes',
      '-days',
      '1',
      '-subj',
      '/CN=irc.example.org',
      '-addext',
      'subjectAltName=DNS:irc.example.org',
      '-keyout',
      directory + '/privkey.pem',
      '-out',
      directory + '/fullchain.pem',
    ],
    { stdio: 'ignore' },
  )
  const ca = readFileSync(directory + '/fullchain.pem')
  const previous = getCACertificates('default')
  const daemon = await syntheticIRC()
  const start = () =>
    createStage(origin, undefined, loopback, {
      control: managed ? directory : undefined,
      runtime: runtime ? directory : undefined,
      direct: overlay ? directory : undefined,
      directHost: 'irc.example.org',
      directPort: 16697,
      friends,
      path,
      keyPath,
      stageDial: (ip, secure) => async (destination, signal) => {
        assert.deepEqual(destination, { host: 'irc.stage.test', port: 6697, tls: true })
        const socket = await daemon.dial({ ...destination, host: 'irc.example.org' }, signal)
        socket.write(registration(ip, '0'.repeat(64), secure))
        return socket
      },
    })
  let gateway = start()
  t.after(async () => {
    await gateway.close()
    daemon.stop()
    setDefaultCACertificates(previous)
    rmSync(directory, { recursive: true, force: true })
  })
  async function listen() {
    await gateway.ready
    gateway.server.listen(0, loopback)
    await once(gateway.server, 'listening')
  }
  await listen()
  const address = () => gateway.direct?.address() as AddressInfo | null | undefined
  async function open(nick?: string) {
    const { port } = address()!
    const socket = connect({ host: loopback, port, ca, servername: 'irc.example.org' })
    socket.on('error', () => socket.destroy())
    const log: string[] = []
    const reader = createInterface({ input: socket })
    reader.on('error', () => socket.destroy())
    reader.on('line', (line) => log.push(line))
    await once(socket, 'secureConnect')
    assert.ok(socket.authorized)
    const write = (...lines: string[]) => socket.write(lines.join('\r\n') + '\r\n')
    const wait = (text: string) => t.waitFor(() => assert.ok(log.some((s) => s.includes(text))))
    if (nick) {
      write('CAP LS 302', 'CAP END', 'NICK ' + nick, 'USER visitor 0 * :Visitor')
      await wait(' 001 ' + nick + ' ')
    }
    return { socket, write, wait, closed: () => t.waitFor(() => assert.ok(socket.destroyed)) }
  }
  async function control<T>(route: string, change?: object, status = 200) {
    const req = request({
      agent: false,
      socketPath: directory + '/hosting.sock',
      method: change ? 'POST' : 'GET',
      path: '/' + route,
      headers: { 'Content-Type': 'application/json' },
    })
    req.end(change && JSON.stringify(change))
    const [response] = await once(req, 'response')
    assert.equal(response.statusCode, status)
    return new Response(response).json() as Promise<T>
  }
  return {
    directory,
    address,
    open,
    daemon,
    restart: async () => {
      await gateway.close()
      gateway = start()
      await listen()
    },
    get call() {
      return api(gateway.server)
    },
    hosting: (change?: object, status = 200) =>
      control<Hosting>('hosting', change && { enabled: true, signup: true, ...change }, status),
    panel: (change?: object, status = 200) => control<Moderation>('moderation', change, status),
  }
}

test('native TLS is opt-in and linking requires UnrealIRCd at startup', async () => {
  const gateway = createStage(origin, undefined, loopback)
  await gateway.ready
  assert.equal(gateway.direct, undefined)
  await gateway.close()
  assert.throws(
    () => createStage(origin, undefined, loopback, { direct: '/dev/null' }),
    /direct IRC certificate/,
  )
  assert.throws(
    () => createStage(origin, undefined, loopback, { friends: true, daemon: 'ergo' }),
    /UnrealIRCd/,
  )
})

test('a standalone TLS overlay enables native guests without an owner socket', async (t) => {
  const { open } = await fixture(t, { managed: false })
  const guest = await open('Visitor')
  guest.socket.destroy()
})

test('a managed gateway cannot enable direct IRC without the TLS overlay', async (t) => {
  const { hosting, address } = await fixture(t, { overlay: false })
  await hosting({ direct: true }, 503)
  assert.equal((await hosting()).enabled, false)
  assert.equal((await hosting({})).directAvailable, undefined)
  assert.equal(address(), undefined)
})

test('the hosting panel reports the daemon name independently of its public TLS endpoint', async (t) => {
  const { hosting, directory } = await fixture(t, { runtime: true })
  assert.equal((await hosting()).serverName, undefined)
  writeFileSync(directory + '/server-name', 'local.example.org\n')
  const status = await hosting()
  assert.equal(status.serverName, 'local.example.org')
  assert.equal(status.directHost, 'irc.example.org')
})

test('identity survives restarts and native autojoin honors the welcome channel only once', async (t) => {
  const server = await fixture(t)
  const { hosting, directory, restart, open, daemon } = server
  const identity = {
    networkName: 'Studio',
    channel: '#Studio',
    welcome: 'Meet us here!',
    motd: '\x02Music\x0f\n🎸',
  }
  assert.deepEqual((await hosting()).identity, defaultServerIdentity)
  const initial = await hosting({ action: 'identity', identity })
  assert.deepEqual(initial.identity, identity)
  assert.equal(initial.enabled, false)
  assert.equal(readFileSync(directory + '/motd', 'utf8'), identity.motd)
  const marker = readFileSync(directory + '/identity', 'utf8')
  await hosting({ action: 'identity', identity: { ...identity, welcome: 'Updated' } })
  assert.equal(readFileSync(directory + '/identity', 'utf8'), marker)
  await hosting({ direct: true })
  await restart()
  assert.deepEqual((await hosting()).identity, { ...identity, welcome: 'Updated' })
  const session = await server.call('session', undefined, '', peer)
  assert.deepEqual((session.json as Session).stage?.serverIdentity, {
    networkName: 'Studio',
    channel: '#Studio',
    welcome: 'Updated',
  })
  const guest = await open('Visitor')
  await guest.wait('JOIN :#Studio')
  guest.write('JOIN #studio', 'JOIN #another')
  await guest.wait('JOIN :#another')
  assert.deepEqual(
    daemon.received.filter((line) => line.startsWith('JOIN ')),
    ['JOIN #Studio', 'JOIN #another'],
  )
  guest.socket.destroy()
})

test('invalid or uncommitted identity changes cannot replace the last good settings', async (t) => {
  const { hosting, directory, restart } = await fixture(t)
  const save = (changes: object, status = 400) =>
    hosting({ action: 'identity', identity: { ...defaultServerIdentity, ...changes } }, status)
  for (const value of [
    { networkName: 'Bad";\n' },
    { networkName: 1 },
    { channel: '#a,#b' },
    { channel: '#x\n' },
    { welcome: 'a\x02' },
    { welcome: 'x'.repeat(241) },
    { motd: '\x01' },
    { motd: 'a\rb' },
    { motd: '\n'.repeat(16) },
    { motd: '🎸'.repeat(76) },
    { motd: '\ud800' },
  ])
    await save(value)
  await hosting({ action: 'announce', message: 'hi\r\nOPER test', address: loopback }, 400)
  await hosting({ action: 'announce', message: 'Hello', address: loopback }, 409)
  const db = new Database(directory + '/accounts.sqlite')
  try {
    db.db.exec(
      "CREATE TRIGGER deny_identity BEFORE INSERT ON stage_identity BEGIN SELECT RAISE(ABORT, 'synthetic error'); END;",
    )
    await save({ networkName: 'Test', channel: '#other', motd: 'Unsaved' }, 503)
    assert.equal(
      readFileSync(directory + '/network-name', 'utf8'),
      defaultServerIdentity.networkName,
    )
    assert.equal(readFileSync(directory + '/channel', 'utf8'), defaultServerIdentity.channel)
    assert.equal(readFileSync(directory + '/motd', 'utf8'), '')
    await restart()
    assert.deepEqual((await hosting()).identity, defaultServerIdentity)
  } finally {
    db.close()
  }
})

test('a failed settings write closes the new listener and rolls back the whole change', async (t) => {
  const { hosting, directory, address, restart } = await fixture(t)
  const initial = await hosting({})
  const db = new Database(directory + '/accounts.sqlite')
  try {
    db.db.exec(
      "CREATE TRIGGER fail_write BEFORE INSERT ON stage_direct BEGIN SELECT RAISE(ABORT, 'synthetic error'); END;",
    )
    await hosting({ direct: true, signup: false }, 503)
    assert.equal(address(), null)
    assert.deepEqual(await hosting(), initial)
    await restart()
    assert.deepEqual(await hosting(), initial)
  } finally {
    db.close()
  }
})

test('the owner switch persists across restarts and never opens on failed TLS setup', async (t) => {
  const { hosting, address, open, directory, restart } = await fixture(t)
  const initial = await hosting({})
  assert.equal(initial.directAvailable, true)
  assert.equal(initial.directHost, 'irc.example.org')
  assert.equal(initial.directPort, 16697)
  assert.equal(initial.direct, false)
  assert.equal(address(), null)
  await hosting({ direct: 'true' }, 400)
  const cert = directory + '/fullchain.pem'
  renameSync(cert, cert + '.old')
  await hosting({ direct: true, signup: false }, 503)
  assert.deepEqual(await hosting(), initial)
  assert.equal(address(), null)
  renameSync(cert + '.old', cert)
  assert.equal((await hosting({ direct: true })).direct, true)
  // A client which predates the switch can still change other settings.
  assert.equal((await hosting({ signup: false })).direct, true)
  await restart()
  assert.equal((await hosting()).direct, true)
  const guest = await open('Visitor')
  await hosting({ enabled: false })
  await guest.closed()
  assert.equal(address(), null)
  await hosting({})
  assert.ok(address())
  await hosting({ direct: false })
  await restart()
  assert.equal((await hosting()).direct, false)
  assert.equal(address(), null)
})

test('disabling native guests closes pending TLS and leaves owner and browser sessions alone', async (t) => {
  const { hosting, open, address, call, directory, daemon } = await fixture(t)
  const previous = process.env.STAGE_ENGINE_SOCKET
  process.env.STAGE_ENGINE_SOCKET = directory + '/unused-engine.sock'
  t.after(() => {
    if (previous) process.env.STAGE_ENGINE_SOCKET = previous
    else delete process.env.STAGE_ENGINE_SOCKET
  })
  await hosting({ direct: true })
  const owner = await localDial(directory + '/hosting.sock', '192.0.2.8')(
    { host: 'irc.stage.test', port: 6697, tls: true },
    AbortSignal.timeout(5000),
  )
  t.after(() => owner.destroy())
  owner.write('NICK OwnerTest\r\nUSER owner 0 * :Owner\r\n')
  await t.waitFor(() => assert.ok(daemon.received.includes('NICK OwnerTest')))
  const browser = await call('guest', { nick: 'Browser' }, '', peer)
  assert.equal(browser.status, 200)
  const identity = (browser.json as Session).stage!.identity!
  const headers = { ...peer, 'X-Ghostlight-Identity': identity }
  assert.equal((await call('hosting', { direct: false }, browser.cookie, headers)).status, 403)
  const guest = await open('Native')
  const { port } = address()!
  const pending = tcp(port, loopback)
  pending.on('error', () => pending.destroy())
  await once(pending, 'connect')
  const stopped = await hosting({ direct: false })
  assert.equal(stopped.direct, false)
  assert.equal(stopped.clients, 1)
  assert.equal(address(), null)
  await guest.closed()
  await t.waitFor(() => assert.ok(pending.destroyed))
  await assert.rejects(once(tcp(port, loopback), 'connect'), { code: 'ECONNREFUSED' })
  const session = await call('session', undefined, browser.cookie, headers)
  assert.equal((session.json as Session).stage?.identity, identity)
  assert.ok(!session.raw.includes('directHost'))
  owner.write('JOIN #after\r\n')
  await t.waitFor(() => assert.ok(daemon.received.includes('JOIN #after')))
})

test(
  'native guests use verified WEBIRC, reserve nicks and cannot inject IRC controls',
  { timeout: 20000 },
  async (t) => {
    const { open, daemon, hosting, call, panel, address } = await fixture(t, { friends: true })
    assert.equal(address(), null)
    assert.equal(daemon.lineCount(), 0)
    await hosting({ daemon: 'inspircd' }, 409)
    const settings = await hosting({ direct: true })
    assert.ok(settings.direct && settings.friends)
    assert.equal(
      ((await call('session', undefined, '', peer)).json as Session).stage?.friends,
      true,
    )
    const guest = await open()
    guest.write('NICK :mEMBER', 'nIcK Admin', 'NICK Taken', 'USER guest 0 * :Visitor')
    await guest.wait('433 * mEMBER')
    await guest.wait('433 * Admin')
    await guest.wait('433 * Taken')
    guest.write('NICK Visitor')
    await guest.wait('001 Visitor')
    assert.equal(daemon.received[0], registration(loopback, '0'.repeat(64), true).trim())
    guest.write(
      'WEBIRC forbidden',
      'OPER owner forbidden',
      'PROXY forbidden',
      'PASS forbidden',
      'AUTHENTICATE forbidden',
      '@label=one NICK :Member',
      'JOIN #stage',
    )
    await guest.wait('433 Visitor Member')
    await guest.wait('JOIN :#stage')
    guest.write(
      'MODE #stage +i',
      'KICK #stage bob',
      'TOPIC #stage :blocked',
      'PRIVMSG bob :\x01DCC forbidden\x01',
      'PRIVMSG #stage :hi',
    )
    await t.waitFor(() => assert.ok(daemon.received.includes('PRIVMSG #stage :hi')))
    assert.ok(
      !daemon.received.some((line) =>
        /forbidden|^(MODE|KICK|TOPIC)|NICK (?:admin|member)/i.test(line),
      ),
    )
    const delayed = daemon.holdNextNick()
    guest.write('NICK NewNick')
    const accept = await delayed
    for (const nick of ['Visitor', 'NewNick'])
      assert.equal((await call('guest', { nick }, '', peer)).status, 409)
    accept()
    await guest.wait('NICK :NewNick')
    const person = (await panel()).people.find((item) => item.direct)
    assert.equal(person?.nick, 'NewNick')
    assert.equal(person.status, 'online')
    assert.equal(person.signedIn, false)
    assert.equal((await hosting()).clients, 1)
    daemon.send(':NewNick!guest@example.org NICK :Member')
    await guest.closed()
    const reconnect = await open('Back')
    await hosting({ enabled: false })
    await reconnect.closed()
  },
)

test(
  'kick, address ban and unban apply across the native and browser entrances',
  { timeout: 20000 },
  async (t) => {
    const { open, hosting, panel, call } = await fixture(t)
    await hosting({ direct: true })
    const first = await open('Visitor')
    const second = await open('Other')
    const roster = await panel()
    assert.equal(JSON.stringify(roster).includes(loopback), false)
    const id = roster.people.find((p) => p.nick === 'Visitor')!.id
    await panel({ action: 'kick', id })
    await first.closed()
    assert.equal((await hosting()).clients, 1)
    const replacement = await open('Visitor')
    await panel({ action: 'ban', id }, 409)
    const newId = (await panel()).people.find((p) => p.nick === 'Visitor')!.id
    const denied = await panel({ action: 'ban', id: newId })
    assert.equal(denied.bans[0].kind, 'address')
    await Promise.all([replacement.closed(), second.closed()])
    await (await open()).closed()
    assert.equal((await call('guest', {}, '', peer)).status, 403)
    await panel({ action: 'unban', id: denied.bans[0].id })
    const latest = await open('Again')
    latest.write('NICK Fake\rMODE #stage +s')
    await latest.closed()
    assert.equal((await hosting()).clients, 0)
  },
)

test('native connections share browser seat and start budgets', { timeout: 20000 }, async (t) => {
  const { open, hosting, call, daemon } = await fixture(t)
  await hosting({ direct: true })
  const guests = await Promise.all(Array.from({ length: 16 }, (_, i) => open('Guest' + i)))
  assert.equal((await hosting()).clients, 16)
  assert.equal(daemon.connectionCount(), 16)
  await (await open()).closed()
  assert.equal((await call('guest', {}, '', peer)).status, 429)
  for (const guest of guests) guest.socket.destroy()
  await t.waitFor(async () => assert.equal((await hosting()).clients, 0))
  await t.waitFor(() => assert.equal(daemon.connectionCount(), 0))
  for (let i = 0; i < 7; i++) (await open('Seat' + i)).socket.destroy()
  await (await open()).closed()
  assert.equal((await call('guest', {}, '', peer)).status, 429)
  await t.waitFor(() => assert.equal(daemon.connectionCount(), 0))
})
