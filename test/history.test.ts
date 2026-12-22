import assert from 'node:assert/strict'
import { randomBytes } from 'node:crypto'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { test } from 'node:test'
import type { History, Message } from '../contract.ts'
import { HistoryQuery } from '../server/history-query.ts'
import { HistoryReader } from '../server/history.ts'
import { changeReading } from '../server/reading-list.ts'
import { Store } from '../server/store.ts'
import { fixture, network } from './fixture.ts'

const chat = { networkId: 'a', target: '#fixture' }
const incoming = {
  ...chat,
  kind: 'message' as const,
  nick: 'Ada',
  text: 'ordinary',
  self: false,
  highlight: false,
}
const ids = (page: History) => page.messages.map((m) => m.id)

test('only signed-in clients can search or navigate history', async (t) => {
  const app = await fixture()
  t.after(app.stop)
  for (const path of ['search?q=ordinary', 'history?networkId=a&target=%23fixture&around=1'])
    assert.equal((await app.http(path)).status, 401)
  const cookie = await app.login()
  app.store.saveNetwork('a', network)
  const first = app.store.append(incoming).message
  assert.deepEqual((await app.http('search?q=ordinary', undefined, cookie)).json, {
    messages: [first],
    hasMore: false,
  })
  for (const query of [
    'ids=',
    'ids=1,0',
    'ids=1%20OR%201',
    'ids=' + new Array(101).fill('1').join(','),
    'mode=unknown',
    'q=before:2026-02-31',
    'after=7',
  ])
    assert.equal((await app.http('search?' + query, undefined, cookie)).status, 400)
  const url = 'history?networkId=a&target=%23fixture'
  for (const range of ['after=1&before=2', 'around=2&q=x', 'before=0'])
    assert.equal((await app.http(url + '&' + range, undefined, cookie)).status, 400)
  assert.equal(
    (await app.http('history?networkId=b&target=%23fixture', undefined, cookie)).status,
    404,
  )
})

test('history pages report the first unread independently of the cursor and preserve both directions', async (t) => {
  const store = new Store(':memory:', randomBytes(32))
  const reader = new HistoryReader(store)
  t.after(async () => {
    await reader.stop()
    store.close()
  })
  store.saveNetwork('a', network)
  store.savePreferences({ mute: { networkId: 'a', nick: 'Helper', muted: true } })
  store.append({ ...incoming, kind: 'event' })
  store.append({ ...incoming, self: true })
  store.append({ ...incoming, nick: 'Helper' })
  for (let i = 0; i < 300; i++) store.append({ ...incoming, text: 'message ' + i })
  const page = (params: Record<string, string> = {}) =>
    reader.read('/api/history', new URLSearchParams({ ...chat, ...params }))
  const latest = await page()
  assert.equal(latest.firstUnread, 4)
  assert.equal(latest.hasMore, true)
  assert.equal(latest.messages[0].id, 204)
  const first = await page({ around: '4' })
  assert.equal(first.messages[0].id, 1)
  assert.equal(first.messages[2].muted, true)
  assert.equal(first.hasMore, false)
  assert.equal(first.hasNewer, true)
  const middle = await page({ around: '155' })
  assert.equal(middle.messages[50].id, 155)
  assert.equal(middle.hasNewer, true)
  assert.equal(middle.hasMore, true)
  assert.deepEqual(ids(await page({ around: '303' })), ids(latest))
  const next = await page({ after: '100' })
  assert.equal(next.messages[0].id, 101)
  assert.equal(next.messages.at(-1)?.id, 200)
  assert.equal(next.firstUnread, 4)
  assert.equal(next.hasNewer, true)
  assert.deepEqual(ids(await page({ before: '101' })), ids(first))
  assert.deepEqual(ids(await page({ after: '300' })), [301, 302, 303])
  assert.deepEqual(
    ids(await page({ q: 'MESSAGE 29' })),
    [33, 294, 295, 296, 297, 298, 299, 300, 301, 302, 303],
  )
  store.read('a', '#fixture', 4)
  assert.equal((await page()).firstUnread, 5)
  store.read('a', '#fixture', 303)
  assert.equal((await page()).firstUnread, undefined)
})

