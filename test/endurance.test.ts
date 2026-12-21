import assert from 'node:assert/strict'
import { randomBytes } from 'node:crypto'
import { test } from 'node:test'
import { HistoryReader } from '../server/history.ts'
import { Store } from '../server/store.ts'
import { network } from './fixture.ts'

// Accelerate a week of history, including media bursts, repeated trims and
// reader replacement. No real time or remote content enters this fixture.
test('a week of traffic retains bounded, contiguous, correctly counted scrollback', async (t) => {
  const limit = 2000
  const store = new Store(':memory:', randomBytes(32), limit)
  let reader = new HistoryReader(store)
  t.after(async () => {
    await reader.stop()
    store.close()
  })
  const start = Date.UTC(2026, 0, 1)
  const networks = ['north', 'south']
  for (const id of networks) store.saveNetwork(id, network)
  const target = '#fixture'
  for (let hour = 0; hour < 168; hour++) {
    if (hour % 6 === 0) {
      await reader.stop()
      reader = new HistoryReader(store)
    }
    for (const networkId of networks) {
      let latest = 0
      for (let i = 0; i < 100; i++) {
        const text =
          i % 2 ? 'https://example.org/' + hour + '-' + i + '.jpg' : 'Fixture ' + hour + ' ' + i
        latest = store.append(
          {
            networkId,
            target,
            nick: 'bob',
            kind: 'message',
            self: false,
            highlight: i % 20 === 0,
            text,
          },
          start + hour * 3600000 + i * 1000,
        ).message.id
      }
      const page = await reader.read('/api/history', new URLSearchParams({ networkId, target }))
      assert.equal(page.messages.length, 100)
      assert.equal(page.messages.at(-1)?.id, latest)
      const room = store.chats(networkId).find((chat) => chat.target === target)!
      assert.equal(room.unread, ((hour % 8) + 1) * 100)
      assert.equal(room.mentions, ((hour % 8) + 1) * 5)
      if (hour % 8 === 7) store.read(networkId, target, latest)
    }
  }
  for (const networkId of networks) {
    const params = new URLSearchParams({ networkId, target })
    let last = Infinity
    let seen = 0
    for (;;) {
      const page = await reader.read('/api/history', params)
      for (const message of page.messages.toReversed()) {
        assert.equal(message.networkId, networkId)
        assert.ok(message.id < last)
        last = message.id
        seen++
      }
      if (!page.hasMore) break
      assert.ok(page.messages.length)
      params.set('before', String(last))
    }
    // Trimming runs in batches of 500.
    assert.equal(seen, limit + 300)
    const media = await reader.read(
      '/api/search',
      new URLSearchParams({ networkId, q: 'has:image' }),
    )
    assert.equal(media.messages.length, 100)
    assert.ok(media.messages.every((message) => message.text.endsWith('.jpg')))
    assert.ok(media.hasMore)
  }
})
