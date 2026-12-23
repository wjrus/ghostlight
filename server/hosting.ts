import { ircDaemons, type IrcDaemon, type Hosting } from '../contract.ts'
import { buffer } from 'node:stream/consumers'
import { SessionClient } from './session-client.ts'
import { check, object } from './validation.ts'
import { publicOrigin } from './origin.ts'

// A single-purpose private control channel. Never forward the owner's
// password, session, URL or browser headers to the public-facing service.
export async function hosting(
  socket: string,
  change?: { enabled: boolean; signup: boolean; daemon?: IrcDaemon },
): Promise<Hosting> {
  const client = new SessionClient(socket)
  try {
    const reply = await client.request('/hosting', '', change)
    if (reply.statusCode !== 200) {
      reply.resume()
      check(reply.statusCode !== 409, 'Stop the current server before choosing another.', 409)
      check(false, 'The public IRC service is unavailable.', 503)
    }
    const data = object(JSON.parse((await buffer(reply)).toString()))
    const { enabled, signup, clients, url } = data
    const daemon = ircDaemons.find(
      (id) => id === (data.daemon === undefined ? 'unrealircd' : data.daemon),
    )
    check(daemon, 'Unknown IRC server.', 503)
    check(
      typeof enabled === 'boolean' &&
        typeof signup === 'boolean' &&
        typeof clients === 'number' &&
        Number.isSafeInteger(clients) &&
        clients >= 0 &&
        typeof url === 'string',
      'Invalid hosting response.',
      503,
    )
    const origin = publicOrigin(new URL(url).origin)
    check(url === new URL('/chat', origin).href, 'Invalid public chat address.', 503)
    return { enabled, signup, clients, url, daemon }
  } finally {
    client.stop()
  }
}
