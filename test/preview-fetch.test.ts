import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { Resolver } from 'node:dns/promises'
import { once } from 'node:events'
import { mkdtempSync, readFileSync, rmSync } from 'node:fs'
import http, { type IncomingMessage } from 'node:http'
import https from 'node:https'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test, type TestContext } from 'node:test'
import { TLSSocket } from 'node:tls'
import { brotliCompressSync, deflateSync, gzipSync } from 'node:zlib'
import { MAX_UPLOAD_BYTES } from '../contract.ts'
import { MAX_STREAM_VIDEO_BYTES, MAX_VIDEO_BYTES, VIDEO_CHUNK_BYTES } from '../previews.ts'
import { fetchPage, fetchPreview } from '../server/preview-fetch.ts'

const interrupted = { status: 503, message: 'Preview temporarily unavailable.' }
const unavailable = { status: 404, message: 'Preview unavailable.' }
const address = '1.1.1.1'
const origin = 'http://images.example.org'
const preview = (url: string, signal = AbortSignal.timeout(3000)) =>
  fetchPreview(new URL(url), signal)
const video = (url: string, signal = AbortSignal.timeout(3000)) =>
  fetchPreview(new URL(url), signal, 'https://ghostlight.example.org', 'video')
const segment = (path: string, start: number, end: number) =>
  fetchPreview(
    new URL(path, origin),
    AbortSignal.timeout(3000),
    'https://ghostlight.example.org',
    'video',
    {
      start,
      end,
    },
  )
const page = (url: string, signal = AbortSignal.timeout(3000)) => fetchPage(new URL(url), signal)

// Only test fixtures can map a validated public address to a local socket.
// Capture what would have gone on the wire before replacing the destination.
async function loopback(t: TestContext, handler: http.RequestListener, tls = false) {
  const calls: https.RequestOptions[] = []
  const names: string[] = []
  t.mock.method(Resolver.prototype, 'resolve4', async (host: string) => {
    names.push(host)
    return [host === 'private.example.org' ? '10.0.0.1' : address]
  })
  t.mock.method(Resolver.prototype, 'resolve6', async () => [])
  for (const client of [http, https]) {
    if (client === https && !tls) {
      t.mock.method(client, 'request', () => {
        throw new Error('Unexpected TLS request')
      })
      continue
    }
    const identity = client === https ? certificate() : undefined
    const server = identity ? https.createServer(identity, handler) : http.createServer(handler)
    server.listen(0, '127.0.0.1')
    await once(server, 'listening')
    t.after(() => {
      server.closeAllConnections()
      server.close()
    })
    const listener = server.address()
    assert.ok(listener && typeof listener !== 'string')
    const request = client.request
    t.mock.method(
      client,
      'request',
      (options: https.RequestOptions, cb: (res: IncomingMessage) => void) => {
        calls.push(options)
        return request(
          { ...options, hostname: '127.0.0.1', port: listener.port, ca: identity?.cert },
          cb,
        )
      },
    )
  }
  return { names, calls }
}

function certificate() {
  const dir = mkdtempSync(join(tmpdir(), 'ghostlight-preview-'))
  const key = join(dir, 'key.pem')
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
        '/CN=images.example.org',
        '-keyout',
        key,
      ],
      { stdio: ['ignore', 'pipe', 'ignore'] },
    )
    return { cert, key: readFileSync(key) }
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
}

test('URL policy blocks special addresses, credentials, ports and mixed DNS before connecting', async (t) => {
  const v4 = t.mock.method(Resolver.prototype, 'resolve4', async () => [address])
  t.mock.method(Resolver.prototype, 'resolve6', async () => ['fd00::1'])
  const stop = () => {
    throw new Error('Unexpected connection')
  }
  const plain = t.mock.method(http, 'request', stop)
  const encrypted = t.mock.method(https, 'request', stop)
  for (const url of [
    'file:///image.png',
    'ftp://images.example.org/image.png',
    'http://user@images.example.org',
    'https://images.example.org:80',
    'http://images.example.org:443',
    'http://localhost',
    'http://service.local',
    'http://127.1',
    'http://2130706433',
    'http://0x7f000001',
    'https://169.254.169.254',
    'http://192.168.0.1',
    'http://[::1]',
    'https://[::ffff:127.0.0.1]',
    'http://[2001:db8::1]',
    origin,
  ])
    await assert.rejects(preview(url), unavailable)
  assert.equal(v4.mock.callCount(), 1)
  assert.equal(plain.mock.callCount() + encrypted.mock.callCount(), 0)
})

