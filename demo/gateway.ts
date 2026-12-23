import { randomBytes } from 'node:crypto'
import { once } from 'node:events'
import { existsSync, readFileSync, writeFileSync } from 'node:fs'
import type { IncomingMessage, ServerResponse } from 'node:http'
import { isIP } from 'node:net'
import { connect } from 'node:tls'
import { open, seal } from '../server/seal.ts'
import { createSite } from '../server/http-site.ts'
import { Accounts } from './accounts.ts'
import { Client, type Snapshot } from './client.ts'
import { bodyOf, json } from '../server/json.ts'
import { publicOrigin } from '../server/origin.ts'
import type { Dial } from '../server/transport.ts'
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
  dial?: Dial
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
  function save(name: string, snapshot: Snapshot, active: boolean) {
    accounts.save(name, encode(name, snapshot), active)
  }

  const clients = new Set<Client>()
  const sessions = new Map<string, Client>()
  const expiry = new Map<Client, NodeJS.Timeout>()
  const starts: number[] = []
  const cookieName = secure ? '__Host-ghostlight-stage' : 'ghostlight-stage'
  const cookie = new RegExp('(?:^|; *)' + cookieName + '=([a-f0-9]{64})(?:;|$)')
  const flags = '; Path=/; HttpOnly; SameSite=Strict' + (secure ? '; Secure' : '')
  const release = (client: Client) => {
    for (const [key, peer] of sessions) if (peer === client) sessions.delete(key)
    clearTimeout(expiry.get(client))
    expiry.delete(client)
    client.detach()
  }
  const assign = (client: Client, res: ServerResponse) => {
    release(client)
    const token = randomBytes(32).toString('hex')
    sessions.set(token, client)
    if (client.account) {
      // Browser access expires independently of the persistent IRC client.
      expiry.set(client, setTimeout(() => release(client), 7 * 24 * 3600_000).unref())
    }
    res.setHeader('Set-Cookie', cookieName + '=' + token + flags)
  }

  function start(ip: string, account?: string, snapshot?: Snapshot) {
    check(clients.size < capacity, 'The stage is full. Try again shortly.', 429)
    const client: Client = new Client({
      ip,
      account,
      snapshot,
      stageDial: (options.stageDial ?? stageDial)(ip, secure),
      dial: options.dial,
      save,
      remove: () => {
        release(client)
        clients.delete(client)
      },
    })
    clients.add(client)
    return client
  }

  const site = createSite(
    { origin, publicDir },
    () => {},
    async (req, res, url) => {
      const post = req.method === 'POST'
      check(post || req.method === 'GET', 'Unsupported request.', 405)
      const body = post ? await bodyOf(req, 4096) : {}
      const active = () => check(!site.closing && !res.destroyed, 'Request ended.', 503)
      active()
      const ip = clientAddress(req, proxy)
      const token = cookie.exec(req.headers.cookie ?? '')?.[1] ?? ''
      let client = sessions.get(token)
      if (client && client.ip !== ip) {
        // A changed address never inherits an existing browser session. Keep a
        // saved client's background connection until a password proves ownership.
        if (client.account) release(client)
        else client.close()
        client = undefined
      }
      if (!post && url.pathname === '/api/session') return json(res, { active: !!client })
      if (post && url.pathname === '/api/join') {
        if (!client) {
          const now = Date.now()
          while (starts.length && now - starts[0] >= 60000) starts.shift()
          check(starts.length < 24, 'Please wait a moment before joining again.', 429)
          const guest = start(ip)
          starts.push(now)
          assign(guest, res)
        }
        return json(res, { ok: true })
      }
      if (post && url.pathname === '/api/leave') {
        if (client?.account && body.disconnect !== true) release(client)
        else client?.close(true)
        res.setHeader('Set-Cookie', cookieName + '=; Max-Age=0' + flags)
        return json(res, { ok: true })
      }
      if (post && url.pathname === '/api/login') {
        check(!client, 'Sign out or leave your current session first.', 409)
        const { name, snapshot } = await accounts.login(ip, body.name, body.password)
        active()
        let current = [...clients].find((peer) => peer.account === name)
        if (!current) {
          current = start(ip, name, decode(name, snapshot))
          save(name, current.snapshot(), true)
        } else if (current.ip !== ip) {
          current.move(ip, (options.stageDial ?? stageDial)(ip, secure))
        }
        assign(current, res)
        return json(res, { ok: true })
      }

      check(client, 'Join the stage to continue.', 401)
      if (!post && url.pathname === '/api/events') return client.subscribe(res)
      if (post && url.pathname === '/api/signup') {
        const guest = client
        check(!guest.account, 'You already have an account.', 409)
        const { name } = await accounts.register(ip, body.name, body.password, () => {
          active()
          check(
            sessions.get(token) === guest && !guest.account && guest.stage.online,
            'Your guest connection changed. Join again.',
            409,
          )
          return encode(String(body.name), guest.snapshot())
        })
        guest.promote(name)
        assign(guest, res)
        return json(res, { ok: true })
      }
      check(post, 'Unsupported request.', 405)
      return json(res, client.command(url.pathname, body))
    },
  )

  // Restore only authenticated, encrypted records created by this gateway.
  // Password hashes, browser cookies and WEBIRC credentials stay out of them.
  const saved = accounts.resume().map(({ name, snapshot }) => {
    const state = decode(name, snapshot)
    return { name, state, ip: address(state.ip) }
  })
  for (const { name, state, ip } of saved) start(ip, name, state)

  return {
    server: site.server,
    close: async () => {
      for (const client of clients) client.close()
      await site.close()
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
    { path: '/data/stage.sqlite', keyPath: '/keys/stage.key' },
  )
  stage.server.listen(8080, '0.0.0.0')
  process.once('SIGTERM', () => void stage.close())
  process.once('SIGINT', () => void stage.close())
}
