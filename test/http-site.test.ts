import assert from 'node:assert/strict'
import { once } from 'node:events'
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { request } from 'node:http'
import type { AddressInfo } from 'node:net'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { text } from 'node:stream/consumers'
import { test, type TestContext } from 'node:test'
import { createSite } from '../server/http-site.ts'

async function site(
  t: TestContext,
  files: Record<string, string>,
  origin = 'https://irc.example.org',
) {
  const publicDir = mkdtempSync(join(tmpdir(), 'ghostlight-site-'))
  t.after(() => rmSync(publicDir, { recursive: true, force: true }))
  for (const [name, body] of Object.entries(files)) writeFileSync(join(publicDir, name), body)
  const host = new URL(origin).host
  const { server, close } = createSite(
    { origin, publicDir },
    () => {},
    async () => assert.fail('Unexpected API request'),
  )
  server.listen(0, '127.0.0.1')
  await once(server, 'listening')
  t.after(close)
  const { port } = server.address() as AddressInfo
  return async (path: string, method = 'GET', requestedHost = host, accept = 'text/html') => {
    const req = request({
      host: '127.0.0.1',
      port,
      path,
      method,
      headers: { Host: requestedHost, Accept: accept },
    })
    req.end()
    const [res] = await once(req, 'response')
    return { status: res.statusCode, headers: res.headers, body: await text(res) }
  }
}

test('wrong local homepage gives browsers the configured address without authorizing an alias', async (t) => {
  for (const [origin, alias, file] of [
    ['http://localhost:8787', '127.0.0.1:8787', 'index.html'],
    ['http://127.0.0.1:8788', 'localhost:8788', 'chat.html'],
  ]) {
    const get = await site(t, { [file]: 'client build' }, origin)
    const help = await get('/', 'GET', alias)
    assert.equal(help.status, 403)
    assert.equal(help.headers.location, undefined)
    assert.equal(help.headers['cache-control'], 'no-store')
    assert.match(help.headers['content-type'], /^text\/html/)
    assert.ok(help.body.includes(`href="${origin}/"`))
    assert.ok(!help.body.includes('client build'))
    for (const response of [
      await get('/api/session', 'GET', alias),
      await get('/', 'POST', alias),
      await get('/', 'GET', alias, 'application/json'),
      await get('/', 'GET', 'localhost:9999'),
      await get('/', 'GET', 'other.example.org'),
    ]) {
      assert.equal(response.status, 403)
      assert.deepEqual(JSON.parse(response.body), { error: 'Unexpected host.' })
    }
  }
  const remote = await site(t, { 'index.html': 'private' })
  const response = await remote('/', 'GET', '127.0.0.1')
  assert.equal(response.status, 403)
  assert.deepEqual(JSON.parse(response.body), { error: 'Unexpected host.' })
})

test('public IRC without a website redirects only the homepage to the chat client', async (t) => {
  const get = await site(t, { 'chat.html': 'chat' })
  for (const [path, method] of [
    ['/', 'GET'],
    ['/index.html', 'HEAD'],
  ] as const) {
    const query = '?signin=1&next=%2F%2Fexample.org'
    const res = await get(path + query, method)
    assert.equal(res.status, 302)
    assert.equal(res.headers.location, '/chat' + query)
    assert.equal(res.headers['cache-control'], 'no-store')
    assert.equal(res.body, '')
  }
  assert.equal((await get('/', 'GET', 'other.example.org')).status, 403)
  assert.equal((await get('/site.css')).status, 404)
  for (const path of ['/chat', '/chat/', '/chat.html']) assert.equal((await get(path)).body, 'chat')
})

test('the owner and optional website each serve their own index at the root', async (t) => {
  const owner = await site(t, { 'index.html': 'private' })
  assert.equal((await owner('/')).body, 'private')
  assert.equal((await owner('/chat')).status, 404)
  const combined = await site(t, { 'index.html': 'website', 'chat.html': 'chat' })
  assert.equal((await combined('/')).body, 'website')
  assert.equal((await combined('/index.html')).body, 'website')
  assert.equal((await combined('/chat?signup=1')).body, 'chat')
})
