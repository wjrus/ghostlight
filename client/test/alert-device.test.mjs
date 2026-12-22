import assert from 'node:assert/strict'
import { test } from 'node:test'
import { alertOptions, deviceAlerts, quietNow } from '../src/alert-device.ts'
import { DesktopAlerts } from '../src/push.ts'

const defaults = { enabled: false, start: '22:00', end: '07:00', tone: 'off', until: 0 }
const overnight = { ...defaults, enabled: true }
const local = (hour, minute) => new Date(2026, 3, 1, hour, minute)

test('device options default to no sound and accept only local settings', () => {
  assert.deepEqual(alertOptions(null), defaults)
  assert.deepEqual(
    alertOptions({ ...overnight, tone: 'chime', network: 'fixture', target: '#fixture' }),
    { ...overnight, tone: 'chime' },
  )
  for (const end of ['7:00', '22:00', '23:60', '24:00', '23:00:00', null, 123]) {
    assert.deepEqual(
      alertOptions({ ...overnight, end, tone: 'https://example.org/beep', until: -8 }),
      defaults,
    )
  }
})

test('quiet periods start inclusively and end exclusively in device local time', () => {
  const day = { ...overnight, start: '07:00', end: '22:00' }
  for (const [hour, minute, quiet] of [
    [0, 0, true],
    [6, 59, true],
    [7, 0, false],
    [21, 59, false],
    [22, 0, true],
    [23, 59, true],
  ]) {
    const now = local(hour, minute)
    assert.equal(quietNow(overnight, now), quiet)
    assert.equal(quietNow(day, now), !quiet)
    assert.equal(quietNow(defaults, now), false)
    assert.equal(quietNow({ ...overnight, until: now.getTime() + 1 }, now), true)
    assert.equal(quietNow({ ...overnight, until: now.getTime() }, now), quiet)
  }
})

test('snooze still consumes a message receipt and does not replay it after expiry', async (t) => {
  const alerts = new DesktopAlerts()
  t.after(() => {
    alerts.close()
    deviceAlerts.value = defaults
  })
  let count = 0
  const show = () => {
    count++
  }
  deviceAlerts.value = { ...defaults, until: Date.now() + 60_000 }
  await alerts.notify('network/#fixture', 1, show)
  deviceAlerts.value = defaults
  await alerts.notify('network/#fixture', 1, show)
  assert.equal(count, 0)
  await alerts.notify('network/#fixture', 2, show)
  assert.equal(count, 1)
})

test('the classic push worker honors the same schedule and snooze for messages, reminders and watches', async (t) => {
  const handlers = new Map()
  const notices = []
  let options
  let blocked = false
  function request(result) {
    const req = { result }
    queueMicrotask(() => req.onsuccess())
    return req
  }
  globalThis.self = {
    addEventListener: (type, handler) => handlers.set(type, handler),
    registration: {
      showNotification: async (title, options) => notices.push({ title, ...options }),
    },
    indexedDB: {
      open(name, version) {
        assert.equal(name, 'ghostlight-alerts')
        assert.equal(version, 1)
        if (blocked) throw new Error('Storage unavailable')
        return request({
          close() {},
          transaction(store) {
            assert.equal(store, 'settings')
            return {
              objectStore: () => ({
                get: (key) => {
                  assert.equal(key, 'options')
                  return request(options)
                },
              }),
            }
          },
        })
      },
    },
  }
  t.after(() => {
    delete globalThis.self
  })
  t.mock.timers.enable({ apis: ['Date'], now: local(0, 0).getTime() })
  await import('../public/notifications.js')
  for (const [hour, minute] of [
    [0, 0],
    [7, 0],
    [12, 1],
    [21, 59],
    [22, 0],
  ]) {
    const now = local(hour, minute)
    t.mock.timers.setTime(now.getTime())
    for (options of [
      defaults,
      overnight,
      { ...overnight, start: '09:00', end: '14:00' },
      { ...defaults, until: now.getTime() + 1 },
    ]) {
      for (const kind of ['message', 'reminder', 'watch']) {
        let pending
        handlers.get('push')({
          data: { json: () => ({ kind, id: 92, text: 'private text' }) },
          waitUntil: (work) => {
            pending = work
          },
        })
        await pending
        assert.equal(notices.length, 1)
        const notice = notices.pop()
        assert.equal(!!notice.silent, quietNow(options, now))
        assert.doesNotMatch(JSON.stringify(notice), /private text/)
      }
    }
  }
  blocked = true
  let pending
  handlers.get('push')({
    data: { json: () => ({ kind: 'watch', id: 93 }) },
    waitUntil: (work) => {
      pending = work
    },
  })
  await pending
  assert.equal(notices.length, 1)
  assert.equal(notices[0].silent, true)
})
