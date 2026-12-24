import assert from 'node:assert/strict'
import { setImmediate } from 'node:timers/promises'
import { test } from 'node:test'
import { effectScope, nextTick, shallowRef } from 'vue'
import { legacyNamespace } from '../../compat.ts'
import { alertMessage, nickMuted, usePreferences } from '../src/preferences.ts'

const room = { networkId: 'one', target: '#Radio' }
const networks = ['one', 'two'].map((id) => ({
  id,
  chats: [{ target: '#Radio', kind: 'channel' }],
}))

function preferences(t, values = new Map(), workspace) {
  const scope = effectScope()
  t.after(() => scope.stop())
  const storage = {
    get length() {
      return values.size
    },
    key: (i) => [...values.keys()][i],
    getItem: (key) => values.get(key) ?? null,
    setItem: (key, value) => values.set(key, value),
    removeItem: (key) => values.delete(key),
  }
  const context = { window: new EventTarget(), localStorage: storage }
  if (workspace) {
    context.Notification = { permission: 'granted' }
    context.window.Notification = context.Notification
  }
  for (const [key, value] of Object.entries(context)) {
    const previous = Object.getOwnPropertyDescriptor(globalThis, key)
    Object.defineProperty(globalThis, key, { configurable: true, value })
    t.after(() => {
      if (previous) Object.defineProperty(globalThis, key, previous)
      else delete globalThis[key]
    })
  }
  if (!values)
    Object.defineProperty(globalThis, 'localStorage', {
      configurable: true,
      get() {
        throw new Error('Storage disabled')
      },
    })

  const requests = []
  t.mock.method(globalThis, 'fetch', (path, options) => {
    assert.equal(path, '/api/preferences')
    assert.equal(options.method, 'POST')
    assert.equal(options.keepalive, true)
    const { promise, resolve, reject } = Promise.withResolvers()
    requests.push({ patch: JSON.parse(options.body), resolve, reject })
    return promise
  })
  const state = shallowRef()
  const active = shallowRef(room)
  const broadcast = (revision, overrides = {}) => {
    const preferences = { revision, display: {}, imagesOnly: {}, order: [], ...overrides }
    state.value = { networks, preferences }
    return preferences
  }
  return {
    requests,
    active,
    broadcast,
    ...scope.run(() => usePreferences(state, active, workspace)),
  }
}

test('an owner’s desktop alert choice does not opt a member in, and preview opt-outs still apply', async (t) => {
  const owner = JSON.stringify({ notify: true, imagePreviews: false })
  const values = new Map([['ghostlight-display', owner]])
  const { preferences: prefs, broadcast } = preferences(t, values, 'member-a')
  broadcast(1)
  assert.equal(prefs.notify, false)
  assert.equal(prefs.imagePreviews, false)
  prefs.notify = true
  await nextTick()
  assert.equal(JSON.parse(values.get('ghostlight-display:member-a')).notify, true)
  prefs.notify = false
  await nextTick()
  assert.equal(values.get('ghostlight-display'), owner)
})

