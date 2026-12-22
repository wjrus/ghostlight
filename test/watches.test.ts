import assert from 'node:assert/strict'
import { randomBytes } from 'node:crypto'
import { once } from 'node:events'
import { mkdtempSync, rmSync } from 'node:fs'
import { createServer, type ServerResponse } from 'node:http'
import { test, type TestContext } from 'node:test'
import type { State, WatchList } from '../contract.ts'
import { webIdentity, webKey } from '../server/push.ts'
import { SessionClient } from '../server/session-client.ts'
import { syncState } from '../server/session-events.ts'
import { Store } from '../server/store.ts'
import { HttpError } from '../server/validation.ts'
import { Watches, type Blocked } from '../server/watches.ts'
import { WatchService } from '../server/watch-service.ts'
import { fixture, network } from './fixture.ts'

const room = { networkId: 'n', target: '#fixture' }
const speaker = { kind: 'speaker', value: 'Bob', once: true, expiresAt: 0 }
const phrase = { ...room, kind: 'phrase', value: 'literal %_', once: false, expiresAt: 0 }
const search = { name: 'Mentions', query: 'in:#fixture from:Carla after:2026-01-01 has:mention' }
const message = {
  ...room,
  nick: 'Bob',
  text: 'A LITERAL %_ phrase',
  kind: 'message' as const,
  self: false,
  highlight: false,
}

function setup(t: TestContext, blocked?: Blocked) {
  const store = new Store(':memory:', randomBytes(32))
  store.saveNetwork('n', network)
  const key = randomBytes(32)
  const watches = new Watches(store, key, blocked)
  t.after(() => store.close())
  return { store, key, watches }
}

test('the authenticated watch API validates scopes, operators, actions and timing', async (t) => {
  const app = await fixture()
  t.after(app.stop)
  const cookie = await app.login()
  assert.equal((await app.http('watches')).status, 401)
  assert.equal((await app.http('watches', { watch: speaker })).status, 401)
  const call = async (body?: object) => app.http('watches', body, cookie)
  const result = await call({ search })
  assert.equal(result.status, 200)
  const list = result.json as WatchList
  assert.deepEqual(list.searches, [{ id: 1, ...search }])
  for (const body of [
    { search },
    { search: { ...search, name: ' MENTIONS ' } },
    { search: { ...search, query: 'before:2026-02-30' } },
    { search: { ...search, query: ' ' } },
    { search: { ...search, query: 'a'.repeat(257) } },
    { watch: speaker, dismiss: 1 },
    { dismiss: -2 },
    { removeWatch: 0 },
    { removeSearch: '1' },
    { watch: { ...speaker, once: 1 } },
    { watch: { ...speaker, kind: 'unknown' } },
    { watch: { ...speaker, value: 'Bob\r\n' } },
    { watch: { ...speaker, target: '#fixture' } },
    { watch: { ...speaker, expiresAt: Date.now() - 1 } },
    { watch: { ...speaker, expiresAt: Date.now() + 366 * 86400000 } },
    { watch: { ...speaker, kind: 'join' } },
    { watch: { ...speaker, kind: 'op', value: '' } },
    { watch: { ...speaker, kind: 'phrase', value: ' '.repeat(6) } },
    { watch: { ...speaker, kind: 'phrase', value: 'x'.repeat(129) } },
    { watch: { ...speaker, extra: true } },
  ]) {
    assert.equal((await call(body)).status, 400, JSON.stringify(body))
  }
  assert.equal((await call({ watch: phrase })).status, 404)
  assert.equal((await call({ removeSearch: 1 })).status, 200)
  assert.equal((await call({ watch: speaker })).status, 200)
  assert.deepEqual((await call()).json, {
    watches: [{ ...speaker, id: 1 }],
    alerts: [],
    searches: [],
  })
  assert.equal((await call({ removeWatch: 1 })).status, 200)
  assert.deepEqual((await call()).json, { watches: [], alerts: [], searches: [] })
})

