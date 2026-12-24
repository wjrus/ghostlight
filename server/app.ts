import type { IncomingMessage, ServerResponse } from 'node:http'
import { isIP } from 'node:net'
import { pipeline } from 'node:stream/promises'
import { legacyNamespace } from '../compat.ts'
import { ircDaemons, displayDefaults, MAX_PASTE_BYTES, MAX_UPLOAD_BYTES } from '../contract.ts'
import { backups } from './backup.ts'
import {
  announcementText,
  friendChange,
  friends,
  hosting,
  memberFeatures,
  moderate,
  moderationChange,
  serverIdentity,
} from './hosting.ts'
import { Auth } from './auth.ts'
import { deviceName } from './access.ts'
import type { Database } from './database.ts'
import { Events } from './events.ts'
import { systemHealth } from './health.ts'
import { HistoryReader } from './history.ts'
import { createHttp, type WebOptions } from './http.ts'
import { bodyLimit, bodyOf, bytesOf, contentType, json } from './json.ts'
import { publicOrigin } from './origin.ts'
import { readingList, changeReading } from './reading-list.ts'
import { PushService, webIdentity, webKey, type WebIdentity } from './push.ts'
import { PersonalStore } from './personal.ts'
import { Watches } from './watches.ts'
import { WatchService } from './watch-service.ts'
import { SessionClient } from './session-client.ts'
import { pastePage, prefersPage, pagePolicy, type Pastes } from './pastes.ts'
import type { Uploads } from './uploads.ts'
import { fold } from './irc.ts'
import { check, HttpError, object, string, targetName } from './validation.ts'

interface SharedFiles {
  uploads?: Uploads
  pastes?: Pastes
  shareId?: string
}

function filePrefix(files: SharedFiles) {
  return files.shareId ? '/shared/' + files.shareId + '/' : '/uploads/'
}

export async function serveSharedFile(
  request: IncomingMessage,
  response: ServerResponse,
  url: URL,
  stores: SharedFiles,
) {
  const prefix = filePrefix(stores)
  check(url.pathname.startsWith(prefix), 'File not found.', 404)
  const path = url.pathname.slice(prefix.length)
  // A random link grants read access to one public image or text file.
  // The selected store checks the entire token and its own extension.
  const shared = path.startsWith('p/')
  const name = shared ? path.slice(2) + '.txt' : path
  const text = name.endsWith('.txt')
  const page =
    shared || (text && !url.searchParams.has('raw') && prefersPage(request.headers.accept))
  const files = text ? stores.pastes : stores.uploads
  check(files, 'File not found.', 404)
  const opened = await files.open(name)
  await using file = opened.file
  // The browser can cancel while open checks the file. A pipeline
  // attached to an already closed response may never close its source.
  if (response.destroyed) return
  if (text && !shared) response.setHeader('Vary', 'Accept')
  response.setHeader('X-Robots-Tag', 'noindex, nofollow, noarchive')
  if (page) {
    const data = pastePage(name, await file.readFile(), opened.expiresAt, prefix)
    response.setHeader('Content-Security-Policy', pagePolicy)
    response.setHeader('Content-Type', 'text/html; charset=utf-8')
    response.setHeader('Content-Length', data.length)
    response.end(request.method === 'HEAD' ? undefined : data)
    return
  }
  response.setHeader('Content-Type', opened.mime)
  response.setHeader('Content-Length', opened.size)
  response.setHeader('Content-Disposition', 'inline')
  response.setHeader(
    'Content-Security-Policy',
    "default-src 'none'; frame-ancestors 'none'; sandbox",
  )
  if (!text) response.setHeader('Cross-Origin-Resource-Policy', 'cross-origin')
  if (request.method === 'HEAD') response.end()
  else await pipeline(file.createReadStream({ autoClose: false }), response)
}

export interface Options extends WebOptions, SharedFiles {
  hostingSocket?: string
  pushKeyFile?: string
  hosted?: {
    key: Buffer
    pushIdentity?: WebIdentity
    pushAllowed: () => boolean
    sessionLifetimeSeconds: number
  }
  sessionSocket: string
}

