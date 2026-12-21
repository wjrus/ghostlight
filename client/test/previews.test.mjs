import assert from 'node:assert/strict'
import { test } from 'node:test'
import { effectScope, ref } from 'vue'
import { ApiError, previewImage, previewPage } from '../src/api.ts'
import { textRuns } from '../src/chat.ts'
import { displayPreferences, useImagesOnly } from '../src/preferences.ts'
import { previewHistory, previewSources } from '../src/previews.ts'

const images = {
  imagePreviews: true,
  externalPreviews: true,
  linkPreviews: false,
  previewsCollapsed: false,
}
const all = { ...images, linkPreviews: true }
const origin = 'https://irc.example.org'
const upload = origin + '/uploads/' + 'Aa_1-B9c'.repeat(4) + '.png'
const external = 'https://images.example.org/photo.jpeg?size=medium'
const cdn = 'https://cdn.example.org/resize?fm=webp'

test('image-only exceptions follow one channel on one network, including across tabs', (t) => {
  const values = new Map()
  const browser = new EventTarget()
  const scope = effectScope()
  t.after(() => scope.stop())
  const storage = {
    getItem: (key) => values.get(key) ?? null,
    setItem: (key, value) => values.set(key, value),
    removeItem: (key) => values.delete(key),
  }
  for (const [key, value] of Object.entries({ window: browser, localStorage: storage })) {
    const previous = Object.getOwnPropertyDescriptor(globalThis, key)
    Object.defineProperty(globalThis, key, { configurable: true, value })
    t.after(() => {
      if (previous) Object.defineProperty(globalThis, key, previous)
      else delete globalThis[key]
    })
  }
  const room = { networkId: 'one', target: '#radio' }
  const active = ref(room)
  const only = scope.run(() => useImagesOnly(active))
  assert.equal(only.value, false)
  only.value = true
  assert.equal(scope.run(() => useImagesOnly(ref(room))).value, true)
  for (const address of [
    { ...room, networkId: 'two' },
    { ...room, target: '#radio2' },
    { ...room, target: '&radio' },
    { ...room, target: '*' },
    { ...room, target: 'Radio' },
    undefined,
  ]) {
    active.value = address
    assert.equal(only.value, false)
  }
  only.value = true
  assert.equal(only.value, false)
  active.value = { ...room, target: '#RADIO' }
  assert.equal(only.value, true)
  const key = values.keys().next().value
  storage.removeItem(key)
  browser.dispatchEvent(Object.assign(new Event('storage'), { key }))
  assert.equal(only.value, false)
  only.value = true
  only.value = false
  assert.equal(values.size, 0)

  // A blocked storage API still allows independent in-memory settings.
  Object.defineProperty(globalThis, 'localStorage', {
    configurable: true,
    get() {
      throw new Error('Storage disabled')
    },
  })
  only.value = true
  active.value = { ...room, target: '#music' }
  assert.equal(only.value, false)
  active.value = room
  assert.equal(only.value, true)
})

test('image previews use canonical IRC links and preserve the displayed caption and anchors', () => {
  const text = 'look (' + external + ') ' + upload + ' ' + cdn
  const runs = textRuns(text.replace('images.', 'ima\x02ges.\x02'))
  assert.deepEqual(previewSources(runs, origin, images), [
    { kind: 'external', url: external, ordinal: 0 },
    { kind: 'upload', url: upload, ordinal: 1 },
    { kind: 'external', url: cdn, ordinal: 2 },
  ])
  assert.deepEqual(previewSources(runs, origin, { ...images, externalPreviews: false }), [
    { kind: 'upload', url: upload, ordinal: 1 },
  ])
  assert.deepEqual(
    runs.flatMap((run) => run.link || []),
    [external, upload, cdn],
  )
  assert.equal(
    runs
      .flatMap((run) => run.fragments)
      .map((part) => part.text)
      .join(''),
    text,
  )
})

