import assert from 'node:assert/strict'
import { once } from 'node:events'
import { mkdtempSync, readdirSync, rmSync } from 'node:fs'
import type { FileHandle } from 'node:fs/promises'
import { request, type IncomingMessage } from 'node:http'
import type { AddressInfo } from 'node:net'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { createInterface } from 'node:readline'
import { buffer } from 'node:stream/consumers'
import { test } from 'node:test'
import { legacyNamespace } from '../compat.ts'
import { MAX_UPLOAD_BYTES, type State } from '../contract.ts'
import { publicOrigin } from '../server/origin.ts'
import { Uploads } from '../server/uploads.ts'
import { fixture, network, origin } from './fixture.ts'

const emptyState: State = {
  networks: [],
  scripts: [],
  themeRevision: 0,
  preferences: { revision: 0, display: {}, imagesOnly: {}, order: [] },
}
const webp = Buffer.from('UklGRhoAAABXRUJQVlA4TA0AAAAvAAAAEAcQERGIiP4HAA==', 'base64')

test('image publication requires an owner session, same origin, raw image type and a bounded body', async (t) => {
  const directory = mkdtempSync(join(tmpdir(), 'ghostlight-upload-'))
  t.after(() => rmSync(directory, { recursive: true, force: true }))
  const app = await fixture({ uploads: new Uploads(directory) })
  t.after(app.stop)
  const cookie = await app.login()
  const type = { 'Content-Type': 'image/webp' }
  const upload = (extra: Record<string, string>) =>
    app.http('upload', webp, cookie, { ...type, ...extra })
  assert.equal((await app.http('upload', webp, '', type)).status, 401)
  assert.equal((await upload({ Origin: 'https://other.example.org' })).status, 403)
  assert.equal((await upload({ 'Sec-Fetch-Site': 'cross-site' })).status, 403)
  assert.equal((await upload({ 'Content-Type': 'image/png' })).status, 415)
  assert.equal((await upload({ 'Content-Encoding': 'gzip' })).status, 415)
  // Close this connection because we intentionally omit the advertised body.
  const oversized = await upload({
    'Content-Length': String(MAX_UPLOAD_BYTES + 1),
    Connection: 'close',
  })
  assert.equal(oversized.status, 413)
  assert.deepEqual(readdirSync(directory), [])
  const response = await upload({})
  assert.equal(response.status, 200)
  const files = readdirSync(directory)
  assert.equal(files.length, 1)
  assert.deepEqual(response.json, { url: origin + '/uploads/' + files[0] })
  const oldUpload = await upload({ [`x-${legacyNamespace}-lifetime`]: '1' })
  assert.equal(oldUpload.status, 200)
  assert.ok(readdirSync(directory).some((name) => name.endsWith('.1h')))
  await app.http('logout', {}, cookie)
  assert.equal((await upload({})).status, 401)
})

test('cancelling a download during open releases the descriptor without starting a stream', async (t) => {
  const directory = mkdtempSync(join(tmpdir(), 'ghostlight-cancel-'))
  t.after(() => rmSync(directory, { recursive: true, force: true }))
  const uploads = new Uploads(directory)
  const name = await uploads.save(webp, 'image/webp')
  const { server, stop } = await fixture({ uploads })
  t.after(stop)
  const errors = t.mock.method(console, 'error', () => {})
  const open = uploads.open.bind(uploads)
  const opened = Promise.withResolvers<FileHandle>()
  const disconnected = Promise.withResolvers<void>()
  // Hold the actual descriptor until the server observes the browser leaving.
  server.once('request', (_, response) => response.once('close', disconnected.resolve))
  t.mock.method(uploads, 'open', async (filename: string) => {
    const result = await open(filename)
    opened.resolve(result.file)
    await disconnected.promise
    return result
  })
  const req = request({
    host: '127.0.0.1',
    port: (server.address() as AddressInfo).port,
    path: '/uploads/' + name,
    headers: { Host: new URL(origin).host },
  })
  req.end()
  const file = await opened.promise
  t.after(() => file.close())
  const streams = t.mock.method(file, 'createReadStream')
  const reset = once(req, 'error')
  req.destroy()
  await reset
  await t.waitFor(() => assert.equal(file.fd, -1))
  assert.equal(streams.mock.callCount(), 0)
  assert.equal(errors.mock.callCount(), 0)
})

