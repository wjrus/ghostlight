// Run via stdin inside the local gateway. See demo/README.md.
import assert from 'node:assert/strict'
import { randomBytes } from 'node:crypto'
import { once } from 'node:events'
import { existsSync, readFileSync } from 'node:fs'
import { request } from 'node:http'
import { BlockList, isIPv6 } from 'node:net'
import { createInterface } from 'node:readline'
import test from 'node:test'
import { setTimeout as sleep } from 'node:timers/promises'
import { connect } from 'node:tls'
import { announce } from './demo/announcements.ts'
import { createStage, registration } from './demo/gateway.ts'
import { parseIrcLine } from './server/irc.ts'
import { localDial } from './server/local-irc.ts'

// The internal TLS address stays fixed while the public SID and name can change.
const host = 'irc.stage.test'
const serverName = process.env.EXPECTED_SERVER_NAME ?? 'irc.localhost'
const target = { host, port: 6697, tls: true }

function probe(socket, secret, webirc = '') {
  const lines = createInterface({ input: socket })
  lines.on('line', (line) => {
    assert.ok(!line.includes(secret), 'Operator credential reached a client')
    if (line.startsWith('PING ')) socket.write('PONG ' + line.slice(5) + '\r\n')
  })
  socket.write(webirc + 'NICK SwitchProbe\r\nUSER stage 0 * :Local demo\r\n')
  return lines
}

async function publicProbe(address, ca, secret) {
  const socket = connect({
    host,
    port: 6697,
    servername: host,
    ca,
    signal: AbortSignal.timeout(15000),
  })
  await once(socket, 'secureConnect')
  const password = readFileSync('/run/stage/webirc', 'utf8').trim()
  assert.ok(secret !== password)
  const lines = probe(socket, secret, registration(address, password, false))
  let denied = false
  for await (const line of lines) {
    assert.ok(
      !line.startsWith(':' + serverName + ' 381 '),
      'Public connection became an IRC operator',
    )
    if (line.startsWith(':' + serverName + ' 001 SwitchProbe '))
      socket.write('KILL SwitchProbe :privilege check\r\n')
    if (line.startsWith(':' + serverName + ' 481 SwitchProbe ')) {
      denied = true
      socket.write('NICK PublicProbe\r\n')
    }
    if (denied && /^:SwitchProbe(?:!\S+)? NICK :?PublicProbe(?: |$)/.test(line)) return socket
  }
  throw new Error('Public probe did not establish ordinary user privileges')
}

// Keep the original operator signed in. The public attempt must fail and
// the real announcement must arrive once on each existing connection.
async function verifyAnnouncement(daemon, address, owner, guest, hosting) {
  const message = 'Maintenance test ' + randomBytes(6).toString('hex')
  const expected = '[Announcement from ' + serverName + '] ' + message
  async function receive(input) {
    const senders = []
    for await (const line of createInterface({ input })) {
      const reply = parseIrcLine(line)
      if (reply?.command === 'NOTICE' && reply.params[1] === expected)
        senders.push(reply.prefix.split('!')[0])
      if (reply?.command === 'PONG' && reply.params.at(-1) === 'finished') {
        assert.deepEqual(senders, ['Ghostlight'])
        return
      }
    }
    assert.fail('Missing announcement response for ' + daemon)
  }
  async function send() {
    guest.write('NOTICE ' + (daemon === 'ergo' ? '$$*' : '$*') + ' :' + expected + '\r\n')
    if (daemon === 'unrealircd') {
      const change = { action: 'announce', message, address }
      assert.ok((await hosting(change)).announcements)
      await hosting(change, 429)
    } else {
      // Exercise the remaining protocols without waiting out the gateway cooldown.
      await announce('/run/hosting', address, daemon, serverName, message)
    }
    for (const socket of [owner, guest]) socket.write('PING :finished\r\n')
  }
  await Promise.all([receive(owner), receive(guest), send()])
}

