import type { IncomingMessage, ServerResponse } from 'node:http'
import { isIP } from 'node:net'
import { pipeline } from 'node:stream/promises'
import { displayDefaults, MAX_PASTE_BYTES, MAX_UPLOAD_BYTES } from '../contract.ts'
import { Auth } from './auth.ts'
import type { Database } from './database.ts'
import { Events } from './events.ts'
import { systemHealth } from './health.ts'
import { HistoryReader } from './history.ts'
import { createHttp, type WebOptions } from './http.ts'
import { bodyLimit, bodyOf, bytesOf, contentType, json } from './json.ts'
import { publicOrigin } from './origin.ts'
import { readingList, changeReading } from './reading-list.ts'
import { PushService, webKey } from './push.ts'
import { PersonalStore } from './personal.ts'
import { Watches } from './watches.ts'
import { WatchService } from './watch-service.ts'
import { SessionClient } from './session-client.ts'
import type { Pastes } from './pastes.ts'
import type { Uploads } from './uploads.ts'
import { check, HttpError, object } from './validation.ts'

export interface Options extends WebOptions {
  pushKeyFile?: string
  sessionSocket: string
  uploads?: Uploads
  pastes?: Pastes
}

export function createWeb(database: Database, options: Options) {
  const origin = publicOrigin(options.origin)
  const secure = origin.protocol === 'https:'
  const auth = new Auth(database, secure)
  const events = new Events(auth)
  const history = new HistoryReader(database)
  const personal = new PersonalStore(database, webKey(options.pushKeyFile, 'personal'))
  const push =
    secure && options.pushKeyFile
      ? new PushService(database, origin.origin, options.pushKeyFile, undefined, personal.blocked)
      : undefined
  const sessions = new SessionClient(options.sessionSocket)
  const watches = new Watches(database, webKey(options.pushKeyFile, 'watches'), personal.blocked)
  const monitor = new WatchService(database, sessions, watches, () => events.watchesChanged())
  const { uploads, pastes } = options
  let uploading = false
  let closing = false

  async function forward(
    response: ServerResponse,
    session: string,
    path: string,
    body?: Record<string, unknown>,
  ) {
    const reply = await sessions.request(path, session, body)
    if (response.destroyed) {
      reply.destroy()
      return
    }
    // Let accepted commands finish. A new long-lived subscription would
    // prevent shutdown, and a 401 here would sign out a valid browser.
    const stream =
      path.split('?')[0] === '/api/events' && reply.statusCode === 200 && body === undefined
    let active = false
    try {
      active = auth.active(session)
    } catch {
      // The private IRC stream may already be subscribed. Don't leave it
      // attached when a storage failure prevents rechecking the session.
      reply.destroy()
      throw new HttpError(503, 'Session verification unavailable.')
    }
    if ((closing && stream) || !active) {
      reply.destroy()
      check(!closing, 'Shutting down.', 503)
      throw new HttpError(401, 'Sign in to continue.')
    }
    if (stream) return events.open(response, session, reply, new URL(path, origin).searchParams)
    if (path === '/api/remove' && reply.statusCode === 200 && body) {
      monitor.refresh()
      events.watchesChanged()
    }
    response.writeHead(reply.statusCode ?? 502, {
      'Content-Type': 'application/json; charset=utf-8',
    })
    await pipeline(reply, response)
  }

  async function handle(request: IncomingMessage, response: ServerResponse, url: URL) {
    const get = request.method === 'GET' || request.method === 'HEAD'
    const path = url.pathname
    if (get && path.startsWith('/uploads/')) {
      // A random link grants read access to one public image or text file.
      // The selected store checks the entire token and its own extension.
      const name = path.slice('/uploads/'.length)
      const text = name.endsWith('.txt')
      const files = text ? pastes : uploads
      check(files, 'File not found.', 404)
      const { file, mime, size } = await files.open(name)
      response.setHeader('Content-Type', mime)
      response.setHeader('Content-Length', size)
      response.setHeader('Content-Disposition', 'inline')
      response.setHeader(
        'Content-Security-Policy',
        "default-src 'none'; frame-ancestors 'none'; sandbox",
      )
      if (!text) response.setHeader('Cross-Origin-Resource-Policy', 'cross-origin')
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
      if (path === '/api/health') {
        const result = await systemHealth(database, sessions, uploads, events.stats())
        check(auth.active(session), 'Sign in to continue.', 401)
        return json(response, result)
      }
      if (path === '/api/stream-key') return json(response, { key: events.key(session) })
      if (path === '/api/watches') return json(response, watches.list())
      if (path === '/api/personal') return json(response, personal.list())
      if (path === '/api/reading') return json(response, readingList(database))
      if (path === '/api/push')
        return json(response, push?.status(session) ?? { publicKey: '', enabled: false })
      if (path === '/api/history' || path === '/api/search') {
        const result = await history.read(path, url.searchParams)
        check(auth.active(session), 'Sign in to continue.', 401)
        return json(response, result)
      }
      if (path === '/api/pastes') {
        check(pastes, 'Text pastes are unavailable.', 503)
        const list = await pastes.list()
        check(auth.active(session), 'Sign in to continue.', 401)
        return json(response, { pastes: list })
      }
      if (path === '/api/uploads') {
        check(uploads, 'Image uploads are unavailable.', 503)
        const list = await uploads.list()
        check(auth.active(session), 'Sign in to continue.', 401)
        return json(response, { uploads: list })
      }
      check(path !== '/api/events' || request.method === 'GET', 'Not found.', 404)
      if (path === '/api/events' && events.resume(response, session, url.searchParams)) return
      return forward(response, session, path + url.search)
    }
    if (path === '/api/upload' || path === '/api/paste') {
      check(!uploading, 'Another upload is in progress. Try again shortly.', 429)
      uploading = true
      try {
        const active = () => !closing && auth.active(session)
        const lifetime = request.headers['x-epic-lifetime']
        let name: string
        if (path === '/api/paste') {
          check(pastes, 'Text pastes are unavailable.', 503)
          check(
            /^text\/plain(?:;\s*charset=utf-8)?$/i.test(request.headers['content-type'] ?? ''),
            'Expected UTF-8 text.',
            415,
          )
          check(
            typeof lifetime === 'string' && /^\d{1,3}$/.test(lifetime),
            'Choose a paste lifetime.',
          )
          const data = await bytesOf(request, MAX_PASTE_BYTES)
          check(active(), 'Sign in to continue.', 401)
          name = await pastes.save(data, Number(lifetime), active)
        } else {
          check(uploads, 'Image uploads are unavailable.', 503)
          const data = await bytesOf(request, MAX_UPLOAD_BYTES)
          check(active(), 'Sign in to continue.', 401)
          name = await uploads.save(data, contentType(request), Number(lifetime ?? 720), active)
        }
        return json(response, { url: new URL('/uploads/' + name, origin).href })
      } finally {
        uploading = false
      }
    }
    const body = await bodyOf(request, bodyLimit(path))
    check(!closing, 'Shutting down.', 503)
    if (!login) check(auth.active(session), 'Sign in to continue.', 401)
    if (path === '/api/preferences' && body.display !== undefined) {
      const entries = Object.entries(object(body.display))
      check(entries.length > 0, 'Choose a display setting.')
      for (const [name, value] of entries)
        check(
          Object.hasOwn(displayDefaults, name) && typeof value === 'boolean',
          'Invalid display setting.',
        )
    }
    if (path === '/api/watches') {
      const result = watches.change(body)
      monitor.refresh()
      events.watchesChanged()
      return json(response, result)
    }
    if (path === '/api/personal') {
      const result = personal.change(body)
      events.readingChanged()
      return json(response, result)
    }
    if (path === '/api/reading') {
      const result = changeReading(database, body)
      events.readingChanged()
      return json(response, result)
    }
    if (path === '/api/push') {
      check(push, 'Push is unavailable.', 503)
      return json(response, push.configure(session, body))
    }
    if (path === '/api/expire-paste') {
      check(pastes, 'Text pastes are unavailable.', 503)
      check(typeof body.name === 'string', 'Paste not found.', 404)
      await pastes.expire(body.name, () => !closing && auth.active(session))
      return json(response, { ok: true })
    }
    if (path === '/api/expire-upload') {
      check(uploads, 'Image uploads are unavailable.', 503)
      check(typeof body.name === 'string', 'Image not found.', 404)
      await uploads.expire(body.name, () => !closing && auth.active(session))
      events.uploadExpired(body.name)
      return json(response, { ok: true })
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
      monitor.refresh()
      return
    }
    if (path === '/api/logout') {
      json(response, auth.logout(session, response))
      events.expire()
      monitor.refresh()
      return
    }
    return forward(response, session, path, body)
  }

  const { server, close } = createHttp(
    options,
    () => {
      check(database.sql.get`SELECT 1 FROM owner WHERE id=1`, 'Database unavailable.', 503)
      return sessions.health()
    },
    (request) => auth.active(auth.sessionHash(request)),
    handle,
  )
  async function stop() {
    closing = true
    monitor.stop()
    push?.stop()
    events.stop()
    await close()
    await history.stop()
    sessions.stop()
  }
  return { server, stop }
}
