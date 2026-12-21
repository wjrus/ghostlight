import { createHash, randomBytes } from 'node:crypto'
import { once } from 'node:events'
import { request, type Server } from 'node:http'
import type { AddressInfo } from 'node:net'
import type { NetworkInput } from '../contract.ts'
import { createApp } from '../server/app.ts'
import type { BridgeOptions } from '../server/bridge.ts'
import { Store } from '../server/store.ts'

export const network: NetworkInput = {
  name: 'Test',
  host: 'irc.example.org',
  port: 6697,
  tls: true,
  nick: 'Alice',
  username: 'alice',
  realname: 'Alice Example',
  channels: ['#fixture'],
  autoConnect: false,
  saslUsername: '',
}

export const origin = 'https://epic.example.org'

export async function fixture(options: BridgeOptions = {}) {
  const store = new Store(':memory:', randomBytes(32))
  const code = randomBytes(32).toString('base64url')
  const password = randomBytes(18).toString('hex')
  const hash = createHash('sha256').update(code).digest('hex')
  store.sql.run`UPDATE owner SET setup_hash=${hash}`
  const app = createApp(store, { origin, ...options })
  const server = app.server
  server.listen(0, '127.0.0.1')
  await once(server, 'listening')
  const http = api(server)
  async function login() {
    const response = await http('setup', { code, password })
    if (response.status !== 200) throw new Error('Fixture setup failed')
    return response.cookie
  }
  async function stop() {
    await app.stop()
    store.close()
  }
  return { store, code, password, server, http, login, stop }
}

export function api(server: Server) {
  const { port } = server.address() as AddressInfo
  return async (path: string, body?: object, cookie = '', extra: Record<string, string> = {}) => {
    const req = request({
      host: '127.0.0.1',
      port,
      path: '/api/' + path,
      method: body ? 'POST' : 'GET',
      headers: {
        Host: new URL(origin).host,
        Origin: origin,
        'Content-Type': 'application/json',
        Cookie: cookie,
        ...extra,
      },
    })
    req.end(body ? JSON.stringify(body) : undefined)
    const [res] = await once(req, 'response')
    let raw = ''
    for await (const chunk of res) raw += chunk.toString()
    const json: unknown = JSON.parse(raw)
    const setCookie: string = res.headers['set-cookie']?.[0] ?? ''
    return {
      status: Number(res.statusCode),
      json,
      raw,
      setCookie,
      cookie: setCookie.split(';', 1)[0],
      headers: res.headers,
    }
  }
}
