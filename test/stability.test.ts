import assert from 'node:assert/strict'
import { randomBytes, randomUUID } from 'node:crypto'
import { test, type TestContext } from 'node:test'
import type { Message } from '../contract.ts'
import { Networks } from '../server/network.ts'
import { PendingHistory } from '../server/pending-history.ts'
import { SessionEvents } from '../server/session-events.ts'
import { Store } from '../server/store.ts'
import { HttpError } from '../server/validation.ts'
import { fixture, network } from './fixture.ts'

function initial(t: TestContext) {
  const messages: Message[] = []
  const store = new Store(':memory:', randomBytes(32))
  store.saveNetwork('first', network)
  const updates = {
    message: (message: Message) => messages.push(message),
    counts() {},
    changed() {},
  }
  const networks = new Networks(store, updates)
  t.after(() => {
    networks.stop()
    store.close()
  })
  return { networks, messages, store, updates }
}

test('older settings forms cannot overwrite profile, credentials, name or channels', (t) => {
  const { networks, store } = initial(t)
  const session = networks.get('first')
  const snapshot = session.snapshot()
  const edit = {
    ...network,
    id: 'first',
    previousName: snapshot.name,
    previousNick: snapshot.nick,
    previousChannels: snapshot.channels,
    previousConnectionRevision: snapshot.connectionRevision,
  }
  const conflict = (error: unknown) => error instanceof HttpError && error.status === 409
  const saved = networks.save({ ...edit, name: 'New name', channels: ['#second'] })
  assert.equal(saved.connectionRevision, snapshot.connectionRevision)
  assert.throws(() => networks.save({ ...edit, name: 'Stale name' }), conflict)
  assert.throws(() => networks.save({ ...edit, channels: [] }), conflict)
  assert.throws(() => networks.save({ ...edit, previousChannels: true }), /previous channel list/)
  assert.deepEqual(session.snapshot(), saved)
  const secret = randomBytes(16).toString('hex')
  const current = networks.save({ ...edit, serverPassword: secret })
  assert.notEqual(current.connectionRevision, snapshot.connectionRevision)
  assert.equal(current.name, saved.name)
  assert.deepEqual(current.channels, saved.channels)
  assert.equal(current.hasServerPassword, true)
  assert.ok(!JSON.stringify(current).includes(secret))
  assert.throws(() => networks.save({ ...edit, serverPassword: '' }), conflict)
  assert.equal(store.networks()[0].config.serverPassword, secret)
  assert.deepEqual(session.snapshot(), current)
})

test('rejected IRC input has no receipt, invalid IDs are rejected before delivery', (t) => {
  const { networks } = initial(t)
  const session = networks.get('first')
  const id = randomUUID()
  assert.throws(() => session.input('*', '/echo fixture', id), /Connect/)
  assert.equal(session.accepted(id), false)
  for (const invalid of [null, '', true, id + '\n', id + 'x', {}, 'a'.repeat(36)]) {
    assert.throws(() => session.accepted(invalid), /send ID/)
    assert.throws(() => session.input('*', '/echo fixture', invalid), /send ID/)
  }
})

test('storage recovery preserves order and reports overflow without duplicate commits', (t) => {
  const { store, updates, messages } = initial(t)
  const history = new PendingHistory(store, 'first', updates, () => {})
  t.after(() => history.stop(false))
  t.mock.timers.enable({ apis: ['setTimeout'] })
  const entry = {
    target: '#fixture',
    nick: 'bob',
    kind: 'message',
    self: false,
    highlight: false,
  } as const
  store.db.exec('PRAGMA query_only = ON')
  const size = 16_384 - Buffer.byteLength(entry.nick + entry.target)
  for (let i = 0; i < 35; i++) history.record({ ...entry, text: String(i).padStart(size, '0') })
  assert.ok(history.paused)
  t.mock.timers.tick(1000)
  assert.equal(messages.length, 0)
  store.db.exec('PRAGMA query_only = OFF')
  t.mock.timers.tick(2000)
  assert.equal(history.paused, false)
  assert.equal(messages.length, 33)
  assert.deepEqual(
    messages.slice(0, -1).map((message) => Number(message.text)),
    Array.from({ length: 32 }, (_, i) => i),
  )
  assert.equal(messages.at(-1)?.target, '*')
  assert.match(messages.at(-1)?.text ?? '', /History gap.*3 lines/)
  t.mock.method(store, 'counts', () => {
    throw new Error('Counter unavailable')
  })
  history.record({ ...entry, text: 'saved once' })
  t.mock.timers.tick(30_000)
  assert.equal(history.paused, false)
  assert.equal(messages.length, 34)
  assert.equal(
    store.history('first', entry.target, Number.MAX_SAFE_INTEGER, 'saved once').messages.length,
    1,
  )
})

test('an auth read failure after attachment closes the private subscription without signing out', async (t) => {
  const app = await fixture()
  t.after(app.stop)
  const cookie = await app.login()
  const open = t.mock.method(SessionEvents.prototype, 'open')
  const active = app.store.active.bind(app.store)
  const failure = t.mock.method(app.store, 'active', (session: string) => {
    if (open.mock.callCount()) throw new Error('Unavailable database')
    return active(session)
  })
  const reply = await app.http('events?sync=1', undefined, cookie)
  failure.mock.restore()
  assert.equal(reply.status, 503)
  assert.ok(!reply.raw.includes('networks'))
  assert.equal(open.mock.callCount(), 1)
  const upstream = open.mock.calls[0].arguments[0]
  await t.waitFor(() => assert.ok(upstream.destroyed))
  assert.equal((await app.http('state', undefined, cookie)).status, 200)
})

test('failed chat reads and profile writes are retried, including during graceful shutdown', (t) => {
  const { store, updates, messages } = initial(t)
  const history = new PendingHistory(store, 'first', updates, () =>
    store.saveNetwork('first', { ...network, nick: 'Changed' }),
  )
  t.after(() => history.stop(false))
  t.mock.timers.enable({ apis: ['setTimeout'] })
  const failure = () => {
    throw new Error('Unavailable database')
  }
  const read = t.mock.method(store, 'isOpen', failure)
  const write = t.mock.method(store, 'saveNetwork', failure)
  history.record(
    { target: '#fixture', nick: '', kind: 'event', text: 'opened', self: false, highlight: false },
    true,
  )
  history.record(
    {
      target: 'neverOpened',
      nick: '',
      kind: 'event',
      text: 'ignored',
      self: false,
      highlight: false,
    },
    true,
  )
  history.profileChanged()
  history.open('#joined')
  assert.ok(history.paused)
  t.mock.timers.tick(1000)
  assert.ok(history.paused)
  assert.equal(messages.length, 0)
  assert.equal(write.mock.callCount(), 1)
  write.mock.restore()
  t.mock.timers.tick(2000)
  assert.equal(store.networks()[0].config.nick, 'Changed')
  assert.ok(history.paused)
  assert.equal(messages.length, 0)
  read.mock.restore()
  history.stop(true)
  assert.ok(store.isOpen('first', '#joined'))
  assert.deepEqual(
    messages.map((message) => message.text),
    ['opened'],
  )
  t.mock.timers.tick(30_000)
  assert.equal(messages.length, 1)
})
