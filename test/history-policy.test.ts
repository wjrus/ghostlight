import assert from 'node:assert/strict'
import { randomBytes } from 'node:crypto'
import { EventEmitter } from 'node:events'
import type { ServerResponse } from 'node:http'
import { test } from 'node:test'
import type { Network, State } from '../contract.ts'
import type { Auth } from '../server/auth.ts'
import { Events } from '../server/events.ts'
import { HistoryQuery } from '../server/history-query.ts'
import { PendingHistory } from '../server/pending-history.ts'
import { PersonalStore } from '../server/personal.ts'
import { changeReading, readingList } from '../server/reading-list.ts'
import { SessionEvents } from '../server/session-events.ts'
import { Store } from '../server/store.ts'
import { Watches } from '../server/watches.ts'
import { fixture, network } from './fixture.ts'

const day = 86400000
const chat = { networkId: 'n', target: '#fixture' }
const line = {
  ...chat,
  kind: 'message' as const,
  nick: 'Bob',
  self: false,
  highlight: true,
  text: 'Synthetic note',
}
const save = {
  target: '#FiXTURe',
  action: 'save',
  revision: 0,
  days: 0,
  networkDays: 0,
  sensitive: false,
  eraseExisting: false,
  confirm: true,
}

test('privacy changes and private views require authorization, confirmation and a fresh revision', async (t) => {
  const app = await fixture()
  t.after(app.stop)
  assert.equal((await app.http('privacy', save)).status, 401)
  assert.equal((await app.http('private-stream', chat)).status, 401)
  const cookie = await app.login()
  const second = (await app.http('login', { password: app.password })).cookie
  const { id: networkId } = (await app.http('network', network, cookie)).json as Network
  const address = { networkId, target: chat.target }
  const change = (body: object) => app.http('privacy', { ...save, ...address, ...body }, cookie)
  for (const invalid of [
    { confirm: false },
    { sensitive: 'true' },
    { days: -1 },
    { networkDays: 9 },
    { eraseExisting: true },
    { sensitive: true, target: '*' },
    { action: 'erase', scope: 'unknown' },
    { action: 'erase', scope: 'message', value: 0 },
  ]) {
    assert.equal((await change(invalid)).status, 400)
  }
  assert.equal((await app.http('private-stream', address, cookie)).status, 409)
  assert.equal((await change({ sensitive: true })).status, 200)
  assert.equal((await change({ sensitive: false })).status, 409)
  const path = 'events?private='
  assert.equal(
    (await app.http(path + '1&networkId=' + networkId + '&target=%23fixture', undefined, cookie))
      .status,
    400,
  )
  const { ticket } = (await app.http('private-stream', address, cookie)).json as { ticket: string }
  assert.match(ticket, /^[a-zA-Z0-9_-]{32}$/)
  assert.equal((await app.http(path + ticket, undefined, second)).status, 403)
  assert.equal((await app.http('input', { ...address, text: 'stale' }, cookie)).status, 409)
  assert.equal((await change({ sensitive: false, revision: 1 })).status, 200)
  assert.equal((await app.http(path + ticket, undefined, cookie)).status, 409)
  assert.equal((await app.http(path + ticket, undefined, cookie)).status, 403)
  assert.equal(
    (await app.http('input', { ...address, text: 'stale', private: true }, cookie)).status,
    409,
  )
})

test('private stream references expire after one use or fifteen seconds', (t) => {
  t.mock.timers.enable({ apis: ['Date'] })
  const events = new Events({ active: () => true } as unknown as Auth)
  t.after(() => events.stop())
  const issue = () => events.issue('session', 'n', '#room').ticket
  const ticket = issue()
  assert.equal(events.consume('other', ticket), undefined)
  assert.equal(events.consume('session', ticket)?.get('target'), '#room')
  assert.equal(events.consume('session', ticket), undefined)
  const stale = issue()
  t.mock.timers.tick(15000)
  assert.equal(events.consume('session', stale), undefined)
})

