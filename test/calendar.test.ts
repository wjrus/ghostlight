import assert from 'node:assert/strict'
import { randomBytes } from 'node:crypto'
import { test } from 'node:test'
import { HistoryQuery } from '../server/history-query.ts'
import { Store } from '../server/store.ts'
import { fixture, network } from './fixture.ts'

const chat = { networkId: 'a', target: '#studio' }
const line = {
  ...chat,
  kind: 'message' as const,
  nick: 'Ada',
  text: 'ordinary',
  highlight: false,
  self: false,
}
const hour = 3600000
const calendar = [0, 23, 47, 72].map((n) => n * hour).join(',')

test('calendar and link filters require authentication and reject invalid or combined ranges', async (t) => {
  const app = await fixture()
  t.after(app.stop)
  const endpoint = 'history?networkId=a&target=%23studio&'
  for (const filter of ['calendar=' + calendar, 'links=1'])
    assert.equal((await app.http(endpoint + filter)).status, 401)
  const cookie = await app.login()
  app.store.saveNetwork('a', network)
  for (const filter of [
    'links=0',
    'links=1&after=1',
    'links=1&around=2',
    'calendar=',
    'calendar=2',
    'calendar=0,0',
    'calendar=10000,50',
    'calendar=0,86400000%20OR%201',
    'calendar=0,999999999',
    'calendar=' + Array.from({ length: 33 }, (_, i) => i * 24 * hour).join(','),
    'calendar=' + calendar + '&links=1',
    'calendar=' + calendar + '&q=abc',
    'calendar=' + calendar + '&before=1',
  ]) {
    assert.equal((await app.http(endpoint + filter, undefined, cookie)).status, 400, filter)
  }
  for (const filter of ['calendar=' + calendar, 'links=1'])
    assert.equal((await app.http('search?' + filter, undefined, cookie)).status, 400)
})

test('calendar respects local midnights, shutdown gaps, network and chat boundaries', (t) => {
  const store = new Store(':memory:', randomBytes(32))
  t.after(() => store.close())
  store.saveNetwork('a', network)
  store.saveNetwork('b', network)
  const query = new HistoryQuery(store.db)
  const read = (range: string) =>
    query.read('/api/history', new URLSearchParams({ ...chat, target: '#StuDIO', calendar: range }))
  store.append({ ...line, target: '#other' }, 5)
  store.append({ ...line, networkId: 'b' }, 5)
  store.append(line, 0)
  store.append(line, 23 * hour - 1)
  store.append(line, 47 * hour)
  store.append(line, 72 * hour - 1)
  store.append(line, 72 * hour)
  assert.deepEqual(read(calendar), {
    messages: [],
    hasMore: false,
    activity: [
      { day: 1, count: 2, firstId: 3 },
      { day: 3, count: 2, firstId: 5 },
    ],
  })
  assert.deepEqual(read('0,' + 23 * hour).activity, [{ day: 1, count: 2, firstId: 3 }])
  assert.deepEqual(read(23 * hour + ',' + 47 * hour).activity, [])
})

test('link candidates use chat paging and literal filtering with a cold, warm or partial index', (t) => {
  const store = new Store(':memory:', randomBytes(32))
  t.after(() => store.close())
  store.saveNetwork('a', network)
  store.saveNetwork('b', network)
  const query = new HistoryQuery(store.db)
  const read = (params: Record<string, string> = {}) =>
    query.read('/api/history', new URLSearchParams({ ...chat, links: '1', ...params }))
  const text = 'https://media.example.org/photo.png?filter=%_'
  for (let i = 0; i < 150; i++) store.append({ ...line, text })
  store.append(line)
  store.append({ ...line, text, kind: 'event' })
  store.append({ ...line, text, target: '#other' })
  store.append({ ...line, text, networkId: 'b' })
  store.append({ ...line, text: 'action ' + text, kind: 'action' })
  const recent = read()
  assert.equal(recent.messages.length, 100)
  assert.equal(recent.messages.at(-1)?.id, 155)
  assert.equal(recent.hasMore, true)
  const earlier = read({ before: String(recent.messages[0]!.id) })
  assert.equal(earlier.messages.length, 51)
  assert.equal(earlier.hasMore, false)
  assert.equal(query.warm(), true)
  assert.deepEqual(read({ q: 'PHOTO' }), recent)
  assert.deepEqual(read({ q: '%_' }), recent)
  assert.deepEqual(
    read({ q: 'aCtiOn' }).messages.map((m) => m.id),
    [155],
  )
  while (query.warm()) {}
  assert.deepEqual(read(), recent)
  store.append({ ...line, text, kind: 'notice' })
  assert.equal(read().messages.at(-1)?.id, 156)
})