// This changes hosting settings. Only scripts/verify-stage gives the test
// process a disposable private control socket and the fixture's project ID.
async function verifySwitches() {
  assert.match(process.env.STAGE_SWITCH_TEST, /^ghostlight-stage-check-[a-f0-9]{16}$/)
  assert.equal(process.env.HOSTING, '1')
  const socketPath = '/run/hosting/hosting.sock'
  const address = '192.0.2.41'
  const dial = localDial(socketPath, address)
  async function hosting(body, expected = 200) {
    const req = request({
      socketPath,
      method: body ? 'POST' : 'GET',
      path: '/hosting',
      signal: AbortSignal.timeout(20000),
      headers: { 'Content-Type': 'application/json' },
    })
    req.end(body && JSON.stringify({ signup: true, ...body }))
    const [response] = await once(req, 'response')
    assert.equal(response.statusCode, expected)
    return new Response(response).json()
  }
  const initial = await hosting()
  assert.equal(initial.enabled, false)
  await hosting({ enabled: true, daemon: 'unknown' }, 400)
  const daemons = ['unrealircd', 'inspircd', 'ergo']
  let previous
  let previousSecret
  for (const [index, daemon] of daemons.entries()) {
    const current = await hosting({ enabled: true, daemon })
    assert.ok(current.enabled && current.daemon === daemon)
    assert.equal(current.serverName, serverName)
    assert.equal(readFileSync('/run/stage/ready', 'utf8').trim(), daemon)
    const cert = readFileSync('/run/stage/cert.pem')
    assert.ok(!previous?.equals(cert), 'The new server must issue a fresh certificate')
    previous = cert
    const secret = readFileSync('/run/stage/oper', 'utf8').trim()
    assert.ok(/^[a-f0-9]{64}$/.test(secret) && previousSecret !== secret)
    previousSecret = secret
    // Same browser IP and original nick. Only the private CONNECT gets OPER.
    const guest = await publicProbe(address, cert, secret)
    // Rehash while a guest is connected, then check the new ISUPPORT
    // token during the owner's registration. A SIGHUP may take a tick.
    const identity = {
      networkName: 'Test-' + daemon,
      channel: '#welcome',
      welcome: '',
      motd: '\x02Welcome\x0f\n\x0304' + daemon + '\x0f · \\bold $b',
    }
    assert.deepEqual((await hosting({ action: 'identity', identity })).identity, identity)
    const motd = identity.motd.split('\n')
    const reader = createInterface({ input: guest })
    const deadline = Date.now() + 5000
    guest.write('MOTD\r\n')
    let matched = 0
    for await (const line of reader) {
      const reply = parseIrcLine(line)
      if (
        reply?.command === '372' &&
        matched < motd.length &&
        reply.params.at(-1).endsWith(motd[matched])
      )
        matched++
      if (reply?.command !== '376') continue
      if (matched === motd.length || Date.now() >= deadline) break
      matched = 0
      await sleep(200)
      guest.write('MOTD\r\n')
    }
    assert.equal(matched, motd.length, 'MOTD did not update on ' + daemon)
    const socket = await dial(target, AbortSignal.timeout(10000))
    const ended = once(socket, 'close')
    const lines = probe(socket, secret)
    let version
    let operator = false
    let network = false
    for await (const line of lines) {
      if (line.startsWith(':' + serverName + ' 004 SwitchProbe ')) version = line.split(' ')[4]
      if (
        line.includes(' 005 SwitchProbe ') &&
        line.includes(' NETWORK=' + identity.networkName + ' ')
      )
        network = true
      if (line.startsWith(':' + serverName + ' 381 SwitchProbe ')) {
        operator = true
        break
      }
    }
    assert.ok(operator, 'Private owner did not receive 381 from ' + daemon)
    assert.ok(network, 'Missing updated NETWORK on ' + daemon)
    assert.ok(
      version?.toLowerCase().includes(daemon),
      'Unexpected 004 for ' + daemon + ': ' + version,
    )
    const other = daemons[(index + 1) % daemons.length]
    await hosting({ enabled: true, daemon: other }, 409)
    assert.equal((await hosting()).daemon, daemon)
    assert.equal(socket.destroyed, false)
    assert.equal(guest.destroyed, false)
    await verifyAnnouncement(daemon, address, socket, guest, hosting)
    const kicked = once(guest, 'close', { signal: AbortSignal.timeout(5000) })
    socket.write('KILL PublicProbe :privilege check\r\n')
    await kicked
    await hosting({ enabled: false, daemon })
    await ended
    await assert.rejects(dial(target, AbortSignal.timeout(2000)))
    assert.equal(existsSync('/run/signal/active'), false)
    assert.equal(existsSync('/run/stage/oper'), false)
    console.log(
      'Verified live NETWORK and MOTD, private OPER (381), public denial (481), announcement, KILL and shutdown for ' +
        daemon,
    )
  }
  // Restart the default daemon and run the same WEBIRC tests once more.
  await hosting({ action: 'identity', identity: initial.identity })
  await hosting({ enabled: true, daemon: 'unrealircd' })
}