test('three checked redirects preserve TLS identity and send no ambient headers', async (t) => {
  const received: IncomingMessage[] = []
  const { calls, names } = await loopback(
    t,
    (req, res) => {
      received.push(req)
      const location = ['/two', 'https://images.example.org:443/three', '/pixel?q=sample'][
        received.length - 1
      ]
      if (location) res.writeHead(302, { location, 'Set-Cookie': 'sample=one' }).end()
      else
        res
          .writeHead(200, { 'Content-Type': 'Image/PNG; x=1', 'Content-Encoding': 'identity' })
          .end('pixels')
    },
    true,
  )
  assert.deepEqual(await preview(origin + ':80/one#fragment'), {
    data: Buffer.from('pixels'),
    mime: 'image/png',
  })
  assert.deepEqual(names, Array(4).fill('images.example.org'))
  assert.deepEqual(
    calls.map((c) => c.hostname),
    Array(4).fill(address),
  )
  assert.deepEqual(
    calls.map((c) => c.port),
    [80, 80, 443, 443],
  )
  assert.equal(new Set(calls.map((c) => c.agent)).size, 4)
  assert.deepEqual(
    received.map((r) => r.url),
    ['/one', '/two', '/three', '/pixel?q=sample'],
  )
  for (const req of received) {
    assert.equal(req.headers.host, 'images.example.org')
    assert.equal(req.headers['accept-encoding'], 'identity')
    assert.equal(req.headers['user-agent'], 'LinkPreview/1.0')
    assert.equal(req.headers.connection, 'close')
    for (const h of ['authorization', 'cookie', 'referer', 'proxy-authorization'])
      assert.equal(req.headers[h], undefined)
  }
  assert.ok(received[3].socket instanceof TLSSocket)
  assert.equal(received[3].socket.servername, 'images.example.org')
  await assert.rejects(preview('https://wrong.example.org/image.jpg'), unavailable)
  assert.equal(received.length, 4)
})

test('each redirect checks scheme, destination, credentials, port and hop limit', async (t) => {
  let location = ''
  const { calls } = await loopback(t, (_req, res) => res.writeHead(307, { location }).end(), true)
  for (location of [
    'http://images.example.org',
    '//private.example.org',
    '//127.0.0.1',
    '//user@images.example.org',
    '//images.example.org:8080',
    '',
  ]) {
    const count = calls.length
    await assert.rejects(preview('https://images.example.org/one'), unavailable)
    await assert.rejects(video('https://images.example.org/one.mp4'), unavailable)
    await assert.rejects(page('https://images.example.org/one'), unavailable)
    assert.equal(calls.length, count + 3)
  }
  location = '/loop'
  const count = calls.length
  await assert.rejects(preview(origin), unavailable)
  assert.equal(calls.length, count + 4)
})

test('page redirects cannot bypass application and action link exclusions', async (t) => {
  let location = ''
  const { calls } = await loopback(t, (_req, res) => res.writeHead(302, { location }).end())
  const appOrigin = 'https://ghostlight.example.org'
  for (location of [appOrigin, '/unsubscribe', '/story?token=test', '/report.pdf', '/clip.webm']) {
    const before = calls.length
    await assert.rejects(
      fetchPage(new URL(origin), AbortSignal.timeout(3000), appOrigin),
      unavailable,
    )
    assert.equal(calls.length, before + 1)
  }
})

test('re-resolves a hostname on a relative redirect and refuses its changed private answer', async (t) => {
  const { calls } = await loopback(t, (_req, res) =>
    res.writeHead(301, { location: '/next' }).end(),
  )
  let answers = 0
  t.mock.method(Resolver.prototype, 'resolve4', async () => [answers++ ? '127.0.0.1' : address])
  await assert.rejects(preview(origin), unavailable)
  assert.equal(answers, 2)
  assert.equal(calls.length, 1)
})

