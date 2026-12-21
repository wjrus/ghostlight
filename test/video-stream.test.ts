import assert from 'node:assert/strict'
import { once } from 'node:events'
import type { AddressInfo } from 'node:net'
import { test, type TestContext } from 'node:test'
import { VIDEO_CHUNK_BYTES, VIDEO_PREFIX_BYTES } from '../previews.ts'
import { createFrontend } from '../server/frontend.ts'
import { HttpError } from '../server/validation.ts'
import { api, fixture, origin } from './fixture.ts'

const movie = 'https://media.example.org/movie.mp4?variant=large'
const total = 50 * 1024 * 1024 + 17
const header = Buffer.from('000000186674797069736f6d0000020069736f6d6d703431', 'hex')

// Generate a seekable fixture without allocating or downloading the entire file.
function bytes(start: number, end: number) {
  const data = Buffer.alloc(end - start + 1)
  for (let i = 0; i < data.length; i++) data[i] = (start + i) % 251
  if (start < header.length) header.copy(data, 0, start)
  return data
}

async function stream(t: TestContext, suffixOnly = false) {
  const reads: { start: number; end: number; suffixTotal?: number }[] = []
  const source = { etag: '"initial"' }
  const app = await fixture()
  const { port } = app.server.address() as AddressInfo
  const frontend = createFrontend(
    {
      origin,
      fetchPreview: async (url, _signal, site, kind, range) => {
        assert.equal(url.href, movie)
        assert.equal(site, origin)
        assert.equal(kind, 'video')
        assert.ok(range)
        reads.push(range)
        const { start, end } = range
        assert.ok(start >= 0 && start <= end && end - start < VIDEO_CHUNK_BYTES)
        if (suffixOnly && start && range.suffixTotal !== total)
          throw new HttpError(416, 'Range unavailable.')
        return {
          mime: 'video/mp4',
          data: bytes(start, Math.min(end, total - 1)),
          total,
          etag: source.etag,
        }
      },
    },
    new URL('http://127.0.0.1:' + port),
  )
  frontend.server.listen(0, '127.0.0.1')
  await once(frontend.server, 'listening')
  t.after(async () => {
    await frontend.close()
    await app.stop()
  })
  const http = api(frontend.server)
  const cookie = await app.login()
  const response = await http('preview', { url: movie + '#t=2' }, cookie)
  assert.equal(response.status, 200)
  assert.equal(response.headers['cache-control'], 'no-store')
  assert.deepEqual(reads, [{ start: 0, end: VIDEO_PREFIX_BYTES - 1 }])
  const { video } = response.json as { video: string }
  assert.match(video, /^[a-zA-Z0-9_-]{32}$/)
  assert.deepEqual(response.json, { video })
  return { app, http, cookie, path: 'preview?video=' + video, reads, source }
}

test('large video previews serve bounded byte ranges and allow seeking without a full download', async (t) => {
  const { http, cookie, path, reads } = await stream(t)
  for (const [start, end] of [
    [0, 1],
    [VIDEO_PREFIX_BYTES - 2, VIDEO_PREFIX_BYTES + 3],
    [total - 17, total - 1],
  ]) {
    const Range = 'bytes=' + start + '-' + (end === total - 1 ? '' : end)
    const { status, headers, bytes: data } = await http(path, undefined, cookie, { Range })
    assert.equal(status, 206)
    assert.equal(headers['content-range'], `bytes ${start}-${end}/${total}`)
    assert.equal(headers['content-length'], String(end - start + 1))
    assert.equal(headers['accept-ranges'], 'bytes')
    assert.equal(headers['content-type'], 'video/mp4')
    assert.equal(headers['cache-control'], 'no-store')
    assert.equal(headers['x-content-type-options'], 'nosniff')
    assert.equal(headers['cross-origin-resource-policy'], 'same-origin')
    assert.match(headers['content-security-policy'], /sandbox/)
    assert.deepEqual(data, bytes(start, end))
  }
  assert.ok(reads.some(({ start, end }) => start > total / 2 && end >= total - 1))
  assert.ok(reads.reduce((sum, { start, end }) => sum + end - start + 1, 0) < total)
})

test('a failed seek switches to verified suffix reads and rejects changed video bytes', async (t) => {
  const { http, cookie, path, reads, source } = await stream(t, true)
  const start = total - VIDEO_CHUNK_BYTES - 12
  const result = await http(path, undefined, cookie, { Range: 'bytes=' + start + '-' })
  assert.equal(result.status, 206)
  assert.deepEqual(result.bytes, bytes(start, total - 1))
  assert.deepEqual(reads.slice(1), [
    { start, end: total - 13 },
    { start, end: total - 13, suffixTotal: total },
    { start: total - 12, end: total - 1, suffixTotal: total },
  ])
  const last = await http(path, undefined, cookie, { Range: 'bytes=-20' })
  assert.deepEqual(last.bytes, bytes(total - 20, total - 1))
  source.etag = '"changed"'
  assert.equal((await http(path, undefined, cookie, { Range: 'bytes=-20' })).status, 502)
  assert.equal((await http(path, undefined, cookie, { Range: 'bytes=0-1' })).status, 404)
  const retry = await http('preview', { url: movie }, cookie)
  assert.equal(retry.status, 200)
  assert.deepEqual(reads.at(-1), { start: 0, end: VIDEO_PREFIX_BYTES - 1 })
})

test('playback requires the initiating session, an opaque ticket and a valid single range', async (t) => {
  const { app, http, cookie, path, reads } = await stream(t)
  const other = await app.http('login', { password: app.password })
  assert.equal(other.status, 200)
  const seek = { Range: 'bytes=20000000-20000100' }
  assert.equal((await http(path, undefined, '', seek)).status, 401)
  assert.equal((await http(path, undefined, other.cookie, seek)).status, 404)
  assert.equal(
    (await http(path, undefined, cookie, { ...seek, 'Sec-Fetch-Site': 'cross-site' })).status,
    403,
  )
  for (const value of ['a'.repeat(32), encodeURIComponent(movie)]) {
    assert.equal((await http('preview?video=' + value, undefined, cookie, seek)).status, 404)
  }
  for (const Range of ['bytes=4-1', 'bytes=0-1,5-8', 'bytes=' + total + '-', 'bytes=-0']) {
    const result = await http(path, undefined, cookie, { Range })
    assert.equal(result.status, 416)
    assert.equal(result.headers['content-range'], 'bytes */' + total)
  }
  assert.equal((await app.http('logout', {}, cookie)).status, 200)
  assert.equal((await http(path, undefined, cookie, seek)).status, 401)
  assert.equal(reads.length, 1)
})
