import { Agent, request, type IncomingMessage } from 'node:http'
import { finished } from 'node:stream/promises'
import { check, HttpError } from './validation.ts'

// Construct a fresh request to a fixed Unix socket. Only the digest of an
// authenticated session crosses the boundary. Never retry an IRC command.
export class SessionClient {
  readonly #socketPath: string
  readonly #agent = new Agent({ keepAlive: true, maxSockets: 128, maxFreeSockets: 4, proxyEnv: {} })

  constructor(socketPath: string) {
    this.#socketPath = socketPath
  }

  request(path: string, session: string, body?: Record<string, unknown>) {
    return new Promise<IncomingMessage>((resolve, reject) => {
      const current = request({
        agent: this.#agent,
        socketPath: this.#socketPath,
        path,
        method: body ? 'POST' : 'GET',
        headers: { 'X-Ghostlight-Session': session, 'Content-Type': 'application/json' },
      })
      const timeout = setTimeout(() => current.destroy(), path === '/healthz' ? 3000 : 25000)
      current.once('response', (reply) => {
        clearTimeout(timeout)
        resolve(reply)
      })
      current.on('error', () => {
        clearTimeout(timeout)
        reject(new HttpError(503, 'IRC session service unavailable.'))
      })
      current.end(body ? JSON.stringify(body) : undefined)
    })
  }

  async health() {
    const reply = await this.request('/healthz', '')
    await finished(reply.resume(), { cleanup: true })
    check(reply.statusCode === 200, 'IRC session service unavailable.', 503)
  }

  stop() {
    this.#agent.destroy()
  }
}
