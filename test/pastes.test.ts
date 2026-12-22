import assert from 'node:assert/strict'
import {
  existsSync,
  linkSync,
  mkdtempSync,
  readdirSync,
  rmSync,
  statSync,
  symlinkSync,
  truncateSync,
  utimesSync,
  writeFileSync,
} from 'node:fs'
import type { AddressInfo } from 'node:net'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { once } from 'node:events'
import { request, type IncomingMessage } from 'node:http'
import { buffer } from 'node:stream/consumers'
import { test, type TestContext } from 'node:test'
import { MAX_PASTE_BYTES, pasteName, type UploadInfo } from '../contract.ts'
import { parsePage } from '../server/link-card.ts'
import { Pastes } from '../server/pastes.ts'
import { Uploads } from '../server/uploads.ts'
import { HttpError } from '../server/validation.ts'
import { fixture, origin } from './fixture.ts'

const text = Buffer.from('Unicode ☕\n\t<script>untrusted()</script>\r\n/quit\n')
const active = () => true
const status = (code: number) => (reason: unknown) =>
  reason instanceof HttpError && reason.status === code

function temporary(t: TestContext) {
  const directory = mkdtempSync(join(tmpdir(), 'ghostlight-paste-'))
  t.after(() => rmSync(directory, { recursive: true, force: true }))
  return { directory, pastes: new Pastes(directory) }
}

