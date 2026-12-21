import { readdirSync, readFileSync } from 'node:fs'
import { extname, join } from 'node:path'
import { createServer, type IncomingMessage, type ServerResponse } from 'node:http'
import { isIP } from 'node:net'
import { pipeline } from 'node:stream/promises'
import { MAX_UPLOAD_BYTES } from '../contract.ts'
import { Auth } from './auth.ts'
import type { BridgeOptions } from './bridge.ts'
import { Events } from './events.ts'
import { Networks } from './network.ts'
import type { fetchPreview } from './preview-fetch.ts'
import { Previews } from './previews.ts'
import type { Store } from './store.ts'
import type { Uploads } from './uploads.ts'
import {
  check,
  HttpError,
  integer,
  object,
  scriptInput,
  scriptName,
  string,
  targetName,
} from './validation.ts'

const types: Record<string, string> = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.woff2': 'font/woff2',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.ico': 'image/x-icon',
  '.txt': 'text/plain; charset=utf-8',
  '.webmanifest': 'application/manifest+json',
}

function assets(directory: string) {
  const files = new Map<string, { data: Buffer; mime: string }>()
  for (const name of readdirSync(directory, { recursive: true, encoding: 'utf8' })) {
    const mime = types[extname(name)]
    if (mime) files.set('/' + name, { mime, data: readFileSync(join(directory, name)) })
  }
  return files
}

function headers(response: ServerResponse) {
  response.setHeader('Cache-Control', 'no-store')
  response.setHeader(
    'Content-Security-Policy',
    "default-src 'none'; base-uri 'none'; frame-ancestors 'none'; form-action 'self'; script-src 'self'; style-src 'self'; connect-src 'self'; font-src 'self'; img-src 'self' data: blob:; manifest-src 'self'",
  )
  response.setHeader('X-Content-Type-Options', 'nosniff')
  response.setHeader('X-Frame-Options', 'DENY')
  response.setHeader('Referrer-Policy', 'no-referrer')
  response.setHeader('Cross-Origin-Resource-Policy', 'same-origin')
  response.setHeader('Cross-Origin-Opener-Policy', 'same-origin')
  response.setHeader('Permissions-Policy', 'camera=(), microphone=(), geolocation=()')
}

function json(response: ServerResponse, data: unknown, status = 200) {
  response.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8' })
  response.end(JSON.stringify(data))
}

function contentType(request: IncomingMessage) {
  return request.headers['content-type']?.split(';', 1)[0].trim().toLowerCase() ?? ''
}

async function bytesOf(request: IncomingMessage, limit: number) {
  check(!request.headers['content-encoding'], 'Content encoding is not supported.', 415)
  check(Number(request.headers['content-length'] ?? 0) <= limit, 'Request is too large.', 413)
  const parts: Buffer[] = []
  let length = 0
  for await (const chunk of request) {
    length += chunk.length
    check(length <= limit, 'Request is too large.', 413)
    parts.push(chunk)
  }
  return Buffer.concat(parts, length)
}

async function bodyOf(request: IncomingMessage, limit: number) {
  check(contentType(request) === 'application/json', 'Send a JSON request.', 415)
  const bytes = await bytesOf(request, limit)
  try {
    return object(JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(bytes)))
  } catch {
    throw new HttpError(400, 'Invalid JSON request.')
  }
}

export function publicOrigin(value: string): URL {
  const url = new URL(value)
  if (
    url.origin !== value ||
    !(
      url.protocol === 'https:' ||
      (url.protocol === 'http:' && ['localhost', '127.0.0.1', '[::1]'].includes(url.hostname))
    )
  ) {
    throw new Error(
      'Set ORIGIN to an HTTPS origin or a local HTTP origin, without a trailing slash.',
    )
  }
  return url
}

export interface Options extends BridgeOptions {
  origin: string
  publicDir?: string
  uploads?: Uploads
  fetchPreview?: typeof fetchPreview
}