test('global search combines dates, literal terms, channels, links, mentions and incoming unmuted DMs', async (t) => {
  const store = new Store(':memory:', randomBytes(32))
  t.after(() => store.close())
  store.saveNetwork('a', network)
  store.saveNetwork('b', network)
  const query = new HistoryQuery(store.db)
  const search = (q: string, params: Record<string, string> = {}) =>
    query.read('/api/search', new URLSearchParams({ q, ...params }))
  const add = (partial: Partial<Message>) => store.append({ ...incoming, ...partial }).message.id
  const mention = add({
    text: 'hello%_ https://assets.example.org/test.png?size=2',
    highlight: true,
  })
  store.sql.run`UPDATE messages SET time=1735689600000 WHERE id=${mention}`
  const direct = add({ target: 'Ada', kind: 'notice' })
  add({ target: 'Ada', self: true })
  add({ target: 'Ada', kind: 'event' })
  store.savePreferences({ mute: { networkId: 'a', nick: 'Bot', muted: true } })
  const muted = add({ target: 'Bot', nick: 'Bot', highlight: true })
  const other = add({
    networkId: 'b',
    target: 'Bob',
    nick: 'Bob',
    highlight: true,
    text: 'hello world',
  })
  const hidden = add({ target: 'Eve', nick: 'Eve', highlight: true })
  store.hideChat('a', 'Eve')
  assert.deepEqual(
    ids(search('from:ADA hello%_ in:#FiXtUre before:2025-01-02 after:2025-01-01 has:image')),
    [mention],
  )
  assert.deepEqual(ids(search('before:2025-01-01')), [])
  assert.deepEqual(ids(search('has:mention')), [other, mention])
  assert.deepEqual(ids(search('hello', { networkId: 'b' })), [other])
  const catchUp = { mode: 'attention', unhandled: '1' }
  assert.deepEqual(ids(search('', catchUp)), [other, direct, mention])
  changeReading(store, { id: direct, handled: true })
  assert.deepEqual(ids(search('', catchUp)), [other, mention])
  assert.deepEqual(ids(search('', { mode: 'attention' })), [other, direct, mention])
  assert.deepEqual(ids(search('', { mode: 'dm' })), [other, direct])
  assert.deepEqual(ids(search('', { mode: 'mentions', networkId: 'a' })), [mention])
  store.read('a', '#fixture', mention)
  assert.deepEqual(ids(search('', { mode: 'attention', unread: '1' })), [other, direct])
  assert.deepEqual(ids(search('', { ids: [muted, hidden].join(',') })), [hidden, muted])
  assert.deepEqual(ids(search('" OR 1=1 --')), [])
})

test('read-only worker and partial index preserve literal search across retention, deletion and restart', async (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'ghostlight-search-'))
  const file = join(dir, 'db.sqlite')
  const store = new Store(file, randomBytes(32), 400)
  const read = new DatabaseSync(file, { readOnly: true })
  read.exec('PRAGMA temp_store=MEMORY; PRAGMA trusted_schema=OFF')
  const query = new HistoryQuery(read)
  let reader = new HistoryReader(store)
  t.after(async () => {
    await reader.stop()
    read.close()
    store.close()
    rmSync(dir, { recursive: true, force: true })
  })
  store.saveNetwork('a', network)
  const params = (q: string, before?: number) =>
    new URLSearchParams({ q, ...(before ? { before: String(before) } : {}) })
  const search = (q: string, before?: number) => query.read('/api/search', params(q, before))
  const text = 'ABC a"b %_ ☃️🎉🧠 %Y* literal + suffix'
  for (let i = 0; i < 300; i++) store.append({ ...incoming, text: i % 3 ? text : 'abc' })
  assert.equal(query.warm(), true)
  const expected = search('%Y*')
  assert.equal(expected.messages.length, 100)
  assert.equal(expected.hasMore, true)
  const second = search('%Y*', expected.messages.at(-1)?.id)
  assert.equal(second.messages.length, 100)
  assert.equal(second.hasMore, false)
  assert.equal(new Set([...ids(expected), ...ids(second)]).size, 200)
  while (query.warm()) {}
  for (const literal of ['%Y*', '%_', 'a"b', '☃️🎉🧠', 'literal + suffix', 'LITERAL', 'abC a"b'])
    assert.deepEqual(search(literal), expected)
  assert.deepEqual(ids(search('abc suffix')), [])
  assert.deepEqual(await reader.read('/api/search', params('%Y*')), expected)
  await assert.rejects(reader.read('/api/search', params('before:garbage')), { status: 400 })
  assert.throws(() => read.exec('DELETE FROM messages'), /readonly/)
  for (let i = 0; i < 500; i++) store.append({ ...incoming, text: 'new literal' })
  assert.deepEqual(ids(search('%Y*')), [])
  assert.equal(search('new').messages[0].id, 800)
  while (query.warm()) {}
  assert.equal(search('new').messages[0].id, 800)
  assert.deepEqual(ids(await reader.read('/api/search', params('%Y*'))), [])
  await reader.stop()
  reader = new HistoryReader(store)
  assert.deepEqual(await reader.read('/api/search', params('new')), search('new'))
  store.deleteNetwork('a')
  assert.deepEqual(ids(search('new')), [])
  assert.deepEqual(ids(await reader.read('/api/search', params('new'))), [])
})
