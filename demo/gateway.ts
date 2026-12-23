import { createHash, randomBytes } from 'node:crypto'
import { once } from 'node:events'
import { existsSync, readFileSync, writeFileSync, rmSync } from 'node:fs'
import { createServer, type IncomingMessage, type ServerResponse } from 'node:http'
import { isIP } from 'node:net'
import { connect } from 'node:tls'
import { open, seal } from '../server/seal.ts'
import { createSite } from '../server/http-site.ts'
import { serveLocal } from '../server/local-irc.ts'
import { Accounts } from './accounts.ts'
import { startClient, type Client, type Snapshot } from './client.ts'
import { bodyOf, json } from '../server/json.ts'
import { publicOrigin } from '../server/origin.ts'
import type { Dial } from '../server/transport.ts'
import { deviceName } from '../server/access.ts'
import type { Session } from '../contract.ts'
import { check } from '../server/validation.ts'

const host = 'irc.stage.test'
const port = 6697
const capacity = 16

function address(text: unknown) {
  check(
    typeof text === 'string' && !text.includes('%') && isIP(text),
    'Invalid client address.',
    403,
  )
  if (isIP(text) === 4) return text
  const canonical = new URL('http://[' + text + ']').hostname.slice(1, -1)
  const mapped = /^::ffff:([a-f0-9]+):([a-f0-9]+)$/.exec(canonical)
  if (!mapped) return canonical
  return mapped
    .slice(1)
    .flatMap((x) => [parseInt(x, 16) >> 8, parseInt(x, 16) & 255])
    .join('.')
}

// Forwarding is opt-in. Only an exact, operator-configured proxy may set the
// single client address. Never accept a chain or take an IP from a JSON body.
export function clientAddress(
  request: {
    socket: Pick<IncomingMessage['socket'], 'remoteAddress'>
    headers: IncomingMessage['headers']
  },
  proxy?: string,
) {
  const peer = address(request.socket.remoteAddress)
  if (!proxy) return peer
  check(peer === address(proxy), 'Unexpected proxy.', 403)
  return address(request.headers['x-real-ip'])
}

export function registration(ip: string, password: string, secure: boolean) {
  check(/^[a-f0-9]{64}$/.test(password), 'Invalid stage configuration.', 503)
  const value = address(ip)
  // IRC treats a leading colon as the start of a trailing parameter.
  const literal = value.startsWith(':') ? '0' + value : value
  return (
    'WEBIRC ' +
    password +
    ' ghostlight ' +
    literal +
    ' ' +
    literal +
    (secure ? ' :secure' : '') +
    '\r\n'
  )
}

// The only private destination is fixed in this separate executable. The
// owner's public-address dialer and EPIC5 never see the gateway credential.
function stageDial(ip: string, secure: boolean): Dial {
  return async (destination, signal) => {
    check(
      destination.host === host && destination.port === port && destination.tls,
      'Invalid stage destination.',
    )
    const line = registration(ip, readFileSync('/run/stage/webirc', 'utf8').trim(), secure)
    const endpoint = { host, port, signal }
    const socket = connect({
      ...endpoint,
      servername: host,
      ca: readFileSync('/run/stage/cert.pem'),
      minVersion: 'TLSv1.2',
    })
    try {
      await once(socket, 'secureConnect', { signal: AbortSignal.timeout(8000) })
      socket.write(line)
      return socket
    } catch (error) {
      socket.destroy()
      throw error
    }
  }
}

interface Options {
  path?: string
  keyPath?: string
  stageDial?: typeof stageDial
  control?: string
  signal?: string
}

function storageKey(path: string, keyPath: string) {
  if (path === ':memory:') return randomBytes(32)
  if (!existsSync(keyPath) && !existsSync(path))
    writeFileSync(keyPath, randomBytes(32), { mode: 0o600, flag: 'wx' })
  const key = readFileSync(keyPath)
  check(key.length === 32, 'Invalid Stage storage key.')
  return key
}

