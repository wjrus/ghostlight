import assert from 'node:assert/strict'
import { randomBytes } from 'node:crypto'
import { once } from 'node:events'
import { mkdtempSync, rmSync } from 'node:fs'
import { request } from 'node:http'
import type { AddressInfo } from 'node:net'
import { join } from 'node:path'
import { test } from 'node:test'
import type { Session } from '../contract.ts'
import { createStage } from '../demo/gateway.ts'
import { MAX_VIDEO_BYTES, VIDEO_PREFIX_BYTES } from '../previews.ts'
import { hosting } from '../server/hosting.ts'
import { memberPreviews } from '../server/previews.ts'
import { api, origin } from './fixture.ts'
import { sunset } from './preview-sample.ts'

const image = { data: sunset, mime: 'image/png' }
const photo = 'https://media.example.org/photo.png'
const page = { url: 'https://news.example.org/story' }
const movie = { url: 'https://media.example.org/clip.mp4' }
const active = () => true

test('hosted preview caches are isolated, outbound limits are shared and reconnects retain rate limits', async () => {
  let calls = 0
  const ready = Promise.withResolvers<void>()
  const create = memberPreviews(origin, async () => {
    calls++
    await ready.promise
    return image
  })
  const alice = create('Alice')
  const bob = create('Bob')
  const carol = create('Carol')
  const other = create('Other')
  const pending = [alice, bob, carol].flatMap((worker) => [
    worker.get(photo, active),
    worker.get(photo + '?other', active),
    worker.get(photo, active),
  ])
  assert.equal(calls, 6)
  await assert.rejects(other.get(photo, active), { status: 429 })
  ready.resolve()
  await Promise.all(pending)
  assert.equal(await other.get(photo, active), image)
  assert.equal(calls, 7)
  const release = alice.reserve(2 * MAX_VIDEO_BYTES)
  assert.ok(release)
  alice.close()
  await assert.rejects(alice.get(photo, active), { status: 503 })
  const again = create('ALICE')
  assert.throws(() => again.reserve(1), { status: 429 })
  const releaseBob = bob.reserve(2 * MAX_VIDEO_BYTES)
  assert.ok(releaseBob)
  assert.throws(() => carol.reserve(1), { status: 429 })
  release()
  releaseBob()
  again.reserve(1)?.()
  assert.equal(await again.get(photo, active), image)
  assert.equal(calls, 8)
  for (let i = 0; i < 45; i++) await again.get(photo + '?index=' + i, active)
  await assert.rejects(again.get(photo + '?excess', active), { status: 429 })
  assert.equal(await bob.get(photo + '?excess', active), image)
  for (const worker of [again, bob, carol, other]) worker.close()
})

test('closing a hosted workspace aborts its queued and active previews', async () => {
  let count = 0
  const create = memberPreviews(origin, async (_url, signal) => {
    count++
    await once(signal, 'abort')
    return image
  })
  const client = create('Alice')
  const requests = Array.from({ length: 4 }, (_, i) => client.get(photo + '?' + i, active))
  assert.equal(count, 2)
  client.close()
  await Promise.all(requests.map((result) => assert.rejects(result, { status: 503 })))
  assert.equal(count, 2)
})