if (process.env.STAGE_SWITCH_TEST) await verifySwitches()
else assert.equal(existsSync('/run/stage/oper'), false)
const daemon = readFileSync('/run/stage/ready', 'utf8').trim()
assert.equal(daemon, process.env.IRCD ?? 'unrealircd')
assert.equal(readFileSync('/run/stage/server-name', 'utf8').trim(), serverName)
const ca = readFileSync('/run/stage/cert.pem')
const password = readFileSync('/run/stage/webirc', 'utf8').trim()
const badPassword = {
  unrealircd: /Invalid password/i,
  inspircd: /don't match any configured WebIRC hosts/i,
  ergo: /incorrect password given/i,
}

async function register(t, address, credential) {
  const nick = 'Probe' + randomBytes(4).toString('hex')
  const socket = connect({ host, port: 6697, servername: host, ca })
  t.after(() => socket.destroy())
  await once(socket, 'secureConnect')
  assert.ok(socket.authorized)
  const lines = createInterface({ input: socket })
  const webirc = credential ? registration(address, credential, true) : ''
  socket.write(`${webirc}NICK ${nick}\r\nUSER stage 0 * :Local demo\r\n`)
  for await (const line of lines) {
    if (line.startsWith('PING ')) socket.write('PONG ' + line.slice(5) + '\r\n')
    if (line.startsWith('ERROR ')) {
      if (!credential) return 'rejected'
      if (badPassword[daemon].test(line)) return 'wrong password'
      throw new Error('Unexpected registration failure')
    }
    if (line.startsWith(`:${serverName} 001 ${nick} `)) {
      assert.ok(credential && credential === password, 'Unapproved client registered')
      socket.write(`WHOIS ${nick}\r\n`)
    }
    const code = daemon === 'unrealircd' ? '378' : '338'
    if (line.startsWith(`:${serverName} ${code} ${nick} ${nick} `)) {
      // Compare addresses numerically. Servers render IPv6 differently.
      const family = isIPv6(address) ? 'ipv6' : 'ipv4'
      const expected = new BlockList()
      expected.addAddress(address, family)
      assert.ok(expected.check(line.split(' ').at(code === '378' ? -1 : 5), family))
      return 'verified address'
    }
    if (line.includes(' 318 ')) break
  }
  throw new Error('No proof of the assigned address')
}

test('Direct registration without WEBIRC is refused', { timeout: 10000 }, async (t) => {
  assert.equal(await register(t), 'rejected')
})

test('WEBIRC rejects an incorrect password', { timeout: 10000 }, async (t) => {
  assert.equal(await register(t, '192.0.2.10', randomBytes(32).toString('hex')), 'wrong password')
})