test('a paste is owner-managed, shared as inert UTF-8 text and removed immediately on expiry', async (t) => {
  const { directory, pastes } = temporary(t)
  const { server, http, login, stop } = await fixture({
    pastes,
    uploads: new Uploads(join(directory, 'images')),
  })
  t.after(stop)
  const headers = { 'Content-Type': 'text/plain; charset=utf-8', 'X-Ghostlight-Lifetime': '24' }
  const crossSite = { Origin: 'https://other.example.org' }
  const cookie = await login()
  const publish = (extra: Record<string, string>) =>
    http('paste', text, cookie, { ...headers, ...extra })
  assert.equal((await http('paste', text, '', headers)).status, 401)
  assert.equal((await publish(crossSite)).status, 403)
  assert.equal((await publish({ 'Sec-Fetch-Site': 'cross-site' })).status, 403)
  assert.equal((await publish({ 'Content-Type': 'text/html' })).status, 415)
  assert.equal((await publish({ 'Content-Type': 'text/plain; charset=utf-16' })).status, 415)
  assert.equal((await publish({ 'Content-Encoding': 'gzip' })).status, 415)
  assert.equal((await http('paste', text, cookie, { 'Content-Type': 'text/plain' })).status, 400)
  for (const lifetime of ['0', '48', '0x18', '2e1', '3600'])
    assert.equal((await publish({ 'X-Ghostlight-Lifetime': lifetime })).status, 400)
  assert.equal(
    (await publish({ 'Content-Length': String(MAX_PASTE_BYTES + 1), Connection: 'close' })).status,
    413,
  )
  assert.deepEqual(readdirSync(directory), [])
  const response = await publish({})
  assert.equal(response.status, 200)
  const url = new URL((response.json as { url: string }).url)
  const name = url.pathname.slice('/uploads/'.length)
  assert.match(name, pasteName)
  assert.equal(url.href, origin + '/uploads/' + name)
  assert.equal(statSync(join(directory, name + '.1d')).mode & 0o777, 0o600)
  const read = async (method = 'GET', path = url.pathname, accept = '*/*') => {
    const req = request({
      host: '127.0.0.1',
      port: (server.address() as AddressInfo).port,
      path,
      method,
      headers: { Accept: accept, Host: url.host, 'Sec-Fetch-Site': 'cross-site' },
    })
    req.end()
    const [reply] = (await once(req, 'response')) as [IncomingMessage]
    return { headers: reply.headers, status: reply.statusCode, bytes: await buffer(reply) }
  }
  for (const method of ['GET', 'HEAD']) {
    const reply = await read(method)
    assert.equal(reply.status, 200)
    assert.equal(reply.headers['content-type'], 'text/plain; charset=utf-8')
    assert.equal(reply.headers['content-disposition'], 'inline')
    assert.equal(reply.headers['content-length'], String(text.length))
    assert.equal(reply.headers['x-content-type-options'], 'nosniff')
    assert.equal(reply.headers['cross-origin-resource-policy'], 'same-origin')
    assert.equal(reply.headers['cache-control'], 'no-store')
    assert.equal(reply.headers['referrer-policy'], 'no-referrer')
    assert.match(
      String(reply.headers['content-security-policy']),
      /default-src 'none'; frame-ancestors 'none'; sandbox/,
    )
    assert.match(String(reply.headers['x-robots-tag']), /noindex/)
    assert.deepEqual(reply.bytes, method === 'GET' ? text : Buffer.alloc(0))
  }
  const pagePath = '/uploads/p/' + name.slice(0, -4)
  const view = await read('GET', pagePath)
  assert.equal(view.status, 200)
  assert.equal(view.headers['content-type'], 'text/html; charset=utf-8')
  assert.equal(view.headers['cache-control'], 'no-store')
  assert.match(
    String(view.headers['content-security-policy']),
    /default-src 'none'; frame-ancestors 'none'; sandbox; base-uri 'none'; style-src 'sha256-/,
  )
  assert.match(String(view.headers['x-robots-tag']), /noindex/)
  assert.equal(view.headers['referrer-policy'], 'no-referrer')
  const html = view.bytes.toString()
  assert.ok(html.includes('&lt;script&gt;untrusted()&lt;/script&gt;'))
  assert.ok(!html.includes('<script>'))
  assert.ok(!html.split('</head>')[0].includes('untrusted'))
  const preview = await parsePage(
    { url: new URL(pagePath, origin), data: view.bytes, mime: 'text/html' },
    'https://bot.example.org',
  )
  assert.equal(preview?.card.title, 'Ghostlight paste · 3 lines')
  assert.ok(preview.card.description.includes(text.length + ' bytes · Expires '))
  assert.ok(!JSON.stringify(preview).includes('untrusted'))
  const head = await read('HEAD', pagePath)
  assert.equal(head.headers['content-length'], String(view.bytes.length))
  assert.equal(head.bytes.length, 0)
  const legacy = await read('GET', url.pathname, 'text/html, */*')
  assert.equal(legacy.headers.vary, 'Accept')
  assert.deepEqual(legacy.bytes, view.bytes)
  for (const accept of ['text/plain', 'text/html;q=0', 'text/html;q=0.3, text/plain'])
    assert.deepEqual((await read('GET', url.pathname, accept)).bytes, text)
  assert.deepEqual((await read('GET', url.pathname + '?raw=1', 'text/html')).bytes, text)
  assert.equal((await read('GET', pagePath + '.txt')).status, 404)
  assert.equal((await read('GET', url.pathname + '.1d')).status, 404)
  assert.equal((await http('pastes')).status, 401)
  assert.equal((await http('pastes', undefined, cookie, crossSite)).status, 403)
  const listed = await http('pastes', undefined, cookie)
  assert.equal(listed.status, 200)
  assert.equal(listed.headers['cache-control'], 'no-store')
  assert.deepEqual(listed.json, { pastes: await pastes.list() })
  const [entry] = (listed.json as { pastes: UploadInfo[] }).pastes
  assert.deepEqual(Object.keys(entry).sort(), ['expiresAt', 'name', 'size', 'uploadedAt'])
  assert.equal(entry.name, name)
  assert.equal(entry.size, text.length)
  assert.equal(entry.expiresAt - entry.uploadedAt, 24 * 3600_000)
  assert.deepEqual((await http('uploads', undefined, cookie)).json, { uploads: [] })
  assert.equal((await http('expire-upload', { name }, cookie)).status, 404)
  assert.equal((await http('expire-paste', { name })).status, 401)
  assert.equal((await http('expire-paste', { name }, cookie, crossSite)).status, 403)
  assert.equal((await http('expire-paste', { name: '../' + name }, cookie)).status, 404)
  assert.equal((await read()).status, 200)
  assert.equal((await http('expire-paste', { name }, cookie)).status, 200)
  assert.ok(!existsSync(join(directory, name + '.1d')))
  assert.equal((await read()).status, 404)
  assert.equal((await read('GET', pagePath)).status, 404)
  assert.equal((await read('HEAD', pagePath)).status, 404)
  assert.equal((await http('expire-paste', { name }, cookie)).status, 404)
  assert.deepEqual((await http('pastes', undefined, cookie)).json, { pastes: [] })
})