test('the hosted gateway enforces account, workspace, video session and host preview policy', async (t) => {
  const proxy = '127.0.0.1'
  const headers = { 'X-Real-IP': '192.0.2.12' }
  const directory = mkdtempSync('/tmp/ghostlight-preview-')
  const control = join(directory, 'hosting.sock')
  const prefix = Buffer.alloc(VIDEO_PREFIX_BYTES)
  prefix.writeUInt32BE(24)
  prefix.write('ftyp', 4)
  let media = 0,
    pages = 0
  const gateway = createStage(origin, undefined, proxy, {
    control: directory,
    stageDial: () => async () => {
      throw new Error('No live IRC in this fixture')
    },
    fetchPreview: async (url) => {
      media++
      if (url.href === movie.url)
        return { data: prefix, mime: 'video/mp4', total: prefix.length + 1 }
      return image
    },
    fetchPage: async (url) => {
      pages++
      return {
        data: Buffer.from('<title>Story</title><meta property="og:image" content="' + photo + '">'),
        mime: 'text/html',
        url,
      }
    },
  })
  t.after(async () => {
    await gateway.close()
    rmSync(directory, { recursive: true, force: true })
  })
  await gateway.ready
  gateway.server.listen(0, proxy)
  await once(gateway.server, 'listening')
  const http = api(gateway.server)
  await hosting(control, { enabled: true, signup: true })
  const features = async (previews: boolean) =>
    hosting(control, {
      action: 'features',
      features: { uploads: true, pastes: true, push: true, previews },
    })
  const profile = { name: 'Alice', password: randomBytes(16).toString('hex') }
  async function enter(path: string, body: object) {
    const { cookie, json, status } = await http(path, body, '', headers)
    assert.equal(status, 200)
    const identity = (json as Session).stage?.identity
    assert.ok(identity)
    return { cookie, headers: { ...headers, 'X-Ghostlight-Identity': identity } }
  }
  const guest = await enter('guest', {})
  const alice = await enter('register', profile)
  const phone = await enter('login', profile)
  const bob = await enter('register', { ...profile, name: 'Bob' })
  for (const path of ['preview', 'link-preview', 'link-thumbnail']) {
    assert.equal((await http(path, page, '', headers)).status, 401)
    assert.equal((await http(path, page, guest.cookie, guest.headers)).status, 403)
    assert.equal((await http(path, page, alice.cookie, headers)).status, 401)
    assert.equal((await http(path, page, alice.cookie, bob.headers)).status, 401)
  }
  assert.equal(
    (
      await http('link-preview', page, alice.cookie, {
        ...alice.headers,
        Origin: 'https://other.example.org',
      })
    ).status,
    403,
  )
  assert.equal(media + pages, 0)
  assert.equal((await http('link-preview', page, alice.cookie, alice.headers)).status, 200)
  assert.equal((await http('link-thumbnail', page, bob.cookie, bob.headers)).status, 409)
  assert.deepEqual((await http('link-thumbnail', page, phone.cookie, phone.headers)).bytes, sunset)
  assert.equal(media, 1)
  assert.equal(pages, 1)
  const { json } = await http('preview', movie, alice.cookie + '; unrelated=one', alice.headers)
  const playback = 'preview?video=' + (json as { video: string }).video
  assert.equal((await http(playback, undefined, '', headers)).status, 401)
  assert.equal((await http(playback, undefined, guest.cookie, headers)).status, 403)
  assert.equal((await http(playback, undefined, phone.cookie, headers)).status, 404)
  assert.equal((await http(playback, undefined, bob.cookie, headers)).status, 404)
  const read = () =>
    http(playback, undefined, alice.cookie + '; unrelated=two', { ...headers, Range: 'bytes=4-7' })
  const chunk = await read()
  assert.equal(chunk.status, 206)
  assert.equal(chunk.bytes.toString(), 'ftyp')
  const head = request({
    host: proxy,
    port: (gateway.server.address() as AddressInfo).port,
    path: '/api/' + playback,
    method: 'HEAD',
    headers: { ...headers, Host: new URL(origin).host, Cookie: alice.cookie },
  })
  head.end()
  const [metadata] = await once(head, 'response')
  metadata.resume()
  assert.equal(metadata.statusCode, 200)
  assert.equal(Number(metadata.headers['content-length']), prefix.length + 1)
  await features(false)
  assert.equal((await read()).status, 403)
  for (const path of ['preview', 'link-preview', 'link-thumbnail'])
    assert.equal((await http(path, page, alice.cookie, alice.headers)).status, 403)
  await features(true)
  assert.equal((await read()).status, 404)
  assert.equal((await http('link-thumbnail', page, alice.cookie, alice.headers)).status, 409)
  assert.equal((await http('link-preview', page, alice.cookie, alice.headers)).status, 200)
  assert.equal(pages, 2)
  assert.equal(media, 2)
})
