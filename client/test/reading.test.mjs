import assert from 'node:assert/strict'
import { test } from 'node:test'
import { clearReading, reading, timelineRows, unreadMessage } from '../src/reading.ts'

const example = {
  id: 7,
  networkId: 'a',
  target: '#sample',
  kind: 'message',
  text: 'Synthetic body',
  time: 10,
  nick: 'bob',
  self: false,
  highlight: false,
}
const position = { id: 7, offset: -72 }
const key = 'a/#sample'
const page = () => ({
  messages: [example],
  lastId: 7,
  through: 3,
  revision: 1,
  fetched: Date.now(),
  hasMore: true,
})

function storage(t, value) {
  const descriptor = Object.getOwnPropertyDescriptor(globalThis, 'sessionStorage')
  Object.defineProperty(globalThis, 'sessionStorage', { value, configurable: true })
  t.after(() => {
    clearReading()
    if (descriptor) Object.defineProperty(globalThis, 'sessionStorage', descriptor)
    else delete globalThis.sessionStorage
  })
}

test('reading positions outlive bounded windows, never persist text and cannot reappear on logout', (t) => {
  let persisted = ''
  storage(t, {
    getItem: () => persisted,
    setItem: (_, data) => {
      persisted = data
    },
    removeItem: () => {
      persisted = ''
    },
  })
  for (let n = 0; n < 55; n++) reading('a/' + n).save(position, page())
  assert.equal(JSON.parse(persisted).length, 48)
  assert.ok(!persisted.includes(example.text))
  assert.equal(reading('a/0').position, undefined)
  const old = reading('a/42')
  assert.deepEqual(old.position, position)
  assert.equal(old.cached, undefined)
  const recent = reading('a/54')
  assert.deepEqual(recent.cached.messages, [example])
  recent.save(undefined, page())
  assert.equal(reading('a/54').position, undefined)
  clearReading()
  old.save(position, page())
  assert.equal(reading('a/42').cached, undefined)
  assert.equal(persisted, '')
})

test('disabled storage, stale windows and oversized messages still allow live reading', (t) => {
  storage(t, {
    getItem: () => {
      throw Error('blocked')
    },
    setItem: () => {
      throw Error('blocked')
    },
  })
  reading(key).save(position, page())
  assert.deepEqual(reading(key).position, position)
  reading(key).save(position, { ...page(), fetched: Date.now() - 60_000 })
  const stale = reading(key)
  assert.equal(stale.cached, undefined)
  assert.deepEqual(stale.position, position)
  reading(key).save(position, { ...page(), messages: Array(401).fill(example) })
  assert.equal(reading(key).cached, undefined)
  const large = { ...example, text: 'x'.repeat(4000) }
  reading(key).save(position, { ...page(), messages: Array(301).fill(large) })
  assert.equal(reading(key).cached, undefined)
})

test('a jump stores its scroll origin or live edge separately from the current point', (t) => {
  let persisted = JSON.stringify([[key, position]])
  storage(t, {
    getItem: () => persisted,
    setItem: (_, value) => {
      persisted = value
    },
    removeItem: () => {
      persisted = ''
    },
  })
  // Load the previous version's saved position. Skip caching so each
  // subsequent open exercises the same path as a hard reload.
  const prior = reading(key)
  assert.deepEqual(prior.position, position)
  const context = { id: 306, offset: 90 }
  const oversized = { ...page(), messages: Array(401).fill(example) }
  prior.save(context, oversized, position)
  const restored = reading(key)
  assert.deepEqual(restored.position, context)
  assert.deepEqual(restored.origin, position)
  assert.ok(!persisted.includes(example.text))
  restored.save(context, oversized, 'live')
  assert.equal(reading(key).origin, 'live')
  restored.save(undefined, oversized)
  assert.equal(reading(key).origin, undefined)
  persisted = JSON.stringify([[key, { position, origin: { id: -1, offset: 0 } }]])
  assert.equal(reading(key).origin, undefined)
  assert.deepEqual(reading(key).position, position)
})

test('only contiguous labeled replies collapse, default open and preserving IRC lines', () => {
  const messages = Array.from({ length: 7 }, (_, index) => ({
    ...example,
    id: index + 1,
    kind: 'output',
    lookup: index === 3 ? undefined : { type: 'whois', id: index < 2 ? 'a' : 'b' },
  }))
  const grouped = timelineRows(messages, -1, undefined, new Set())
  assert.deepEqual(
    grouped.map((row) => row.message),
    messages,
  )
  assert.deepEqual(
    grouped.filter((row) => row.command).map((row) => row.summary),
    ['WHOIS · 2 lines', 'WHOIS · 3 lines'],
  )
  const closed = timelineRows(messages, -1, undefined, new Set(['b']))
  assert.deepEqual(
    closed.map((row) => row.message.id),
    [1, 2, 3, 4, 5],
  )
  assert.equal(closed.at(-1).open, false)
  assert.equal(unreadMessage(messages[0]), false)
  assert.equal(unreadMessage(example), true)
  assert.equal(unreadMessage({ ...example, self: true }), false)
  assert.equal(unreadMessage({ ...example, muted: true }), false)
})
