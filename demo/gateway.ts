import { createHash, randomBytes } from 'node:crypto'
import { once } from 'node:events'
import { existsSync, readFileSync, writeFileSync, rmSync } from 'node:fs'
import { createServer, request, type IncomingMessage, type ServerResponse } from 'node:http'
import { isIP } from 'node:net'
import { dirname, join } from 'node:path'
import { connect } from 'node:tls'
import { validHost, validNick } from '../irc-rules.ts'
import { open, seal } from '../server/seal.ts'
import { createSite } from '../server/http-site.ts'
import { previewRequest, servePreview, type WebOptions } from '../server/http.ts'
import { memberPreviews } from '../server/previews.ts'
import { serveSharedFile } from '../server/app.ts'
import { announcementText, memberFeatures, serverIdentity } from '../server/hosting.ts'
import { serveLocal } from '../server/local-irc.ts'
import { Accounts } from './accounts.ts'
import { announce } from './announcements.ts'
import { MemberSharing } from './sharing.ts'
import { moderation } from './moderation.ts'
import {
  memberScripts,
  startClient,
  type BrowserSession,
  type Client,
  type Snapshot,
} from './client.ts'
import { bodyOf, json } from '../server/json.ts'
import { publicOrigin } from '../server/origin.ts'
import type { Dial } from '../server/transport.ts'
import { deviceName } from '../server/access.ts'
import {
  ircDaemons,
  peerPath,
  type IrcDaemon,
  type Session,
  type ServerIdentity,
} from '../contract.ts'
import { signalDaemon, signalIdentity, waitForDaemon, waitForIdentity } from './daemon.ts'
import { directServer, type DirectGuest } from './direct.ts'
import { check, HttpError } from '../server/validation.ts'

const host = 'irc.stage.test'
const port = 6697
const capacity = 16
const maxDevices = 16

// Rebuild the request for the peer socket. Neither the caller nor any
// submitted field can select a path, socket, or owner command.
async function forwardPeer(control: string, host: string, message: Record<string, unknown>) {
  const req = request({
    socketPath: control + '/friend-peer.sock',
    path: peerPath,
    method: 'POST',
    agent: false,
    signal: AbortSignal.timeout(5000),
    headers: { Host: host, 'Content-Type': 'application/json' },
  })
  try {
    const ready = once(req, 'response')
    req.end(JSON.stringify(message))
    const [response] = (await ready) as [IncomingMessage]
    if (response.statusCode !== 200) {
      response.resume()
      throw new HttpError(response.statusCode === 429 ? 429 : 400, 'Peer request rejected.')
    }
    return await bodyOf(response, 64 * 1024)
  } catch (error) {
    if (error instanceof HttpError) throw error
    throw new HttpError(503, 'Server linking unavailable.')
  } finally {
    req.destroy()
  }
}

function advertisedName(runtime: string) {
  try {
    const name = readFileSync(runtime + '/server-name', 'utf8').trim()
    check(
      name.length <= 63 && name === name.toLowerCase() && validHost(name),
      'Invalid server name.',
      503,
    )
    return name
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return
    throw error
  }
}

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

