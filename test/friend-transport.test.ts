import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { X509Certificate } from 'node:crypto'
import dns, { lookup, Resolver } from 'node:dns/promises'
import { once } from 'node:events'
import { mkdtempSync, readFileSync, rmSync } from 'node:fs'
import http, { type IncomingMessage } from 'node:http'
import https from 'node:https'
import { syncBuiltinESMExports } from 'node:module'
import type { Server } from 'node:net'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { text } from 'node:stream/consumers'
import { test, type TestContext } from 'node:test'
import tls from 'node:tls'
import { api, exchange, probe } from '../scripts/friend-transport.ts'

const host = 'hub.example.org'
const path = '/.well-known/ghostlight-friends'
const loopback = '127.0.0.1'
// This is an assertion value only. All test sockets connect to loopback.
const address = '1.1.1.1'
const tooBig = { text: '🎭'.repeat(16384) }

function credentials() {
  const dir = mkdtempSync(join(tmpdir(), 'ghostlight-peer-'))
  const file = join(dir, 'key.pem')
  try {
    const cert = execFileSync(
      'openssl',
      [
        'req',
        '-x509',
        '-newkey',
        'ec',
        '-pkeyopt',
        'ec_paramgen_curve:P-256',
        '-nodes',
        '-days',
        '1',
        '-subj',
        '/CN=' + host,
        '-addext',
        'subjectAltName=DNS:' + host,
        '-keyout',
        file,
      ],
      { stdio: ['ignore', 'pipe', 'ignore'] },
    )
    const pin = new X509Certificate(cert).publicKey
      .export({ type: 'spki', format: 'der' })
      .toString('base64')
    return { cert, key: readFileSync(file), pin }
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
}

async function listen(t: TestContext, server: Server) {
  server.listen(0, loopback)
  await once(server, 'listening')
  t.after(() => {
    server.close()
  })
  const info = server.address()
  assert.ok(info && typeof info !== 'string')
  return info.port
}

test('the loopback peer endpoint accepts only bounded, cookie-free machine requests', async (t) => {
  const seen: unknown[] = []
  const server = api(host, (body) => {
    seen.push(body)
    if (seen.length === 2) throw new Error('secret details')
    return seen.length === 3 ? tooBig : { accepted: true }
  })
  const port = await listen(t, server)
  let attempts = 0
  const call = async (
    body = '{}',
    headers: Record<string, string> = {},
    route = path,
    method = 'POST',
  ) => {
    attempts++
    const request = http.request({
      hostname: loopback,
      port,
      agent: false,
      method,
      path: route,
      headers: { Host: host, 'Content-Type': 'application/json', ...headers },
    })
    request.end(body)
    const [res] = await once(request, 'response')
    const result = await text(res)
    assert.doesNotMatch(result, /secret/)
    assert.equal(res.headers['cache-control'], 'no-store')
    return res.statusCode
  }
  assert.equal(await call('', {}, path, 'GET'), 405)
  assert.equal(await call('{}', { Host: 'other.example.org' }), 404)
  for (const route of [path + '?x=1', path + '/', '/api/hosting'])
    assert.equal(await call('{}', {}, route), 404)
  for (const header of ['Cookie', 'Authorization', 'Origin', 'Sec-Fetch-Site'])
    assert.equal(await call('{}', { [header]: 'secret' }), 403)
  assert.equal(await call('{}', { 'Content-Type': 'text/plain' }), 415)
  assert.equal(await call('{}', { 'Content-Encoding': 'gzip' }), 415)
  assert.equal(await call('{"secret":'), 400)
  assert.equal(await call(JSON.stringify(tooBig)), 413)
  assert.equal(seen.length, 0)
  const data = { a: 'x'.repeat(65536 - 8) }
  assert.equal(await call(JSON.stringify(data)), 200)
  assert.deepEqual(seen, [data])
  assert.equal(await call(), 400)
  assert.equal(await call(), 400)
  assert.equal(server.maxConnections, 16)
  assert.ok(server.requestTimeout > 0)
  while (attempts < 120) assert.equal(await call(), 200)
  assert.equal(await call(), 429)
})

// Match the named import used by onPublicAddress without looking up any
// real host. Restore the named binding as well as the mocked object.
function fakeDNS(t: TestContext) {
  const resolver = t.mock.method(dns, 'lookup', async (name: string) => {
    if (name === 'blocked.example.org') return [{ address: loopback, family: 4 }]
    if (name === 'pending.example.org') return new Promise(() => {})
    return [
      { address, family: 4 },
      { address: '1.0.0.1', family: 4 },
    ]
  })
  syncBuiltinESMExports()
  assert.equal(lookup, resolver)
  t.after(() => {
    resolver.mock.restore()
    syncBuiltinESMExports()
  })
  return resolver.mock
}

test('HTTPS is pinned to the resolved address and never retries, redirects, or returns remote errors', async (t) => {
  const dnsCalls = fakeDNS(t)
  const identity = credentials()
  const seen: IncomingMessage[] = []
  const server = https.createServer(identity, async (req, res) => {
    seen.push(req)
    const { action } = JSON.parse(await text(req))
    res.setHeader('Content-Type', 'application/json')
    if (action === 'redirect') res.writeHead(307, { Location: 'https://other.example.org/' })
    if (action === 'format') res.setHeader('Content-Type', 'text/plain')
    if (action === 'encoding') res.setHeader('Content-Encoding', 'gzip')
    if (action === 'break') return res.destroy()
    if (action === 'overflow') {
      res.write('{"overflow":"')
      return res.end('x'.repeat(65536) + '"}')
    }
    if (action === 'bad') return res.end('{secret')
    res.end(JSON.stringify({ action }))
  })
  const port = await listen(t, server)
  const request = https.request
  const calls: https.RequestOptions[] = []
  t.mock.method(
    https,
    'request',
    (options: https.RequestOptions, cb: (r: IncomingMessage) => void) => {
      calls.push(options)
      return request({ ...options, hostname: loopback, port, ca: identity.cert }, cb)
    },
  )
  const error = { message: 'Could not exchange a message with the coordinator.' }
  for (const name of [
    '127.0.0.1',
    'HOST.EXAMPLE.ORG',
    'host.local',
    'host.internal',
    'hub.example.org:443',
    'bad@' + host,
    host + '/path',
  ])
    await assert.rejects(exchange(name, {}), error)
  await assert.rejects(exchange(host, tooBig), error)
  assert.equal(dnsCalls.callCount(), 0)
  await assert.rejects(exchange('blocked.example.org', {}), error)
  assert.equal(calls.length, 0)
  const payload = { action: 'join' }
  assert.deepEqual(await exchange(host, payload), payload)
  assert.equal(calls[0].hostname, address)
  assert.equal(calls[0].port, 443)
  assert.equal(calls[0].servername, host)
  assert.equal(calls[0].rejectUnauthorized, true)
  assert.equal(seen[0].method, 'POST')
  assert.equal(seen[0].url, path)
  assert.equal(seen[0].headers.host, host)
  assert.equal(seen[0].headers.cookie, undefined)
  await assert.rejects(exchange('wrong.example.org', payload), error)
  assert.equal(seen.length, 1)
  for (const action of ['redirect', 'format', 'encoding', 'break', 'overflow', 'bad']) {
    const before: number = calls.length
    await assert.rejects(exchange(host, { action }), error)
    assert.equal(calls.length, before + 1)
  }
})

test('a deadline during DNS fails closed before the HTTPS request', async (t) => {
  fakeDNS(t)
  const timeout = new AbortController()
  t.mock.method(AbortSignal, 'timeout', () => timeout.signal)
  const requests = t.mock.method(https, 'request', () => assert.fail('Unexpected connection'))
  const pending = exchange('pending.example.org', {})
  timeout.abort()
  await assert.rejects(pending, /Could not exchange/)
  assert.equal(requests.mock.callCount(), 0)
})

test('link latency requires the expected SPKI and uses only TLS to one public IPv4 address', async (t) => {
  const identity = credentials()
  let bytes = 0
  const server = tls.createServer(identity, (socket) => {
    socket.on('error', () => socket.destroy())
    socket.on('data', (chunk) => (bytes += chunk.length))
  })
  const port = await listen(t, server)
  const connect = tls.connect
  const calls: tls.ConnectionOptions[] = []
  let offline = false
  t.mock.method(tls, 'connect', (options: tls.ConnectionOptions) => {
    calls.push(options)
    if (offline) throw new Error('offline')
    return connect({ ...options, host: loopback, port })
  })
  let ips = [loopback, '10.0.0.1', '192.0.2.9', '::1', '2001:db8::1']
  const dnsCalls = t.mock.method(Resolver.prototype, 'resolve4', async () => ips)
  const peer = { name: host, key: identity.pin }
  assert.equal(await probe({ ...peer, name: 'private.lan' }), undefined)
  assert.equal(await probe({ ...peer, key: 'invalid' }), undefined)
  assert.equal(dnsCalls.mock.callCount(), 0)
  assert.equal(await probe(peer), undefined)
  assert.equal(calls.length, 0)
  ips = [...ips, address]
  const result = await probe(peer)
  assert.equal(result?.address, address)
  assert.ok(result.ms && result.ms >= 1)
  assert.equal(calls[0].host, address)
  assert.equal(calls[0].port, 6900)
  assert.equal(calls[0].servername, host)
  assert.deepEqual(await probe({ ...peer, key: credentials().pin }), { address })
  offline = true
  assert.deepEqual(await probe(peer), { address })
  assert.equal(bytes, 0)
})