test(
  'only the signed-in owner can list images and revoke a public link',
  { timeout: 8000 },
  async (t) => {
    const directory = mkdtempSync(join(tmpdir(), 'ghostlight-expire-'))
    t.after(() => rmSync(directory, { recursive: true, force: true }))
    const uploads = new Uploads(directory)
    const { server, http, login, stop } = await fixture({ uploads })
    t.after(stop)
    const cookie = await login()
    const name = await uploads.save(webp, 'image/webp')
    const other = await uploads.save(webp, 'image/webp')
    const crossSite = { Origin: 'https://other.example.org' }
    assert.equal((await http('uploads')).status, 401)
    assert.equal((await http('uploads', undefined, cookie, crossSite)).status, 403)
    assert.equal((await http('expire-upload', { name })).status, 401)
    assert.equal((await http('expire-upload', { name }, cookie, crossSite)).status, 403)
    assert.equal(
      (await http('expire-upload', { name }, cookie, { 'Content-Type': 'text/plain' })).status,
      415,
    )
    assert.equal((await http('expire-upload?name=' + name, undefined, cookie)).status, 404)
    const list = await http('uploads', undefined, cookie)
    assert.equal(list.status, 200)
    assert.equal(list.headers['cache-control'], 'no-store')
    assert.deepEqual(list.json, { uploads: await uploads.list() })

    const host = { host: '127.0.0.1', port: (server.address() as AddressInfo).port }
    const headers = { Host: new URL(origin).host }
    async function publicImage(file: string, method = 'GET') {
      const req = request({ ...host, headers, path: '/uploads/' + file, method })
      req.end()
      const [res] = (await once(req, 'response')) as [IncomingMessage]
      assert.equal(res.headers['cache-control'], 'no-store')
      return { status: res.statusCode, data: await buffer(res) }
    }
    assert.deepEqual(await publicImage(name), { status: 200, data: webp })
    const stream = request({
      ...host,
      path: '/api/events',
      headers: { ...headers, Cookie: cookie },
    })
    stream.end()
    const [response] = (await once(stream, 'response')) as [IncomingMessage]
    const events = createInterface({ input: response })[Symbol.asyncIterator]()
    assert.equal((await events.next()).value, 'event: state')
    assert.equal((await events.next()).value, 'data: ' + JSON.stringify(emptyState))
    assert.equal((await events.next()).value, '')
    for (const invalid of [null, [name], '../' + name, '/uploads/' + name]) {
      assert.equal((await http('expire-upload', { name: invalid }, cookie)).status, 404)
    }
    assert.deepEqual((await http('expire-upload', { name }, cookie)).json, { ok: true })
    assert.equal((await events.next()).value, 'event: upload-expired')
    assert.equal((await events.next()).value, 'data: ' + JSON.stringify({ name }))
    response.destroy()
    assert.equal((await publicImage(name)).status, 404)
    assert.equal((await publicImage(name, 'HEAD')).status, 404)
    assert.deepEqual(await publicImage(other), { status: 200, data: webp })
    assert.equal((await http('expire-upload', { name }, cookie)).status, 404)
    assert.deepEqual((await http('uploads', undefined, cookie)).json, {
      uploads: await uploads.list(),
    })
  },
)

test('the private API requires a valid session and the expected browser origin', async (t) => {
  const { http, stop } = await fixture()
  t.after(stop)
  const first = await http('session')
  assert.deepEqual(first.json, { authenticated: false, needsSetup: true })
  assert.equal(first.headers['cache-control'], 'no-store')
  assert.match(first.headers['content-security-policy'], /frame-ancestors 'none'/)
  for (const route of ['state', 'events', 'script', 'history', 'themes', 'certificate'])
    assert.equal((await http(route)).status, 401)
  for (const route of ['certificate', 'themes', 'preferences'])
    assert.equal((await http(route, {})).status, 401)
  assert.equal((await http('network', network)).status, 401)
  assert.equal((await http('session', undefined, '', { Host: 'evil.example.org' })).status, 403)
  assert.equal((await http('setup', {}, '', { Origin: 'https://example.org' })).status, 403)
  assert.equal((await http('setup', {}, '', { Origin: '' })).status, 403)
  assert.equal((await http('login', {}, '', { 'Content-Type': 'text/plain' })).status, 415)
  assert.equal((await http('login', { large: 'x'.repeat(33000) })).status, 413)
  assert.throws(() => publicOrigin('http://example.org'))
  assert.throws(() => publicOrigin('https://example.org/subpath'))
  assert.equal(publicOrigin('http://localhost:8787').port, '8787')
})

test(
  'setup is single-use, sessions rotate, password change revokes other devices, logout revokes the active cookie',
  { timeout: 20_000 },
  async (t) => {
    const { http, password, code, stop, store } = await fixture()
    t.after(stop)
    assert.equal((await http('setup', { password, code: 'bogus' })).status, 403)
    assert.equal((await http('setup', { password: 'short', code })).status, 400)
    const first = await http('setup', { password, code })
    assert.equal(first.status, 200)
    assert.match(
      first.setCookie,
      /^__Host-ghostlight=[a-f0-9]{64}; Path=\/; SameSite=Strict; HttpOnly; Secure;/,
    )
    assert.equal(store.sql.get`SELECT setup_hash FROM owner`?.setup_hash, null)
    assert.equal((await http('setup', { password, code })).status, 409)
    assert.equal((await http('login', { password: 'wrong' })).status, 401)
    const second = await http('login', { password })
    assert.ok(first.cookie !== second.cookie && second.cookie)
    assert.equal((await http('state', undefined, first.cookie)).status, 200)
    assert.equal(
      (await http('state', undefined, first.cookie, { 'Sec-Fetch-Site': 'cross-site' })).status,
      403,
    )
    const next = await http(
      'password',
      { currentPassword: password, password: password + 'new' },
      second.cookie,
    )
    assert.equal(next.status, 200)
    assert.equal((await http('state', undefined, first.cookie)).status, 401)
    assert.equal((await http('state', undefined, second.cookie)).status, 401)
    assert.equal((await http('state', undefined, next.cookie)).status, 200)
    assert.equal((await http('logout', {}, next.cookie)).status, 200)
    assert.equal((await http('state', undefined, next.cookie)).status, 401)
    assert.equal((await http('login', { password })).status, 401)
    const active = await http('login', { password: password + 'new' })
    assert.equal(active.status, 200)
    store.sql.run`UPDATE sessions SET expires=0`
    assert.equal((await http('state', undefined, active.cookie)).status, 401)
  },
)