test('WEBIRC forwards the client IP over authenticated TLS', { timeout: 10000 }, async (t) => {
  assert.equal(await register(t, '192.0.2.11', password), 'verified address')
})

test('The IRC server sees the original IPv6 address', { timeout: 10000 }, async (t) => {
  assert.equal(await register(t, '2001:db8::11', password), 'verified address')
})

test(
  'a guest changing address keeps the same IRC connection and browser stream',
  { timeout: 15000 },
  async (t) => {
    // Simulate an HTTPS terminator on loopback. Keep this test gateway private
    // while using the real engine, TLS transport and IRC server.
    const origin = 'https://stage.test'
    const site = createStage(origin, 'public', '127.0.0.1')
    site.server.listen(0, '127.0.0.1')
    await once(site.server, 'listening')
    t.after(() => site.close())
    let ip = '192.0.2.20'
    let cookie = ''
    let identity
    const chat = { networkId: 'stage', target: '#stage' }
    async function api(path, body, expected = 200) {
      const events = path === 'events'
      const req = request({
        host: '127.0.0.1',
        port: site.server.address().port,
        method: body ? 'POST' : 'GET',
        path: '/api/' + path + (events ? '?' + new URLSearchParams({ identity }) : ''),
        headers: {
          Origin: origin,
          Host: 'stage.test',
          Cookie: cookie,
          ...(!events && identity && { 'X-Ghostlight-Identity': identity }),
          'X-Real-IP': ip,
          'Content-Type': 'application/json',
        },
      })
      req.end(body && JSON.stringify(body))
      const [res] = await once(req, 'response')
      assert.equal(res.statusCode, expected, path)
      if (events && expected === 200) return res
      if (path === 'guest') {
        const header = res.headers['set-cookie']?.[0]
        assert.ok(header?.includes('HttpOnly') && header.includes('Secure'))
        const token = header.split(';')[0]
        assert.ok(token !== cookie)
        cookie = token
      }
      return new Response(res).json()
    }
    async function join() {
      identity = undefined
      const session = await api('guest', {})
      assert.ok(session.authenticated && session.stage?.localOnly)
      identity = session.stage.identity
      assert.ok(identity && (await api('session')).stage?.identity === identity)
      const stream = await api('events')
      const ended = once(stream, 'end')
      stream.resume()
      let nick
      await t.waitFor(
        async () => {
          const state = await api('state')
          const network = state.networks.find(({ id }) => id === chat.networkId)
          assert.equal(network.status, 'online')
          assert.ok(network.chats.some((room) => room.target === chat.target && room.joined))
          nick = network.currentNick
          assert.ok(nick)
        },
        { timeout: 5000 },
      )
      return { nick, ended, stream, connectedAt: (await api('state')).networks[0].connectedAt }
    }
    const original = await join()
    // Exercise EPIC, the real IRCd, and routing back to the requesting chat.
    await api('input', { ...chat, text: '/whois ' + original.nick })
    await t.waitFor(
      async () => {
        const history = await api('history?' + new URLSearchParams(chat))
        assert.ok(
          history.messages.some(
            (line) =>
              line.target === chat.target &&
              line.lookup?.type === 'whois' &&
              line.text.includes(original.nick),
          ),
        )
      },
      { timeout: 5000 },
    )
    ip = '192.0.2.21'
    const session = await api('session')
    assert.equal(session.stage.identity, identity)
    assert.ok(session.authenticated)
    await api('input', { ...chat, text: 'Still connected' })
    const current = (await api('state')).networks[0]
    assert.equal(current.currentNick, original.nick)
    assert.equal(current.connectedAt, original.connectedAt)
    assert.equal(current.status, 'online')
    assert.equal(original.stream.readableEnded, false)
    await api('logout', {})
    await original.ended
    await api('events', undefined, 401)
  },
)
