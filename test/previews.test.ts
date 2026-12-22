import assert from 'node:assert/strict'
import { test } from 'node:test'
import { MAX_UPLOAD_BYTES, previewLink } from '../contract.ts'
import { MAX_VIDEO_BYTES, pageLink, videoLink } from '../previews.ts'
import { Previews } from '../server/previews.ts'
import { validPreviewImage } from '../server/raster.ts'
import { HttpError } from '../server/validation.ts'
import { fixture, origin } from './fixture.ts'
import { sunset } from './preview-sample.ts'

const external = 'https://pictures.example.org/sunset.png?variant=small'
const local = origin + '/uploads/' + 'A'.repeat(32) + '.webp'
const image = { data: sunset, mime: 'image/png' }
const movie = 'https://media.example.org/clip.webm?size=small'
const webm = {
  data: Buffer.from(
    '1a45dfa39f4286810142f7810142f2810442f381084282847765626d4287810242858102',
    'hex',
  ),
  mime: 'video/webm',
}
const active = () => true

test('preview only direct raster links and local uploads, including common CDN forms', () => {
  assert.equal(previewLink(local, origin), 'upload')
  for (const value of [
    external,
    external + '#photo',
    'http://cdn.example.org/ANIMATION.GIF',
    'https://cdn.example.org/thumbnail.JPEG?size=2',
    'https://cdn.example.org/media/abcd?format=jpg&name=large',
    'https://cdn.example.org/abcd?fm=webp',
  ])
    assert.equal(previewLink(value, origin), 'external', value)
  for (const value of [
    origin + '/api/private.jpg',
    origin + '/uploads/missing.png',
    'https://pictures.example.org/photo.png.html',
    'https://pictures.example.org/profile?next=picture.jpg',
    'https://pictures.example.org/vector.svg',
    'https://localhost/private.png',
    'https://localhost.example.local/object.png',
    'https://127.0.0.1/private.png',
    'http://[::1]/photo.png',
    'https://bob@pictures.example.org/file.png',
    'https://pictures.example.org:9999/file.png',
    'file:///tmp/sunset.png',
    'data:image/svg+xml,picture.png',
    'javascript:alert(1)',
    external + '\r\n',
    external + 'x'.repeat(4096),
  ])
    assert.equal(previewLink(value, origin), undefined)
})

test('only direct video links select the video proxy, separately from images and HTML', () => {
  const base = 'https://media.example.org/clip'
  for (const suffix of ['.mp4', '.M4V', '.mov', '.webm#t=5', '.ogv', '?format=mp4', '?fm=WebM']) {
    const url = base + suffix
    assert.equal(videoLink(url, origin), true, url)
    assert.equal(pageLink(url, origin), false, url)
    assert.equal(previewLink(url, origin), undefined, url)
  }
  for (const suffix of ['.mp4.html', '?next=clip.mp4', '/watch?id=video', '#movie.webm']) {
    assert.equal(videoLink(base + suffix, origin), false)
    assert.equal(pageLink(base + suffix, origin), true)
  }
  for (const url of [
    external,
    base + '.mp4?format=png',
    origin + '/private.mp4',
    'https://name@media.example.org/file.webm',
    'https://media.example.org:8080/file.mp4',
    'http://127.0.0.1/file.mp4',
    'file:///movie.mov',
  ])
    assert.equal(videoLink(url, origin), false, url)
})

test('video responses require the correct container, MIME type and byte limit', async () => {
  const mp4 = Buffer.from('000000186674797069736f6d0000020069736f6d6d703431', 'hex')
  const ogg = Buffer.alloc(28)
  ogg.write('OggS')
  for (const media of [webm, { data: mp4, mime: 'video/mp4' }, { data: ogg, mime: 'video/ogg' }]) {
    const previews = new Previews(origin, async () => media)
    assert.equal(await previews.get(movie, active), media)
    assert.equal(await previews.get(external, active), undefined)
  }
  const oversized = Buffer.alloc(MAX_VIDEO_BYTES + 1)
  webm.data.copy(oversized)
  for (const media of [
    image,
    { data: sunset, mime: webm.mime },
    { data: webm.data, mime: 'video/mp4' },
    { data: webm.data, mime: 'application/octet-stream' },
    { data: mp4.subarray(0, 18), mime: 'video/mp4' },
    { data: webm.data.subarray(0, 18), mime: webm.mime },
    { data: oversized, mime: webm.mime },
  ]) {
    const previews = new Previews(origin, async () => media)
    assert.equal(await previews.get(movie, active), undefined)
  }
})

