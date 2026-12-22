import { createHash, randomBytes, scrypt, timingSafeEqual } from 'node:crypto'
import type { IncomingMessage, ServerResponse } from 'node:http'
import { legacyNamespace } from '../compat.ts'
import type { Session } from '../contract.ts'
import { Access, sessionLifetime } from './access.ts'
import { Passkeys } from './passkeys.ts'
import type { Database } from './database.ts'
import { check, string } from './validation.ts'

const attemptsWindow = 5 * 60 * 1000

function cookieValue(request: IncomingMessage, name: string) {
  return request.headers.cookie
    ?.split(';')
    .map((part) => part.trim())
    .find((part) => part.startsWith(name + '='))
    ?.slice(name.length + 1)
}

function hash(value: string): string {
  return createHash('sha256').update(value).digest('hex')
}

function derive(password: string, salt: Buffer): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    scrypt(
      password,
      salt,
      64,
      { N: 131072, r: 8, p: 1, maxmem: 192 * 1024 ** 2 },
      (error, result) => {
        if (error) reject(error)
        else resolve(result)
      },
    )
  })
}

export async function passwordHash(value: unknown): Promise<string> {
  const password = string(value, 'password', 512)
  check([...password].length >= 12, 'Use at least 12 characters for the new password.')
  const salt = randomBytes(16)
  return salt.toString('hex') + ':' + (await derive(password, salt)).toString('hex')
}

async function verify(value: unknown, stored: string): Promise<boolean> {
  const [salt, digest] = stored.split(':')
  const actual = await derive(string(value, 'password', 512), Buffer.from(salt, 'hex'))
  return timingSafeEqual(actual, Buffer.from(digest, 'hex'))
}

export class Auth {
  readonly #store: Database
  readonly #cookie: string
  readonly #legacyCookie: string
  readonly #attributes: string
  #busy = false
  #attempts = new Map<string, number[]>()

  readonly access: Access
  readonly passkeys: Passkeys

  constructor(store: Database, origin: URL) {
    this.#store = store
    this.access = new Access(store)
    this.passkeys = new Passkeys(store, origin, this.access)
    const secure = origin.protocol === 'https:'
    const prefix = secure ? '__Host-' : ''
    this.#cookie = prefix + 'ghostlight'
    this.#legacyCookie = prefix + legacyNamespace
    this.#attributes = 'Path=/; SameSite=Strict; HttpOnly' + (secure ? '; Secure' : '')
  }

