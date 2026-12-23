import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { randomBytes } from 'node:crypto'
import { once } from 'node:events'
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { request } from 'node:http'
import type { AddressInfo } from 'node:net'
import { createInterface } from 'node:readline'
import { test, type TestContext } from 'node:test'
import { connect, getCACertificates, setDefaultCACertificates } from 'node:tls'
import type { Hosting, Moderation, Session } from '../contract.ts'
import { Accounts } from '../demo/accounts.ts'
import { createStage, registration } from '../demo/gateway.ts'
import { api, origin } from './fixture.ts'
import { syntheticIRC } from './irc-server.ts'

const loopback = '127.0.0.1'
const peer = { 'X-Real-IP': loopback }

async function fixture(t: TestContext, friends = false) {
  const directory = mkdtempSync('/tmp/ghostlight-direct-')
  const path = directory + '/accounts.sqlite'
  const keyPath = directory + '/stage.key'
  writeFileSync(keyPath, randomBytes(32), { mode: 0o600 })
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
  const gateway = createStage(origin, undefined, loopback, {
    control: directory,
    direct: directory,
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
  t.after(async () => {
    await gateway.close()
    daemon.stop()
    setDefaultCACertificates(previous)
    rmSync(directory, { recursive: true, force: true })
  })
  await gateway.ready
  assert.ok(gateway.direct)
  for (const server of [gateway.server, gateway.direct]) {
    server.listen(0, loopback)
    await once(server, 'listening')
  }
  const port = (gateway.direct.address() as AddressInfo).port
  async function open(nick?: string) {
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
    open,
    daemon,
    call: api(gateway.server),
    hosting: (enabled?: boolean, daemon = 'unrealircd', status = 200) =>
      control<Hosting>(
        'hosting',
        enabled === undefined ? undefined : { enabled, signup: true, daemon },
        status,
      ),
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

test(
  'native guests use verified WEBIRC, reserve nicks and cannot inject IRC controls',
  { timeout: 20000 },
  async (t) => {
    const { open, daemon, hosting, call, panel } = await fixture(t, true)
    await (await open()).closed()
    assert.equal(daemon.lineCount(), 0)
    await hosting(true, 'inspircd', 409)
    const settings = await hosting(true)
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
    await hosting(false)
    await reconnect.closed()
  },
)

test(
  'kick, address ban and unban apply across the native and browser entrances',
  { timeout: 20000 },
  async (t) => {
    const { open, hosting, panel, call } = await fixture(t)
    await hosting(true)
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
  const { open, hosting, call } = await fixture(t)
  await hosting(true)
  const guests = await Promise.all(Array.from({ length: 16 }, (_, i) => open('Guest' + i)))
  assert.equal((await hosting()).clients, 16)
  await (await open()).closed()
  assert.equal((await call('guest', {}, '', peer)).status, 429)
  for (const guest of guests) guest.socket.destroy()
  await t.waitFor(async () => assert.equal((await hosting()).clients, 0))
  for (let i = 0; i < 7; i++) (await open('Seat' + i)).socket.destroy()
  await (await open()).closed()
  assert.equal((await call('guest', {}, '', peer)).status, 429)
})