test('authenticated video bytes cannot be reused as a page thumbnail or accessed after logout', async (t) => {
  const requests: string[] = []
  const app = await fixture({
    fetchPreview: async (url, _signal, _origin, kind = 'image') => {
      requests.push(kind + ' ' + url.href)
      return webm
    },
    fetchPage: async (url) => ({
      url,
      mime: 'text/html',
      data: Buffer.from(`<title>Clip</title><meta property="og:image" content="${movie}">`),
    }),
  })
  t.after(app.stop)
  const cookie = await app.login()
  const body = { url: movie + '#t=5' }
  const page = { url: 'https://media.example.org/watch' }
  assert.equal((await app.http('preview', body)).status, 401)
  assert.equal(
    (await app.http('preview', body, cookie, { Origin: 'https://other.example.org' })).status,
    403,
  )
  assert.equal((await app.http('link-preview', body, cookie)).status, 204)
  assert.equal((await app.http('preview', page, cookie)).status, 204)
  assert.deepEqual(requests, [])
  const response = await app.http('preview', body, cookie)
  assert.equal(response.status, 200)
  assert.equal(response.headers['content-type'], webm.mime)
  assert.equal(response.headers['cache-control'], 'no-store')
  assert.equal(response.headers['x-content-type-options'], 'nosniff')
  assert.match(response.headers['content-security-policy'], /sandbox/)
  assert.deepEqual(response.bytes, webm.data)
  const card = await app.http('link-preview', page, cookie)
  assert.match(card.headers['content-security-policy'], /media-src 'self' blob:;/)
  assert.equal((await app.http('link-thumbnail', page, cookie)).status, 204)
  assert.deepEqual(requests, ['video ' + movie, 'image ' + movie])
  await app.http('logout', {}, cookie)
  assert.equal((await app.http('preview', body, cookie)).status, 401)
})

test('only authenticated same-origin POST requests can retrieve validated external bytes', async (t) => {
  let fetched = 0
  const app = await fixture({
    fetchPreview: async (url) => {
      fetched++
      assert.equal(url.href, external)
      return image
    },
  })
  t.after(app.stop)
  const body = { url: external }
  const cookie = await app.login()
  assert.equal((await app.http('preview', body)).status, 401)
  assert.equal(
    (await app.http('preview', body, cookie, { Origin: 'https://elsewhere.example.org' })).status,
    403,
  )
  assert.equal((await app.http('preview', undefined, cookie)).status, 404)
  for (const url of [
    local,
    origin + '/api/upload',
    'https://pictures.example.org/',
    0,
    undefined,
  ]) {
    const response = await app.http('preview', { url }, cookie)
    assert.equal(response.status, 204)
    assert.equal(response.bytes.length, 0)
  }
  assert.equal(fetched, 0)
  const response = await app.http('preview', body, cookie)
  assert.equal(response.status, 200)
  assert.equal(response.headers['content-type'], 'image/png')
  assert.equal(response.headers['cache-control'], 'no-store')
  assert.equal(response.headers['x-content-type-options'], 'nosniff')
  assert.equal(response.headers['cross-origin-resource-policy'], 'same-origin')
  assert.match(response.headers['content-security-policy'], /sandbox/)
  assert.deepEqual(response.bytes, sunset)
  assert.equal(fetched, 1)
  await app.http('logout', {}, cookie)
  assert.equal((await app.http('preview', body, cookie)).status, 401)
})

