import assert from 'node:assert/strict'
import { test } from 'node:test'
import { previewImage } from '../src/api.ts'
import { textRuns } from '../src/chat.ts'
import { previewSources } from '../src/previews.ts'

const origin = 'https://irc.example.org'
const upload = origin + '/uploads/' + 'Aa_1-B9c'.repeat(4) + '.png'
const external = 'https://images.example.org/photo.jpeg?size=medium'
const cdn = 'https://cdn.example.org/resize?fm=webp'

test('image previews use canonical IRC links and preserve the displayed caption and anchors', () => {
  const text = 'look (' + external + ') ' + upload + ' ' + cdn
  const runs = textRuns(text.replace('images.', 'ima\x02ges.\x02'))
  assert.deepEqual(previewSources(runs, origin, true), [
    { kind: 'external', url: external },
    { kind: 'upload', url: upload },
    { kind: 'external', url: cdn },
  ])
  assert.deepEqual(previewSources(runs, origin, false), [{ kind: 'upload', url: upload }])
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
    previewSources(runs, origin, true).map((item) => item.url),
    urls.slice(0, 3),
  )
  assert.equal(runs.filter((run) => run.link).length, 6)
})

test('ordinary links, unsafe schemes, credentials and non-upload application URLs do not load', () => {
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
  assert.deepEqual(previewSources(runs, origin, true), [])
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
