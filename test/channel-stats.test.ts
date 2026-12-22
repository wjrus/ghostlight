import assert from 'node:assert/strict'
import { randomBytes } from 'node:crypto'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test, type TestContext } from 'node:test'
import type { History } from '../contract.ts'
import { HistoryQuery } from '../server/history-query.ts'
import { HistoryReader } from '../server/history.ts'
import { Store } from '../server/store.ts'
import { fixture, network } from './fixture.ts'

const chat = { networkId: 'a', target: '#fixture' }
const message = {
  ...chat,
  nick: 'Bob',
  text: 'Synthetic line',
  self: false,
  highlight: false,
  kind: 'message' as const,
}
const settings = {
  target: chat.target,
  action: 'save',
  revision: 0,
  days: 0,
  networkDays: 0,
  sensitive: false,
  permanent: true,
  eraseExisting: false,
  confirm: true,
}
const options = { ...chat, target: '#FiXTURe', stats: '7', timeZone: 'America/New_York' }
function setup(t: TestContext, now: string) {
  t.mock.timers.enable({ apis: ['Date'], now: Date.parse(now) })
  const store = new Store(':memory:', randomBytes(32))
  t.after(() => store.close())
  store.saveNetwork(chat.networkId, network)
  store.openChat(chat.networkId, chat.target)
  store.historyPolicy.change(chat.networkId, settings)
  const query = new HistoryQuery(store.db)
  function stats(range = '7', timeZone = options.timeZone) {
    const params = new URLSearchParams({ ...options, stats: range, timeZone })
    const result = query.read('/api/history', params)
    assert.ok(result.stats)
    return result.stats
  }
  return { store, stats }
}

test('statistics require authentication, an open logged channel and a single valid range', async (t) => {
  const app = await fixture()
  t.after(app.stop)
  const path = 'history?' + new URLSearchParams(options)
  assert.equal((await app.http(path)).status, 401)
  const cookie = await app.login()
  const get = (url: string) => app.http(url, undefined, cookie)
  app.store.saveNetwork(chat.networkId, network)
  app.store.append(message)
  assert.equal((await get(path)).status, 409)
  app.store.historyPolicy.change(chat.networkId, settings)
  for (const change of [
    { stats: '0' },
    { stats: '365' },
    { stats: '07' },
    { timeZone: 'Bogus/Clock' },
    { timeZone: '' },
    { target: 'Bob' },
    { target: '*' },
  ]) {
    assert.equal(
      (await get('history?' + new URLSearchParams({ ...options, ...change }))).status,
      400,
    )
  }
  for (const suffix of ['&before=1', '&calendar=1,2', '&q=test', '&links=1', '&stats=30'])
    assert.equal((await get(path + suffix)).status, 400)
  assert.equal((await get('search?' + new URLSearchParams(options))).status, 400)
  const response = await get(path)
  assert.equal(response.status, 200)
  const result = response.json as History
  assert.deepEqual(result.messages, [])
  assert.equal(result.hasMore, false)
  assert.equal(result.stats?.messages, 1)
  assert.ok(!response.raw.includes(message.text))
  app.store.hideChat(chat.networkId, chat.target)
  assert.equal((await get(path)).status, 409)
  app.store.openChat(chat.networkId, chat.target)
  app.store.historyPolicy.change(chat.networkId, {
    ...settings,
    revision: 1,
    permanent: false,
    sensitive: true,
  })
  assert.equal((await get(path)).status, 409)
})

