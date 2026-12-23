// Run via stdin inside the local gateway. See demo/README.md.
import assert from 'node:assert/strict'
import { randomBytes } from 'node:crypto'
import { once } from 'node:events'
import { readFileSync } from 'node:fs'
import { request } from 'node:http'
import { BlockList, isIPv6 } from 'node:net'
import { createInterface } from 'node:readline'
import test from 'node:test'
import { connect } from 'node:tls'
import { createStage, registration } from './demo/gateway.ts'

const host = 'irc.stage.test'
const ca = readFileSync('/run/stage/cert.pem')
const password = readFileSync('/run/stage/webirc', 'utf8').trim()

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
      if (line.includes('Invalid password')) return 'wrong password'
      throw new Error('Unexpected registration failure')
    }
    if (line.startsWith(`:${host} 001 ${nick} `)) {
      assert.ok(credential && credential === password, 'Unapproved client registered')
      socket.write(`WHOIS ${nick}\r\n`)
    }
    if (line.startsWith(`:${host} 378 ${nick} ${nick} `)) {
      // UnrealIRCd may expand compressed IPv6 literals in WHOIS.
      const family = isIPv6(address) ? 'ipv6' : 'ipv4'
      const expected = new BlockList()
      expected.addAddress(address, family)
      assert.ok(expected.check(line.split(' ').at(-1), family))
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

test('UnrealIRCd sees the original IPv6 address', { timeout: 10000 }, async (t) => {
  assert.equal(await register(t, '2001:db8::11', password), 'verified address')
})

test(
  'a changed visitor address ends the old stream and requires a fresh guest',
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
    async function api(path, body, expected = 200) {
      const req = request({
        host: '127.0.0.1',
        port: site.server.address().port,
        method: body ? 'POST' : 'GET',
        path: '/api/' + path,
        headers: {
          Origin: origin,
          Host: 'stage.test',
          Cookie: cookie,
          'X-Real-IP': ip,
          'Content-Type': 'application/json',
        },
      })
      req.end(body && JSON.stringify(body))
      const [res] = await once(req, 'response')
      assert.equal(res.statusCode, expected)
      if (path !== 'events') res.resume()
      return res
    }
    async function join() {
      const res = await api('join', {})
      const header = res.headers['set-cookie']?.[0]
      assert.ok(header?.includes('HttpOnly') && header.includes('Secure'))
      const token = header.split(';')[0]
      assert.ok(token !== cookie)
      cookie = token
      const stream = await api('events')
      const ended = once(stream, 'end')
      const lines = createInterface({ input: stream })
      for await (const line of lines) {
        if (!line.startsWith('data: ')) continue
        const state = JSON.parse(line.slice(6))
        if (state.online) return { nick: state.nick, ended }
      }
      throw new Error('Guest failed to join')
    }
    const original = await join()
    ip = '192.0.2.21'
    await api('input', { text: 'Must be rejected' }, 401)
    await original.ended
    await api('events', undefined, 401)
    const replacement = await join()
    assert.notEqual(replacement.nick, original.nick)
    await api('leave', {})
    await replacement.ended
  },
)
