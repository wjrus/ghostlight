import assert from 'node:assert/strict'
import { test } from 'node:test'
import { recap } from '../src/recap.ts'
test('recap groups unread by network, de-duplicates highlights, separates addresses from nick prefixes', () => {
  const net = {
    id: 'first',
    currentNick: 'Ada[1]',
    chats: [{ target: '#Room', readThrough: 10, unread: 5, mentions: 2 }],
  }
  const item = (id, text, options = {}) => ({
    id,
    text,
    target: '#room',
    networkId: 'first',
    ...options,
  })
  const [room, other] = recap(
    [net, { ...net, id: 'next' }],
    [
      item(10, 'earlier'),
      item(11, 'Ada[1]: hi', { highlight: true }),
      item(11, 'Ada[1]: hi', { highlight: true }),
      item(12, 'Ada[1]-away: hi'),
      item(13, '@ADA[1], hello'),
      item(14, 'look at https://example.org'),
      item(15, 'hi Ada[1]', { highlight: true }),
      item(16, 'muted', { muted: true }),
      item(17, 'mine', { self: true }),
    ],
  )
  assert.deepEqual(
    room.replies.map((m) => m.id),
    [13, 11],
  )
  assert.equal(room.activity[0].id, 12)
  assert.equal(room.highlights[0].id, 15)
  assert.equal(room.links[0].id, 14)
  assert.equal(other.activity.length, 0)
})
