import { buffer } from 'node:stream/consumers'
import { SessionClient } from './session-client.ts'
import { check, object } from './validation.ts'
import { publicOrigin } from './origin.ts'

// A single-purpose private control channel. Never forward the owner's
// password, session, URL or browser headers to the public-facing service.
export async function hosting(socket: string, change?: { enabled: boolean; signup: boolean }) {
  const client = new SessionClient(socket)
  try {
    const reply = await client.request('/hosting', '', change)
    check(reply.statusCode === 200, 'The public IRC service is unavailable.', 503)
    const data = object(JSON.parse((await buffer(reply)).toString()))
    const { enabled, signup, clients, url } = data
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
    return { enabled, signup, clients, url }
  } finally {
    client.stop()
  }
}