for (const [fetch, mime, other, limit] of [
  [preview, 'image/gif', 'video/webm', MAX_UPLOAD_BYTES],
  [video, 'video/webm', 'image/gif', MAX_VIDEO_BYTES],
] as const) {
  test(`${mime} requires a complete identity-encoded 200 response within both size limits`, async (t) => {
    const block = Buffer.alloc(64 * 1024)
    const { calls } = await loopback(t, (req, res) => {
      res.setHeader('Content-Type', mime)
      if (req.url === '/wrong') res.setHeader('Content-Type', 'image/svg+xml')
      if (req.url === '/other') res.setHeader('Content-Type', other)
      if (req.url === '/html') res.setHeader('Content-Type', 'text/html')
      if (req.url === '/compressed') res.setHeader('Content-Encoding', 'gzip')
      if (req.url === '/partial') res.statusCode = 206
      if (req.url === '/truncated') res.setHeader('Content-Length', 100)
      if (req.url === '/declared') {
        res.setHeader('Content-Length', limit + 1)
        res.flushHeaders()
        return
      }
      if (req.url === '/exact') res.setHeader('Content-Length', limit)
      if (req.url === '/stream' || req.url === '/exact') {
        for (let n = 0; n < limit; n += block.length) res.write(block.subarray(0, limit - n))
      }
      res.end(req.url === '/empty' || req.url === '/exact' ? '' : 'x')
    })
    for (const part of [
      'wrong',
      'other',
      'html',
      'compressed',
      'partial',
      'declared',
      'stream',
      'empty',
    ])
      await assert.rejects(fetch(origin + '/' + part), unavailable)
    await assert.rejects(fetch(origin + '/truncated'), interrupted)
    const result = await fetch(origin + '/exact')
    assert.equal(result.data.length, limit)
    assert.equal(result.mime, mime)
    const headers = calls[0].headers
    assert.ok(headers && 'Accept' in headers)
    assert.ok(String(headers.Accept).includes(mime))
    assert.ok(!String(headers.Accept).includes(other))
  })
}

test('video range requests have bounded integer offsets before resolving any address', async (t) => {
  const { names, calls } = await loopback(t, (_req, res) => res.end())
  for (const [start, end] of [
    [-1, 0],
    [2, 1],
    [0.5, 1],
    [0, NaN],
    [0, VIDEO_CHUNK_BYTES],
    [MAX_STREAM_VIDEO_BYTES - 1, MAX_STREAM_VIDEO_BYTES],
  ])
    await assert.rejects(segment('/clip.mp4', start, end), unavailable)
  await assert.rejects(
    fetchPreview(new URL(origin), AbortSignal.timeout(3000), undefined, 'image', {
      start: 0,
      end: 1,
    }),
    unavailable,
  )
  assert.deepEqual(names, [])
  assert.deepEqual(calls, [])
})

test('video ranges survive checked redirects and preserve only a bounded strong ETag', async (t) => {
  const received: IncomingMessage[] = []
  const { names } = await loopback(t, (req, res) => {
    received.push(req)
    if (req.url === '/clip.mp4') {
      res.writeHead(302, { location: '/part', 'Set-Cookie': 'sample=one' }).end()
      return
    }
    if (req.url === '/private.mp4') {
      res.writeHead(302, { location: '//private.example.org/file' }).end()
      return
    }
    res
      .writeHead(206, {
        'Content-Type': 'video/mp4',
        'Content-Range': `bytes 10-13/${MAX_STREAM_VIDEO_BYTES}`,
        ETag: '"version-1"',
      })
      .end('abcd')
  })
  assert.deepEqual(await segment('/clip.mp4', 10, 13), {
    data: Buffer.from('abcd'),
    mime: 'video/mp4',
    total: MAX_STREAM_VIDEO_BYTES,
    etag: '"version-1"',
  })
  assert.deepEqual(names, ['images.example.org', 'images.example.org'])
  for (const req of received) {
    assert.equal(req.headers.range, 'bytes=10-13')
    assert.equal(req.headers['accept-encoding'], 'identity')
    assert.equal(req.headers.cookie, undefined)
  }
  await assert.rejects(segment('/private.mp4', 0, 3), unavailable)
  assert.equal(received.length, 3)
})

test('a final video range may be shorter at EOF and omit its validator', async (t) => {
  let etag: string
  await loopback(t, (_req, res) => {
    res
      .writeHead(206, {
        'Content-Type': 'video/webm',
        'Content-Range': 'bytes 8-9/10',
        ETag: etag,
      })
      .end('ab')
  })
  for (etag of ['W/"weak"', 'unquoted', '"' + 'x'.repeat(255) + '"'])
    assert.deepEqual(await segment('/clip.webm', 8, 8 + VIDEO_CHUNK_BYTES - 1), {
      data: Buffer.from('ab'),
      mime: 'video/webm',
      total: 10,
    })
})