test('setup throttles repeated attempts and serializes password derivation', async (t) => {
  const { http, password, code, stop } = await fixture()
  t.after(stop)
  const setup = () => http('setup', { code, password })
  const concurrent = await Promise.all([setup(), setup()])
  assert.equal(concurrent.filter((r) => r.status === 200).length, 1)
  for (let i = 0; i < 10; i++) await http('setup', { code: 'invalid', password })
  assert.equal((await http('login', { password })).status, 429)
})

test('offline networks never return secrets and script conflicts fail safely', async (t) => {
  const { http, login, stop } = await fixture()
  t.after(stop)
  const cookie = await login()
  const api = (path: string, body?: object) => http(path, body, cookie)
  const config = {
    ...network,
    saslUsername: 'example',
    saslPassword: 'synthetic-only',
    serverPassword: 'another-synthetic-secret',
  }
  const created = await api('network', config)
  assert.equal(created.status, 200)
  const { id: networkId } = created.json as { id: string }
  assert.ok(!created.raw.includes('synthetic') && !(await api('state')).raw.includes('synthetic'))
  const edited = await api('network', { ...network, id: networkId, saslUsername: 'example' })
  assert.equal(edited.status, 200)
  assert.ok((edited.json as { hasSaslPassword: boolean }).hasSaslPassword)
  assert.equal(
    (
      await api('network', {
        ...network,
        id: networkId,
        saslUsername: 'example',
        host: 'another.example.org',
      })
    ).status,
    400,
  )
  assert.equal((await api('query', { networkId, target: 'Bob' })).status, 200)
  assert.equal((await api('input', { networkId, target: 'Bob', text: 'hello' })).status, 409)
  const script = {
    name: 'hello.epic',
    content: 'alias hi { echo hello }',
    autoload: true,
    updatedAt: 0,
  }
  const saved = await api('script', script)
  assert.equal(saved.status, 200)
  assert.equal((await api('script', script)).status, 409)
  assert.equal((await api('delete-script', { name: script.name, updatedAt: 0 })).status, 409)
  assert.equal((await api('script?name=hello.epic')).status, 200)
  assert.ok(!(await api('state')).raw.includes(script.content))
  assert.equal((await api('load', { name: script.name, networkId })).status, 409)
  assert.equal((await api('delete-script', saved.json as object)).status, 200)
  assert.equal((await api('remove', { networkId })).status, 200)
  assert.deepEqual((await api('state')).json, emptyState)
})

test(
  'event stream delivers state updates and closes immediately on logout',
  { timeout: 8000 },
  async (t) => {
    const { http, login, stop, server, password } = await fixture()
    t.after(stop)
    const cookie = await login()
    const other = await http('login', { password })
    assert.equal(other.status, 200)
    const req = request({
      host: '127.0.0.1',
      port: (server.address() as AddressInfo).port,
      path: '/api/events',
      headers: { Host: new URL(origin).host, Cookie: cookie, Origin: origin },
    })
    req.end()
    const [response] = (await once(req, 'response')) as [IncomingMessage]
    const events = createInterface({ input: response })[Symbol.asyncIterator]()
    async function readState(): Promise<State> {
      assert.equal((await events.next()).value, 'event: state')
      const data = (await events.next()).value ?? ''
      assert.match(data, /^data: /)
      assert.equal((await events.next()).value, '')
      return JSON.parse(data.slice(6))
    }
    assert.deepEqual(await readState(), emptyState)
    await http('themes', { revision: 0, selected: 'system', themes: [] }, cookie)
    assert.deepEqual(await readState(), { ...emptyState, themeRevision: 1 })
    const display = { linkPreviews: false }
    assert.equal((await http('preferences', { display }, other.cookie)).status, 200)
    assert.deepEqual(await readState(), {
      ...emptyState,
      themeRevision: 1,
      preferences: { ...emptyState.preferences, revision: 1, display },
    })
    await http('network', network, cookie)
    assert.equal((await readState()).networks[0].host, network.host)
    await http('logout', {}, cookie)
    assert.equal((await events.next()).value, 'event: logout')
    for await (const chunk of events) assert.ok(!chunk.startsWith('event:'))
  },
)
