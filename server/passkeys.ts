import { randomBytes } from 'node:crypto'
import type { IncomingMessage, ServerResponse } from 'node:http'
import { isIP } from 'node:net'
import {
  generateAuthenticationOptions,
  generateRegistrationOptions,
  verifyAuthenticationResponse,
  verifyRegistrationResponse,
  type AuthenticationResponseJSON,
  type RegistrationResponseJSON,
} from '@simplewebauthn/server'
import type { Access } from './access.ts'
import type { Database } from './database.ts'
import { check, HttpError, object, string } from './validation.ts'

const limit = 12
const timeout = 120000
type Pending = { origin: string; challenge: string; expires: number; registration?: string }
const retry = 'Passkey verification failed. Start again or use your password.'

export class Passkeys {
  readonly #store: Database
  readonly #access: Access
  readonly #origin: URL
  readonly #community?: URL
  readonly #handle: string
  readonly #cookie: string
  readonly #pending = new Map<string, Pending>()
  readonly enabled: boolean

  constructor(store: Database, origin: URL, access: Access, community?: URL) {
    this.#access = access
    this.#store = store
    this.#origin = origin
    this.#community = community
    this.#handle = String(store.sql.get`SELECT handle FROM access_settings WHERE id=1`?.handle)
    const secure = origin.protocol === 'https:'
    this.enabled =
      origin.hostname === 'localhost' ||
      (secure && !isIP(origin.hostname) && !origin.hostname.startsWith('['))
    this.#cookie = secure ? '__Host-ghostlight-challenge' : 'ghostlight-challenge'
  }

  reset() {
    this.#pending.clear()
  }

  #site(request: IncomingMessage) {
    return this.#community && request.headers.host === this.#community.host
      ? this.#community
      : this.#origin
  }

  async start(response: ServerResponse, registration?: string) {
    const origin = this.#site(response.req)
    check(
      this.enabled && !isIP(origin.hostname) && !origin.hostname.startsWith('['),
      'Use HTTPS or localhost for passkeys.',
      400,
    )
    const { sql } = this.#store
    const rpID = origin.hostname
    let options
    if (registration) {
      const keys = sql.all`SELECT credential FROM passkeys`
      check(keys.length < limit, 'Keep up to 12 passkeys.')
      options = await generateRegistrationOptions({
        rpID,
        rpName: 'Ghostlight',
        userName: 'Ghostlight',
        userDisplayName: 'Ghostlight',
        userID: Buffer.from(this.#handle, 'base64url'),
        authenticatorSelection: { residentKey: 'required', userVerification: 'required' },
        attestationType: 'none',
        timeout,
        excludeCredentials: keys.map((row) => ({ id: String(row.credential) })),
      })
      check(this.#store.active(registration), 'Sign in again.', 401)
    } else {
      // Discoverable credentials keep registered identifiers private.
      options = await generateAuthenticationOptions({ rpID, timeout, userVerification: 'required' })
    }
    const now = Date.now()
    for (const [key, value] of this.#pending) if (value.expires <= now) this.#pending.delete(key)
    check(this.#pending.size < 256, 'Too many pending sign-ins. Try again shortly.', 429)
    const token = randomBytes(32).toString('hex')
    this.#pending.set(token, {
      origin: origin.origin,
      registration,
      challenge: options.challenge,
      expires: now + timeout,
    })
    const secure = this.#origin.protocol === 'https:' ? '; Secure' : ''
    response.setHeader(
      'Set-Cookie',
      this.#cookie + '=' + token + '; Path=/; HttpOnly; SameSite=Strict; Max-Age=120' + secure,
    )
    return options
  }

  #consume(request: IncomingMessage, registration?: string) {
    const entry = request.headers.cookie
      ?.split(';')
      .map((part) => part.trim())
      .find((part) => part.startsWith(this.#cookie + '='))
    const token = entry?.slice(this.#cookie.length + 1) ?? ''
    const origin = this.#site(request)
    const pending = this.#pending.get(token)
    this.#pending.delete(token)
    check(
      this.enabled &&
        pending &&
        pending.expires > Date.now() &&
        pending.origin === origin.origin &&
        registration === pending.registration,
      retry,
      403,
    )
    return {
      expectedRPID: origin.hostname,
      expectedOrigin: origin.origin,
      expectedChallenge: pending.challenge,
      requireUserVerification: true,
    }
  }

  async register(request: IncomingMessage, session: string, value: unknown, device: string) {
    const expected = this.#consume(request, session)
    const response = object(value) as unknown as RegistrationResponseJSON
    const verified = await verifyRegistrationResponse({
      response,
      ...expected,
      requireUserPresence: true,
    }).catch(() => {
      throw new HttpError(403, retry)
    })
    check(verified.verified, retry, 403)
    const { credential } = verified.registrationInfo
    // The same device may enroll a second key when the owner changes domains.
    const label = this.#community ? device + ' · ' + expected.expectedRPID : device
    const { sql } = this.#store
    this.#store.transaction(() => {
      check(this.#store.active(session), 'Sign in again.', 401)
      check(
        Number(sql.get`SELECT count(*) AS n FROM passkeys`?.n) < limit,
        'Keep up to 12 passkeys.',
      )
      const result = sql.run`INSERT INTO passkeys(credential,public_key,counter,device,created)
        VALUES(${credential.id},${credential.publicKey},${credential.counter},${label},${Date.now()})
        ON CONFLICT(credential) DO NOTHING`
      check(result.changes, 'This passkey is already registered.', 409)
      this.#access.record('Passkey added', device)
    })
  }

  async authenticate(request: IncomingMessage, value: unknown) {
    const expected = this.#consume(request)
    const response = object(value) as unknown as AuthenticationResponseJSON
    const { sql } = this.#store
    const id = string(response.id, 'passkey', 2048)
    const row = sql.get`SELECT id,public_key,counter FROM passkeys WHERE credential=${id}`
    check(
      row && row.public_key instanceof Uint8Array && response.response?.userHandle === this.#handle,
      retry,
      403,
    )
    const result = await verifyAuthenticationResponse({
      response,
      ...expected,
      credential: { id, counter: Number(row.counter), publicKey: Uint8Array.from(row.public_key) },
    }).catch(() => {
      throw new HttpError(403, retry)
    })
    check(result.verified, retry, 403)
    // Recheck after asynchronous verification. A removal or competing
    // sign-in with a newer signature counter must not be overwritten.
    check(
      sql.run`UPDATE passkeys SET counter=${result.authenticationInfo.newCounter},used=${Date.now()}
      WHERE id=${row.id} AND counter=${row.counter}`.changes,
      retry,
      403,
    )
    return Number(row.id)
  }
}
