import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { test } from 'node:test'
import type { Network, State } from '../contract.ts'
import { fixture, network } from './fixture.ts'
import { syntheticIRC } from './irc-server.ts'

test(
  'read-only storage preserves IRC, live aliases, confirmed changes and input receipts',
  { timeout: 20_000 },
  async (t) => {
    const irc = await syntheticIRC()
    t.after(irc.stop)
    let connections = 0
    const app = await fixture({
      dial(destination, signal) {
        connections++
        return irc.dial(destination, signal)
      },
    })
    t.after(app.stop)
    const cookie = await app.login()
    async function call(path: string, body?: object, status = 200) {
      const result = await app.http(path, body, cookie)
      assert.equal(result.status, status, path)
      return result.json
    }
    const { id: networkId } = (await call('network', { ...network, autoConnect: true })) as Network
    const target = '#fixture'
    const state = async () => ((await call('state')) as State).networks[0]
    const input = (text: string, sendId?: string, status = 200) =>
      call('input', { networkId, target, text, sendId }, status)
    await t.waitFor(
      async () => assert.ok((await state()).chats.find((chat) => chat.target === target)?.joined),
      { timeout: 7500 },
    )
    await input('/alias checkbuffer {say buffered-$*}')
    await input('/checkbuffer before')
    await t.waitFor(() => assert.ok(irc.received.includes('PRIVMSG #fixture :buffered-before')))
    const opened = await state()

    // SQLite still allows authentication reads, but all writes fail.
    app.store.db.exec('PRAGMA query_only = ON')
    const text = 'A message while saving was paused'
    irc.send(':bob!b@example.org PRIVMSG #fixture :' + text, 'PING :while-paused')
    await t.waitFor(async () => {
      assert.ok((await state()).historyPaused)
      assert.ok(irc.received.some((line) => /^PONG :?while-paused$/.test(line)))
    })
    const sendId = randomUUID()
    const statusPath = 'input-status?' + new URLSearchParams({ networkId, sendId })
    assert.deepEqual(await call(statusPath), { accepted: false })
    await input('/checkbuffer once', sendId)
    await input('/checkbuffer once', sendId)
    await input('/checkbuffer conflict', sendId, 409)
    await input('/checkbuffer invalid', 'not-an-id', 400)
    assert.deepEqual(await call(statusPath), { accepted: true })
    assert.equal((await app.http(statusPath)).status, 401)
    await input('/nick OtherNick')
    await call('join', { networkId, target: '#second' })
    await t.waitFor(async () => {
      const live = await state()
      assert.equal(live.status, 'online')
      assert.equal(live.nick, 'OtherNick')
      assert.deepEqual(live.channels, [target, '#second'])
    })
    assert.equal(
      app.store.history(networkId, target, Number.MAX_SAFE_INTEGER, text).messages.length,
      0,
    )
    const resumedAt = Date.now()
    app.store.db.exec('PRAGMA query_only = OFF')
    await t.waitFor(async () => assert.equal((await state()).historyPaused, false), {
      timeout: 7500,
    })
    const messages = app.store.history(networkId, target, Number.MAX_SAFE_INTEGER, text).messages
    assert.equal(messages.length, 1)
    assert.ok(messages[0].time <= resumedAt)
    assert.equal(app.store.networks()[0].config.nick, 'OtherNick')
    assert.deepEqual(app.store.networks()[0].config.channels, [target, '#second'])

    // Do not part #second or reconnect for a stale settings form.
    const previous = {
      ...network,
      id: networkId,
      autoConnect: true,
      previousNick: opened.nick,
      previousName: opened.name,
      previousChannels: opened.channels,
      previousConnectionRevision: opened.connectionRevision,
    }
    await call('network', { ...previous, channels: ['#third'] }, 409)
    await call('network', { ...previous, name: 'Renamed' })
    const merged = await state()
    assert.equal(merged.name, 'Renamed')
    assert.deepEqual(merged.channels, [target, '#second'])
    assert.equal(merged.nick, 'OtherNick')

    await input('/checkbuffer after')
    await t.waitFor(() => assert.ok(irc.received.includes('PRIVMSG #fixture :buffered-after')))
    assert.equal(connections, 1)
    assert.deepEqual(
      irc.received.filter((line) => /^PART|^QUIT|:buffered-(?:once|conflict|invalid)/.test(line)),
      ['PRIVMSG #fixture :buffered-once'],
    )
  },
)
