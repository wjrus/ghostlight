import assert from 'node:assert/strict'
import { test } from 'node:test'
import { MAX_UPLOAD_BYTES, previewLink } from '../contract.ts'
import { Previews } from '../server/previews.ts'
import { validPreviewImage } from '../server/raster.ts'
import { fixture, origin } from './fixture.ts'
import { sunset } from './preview-sample.ts'

const external = 'https://pictures.example.org/sunset.png?variant=small'
const local = origin + '/uploads/' + 'A'.repeat(32) + '.webp'
const image = { data: sunset, mime: 'image/png' }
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
  assert.equal((await Promise.all(requests)).filter(Boolean).length, 16)
  assert.equal(calls, 16)
  for (let i = 20; i < 70; i++) await get(i)
  assert.equal(calls, 48)
  t.mock.timers.tick(61_000)
  assert.equal(await get(70), image)
})
