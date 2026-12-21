import assert from 'node:assert/strict'
import { test } from 'node:test'
import { clearMediaSizes, mediaSize, recordSize, saveMediaSizes } from '../src/mediaSize.ts'
import { rowWindow } from '../src/useTranscriptWindow.ts'

test('a bounded viewport follows the live edge and keeps overscan when scrolling in chunks', () => {
  assert.deepEqual(rowWindow(0, 0, 640), { start: 0, end: 0 })
  assert.deepEqual(rowWindow(100, 100, 800), { start: 0, end: 100 })
  for (const height of [400, 800, 1100, 2200]) {
    for (let first = 0; first <= 500; first++) {
      const { start, end } = rowWindow(500, first, height)
      assert.ok(start >= 0 && start <= Math.max(0, first - 24))
      assert.ok(end <= 500 && end >= Math.min(500, first + Math.ceil(height / 12)))
      assert.ok(end - start <= Math.max(112, 48 + Math.ceil(height / 12)))
    }
  }
})

test('only bounded preview IDs and numeric dimensions survive reloads, cleared on logout', (t) => {
  const previous = Object.getOwnPropertyDescriptor(globalThis, 'sessionStorage')
  let persisted = ''
  Object.defineProperty(globalThis, 'sessionStorage', {
    configurable: true,
    value: {
      setItem: (_, value) => {
        persisted = value
      },
      getItem: () => persisted,
      removeItem: () => {
        persisted = ''
      },
    },
  })
  t.after(() => {
    clearMediaSizes()
    if (previous) Object.defineProperty(globalThis, 'sessionStorage', previous)
    else delete globalThis.sessionStorage
  })
  clearMediaSizes()
  persisted = JSON.stringify([
    ['12.2', 800, 460],
    ['13.0', 1e9, 3],
    ['14.0', 'large', 0],
    ['https://example.org/', 1, 1],
  ])
  assert.deepEqual(mediaSize('12.2'), { width: 800, height: 460 })
  assert.equal(mediaSize('13.0'), undefined)
  assert.equal(mediaSize('14.0'), undefined)
  assert.equal(mediaSize('https://example.org/'), undefined)
  for (let i = 0; i < 650; i++) recordSize(i + '.0', 100, 30)
  recordSize('example.org', 42, 42)
  saveMediaSizes()
  const rows = JSON.parse(persisted)
  assert.equal(rows.length, 512)
  assert.deepEqual(rows[0], ['138.0', 100, 30])
  assert.deepEqual(rows.at(-1), ['649.0', 100, 30])
  clearMediaSizes()
  assert.equal(persisted, '')
  assert.equal(mediaSize('649.0'), undefined)
})