test('a server ignoring a range must supply a complete small video from the start', async (t) => {
  await loopback(t, (req, res) => {
    res.setHeader('Content-Type', 'video/mp4')
    if (req.url === '/large') res.setHeader('Content-Length', MAX_VIDEO_BYTES + 1)
    if (req.url === '/partial') res.setHeader('Content-Range', 'bytes 0-4/6')
    res.end('video')
  })
  assert.deepEqual(await segment('/small', 0, 2), { mime: 'video/mp4', data: Buffer.from('video') })
  await assert.rejects(segment('/small', 1, 2), unavailable)
  await assert.rejects(segment('/large', 0, 2), unavailable)
  await assert.rejects(segment('/partial', 0, 2), unavailable)
})

test('video segments must match the requested bytes, total limit, type and encoding', async (t) => {
  let contentRange: string
  await loopback(t, (req, res) => {
    res.statusCode = 206
    res.setHeader('Content-Type', req.url === '/image' ? 'image/png' : 'video/mp4')
    if (req.url === '/compressed') res.setHeader('Content-Encoding', 'gzip')
    if (contentRange) res.setHeader('Content-Range', contentRange)
    res.write('abc')
    res.end(req.url === '/short' ? '' : req.url === '/long' ? 'de' : 'd')
  })
  for (contentRange of [
    '',
    'bytes 1-4/*',
    'bytes 0-3/10',
    'bytes 1-3/10',
    'bytes 1-5/10',
    'bytes 1-4/4',
    'bytes 1-4/10, bytes 2-5/10',
    `bytes 1-4/${MAX_STREAM_VIDEO_BYTES + 1}`,
  ])
    await assert.rejects(segment('/clip', 1, 4), unavailable)
  contentRange = 'bytes 1-4/10'
  for (const path of ['/short', '/long', '/image', '/compressed'])
    await assert.rejects(segment(path, 1, 4), unavailable)
})

test('suffix reads verify the original offset and stop once the requested chunk is ready', async (t) => {
  const { calls } = await loopback(t, (req, res) => {
    if (req.headers.range !== 'bytes=-16') {
      res.writeHead(416, { 'Content-Range': 'bytes */4' }).end()
      return
    }
    res.writeHead(206, {
      'Content-Type': 'video/mp4',
      'Content-Range': req.url === '/wrong' ? 'bytes 8-23/24' : 'bytes 32-47/48',
      'Content-Length': 16,
    })
    // The caller only needs four bytes. Never wait for the rest of the suffix.
    res.write('abcdef')
  })
  const suffix = (path: string, suffixTotal = 48) =>
    fetchPreview(new URL(path, origin), AbortSignal.timeout(2000), undefined, 'video', {
      start: 32,
      end: 35,
      suffixTotal,
    })
  await assert.rejects(segment('/video', 32, 35), { status: 416 })
  assert.deepEqual(await suffix('/video'), {
    data: Buffer.from('abcd'),
    mime: 'video/mp4',
    total: 48,
  })
  await assert.rejects(suffix('/wrong'), unavailable)
  for (const total of [35, Number.NaN, MAX_STREAM_VIDEO_BYTES + 1])
    await assert.rejects(suffix('/video', total), unavailable)
  assert.equal(calls.length, 3)
})

test('aborting cancels outstanding DNS and never issues a request', async (t) => {
  const pending = Promise.withResolvers<string[]>()
  t.mock.method(Resolver.prototype, 'resolve4', () => pending.promise)
  t.mock.method(Resolver.prototype, 'resolve6', () => pending.promise)
  const cancel = t.mock.method(Resolver.prototype, 'cancel', () =>
    pending.reject(new Error('cancelled')),
  )
  const controller = new AbortController()
  const result = preview(origin, controller.signal)
  controller.abort()
  await assert.rejects(result, { name: 'AbortError' })
  assert.equal(cancel.mock.callCount(), 1)
})

test('temporary upstream failures allow a retry without revealing the remote response', async (t) => {
  await loopback(t, (req, res) => {
    res.writeHead(Number(req.url?.slice(1))).end('Upstream details')
  })
  for (const code of [408, 429, 500, 503])
    await assert.rejects(preview(origin + '/' + code), interrupted)
  await assert.rejects(preview(origin + '/404'), unavailable)
})

test('abort destroys a partially read response', { timeout: 3000 }, async (t) => {
  const controller = new AbortController()
  const closed = Promise.withResolvers<void>()
  await loopback(t, (_req, res) => {
    res.on('close', () => closed.resolve())
    res.writeHead(200, { 'Content-Type': 'image/webp' }).write('partial')
    setImmediate(() => controller.abort())
  })
  await assert.rejects(preview(origin, controller.signal), { name: 'AbortError' })
  await closed.promise
})