export function createApp(store: Store, options: Options) {
  const origin = publicOrigin(options.origin)
  const secure = origin.protocol === 'https:'
  const files = options.publicDir
    ? assets(options.publicDir)
    : new Map<string, { data: Buffer; mime: string }>()
  const auth = new Auth(store, secure)
  const events: Events = new Events(auth, () => networks.state())
  const networks: Networks = new Networks(store, events, options)
  const uploads = options.uploads
  const previews = new Previews(origin.origin, options.fetchPreview)
  let uploading = false
  let closing = false

  function read(path: string, params: URLSearchParams) {
    if (path === '/api/state') return networks.state()
    if (path === '/api/themes') return store.themes()
    if (path === '/api/script') return store.script(scriptName(params.get('name')))
    if (path === '/api/history') {
      const session = networks.get(params.get('networkId'))
      const target = targetName(params.get('target'))
      const before = params.has('before')
        ? integer(Number(params.get('before')), 1)
        : Number.MAX_SAFE_INTEGER
      const query = string(params.get('q') ?? '', 'search text', 256, 0)
      return store.history(session.id, target, before, query)
    }
    throw new HttpError(404, 'Not found.')
  }

  function mutate(path: string, body: Record<string, unknown>) {
    if (path === '/api/themes') {
      const library = store.saveThemes(body)
      events.changed()
      return library
    }
    if (path === '/api/network') return networks.save(body)
    if (path === '/api/script') {
      const saved = store.saveScript(scriptInput(body))
      networks.sync(store.script(saved.name))
      return saved
    }
    if (path === '/api/delete-script') {
      const name = scriptName(body.name)
      store.deleteScript(name, body.updatedAt === undefined ? undefined : integer(body.updatedAt))
      networks.sync(name)
      return { ok: true }
    }
    const session = networks.get(body.networkId)
    switch (path) {
      case '/api/input':
        session.input(targetName(body.target), body.text)
        break
      case '/api/query':
        session.query(targetName(body.target))
        break
      case '/api/close':
        session.close(targetName(body.target))
        break
      case '/api/join':
        session.channel('join', targetName(body.target))
        break
      case '/api/part':
        session.channel('part', targetName(body.target))
        break
      case '/api/read':
        session.read(targetName(body.target), integer(body.through))
        break
      case '/api/connect':
        session.connect(true)
        break
      case '/api/disconnect':
        session.connect(false)
        break
      case '/api/remove':
        networks.remove(session)
        break
      case '/api/load':
        session.load(
          scriptName(body.name),
          body.updatedAt === undefined ? undefined : integer(body.updatedAt),
        )
        break
      default:
        throw new HttpError(404, 'Not found.')
    }
    return { ok: true }
  }

  async function handle(request: IncomingMessage, response: ServerResponse) {
    headers(response)
    check(!closing, 'Shutting down.', 503)
    const get = request.method === 'GET' || request.method === 'HEAD'
    check(get || request.method === 'POST', 'Unsupported method.', 405)
    const url = new URL(request.url ?? '/', origin)
    const path = url.pathname
    if (get && path === '/healthz') {
      store.sql.get`SELECT 1`
      return json(response, { ok: true })
    }
    check(
      request.headers.host === origin.host && url.origin === origin.origin,
      'Unexpected host.',
      403,
    )
    if (get && uploads && path.startsWith('/uploads/')) {
      // A random link grants read access to one raster image. No session,
      // script execution, directory listing or original filename is needed.
      const { file, mime, size } = await uploads.open(path.slice('/uploads/'.length))
      response.setHeader('Content-Type', mime)
      response.setHeader('Content-Length', size)
      response.setHeader('Content-Disposition', 'inline')
      response.setHeader(
        'Content-Security-Policy',
        "default-src 'none'; frame-ancestors 'none'; sandbox",
      )
      response.setHeader('Cross-Origin-Resource-Policy', 'cross-origin')
      response.setHeader('X-Robots-Tag', 'noindex, nofollow, noarchive')
      if (request.method === 'HEAD') {
        await file.close()
        response.end()
      } else {
        await pipeline(file.createReadStream(), response)
      }
      return
    }
    if (get && !path.startsWith('/api/')) {
      const file = files.get(path === '/' ? '/index.html' : path)
      check(file, 'Not found.', 404)
      response.setHeader('Content-Type', file.mime)
      if (path.startsWith('/assets/'))
        response.setHeader('Cache-Control', 'public, max-age=31536000, immutable')
      response.setHeader('Content-Length', file.data.length)
      response.end(file.data)
      return
    }
    const site = request.headers['sec-fetch-site']
    check(!site || site === 'same-origin' || site === 'none', 'Cross-site request denied.', 403)
    check(
      (get && !request.headers.origin) || request.headers.origin === origin.origin,
      'Invalid request origin.',
      403,
    )
    const session = auth.sessionHash(request)
    if (get && path === '/api/session') return json(response, auth.status(session))
    const login = path === '/api/login' || path === '/api/setup'
    if (!login || get) check(auth.active(session), 'Sign in to continue.', 401)
    if (get) {
      if (path === '/api/events' && request.method === 'GET') return events.open(response, session)
      return json(response, read(path, url.searchParams))
    }
    if (path === '/api/upload') {
      check(uploads, 'Image uploads are unavailable.', 503)
      check(!uploading, 'Another image is uploading. Try again shortly.', 429)
      uploading = true
      try {
        const data = await bytesOf(request, MAX_UPLOAD_BYTES)
        check(!closing && auth.active(session), 'Sign in to continue.', 401)
        const name = await uploads.save(data, contentType(request))
        return json(response, { url: new URL('/uploads/' + name, origin).href })
      } finally {
        uploading = false
      }
    }
    const limit =
      path === '/api/script' ? 1024 * 1024 : path === '/api/themes' ? 96 * 1024 : 32 * 1024
    const body = await bodyOf(request, limit)
    check(!closing, 'Shutting down.', 503)
    if (!login) check(auth.active(session), 'Sign in to continue.', 401)
    if (path === '/api/preview') {
      const active = () => !closing && !response.destroyed && auth.active(session)
      const image = await previews.get(body.url, active)
      check(active(), 'Sign in to continue.', 401)
      if (!image) {
        response.writeHead(204).end()
        return
      }
      response.setHeader('Content-Type', image.mime)
      response.setHeader('Content-Length', image.data.length)
      response.setHeader('Content-Security-Policy', "default-src 'none'; sandbox")
      response.end(image.data)
      return
    }
    if (path === '/api/certificate') {
      const certificate = await networks.certificates.review(body)
      check(!closing && auth.active(session), 'Sign in to continue.', 401)
      return json(response, certificate)
    }
    if (login || path === '/api/password') {
      // The TLS reverse proxy overwrites X-Real-IP and the published Docker
      // port is loopback-only. Ignore forwarded headers during local use.
      const ip = request.headers['x-real-ip']
      const address =
        secure && typeof ip === 'string' && isIP(ip)
          ? ip
          : (request.socket.remoteAddress ?? 'local')
      const action = path === '/api/setup' ? 'setup' : path === '/api/login' ? 'login' : 'password'
      const next = await auth.authenticate(action, body, session, address, response)
      json(response, next)
      events.expire(action === 'password' ? session : undefined)
      return
    }
    if (path === '/api/logout') {
      json(response, auth.logout(session, response))
      events.expire()
      return
    }
    json(response, mutate(path, body))
  }

  const server = createServer(
    { requestTimeout: 20_000, headersTimeout: 10_000 },
    (request, response) => {
      void handle(request, response).catch((error: unknown) => {
        if (response.headersSent) return response.destroy()
        if (error instanceof HttpError)
          return json(response, { error: error.message }, error.status)
        // No URLs, credential-bearing errors, request bodies or chat text in logs.
        console.error('Request failed.', error instanceof Error ? error.name : 'Unknown error')
        json(response, { error: 'The request could not be completed.' }, 500)
      })
    },
  )
  server.maxConnections = 128

  async function stop() {
    closing = true
    events.stop()
    networks.stop()
    await new Promise<void>((resolve) => server.close(() => resolve()))
  }

  return { server, stop }
}
