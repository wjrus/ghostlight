import { randomBytes, randomUUID } from 'node:crypto'
import {
  defaultServerIdentity,
  ircDaemons,
  type IrcDaemon,
  type MemberFeatures,
  type PublicBan,
  type ServerIdentity,
} from '../contract.ts'
import { serverIdentity } from '../server/hosting.ts'
import { webIdentity } from '../server/push.ts'
import { Database } from '../server/database.ts'
import { passwordHash, verifyPassword } from '../server/password.ts'
import { check, string } from '../server/validation.ts'

const attemptsWindow = 5 * 60 * 1000
const maxAccounts = 256
// The complete private roster must fit the control socket's 256 KiB response.
const maxAddressBans = 1024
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
  readonly #revisions = new Map<string, number>()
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
      CREATE TABLE IF NOT EXISTS stage_workspaces (
        name TEXT COLLATE NOCASE PRIMARY KEY NOT NULL REFERENCES stage_accounts(name),
        data BLOB NOT NULL CHECK(length(data) <= 6000000)
      ) STRICT;
      CREATE TABLE IF NOT EXISTS stage_daemon (
        id INTEGER PRIMARY KEY CHECK(id=1), name TEXT NOT NULL
      ) STRICT;
      CREATE TABLE IF NOT EXISTS stage_settings (
        id INTEGER PRIMARY KEY CHECK(id=1),
        enabled INTEGER NOT NULL, signup INTEGER NOT NULL
      ) STRICT;
      CREATE TABLE IF NOT EXISTS stage_identity (
        id INTEGER PRIMARY KEY CHECK(id=1), networkName TEXT NOT NULL,
        channel TEXT NOT NULL, welcome TEXT NOT NULL, motd TEXT NOT NULL
      ) STRICT;
      CREATE TABLE IF NOT EXISTS stage_features (
        id INTEGER PRIMARY KEY CHECK(id=1), uploads INTEGER NOT NULL, pastes INTEGER NOT NULL,
        previews INTEGER NOT NULL, push INTEGER NOT NULL
      ) STRICT;
      CREATE TABLE IF NOT EXISTS stage_direct (
        id INTEGER PRIMARY KEY CHECK(id=1), enabled INTEGER NOT NULL CHECK(enabled IN (0,1))
      ) STRICT;
      CREATE TABLE IF NOT EXISTS stage_bans (
        id TEXT PRIMARY KEY NOT NULL,
        account TEXT COLLATE NOCASE UNIQUE REFERENCES stage_accounts(name),
        address_key TEXT UNIQUE CHECK(length(address_key)=64),
        guest_nick TEXT CHECK(length(guest_nick) BETWEEN 1 AND 30),
        created_at INTEGER NOT NULL,
        CHECK((account IS NULL) != (address_key IS NULL)),
        CHECK((account IS NULL) = (guest_nick IS NOT NULL))
      ) STRICT;
    `)
  }

  pushIdentity(path: string) {
    return webIdentity(this.#store, path)
  }

  identity(): ServerIdentity {
    const row = this.#store.sql.get`SELECT * FROM stage_identity WHERE id=1`
    return row ? serverIdentity(row) : { ...defaultServerIdentity }
  }

  configureIdentity({ networkName, channel, welcome, motd }: ServerIdentity) {
    this.#store.sql
      .run`INSERT OR REPLACE INTO stage_identity (id, networkName, channel, welcome, motd)
      VALUES (1, ${networkName}, ${channel}, ${welcome}, ${motd})`
  }

  memberFeatures(): MemberFeatures {
    const row = this.#store.sql.get`SELECT * FROM stage_features WHERE id=1`
    if (!row) return { uploads: true, pastes: true, previews: true, push: true }
    return {
      uploads: !!row.uploads,
      pastes: !!row.pastes,
      previews: !!row.previews,
      push: !!row.push,
    }
  }

  configureFeatures({ uploads, pastes, previews, push }: MemberFeatures) {
    this.#store.sql
      .run`INSERT OR REPLACE INTO stage_features VALUES (1,${Number(uploads)},${Number(pastes)},${Number(previews)},${Number(push)})`
  }

  members() {
    return this.#store.sql.all`
      SELECT name, account IS NOT NULL AS banned FROM stage_accounts
      LEFT JOIN stage_bans ON name=account ORDER BY name
    `.map((row) => ({ name: String(row.name), banned: !!row.banned }))
  }

  bans(): PublicBan[] {
    return this.#store.sql.all`
      SELECT id, account, guest_nick, created_at FROM stage_bans ORDER BY rowid DESC
    `.map((row) => ({
      id: String(row.id),
      kind: row.account === null ? 'address' : 'account',
      name: String(row.account ?? row.guest_nick),
      createdAt: Number(row.created_at),
    }))
  }

  banned(name: string) {
    return !!this.#store.sql.get`SELECT 1 FROM stage_bans WHERE account=${name}`
  }

  blocked(key: string) {
    return !!this.#store.sql.get`SELECT 1 FROM stage_bans WHERE address_key=${key}`
  }

  // Mark interrupted accounts inactive before disconnecting their browsers.
  // A crash or an older in-flight login must not bring them straight back.
  pause(name: string) {
    const key = name.toLowerCase()
    this.#store.sql.run`UPDATE stage_accounts SET active=0 WHERE name=${name}`
    this.#revisions.set(key, (this.#revisions.get(key) ?? 0) + 1)
  }

  banAccount(name: string) {
    this.#store.transaction(() => {
      const result = this.#store.sql.run`
        INSERT INTO stage_bans (id, account, created_at)
        SELECT ${randomUUID()}, name, ${Date.now()} FROM stage_accounts WHERE name=${name}
        ON CONFLICT(account) DO NOTHING`
      check(result.changes, 'Account unavailable or already banned.', 409)
      this.pause(name)
    })
  }

  banAddress(key: string, guest: string, affected: string[]) {
    this.#store.transaction(() => {
      check(
        !this.#store.sql
          .get`SELECT 1 FROM stage_bans WHERE address_key IS NOT NULL LIMIT 1 OFFSET ${maxAddressBans - 1}`,
        'Remove an address ban before adding another.',
        429,
      )
      const result = this.#store.sql.run`
        INSERT INTO stage_bans (id, address_key, guest_nick, created_at)
        VALUES (${randomUUID()}, ${key}, ${guest}, ${Date.now()})
        ON CONFLICT(address_key) DO NOTHING`
      check(result.changes, 'Address already banned.', 409)
      for (const name of affected) this.pause(name)
    })
  }

  unban(id: string) {
    const result = this.#store.sql.run`DELETE FROM stage_bans WHERE id=${id}`
    check(result.changes, 'Ban no longer exists.', 409)
  }

  settings() {
    const row = this.#store.sql.get`SELECT enabled, signup FROM stage_settings WHERE id=1`
    if (!row) return
    const name = this.#store.sql.get`SELECT name FROM stage_daemon WHERE id=1`?.name ?? 'unrealircd'
    const daemon = ircDaemons.find((candidate) => candidate === name)
    check(daemon, 'Unknown IRC server configuration.', 503)
    const direct = this.#store.sql.get`SELECT enabled FROM stage_direct WHERE id=1`?.enabled === 1
    return { enabled: !!row.enabled, signup: !!row.signup, daemon, direct }
  }

  configure(enabled: boolean, signup: boolean, daemon: IrcDaemon, direct = false) {
    this.#store.transaction(() => {
      this.#store.sql
        .run`INSERT OR REPLACE INTO stage_settings VALUES(1,${Number(enabled)},${Number(signup)})`
      this.#store.sql.run`INSERT OR REPLACE INTO stage_daemon VALUES(1,${daemon})`
      this.#store.sql.run`INSERT OR REPLACE INTO stage_direct VALUES(1,${Number(direct)})`
    })
  }

  workspace(name: string) {
    return this.#store.sql.get`SELECT data FROM stage_workspaces WHERE name=${name}`?.data
  }

  #write(name: string, data: Buffer) {
    this.#store.sql.run`INSERT OR REPLACE INTO stage_workspaces(name,data) VALUES(${name},${data})`
  }

  allowNick(name: string, account?: string) {
    if (account?.toLowerCase() === name.toLowerCase()) return true
    return (
      !reserved.test(name) && !this.#store.sql.get`SELECT 1 FROM stage_accounts WHERE name=${name}`
    )
  }

  hash(name: string) {
    const row = this.#store.sql.get`SELECT password FROM stage_accounts WHERE name=${name}`
    check(row, 'Unknown account.', 401)
    return String(row.password)
  }

  changePassword(
    ip: string,
    name: string,
    current: unknown,
    password: unknown,
    active: () => void,
  ) {
    return this.authenticate(ip, async () => {
      const hash = this.hash(name)
      check(await verifyPassword(current, hash), 'Incorrect password.', 401)
      const replacement = await passwordHash(password)
      active()
      this.#store.sql.run`UPDATE stage_accounts SET password=${replacement} WHERE name=${name}`
    })
  }

  close() {
    this.#store.close()
  }

  async authenticate<T>(ip: string, work: () => Promise<T>): Promise<T> {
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

  register(
    ip: string,
    value: unknown,
    password: unknown,
    snapshot: (name: string) => string,
    workspace?: (name: string) => Buffer,
  ) {
    return this.authenticate(ip, async () => {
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
        const state = bounded(snapshot(name))
        const result = sql.run`
          INSERT INTO stage_accounts (name, password, active, snapshot) VALUES (${name}, ${hash}, 1, ${state})
          ON CONFLICT(name) DO NOTHING`
        check(result.changes, 'That nickname is already registered.', 409)
        if (workspace) this.#write(name, workspace(name))
        return { name, snapshot: state }
      })
    })
  }

  login(ip: string, value: unknown, password: unknown) {
    return this.authenticate(ip, async () => {
      const name = accountName(value)
      const revision = this.#revisions.get(name.toLowerCase())
      const sql = this.#store.sql
      const row = sql.get`SELECT password FROM stage_accounts WHERE name=${name}`
      // Spend the same scrypt work for an unknown name and a wrong password.
      const hash = row
        ? String(row.password)
        : randomBytes(16).toString('hex') + ':' + '0'.repeat(128)
      const valid = await verifyPassword(password, hash)
      check(row && valid, 'Incorrect nickname or password.', 401)
      check(!this.banned(name), 'This account is banned.', 403)
      check(revision === this.#revisions.get(name.toLowerCase()), 'Please sign in again.', 409)
      // A connected tab may have saved a newer snapshot during verification.
      const saved = sql.get`SELECT name, snapshot FROM stage_accounts WHERE name=${name} AND password=${hash}`
      check(saved, 'Incorrect nickname or password.', 401)
      return { name: String(saved.name), snapshot: String(saved.snapshot) }
    })
  }

  resume() {
    // Materialize the bounded result before the gateway starts any IRC work.
    return this.#store.sql.all`
      SELECT name, snapshot FROM stage_accounts WHERE active=1
      AND NOT EXISTS (SELECT 1 FROM stage_bans WHERE account=name)
      ORDER BY rowid LIMIT ${resumeLimit}
    `.map((row) => ({ name: String(row.name), snapshot: String(row.snapshot) }))
  }

  save(name: string, snapshot: string, active = true, workspace?: Buffer) {
    this.#store.transaction(() => {
      check(!active || !this.banned(name), 'This account is banned.', 403)
      const result = this.#store.sql
        .run`UPDATE stage_accounts SET snapshot=${bounded(snapshot)}, active=${Number(active)} WHERE name=${name}`
      check(result.changes, 'Stage account unavailable.', 409)
      if (workspace) this.#write(name, workspace)
    })
  }
}
