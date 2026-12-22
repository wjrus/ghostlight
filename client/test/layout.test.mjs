import assert from 'node:assert/strict'
import { test } from 'node:test'
import { timestamp } from '../src/chat.ts'
import {
  availableRoom,
  groupedMessages,
  layoutKey,
  layoutLimit,
  layoutOptions,
  layoutStyle,
  resolveLayout,
  savedLayouts,
} from '../src/layout.ts'

test('browser layout defaults leave theme metrics intact and discard unsafe storage values', () => {
  assert.deepEqual(layoutStyle(layoutOptions()), {})
  assert.deepEqual(
    layoutOptions({
      clock: 'hidden;',
      density: 'other',
      group: 1,
      sidebar: '200px',
      members: 1e9,
      split: -7,
    }),
    layoutOptions(),
  )
  const valid = layoutOptions({
    density: 'compact',
    sidebar: 200,
    members: 170,
    split: 40,
    clock: '12h',
    group: true,
  })
  assert.equal(valid.clock, '12h')
  assert.equal(valid.group, true)
  assert.deepEqual(layoutStyle(valid), {
    '--sidebar-width': '200px',
    '--members-width': '170px',
    '--watch-share': '40fr',
    '--primary-share': '60fr',
    '--row-padding': '1px',
    '--list-padding': '3px',
  })
  const rows = ['compact', 'comfortable', 'spacious'].map((density) =>
    parseInt(layoutStyle(layoutOptions({ density }))['--row-padding']),
  )
  assert.ok(rows[0] < rows[1] && rows[1] < rows[2])
})

test('named layouts are bounded, sanitize labels, and carry only opaque chat keys and known options', () => {
  const entry = {
    name: 'Evening',
    active: 'a'.repeat(64),
    options: { density: 'spacious', group: true, extra: 'discard' },
    extra: 'discard',
  }
  const layouts = savedLayouts([
    entry,
    { ...entry, name: ' EVENING ' },
    { ...entry, name: 'unsafe\u202e' },
    { ...entry, name: 'b'.repeat(41) },
    { ...entry, name: 'Duplicate', watching: entry.active },
    { ...entry, name: 'Bad', active: 'one/#room' },
  ])
  assert.equal(layouts.length, 1)
  assert.equal(layouts[0].options.density, 'spacious')
  assert.ok(!JSON.stringify(layouts).includes('discard'))
  assert.equal(
    savedLayouts(Array.from({ length: 50 }, (_, index) => ({ ...entry, name: 'Desk ' + index })))
      .length,
    layoutLimit,
  )
})

test('layouts distinguish networks and refuse missing or sensitive targets without a partial switch', async () => {
  const first = { id: 'one', chats: [{ target: '#Same' }] }
  const second = { id: 'two', chats: [{ target: '#same' }] }
  const a = { networkId: 'one', target: '#Same' }
  const b = { networkId: 'two', target: '#same' }
  const item = { active: await layoutKey(a), watching: await layoutKey(b) }
  assert.notEqual(item.active, item.watching)
  assert.equal(await layoutKey({ ...a, target: '#same' }), item.active)
  assert.deepEqual(await resolveLayout([second, first], item), { active: a, watching: b })
  assert.equal(await resolveLayout([first], item), undefined)
  second.chats[0].history = { sensitive: true }
  assert.equal(availableRoom([first, second], b), false)
  assert.equal(await resolveLayout([first, second], item), undefined)
})

test('message grouping preserves context across dates, senders, dividers, highlights and event breaks', () => {
  const at = new Date(2026, 0, 2, 0, 0, 1).getTime()
  const rows = Array.from({ length: 9 }, (_, i) => ({
    id: i + 1,
    time: at + i,
    nick: 'Alice',
    kind: 'message',
    self: false,
  }))
  assert.deepEqual([...groupedMessages(rows)], [2, 3, 4, 5, 6, 8, 9])
  assert.deepEqual([...groupedMessages(rows.slice(0, 4), 3)], [2, 4])
  assert.deepEqual([...groupedMessages(rows.slice(0, 5), 3, 3)], [2, 5])
  for (const different of [
    { nick: 'Bob' },
    { time: at + 300_000 },
    { time: at - 3000 },
    { self: true },
    { highlight: true },
    { muted: true },
    { kind: 'action' },
  ]) {
    assert.equal(groupedMessages([rows[0], { ...rows[1], ...different }]).size, 0)
  }
  const midnight = { ...rows[0], time: at - 3000 }
  assert.equal(groupedMessages([midnight, rows[1]]).size, 0)
})

test('both timestamp formats keep the existing seconds choice', () => {
  const time = new Date(2026, 0, 2, 13, 22, 37).getTime()
  for (const ampm of [true, false]) {
    assert.notEqual(timestamp(time, false, ampm), timestamp(time, true, ampm))
    assert.equal(timestamp(time, false, ampm), timestamp(time + 1000, false, ampm))
    assert.notEqual(timestamp(time, true, ampm), timestamp(time + 1000, true, ampm))
  }
  assert.notEqual(timestamp(time, false, true), timestamp(time, false, false))
  assert.equal(timestamp(time, true), timestamp(time, true, false))
})
