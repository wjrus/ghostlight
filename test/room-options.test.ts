import assert from 'node:assert/strict'
import { randomBytes } from 'node:crypto'
import { test } from 'node:test'
import { Store } from '../server/store.ts'
import { network } from './fixture.ts'

const defaults = { pinned: false, group: '', notifications: 'default', highlights: [] }
const target = '#fixture'

test('chat options are scoped, normalized and validated atomically', (t) => {
  const store = new Store(':memory:', randomBytes(32))
  t.after(() => store.close())
  store.saveNetwork('first', network)
  store.saveNetwork('other', network)
  const room = {
    networkId: 'first',
    target: '#FiXtUrE',
    options: { ...defaults, pinned: true, group: ' Team ', highlights: [' Test ', 'Test'] },
  }
  const saved = store.savePreferences({ room })
  assert.deepEqual(saved.rooms, {
    'first/#fixture': { ...defaults, pinned: true, group: 'Team', highlights: ['Test'] },
  })
  for (const invalid of [
    { pinned: 'false' },
    { group: 'x'.repeat(33) },
    { group: '\n' },
    { highlights: ['x'.repeat(65)] },
    { highlights: [1] },
    { highlights: Array(13).fill('test') },
    { notifications: 'invalid' },
  ])
    assert.throws(() =>
      store.savePreferences({
        display: { seconds: true },
        room: { ...room, options: { ...defaults, ...invalid } },
      }),
    )
  assert.throws(
    () => store.savePreferences({ room: { ...room, target: '#unknown' } }),
    /no longer open/,
  )
  assert.throws(
    () => store.savePreferences({ room: { ...room, networkId: 'missing' } }),
    /no longer open/,
  )
  assert.deepEqual(store.preferences(), saved)
  store.savePreferences({ room: { ...room, networkId: 'other' } })
  store.deleteNetwork('first')
  assert.deepEqual(Object.keys(store.preferences().rooms ?? {}), ['other/#fixture'])
  store.savePreferences({ room: { ...room, networkId: 'other', options: defaults } })
  assert.deepEqual(store.preferences().rooms ?? {}, {})
})

test('custom highlights and alert preferences respect chat scope, muted nicks and self messages', (t) => {
  const store = new Store(':memory:', randomBytes(32))
  t.after(() => store.close())
  const networkId = 'first'
  store.saveNetwork(networkId, network)
  const line = {
    networkId,
    target,
    nick: 'Bob',
    text: 'A LAUNCH window',
    kind: 'message',
    self: false,
    highlight: false,
  } as const
  assert.equal(store.append(line).message.highlight, false)
  const settings = (notifications: string) =>
    store.savePreferences({
      room: { networkId, target, options: { ...defaults, notifications, highlights: ['launch'] } },
    })
  settings('default')
  const hit = store.append(line).message
  assert.equal(hit.highlight, true)
  assert.equal(store.append({ ...line, target: '#other' }).message.highlight, false)
  assert.equal(store.append({ ...line, self: true }).message.highlight, false)
  assert.equal(store.append({ ...line, kind: 'event' }).message.highlight, false)
  settings('none')
  assert.equal(store.append(line).message.highlight, true)
  settings('all')
  const plain = store.append({ ...line, text: 'Ordinary message' }).message
  assert.equal(plain.highlight, false)
  store.savePreferences({ mute: { networkId, nick: 'bOB', muted: true } })
  const muted = store.append(line).message
  assert.equal(muted.muted, true)
  assert.equal(muted.highlight, false)
  assert.equal(store.counts(networkId, target).mentions, 2)
  assert.deepEqual(
    store.sql.all`SELECT id FROM message_alerts ORDER BY id`.map((row) => row.id),
    [hit.id, plain.id],
  )
})