test('web key domains and row identities protect settings across service replacement', (t) => {
  const { store } = setup(t)
  const directory = mkdtempSync('/tmp/ghostlight-watches-')
  t.after(() => rmSync(directory, { recursive: true, force: true }))
  const path = directory + '/identity'
  const watches = new Watches(store, webKey(webIdentity(store, path), 'watches'))
  watches.change({ search })
  watches.change({ watch: phrase })
  watches.change({ watch: speaker })
  const expected = watches.list()
  const identity = webIdentity(store, path)
  assert.deepEqual(new Watches(store, webKey(identity, 'watches')).list(), expected)
  assert.throws(() => new Watches(store, webKey(identity, 'personal')).list(), HttpError)
  for (const row of store.sql
    .all`SELECT settings FROM watches UNION ALL SELECT settings FROM saved_searches`) {
    assert.ok(row.settings instanceof Uint8Array)
    for (const secret of [search.name, search.query, phrase.value, speaker.value])
      assert.ok(!Buffer.from(row.settings).includes(secret))
  }
  store.sql.run`UPDATE watches SET settings=(SELECT settings FROM watches WHERE id=1) WHERE id=2`
  assert.throws(() => watches.list(), HttpError)
})

test('catch-up consumes one-shot matches exactly once, filters hidden, muted and snoozed chats and honors network scope', (t) => {
  let blocked = false
  const { store, key, watches } = setup(t, () => blocked)
  store.saveNetwork('other', network)
  store.append(message)
  watches.change({ watch: { ...speaker, ...room } })
  watches.change({ watch: phrase })
  const scan = () => watches.scan(store.preferences())
  assert.equal(scan().changed, false)
  store.append({ ...message, networkId: 'other' })
  store.append({ ...message, target: '#elsewhere' })
  store.append({ ...message, self: true })
  store.append({ ...message, kind: 'output' })
  store.savePreferences({ mute: { networkId: 'n', nick: 'BoB', muted: true } })
  store.append(message)
  store.savePreferences({ mute: { networkId: 'n', nick: 'Bob', muted: false } })
  assert.equal(scan().changed, false)
  blocked = true
  store.append(message)
  assert.equal(scan().changed, false)
  blocked = false
  store.append(message)
  store.sql.run`UPDATE chats SET hidden=1 WHERE network='n' AND key='#fixture'`
  assert.equal(scan().changed, false)
  store.openChat('n', '#fixture')
  const preferences = store.preferences()
  preferences.rooms = {
    'n/#fixture': { pinned: false, group: '', notifications: 'none', highlights: [] },
  }
  store.append(message)
  assert.equal(watches.scan(preferences).changed, false)
  const first = store.append({ ...message, nick: 'BOB', kind: 'action' }).message.id
  const second = store.append(message).message.id
  const resumed = new Watches(store, key)
  assert.deepEqual(resumed.scan(store.preferences()), { changed: true, more: false })
  assert.deepEqual(scan(), { changed: false, more: false })
  const { alerts, watches: rules } = resumed.list()
  assert.deepEqual(
    alerts.map((alert) => [alert.messageId, alert.watch.kind]),
    [
      [second, 'phrase'],
      [first, 'phrase'],
      [first, 'speaker'],
    ],
  )
  assert.equal(rules.length, 1)
  assert.ok(!JSON.stringify(alerts).includes(message.text))
  store.sql.run`DELETE FROM messages WHERE id=${first}`
  assert.equal(resumed.list().alerts.length, 1)
  assert.equal(store.sql.get`SELECT count(*) AS n FROM watches`?.n, 1)
  assert.deepEqual(resumed.change({ dismiss: alerts[0].id }).alerts, [])
  resumed.change({ search: { ...search, networkId: 'n' } })
  store.deleteNetwork('n')
  assert.deepEqual(watches.list(), { watches: [], alerts: [], searches: [] })
})

test('limits bound matching work, rule and search counts, expiry and retained alerts', (t) => {
  t.mock.timers.enable({ apis: ['Date'], now: Date.now() })
  const { store, watches } = setup(t)
  for (let i = 0; i < 24; i++) watches.change({ search: { ...search, name: 'Search ' + i } })
  assert.throws(() => watches.change({ search }), HttpError)
  for (let i = 0; i < 32; i++)
    watches.change({ watch: { ...speaker, value: 'User' + i, expiresAt: Date.now() + 50 } })
  assert.throws(() => watches.change({ watch: phrase }), HttpError)
  t.mock.timers.tick(50)
  assert.ok(watches.expire())
  assert.equal(watches.list().watches.length, 0)
  watches.change({ watch: phrase })
  for (let i = 0; i < 134; i++) store.append(message)
  assert.equal(watches.scan(store.preferences()).more, true)
  assert.equal(watches.scan(store.preferences()).more, false)
  const list = watches.list()
  assert.equal(list.alerts.length, 100)
  assert.equal(list.alerts[0].messageId, 134)
  assert.equal(list.alerts.at(-1)?.messageId, 35)
  store.deleteNetwork('n')
  assert.equal(watches.list().alerts.length, 0)
  assert.equal(watches.list().searches.length, 24)
})