test('age limits use the shorter policy, respect chat boundaries and update the tail and read counts', (t) => {
  const store = new Store(':memory:', randomBytes(32))
  t.after(() => store.close())
  store.saveNetwork('n', network)
  store.saveNetwork('other', network)
  const now = Date.now()
  store.append(line, now - 3 * day)
  const retained = store.append(line, now)
  store.append({ ...line, target: '#other' }, now - 3 * day)
  store.append({ ...line, target: '#other' }, now - 10 * day)
  store.append({ ...line, networkId: 'other' }, now - 50 * day)
  assert.equal(store.historyPolicy.change('n', { ...save, days: 1, networkDays: 7 }).removed, 2)
  const counts = () => store.counts('n', '#fixture')
  assert.equal(counts().lastId, retained.message.id)
  assert.equal(counts().unread, 1)
  assert.equal(counts().mentions, 1)
  assert.equal(store.counts('n', '#other').unread, 1)
  assert.equal(store.counts('other', '#fixture').unread, 1)
  assert.equal(store.historyPolicy.expire(now + day + 1), 1)
  assert.equal(counts().lastId, 0)
  assert.equal(counts().unread, 0)
  assert.equal(store.historyPolicy.expire(now + day + 1), 0)
  assert.equal(
    store.historyPolicy.change('n', { ...save, revision: 2, networkDays: 1, days: 30 }).removed,
    1,
  )
  assert.equal(store.counts('n', '#other').unread, 0)
  assert.equal(store.historyPolicy.expire(now + 50 * day), 0)
  store.deleteNetwork('n')
  assert.equal(store.historyPolicy.get('n'), undefined)
})

test('selective deletion cascades to notes and bookmarks without broadening the scope', (t) => {
  const store = new Store(':memory:', randomBytes(32))
  t.after(() => store.close())
  store.saveNetwork('n', network)
  const notes = new PersonalStore(store, randomBytes(32))
  const a = store.append(line, 100).message.id
  const b = store.append(line, 200).message.id
  const c = store.append(line, 300).message.id
  const d = store.append({ ...line, target: '#other' }, 300).message.id
  store.read('n', chat.target, b)
  changeReading(store, { id: b, bookmark: true })
  notes.change({ ...chat, kind: 'message', messageId: b, version: '', text: 'Test' })
  const erase = (scope: string, value: number, revision: number) =>
    store.historyPolicy.change('n', { ...save, action: 'erase', scope, value, revision })
  assert.throws(() => erase('message', d, 0), /no longer available/)
  assert.equal(erase('message', b, 0).removed, 1)
  assert.deepEqual(readingList(store).bookmarks, [])
  assert.deepEqual(notes.list().notes, [])
  assert.equal(store.counts('n', chat.target).unread, 1)
  assert.equal(erase('since', 300, 1).removed, 1)
  assert.equal(store.counts('n', chat.target).lastId, a)
  assert.equal(store.counts('n', chat.target).readThrough, a)
  assert.equal(erase('before', 100, 2).removed, 0)
  assert.equal(erase('all', 0, 3).removed, 1)
  assert.equal(store.counts('n', '#other').lastId, d)
  assert.ok(store.append(line).message.id > c)
})

