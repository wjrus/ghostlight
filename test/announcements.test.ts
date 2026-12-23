import assert from 'node:assert/strict'
import { once } from 'node:events'
import { mkdtempSync, rmSync } from 'node:fs'
import { createServer } from 'node:http'
import { createInterface } from 'node:readline'
import { text } from 'node:stream/consumers'
import { test, type TestContext } from 'node:test'
import { fixture as ownerFixture, origin } from './fixture.ts'
import { announce } from '../demo/announcements.ts'

const name = 'irc.example.org'
const ip = '192.0.2.3'
const welcome = `:${name} 001 Ghostlight :Welcome\r\n`
const login = `:${name} 381 Ghostlight :Operator\r\n`

async function fixture(t: TestContext, registration: string, reply?: (marker: string) => string) {
  const dir = mkdtempSync('/tmp/ghostlight-notice-')
  const server = createServer()
  const received: string[] = []
  server.on('connect', (req, socket) => {
    assert.equal(req.url, 'irc.stage.test:6697')
    assert.equal(req.headers['x-real-ip'], ip)
    socket.write('HTTP/1.1 200 Connection Established\r\n\r\nPING :ready\r\n')
    createInterface({ input: socket }).on('line', (line) => {
      received.push(line)
      if (line === 'PONG :ready') {
        socket.write(registration)
        if (!reply) socket.end()
      }
      if (line.startsWith('PING :')) socket.end(reply?.(line.slice(6)) ?? '')
    })
  })
  await once(server.listen(dir + '/hosting.sock'), 'listening')
  t.after(() => {
    server.close()
    rmSync(dir, { recursive: true, force: true })
  })
  return { dir, received }
}

test('a private operator broadcasts once and waits for the server response', async (t) => {
  const { dir, received } = await fixture(
    t,
    welcome + login + login,
    (marker) => `:${name} PONG ${name} :${marker}\r\n`,
  )
  await announce(dir, ip, 'unrealircd', name, '  Check the lobby  ')
  assert.deepEqual(received.slice(0, -1), [
    'NICK Ghostlight',
    'USER notice 0 * :Ghostlight announcements',
    'PONG :ready',
    'NOTICE $* :[Announcement from irc.example.org] Check the lobby',
  ])
  assert.match(received.at(-1)!, /^PING :[a-f0-9]{24}$/)
})

test('no announcement on a forged or mismatched operator response', async (t) => {
  const forged = login.replace(name, 'guest!user@' + name)
  const other = login.replace('Ghostlight', 'Other')
  const { dir, received } = await fixture(t, login + welcome + forged + other)
  await assert.rejects(announce(dir, ip, 'unrealircd', name, 'Hello'))
  assert.equal(
    received.some((line) => line.startsWith('NOTICE ')),
    false,
  )
})

test('a denied or unconfirmed announcement fails without retry', async (t) => {
  for (const response of ['denied', 'wrong pong', 'silent']) {
    const { dir, received } = await fixture(t, welcome + login, (marker) => {
      const error = response === 'denied' ? `:${name} 481 Ghostlight :Denied\r\n` : ''
      const token = response === 'wrong pong' ? 'other' : marker
      return error + `:${name} PONG ${name} :${token}\r\n`
    })
    const daemon = response === 'silent' ? 'ergo' : 'inspircd'
    await assert.rejects(announce(dir, ip, daemon, name, 'Hello'))
    assert.equal(received.filter((line) => line.startsWith('NOTICE ')).length, 1)
  }
})

test('reject IRC framing or control characters before opening the private socket', async () => {
  for (const text of ['Hi\r\nKILL Bob :bad', '\u0001ACTION Hi\u0001', '🌐'.repeat(76)]) {
    await assert.rejects(announce('', ip, 'unrealircd', name, text), { status: 400 })
  }
  await assert.rejects(announce('', ip, 'unrealircd', name + '\nQUIT', 'Hello'), { status: 503 })
})

test('the owner session supplies the verified address and sends only the reviewed notice', async (t) => {
  const dir = mkdtempSync('/tmp/ghostlight-host-')
  const hostingSocket = dir + '/hosting.sock'
  const changes: unknown[] = []
  const gateway = createServer(async (request, response) => {
    assert.equal(request.url, '/hosting')
    assert.equal(request.headers.cookie, undefined)
    changes.push(JSON.parse(await text(request)))
    response.setHeader('Content-Type', 'application/json')
    response.end(
      JSON.stringify({
        enabled: true,
        signup: true,
        clients: 0,
        url: origin + '/chat',
        announcements: true,
      }),
    )
  })
  await once(gateway.listen(hostingSocket), 'listening')
  t.after(() => {
    gateway.close()
    rmSync(dir, { recursive: true, force: true })
  })
  const app = await ownerFixture({ hostingSocket })
  t.after(app.stop)
  const cookie = await app.login()
  const payload = {
    action: 'announce',
    message: 'Hello everyone',
    address: '192.0.2.33',
    target: '#other',
    enabled: false,
  }
  const headers = { 'X-Real-IP': ip }
  assert.equal((await app.http('hosting', payload, '', headers)).status, 401)
  assert.equal((await app.http('hosting', payload, cookie)).status, 403)
  assert.equal((await app.http('hosting', payload, cookie, headers)).status, 200)
  assert.deepEqual(changes, [{ action: 'announce', message: payload.message, address: ip }])
})
