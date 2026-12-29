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

test(
  'a timed-out login releases the saved nick without a browser or another registration',
  { timeout: 15000 },
  async (t) => {
    const irc = await syntheticIRC()
    t.after(irc.stop)
    const app = await fixture({ dial: irc.dial })
    t.after(app.stop)
    const cookie = await app.login()
    const add = await app.http('network', { ...network, nick: 'Taken', autoConnect: true }, cookie)
    assert.equal(add.status, 200)
    const { id: networkId } = add.json as Network
    const state = async () =>
      ((await app.http('state', undefined, cookie)).json as State).networks[0]
    const say = async (text: string) => {
      assert.equal(
        (await app.http('input', { networkId, target: '#fixture', text }, cookie)).status,
        200,
      )
    }
    await t.waitFor(() => assert.ok(irc.received.includes('JOIN #fixture')))
    const initial = await state()
    assert.equal(initial.currentNick, 'Taken_')
    assert.equal(initial.nick, 'Taken')
    await say('/alias showname {me connected as $N}')
    irc.send(':Taken!alice@example.org JOIN :#fixture')
    await t.waitFor(async () =>
      assert.ok(
        (await state()).chats.some((chat) =>
          chat.members.some((member) => member.nick === 'Taken'),
        ),
      ),
    )
    irc.releaseNick()
    await t.waitFor(async () => assert.equal((await state()).currentNick, 'Taken'))
    assert.equal((await state()).connectedAt, initial.connectedAt)
    assert.equal(app.store.networks()[0].config.nick, 'Taken')
    assert.deepEqual(
      irc.received.filter((line) => line.startsWith('NICK ')),
      ['NICK Taken', 'NICK Taken_', 'NICK Taken'],
    )
    await say('/showname')
    await t.waitFor(() =>
      assert.ok(irc.received.includes('PRIVMSG #fixture :\x01ACTION connected as Taken\x01')),
    )
    assert.equal(irc.received.filter((line) => line.startsWith('USER ')).length, 1)
  },
)

test(
  'preferred nicknames survive reconnects and a manual nick takes precedence across devices',
  { timeout: 15000 },
  async (t) => {
    const irc = await syntheticIRC()
    t.after(irc.stop)
    const app = await fixture({ dial: irc.dial })
    t.after(app.stop)
    const cookie = await app.login()
    const other = (await app.http('login', { password: app.password })).cookie
    const row = (await app.http('network', { ...network, autoConnect: true }, cookie))
      .json as Network
    const networkId = row.id
    const state = async () =>
      ((await app.http('state', undefined, cookie)).json as State).networks[0]
    const nicks = ['Studio', 'Alice']
    await t.waitFor(() => assert.ok(irc.received.includes('JOIN #fixture')))
    const before = await state()
    const save = await app.http(
      'nicknames',
      {
        networkId,
        previousConnectionRevision: row.connectionRevision,
        nicknames: { nicks, recover: true },
      },
      cookie,
    )
    assert.equal(save.status, 200)
    await t.waitFor(async () => assert.equal((await state()).currentNick, 'Studio'))
    assert.equal((await state()).connectedAt, before.connectedAt)
    const reconnect = irc.received.length
    assert.equal(
      (await app.http('restart', { networkId, connectedAt: before.connectedAt }, cookie)).status,
      200,
    )
    await t.waitFor(() => assert.ok(irc.received.slice(reconnect).includes('JOIN #fixture')))
    assert.deepEqual(
      irc.received.slice(reconnect).filter((line) => line.startsWith('NICK ')),
      ['NICK Studio'],
    )
    const input = { networkId, target: '*', connectedAt: (await state()).connectedAt }
    assert.equal(
      (await app.http('input', { ...input, text: '//nick Legacy', automatic: 0 }, other)).status,
      409,
    )
    assert.equal((await app.http('input', { ...input, text: '/nick Chosen' }, other)).status, 200)
    await t.waitFor(async () => assert.equal((await state()).currentNick, 'Chosen'))
    assert.equal((await state()).nick, 'Chosen')
    assert.deepEqual(app.store.networks()[0].config.nicknames, { nicks, recover: false })
    assert.ok(!irc.received.includes('NICK Legacy'))
  },
)