test('sensitive rooms hide retained history, reminders, notes, watch matches and global search', (t) => {
  const store = new Store(':memory:', randomBytes(32))
  t.after(() => store.close())
  store.saveNetwork('n', network)
  const query = new HistoryQuery(store.db)
  const notes = new PersonalStore(store, randomBytes(32))
  const watches = new Watches(store, randomBytes(32))
  const watch = { ...chat, kind: 'speaker', value: 'Bob', once: false, expiresAt: 0 }
  watches.change({ watch })
  const id = store.append(line).message.id
  changeReading(store, { id, bookmark: true })
  changeReading(store, { id, due: Date.now() + 100000 })
  changeReading(store, { id, handled: true })
  assert.deepEqual(readingList(store).dismissedAlerts, { 'n/#fixture': [id] })
  notes.change({ ...chat, kind: 'message', messageId: id, version: '', text: 'Fixture' })
  assert.ok(query.warm())
  store.historyPolicy.change('n', { ...save, sensitive: true })
  for (const params of ['q=Synthetic', 'ids=' + id, 'mode=mentions']) {
    assert.deepEqual(query.read('/api/search', new URLSearchParams(params)).messages, [])
  }
  assert.deepEqual(query.read('/api/history', new URLSearchParams(chat)).messages, [])
  assert.deepEqual(readingList(store), { bookmarks: [], reminders: [], handled: [] })
  assert.deepEqual(notes.list().notes, [])
  assert.throws(() => changeReading(store, { id, bookmark: true }), /no longer available/)
  assert.throws(() => notes.change({ ...chat, kind: 'chat', text: 'X', version: '' }), /sensitive/)
  assert.throws(() => watches.change({ watch }), /sensitive/)
  assert.equal(watches.scan(store.preferences()).changed, false)
  assert.equal(store.sql.get`SELECT count(*) AS n FROM message_alerts`?.n, 0)
  assert.equal(store.counts('n', chat.target).mentions, 0)
  const ephemeral = store.append({ ...line, text: 'Live only' }).message
  assert.ok(ephemeral.ephemeral)
  assert.equal(store.sql.get`SELECT count(*) AS n FROM messages`?.n, 1)
  assert.equal(store.counts('n', chat.target).lastId, id)
  store.historyPolicy.change('n', { ...save, revision: 1 })
  assert.deepEqual(readingList(store).bookmarks, [id])
  assert.deepEqual(readingList(store).reminders, [])
  assert.equal(readingList(store).dismissedAlerts, undefined)
  assert.equal(notes.list().notes.length, 1)
  assert.equal(
    store.historyPolicy.change('n', { ...save, revision: 2, sensitive: true, eraseExisting: true })
      .removed,
    1,
  )
  assert.equal(store.sql.get`SELECT count(*) AS n FROM messages`?.n, 0)
})

test('sensitive message bypasses a paused retry queue and only reaches its own active view', (t) => {
  const store = new Store(':memory:', randomBytes(32))
  t.after(() => store.close())
  store.saveNetwork('n', network)
  store.historyPolicy.change('n', { ...save, sensitive: true })
  const listeners = new SessionEvents(() => ({ networks: [] }) as unknown as State)
  const pending = new PendingHistory(store, 'n', listeners, () => {})
  t.after(() => {
    pending.stop(false)
    listeners.stop()
  })
  const stream = () => {
    const frames: string[] = []
    const response = Object.assign(new EventEmitter(), {
      writeHead: () => {},
      flushHeaders: () => {},
      write: (frame: string) => frames.push(frame),
      end: () => {},
    }) as unknown as ServerResponse
    return { response, frames }
  }
  const regular = stream(),
    direct = stream(),
    other = stream()
  listeners.open(regular.response, true)
  listeners.openPrivate(direct.response, 'n', '#FIXTURE')
  listeners.openPrivate(other.response, 'other', chat.target)
  const append = store.append.bind(store)
  store.append = () => {
    throw new Error('disk full')
  }
  pending.record({ ...line, target: '#other', text: 'Retry' })
  assert.ok(pending.paused)
  store.append = append
  pending.record({ ...line, text: 'Sensitive' })
  assert.match(direct.frames.join(''), /Sensitive/)
  assert.doesNotMatch(regular.frames.join(''), /Sensitive/)
  assert.equal(other.frames.length, 0)
  store.historyPolicy.change('n', { ...save, revision: 1 })
  pending.stop(true)
  assert.equal(store.sql.get`SELECT count(*) AS n FROM messages`?.n, 1)
  assert.equal(store.sql.get`SELECT text FROM messages`?.text, 'Retry')
})
