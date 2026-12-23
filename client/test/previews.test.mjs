import assert from 'node:assert/strict'
import { test } from 'node:test'
import { MAX_VIDEO_BYTES, videoTypes } from '../../previews.ts'
import { ApiError, previewImage, previewPage, previewVideo } from '../src/api.ts'
import { textRuns } from '../src/chat.ts'
import { displayPreferences } from '../src/preferences.ts'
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
const movie = 'https://videos.example.org/sunset.webm'

test('video previews share link order and media permissions, including in media-only mode', () => {
  const page = 'https://example.org/article'
  const runs = textRuns([movie + '#t=4', page, movie, upload, external].join(' '))
  const video = { kind: 'video', url: movie, ordinal: 0 }
  const card = { kind: 'page', url: page, ordinal: 1 }
  const local = { kind: 'upload', url: upload, ordinal: 3 }
  assert.deepEqual(previewSources(runs, origin, all), [video, card, local])
  assert.deepEqual(previewSources(runs, origin, images), [
    video,
    local,
    { kind: 'external', url: external, ordinal: 4 },
  ])
  assert.deepEqual(previewSources(runs, origin, { ...all, externalPreviews: false }), [card, local])
  assert.deepEqual(previewSources(runs, origin, { ...all, imagePreviews: false }), [card])
  assert.equal(runs[0].link, movie + '#t=4')
})

test('video previews post only to the proxy and accept bounded video responses', async (t) => {
  const signal = new AbortController().signal
  let reply
  t.mock.method(globalThis, 'fetch', async (path, options) => {
    assert.equal(path, '/api/preview')
    assert.equal(options.method, 'POST')
    assert.equal(options.redirect, 'error')
    assert.equal(options.credentials, 'same-origin')
    assert.deepEqual(JSON.parse(options.body), { url: movie })
    return reply
  })
  for (const type of videoTypes) {
    reply = new Response('sample', { headers: { 'content-type': type } })
    assert.equal((await previewVideo(movie, signal)).type, type)
  }
  const headers = { 'content-type': 'video/webm' }
  for (reply of [
    new Response(null, { status: 204 }),
    new Response(null, { headers }),
    new Response('sample', { headers: { 'content-type': 'image/png' } }),
    new Response('sample', { headers: { 'content-type': 'video/webm;extra' } }),
    new Response('sample', {
      headers: { ...headers, 'content-length': String(MAX_VIDEO_BYTES + 1) },
    }),
    new Response(new Uint8Array(MAX_VIDEO_BYTES + 1), { headers }),
  ])
    assert.equal(await previewVideo(movie, signal), undefined)
})

test('video streams use only an opaque proxy ticket in a same-origin player URL', async (t) => {
  const signal = new AbortController().signal
  const token = 'Aa_1-B9c'.repeat(4)
  let reply
  t.mock.method(globalThis, 'fetch', async (path, options) => {
    assert.equal(path, '/api/preview')
    assert.equal(options.method, 'POST')
    assert.equal(options.credentials, 'same-origin')
    assert.deepEqual(JSON.parse(options.body), { url: movie })
    return reply
  })
  const headers = { 'content-type': 'application/json; charset=utf-8' }
  reply = Response.json({ video: token }, { headers })
  assert.equal(await previewVideo(movie, signal), '/api/preview?video=' + token)
  for (const invalid of [
    null,
    {},
    { video: [token] },
    { video: movie },
    { video: token + '&url=' + movie },
    { video: token, url: movie },
    { video: token.slice(1) },
    { video: token + 'A' },
    { video: '/' + token.slice(1) },
    { video: token.slice(1) + '\n' },
  ]) {
    reply = Response.json(invalid)
    assert.equal(await previewVideo(movie, signal), undefined)
  }
  reply = new Response('{', { headers })
  assert.equal(await previewVideo(movie, signal), undefined)
})

test('member images are local previews, pastes and invalid sharing paths are not', () => {
  const prefix = '/shared/' + 'b'.repeat(32) + '/'
  const image = upload.replace('/uploads/', prefix)
  const runs = textRuns(
    [image, image.replace('.png', '.txt'), image.replace(prefix, '/shared/b/')].join(' '),
  )
  assert.deepEqual(previewSources(runs, origin, { ...images, externalPreviews: false }), [
    { kind: 'upload', url: image, ordinal: 0 },
  ])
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

test('a burst of previews shares four proxy slots and skips canceled cards still waiting', async (t) => {
  const gate = Promise.withResolvers()
  const calls = []
  t.mock.method(globalThis, 'fetch', async (path) => {
    calls.push(path)
    await gate.promise
    return new Response(null, { status: 204 })
  })
  const signal = new AbortController().signal
  const requests = [
    previewImage(external, signal),
    previewImage(cdn, signal, 'link-thumbnail'),
    previewPage('https://news.example.org/', signal),
    previewVideo(movie, signal),
  ]
  const canceled = new AbortController()
  const skipped = previewImage(cdn, canceled.signal)
  const last = previewPage('https://news.example.org/story', signal)
  canceled.abort()
  await assert.rejects(skipped, { name: 'AbortError' })
  assert.deepEqual(calls, [
    '/api/preview',
    '/api/link-thumbnail',
    '/api/link-preview',
    '/api/preview',
  ])
  gate.resolve()
  await Promise.all([...requests, last])
  assert.equal(calls.length, 5)
  assert.equal(calls.at(-1), '/api/link-preview')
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
      assert.equal(key, 'ghostlight-collapsed-previews')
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
  browser.addEventListener('ghostlight:expired', () => expired++)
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
    assert.rejects(previewVideo(movie, signal), denied),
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
