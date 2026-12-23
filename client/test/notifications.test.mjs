import assert from 'node:assert/strict'
import { test } from 'node:test'
import { DesktopAlerts, pushEnabled, pushRegistration } from '../src/push.ts'
import { alertMessage } from '../src/preferences.ts'

const room = '6cc4dde7-0657-461f-ba03-5fc913538191/#fixture'

function tab(t, locks = navigator.locks, identity) {
  const desktop = new DesktopAlerts(locks, identity)
  t.after(() => {
    desktop.close()
    pushEnabled.value = false
  })
  return desktop
}

test('public and owner alerts stay separate for the same local room and message IDs', async (t) => {
  const owner = tab(t)
  const guest = tab(t, undefined, 'temporary-identity')
  const peer = tab(t, undefined, 'temporary-identity')
  const account = tab(t, undefined, 'saved-identity')
  const shared = 'stage/#stage'
  const tags = []
  const show = (_, tag) => {
    tags.push(tag)
  }
  await guest.read(shared)
  await t.waitFor(async () => {
    const { held } = await navigator.locks.query()
    assert.ok(held.some((lock) => lock.name.startsWith('ghostlight-view-')))
    assert.doesNotMatch(JSON.stringify(held), /identity|#stage/)
  })
  await peer.notify(shared, 41, show)
  assert.deepEqual(tags, [])
  await owner.notify(shared, 41, show)
  await account.notify(shared, 41, show)
  await guest.read()
  await guest.notify(shared, 42, show)
  await account.notify(shared, 42, show)
  assert.equal(tags.length, 4)
  assert.equal(tags[0], undefined)
  assert.equal(new Set(tags).size, 4)
  assert.doesNotMatch(JSON.stringify(tags), /identity|#stage/)
})

test('a focused live view suppresses alerts in another tab even if the background event arrives first', async (t) => {
  const focused = tab(t)
  const background = tab(t)
  const alerts = []
  const show = () => {
    alerts.push('shown')
  }
  await focused.read(room)
  await t.waitFor(async () => {
    const { held } = await navigator.locks.query()
    assert.ok(held.some((item) => item.name.startsWith('ghostlight-view-')))
    assert.ok(!JSON.stringify(held).includes('fixture'))
  })
  await background.notify(room, 41, show)
  assert.equal(alerts.length, 0)
  await focused.notify(room, 41, show)
  await background.notify(room + '2', 42, show)
  assert.equal(alerts.length, 1)
  await focused.read(undefined)
  await t.waitFor(async () => {
    const { held } = await navigator.locks.query()
    assert.ok(!held.some((item) => item.name.startsWith('ghostlight-view-')))
  })
  await background.notify(room, 41, show)
  assert.equal(alerts.length, 1)
  await background.notify(room, 43, show)
  assert.equal(alerts.length, 2)
  pushEnabled.value = true
  await background.notify(room, 44, show)
  assert.equal(alerts.length, 2)
})

test('two background tabs claim an eligible message once, release notices on logout, and suppress later duplicates', async (t) => {
  const first = tab(t)
  const second = tab(t)
  const notices = []
  const show = () => {
    const notice = {
      onclick() {},
      close() {
        this.closed = true
      },
    }
    notices.push(notice)
    return notice
  }
  const firstClaim = first.notify(room, 42, show)
  const secondClaim = second.notify(room, 42, show)
  await t.waitFor(() => assert.equal(notices.length, 1))
  const { held } = await navigator.locks.query()
  assert.equal(held.filter((entry) => entry.name.startsWith('ghostlight-alert-')).length, 1)
  assert.ok(!JSON.stringify(held).includes('fixture'))
  notices[0].onclose()
  await Promise.all([firstClaim, secondClaim])
  await first.notify(room, 42, show)
  await second.notify(room, 42, show)
  assert.equal(notices.length, 1)
  const next = first.notify(room, 43, show)
  await t.waitFor(() => assert.equal(notices.length, 2))
  first.close()
  await next
  assert.equal(notices[1].closed, true)
  assert.equal(notices[1].onclick, null)
  await first.notify(room, 44, show)
  assert.equal(notices.length, 2)
})

test('a quick room switch or logout cancels stale async work', async (t) => {
  const current = tab(t)
  const second = tab(t)
  const shown = []
  const show = () => {
    shown.push('shown')
  }
  await Promise.all([current.read(room), current.read(room + '2')])
  await second.notify(room, 1, show)
  await second.notify(room + '2', 2, show)
  assert.equal(shown.length, 1)
  const later = current.notify(room, 3, show)
  current.close()
  await later
  assert.equal(shown.length, 1)
  await second.notify(room + '2', 4, show)
  assert.equal(shown.length, 2)
})

test('the fallback shares opaque reader and receipt tokens, never addresses or raw IDs', async (t) => {
  const frames = []
  const monitor = new BroadcastChannel('ghostlight-desktop')
  monitor.onmessage = (event) => frames.push(event.data)
  t.after(() => monitor.close())
  const first = tab(t, null)
  const second = tab(t, null)
  const shown = []
  const show = () => {
    shown.push('shown')
  }
  await first.read(room)
  await t.waitFor(() => assert.ok(frames.some((item) => item.reading)))
  await second.notify(room, 9222441, show)
  assert.equal(shown.length, 0)
  first.close()
  await t.waitFor(() => assert.ok(frames.some((item) => item.left)))
  await second.notify(room, 9222442, show)
  assert.equal(shown.length, 1)
  await t.waitFor(() => assert.ok(frames.some((item) => item.seen)))
  assert.doesNotMatch(JSON.stringify(frames), /fixture|6cc4dde7|922244/)
})

test('desktop alert eligibility runs before coordinating with other tabs', (t) => {
  const before = Object.getOwnPropertyDescriptor(globalThis, 'window')
  const old = Object.getOwnPropertyDescriptor(globalThis, 'Notification')
  globalThis.Notification = class {
    static permission = 'granted'
    constructor(_title, options) {
      this.tag = options.tag
    }
  }
  globalThis.window = { Notification }
  t.after(() => {
    if (before) Object.defineProperty(globalThis, 'window', before)
    else delete globalThis.window
    if (old) Object.defineProperty(globalThis, 'Notification', old)
    else delete globalThis.Notification
  })
  const calls = []
  const message = {
    id: 1,
    networkId: 'network',
    target: '#Fixture',
    nick: 'Bob',
    kind: 'message',
    text: 'private fixture',
  }
  const notify = (data, mode = 'default', mutes) =>
    alertMessage(
      data,
      () => {},
      mutes,
      mode,
      (address, id) => calls.push({ address, id }),
    )
  notify(message)
  notify(message, 'all')
  notify({ ...message, highlight: true }, 'none')
  notify({ ...message, highlight: true }, 'default', ['bob'])
  notify({ ...message, self: true }, 'all')
  notify({ ...message, kind: 'event' }, 'all')
  notify({ ...message, muted: true }, 'all')
  assert.deepEqual(calls, [{ address: 'network/#fixture', id: 1 }])
  alertMessage(
    message,
    () => {},
    undefined,
    'all',
    (_room, _id, show) => {
      assert.equal(show(false, 'opaque-key').tag, 'ghostlight-opaque-key')
    },
  )
})

test('a member never uses the root push subscription, even if /chat falls back to it', async (t) => {
  const owner = { scope: 'https://ghostlight.example.org/' }
  const member = { scope: owner.scope + 'chat' }
  let installed = false
  globalThis.location = new URL(member.scope)
  navigator.serviceWorker = {
    getRegistration: async (scope) => (installed && scope === '/chat' ? member : owner),
  }
  t.after(() => {
    delete globalThis.location
    delete navigator.serviceWorker
  })
  assert.equal(await pushRegistration(true), undefined)
  assert.equal(await pushRegistration(false), owner)
  installed = true
  assert.equal(await pushRegistration(true), member)
  assert.equal(await pushRegistration(false), owner)
})

test('worker leaves chat content out of alerts and opens the same message in a new or existing tab', async (t) => {
  const handlers = new Map()
  const tabs = []
  const opened = []
  const notifications = []
  globalThis.self = {
    location: new URL('https://ghostlight.example.org/notifications.js'),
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
      title: 'Ghostlight',
      body: 'New activity on IRC.',
      data: 27,
      icon: '/ghostlight-192.png',
      tag: 'ghostlight-27',
    },
  ])
  await dispatch('push', { data: { json: () => ({ kind: 'message', id: -4 }) } })
  assert.equal(notifications.length, 1)
  const notification = { data: 27, close() {} }
  await dispatch('notificationclick', { notification })
  assert.deepEqual(opened, ['/#message=27'])
  tabs.push({
    url: 'https://ghostlight.example.org/',
    focus: async () => opened.push('focus'),
    postMessage: (m) => opened.push(m),
  })
  await dispatch('notificationclick', { notification })
  assert.deepEqual(opened.slice(1), ['focus', { type: 'ghostlight-message', id: 27 }])
  self.location.search = '?owner'
  await dispatch('notificationclick', { notification })
  assert.equal(opened.at(-1), '/owner#message=27')
  tabs[0].url = 'https://ghostlight.example.org/owner'
  await dispatch('notificationclick', { notification })
  assert.deepEqual(opened.slice(-2), ['focus', { type: 'ghostlight-message', id: 27 }])
  self.location.search = '?member'
  await dispatch('push', { data: { json: () => ({ kind: 'message', id: 27 }) } })
  assert.equal(notifications.at(-1).tag, 'ghostlight-member-27')
  await dispatch('notificationclick', { notification })
  assert.equal(opened.at(-1), '/chat#message=27')
  const watch = { ...notification, data: { watch: 27 } }
  await dispatch('notificationclick', { notification: watch })
  assert.equal(opened.at(-1), '/chat#watch=27')
  tabs.push({ ...tabs[0], url: 'https://ghostlight.example.org/chat?signin=1' })
  await dispatch('notificationclick', { notification: watch })
  assert.deepEqual(opened.slice(-2), ['focus', { type: 'ghostlight-watch', id: 27, member: true }])
})
