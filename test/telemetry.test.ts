import assert from 'node:assert/strict'
import { randomBytes } from 'node:crypto'
import { once } from 'node:events'
import { mkdtempSync, rmSync } from 'node:fs'
import { connect, createServer, type Socket } from 'node:net'
import { test } from 'node:test'
import { lines, send, type ToRunner } from '../protocol.ts'
import { NetworkSession } from '../server/network.ts'
import { Store } from '../server/store.ts'
import { network } from './fixture.ts'

test(
  'latency samples the existing idle heartbeat without extra traffic or altering EPIC5 replies',
  { timeout: 5000 },
  async (t) => {
    t.mock.timers.enable({ apis: ['Date', 'setInterval'], now: Date.now() })
    const dir = mkdtempSync('/tmp/ghostlight-telemetry-')
    const store = new Store(':memory:', randomBytes(32))
    const config = { ...network, autoConnect: true, channels: [], serverPassword: '123456' }
    store.saveNetwork('test', config)
    const wire: string[] = []
    const forwarded: string[] = []
    let peer: Socket
    const irc = createServer((socket) => {
      peer = socket
      lines(
        socket,
        4096,
        (line) => wire.push(line.toString()),
        () => assert.fail('unexpected IRC traffic'),
      )
      socket.write(
        ':s 001 Alice :Welcome\r\n:s 005 Alice TOPICLEN=123456 NICKLEN=17 :are supported\r\n',
      )
    })
    const engine = createServer((socket) => {
      lines(
        socket,
        4096,
        (line) => {
          const frame = JSON.parse(line.toString()) as ToRunner
          if (frame.type === 'start') send(socket, { type: 'ready' })
          else if (frame.type === 'receive')
            forwarded.push(Buffer.from(frame.data, 'base64').toString())
        },
        () => assert.fail('unexpected runner traffic'),
      )
    })
    const session = new NetworkSession(
      'test',
      config,
      store,
      { changed() {}, counts() {}, message() {} },
      { engineSocket: dir + '/engine', dial: async () => connect(dir + '/irc') },
    )
    t.after(() => {
      session.dispose(false)
      irc.close()
      engine.close()
      store.close()
      rmSync(dir, { recursive: true, force: true })
    })
    await Promise.all([
      once(irc.listen(dir + '/irc'), 'listening'),
      once(engine.listen(dir + '/engine'), 'listening'),
    ])
    session.start()
    await t.waitFor(() => assert.equal(forwarded.length, 2))
    const first = session.snapshot()
    assert.equal(first.status, 'online')
    assert.deepEqual(first.features, [{ name: 'NICKLEN', value: '17' }])
    t.mock.timers.tick(120000)
    assert.deepEqual(wire, ['PASS :123456'])
    t.mock.timers.tick(30000)
    await t.waitFor(() => assert.deepEqual(wire, ['PASS :123456', 'PING :ghostlight']))
    peer!.write(':s PONG s :another\r\n')
    await t.waitFor(() => assert.equal(forwarded.at(-1), ':s PONG s :another'))
    assert.equal(session.snapshot().connections?.[0].latencyMs, undefined)
    peer!.write(':s PONG s :ghostlight\r\n')
    await t.waitFor(() => assert.equal(session.snapshot().connections?.[0].measuredAt, Date.now()))
    const measured = session.snapshot().connections![0]
    assert.ok(measured.latencyMs! >= 0)
    assert.equal(first.connections?.[0].measuredAt, undefined)
    session.stop()
    assert.deepEqual(session.snapshot().features, [])
    assert.deepEqual(session.snapshot().connections, [{ ...measured, disconnectedAt: Date.now() }])
    assert.equal(measured.disconnectedAt, undefined)
    assert.equal(forwarded.length, 3)
  },
)
