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
      return { nick, ended }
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
    await api('input', { ...chat, text: 'Must be rejected' }, 401)
    await original.ended
    await api('events', undefined, 401)
    const replacement = await join()
    assert.notEqual(replacement.nick, original.nick)
    await api('logout', {})
    await replacement.ended
  },
)