interface Options extends Pick<WebOptions, 'fetchPreview' | 'fetchPage'> {
  memberLab?: string
  path?: string
  keyPath?: string
  stageDial?: typeof stageDial
  control?: string
  ownerLogin?: boolean
  signal?: string
  runtime?: string
  daemon?: IrcDaemon
  direct?: string
  directHost?: string
  directPort?: number
  directListen?: { host: string; port: number }
  friends?: boolean
  friendStatus?: string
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
  const website = !!publicDir && existsSync(publicDir + '/index.html')
  if (proxy) address(proxy)
  check(!secure || proxy, 'An HTTPS stage requires an explicit trusted proxy.')
  const path = options.path ?? ':memory:'
  const key = storageKey(path, options.keyPath ?? path + '.key')
  const accounts = new Accounts(path)
  const previews = memberPreviews(origin, options.fetchPreview, options.fetchPage)
  const sharing =
    path === ':memory:'
      ? undefined
      : new MemberSharing(join(dirname(path), 'shared'), key, accounts)
  const pushIdentity =
    secure && path !== ':memory:'
      ? accounts.pushIdentity((options.keyPath ?? path + '.key') + '.push')
      : undefined
  function encode(name: string, snapshot: Snapshot) {
    return seal(key, 'stage:' + name.toLowerCase(), JSON.stringify(snapshot)).toString('base64')
  }
  function decode(name: string, raw: string): Snapshot {
    return JSON.parse(open(key, 'stage:' + name.toLowerCase(), Buffer.from(raw, 'base64')))
  }
  const clients = new Set<Client>()
  const guests = new Set<DirectGuest>()
  const seats = () => clients.size + guests.size
  function nativeNick(name: string, except?: DirectGuest | Client) {
    const key = name.toLowerCase()
    return [...guests].some(
      (peer) =>
        peer !== except &&
        (peer.nick?.toLowerCase() === key || peer.pending?.toLowerCase() === key),
    )
  }
  function inUse(name: string, except?: Client | DirectGuest) {
    return (
      nativeNick(name, except) ||
      [...clients].some(
        (peer) =>
          peer !== except && peer.stage.snapshot().currentNick.toLowerCase() === name.toLowerCase(),
      )
    )
  }
  const sessions = new Map<string, BrowserSession>()
  const pending = new Set<Promise<unknown>>()
  const starts: number[] = []
  const cookieName = secure ? '__Host-ghostlight-stage' : 'ghostlight-stage'
  const cookie = new RegExp('(?:^|; *)' + cookieName + '=([a-f0-9]{64})(?:;|$)')
  const flags = '; Path=/; HttpOnly; SameSite=Strict' + (secure ? '; Secure' : '')
  const control = options.control
  const signal = options.signal ?? control
  let identity = accounts.identity()
  let announcingUntil = 0
  let updatingIdentity = false
  const settings = {
    memberFeatures: accounts.memberFeatures(),
    ...(accounts.settings() ?? {
      enabled: !control,
      signup: !control,
      daemon: options.daemon ?? 'unrealircd',
      direct: false,
    }),
  }
  if (!control && options.daemon) settings.daemon = options.daemon
  const linking = () =>
    options.friends || (!!options.friendStatus && existsSync(options.friendStatus + '/linking'))
  if (options.friends && settings.daemon !== 'unrealircd') {
    accounts.close()
    throw new Error('Choose UnrealIRCd before enabling server links.')
  }
  async function select(daemon?: IrcDaemon) {
    if (control && signal) signalDaemon(signal, daemon)
    if (options.runtime) await waitForDaemon(options.runtime, daemon)
  }
  async function updateIdentity(next: ServerIdentity) {
    const reload =
      signal &&
      (next.networkName !== identity.networkName ||
        next.channel !== identity.channel ||
        next.motd !== identity.motd)
    updatingIdentity = true
    try {
      if (reload && signal) {
        const marker = signalIdentity(signal, next)
        if (options.runtime && settings.enabled) await waitForIdentity(options.runtime, marker)
      }
      check(!shuttingDown, 'Unavailable.', 503)
      accounts.configureIdentity(next)
    } catch (error) {
      if (reload && signal) signalIdentity(signal, identity)
      throw error
    } finally {
      updatingIdentity = false
    }
    const renamed = identity.networkName !== next.networkName
    identity = next
    if (renamed) for (const client of clients) client.stage.stageIdentityChanged()
  }
  let memberLab: string | undefined
  const state = (client?: Client, hash = ''): Session => ({
    authenticated: !!client,
    needsSetup: false,
    idle: client?.web.auth.access.remaining(hash) || undefined,
    stage: {
      serverIdentity: {
        networkName: identity.networkName,
        channel: identity.channel,
        welcome: identity.welcome,
      },
      enabled: settings.enabled,
      signup: settings.signup,
      localOnly: true,
      ownerLogin: (control && options.ownerLogin) || undefined,
      website: website || undefined,
      friends: linking() || undefined,
      networkId: 'stage',
      identity: client?.identity,
      account: client?.account,
      shareId:
        settings.memberFeatures.uploads || settings.memberFeatures.pastes
          ? client?.shareId
          : undefined,
      features: client?.account ? settings.memberFeatures : undefined,
      scripts: client?.account && memberLab ? true : undefined,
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
  function release(client: Client, hash?: string) {
    if (hash) sessions.delete(hash)
    else {
      for (const [id, peer] of sessions) if (peer.client === client) sessions.delete(id)
    }
    client.detach(hash)
  }
  function track<T>(promise: Promise<T>) {
    pending.add(promise)
    const done = () => pending.delete(promise)
    promise.then(done, done)
    return promise
  }
  async function finish(client: Client, pause: boolean) {
    try {
      release(client)
      save(client, !pause)
    } finally {
      // A storage failure must never keep a kicked connection alive.
      await client.stop()
    }
  }
  function stop(client: Client, pause = false) {
    if (clients.delete(client)) return track(finish(client, pause))
  }
  async function stopAll() {
    // Revoke every browser and finish every cleanup before reporting a failed save.
    const results = await Promise.allSettled([...clients].map((client) => stop(client)))
    check(
      results.every((result) => result.status === 'fulfilled'),
      'Could not close all workspaces.',
      503,
    )
  }
  const panel = moderation(accounts, key, clients, sessions, stop, guests)
  function assign(
    client: Client,
    res: ServerResponse,
    event: 'Signed in' | 'Account created' | 'Password changed',
  ) {
    check(clients.has(client), 'This session has ended.', 401)
    // Logging into an existing account attaches another browser to its one
    // IRC connection. Promotion and password changes rotate every credential.
    if (event !== 'Signed in') release(client)
    const token = randomBytes(32).toString('hex')
    const hash = createHash('sha256').update(token).digest('hex')
    if (client.account) {
      const password = accounts.hash(client.account)
      client.store.sql.run`UPDATE owner SET password=${password} WHERE id=1`
      // Bound forgotten browser cookies without locking a member out.
      const devices = [...sessions].filter(
        ([id, peer]) => peer.client === client && client.store.active(id),
      )
      if (devices.length >= maxDevices) release(client, devices[0][0])
    }
    client.web.auth.access.issue(hash, deviceName(res.req.headers['user-agent']), event)
    sessions.set(hash, { client, address: client.address })
    if (client.account && event === 'Signed in') client.web.securityChanged()
    res.setHeader('Set-Cookie', cookieName + '=' + token + flags)
    return json(res, state(client, hash))
  }
  function checkStartRate() {
    const now = Date.now()
    while (starts.length && now - starts[0] >= 60000) starts.shift()
    check(starts.length < 24, 'Please wait a moment before joining again.', 429)
    return now
  }
  let starting = 0
  const startingAccounts = new Set<string>()
  let changing = false
  let shuttingDown = false
  async function start(
    ip: string,
    account?: string,
    profile?: Snapshot,
    guestNick?: string,
    validate?: () => void,
  ) {
    check(seats() + starting < capacity, 'The stage is full. Try again shortly.', 429)
    if (account) {
      check(!startingAccounts.has(account), 'This account is already connecting.', 409)
      startingAccounts.add(account)
    }
    starting++
    try {
      const encrypted = account && accounts.workspace(account)
      const database =
        profile?.key && account
          ? Buffer.from(open(key, 'workspace:' + account, encrypted), 'base64')
          : undefined
      const client: Client = await startClient({
        identity: () => identity,
        previews,
        sharing,
        memberLab,
        features: () => settings.memberFeatures,
        pushIdentity,
        ip,
        account,
        state: profile,
        guestNick,
        allowNick: (name, owner) => accounts.allowNick(name, owner) && !nativeNick(name),
        nickInUse: inUse,
        database,
        origin,
        stageDial: (address) => (options.stageDial ?? stageDial)(address, secure),
        expire: () => {
          void stop(client)
        },
      })
      // A ban or guest kick can arrive while the private workspace starts.
      // Never publish or resume a workspace that failed its final check.
      try {
        check(!shuttingDown && settings.enabled, 'The server is closed.', 503)
        if (panel.blocked(ip) || (account && accounts.banned(account))) {
          if (account) accounts.pause(account)
          throw new HttpError(403, 'Access denied.')
        }
        validate?.()
      } catch (error) {
        await client.stop()
        throw error
      }
      if (account) panel.started(account)
      clients.add(client)
      return client
    } finally {
      starting--
      if (account) startingAccounts.delete(account)
    }
  }
  async function resume() {
    if (!settings.enabled) return
    for (const { name, snapshot } of accounts.resume()) {
      const profile = decode(name, snapshot)
      const ip = address(profile.ip)
      if (panel.blocked(ip)) accounts.pause(name)
      else await start(ip, name, profile)
    }
  }

  // Forward only specific member operations, never network or host controls.
  const scriptReads = new Set(['script', 'script-versions'])
  const scriptWrites = new Set(['script', 'delete-script', 'load', 'trial', 'restart'])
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
  // Load the optional public certificate before starting the daemon or
  // resuming any saved accounts. A bad mount must never open a plaintext port.
  let direct: ReturnType<typeof directServer> | undefined
  const directHost = options.directHost || undefined
  const directPort = options.directPort ?? port
  if (options.direct) {
    try {
      check(!directHost || validHost(directHost), 'Invalid direct IRC hostname.')
      check(
        !control || (Number.isInteger(directPort) && directPort > 0 && directPort <= 65535),
        'Invalid direct IRC port.',
      )
      direct = directServer(
        options.direct,
        {
          guests,
          lobby: () => identity.channel,
          admit(peer) {
            const ip = address(peer)
            check(
              settings.enabled && settings.direct && !shuttingDown && !changing,
              'The server is closed.',
            )
            check(!panel.blocked(ip), 'Access denied.')
            check(seats() + starting < capacity, 'The stage is full.')
            starts.push(checkStartRate())
            return ip
          },
          dial: (ip) => (options.stageDial ?? stageDial)(ip, true),
          available: (name, peer) => accounts.allowNick(name) && !inUse(name, peer),
        },
        options.directListen ?? { host: '127.0.0.1', port: 0 },
        directHost,
      )
    } catch {
      if (!control) {
        accounts.close()
        throw new Error('Check the direct IRC certificate and private key.')
      }
      console.error('Direct IRC unavailable. Check the TLS files, hostname and port.')
    }
  }
  // The standalone overlay opts in. Managed installations additionally
  // require the owner's saved choice, including on upgrade.
  settings.direct = !!direct && (!control || settings.direct)
  if (control && signal) signalIdentity(signal, identity)
  const ready = select(settings.enabled ? settings.daemon : undefined).then(async () => {
    await sharing?.prune()
    if (options.memberLab && (await memberScripts(options.memberLab))) memberLab = options.memberLab
    await resume()
    if (!shuttingDown && settings.enabled && settings.direct) {
      try {
        await direct?.start()
      } catch (error) {
        if (!control) throw error
        settings.direct = false
        console.error('Direct IRC unavailable. Check the listener and TLS files.')
      }
    }
  })
  const site = createSite(
    {
      origin,
      publicDir,
      memberFile: async (request, response, url) => {
        await ready
        const files = sharing?.find(url.pathname)
        check(settings.enabled && files && !accounts.banned(files.account), 'File not found.', 404)
        return serveSharedFile(request, response, url, {
          shareId: files.shareId,
          uploads: settings.memberFeatures.uploads ? files.uploads : undefined,
          pastes: settings.memberFeatures.pastes ? files.pastes : undefined,
        })
      },
      peerMessage:
        control && options.friendStatus
          ? async (message) => {
              check(
                linking() && settings.daemon === 'unrealircd',
                'Server linking unavailable.',
                404,
              )
              return forwardPeer(control, new URL(origin).host, message)
            }
          : undefined,
    },
    () => ready,
    async (req, res, url) => {
      await ready
      const post = req.method === 'POST'
      const preview = previewRequest(req.method, url)
      const playback = preview?.video !== undefined
      check(post || req.method === 'GET' || playback, 'Unsupported request.', 405)
      const ip = clientAddress(req, proxy)
      // A blocked public address still needs the anonymous entrance and the
      // link to the independent owner sign-in on a shared domain.
      if (!post && url.pathname === '/api/session' && panel.blocked(ip)) return json(res, state())
      const active = () => {
        check(!shuttingDown && !res.destroyed && !changing, 'Server unavailable.', 503)
        check(!panel.blocked(ip), 'Access denied.', 403)
      }
      active()
      const token = cookie.exec(req.headers.cookie ?? '')?.[1] ?? ''
      const hash = createHash('sha256').update(token).digest('hex')
      const browser = sessions.get(hash)
      let client = browser?.client
      if (client && !client.store.active(hash)) {
        if (client.account) release(client, hash)
        else await stop(client)
        client = undefined
      }
      const path = url.pathname.slice('/api/'.length)
      check(url.pathname.startsWith('/api/'), 'Not found.', 404)
      if (!post && path === 'session') {
        if (client && browser) {
          client.rememberAddress(ip)
          browser.address = ip
        }
        return json(res, state(client, hash))
      }
      check(settings.enabled, 'The server is closed.', 403)
      if (post && path === 'register') {
        // Register directly from the entrance. No temporary IRC connection
        // or browser-supplied workspace is needed. Check capacity again at
        // commit time, after password hashing.
        check(
          !client && !req.headers['x-ghostlight-identity'],
          'Sign up from your guest chat.',
          409,
        )
        check(settings.signup, 'Signups are paused.', 403)
        const body = await bodyOf(req, 4096)
        const available = () => {
          active()
          check(settings.enabled && settings.signup, 'Signups are paused.', 403)
          check(seats() + starting < capacity, 'The stage is full. Try again shortly.', 429)
        }
        available()
        checkStartRate()
        const { name } = await track(
          accounts.register(ip, body.name, body.password, (name) => {
            available()
            check(!inUse(name), 'That nickname is in use.', 409)
            checkStartRate()
            return encode(name, { ip })
          }),
        )
        starts.push(Date.now())
        const member = await track(start(ip, name))
        active()
        save(member)
        return assign(member, res, 'Account created')
      }
      if (post && (path === 'guest' || path === 'login')) {
        const body = await bodyOf(req, 4096)
        active()
        check(!client || (path === 'login' && !client.account), 'You are already signed in.', 409)
        const verifyGuest = () => {
          if (!client) return
          check(
            sessions.get(hash)?.client === client &&
              !client.account &&
              client.store.active(hash) &&
              req.headers['x-ghostlight-identity'] === client.identity,
            'This workspace has changed. Reload to continue.',
            401,
          )
        }
        verifyGuest()
        if (path === 'guest') {
          const now = checkStartRate()
          const nick = body.nick
          if (nick !== undefined) {
            check(typeof nick === 'string' && validNick(nick), 'Choose a valid IRC nickname.')
            check(
              accounts.allowNick(nick),
              'That nickname is reserved. Try another or sign in.',
              409,
            )
            check(!inUse(nick), 'That nickname is in use. Try another.', 409)
          }
          starts.push(now)
          const guest = await track(start(ip, undefined, undefined, nick))
          active()
          return assign(guest, res, 'Signed in')
        }
        const { name, snapshot } = await track(accounts.login(ip, body.name, body.password))
        active()
        check(settings.enabled, 'The server is closed.', 403)
        verifyGuest()
        let current = [...clients].find((peer) => peer.account === name)
        if (!current)
          current = await track(start(ip, name, decode(name, snapshot), undefined, verifyGuest))
        active()
        verifyGuest()
        current.rememberAddress(ip)
        save(current)
        // Discard guest data only after a successful login. Never merge
        // guest chats or preferences into somebody's existing account.
        if (client) void stop(client)
        return assign(current, res, 'Signed in')
      }

      check(client && browser, 'Sign in to continue.', 401)
      const identity =
        path === 'events' ? url.searchParams.get('identity') : req.headers['x-ghostlight-identity']
      // A native media element supplies the ticket and session cookie, but
      // cannot attach the workspace header. Only playback has this exception.
      check(
        identity === client.identity || (playback && identity === undefined),
        'This workspace has changed. Reload to continue.',
        401,
      )
      if (!playback) {
        client.rememberAddress(ip)
        browser.address = ip
      }
      url.searchParams.delete('identity')
      const valid = () => {
        active()
        check(
          sessions.get(hash)?.client === client && client.store.active(hash),
          'Sign in again.',
          401,
        )
      }
      if (preview) {
        // Bind each ticket to this Stage session alone, never a second
        // cookie (e.g. the owner's) that happens to share the hostname.
        req.headers.cookie = cookieName + '=' + token
        return servePreview(client.previews(), req, res, preview, async () => {
          valid()
          check(settings.memberFeatures.previews, 'Member previews are disabled.', 403)
          return true
        })
      }
      if (post && ['logout', 'activity', 'signup', 'password'].includes(path)) {
        const body = await bodyOf(req, 4096)
        valid()
        if (path === 'logout') {
          if (client.account && body.disconnect !== true) release(client, hash)
          else {
            if (client.account) accounts.pause(client.account)
            await stop(client, true)
          }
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
          const { name } = await track(
            accounts.register(
              ip,
              body.name,
              body.password,
              (name) => {
                valid()
                check(!inUse(name, client), 'That nickname is in use.', 409)
                check(settings.signup, 'Signups are paused.', 403)
                check(client.stage.snapshot().status === 'online', 'Wait for IRC to connect.', 409)
                return encode(name, client.snapshot(true))
              },
              (name) => workspace(client, name),
            ),
          )
          client.promote(name)
          panel.started(name)
          return assign(client, res, 'Account created')
        }
        check(client.account, 'Sign up first.', 403)
        await track(
          accounts.changePassword(ip, client.account, body.currentPassword, body.password, valid),
        )
        return assign(client, res, 'Password changed')
      }
      // The original browser cookie never enters another user's Auth instance.
      req.headers.cookie = (secure ? '__Host-' : '') + 'ghostlight=' + token
      if (path === 'security') {
        check(client.account, 'Sign up first.', 403)
        if (post) return accounts.authenticate(ip, () => client.web.handle(req, res, url))
        return client.web.handle(req, res, url)
      }
      if (path === 'push') {
        check(client.account, 'Sign up first.', 403)
        if (!post && !settings.memberFeatures.push)
          return json(res, { publicKey: '', enabled: false })
        check(settings.memberFeatures.push, 'The host has disabled Web Push.', 403)
        return client.web.handle(req, res, url)
      }
      const images = post ? path === 'upload' || path === 'expire-upload' : path === 'uploads'
      const text = post ? path === 'paste' || path === 'expire-paste' : path === 'pastes'
      if (images || text) {
        check(client.account && client.shareId, 'Sign up first.', 403)
        check(
          images ? settings.memberFeatures.uploads : settings.memberFeatures.pastes,
          'The host has disabled sharing these files.',
          403,
        )
        return client.web.handle(req, res, url)
      }
      const script = memberLab && client.account && (post ? scriptWrites : scriptReads).has(path)
      check(
        script || (post ? writes : reads).has(path),
        'Only the local IRC server is available.',
        403,
      )
      if (path === 'events') client.watch(res)
      return client.web.handle(req, res, url)
    },
  )

  const cleanup = setInterval(
    () => {
      if (sharing) void track(sharing.prune())
    },
    60 * 60 * 1000,
  ).unref()
  const flush = setInterval(() => {
    // Access owns each browser's absolute and idle deadlines. Discard its
    // routing entry and address after expiry or device revocation too.
    for (const [hash, { client }] of sessions) {
      try {
        if (!client.store.active(hash)) release(client, hash)
      } catch {
        console.error('Could not check a browser session. Will retry.')
      }
    }
    for (const client of clients) {
      if (!client.account || !client.dirty) continue
      try {
        save(client)
      } catch {
        console.error('Could not save a workspace. Will retry.')
      }
    }
  }, 2000).unref()

  // Only the private owner services mount this socket. The browser can
  // choose a supported daemon but cannot specify a command or destination.
  let disconnectOwner: (() => void) | undefined
  const admin =
    control &&
    createServer(async (req, res) => {
      try {
        await ready
        if (req.url === '/moderation') {
          check(req.method === 'POST' || req.method === 'GET', 'Unsupported request.', 405)
          const change = req.method === 'POST' ? await bodyOf(req, 1024) : undefined
          check(!changing && !shuttingDown, 'Unavailable.', 503)
          if (change) await track(panel.change(change))
          return json(res, panel.list())
        }
        check(req.url === '/hosting' && !changing && !shuttingDown, 'Unavailable.', 503)
        const change = req.method === 'POST' ? await bodyOf(req, 32 * 1024) : undefined
        check(!changing && !shuttingDown && !(change && updatingIdentity), 'Busy.', 409)
        if (change?.action === 'identity') {
          await track(updateIdentity(serverIdentity(change.identity)))
        } else if (change?.action === 'announce') {
          const message = announcementText(change.message)
          const ip = address(change.address)
          check(settings.enabled, 'Local IRC is off.', 409)
          const name = options.runtime && advertisedName(options.runtime)
          check(name, 'Missing server name.', 503)
          check(Date.now() >= announcingUntil, 'Please wait before announcing again.', 429)
          announcingUntil = Date.now() + 60000
          await track(announce(control, ip, settings.daemon, name, message))
        } else if (change?.action === 'features') {
          const features = memberFeatures(change.features)
          check(!changing && !shuttingDown, 'Busy.', 409)
          accounts.configureFeatures(features)
          settings.memberFeatures = features
          for (const client of clients) {
            if (!features.previews) client.clearPreviews()
            if (client.account) client.web.securityChanged()
          }
        } else if (change) {
          check(change.action === undefined, 'Unsupported hosting action.')
          const {
            enabled,
            signup,
            direct: native = settings.direct,
            daemon: requested = settings.daemon,
          } = change
          const daemon = ircDaemons.find((id) => id === requested)
          check(daemon, 'Invalid server selection.')
          check(!linking() || daemon === 'unrealircd', 'Server links require UnrealIRCd.', 409)
          check(daemon === settings.daemon || !settings.enabled, 'Stop the server first.', 409)
          check(
            typeof enabled === 'boolean' &&
              typeof signup === 'boolean' &&
              typeof native === 'boolean',
            'Invalid settings.',
          )
          check(!native || direct, 'Direct IRC is unavailable.', 503)
          check(!changing && !shuttingDown, 'Busy.', 409)
          changing = true
          try {
            const changed = settings.enabled !== enabled
            const opening = enabled && native && (!settings.enabled || !settings.direct)
            // Confirm the TLS listener can bind before committing. While the
            // change is in flight the gateway admits no new guests.
            try {
              if (changed && enabled) await select(daemon)
              if (opening) await direct?.start()
              check(!shuttingDown, 'Unavailable.', 503)
              accounts.configure(enabled, signup, daemon, native)
            } catch (error) {
              if (opening) direct?.close()
              if (changed && enabled) await select()
              throw error
            }
            Object.assign(settings, { enabled, signup, daemon, direct: native })
            if (!enabled || !native) direct?.close()
            if (!enabled) {
              disconnectOwner?.()
              try {
                await stopAll()
              } finally {
                // Reconcile the daemon even on a retry after the settings were saved.
                await select()
              }
            } else if (changed) {
              await resume()
            }
          } finally {
            changing = false
          }
        } else check(req.method === 'GET', 'Unsupported request.', 405)
        json(res, {
          ...settings,
          identity,
          announcements: !!options.runtime,
          friends: linking() || undefined,
          directAvailable: !!direct || undefined,
          direct: direct ? settings.direct : undefined,
          directHost: direct && directHost,
          directPort: direct && directPort,
          serverName:
            settings.enabled && options.runtime ? advertisedName(options.runtime) : undefined,
          clients: seats(),
          url: new URL('/chat', origin).href,
        })
      } catch (error) {
        json(
          res,
          { error: 'Hosting unavailable.' },
          error instanceof HttpError ? error.status : 503,
        )
      }
    })
  if (control && admin) {
    const { runtime } = options
    rmSync(control + '/hosting.sock', { force: true })
    disconnectOwner = serveLocal(
      admin,
      () => settings.enabled && !shuttingDown,
      (ip) => (options.stageDial ?? stageDial)(address(ip), secure),
      runtime ? () => readFileSync(runtime + '/oper', 'utf8').trim() : undefined,
      // Legacy standalone servers advertised the private TLS hostname.
      runtime ? () => advertisedName(runtime) ?? (linking() ? '' : host) : undefined,
    )
    admin.listen(control + '/hosting.sock')
  }
  return {
    server: site.server,
    direct,
    ready,
    close: async () => {
      shuttingDown = true
      clearInterval(flush)
      clearInterval(cleanup)
      disconnectOwner?.()
      direct?.close()
      if (admin) admin.close()
      const closing = site.close()
      await Promise.allSettled([ready, ...pending])
      try {
        await stopAll()
      } finally {
        await closing
        accounts.close()
      }
    },
  }
}

if (import.meta.main) {
  process.umask(0o077)
  const daemon = ircDaemons.find((id) => id === (process.env.IRCD ?? 'unrealircd'))
  check(daemon, 'Unsupported IRC daemon.')
  const stage = createStage(
    process.env.ORIGIN ?? 'http://127.0.0.1:8788',
    'public',
    process.env.TRUSTED_PROXY,
    {
      path: '/data/stage.sqlite',
      memberLab: '/run/lab/engine.sock',
      keyPath: '/keys/stage.key',
      signal: '/run/signal',
      runtime: '/run/stage',
      daemon,
      ownerLogin: process.env.OWNER_SIGN_IN === '1',
      direct: process.env.DIRECT_TLS_DIR,
      directHost: process.env.DIRECT_HOST,
      directPort: Number(process.env.DIRECT_PORT ?? port),
      directListen: { host: process.env.DIRECT_IPV6 === '1' ? '::' : '0.0.0.0', port },
      friends: process.env.GHOSTLIGHT_FRIENDS === '1',
      friendStatus:
        process.env.GHOSTLIGHT_MANAGED_FRIENDS === '1' ? '/run/friend-status' : undefined,
      control: process.env.HOSTING === '1' ? '/run/hosting' : undefined,
    },
  )
  await stage.ready
  stage.server.listen(8080, '0.0.0.0')
  async function shutdown() {
    try {
      await stage.close()
    } catch {
      console.error('Community shutdown failed. Check workspace storage.')
      process.exitCode = 1
    }
  }
  process.once('SIGTERM', shutdown)
  process.once('SIGINT', shutdown)
}
