import { randomBytes } from 'node:crypto'
import { Database } from '../server/database.ts'
import { passwordHash, verifyPassword } from '../server/password.ts'
import { check, string } from '../server/validation.ts'

const attemptsWindow = 5 * 60 * 1000
const maxAccounts = 256
const resumeLimit = 16
const maxSnapshotBytes = 1024 * 1024
const reserved =
  /^(?:ghost[0-9a-f]{8}|ghostlight|stage|server|services?|system|root|admin|operator|oper|ircd?|unrealircd|webirc|global|(?:nick|auth|chan|oper|memo|host|bot|help|group)serv)$/i

function accountName(value: unknown) {
  const name = string(value, 'nickname', 24)
  check(
    /^[A-Za-z][A-Za-z0-9_-]{2,23}$/.test(name),
    'Use 3–24 letters, numbers, underscores or hyphens, starting with a letter.',
  )
  check(!reserved.test(name), 'That nickname is reserved.')
  return name
}

function bounded(snapshot: string) {
  check(snapshot.isWellFormed() && !snapshot.includes('\0'), 'Invalid Stage data.')
  check(Buffer.byteLength(snapshot) <= maxSnapshotBytes, 'Saved Stage data is too large.', 413)
  return snapshot
}

// Stage keeps its own database. Only the gateway constructs snapshots from
// live sessions. The store never accepts a browser-supplied import or token.
export class Accounts {
  readonly #store: Database
  readonly #attempts = new Map<string, number[]>()
  #busy = false

  constructor(path: string) {
    this.#store = new Database(path, 'initialize')
    this.#store.db.exec(`
      CREATE TABLE IF NOT EXISTS stage_accounts (
        name TEXT COLLATE NOCASE PRIMARY KEY NOT NULL CHECK(length(name) BETWEEN 3 AND 24),
        password TEXT NOT NULL,
        active INTEGER NOT NULL CHECK(active IN (0, 1)),
        snapshot TEXT NOT NULL CHECK(length(CAST(snapshot AS BLOB)) <= ${maxSnapshotBytes})
      ) STRICT;
    `)
  }

  close() {
    this.#store.close()
  }

  async #authenticate<T>(ip: string, work: () => Promise<T>): Promise<T> {
    // A single scrypt invocation uses 128 MiB. Never queue unbounded work
    // or allow a successful signup to reset the login budget.
    check(!this.#busy, 'A sign-in is in progress. Try again in a moment.', 429)
    const now = Date.now()
    const cutoff = now - attemptsWindow
    for (const [key, times] of this.#attempts) {
      if (times.at(-1)! <= cutoff) this.#attempts.delete(key)
    }
    const recent = (this.#attempts.get(ip) ?? []).filter((time) => time > cutoff)
    check(
      (recent.length > 0 || this.#attempts.size < 1024) && recent.length < 10,
      'Too many attempts. Wait five minutes and try again.',
      429,
    )
    this.#attempts.set(ip, [...recent, now])
    this.#busy = true
    try {
      return await work()
    } finally {
      this.#busy = false
    }
  }

  register(ip: string, value: unknown, password: unknown, snapshot: () => string) {
    return this.#authenticate(ip, async () => {
      const name = accountName(value)
      const hash = await passwordHash(password)
      return this.#store.transaction(() => {
        const sql = this.#store.sql
        check(
          !sql.get`SELECT 1 FROM stage_accounts LIMIT 1 OFFSET ${maxAccounts - 1}`,
          'Stage accounts are full.',
          409,
        )
        // Recheck the live guest after scrypt, just before committing.
        const state = bounded(snapshot())
        const result = sql.run`
          INSERT INTO stage_accounts (name, password, active, snapshot) VALUES (${name}, ${hash}, 1, ${state})
          ON CONFLICT(name) DO NOTHING`
        check(result.changes, 'That nickname is already registered.', 409)
        return { name, snapshot: state }
      })
    })
  }

  login(ip: string, value: unknown, password: unknown) {
    return this.#authenticate(ip, async () => {
      const name = accountName(value)
      const sql = this.#store.sql
      const row = sql.get`SELECT password FROM stage_accounts WHERE name=${name}`
      // Spend the same scrypt work for an unknown name and a wrong password.
      const hash = row
        ? String(row.password)
        : randomBytes(16).toString('hex') + ':' + '0'.repeat(128)
      const valid = await verifyPassword(password, hash)
      check(row && valid, 'Incorrect nickname or password.', 401)
      // A connected tab may have saved a newer snapshot during verification.
      const saved = sql.get`SELECT name, snapshot FROM stage_accounts WHERE name=${name} AND password=${hash}`
      check(saved, 'Incorrect nickname or password.', 401)
      return { name: String(saved.name), snapshot: String(saved.snapshot) }
    })
  }

  resume() {
    // Materialize the bounded result before the gateway starts any IRC work.
    return this.#store.sql.all`
      SELECT name, snapshot FROM stage_accounts WHERE active=1 ORDER BY rowid LIMIT ${resumeLimit}
    `.map((row) => ({ name: String(row.name), snapshot: String(row.snapshot) }))
  }

  save(name: string, snapshot: string, active = true) {
    const result = this.#store.sql
      .run`UPDATE stage_accounts SET snapshot=${bounded(snapshot)}, active=${Number(active)} WHERE name=${name}`
    check(result.changes, 'Stage account unavailable.', 409)
  }
}