test('logout during a preview blocks the pending response', async (t) => {
  const started = Promise.withResolvers<void>()
  const finish = Promise.withResolvers<typeof image>()
  const app = await fixture({
    fetchPreview: async () => {
      started.resolve()
      return finish.promise
    },
  })
  t.after(app.stop)
  const cookie = await app.login()
  const pending = app.http('preview', { url: external }, cookie)
  await started.promise
  await app.http('logout', {}, cookie)
  finish.resolve(image)
  assert.equal((await pending).status, 401)
})

test('remote data needs a matching image container with bounded dimensions and size', async () => {
  const gif = Buffer.from('R0lGODlhAQABAIAAAAAAAP///ywAAAAAAQABAAACAUwAOw==', 'base64')
  assert.ok(validPreviewImage(gif, 'image/gif'))
  assert.equal(validPreviewImage(gif.subarray(0, -1), 'image/gif'), false)
  const oversized = Buffer.from(gif)
  oversized.writeUInt16LE(8193, 6)
  const invalid = [
    { data: oversized, mime: 'image/gif' },
    { data: sunset, mime: 'image/jpeg' },
    { data: Buffer.from('<svg/>'), mime: 'image/svg+xml' },
    { data: Buffer.from('<html>error</html>'), mime: 'image/png' },
    { data: Buffer.alloc(MAX_UPLOAD_BYTES + 1), mime: 'image/png' },
  ]
  for (const result of invalid) {
    const previews = new Previews(origin, async () => result)
    assert.equal(await previews.get(external, active), undefined)
  }
})

test('duplicate fetches share a result, preserve query strings and expire failures earlier', async (t) => {
  t.mock.timers.enable({ apis: ['Date', 'setTimeout'] })
  let calls = 0
  const previews = new Previews(origin, async (url) => {
    calls++
    if (url.searchParams.has('missing')) throw new Error('Upstream failure')
    return image
  })
  const missing = external + '&missing'
  const results = await Promise.all(
    [external, external + '#one', external + '#two'].map((url) => previews.get(url, active)),
  )
  assert.ok(results.every((result) => result === image))
  assert.equal(calls, 1)
  assert.equal(await previews.get(missing, active), undefined)
  assert.equal(await previews.get(missing, active), undefined)
  assert.equal(calls, 2)
  t.mock.timers.tick(31_000)
  await previews.get(missing, active)
  await previews.get(external, active)
  assert.equal(calls, 3)
  t.mock.timers.tick(300_000)
  await previews.get(external, active)
  assert.equal(calls, 4)
})

test('an interrupted preview can be retried without waiting for a negative cache entry', async (t) => {
  let attempts = 0
  const app = await fixture({
    fetchPreview: async () => {
      if (!attempts++) throw new HttpError(503, 'Upstream URL ' + external)
      return image
    },
  })
  t.after(app.stop)
  const cookie = await app.login()
  const get = () => app.http('preview', { url: external }, cookie)
  const response = await get()
  assert.equal(response.status, 503)
  assert.deepEqual(response.json, { error: 'Preview temporarily unavailable.' })
  assert.deepEqual((await get()).bytes, sunset)
})

test('a flood is bounded by concurrency, queue length and a rolling request limit', async (t) => {
  t.mock.timers.enable({ apis: ['Date'] })
  let calls = 0
  const ready = Promise.withResolvers<void>()
  const previews = new Previews(origin, async () => {
    calls++
    await ready.promise
    return image
  })
  const get = (index: number) => previews.get(external + index, active)
  const requests = Array.from({ length: 20 }, (_, i) => get(i))
  assert.equal(calls, 4)
  ready.resolve()
  await Promise.all(
    requests.map((request, i) => (i < 16 ? request : assert.rejects(request, { status: 429 }))),
  )
  assert.equal(calls, 16)
  for (let i = 20; i < 52; i++) assert.equal(await get(i), image)
  await assert.rejects(get(52), { status: 429 })
  assert.equal(await get(0), image)
  assert.equal(calls, 48)
  t.mock.timers.tick(61_000)
  assert.equal(await get(52), image)
})
