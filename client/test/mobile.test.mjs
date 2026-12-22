import assert from 'node:assert/strict'
import { test } from 'node:test'
import { keyboardBounds, mobileDestination, swipeDirection, unreadIcon } from '../src/mobile.ts'

test('mobile swipe is deliberate, horizontal and scaled to the screen', () => {
  assert.equal(swipeDirection(-130, 10, 300, 390), 1)
  assert.equal(swipeDirection(130, 0, 210, 390), -1)
  for (const [dx, dy, time, width] of [
    [-10, 0, 50, 320],
    [-80, 0, 150, 390],
    [-140, 40, 300, 390],
    [140, 0, 650, 390],
    [-120, 0, 200, 760],
    [0, 100, 150, 390],
  ])
    assert.equal(swipeDirection(dx, dy, time, width), undefined)
})

test('mobile traversal follows sidebar order and skips sensitive or unavailable chats', () => {
  const networkId = 'one'
  const address = (target) => ({ networkId, target })
  const channel = (target, unread = 0, sensitive = false) => ({
    target,
    kind: 'channel',
    history: { sensitive },
    unread,
  })
  const networks = [
    {
      id: networkId,
      chats: [
        { target: '*', kind: 'server', unread: 0 },
        channel('#radio', 3),
        channel('#private', 50, true),
        channel('#empty'),
        channel('#garden', 1),
      ],
    },
    { id: 'two', chats: [channel('#plants', 4)] },
  ]
  const alerts = new Map([['two/#plants', 2]])
  const next = (target, direction = 1, filter = 'all') =>
    mobileDestination(networks, {}, address(target), direction, filter, alerts)
  assert.deepEqual(next('#radio'), address('#empty'))
  assert.deepEqual(next('#RADIO', 1, 'unread'), address('#garden'))
  assert.deepEqual(next('#RADIO', 1, 'alerts'), { networkId: 'two', target: '#plants' })
  assert.deepEqual(next('#garden', -1, 'unread'), address('#radio'))
  assert.deepEqual(next('#garden'), { networkId: 'two', target: '#plants' })
  assert.deepEqual(next('#radio', -1, 'unread'), { networkId: 'two', target: '#plants' })
  assert.deepEqual(
    mobileDestination(
      networks,
      { 'one/#garden': { pinned: true } },
      address('*'),
      1,
      'all',
      alerts,
    ),
    address('#garden'),
  )
  assert.equal(next('#private'), undefined)
  assert.equal(next('#hidden'), undefined)
  assert.equal(
    mobileDestination(
      [{ id: networkId, chats: [channel('#radio', 3)] }],
      {},
      address('#radio'),
      1,
      'unread',
      alerts,
    ),
    undefined,
  )
})

test('visual viewport follows a raised mobile keyboard without hijacking browser zoom', () => {
  assert.deepEqual(keyboardBounds({ scale: 1, height: 401.8, offsetTop: 82.4 }, 844), {
    '--mobile-height': '401px',
    '--mobile-top': '82px',
    '--bottom': '8px',
  })
  assert.equal(keyboardBounds({ scale: 1.5, height: 402, offsetTop: 50 }, 844), undefined)
  assert.equal(keyboardBounds({ scale: 1, height: 804, offsetTop: 0 }, 844), undefined)
  assert.equal(keyboardBounds({ scale: 1, height: 0, offsetTop: 0 }, 844), undefined)
  assert.equal(
    keyboardBounds({ scale: 1, height: 390, offsetTop: 900 }, 844)['--mobile-top'],
    '454px',
  )
})

test('unread icon has a bounded count only and falls back to the original at zero', () => {
  assert.match(decodeURIComponent(unreadIcon(42)), />42<\/text>/)
  assert.match(decodeURIComponent(unreadIcon(540)), />99\+<\/text>/)
  for (const input of [-1, 0, NaN, 'markup']) assert.equal(unreadIcon(input), undefined)
})