test('pages return raw markup, HTTP charset and the final checked URL', async (t) => {
  const html = Buffer.from('<title>Example \x80</title>', 'latin1')
  const { calls } = await loopback(
    t,
    (req, res) => {
      if (req.url === '/one') {
        res.writeHead(301, { location: 'https://images.example.org/posts/two?x=1#fragment' }).end()
      } else {
        res
          .writeHead(200, { 'Content-Type': 'Application/XHTML+xml; charset="Windows-1252"' })
          .end(html)
      }
    },
    true,
  )
  const result = await page(origin + '/one')
  assert.deepEqual(result.data, html)
  assert.equal(result.url.href, 'https://images.example.org/posts/two?x=1')
  assert.equal(result.mime, 'application/xhtml+xml')
  assert.equal(result.charset, 'windows-1252')
  for (const { headers } of calls) {
    assert.ok(headers && 'Accept' in headers)
    assert.equal(headers.Accept, 'text/html, application/xhtml+xml')
    assert.equal(headers['Accept-Encoding'], 'identity')
    assert.equal(headers['User-Agent'], 'LinkPreview/1.0')
  }
})

test(
  'compressed HTML can complete normally or be cancelled mid-stream',
  { timeout: 3000 },
  async (t) => {
    const controller = new AbortController()
    const closed = Promise.withResolvers<void>()
    const html = Buffer.from('<title>Sample</title>')
    await loopback(t, (req, res) => {
      res.writeHead(200, { 'Content-Type': 'text/html', 'Content-Encoding': 'gzip' })
      if (req.url === '/complete') return res.end(gzipSync(html))
      res.on('close', () => closed.resolve())
      res.write(gzipSync(html).subarray(0, 12))
      setImmediate(() => controller.abort())
    })
    assert.deepEqual((await page(origin + '/complete')).data, html)
    await assert.rejects(page(origin, controller.signal), { name: 'AbortError' })
    await closed.promise
  },
)

test(
  'a 256 KiB decoded prefix closes large or unfinished HTML streams',
  { timeout: 10_000 },
  async (t) => {
    const size = 256 * 1024
    const html = Buffer.alloc(size * 2, 0x61)
    html.write('<title>First</title>')
    const bodies = new Map([
      ['identity', html],
      ['gzip', gzipSync(html)],
      ['br', brotliCompressSync(html)],
      ['deflate', deflateSync(html)],
    ])
    const closed: Promise<unknown>[] = []
    await loopback(t, (req, res) => {
      const encoding = req.url!.slice(1)
      const body = bodies.get(encoding)!
      closed.push(once(res, 'close'))
      res.writeHead(200, {
        'Content-Type': 'text/html',
        'Content-Encoding': encoding,
        'Content-Length': body.length + 1,
      })
      res.write(body) // The server deliberately withholds the final byte.
    })
    for (const encoding of bodies.keys()) {
      const result = await page(origin + '/' + encoding)
      assert.equal(result.charset, undefined)
      assert.deepEqual(result.data, html.subarray(0, size))
    }
    await Promise.all(closed)
    assert.equal(closed.length, bodies.size)
  },
)

test('pages reject non-HTML, incomplete bodies, corrupt or unbounded compressed input', async (t) => {
  await loopback(t, (req, res) => {
    res.setHeader('Content-Type', 'text/html')
    if (req.url === '/image') res.setHeader('Content-Type', 'image/png')
    if (req.url === '/truncated') res.setHeader('Content-Length', 100)
    if (req.url === '/stacked') res.setHeader('Content-Encoding', 'gzip, br')
    if (req.url === '/corrupt') res.setHeader('Content-Encoding', 'gzip')
    if (req.url === '/long') {
      // A gzip filename field can consume input while producing no page bytes.
      const header = gzipSync('sample').subarray(0, 10)
      header[3] |= 0x08
      res.setHeader('Content-Encoding', 'gzip')
      res.write(header)
      res.write(Buffer.alloc(512 * 1024, 0x61))
      return
    }
    res.end(req.url === '/empty' ? '' : 'hello')
  })
  for (const path of ['image', 'stacked', 'corrupt', 'long', 'empty'])
    await assert.rejects(page(origin + '/' + path), unavailable)
  await assert.rejects(page(origin + '/truncated'), interrupted)
})
