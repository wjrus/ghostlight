import assert from 'node:assert/strict'
import { setImmediate } from 'node:timers/promises'
import { test } from 'node:test'
import { effectScope, nextTick, shallowRef } from 'vue'
import { usePreferences } from '../src/preferences.ts'

const room = { networkId: 'one', target: '#Radio' }
const networks = ['one', 'two'].map((id) => ({
  id,
  chats: [{ target: '#Radio', kind: 'channel' }],
}))

function preferences(t, values = new Map()) {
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
  for (const [key, value] of Object.entries({ window: new EventTarget(), localStorage: storage })) {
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
  return { requests, active, broadcast, ...scope.run(() => usePreferences(state, active)) }
}

test('legacy opt-outs apply immediately and import only missing choices from visible channels', async (t) => {
  const values = new Map([
    ['epic-images-only:one/#radio', '1'],
    ['epic-images-only:two/#radio', '1'],
    ['epic-images-only:one/#hidden', '1'],
    ['epic-display', JSON.stringify({ imagePreviews: false, seconds: true, monospace: true })],
  ])
  const { broadcast, active, requests, preferences: prefs, imagesOnly } = preferences(t, values)
  const current = broadcast(3, { display: { seconds: false }, imagesOnly: { 'two/#radio': false } })
  assert.equal(prefs.monospace, true)
  assert.equal(prefs.seconds, false)
  assert.equal(prefs.linkPreviews, false)
  assert.equal(imagesOnly.value, true)
  active.value = { ...room, networkId: 'two' }
  assert.equal(imagesOnly.value, false)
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
  assert.ok(values.has('epic-images-only:one/#radio'))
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
    ['epic-images-only:one/#radio', 'epic-images-only:one/#hidden', 'epic-display'],
  )
  assert.deepEqual(JSON.parse(values.get('epic-display')), {
    monospace: true,
    members: true,
    notify: false,
  })
  assert.equal(requests.length, 2)
})

test('image-only exceptions follow just one network and channel, even with disabled browser storage', async (t) => {
  const { broadcast, active, requests, imagesOnly } = preferences(t, null)
  broadcast(0)
  assert.equal(imagesOnly.value, false)
  imagesOnly.value = true
  assert.equal(imagesOnly.value, true)
  assert.deepEqual(requests[0].patch, { channels: [{ ...room, imagesOnly: true }] })
  for (const address of [
    { ...room, networkId: 'two' },
    { ...room, target: '#radio2' },
    { ...room, target: '&radio' },
    { ...room, target: '*' },
    { ...room, target: 'Radio' },
    undefined,
  ]) {
    active.value = address
    assert.equal(imagesOnly.value, false)
  }
  imagesOnly.value = true
  assert.equal(imagesOnly.value, false)
  active.value = { ...room, target: '#RADIO' }
  assert.equal(imagesOnly.value, true)
  // A later explicit choice from another device wins over an out-of-order response.
  const saved = broadcast(1, { imagesOnly: { 'one/#radio': true } })
  broadcast(2, { imagesOnly: { 'one/#radio': false } })
  requests[0].resolve(Response.json(saved))
  await setImmediate()
  assert.equal(imagesOnly.value, false)
  assert.equal(requests.length, 1)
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
