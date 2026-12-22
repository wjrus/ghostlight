import assert from 'node:assert/strict'
import { test } from 'node:test'
import {
  clearMediaSizes,
  mediaSize,
  recentMiss,
  recordMiss,
  recordSize,
  saveMediaSizes,
} from '../src/mediaSize.ts'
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
  recordMiss('900.3')
  saveMediaSizes()
  assert.ok(!persisted.includes('900.3'))
  const rows = JSON.parse(persisted)
  assert.equal(rows.length, 512)
  assert.deepEqual(rows[0], ['138.0', 100, 30])
  assert.deepEqual(rows.at(-1), ['649.0', 100, 30])
  clearMediaSizes()
  assert.equal(persisted, '')
  assert.equal(mediaSize('649.0'), undefined)
  assert.equal(recentMiss('900.3'), false)
})

test('remounted rows skip a recent preview miss only for the proxy cache lifetime', (t) => {
  t.mock.timers.enable({ apis: ['Date'] })
  t.after(clearMediaSizes)
  recordMiss('https://example.org/')
  assert.equal(recentMiss('https://example.org/'), false)
  for (let i = 0; i < 513; i++) recordMiss(i + '.0')
  assert.equal(recentMiss('0.0'), false)
  assert.equal(recentMiss('1.0'), true)
  recordSize('1.0', 400, 400)
  assert.equal(recentMiss('1.0'), false)
  t.mock.timers.tick(29_999)
  assert.equal(recentMiss('512.0'), true)
  t.mock.timers.tick(1)
  assert.equal(recentMiss('512.0'), false)
})
