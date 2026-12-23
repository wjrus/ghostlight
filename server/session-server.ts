import { once } from 'node:events'
import { lstat, unlink } from 'node:fs/promises'
import { createServer, type IncomingMessage, type ServerResponse } from 'node:http'
import { connect } from 'node:net'
import type { BridgeOptions } from './bridge.ts'
import { bodyOf, bodyLimit, json } from './json.ts'
import { portableSettings, prepareSettings } from './portable.ts'
import { trial } from './trial.ts'
import { Networks } from './network.ts'
import { SessionEvents } from './session-events.ts'
import type { Store } from './store.ts'
import { check, HttpError, integer, scriptInput, scriptName, targetName } from './validation.ts'

// A crash may leave a socket inode in the private volume. Never unlink a
// healthy listener or start a second set of IRC logins before binding.
async function clearStaleSocket(path: string) {
  const stat = await lstat(path).catch((error: NodeJS.ErrnoException) => {
    if (error.code !== 'ENOENT') throw error
  })
  if (!stat) return
  if (!stat.isSocket()) throw new Error('Unexpected session socket path')
  const probe = connect(path)
  try {
    await once(probe, 'connect', { signal: AbortSignal.timeout(3000) })
    throw new Error('IRC session service is already running')
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== 'ECONNREFUSED') throw error
    const current = await lstat(path)
    if (stat.dev !== current.dev || stat.ino !== current.ino)
      throw new Error('Session socket changed during startup')
    await unlink(path)
  } finally {
    probe.destroy()
  }
}

// Only web can reach this socket. Check the session digest again here
// before changing state, including after waiting for a request body.
export async function startSessions(store: Store, socketPath: string, options: BridgeOptions = {}) {
  let closing = false
  const events: SessionEvents = new SessionEvents(() => networks.state())
  let networks: Networks
  let prepared = false

  function read(path: string, params: URLSearchParams) {
    if (path === '/api/state') return networks.state()
    if (path === '/api/themes') return store.themes()
    if (path === '/api/script')
      return store.script(
        scriptName(params.get('name')),
        params.has('updatedAt') ? integer(Number(params.get('updatedAt')), 1) : undefined,
      )
    if (path === '/api/script-versions')
      return { versions: store.scriptVersions(scriptName(params.get('name'))) }
    if (path === '/api/input-status')
      return { accepted: networks.get(params.get('networkId')).accepted(params.get('sendId')) }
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
    if (path === '/api/local') return networks.local(body)
    if (path === '/api/network') return networks.save(body)
    if (path === '/api/script') {
      const saved = store.saveScript(scriptInput(body), !!options.guestId)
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
    if (path === '/api/privacy') {
      const result = store.historyPolicy.change(session.id, body)
      events.reset()
      return result
    }
    switch (path) {
      case '/api/rename':
        return session.rename(body)
      case '/api/input': {
        const target = targetName(body.target)
        check(
          (body.private === true) === !!store.historyPolicy.get(session.id, target)?.sensitive,
          'Chat privacy changed. Check this chat before sending.',
          409,
        )
        session.input(target, body.text, body.sendId, body.connectedAt)
        break
      }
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
        session.connect(true, body.webircAddress)
        break
      case '/api/restart':
        session.restart(body.connectedAt)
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
    check(!closing, 'Shutting down.', 503)
    const url = new URL(request.url ?? '/', 'http://localhost')
    const path = url.pathname
    if (request.method === 'GET' && path === '/healthz') {
      check(store.sql.get`SELECT 1 FROM owner WHERE id=1`, 'Database unavailable.', 503)
      return json(response, { ok: true })
    }
    const session = request.headers['x-ghostlight-session']
    function requireSession() {
      check(!closing, 'Shutting down.', 503)
      check(typeof session === 'string' && store.active(session), 'Sign in to continue.', 401)
    }
    requireSession()
    // These paths are only reachable over the Unix socket. Reconcile on
    // the next session request too, if web stopped just after COMMIT.
    if (
      prepared &&
      store.sql.get`SELECT 1 FROM sqlite_schema WHERE name='backup_status'` &&
      store.sql.get`SELECT 1 FROM backup_status WHERE restored>0`
    ) {
      networks.adoptRestored()
      prepared = false
    }
    if (request.method === 'GET') {
      if (path === '/portable/export') return json(response, portableSettings(store))
      if (path === '/portable/adopt') return json(response, { ok: true })
      if (path === '/api/events' && url.searchParams.has('private')) {
        const network = networks.get(url.searchParams.get('networkId')).id
        const target = targetName(url.searchParams.get('target'))
        check(
          url.searchParams.get('private') === '1' &&
            store.historyPolicy.get(network, target)?.sensitive &&
            store.isOpen(network, target),
          'This chat is no longer sensitive.',
          409,
        )
        return events.openPrivate(response, network, target)
      }
      if (path === '/api/events') return events.open(response, url.searchParams.get('sync') === '1')
      return json(response, read(path, url.searchParams))
    }
    check(request.method === 'POST', 'Unsupported method.', 405)
    if (path === '/portable/prepare') {
      const body = await bodyOf(request, 4 * 1024 * 1024)
      requireSession()
      const result = prepareSettings(store, body)
      prepared = true
      return json(response, result)
    }
    const body = await bodyOf(request, bodyLimit(path))
    requireSession()
    if (path === '/webirc-address' && options.hostingSocket) {
      networks.rememberAddress(body.address)
      return json(response, { ok: true })
    }
    if (path === '/api/trial') {
      if (options.guestId)
        check(options.member?.() && options.memberLab, 'Script testing unavailable.', 403)
      const result = await trial(body, options.memberLab)
      requireSession()
      return json(response, result)
    }
    if (path === '/api/certificate') {
      const certificate = await networks.certificates.review(body)
      requireSession()
      return json(response, certificate)
    }
    json(response, mutate(path, body))
  }

  await clearStaleSocket(socketPath)
  const server = createServer(
    { requestTimeout: 20_000, headersTimeout: 10_000 },
    (request, response) => {
      void handle(request, response).catch((error: unknown) => {
        if (response.headersSent) return response.destroy()
        if (error instanceof HttpError)
          return json(response, { error: error.message }, error.status)
        console.error(
          'Session request failed.',
          error instanceof Error ? error.name : 'Unknown error',
        )
        json(response, { error: 'The request could not be completed.' }, 500)
      })
    },
  )
  server.maxConnections = 128
  server.listen(socketPath)
  await once(server, 'listening')
  try {
    store.historyPolicy.expire()
    networks = new Networks(store, events, options)
  } catch (error) {
    server.close()
    throw error
  }
  const cleanup = setInterval(() => {
    try {
      if (store.historyPolicy.expire()) events.reset()
    } catch {
      console.error('Could not apply history retention. Will retry.')
    }
  }, 60_000).unref()
  async function stop() {
    clearInterval(cleanup)
    closing = true
    events.stop()
    networks.stop()
    await new Promise<void>((resolve) => server.close(() => resolve()))
  }
  return { stop, networks }
}
