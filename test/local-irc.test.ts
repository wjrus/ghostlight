import assert from 'node:assert/strict'
import { once } from 'node:events'
import { mkdtempSync, rmSync } from 'node:fs'
import { createServer } from 'node:http'
import { connect, createServer as unixServer } from 'node:net'
import { test, type TestContext } from 'node:test'
import { localDial, serveLocal } from '../server/local-irc.ts'
import { ConnectionFailure } from '../server/transport.ts'

const stage = { host: 'irc.stage.test', port: 6697, tls: true }
const ip = '2001:db8::7'

async function fixture(t: TestContext) {
  const directory = mkdtempSync('/tmp/ghostlight-hosting-')
  const path = directory + '/hosting.sock'
  const server = createServer()
  await once(server.listen(path), 'listening')
  t.after(() => {
    server.close()
    rmSync(directory, { recursive: true, force: true })
  })
  return { server, path, dial: localDial(path, ip) }
}

test('the owner receives IRC bytes sent with the CONNECT reply', async (t) => {
  const { server, dial } = await fixture(t)
  server.on('connect', (req, socket) => {
    assert.equal(req.url, 'irc.stage.test:6697')
    assert.equal(req.headers['x-real-ip'], ip)
    socket.end('HTTP/1.1 200 Connection Established\r\n\r\nPING :hello\r\n')
  })
  const socket = await dial(stage, new AbortController().signal)
  const [line] = await once(socket, 'data')
  assert.equal(line.toString(), 'PING :hello\r\n')
  socket.destroy()
})

test('the private socket forwards both directions, including early client data, and can reopen', async (t) => {
  const { server, path, dial } = await fixture(t)
  const irc = unixServer((socket) => socket.pipe(socket))
  await once(irc.listen(path + '.irc'), 'listening')
  let enabled = true
  const stop = serveLocal(
    server,
    () => enabled,
    (address) => async (destination) => {
      assert.equal(address, ip)
      assert.deepEqual(destination, stage)
      const socket = connect(path + '.irc')
      await once(socket, 'connect')
      return socket
    },
  )
  t.after(() => {
    stop()
    irc.close()
  })

  const raw = connect(path)
  raw.write(
    'CONNECT irc.stage.test:6697 HTTP/1.1\r\nHost: localhost\r\nX-Real-IP: ' +
      ip +
      '\r\n\r\nNICK Alice\r\n',
  )
  let received = ''
  raw.on('data', (chunk) => {
    received += chunk
  })
  await t.waitFor(() => assert.match(received, /^HTTP\/1\.1 200 .*\r\n\r\nNICK Alice\r\n$/))
  enabled = false
  const closed = once(raw, 'close')
  stop()
  await closed
  await assert.rejects(dial(stage, new AbortController().signal), ConnectionFailure)

  enabled = true
  const controller = new AbortController()
  const socket = await dial(stage, controller.signal)
  socket.write('PRIVMSG #stage :hello\r\n')
  const [line] = await once(socket, 'data')
  assert.equal(line.toString(), 'PRIVMSG #stage :hello\r\n')
  const ended = once(socket, 'close')
  controller.abort()
  await ended
})

test('both sides reject other destinations, untrusted TLS settings and invalid addresses', async (t) => {
  const { server, path, dial } = await fixture(t)
  let calls = 0
  serveLocal(
    server,
    () => true,
    () => {
      calls++
      throw Error('Unexpected dial')
    },
  )
  const { signal } = new AbortController()
  for (const change of [
    { host: 'other.test' },
    { port: 6667 },
    { tls: false },
    { skipCertificateVerification: true },
    { tlsFingerprint: 'invalid' },
    { pinnedCertificate: 'invalid' },
  ])
    await assert.rejects(dial({ ...stage, ...change }, signal), { permanent: true })
  await assert.rejects(localDial(path, 'bad')(stage, signal), { permanent: true })
  for (const [destination, address] of [
    ['other.test:6697', ip],
    ['irc.stage.test:6667', ip],
    ['irc.stage.test:6697', '192.0.2.2, 192.0.2.1'],
    ['irc.stage.test:6697', 'fe80::1%lo'],
  ]) {
    const raw = connect(path)
    raw.write(
      'CONNECT ' +
        destination +
        ' HTTP/1.1\r\nHost: localhost\r\nX-Real-IP: ' +
        address +
        '\r\n\r\n',
    )
    const [response] = await once(raw, 'data')
    assert.match(response.toString(), /^HTTP\/1\.1 403 /)
    raw.destroy()
  }
  assert.equal(calls, 0)
})

test('shutdown, cancellation and timeouts stop an outstanding gateway dial', async (t) => {
  const { server, dial } = await fixture(t)
  const signals: AbortSignal[] = []
  const stop = serveLocal(
    server,
    () => true,
    () => async (_, signal) => {
      signals.push(signal)
      await once(signal, 'abort')
      throw Error('Canceled')
    },
  )
  t.after(stop)
  for (const reason of ['abort', 'shutdown', 'timeout']) {
    if (reason === 'timeout') t.mock.timers.enable({ apis: ['setTimeout'] })
    const controller = new AbortController()
    const failed = assert.rejects(dial(stage, controller.signal), ConnectionFailure)
    await once(server, 'connect')
    if (reason === 'abort') controller.abort()
    else if (reason === 'shutdown') stop()
    else {
      t.mock.timers.tick(10_001)
      t.mock.timers.reset()
    }
    await failed
    await t.waitFor(() => assert.ok(signals.at(-1)?.aborted))
  }
  assert.equal(signals.length, 3)
})