function snapshot(store: Store): State {
  return {
    networks: [
      {
        ...network,
        id: 'n',
        status: 'online',
        currentNick: 'Alice',
        error: '',
        connectedAt: 123,
        hasSaslPassword: false,
        hasServerPassword: false,
        chats: [
          {
            target: '#fixture',
            kind: 'channel',
            topic: '',
            joined: true,
            readThrough: 0,
            lastId: 0,
            unread: 0,
            mentions: 0,
            members: [{ nick: 'Alice', prefix: '', away: false }],
          },
        ],
      },
    ],
    preferences: store.preferences(),
    themeRevision: 0,
    scripts: [],
  }
}

test('roster changes need a baseline on the same network connection and respect mutes', (t) => {
  const { store, watches } = setup(t)
  watches.change({ watch: { ...speaker, ...room, kind: 'join' } })
  watches.change({ watch: { ...phrase, kind: 'topic', value: '' } })
  watches.change({ watch: { ...phrase, kind: 'op', value: '' } })
  const previous = snapshot(store)
  const next = snapshot(store)
  const chat = next.networks[0].chats[0]
  chat.members.push({ nick: 'bOb', prefix: '', away: false })
  chat.members[0].prefix = '@'
  chat.topic = 'New topic'
  assert.equal(watches.observe(next, next), false)
  next.networks[0].connectedAt = 456
  assert.equal(watches.observe(previous, next), false)
  next.networks[0].connectedAt = 123
  next.preferences.mutedNicks = { n: ['BOB'] }
  assert.ok(watches.observe(previous, next))
  assert.deepEqual(
    watches.list().alerts.map((a) => a.watch.kind),
    ['op', 'topic'],
  )
  delete next.preferences.mutedNicks
  assert.ok(watches.observe(next, previous))
  assert.equal(watches.list().alerts.length, 3, 'Only clearing the topic matched.')
  assert.ok(watches.observe(previous, next))
  assert.deepEqual(
    watches
      .list()
      .alerts.slice(0, 3)
      .map((a) => a.watch.kind),
    ['op', 'topic', 'join'],
  )
  assert.ok(watches.list().alerts.every((alert) => alert.messageId === undefined))
})

test('one private stream observes roster and message events with no browser and tears down after logout', async (t) => {
  const { store, watches } = setup(t)
  const directory = mkdtempSync('/tmp/ghostlight-watch-stream-')
  const socket = directory + '/irc.sock'
  const digest = randomBytes(32).toString('hex')
  store.sql.run`INSERT INTO sessions(hash,expires) VALUES(${digest},${Date.now() + 60000})`
  const previous = snapshot(store)
  const next = snapshot(store)
  next.networks[0].chats[0].topic = 'Changed'
  let calls = 0,
    changes = 0
  const response = Promise.withResolvers<ServerResponse>()
  const server = createServer((req, res) => {
    calls++
    assert.equal(req.url, '/api/events?sync=1')
    assert.equal(req.headers['x-ghostlight-session'], digest)
    assert.equal(req.headers.cookie, undefined)
    res.write('state ' + JSON.stringify(previous) + '\n')
    response.resolve(res)
  })
  server.listen(socket)
  await once(server, 'listening')
  const sessions = new SessionClient(socket)
  const monitor = new WatchService(store, sessions, watches, () => changes++)
  try {
    watches.change({ watch: { ...phrase, kind: 'topic', value: '' } })
    watches.change({ watch: speaker })
    monitor.refresh()
    monitor.refresh()
    const res = await response.promise
    res.write('sync ' + JSON.stringify(syncState(previous, next)) + '\n')
    await t.waitFor(() => assert.equal(changes, 1))
    const stored = store.append(message).message
    res.write('message ' + JSON.stringify(stored) + '\n')
    await t.waitFor(() => assert.equal(changes, 2))
    assert.equal(calls, 1)
    assert.deepEqual(
      watches.list().alerts.map((alert) => alert.watch.kind),
      ['speaker', 'topic'],
    )
    store.sql.run`DELETE FROM sessions`
    monitor.refresh()
    await t.waitFor(() => assert.ok(res.destroyed))
  } finally {
    monitor.stop()
    sessions.stop()
    server.close()
    rmSync(directory, { recursive: true, force: true })
  }
})