export function createStage(
  origin: string,
  publicDir: string | undefined,
  proxy?: string,
  options: Options = {},
) {
  const secure = publicOrigin(origin).protocol === 'https:'
  if (proxy) address(proxy)
  check(!secure || proxy, 'An HTTPS stage requires an explicit trusted proxy.')
  const path = options.path ?? ':memory:'
  const key = storageKey(path, options.keyPath ?? path + '.key')
  const accounts = new Accounts(path)
  function encode(name: string, snapshot: Snapshot) {
    return seal(key, 'stage:' + name.toLowerCase(), JSON.stringify(snapshot)).toString('base64')
  }
  function decode(name: string, raw: string): Snapshot {
    return JSON.parse(open(key, 'stage:' + name.toLowerCase(), Buffer.from(raw, 'base64')))
  }
  const clients = new Set<Client>()
  const sessions = new Map<string, Client>()
  const expiry = new Map<Client, NodeJS.Timeout>()
  const pending = new Set<Promise<unknown>>()
  const starts: number[] = []
  const cookieName = secure ? '__Host-ghostlight-stage' : 'ghostlight-stage'
  const cookie = new RegExp('(?:^|; *)' + cookieName + '=([a-f0-9]{64})(?:;|$)')
  const flags = '; Path=/; HttpOnly; SameSite=Strict' + (secure ? '; Secure' : '')
  const settings = accounts.settings() ?? { enabled: !options.control, signup: !options.control }
  const state = (client?: Client, hash = ''): Session => ({
    authenticated: !!client,
    needsSetup: false,
    idle: client?.web.auth.access.remaining(hash) || undefined,
    stage: {
      ...settings,
      localOnly: true,
      networkId: 'stage',
      identity: client?.identity,
      account: client?.account,
    },
  })
  function workspace(client: Client, name: string) {
    return seal(key, 'workspace:' + name, client.database().toString('base64'))
  }
  function save(client: Client, active = true) {
    const name = client.account
    if (!name) return
    accounts.save(name, encode(name, client.snapshot(active)), active, workspace(client, name))
    client.saved()
  }
  function release(client: Client) {
    for (const [hash, peer] of sessions) if (peer === client) sessions.delete(hash)
    clearTimeout(expiry.get(client))
    expiry.delete(client)
    client.detach()
  }
  function track<T>(promise: Promise<T>) {
    pending.add(promise)
    const done = () => pending.delete(promise)
    promise.then(done, done)
    return promise
  }
  function stop(client: Client, pause = false) {
    if (!clients.has(client)) return
    release(client)
    save(client, !pause)
    clients.delete(client)
    return track(client.stop())
  }
  function assign(
    client: Client,
    res: ServerResponse,
    event: 'Signed in' | 'Account created' | 'Password changed',
  ) {
    release(client)
    const token = randomBytes(32).toString('hex')
    const hash = createHash('sha256').update(token).digest('hex')
    if (client.account) {
      const password = accounts.hash(client.account)
      client.store.sql.run`UPDATE owner SET password=${password} WHERE id=1`
      expiry.set(client, setTimeout(() => release(client), 7 * 24 * 3600_000).unref())
    }
    client.web.auth.access.issue(hash, deviceName(res.req.headers['user-agent']), event)
    sessions.set(hash, client)
    res.setHeader('Set-Cookie', cookieName + '=' + token + flags)
    return json(res, state(client, hash))
  }
  let starting = 0
  let changing = false
  let shuttingDown = false
  async function start(ip: string, account?: string, profile?: Snapshot) {
    check(clients.size + starting < capacity, 'The stage is full. Try again shortly.', 429)
    starting++
    try {
      const encrypted = account && accounts.workspace(account)
      const database =
        profile?.key && account
          ? Buffer.from(open(key, 'workspace:' + account, encrypted), 'base64')
          : undefined
      const client: Client = await startClient({
        ip,
        account,
        state: profile,
        database,
        origin,
        stageDial: (address) => (options.stageDial ?? stageDial)(address, secure),
        expire: () => {
          void stop(client)
        },
      })
      clients.add(client)
      if (shuttingDown || !settings.enabled) {
        await stop(client)
        check(false, 'The server is closed.', 503)
      }
      return client
    } finally {
      starting--
    }
  }
  async function resume() {
    if (!settings.enabled) return
    for (const { name, snapshot } of accounts.resume()) {
      const profile = decode(name, snapshot)
      await start(address(profile.ip), name, profile)
    }
  }

  // No default forwarding. New owner endpoints, script loaders, network
  // configuration, preview fetchers and restore paths are private by default.
  const reads = new Set([
    'state',
    'themes',
    'history',
    'search',
    'input-status',
    'events',
    'stream-key',
    'watches',
    'personal',
    'reading',
    'push',
  ])
  const writes = new Set([
    'preferences',
    'themes',
    'input',
    'query',
    'close',
    'join',
    'part',
    'read',
    'connect',
    'disconnect',
    'privacy',
    'private-stream',
    'watches',
    'personal',
    'reading',
  ])
  const ready = resume()
  const site = createSite(
    { origin, publicDir },
    () => ready,
    async (req, res, url) => {
      await ready
      const post = req.method === 'POST'
      check(post || req.method === 'GET', 'Unsupported request.', 405)
      const active = () =>
        check(!shuttingDown && !res.destroyed && !changing, 'Server unavailable.', 503)
      active()
      const ip = clientAddress(req, proxy)
      const token = cookie.exec(req.headers.cookie ?? '')?.[1] ?? ''
      const hash = createHash('sha256').update(token).digest('hex')
      let client = sessions.get(hash)
      if (client && (client.ip !== ip || !client.store.active(hash))) {
        if (client.account) release(client)
        else await stop(client)
        client = undefined
      }
      const path = url.pathname.slice('/api/'.length)
      check(url.pathname.startsWith('/api/'), 'Not found.', 404)
      if (!post && path === 'session') return json(res, state(client, hash))
      check(settings.enabled, 'The server is closed.', 403)
      if (post && (path === 'guest' || path === 'login')) {
        const body = await bodyOf(req, 4096)
        active()
        check(!client, 'You are already signed in.', 409)
        if (path === 'guest') {
          const now = Date.now()
          while (starts.length && now - starts[0] >= 60000) starts.shift()
          check(starts.length < 24, 'Please wait a moment before joining again.', 429)
          starts.push(now)
          const guest = await track(start(ip))
          active()
          return assign(guest, res, 'Signed in')
        }
        const { name, snapshot } = await accounts.login(ip, body.name, body.password)
        active()
        check(settings.enabled, 'The server is closed.', 403)
        let current = [...clients].find((peer) => peer.account === name)
        if (!current) current = await track(start(ip, name, decode(name, snapshot)))
        active()
        current.move(ip)
        save(current)
        return assign(current, res, 'Signed in')
      }

      check(client, 'Sign in to continue.', 401)
      const identity =
        path === 'events' ? url.searchParams.get('identity') : req.headers['x-ghostlight-identity']
      check(identity === client.identity, 'This workspace has changed. Reload to continue.', 401)
      url.searchParams.delete('identity')
      const valid = () => {
        active()
        check(sessions.get(hash) === client && client.store.active(hash), 'Sign in again.', 401)
      }
      if (post && ['logout', 'activity', 'signup', 'password'].includes(path)) {
        const body = await bodyOf(req, 4096)
        valid()
        if (path === 'logout') {
          if (client.account && body.disconnect !== true) release(client)
          else await stop(client, true)
          res.setHeader('Set-Cookie', cookieName + '=; Max-Age=0' + flags)
          return json(res, state())
        }
        if (path === 'activity') {
          client.web.auth.access.touch(hash)
          return json(res, state(client, hash))
        }
        if (path === 'signup') {
          check(!client.account, 'You already have an account.', 409)
          check(settings.signup, 'Signups are paused.', 403)
          const { name } = await accounts.register(
            ip,
            body.name,
            body.password,
            () => {
              valid()
              check(settings.signup, 'Signups are paused.', 403)
              check(client.stage.snapshot().status === 'online', 'Wait for IRC to connect.', 409)
              return encode(String(body.name), client.snapshot(true))
            },
            (name) => workspace(client, name),
          )
          client.promote(name)
          return assign(client, res, 'Account created')
        }
        check(client.account, 'Sign up first.', 403)
        await accounts.changePassword(
          ip,
          client.account,
          body.currentPassword,
          body.password,
          valid,
        )
        return assign(client, res, 'Password changed')
      }
      // The original browser cookie never enters another user's Auth instance.
      req.headers.cookie = (secure ? '__Host-' : '') + 'ghostlight=' + token
      if (path === 'security') {
        check(client.account, 'Sign up first.', 403)
        if (post) return accounts.authenticate(ip, () => client.web.handle(req, res, url))
        return json(
          res,
          client.web.auth.access.info(hash, false, () => false),
        )
      }
      check((post ? writes : reads).has(path), 'Only the local IRC server is available.', 403)
      if (path === 'events') client.watch(res)
      return client.web.handle(req, res, url)
    },
  )

  const flush = setInterval(() => {
    for (const client of clients) {
      if (!client.account || !client.dirty) continue
      try {
        save(client)
      } catch {
        console.error('Could not save a workspace. Will retry.')
      }
    }
  }, 2000).unref()

  // Only the private owner services mount this socket. Web can update two
  // switches and IRC can attach to the fixed local endpoint. Neither sends
  // credentials, browser cookies or connections to any other network.
  const control = options.control
  let disconnectOwner: (() => void) | undefined
  const admin =
    control &&
    createServer(async (req, res) => {
      try {
        await ready
        check(req.url === '/hosting' && !changing && !shuttingDown, 'Unavailable.', 503)
        if (req.method === 'POST') {
          const { enabled, signup } = await bodyOf(req, 1024)
          check(typeof enabled === 'boolean' && typeof signup === 'boolean', 'Invalid settings.')
          check(!changing && !shuttingDown, 'Busy.', 409)
          changing = true
          try {
            const changed = settings.enabled !== enabled
            accounts.configure(enabled, signup)
            Object.assign(settings, { enabled, signup })
            if (changed && !enabled) {
              disconnectOwner?.()
              await Promise.all([...clients].map((client) => stop(client)))
              rmSync((options.signal ?? control) + '/active', { force: true })
            } else if (changed) {
              writeFileSync((options.signal ?? control) + '/active', '1')
              await resume()
            }
          } finally {
            changing = false
          }
        } else check(req.method === 'GET', 'Unsupported request.', 405)
        json(res, { ...settings, clients: clients.size, url: new URL('/chat', origin).href })
      } catch {
        json(res, { error: 'Hosting unavailable.' }, 503)
      }
    })
  if (control && admin) {
    if (settings.enabled) writeFileSync((options.signal ?? control) + '/active', '1')
    else rmSync((options.signal ?? control) + '/active', { force: true })
    rmSync(control + '/hosting.sock', { force: true })
    disconnectOwner = serveLocal(
      admin,
      () => settings.enabled && !shuttingDown,
      (ip) => (options.stageDial ?? stageDial)(address(ip), secure),
    )
    admin.listen(control + '/hosting.sock')
  }
  return {
    server: site.server,
    ready,
    close: async () => {
      shuttingDown = true
      clearInterval(flush)
      disconnectOwner?.()
      if (admin) admin.close()
      const closing = site.close()
      await Promise.allSettled([ready, ...pending])
      await Promise.all([...clients].map((client) => stop(client)))
      await closing
      accounts.close()
    },
  }
}

if (import.meta.main) {
  process.umask(0o077)
  const stage = createStage(
    process.env.ORIGIN ?? 'http://127.0.0.1:8788',
    'public',
    process.env.TRUSTED_PROXY,
    {
      path: '/data/stage.sqlite',
      keyPath: '/keys/stage.key',
      signal: '/run/signal',
      control: process.env.HOSTING === '1' ? '/run/hosting' : undefined,
    },
  )
  await stage.ready
  stage.server.listen(8080, '0.0.0.0')
  process.once('SIGTERM', () => void stage.close())
  process.once('SIGINT', () => void stage.close())
}
