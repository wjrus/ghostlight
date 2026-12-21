import assert from 'node:assert/strict'
import { randomBytes } from 'node:crypto'
import { test, type TestContext } from 'node:test'
import { changeReading, readingList } from '../server/reading-list.ts'
import { Store } from '../server/store.ts'
import { fixture, network } from './fixture.ts'

const empty = { bookmarks: [], handled: [], reminders: [] }

function message(store: Store) {
  return store.append({
    networkId: 'first',
    target: '#fixture',
    nick: 'Bob',
    kind: 'message',
    text: 'Synthetic message',
    self: false,
    highlight: false,
  }).message.id
}

function create(t: TestContext, limit: number) {
  const store = new Store(':memory:', randomBytes(32), limit)
  t.after(() => store.close())
  store.saveNetwork('first', network)
  return store
}

test('reading actions require authentication, a live message and exactly one valid edit', async (t) => {
  const app = await fixture()
  t.after(app.stop)
  app.store.saveNetwork('first', network)
  const id = message(app.store)
  const cookie = await app.login()
  const bookmark = { id, bookmark: true }
  assert.equal((await app.http('reading')).status, 401)
  assert.equal((await app.http('reading', bookmark)).status, 401)
  const read = async () => (await app.http('reading', undefined, cookie)).json
  assert.deepEqual(await read(), empty)
  for (const patch of [
    { id },
    { id, unknown: true },
    { ...bookmark, handled: true },
    { ...bookmark, id: -1 },
    { ...bookmark, id: String(id) },
    { id, bookmark: 1 },
    { id, handled: 'false' },
    { id, due: 1 },
    { id, due: Date.now() + 367 * 86_400_000 },
    { id, due: '0' },
  ])
    assert.equal((await app.http('reading', patch, cookie)).status, 400)
  assert.deepEqual(await read(), empty)
  assert.equal((await app.http('reading', { ...bookmark, id: id + 1 }, cookie)).status, 404)
  assert.equal((await app.http('reading', bookmark, cookie)).status, 200)
  assert.deepEqual(await read(), { ...empty, bookmarks: [id] })
  await app.http('logout', {}, cookie)
  assert.equal((await app.http('reading', bookmark, cookie)).status, 401)
})

test('bookmarks, reminders and handled flags are independent and follow history retention', (t) => {
  const store = create(t, 2)
  const first = message(store)
  const second = message(store)
  const due = Date.now() + 60_000
  for (const id of [first, second]) {
    changeReading(store, { id, bookmark: true })
    changeReading(store, { id, handled: true })
  }
  changeReading(store, { id: first, due: due + 1 })
  changeReading(store, { id: second, due })
  assert.deepEqual(readingList(store), {
    bookmarks: [second, first],
    handled: [second, first],
    reminders: [
      { id: second, due },
      { id: first, due: due + 1 },
    ],
  })
  changeReading(store, { id: second, bookmark: false })
  changeReading(store, { id: second, due: 0 })
  assert.deepEqual(readingList(store), {
    bookmarks: [first],
    handled: [second, first],
    reminders: [{ id: first, due: due + 1 }],
  })
  changeReading(store, { id: second, handled: false })
  assert.equal(store.sql.get`SELECT 1 FROM reading_list WHERE id=${second}`, undefined)
  message(store)
  const fourth = message(store)
  assert.deepEqual(readingList(store), empty)
  assert.throws(() => changeReading(store, { id: first, bookmark: true }), /no longer available/)
  changeReading(store, { id: fourth, bookmark: true })
  store.deleteNetwork('first')
  assert.deepEqual(readingList(store), empty)
})

test('reading quotas reject overflowing bookmarks and reminders and trim older handled flags', (t) => {
  const store = create(t, 1200)
  const ids = Array.from({ length: 1001 }, () => message(store))
  const due = Date.now() + 60_000
  for (const id of ids.slice(0, 100)) {
    changeReading(store, { id, bookmark: true })
    changeReading(store, { id, due })
  }
  assert.throws(() => changeReading(store, { id: ids[100], bookmark: true }), /100 saved/)
  assert.throws(() => changeReading(store, { id: ids[100], due }), /100 reminders/)
  store.sql.run`INSERT INTO reading_list(id,handled) SELECT id,1 FROM messages WHERE id<${ids[1000]}
      ON CONFLICT(id) DO UPDATE SET handled=1`
  const result = changeReading(store, { id: ids[1000], handled: true })
  assert.equal(result.bookmarks.length, 100)
  assert.equal(result.reminders.length, 100)
  assert.deepEqual(result.handled, ids.slice(1).reverse())
})
