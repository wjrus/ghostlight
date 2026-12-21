import assert from 'node:assert/strict'
import { test } from 'node:test'
import {
  eligible,
  filterQuery,
  parseFilters,
  readPositions,
  searchExcerpt,
  searchParams,
  visibleResults,
} from '../src/inbox.ts'
import { adjacentChat, restoredChat } from '../src/navigation.ts'

const list = { bookmarks: [7], reminders: [{ id: 9, due: 1000 }], handled: [40] }
const item = {
  id: 40,
  networkId: 'one',
  target: '#Studio',
  self: false,
  kind: 'message',
  highlight: true,
}
const networks = [
  {
    id: 'one',
    chats: [
      { target: '*', kind: 'server', unread: 0, readThrough: 10 },
      { target: '#radio', kind: 'channel', unread: 3, readThrough: 37 },
      { target: '#studio', kind: 'channel', unread: 2, readThrough: 38 },
      { target: 'nick', kind: 'query', unread: 0, readThrough: 39 },
    ],
  },
  {
    id: 'two',
    chats: [
      { target: '*', kind: 'server', unread: 0, readThrough: 42 },
      { target: '#studio', kind: 'channel', unread: 1, readThrough: 41 },
    ],
  },
]
const rooms = { 'one/#studio': { pinned: true, group: 'Team' } }
test('next unread follows sidebar order, skips quiet chats and wraps across networks', () => {
  const server = { networkId: 'one', target: '*' }
  const studio = { networkId: 'one', target: '#studio' }
  const other = { networkId: 'two', target: '#studio' }
  assert.deepEqual(adjacentChat(networks, rooms, server, 1), studio)
  assert.deepEqual(adjacentChat(networks, rooms, server, -1, true), other)
  assert.deepEqual(adjacentChat(networks, rooms, other, 1, true), studio)
  assert.deepEqual(adjacentChat(networks, rooms, item, 1, true), {
    networkId: 'one',
    target: '#radio',
  })
  assert.equal(adjacentChat([], rooms, server, 1, true), undefined)
  assert.deepEqual(restoredChat(networks, 'two/#STUDIO'), other)
  assert.equal(restoredChat(networks, 'one/#closed'), undefined)
  assert.equal(restoredChat(networks, 'deleted/#studio'), undefined)
})

test('live activity only signals the appropriate views and keeps server search semantics', () => {
  const params = (mode) => searchParams(mode, 'one', '', true, list)
  assert.equal(eligible(item, params('attention')), true)
  assert.equal(eligible({ ...item, highlight: false }, params('attention')), false)
  assert.equal(eligible({ ...item, highlight: false }, params('unread')), true)
  assert.equal(eligible({ ...item, networkId: 'two' }, params('unread')), false)
  assert.equal(eligible({ ...item, kind: 'output' }, params('unread')), false)
  assert.equal(eligible({ ...item, target: 'bob', highlight: false }, params('dm')), true)
  assert.equal(eligible({ ...item, target: '*', highlight: false }, params('dm')), false)
  for (const mode of ['unread', 'mentions', 'dm', 'attention']) {
    assert.equal(eligible({ ...item, muted: true }, params(mode)), false)
    assert.equal(eligible({ ...item, self: true }, params(mode)), false)
  }
  assert.equal(eligible(item, searchParams('all', '', 'after:2020-02-01', true, list)), false)
  assert.equal(eligible(item, params('saved')), false)
  assert.equal(params('reminders').ids, '9')
  assert.equal(searchParams('saved', '', '', true, { ...list, bookmarks: [] }), undefined)
})

test('dismissal affects the inbox only, while read positions and hidden rooms sync everywhere', () => {
  const positions = readPositions(networks)
  const items = [
    item,
    { ...item, id: 39 },
    { ...item, id: 38 },
    { ...item, id: 41, networkId: 'two' },
    { ...item, id: 7, target: '#closed' },
  ]
  const visible = (mode) =>
    visibleResults(
      items,
      searchParams(mode, '', '', true, list),
      positions,
      new Set(list.handled),
    ).map((m) => m.id)
  assert.deepEqual(visible('attention'), [39])
  assert.deepEqual(visible('unread'), [40, 39])
  assert.deepEqual(visible('all'), [40, 39, 38, 41])
  assert.deepEqual(
    visibleResults([items[4]], searchParams('saved', '', '', true, list), positions, new Set()),
    [items[4]],
  )
  positions.set('one/#studio', 40)
  assert.deepEqual(visible('unread'), [])
})

test('filter controls round-trip typed queries and highlight text without evaluating markup', () => {
  const fields = parseFilters(
    'hello from:Bob IN:#studio after:2025-01-02 before:2026-03-01 has:image HAS:mention has:other',
  )
  assert.deepEqual(fields, {
    from: 'Bob',
    in: '#studio',
    after: '2025-01-02',
    before: '2026-03-01',
    images: true,
    mentions: true,
    text: 'hello has:other',
  })
  assert.deepEqual(parseFilters(filterQuery(fields)), fields)
  const text = '🎶'.repeat(47) + ' <IMG src=x>'
  const result = searchExcerpt(text, '<img', true)
  assert.ok(result.start.startsWith('…'))
  assert.ok(result.start.isWellFormed())
  assert.equal(result.match, '<IMG')
  assert.equal(result.end, ' src=x>')
  assert.equal(searchExcerpt(text, '').start, text)
})