test('bound previews to three distinct images, even with repeated links or URL fragments', () => {
  const urls = [external, upload, cdn, 'https://images.example.org/extra.gif']
  const runs = textRuns([external + '#top', external + '#2', ...urls].join(' '))
  assert.deepEqual(
    previewSources(runs, origin, images).map((item) => item.url),
    urls.slice(0, 3),
  )
  assert.equal(runs.filter((run) => run.link).length, 6)
})

test('image-only mode ignores pages, unsafe schemes, credentials and non-upload application URLs', () => {
  const runs = textRuns(
    [
      'https://example.org/readme',
      'https://example.org/logo.svg',
      'http://127.0.0.1/image.gif',
      'https://example.local/image.png',
      'https://name@example.org/pixel.gif',
      'data:image/png,xyz',
      origin + '/api/upload/example.jpg',
      origin + '/uploads/short.webp',
    ].join(' '),
  )
  assert.deepEqual(previewSources(runs, origin, images), [])
})

test('external previews post JSON only to the local proxy and accept raster responses only', async (t) => {
  let response
  const controller = new AbortController()
  let mergedSignal
  t.mock.method(globalThis, 'fetch', async (url, init) => {
    assert.equal(url, '/api/preview')
    assert.equal(init.method, 'POST')
    assert.equal(init.credentials, 'same-origin')
    assert.equal(init.redirect, 'error')
    assert.equal(init.headers['Content-Type'], 'application/json')
    assert.deepEqual(JSON.parse(init.body), { url: external })
    mergedSignal = init.signal
    return response
  })
  for (const type of ['image/png', 'image/jpeg', 'image/gif', 'image/webp']) {
    response = new Response('sample', { headers: { 'Content-Type': type } })
    const blob = await previewImage(external, controller.signal)
    assert.equal(blob.type, type)
  }
  for (response of [
    new Response(null, { status: 204 }),
    new Response('sample', { headers: { 'Content-Type': 'image/svg+xml' } }),
    new Response('<html/>', { headers: { 'Content-Type': 'text/html' } }),
    new Response('', { headers: { 'Content-Type': 'image/png' } }),
  ])
    assert.equal(await previewImage(external, controller.signal), undefined)
  controller.abort()
  assert.equal(mergedSignal.aborted, true)
})

test('ordinary cards and images share three slots and keep original ordinals across preferences', () => {
  const first = 'https://news.example.org/today'
  const second = 'https://news.example.org/tomorrow'
  const runs = textRuns([first + '#sunset', external, first, upload, second].join(' '))
  const page = { kind: 'page', url: first + '#sunset', ordinal: 0 }
  const tomorrow = { kind: 'page', url: second, ordinal: 4 }
  const local = { kind: 'upload', url: upload, ordinal: 3 }
  assert.deepEqual(previewSources(runs, origin, all), [
    page,
    { kind: 'external', url: external, ordinal: 1 },
    local,
  ])
  assert.deepEqual(previewSources(runs, origin, { ...all, externalPreviews: false }), [
    page,
    local,
    tomorrow,
  ])
  assert.deepEqual(previewSources(runs, origin, { ...all, imagePreviews: false }), [page, tomorrow])
  assert.deepEqual(previewSources(runs, origin, { ...images, imagePreviews: false }), [])
})

test('card requests post the same page URL to the local proxy and display only text fields', async (t) => {
  const url = 'https://news.example.org/story'
  const controller = new AbortController()
  let reply
  const paths = []
  t.mock.method(globalThis, 'fetch', async (path, init) => {
    paths.push(path)
    assert.equal(init.method, 'POST')
    assert.equal(init.redirect, 'error')
    assert.equal(init.credentials, 'same-origin')
    assert.deepEqual(JSON.parse(init.body), { url })
    return reply
  })
  reply = Response.json({
    title: 'Evening & light',
    description: '  Outside\u202e today ',
    thumbnail: true,
    host: 'misleading.example.org',
  })
  const card = await previewPage(url, controller.signal)
  assert.deepEqual(card, {
    title: 'Evening & light',
    description: 'Outside  today',
    thumbnail: true,
  })
  reply = new Response('sample', { headers: { 'Content-Type': 'image/jpeg' } })
  assert.equal((await previewImage(url, controller.signal, 'link-thumbnail')).type, 'image/jpeg')
  assert.deepEqual(paths, ['/api/link-preview', '/api/link-thumbnail'])
  for (reply of [
    new Response(null, { status: 204 }),
    Response.json(null),
    Response.json({ title: [], description: 'x', thumbnail: true }),
    Response.json({ title: '', description: ' ', thumbnail: true }),
    Response.json({ title: 'Click', description: 'Me', thumbnail: 'https://example.org/surprise' }),
  ]) {
    assert.equal(await previewPage(url, controller.signal), undefined)
  }
})