export function createWeb(database: Database, options: Options) {
  const origin = publicOrigin(options.origin)
  const secure = origin.protocol === 'https:'
  const identity = options.pushKeyFile
    ? webIdentity(database, options.pushKeyFile)
    : options.hosted?.pushIdentity
  const auth = new Auth(
    database,
    origin,
    options.communityOrigin ? publicOrigin(options.communityOrigin) : undefined,
    options.hosted?.sessionLifetimeSeconds,
  )
  const events = new Events(auth)
  function capabilities(session: ReturnType<Auth['status']>) {
    return options.hostingSocket && session.authenticated ? { ...session, hosting: true } : session
  }
  const history = new HistoryReader(database)
  const dataKey = options.hosted ?? identity
  const personal = new PersonalStore(database, webKey(dataKey, 'personal'))
  const push =
    secure && identity
      ? new PushService(
          database,
          origin.origin,
          identity,
          undefined,
          personal.blocked,
          options.hosted?.pushAllowed,
        )
      : undefined
  function security(session: string) {
    return auth.access.info(session, !options.hosted && auth.passkeys.enabled, (id) =>
      Boolean(push?.status(id).enabled),
    )
  }
  const sessions = new SessionClient(options.sessionSocket)
  const watches = new Watches(database, webKey(dataKey, 'watches'), personal.blocked)
  const monitor = new WatchService(database, sessions, watches, () => events.watchesChanged())
  const backup = backups({ database, personal, watches }, sessions, () => {
    history.discardPending()
    monitor.refresh()
    events.watchesChanged()
    events.readingChanged()
  })
  // Forward a change once for the private owner's local profile. Recording
  // this metadata must never replace a bridge or block access to other IRC
  // networks if the session service is temporarily unavailable.
  let lastAddress = ''
  async function observeAddress(session: string, address: string) {
    if (
      !options.hostingSocket ||
      address === lastAddress ||
      !session ||
      !auth.active(session) ||
      !database.sql.get`SELECT 1 FROM networks WHERE id='stage'`
    )
      return
    try {
      const reply = await sessions.request('/webirc-address', session, { address })
      reply.resume()
      if (reply.statusCode === 200) lastAddress = address
    } catch {
      // Retry on the next request. Keep the previous verified address.
    }
  }
  let uploading = false
  let pruning = false
  let closing = false

  // Coordinate automatic commands between authenticated browsers. Keep only
  // the owning session digest and connection epoch, never command arguments.
  // A fresh web process cannot clear an away state it did not initiate.
  const presence = new Map<string, { session: string; connectedAt: number; away: boolean }>()
  function checkPresence(session: string, body: Record<string, unknown>) {
    const { networkId, connectedAt, text, automatic } = body
    if (typeof networkId !== 'string' || typeof text !== 'string') return
    const kind = /^\/{1,2}(away|nick)(?:\s|$)/i.exec(text)?.[1]?.toLowerCase()
    if (!kind && automatic === undefined) return
    const previous = presence.get(networkId)
    if (automatic === undefined) {
      // Manual commands always win, even with an older client.
      if (previous) {
        previous.session = session
        if (kind === 'away') previous.away = false
      }
      return
    }
    check(
      body.target === '*' &&
        typeof connectedAt === 'number' &&
        Number.isSafeInteger(connectedAt) &&
        typeof automatic === 'number' &&
        (/^[0-9a-f-]{36}$/.test(networkId) || networkId === 'stage'),
      'Invalid automatic action.',
    )
    const nick = automatic === 0 && /^\/\/nick \S+$/.test(text)
    const back = text === '//away'
    check(
      nick ||
        ([5, 10, 15, 30, 60].includes(automatic) && (back || text === '//away Away from keyboard')),
      'Invalid automatic action.',
    )
    const owner = previous?.connectedAt === connectedAt ? previous : undefined
    check(!owner || owner.session === session, 'Another device is controlling presence.', 409)
    if (!nick) {
      check(back === !!owner?.away, 'Review the current away status before changing it.', 409)
      if (!back) {
        const now = Date.now()
        const active = database.sql.get`SELECT 1 FROM devices d JOIN sessions s ON d.session=s.hash
          WHERE d.session!=${session} AND s.expires>${now} AND d.active>${now - automatic * 60000}`
        check(!active, 'Another device was active recently.', 423)
      }
    }
    if (presence.size >= 128 && !previous) presence.delete(presence.keys().next().value!)
    presence.set(networkId, { session, connectedAt, away: nick ? !!owner?.away : !back })
  }

  async function forward(
    response: ServerResponse,
    session: string,
    path: string,
    body?: Record<string, unknown>,
  ) {
    check(path.startsWith('/api/'), 'Not found.', 404)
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
    if (body && reply.statusCode === 200) {
      try {
        auth.access.admin(path, session)
      } catch {
        // The session service already accepted the action. Never imply that
        // it should be submitted a second time if the audit write failed.
        console.error('Could not record an administrative action.')
      }
    }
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
    if (get && path.startsWith('/uploads/')) return serveSharedFile(request, response, url, options)
    const { uploads, pastes } = options
    const session = auth.sessionHash(request)
    const ip = request.headers['x-real-ip']
    const verified = secure
      ? typeof ip === 'string' && !ip.includes('%') && isIP(ip)
        ? ip
        : undefined
      : request.socket.remoteAddress
    if (options.hostingSocket && verified) await observeAddress(session, verified)
    if (get && path === '/api/session') return json(response, capabilities(auth.status(session)))
    const login = ['/api/login', '/api/setup', '/api/passkey-options', '/api/passkey'].includes(
      path,
    )
    if (!login || get) check(auth.active(session), 'Sign in to continue.', 401)
    // The TLS reverse proxy overwrites X-Real-IP and the published Docker
    // port is loopback-only. Ignore forwarded headers during local use.
    const address = verified ?? request.socket.remoteAddress ?? 'local'
    const device = deviceName(request.headers['user-agent'])
    if (path === '/api/backup' || path === '/api/restore') {
      const restoring = path === '/api/restore'
      await backup(
        request,
        response,
        session,
        restoring,
        (password) => auth.reauthenticate(session, password, address),
        () => !closing && auth.active(session),
      )
      if (!get) {
        try {
          auth.access.record(restoring ? 'Backup imported' : 'Backup created', device)
        } catch {
          console.error('Could not record a backup operation.')
        }
      }
      return
    }
    if (get) {
      if (path === '/api/friends') {
        check(options.hostingSocket, 'Server hosting is unavailable.', 404)
        const result = await friends(options.hostingSocket)
        if (result.mode === 'disabled') {
          const current = await hosting(options.hostingSocket)
          if (current.daemon !== 'unrealircd') result.needsUnreal = true
        }
        check(auth.active(session), 'Sign in again.', 401)
        return json(response, result)
      }
      if (path === '/api/moderation' && options.hostingSocket) {
        const result = await moderate(options.hostingSocket)
        check(auth.active(session), 'Sign in again.', 401)
        return json(response, result)
      }
      if (path === '/api/hosting' && options.hostingSocket) {
        const result = await hosting(options.hostingSocket)
        check(auth.active(session), 'Sign in again.', 401)
        return json(response, result)
      }
      if (path === '/api/security') return json(response, security(session))
      if (path === '/api/health') {
        const result = await systemHealth(database, sessions, uploads, events.stats(), pastes)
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
      if (path === '/api/events' && url.searchParams.has('private')) {
        check(url.searchParams.size === 1, 'Invalid private stream.', 400)
        const params = events.consume(session, url.searchParams.get('private')!)
        check(params, 'Private stream expired.', 403)
        return forward(response, session, path + '?' + params)
      }
      if (path === '/api/events' && events.resume(response, session, url.searchParams)) return
      return forward(response, session, path + url.search)
    }
    if (path === '/api/upload' || path === '/api/paste') {
      check(!uploading, 'Another upload is in progress. Try again shortly.', 429)
      uploading = true
      try {
        const active = () => {
          if (closing || !auth.active(session)) return false
          // A host can disable sharing during a slow transfer. Refuse the
          // publication without telling a still signed-in browser to log out.
          check(
            path === '/api/paste' ? options.pastes === pastes : options.uploads === uploads,
            'Sharing is no longer available.',
            403,
          )
          return true
        }
        // Respect short lifetimes from tabs still open across an upgrade.
        const lifetime =
          request.headers['x-ghostlight-lifetime'] ??
          request.headers[`x-${legacyNamespace}-lifetime`]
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
        return json(response, { url: new URL(filePrefix(options) + name, url.origin).href })
      } finally {
        uploading = false
      }
    }
    const body = await bodyOf(request, bodyLimit(path))
    check(!closing, 'Shutting down.', 503)
    if (!login) check(auth.active(session), 'Sign in to continue.', 401)
    if (path === '/api/friends') {
      // Keep management requests on the private owner socket.
      check(options.hostingSocket, 'Server hosting is unavailable.', 404)
      const change = friendChange(body)
      if (change.action === 'enable') {
        const current = await hosting(options.hostingSocket)
        check(
          current.daemon === 'unrealircd',
          'Choose UnrealIRCd in Server hosting before enabling links.',
          422,
        )
        check(!closing && auth.active(session), 'Sign in again.', 401)
      }
      const result = await friends(options.hostingSocket, change)
      check(auth.active(session), 'Sign in again.', 401)
      return json(response, result)
    }
    if (path === '/api/moderation' && options.hostingSocket) {
      const change = moderationChange(body)
      const result = await moderate(options.hostingSocket, change)
      check(auth.active(session), 'Sign in again.', 401)
      auth.access.record(
        change.action === 'kick'
          ? 'Public client kicked'
          : change.action === 'ban'
            ? 'Public ban added'
            : 'Public ban removed',
        device,
      )
      return json(response, result)
    }
    if (path === '/api/hosting' && options.hostingSocket) {
      if (body.action === 'identity' || body.action === 'announce') {
        const { action } = body
        if (action === 'announce') check(verified, 'Cannot verify the operator address.', 403)
        const change =
          action === 'identity'
            ? ({ action, identity: serverIdentity(body.identity) } as const)
            : ({ action, message: announcementText(body.message), address: verified! } as const)
        const result = await hosting(options.hostingSocket, change)
        check(auth.active(session), 'Sign in again.', 401)
        auth.access.record(
          action === 'identity' ? 'Server identity saved' : 'Network announcement sent',
          device,
        )
        return json(response, result)
      }
      if (body.action === 'features') {
        const features = memberFeatures(body.features)
        const result = await hosting(options.hostingSocket, { action: 'features', features })
        check(auth.active(session), 'Sign in again.', 401)
        return json(response, result)
      }
      check(body.action === undefined, 'Unsupported hosting action.')
      const { enabled, signup, direct } = body
      const daemon = ircDaemons.find((id) => id === body.daemon)
      check(body.daemon === undefined || daemon, 'Choose a supported IRC server.')
      check(typeof enabled === 'boolean' && typeof signup === 'boolean', 'Invalid server settings.')
      check(direct === undefined || typeof direct === 'boolean', 'Invalid direct IRC setting.')
      const result = await hosting(options.hostingSocket, { enabled, signup, daemon, direct })
      check(auth.active(session), 'Sign in again.', 401)
      return json(response, result)
    }
    if (path === '/api/activity') {
      auth.access.touch(session)
      return json(response, capabilities(auth.status(session)))
    }
    if (path === '/api/passkey-options')
      return json(response, await auth.passkeyOptions(response, address))
    if (path === '/api/passkey') {
      const next = await auth.passkeyLogin(
        request,
        response,
        session,
        address,
        device,
        body.response,
      )
      json(response, capabilities(next))
      events.expire(session)
      monitor.refresh()
      return
    }
    if (path === '/api/add-passkey-options') {
      await auth.reauthenticate(session, body.password, address)
      return json(response, await auth.passkeys.start(response, session))
    }
    if (path === '/api/add-passkey' || path === '/api/security') {
      if (path === '/api/add-passkey') {
        await auth.passkeys.register(request, session, body.response, device)
      } else {
        await auth.reauthenticate(session, body.password, address)
        auth.access.change(session, device, body)
      }
      events.securityChanged()
      monitor.refresh()
      return json(response, security(session))
    }
    if (path === '/api/private-stream') {
      const networkId = string(body.networkId, 'network id', 100)
      const target = targetName(body.target)
      const key = fold(target, 'ascii')
      check(
        database.sql.get`SELECT 1 FROM history_policy p JOIN chats c USING(network,key)
         WHERE p.network=${networkId} AND p.key=${key} AND p.sensitive=1 AND c.hidden=0`,
        'Sensitive chat unavailable.',
        409,
      )
      return json(response, events.issue(session, networkId, target))
    }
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
    if (path === '/api/prune-files') {
      check(uploads || pastes, 'File storage is unavailable.', 503)
      check(!pruning, 'Cleanup already running.', 429)
      pruning = true
      try {
        const results = await Promise.allSettled([uploads?.prune(), pastes?.prune()])
        check(auth.active(session), 'Sign in to continue.', 401)
        check(
          results.every((r) => r.status === 'fulfilled'),
          'Some files could not be cleaned up. Check storage.',
          503,
        )
        return json(response, { ok: true })
      } finally {
        pruning = false
      }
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
      const action = path === '/api/setup' ? 'setup' : path === '/api/login' ? 'login' : 'password'
      const next = await auth.authenticate(action, body, session, address, response, device)
      json(response, capabilities(next))
      events.expire(session || undefined)
      monitor.refresh()
      return
    }
    if (path === '/api/logout') {
      json(response, auth.logout(session, response, device))
      events.expire()
      monitor.refresh()
      return
    }
    if (path === '/api/local' || (path === '/api/connect' && body.networkId === 'stage')) {
      // Hosting can change in another tab while the owner is choosing a nick.
      // Still allow an offline profile without starting a reconnect loop.
      if (options.hostingSocket && (path === '/api/connect' || body.autoConnect === true)) {
        const current = await hosting(options.hostingSocket)
        check(
          current.enabled,
          'Local IRC is off. Enable it in Settings → Server hosting first.',
          409,
        )
      }
      // Never trust a browser-supplied WEBIRC address, even on the owner API.
      // Only this owner's reverse proxy can set X-Real-IP on the HTTPS origin.
      body.webircAddress = address
      lastAddress = ''
    }
    if (path === '/api/input') checkPresence(session, body)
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
  return { server, stop, handle, auth, securityChanged: () => events.securityChanged() }
}