test('text uploads reject invalid UTF-8, binary data, hidden controls and revoked sessions', async (t) => {
  const { directory, pastes } = temporary(t)
  for (const data of [
    Buffer.from([0xf0, 0x80]),
    Buffer.from('text\0data'),
    Buffer.from('a\x1b[mb'),
    Buffer.from('abc\u202Edef'),
  ])
    await assert.rejects(pastes.save(data, 1, active), status(415))
  await assert.rejects(pastes.save(Buffer.from(' \r\n\t'), 1, active), status(400))
  await assert.rejects(pastes.save(Buffer.alloc(MAX_PASTE_BYTES + 1, 97), 1, active), status(413))
  await assert.rejects(
    pastes.save(text, 1, () => false),
    status(401),
  )
  assert.deepEqual(readdirSync(directory), [])
  const name = await pastes.save(Buffer.alloc(MAX_PASTE_BYTES, 97), 1, active)
  await assert.rejects(
    pastes.expire(name, () => false),
    status(401),
  )
  assert.equal((await pastes.list())[0].size, MAX_PASTE_BYTES)
})

test('paste lifetimes survive restart, untrusted links stay unreadable and pruning is selective', async (t) => {
  const { directory, pastes } = temporary(t)
  for (const hours of [1, 24, 168, 720]) {
    const name = await pastes.save(text, hours, active)
    const restored = new Pastes(directory)
    const [info] = await restored.list()
    assert.equal(info.name, name)
    assert.equal(info.expiresAt - info.uploadedAt, hours * 3600_000)
    const file = await restored.open(name)
    assert.deepEqual(await buffer(file.file.createReadStream()), text)
    const expired = new Date(Date.now() - hours * 3600_000 - 1000)
    utimesSync(join(directory, file.filename), expired, expired)
    await assert.rejects(restored.open(name), status(404))
    assert.deepEqual(await restored.list(), [])
    await restored.prune()
    assert.deepEqual(readdirSync(directory), [])
  }
  const name = 'a'.repeat(32) + '.txt'
  const outside = join(directory, 'other')
  writeFileSync(outside, 'keep')
  const target = join(directory, name)
  for (const makeLink of [symlinkSync, linkSync]) {
    makeLink(outside, target)
    await assert.rejects(pastes.open(name), status(404))
    await assert.rejects(pastes.expire(name, active), status(404))
    assert.deepEqual(await pastes.list(), [])
    rmSync(target)
  }
  writeFileSync(join(directory, '.' + name), 'partial')
  await pastes.prune()
  assert.deepEqual(readdirSync(directory), ['other'])
})

test('paste count and byte limits include concurrent requests and recover after cleanup', async (t) => {
  const { directory, pastes } = temporary(t)
  const path = (i: number) => join(directory, String(i).padStart(32, '0') + '.txt')
  for (let i = 0; i < 128; i++) {
    writeFileSync(path(i), 'item')
    truncateSync(path(i), MAX_PASTE_BYTES)
  }
  await assert.rejects(pastes.save(text, 1, active), status(507))
  for (let i = 0; i < 255; i++) writeFileSync(path(i), 'item')
  await Promise.all([
    pastes.save(text, 1, active),
    assert.rejects(pastes.save(text, 24, active), status(507)),
  ])
  utimesSync(path(0), new Date(), new Date(0))
  await pastes.save(text, 1, active)
  assert.equal((await pastes.list()).length, 256)
})