test('collapsed previews retain bounded message numbers and ordinals only', () => {
  let raw = JSON.stringify(['25.1', external, '42.2', { data: external }, 0])
  const store = () => ({
    getItem: () => raw,
    setItem: (key, value) => {
      assert.equal(key, 'epic-collapsed-previews')
      raw = value
    },
  })
  const state = previewHistory(store)
  assert.ok(state.has('25.1'))
  assert.equal(state.has(external), false)
  state.set('42.2', false)
  state.set(external, true)
  state.set('25.0', true)
  assert.deepEqual(JSON.parse(raw), ['25.1', '25.0'])
  assert.ok(previewHistory(store).has('25.0'))
  for (let i = 100; i < 500; i++) state.set(i + '.0', true)
  assert.equal(JSON.parse(raw).length, 256)
  assert.equal(state.has('25.1'), false)
  assert.equal(state.has('499.0'), true)
  raw = 'not-json'
  assert.equal(previewHistory(store).has('499.0'), false)
  const fallback = previewHistory(() => {
    throw new Error('No storage')
  })
  fallback.set('1.0', true)
  assert.ok(fallback.has('1.0'))
})

test('legacy opt-outs keep external requests disabled until link previews are explicitly selected', () => {
  assert.equal(displayPreferences(null).linkPreviews, true)
  assert.equal(
    displayPreferences({ imagePreviews: true, externalPreviews: true }).linkPreviews,
    true,
  )
  const runs = textRuns(external + ' https://example.org/readme')
  for (const saved of [{ imagePreviews: false }, { externalPreviews: false }]) {
    const prefs = displayPreferences(saved)
    assert.equal(prefs.linkPreviews, false)
    assert.deepEqual(previewSources(runs, origin, prefs), [])
    const optedIn = displayPreferences({ ...prefs, linkPreviews: true })
    assert.deepEqual(
      previewSources(runs, origin, optedIn).map((item) => item.kind),
      ['page'],
    )
  }
})

test('a preview 401 is rejected without signing out a rotated or uncertain session', async (t) => {
  const browser = new EventTarget()
  const previous = Object.getOwnPropertyDescriptor(globalThis, 'window')
  Object.defineProperty(globalThis, 'window', { value: browser, configurable: true })
  t.after(() => {
    if (previous) Object.defineProperty(globalThis, 'window', previous)
    else delete globalThis.window
  })
  let expired = 0
  browser.addEventListener('epic:expired', () => expired++)
  let checks = 0
  let authenticated = true
  t.mock.method(globalThis, 'fetch', async (path) => {
    if (path === '/api/session') {
      checks++
      if (authenticated === undefined) throw new TypeError('Offline')
      return Response.json({ authenticated, needsSetup: false })
    }
    return Response.json({ title: 'Rejected', description: '', thumbnail: false }, { status: 401 })
  })
  const signal = new AbortController().signal
  const denied = (error) => error instanceof ApiError && error.status === 401
  await Promise.all([
    assert.rejects(previewPage(external, signal), denied),
    assert.rejects(previewImage(external, signal), denied),
    assert.rejects(previewImage(external, signal, 'link-thumbnail'), denied),
  ])
  assert.equal(checks, 1)
  assert.equal(expired, 0)
  authenticated = undefined
  await assert.rejects(previewPage(external, signal), denied)
  assert.equal(expired, 0)
  authenticated = false
  await assert.rejects(previewPage(external, signal), denied)
  assert.equal(checks, 3)
  assert.equal(expired, 1)
})