test('legacy opt-outs apply immediately and import only missing choices from visible channels', async (t) => {
  const values = new Map([
    ['ghostlight-images-only:one/#radio', '1'],
    ['ghostlight-images-only:two/#radio', '1'],
    ['ghostlight-images-only:one/#hidden', '1'],
    [
      'ghostlight-display',
      JSON.stringify({ imagePreviews: false, seconds: true, monospace: true }),
    ],
  ])
  const { broadcast, active, requests, preferences: prefs, channelMode } = preferences(t, values)
  const current = broadcast(3, { display: { seconds: false }, imagesOnly: { 'two/#radio': false } })
  assert.equal(prefs.monospace, true)
  assert.equal(prefs.seconds, false)
  assert.equal(prefs.linkPreviews, false)
  assert.equal(channelMode.value, 'media')
  active.value = { ...room, networkId: 'two' }
  assert.equal(channelMode.value, 'default')
  assert.equal(requests.length, 1)
  const display = { ...current.display, imagePreviews: false, linkPreviews: false }
  assert.deepEqual(requests[0].patch, {
    importOnly: true,
    display: { imagePreviews: false, linkPreviews: false },
  })
  requests[0].resolve(Response.json({ ...current, revision: 4, display }))
  await setImmediate()
  assert.deepEqual(requests[1].patch, {
    importOnly: true,
    channels: [{ ...room, imagesOnly: true }],
  })
  assert.ok(values.has('ghostlight-images-only:one/#radio'))
  requests[1].resolve(
    Response.json({
      ...current,
      revision: 5,
      display,
      imagesOnly: { ...current.imagesOnly, 'one/#radio': true },
    }),
  )
  await setImmediate()
  // Leave enabled legacy keys alone so a storage event cannot turn link
  // previews back on in a tab still running the old client.
  assert.deepEqual(
    [...values.keys()],
    [
      'ghostlight-images-only:one/#radio',
      'ghostlight-images-only:one/#hidden',
      'ghostlight-display',
    ],
  )
  assert.deepEqual(JSON.parse(values.get('ghostlight-display')), {
    monospace: true,
    members: true,
    notify: false,
  })
  assert.equal(requests.length, 2)
})

test('unmigrated preview opt-outs protect both older tabs and the initial transcript', (t) => {
  const channel = legacyNamespace + '-images-only:one/#radio'
  const values = new Map([
    [channel, '1'],
    [legacyNamespace + '-display', '{"externalPreviews":false}'],
  ])
  const { broadcast, preferences: prefs, channelMode } = preferences(t, values)
  broadcast(1)
  assert.equal(prefs.externalPreviews, false)
  assert.equal(prefs.linkPreviews, false)
  assert.equal(channelMode.value, 'media')
  broadcast(2, { imagesOnly: { 'one/#radio': true } })
  assert.equal(values.get(channel), '1')
})

test('media-only exceptions follow just one network and channel, even with disabled browser storage', async (t) => {
  const { broadcast, active, requests, channelMode } = preferences(t, null)
  broadcast(0)
  assert.equal(channelMode.value, 'default')
  channelMode.value = 'media'
  assert.equal(channelMode.value, 'media')
  assert.deepEqual(requests[0].patch, { channels: [{ ...room, mode: 'media' }] })
  for (const address of [
    { ...room, networkId: 'two' },
    { ...room, target: '#radio2' },
    { ...room, target: '&radio' },
    { ...room, target: '*' },
    { ...room, target: 'Radio' },
    undefined,
  ]) {
    active.value = address
    assert.equal(channelMode.value, 'default')
  }
  channelMode.value = 'media'
  assert.equal(channelMode.value, 'default')
  active.value = { ...room, target: '#RADIO' }
  assert.equal(channelMode.value, 'media')
  // A later explicit choice from another device wins over an out-of-order response.
  const saved = broadcast(1, { imagesOnly: { 'one/#radio': true } })
  broadcast(2, { imagesOnly: { 'one/#radio': false } })
  requests[0].resolve(Response.json(saved))
  await setImmediate()
  assert.equal(channelMode.value, 'default')
  assert.equal(requests.length, 1)
})

test('explicit channel preview choices win over old image-only flags and follow the current chat', async (t) => {
  const { broadcast, active, requests, channelMode, channelModeFor } = preferences(t)
  const current = broadcast(3, {
    channelPreviews: { 'one/#radio': 'off' },
    imagesOnly: { 'one/#radio': true },
  })
  assert.equal(channelMode.value, 'off')
  channelMode.value = 'collapsed'
  assert.deepEqual(requests[0].patch, { channels: [{ ...room, mode: 'collapsed' }] })
  assert.equal(channelMode.value, 'collapsed')
  active.value = { ...room, networkId: 'two' }
  assert.equal(channelMode.value, 'default')
  const watched = { ...room, target: '#radio' }
  assert.equal(channelModeFor(watched), 'collapsed')
  requests[0].resolve(
    Response.json({ ...current, revision: 4, channelPreviews: { 'one/#radio': 'collapsed' } }),
  )
  await setImmediate()
  assert.equal(channelModeFor(watched), 'collapsed')
  active.value = room
  assert.equal(channelMode.value, 'collapsed')
})

