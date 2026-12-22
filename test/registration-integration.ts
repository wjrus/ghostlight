import assert from 'node:assert/strict'
import { once } from 'node:events'
import { mkdtempSync, rmSync } from 'node:fs'
import { createServer } from 'node:net'
import { test } from 'node:test'
import type { Network, State } from '../contract.ts'
import { fixture, network } from './fixture.ts'
import { syntheticIRC } from './irc-server.ts'

test(
  'only a verified IRC connection reaches the private registration socket, which closes at welcome',
  { timeout: 12000 },
  async (t) => {
    const root = mkdtempSync('/tmp/ghostlight-ident-')
    const identSocket = root + '/ident'
    const notices: string[] = []
    let closed = 0
    const helper = createServer((socket) => {
      const index = notices.push('') - 1
      socket.on('data', (data) => (notices[index] += data.toString()))
      socket.on('close', () => closed++)
      socket.write('REA')
      setImmediate(() => socket.write('DY\n'))
    })
    await once(helper.listen(identSocket), 'listening')
    t.after(() => {
      helper.close()
      rmSync(root, { recursive: true, force: true })
    })
    const irc = await syntheticIRC()
    t.after(irc.stop)
    let expected = ''
    const app = await fixture({
      identSocket,
      dial: async (destination, signal) => {
        const socket = await irc.dial(destination, signal)
        expected =
          [
            socket.localAddress,
            socket.localPort,
            socket.remoteAddress,
            socket.remotePort,
            network.username,
          ].join(' ') + '\n'
        return socket
      },
    })
    t.after(app.stop)
    const cookie = await app.login()
    const add = async (host: string) =>
      assert.equal(
        (await app.http('network', { ...network, host, autoConnect: true }, cookie)).status,
        200,
      )
    await add('wrong.example.org')
    await t.waitFor(() => assert.equal(closed, 1))
    assert.deepEqual(notices, [''])
    await add(network.host)
    await t.waitFor(() => assert.equal(closed, 2))
    assert.ok(irc.received.includes('NICK Alice'))
    assert.ok(expected)
    assert.deepEqual(notices, ['', expected])
  },
)

test(
  'recent activity and manual presence in another session take priority over idle automation',
  { timeout: 12000 },
  async (t) => {
    const irc = await syntheticIRC()
    t.after(irc.stop)
    const app = await fixture({
      dial: irc.dial,
      identSocket: '/tmp/ghostlight-test-no-helper/missing.sock',
    })
    t.after(app.stop)
    const first = await app.login()
    const { id: networkId } = (await app.http('network', { ...network, autoConnect: true }, first))
      .json as Network
    await t.waitFor(() => assert.ok(irc.received.includes('JOIN #fixture')))
    const { connectedAt } = ((await app.http('state', undefined, first)).json as State).networks[0]
    const send = async (session: string, text: string, automatic?: number) =>
      (await app.http('input', { networkId, connectedAt, target: '*', text, automatic }, session))
        .status
    const away = '//away Away from keyboard'
    const second = (await app.http('login', { password: app.password })).cookie
    assert.equal(await send(first, away, 5), 423)
    assert.ok(!irc.received.some((line) => line.startsWith('AWAY')))
    app.store.sql.run`UPDATE devices SET active=${Date.now() - 600000}`
    assert.equal(await send(first, away, 5), 200)
    await t.waitFor(() => assert.ok(irc.received.some((line) => line.startsWith('AWAY'))))
    assert.equal(await send(second, '//away', 5), 409)
    assert.equal(await send(second, '/away At lunch'), 200)
    assert.equal(await send(first, '//away', 5), 409)
    assert.equal(await send(first, '//nick Alice2', 0), 409)
    await t.waitFor(() => assert.ok(irc.received.some((line) => line.includes('At lunch'))))
    assert.equal(irc.received.filter((line) => line.startsWith('AWAY')).length, 2)
    assert.ok(!irc.received.includes('NICK Alice2'))
  },
)