test('local days include midnight and both fall-back hours, excluding unrelated lines and future timestamps', (t) => {
  const { store, stats } = setup(t, '2026-11-05T03:00:00Z')
  const midnight = Date.parse('2026-10-29T04:00:00Z')
  store.saveNetwork('b', network)
  store.append(message, midnight - 1)
  store.append(message, midnight)
  store.append({ ...message, nick: 'bOb', kind: 'action' }, Date.parse('2026-11-01T05:59:59.999Z'))
  store.append({ ...message, nick: 'Alice', self: true }, Date.parse('2026-11-01T06:00:00Z'))
  store.append(message, Date.now())
  store.append({ ...message, target: '#other' })
  store.append({ ...message, networkId: 'b' })
  store.append(message, Date.now() + 1)
  store.append(message, -1000)
  for (const kind of ['event', 'notice', 'output', 'error'] as const)
    store.append({ ...message, kind })
  const hours = Array<number>(24).fill(0)
  hours[0] = 1
  hours[1] = 2
  hours[22] = 1
  assert.deepEqual(stats(), {
    messages: 4,
    participants: 2,
    speakers: [
      { nick: 'Bob', messages: 3 },
      { nick: 'Alice', messages: 1 },
    ],
    firstAt: midnight,
    lastAt: Date.now(),
    hours,
    interval: 'day',
    activity: [
      { date: '2026-10-29', messages: 1 },
      { date: '2026-10-30', messages: 0 },
      { date: '2026-10-31', messages: 0 },
      { date: '2026-11-01', messages: 2 },
      { date: '2026-11-02', messages: 0 },
      { date: '2026-11-03', messages: 0 },
      { date: '2026-11-04', messages: 1 },
    ],
  })
  assert.equal(stats('all').messages, 5)
  assert.equal(stats('30').activity.length, 30)
  assert.equal(stats('90').activity.length, 90)
})

test('empty channels, spring-forward gaps and fractional offsets keep a full local calendar', (t) => {
  const { store, stats } = setup(t, '2026-03-08T08:00:00Z')
  const empty = stats()
  assert.equal(empty.messages, 0)
  assert.equal(empty.firstAt, undefined)
  assert.equal(empty.lastAt, undefined)
  assert.deepEqual(empty.speakers, [])
  assert.deepEqual(empty.hours, Array(24).fill(0))
  assert.equal(empty.activity.length, 7)
  assert.ok(empty.activity.every((point) => point.messages === 0))
  store.append(message, Date.parse('2026-03-08T06:59:59.999Z'))
  store.append(message, Date.parse('2026-03-08T07:00:00Z'))
  assert.deepEqual(stats().hours.slice(1, 4), [1, 0, 1])
  assert.equal(stats('7', 'Asia/Kathmandu').hours[12], 2)
})

test('all-time charts bound long histories and fill gaps through today', (t) => {
  const { store, stats } = setup(t, '2026-10-05T21:00:00Z')
  store.append(message, Date.parse('2025-12-01T03:00:00Z'))
  store.append(message, Date.parse('2025-12-01T04:00:00Z'))
  const monthly = stats('all')
  assert.equal(monthly.interval, 'month')
  assert.equal(monthly.activity.length, 12)
  assert.deepEqual(monthly.activity[0], { date: '2025-11', messages: 2 })
  assert.deepEqual(monthly.activity.at(-1), { date: '2026-10', messages: 0 })
  store.append(message, Date.parse('2014-01-01T05:00:00Z'))
  const yearly = stats('all')
  assert.equal(yearly.interval, 'year')
  assert.equal(yearly.activity.length, 13)
  assert.deepEqual(yearly.activity.at(-2), { date: '2025', messages: 2 })
})

test('the read-only history worker counts every speaker and returns the top ten after deletion', async (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'ghostlight-stats-'))
  const store = new Store(join(dir, 'db.sqlite'), randomBytes(32))
  const reader = new HistoryReader(store)
  t.after(async () => {
    await reader.stop()
    store.close()
    rmSync(dir, { recursive: true, force: true })
  })
  store.saveNetwork(chat.networkId, network)
  const id = store.append(message).message.id
  store.historyPolicy.change(chat.networkId, settings)
  for (const nick of ['[Bob]', '{Bob}', ...Array.from({ length: 12 }, (_, n) => 'Guest' + n)])
    store.append({ ...message, nick })
  store.append({ ...message, nick: '[BOB]' })
  const read = async () => (await reader.read('/api/history', new URLSearchParams(options))).stats!
  const before = await read()
  assert.equal(before.messages, 16)
  assert.equal(before.participants, 15)
  assert.equal(before.speakers.length, 10)
  assert.deepEqual(before.speakers[0], { nick: '[BOB]', messages: 2 })
  store.historyPolicy.change(chat.networkId, {
    ...settings,
    revision: 1,
    action: 'erase',
    scope: 'message',
    value: id,
  })
  assert.equal((await read()).participants, 14)
})
