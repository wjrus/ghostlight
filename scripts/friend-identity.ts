import { createHash, createPublicKey, randomBytes } from 'node:crypto'
import { validHost } from '../irc-rules.ts'
import type { Member as Identity } from './friend-routes.ts'

export class Problem extends Error {}
export function requireValue(ok: unknown, message: string): asserts ok {
  if (!ok) throw new Problem(message)
}

export function base64(bytes: Buffer) {
  return bytes.toString('base64')
}
export function pin(peer: Identity) {
  return createHash('sha256').update(peer.key, 'base64').digest('base64')
}
export function publicKey(peer: Identity) {
  return createPublicKey({ key: Buffer.from(peer.key, 'base64'), type: 'spki', format: 'der' })
}
export function validateName(name: string, sid: string) {
  requireValue(
    typeof name === 'string' &&
      name.length <= 63 &&
      name === name.toLowerCase() &&
      validHost(name) &&
      name !== 'irc.stage.test' &&
      name !== 'services.stage.test',
    'Choose a unique lowercase DNS name of at most 63 characters.',
  )
  requireValue(
    typeof sid === 'string' && /^[0-9][0-9A-Z]{2}$/.test(sid) && sid !== '000',
    'Choose a unique three-character server ID like 1AB, starting with a digit.',
  )
}

export function identity(value: unknown): Identity {
  requireValue(value && typeof value === 'object', 'Missing server identity.')
  const { name, sid, key, linkHost } = value as Identity
  validateName(name, sid)
  if (linkHost !== undefined) validateName(linkHost, sid)
  requireValue(typeof key === 'string' && key.length <= 640, 'Invalid server key.')
  const peer = { name, sid, key, ...(linkHost && { linkHost }) }
  const parsed = publicKey(peer)
  requireValue(
    parsed.asymmetricKeyType === 'rsa' &&
      parsed.asymmetricKeyDetails?.modulusLength === 3072 &&
      base64(parsed.export({ type: 'spki', format: 'der' })) === key,
    'Invalid server key.',
  )
  return peer
}

export function distinct(peers: Identity[]) {
  for (const field of ['name', 'sid', 'key'] as const)
    requireValue(
      new Set(peers.map((peer) => peer[field])).size === peers.length,
      'Every server needs a different name, ID and public key.',
    )
}

export function newCloaks() {
  // Unreal requires three distinct keys with mixed case and digits.
  return Array.from({ length: 3 }, () => 'Gl1' + randomBytes(40).toString('hex'))
}
