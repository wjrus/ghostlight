import assert from 'node:assert/strict'
import { test } from 'node:test'
import { isMenuSwipe, keyboardBounds, nextAlertChat, unreadIcon } from '../src/mobile.ts'

for (const action of ['open', 'close']) {
  test('only deliberate swipes in the correct direction ' + action + ' the menu', () => {
    const sign = action === 'open' ? 1 : -1
    assert.ok(isMenuSwipe(action, sign * 130, 10, 300, 390))
    assert.ok(isMenuSwipe(action, sign * 180, -36, 600, 760))
    for (const [distance, dy, time, width] of [
      [-130, 10, 300, 390],
      [10, 0, 50, 320],
      [80, 0, 150, 390],
      [140, 40, 300, 390],
      [92, -35, 300, 390],
      [140, 0, 650, 390],
      [120, 0, 200, 760],
      [0, 100, 150, 390],
    ])
      assert.equal(isMenuSwipe(action, sign * distance, dy, time, width), false)
  })
}

test('the mobile bell follows sidebar order and skips sensitive or unavailable chats', () => {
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
  const alerts = new Map([
    ['one/#radio', 1],
    ['one/#private', 1],
    ['two/#plants', 2],
  ])
  const next = (target) => nextAlertChat(networks, {}, address(target), alerts)
  assert.deepEqual(next('#RADIO'), { networkId: 'two', target: '#plants' })
  assert.deepEqual(next('#garden'), { networkId: 'two', target: '#plants' })
  assert.deepEqual(next('*'), address('#radio'))
  alerts.set('one/#garden', 1)
  assert.deepEqual(next('#radio'), address('#garden'))
  assert.deepEqual(
    nextAlertChat(networks, { 'one/#garden': { pinned: true } }, address('*'), alerts),
    address('#garden'),
  )
  assert.equal(next('#private'), undefined)
  assert.equal(next('#hidden'), undefined)
  assert.equal(
    nextAlertChat(
      [{ id: networkId, chats: [channel('#radio', 3)] }],
      {},
      address('#radio'),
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
