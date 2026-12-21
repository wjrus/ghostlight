import { createHash, randomBytes, scrypt, timingSafeEqual } from 'node:crypto'
import type { IncomingMessage, ServerResponse } from 'node:http'
import type { Session } from '../contract.ts'
import type { Store } from './store.ts'
import { check, string } from './validation.ts'

const sessionLifetime = 30 * 24 * 3600
const attemptsWindow = 5 * 60 * 1000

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

async function passwordHash(value: unknown): Promise<string> {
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
  readonly #store: Store
  readonly #cookie: string
  readonly #attributes: string
  #busy = false
  #attempts = new Map<string, number[]>()

  constructor(store: Store, secure: boolean) {
    this.#store = store
    this.#cookie = secure ? '__Host-epic' : 'epic'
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
    for (const part of request.headers.cookie?.split(';') ?? []) {
      const [name, token] = part.trim().split('=')
      if (name === this.#cookie && /^[a-f0-9]{64}$/.test(token)) return hash(token)
    }
    return ''
  }

  active(session: string): boolean {
    return Boolean(
      session &&
      this.#store.sql.get`SELECT 1 FROM sessions WHERE hash=${session} AND expires>${Date.now()}`,
    )
  }

  status(session: string): Session {
    return { authenticated: this.active(session), needsSetup: !this.#owner().password }
  }

  #issue(response: ServerResponse): Session {
    const token = randomBytes(32).toString('hex')
    const digest = hash(token)
    const now = Date.now()
    const sql = this.#store.sql
    sql.run`DELETE FROM sessions WHERE expires<=${now}`
    sql.run`INSERT INTO sessions(hash, expires) VALUES (${digest}, ${now + sessionLifetime * 1000})`
    response.setHeader(
      'Set-Cookie',
      `${this.#cookie}=${token}; ${this.#attributes}; Max-Age=${sessionLifetime}`,
    )
    return { authenticated: true, needsSetup: false }
  }

  logout(session: string, response: ServerResponse): Session {
    this.#store.sql.run`DELETE FROM sessions WHERE hash=${session}`
    response.setHeader('Set-Cookie', `${this.#cookie}=; ${this.#attributes}; Max-Age=0`)
    return this.status('')
  }

  async authenticate(
    action: 'login' | 'setup' | 'password',
    body: Record<string, unknown>,
    session: string,
    address: string,
    response: ServerResponse,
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
      return this.#issue(response)
    } finally {
      this.#busy = false
    }
  }
}