test('sender mutes suppress desktop notices and mentions even while a save is pending', async (t) => {
  const { broadcast, requests, mutedNicks, mute } = preferences(t)
  broadcast(1, { mutedNicks: { one: ['Global'] } })
  mute('one', 'ChanServ', true)
  mute('one', 'CHANSERV', true)
  assert.equal(requests.length, 1)
  assert.deepEqual(requests[0].patch, { mute: { networkId: 'one', nick: 'ChanServ', muted: true } })
  assert.ok(nickMuted(mutedNicks.value.one, 'chanserv'))
  const alerts = []
  const previous = Object.getOwnPropertyDescriptor(globalThis, 'Notification')
  window.setTimeout = () => 0
  window.Notification = class {
    static permission = 'granted'
    constructor(_, options) {
      alerts.push(options.tag)
    }
  }
  Object.defineProperty(globalThis, 'Notification', {
    configurable: true,
    value: window.Notification,
  })
  t.after(() => {
    if (previous) Object.defineProperty(globalThis, 'Notification', previous)
    else delete globalThis.Notification
  })
  function notify(id, networkId, nick, target, highlight = true, muted = false) {
    alertMessage(
      { id, networkId, nick, target, highlight, muted },
      () => {},
      mutedNicks.value[networkId],
    )
  }
  notify(1, 'one', 'global', 'global', false)
  notify(2, 'one', 'CHANSERV', '#radio')
  notify(3, 'one', '', 'ChanServ', false)
  notify(4, 'two', 'ChanServ', 'ChanServ')
  notify(5, 'one', 'GlobalNews', '#radio')
  notify(6, 'two', 'NewBot', 'NewBot', false, true)
  assert.deepEqual(alerts, ['ghostlight-4', 'ghostlight-5'])
  requests[0].resolve(Response.json(broadcast(2, { mutedNicks: { one: ['Global', 'ChanServ'] } })))
  await setImmediate()
  mute('one', 'CHANSERV', false)
  notify(7, 'one', 'chanserv', 'ChanServ')
  assert.deepEqual(alerts, ['ghostlight-4', 'ghostlight-5', 'ghostlight-7'])
})

test('rapid changes are serialized, failed opt-outs stay in effect until retried, and device settings stay local', async (t) => {
  const {
    broadcast,
    requests,
    preferences: prefs,
    problem,
    retry,
    reorder,
    networks,
    reordering,
  } = preferences(t)
  broadcast(0)
  prefs.members = false
  await nextTick()
  assert.equal(requests.length, 0)
  prefs.externalPreviews = false
  prefs.collapseActivity = false
  reorder(['two', 'one'])
  assert.equal(requests.length, 1)
  assert.ok(reordering.value)
  assert.deepEqual(
    networks.value.map(({ id }) => id),
    ['two', 'one'],
  )
  requests[0].reject(new Error('Offline'))
  await setImmediate()
  assert.ok(problem.value)
  assert.equal(prefs.externalPreviews, false)
  const done = retry()
  assert.deepEqual(requests[1].patch, { display: { externalPreviews: false } })
  const display = { externalPreviews: false }
  requests[1].resolve(Response.json(broadcast(1, { display })))
  await setImmediate()
  assert.deepEqual(requests[2].patch, { display: { collapseActivity: false } })
  display.collapseActivity = false
  requests[2].resolve(Response.json(broadcast(2, { display })))
  await setImmediate()
  assert.deepEqual(requests[3].patch, { order: ['two', 'one'] })
  requests[3].resolve(Response.json(broadcast(3, { display, order: ['two', 'one'] })))
  await done
  assert.equal(reordering.value, false)
  assert.equal(problem.value, '')
  assert.equal(prefs.externalPreviews, false)
  assert.equal(prefs.collapseActivity, false)
})