  #owner() {
    const row = this.#store.sql.get`SELECT password, setup_hash FROM owner WHERE id=1`
    if (!row) throw new Error('Owner record missing')
    return row
  }

  #rateLimit(address: string) {
    const now = Date.now()
    for (const [key, values] of this.#attempts) {
      if (values.at(-1)! <= now - attemptsWindow) this.#attempts.delete(key)
    }
    const recent = (this.#attempts.get(address) ?? []).filter((time) => time > now - attemptsWindow)
    check(
      this.#attempts.size < 1024 && recent.length < 10,
      'Too many attempts. Wait five minutes and try again.',
      429,
    )
    this.#attempts.set(address, [...recent, now])
  }

  sessionHash(request: IncomingMessage): string {
    // Honor existing sessions until their usual expiry, without extending
    // their lifetime or accepting an insecure cookie on an HTTPS origin.
    const token = cookieValue(request, this.#cookie) ?? cookieValue(request, this.#legacyCookie)
    return token && /^[a-f0-9]{64}$/.test(token) ? hash(token) : ''
  }

  #setCookie(response: ServerResponse, token: string) {
    const cookies = [
      `${this.#cookie}=${token}; ${this.#attributes}; Max-Age=${token ? sessionLifetime : 0}`,
    ]
    if (cookieValue(response.req, this.#legacyCookie) !== undefined)
      cookies.push(`${this.#legacyCookie}=; ${this.#attributes}; Max-Age=0`)
    response.setHeader('Set-Cookie', cookies)
  }

  active(session: string): boolean {
    return this.#store.active(session)
  }

  status(session: string): Session {
    const authenticated = this.active(session)
    const idle = authenticated && this.access.remaining(session)
    return { authenticated, needsSetup: !this.#owner().password, ...(idle && { idle }) }
  }

  #issue(
    response: ServerResponse,
    previous: string,
    device: string,
    event: 'Account created' | 'Signed in' | 'Password changed' | 'Passkey sign-in',
    passkey?: number,
  ): Session {
    const token = randomBytes(32).toString('hex')
    const digest = hash(token)
    this.#store.transaction(() => {
      if (previous) this.#store.sql.run`DELETE FROM sessions WHERE hash=${previous}`
      this.access.issue(digest, device, event, passkey)
    })
    this.#setCookie(response, token)
    return this.status(digest)
  }

  logout(session: string, response: ServerResponse, device: string): Session {
    this.#store.sql.run`DELETE FROM sessions WHERE hash=${session}`
    this.#setCookie(response, '')
    try {
      this.access.record('Signed out', device)
    } catch {
      // An audit failure must never prevent or undo session revocation.
      console.error('Could not record sign-out.')
    }
    return this.status('')
  }

  async reauthenticate(session: string, password: unknown, address: string) {
    this.#rateLimit(address)
    check(!this.#busy, 'A sign-in is in progress. Try again in a moment.', 429)
    check(this.active(session), 'Sign in again.', 401)
    this.#busy = true
    try {
      const owner = this.#owner()
      if (typeof owner.password !== 'string' || !(await verify(password, owner.password))) {
        const device = this.#store.sql.get`SELECT device FROM devices WHERE session=${session}`
          ?.device
        this.access.record('Password check failed', String(device ?? 'Browser'))
        check(false, 'Incorrect password.', 403)
      }
      check(this.active(session), 'Sign in again.', 401)
      this.#attempts.delete(address)
    } finally {
      this.#busy = false
    }
  }

  async passkeyLogin(
    request: IncomingMessage,
    response: ServerResponse,
    session: string,
    address: string,
    device: string,
    value: unknown,
  ) {
    this.#rateLimit(address)
    try {
      const key = await this.passkeys.authenticate(request, value)
      this.#attempts.delete(address)
      return this.#issue(response, session, device, 'Passkey sign-in', key)
    } catch (error) {
      this.access.record('Sign-in failed', device)
      throw error
    }
  }

  passkeyOptions(response: ServerResponse, address: string) {
    this.#rateLimit(address)
    check(this.#owner().password, 'Set up your account first.', 409)
    return this.passkeys.start(response)
  }

  async authenticate(
    action: 'login' | 'setup' | 'password',
    body: Record<string, unknown>,
    session: string,
    address: string,
    response: ServerResponse,
    device: string,
  ): Promise<Session> {
    this.#rateLimit(address)
    // Bound memory used by concurrent password checks. There is one owner.
    check(!this.#busy, 'A sign-in is in progress. Try again in a moment.', 429)
    this.#busy = true
    try {
      const owner = this.#owner()
      if (action === 'setup') {
        check(!owner.password, 'Setup is already complete.', 409)
        const code = hash(string(body.code, 'setup code'))
        check(
          typeof owner.setup_hash === 'string' &&
            timingSafeEqual(Buffer.from(code), Buffer.from(owner.setup_hash)),
          'Invalid setup code.',
          403,
        )
        const password = await passwordHash(body.password)
        check(
          this.#store.sql
            .run`UPDATE owner SET password=${password}, setup_hash=NULL WHERE password IS NULL AND setup_hash=${code}`
            .changes,
          'Setup code expired.',
          409,
        )
      } else {
        if (action === 'password') check(this.active(session), 'Sign in again.', 401)
        check(
          typeof owner.password === 'string' &&
            (await verify(
              action === 'login' ? body.password : body.currentPassword,
              owner.password,
            )),
          'Incorrect password.',
          401,
        )
        if (action === 'password') {
          const password = await passwordHash(body.password)
          check(this.active(session), 'Sign in again.', 401)
          this.#store.transaction(() => {
            this.#store.sql.run`UPDATE owner SET password=${password} WHERE id=1`
            this.#store.sql.run`DELETE FROM sessions`
          })
        }
      }
      this.#attempts.delete(address)
      if (action === 'password') this.passkeys.reset()
      return this.#issue(
        response,
        session,
        device,
        action === 'password'
          ? 'Password changed'
          : action === 'setup'
            ? 'Account created'
            : 'Signed in',
      )
    } catch (error) {
      this.access.record(action === 'password' ? 'Password check failed' : 'Sign-in failed', device)
      throw error
    } finally {
      this.#busy = false
    }
  }
}
