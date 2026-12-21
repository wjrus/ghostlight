import type { IncomingMessage, ServerResponse } from 'node:http'
import { isIP } from 'node:net'
import { pipeline } from 'node:stream/promises'
import { MAX_UPLOAD_BYTES } from '../contract.ts'
import { Auth } from './auth.ts'
import type { BridgeOptions } from './bridge.ts'
import { Events } from './events.ts'
import { bodyOf, bytesOf, contentType, createHttp, json, type WebOptions } from './http.ts'
import { Networks } from './network.ts'
import { publicOrigin } from './origin.ts'
import type { Store } from './store.ts'
import type { Uploads } from './uploads.ts'
import {
  check,
  HttpError,
  integer,
  scriptInput,
  scriptName,
  string,
  targetName,
} from './validation.ts'

export interface Options extends BridgeOptions, WebOptions {
  uploads?: Uploads
}

export function createApp(store: Store, options: Options) {
  const origin = publicOrigin(options.origin)
  const secure = origin.protocol === 'https:'
  const auth = new Auth(store, secure)
  const events: Events = new Events(auth, () => networks.state())
  const networks: Networks = new Networks(store, events, options)
  const uploads = options.uploads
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
    if (path === '/api/preferences') {
      const preferences = store.savePreferences(body)
      events.changed()
      return preferences
    }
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
      case '/api/rename':
        return session.rename(body)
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

  async function handle(request: IncomingMessage, response: ServerResponse, url: URL) {
    const get = request.method === 'GET' || request.method === 'HEAD'
    const path = url.pathname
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
    const session = auth.sessionHash(request)
    if (get && path === '/api/session') return json(response, auth.status(session))
    const login = path === '/api/login' || path === '/api/setup'
    if (!login || get) check(auth.active(session), 'Sign in to continue.', 401)
    if (get) {
      if (path === '/api/events' && request.method === 'GET') return events.open(response, session)
      if (path === '/api/uploads') {
        check(uploads, 'Image uploads are unavailable.', 503)
        const list = await uploads.list()
        check(!closing && auth.active(session), 'Sign in to continue.', 401)
        return json(response, { uploads: list })
      }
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
    if (path === '/api/expire-upload') {
      check(uploads, 'Image uploads are unavailable.', 503)
      check(typeof body.name === 'string', 'Image not found.', 404)
      await uploads.expire(body.name, () => !closing && auth.active(session))
      events.uploadExpired(body.name)
      return json(response, { ok: true })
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

  const { server, close } = createHttp(
    options,
    () => {
      store.sql.get`SELECT 1`
    },
    (request) => auth.active(auth.sessionHash(request)),
    handle,
  )
  async function stop() {
    closing = true
    events.stop()
    networks.stop()
    await close()
  }
  return { server, stop }
}
