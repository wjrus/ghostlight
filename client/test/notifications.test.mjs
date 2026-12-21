import assert from 'node:assert/strict'
import { test } from 'node:test'
import { setImmediate } from 'node:timers/promises'
import { notifyOnce, pushEnabled } from '../src/push.ts'

test('a burst in multiple tabs produces one desktop alert per ID, with push taking priority', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] })
  const ids = []
  const alert = (id) => notifyOnce(id, () => ids.push(id))
  t.after(() => {
    pushEnabled.value = false
  })
  alert(41)
  alert(41)
  alert(42)
  await setImmediate()
  await setImmediate()
  assert.deepEqual(ids.toSorted(), [41, 42])
  pushEnabled.value = true
  alert(43)
  await setImmediate()
  assert.equal(ids.length, 2)
  t.mock.timers.tick(3001)
})

test('worker leaves chat content out of alerts and opens the same message in a new or existing tab', async (t) => {
  const handlers = new Map()
  const tabs = []
  const opened = []
  const notifications = []
  globalThis.self = {
    addEventListener: (type, handler) => handlers.set(type, handler),
    registration: {
      showNotification: async (title, options) => notifications.push({ title, ...options }),
    },
    clients: { matchAll: async () => tabs, openWindow: async (url) => opened.push(url) },
  }
  t.after(() => {
    delete globalThis.self
  })
  await import('../public/notifications.js')
  assert.equal(handlers.has('fetch'), false)
  async function dispatch(name, args) {
    let pending
    handlers.get(name)({ ...args, waitUntil: (promise) => (pending = promise) })
    await pending
  }
  await dispatch('push', {
    data: {
      json: () => ({ kind: 'message', id: 27, nick: 'TestNick', text: 'Private test line' }),
    },
  })
  assert.deepEqual(notifications, [
    {
      title: 'EPIC',
      body: 'New activity on IRC.',
      data: 27,
      icon: '/epic-192.png',
      tag: 'epic-27',
    },
  ])
  await dispatch('push', { data: { json: () => ({ kind: 'message', id: -4 }) } })
  assert.equal(notifications.length, 1)
  const notification = { data: 27, close() {} }
  await dispatch('notificationclick', { notification })
  assert.deepEqual(opened, ['/#message=27'])
  tabs.push({
    url: 'https://epic.example.org/',
    focus: async () => opened.push('focus'),
    postMessage: (m) => opened.push(m),
  })
  await dispatch('notificationclick', { notification })
  assert.deepEqual(opened.slice(1), ['focus', { type: 'epic-message', id: 27 }])
})
