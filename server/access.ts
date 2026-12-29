import { randomBytes } from 'node:crypto'
import type { SecurityInfo } from '../contract.ts'
import type { Database } from './database.ts'
import { check, integer, string } from './validation.ts'

export const sessionLifetime = 30 * 24 * 3600

// A short display hint, never an identity or authorization signal. Do not
// retain browser version strings, raw user agents or client addresses.
export function deviceName(agent = '') {
  const browser = /Edg(?:A|iOS)?\//.test(agent)
    ? 'Edge'
    : /Firefox\/|FxiOS\//.test(agent)
      ? 'Firefox'
      : /Chrome\/|CriOS\//.test(agent)
        ? 'Chrome'
        : /Safari\//.test(agent)
          ? 'Safari'
          : 'Browser'
  const platform = /iPhone|iPad|iPod/.test(agent)
    ? 'iOS'
    : /Android/.test(agent)
      ? 'Android'
      : /Windows/.test(agent)
        ? 'Windows'
        : /Macintosh/.test(agent)
          ? 'macOS'
          : /Linux/.test(agent)
            ? 'Linux'
            : ''
  return platform ? browser + ' on ' + platform : browser
}

type AccessEvent =
  | 'Account created'
  | 'Password changed'
  | 'Signed in'
  | 'Signed out'
  | 'Sign-in failed'
  | 'Password check failed'
  | 'Passkey sign-in'
  | 'Passkey added'
  | 'Passkey removed'
  | 'Session revoked'
  | 'Other sessions revoked'
  | 'Idle timeout changed'
  | 'Backup created'
  | 'Backup imported'
  | 'Network saved'
  | 'Network removed'
  | 'Network restarted'
  | 'History and privacy changed'
  | 'Script saved'
  | 'Script removed'
  | 'Script loaded'
  | 'Public client kicked'
  | 'Public ban added'
  | 'Public ban removed'
  | 'Network announcement sent'
  | 'Server identity saved'

const actions = new Map<string, AccessEvent>([
  ['/api/network', 'Network saved'],
  ['/api/local', 'Network saved'],
  ['/api/rename', 'Network saved'],
  ['/api/nicknames', 'Network saved'],
  ['/api/remove', 'Network removed'],
  ['/api/restart', 'Network restarted'],
  ['/api/privacy', 'History and privacy changed'],
  ['/api/script', 'Script saved'],
  ['/api/delete-script', 'Script removed'],
  ['/api/load', 'Script loaded'],
])

// Additive, web-only metadata. The existing sessions.expires remains the
// authority for *every* reader, including the IRC service and push delivery.
export class Access {
  readonly #store: Database
  readonly lifetimeSeconds: number
  constructor(store: Database, lifetimeSeconds = sessionLifetime) {
    this.#store = store
    this.lifetimeSeconds = lifetimeSeconds
    store.db.exec(`
      CREATE TABLE IF NOT EXISTS access_settings (
        id INTEGER PRIMARY KEY CHECK(id=1), minutes INTEGER NOT NULL,
        handle TEXT NOT NULL
      ) STRICT;
      CREATE TABLE IF NOT EXISTS passkeys (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        credential TEXT NOT NULL UNIQUE, public_key BLOB NOT NULL, counter INTEGER NOT NULL,
        device TEXT NOT NULL, created INTEGER NOT NULL, used INTEGER NOT NULL DEFAULT 0
      ) STRICT;
      CREATE TABLE IF NOT EXISTS devices (
        session TEXT PRIMARY KEY REFERENCES sessions(hash) ON DELETE CASCADE,
        id TEXT NOT NULL UNIQUE, device TEXT NOT NULL, created INTEGER NOT NULL, active INTEGER NOT NULL,
        passkey INTEGER REFERENCES passkeys(id) ON DELETE SET NULL
      ) STRICT;
      CREATE TABLE IF NOT EXISTS access_log (
        id INTEGER PRIMARY KEY AUTOINCREMENT, time INTEGER NOT NULL,
        event TEXT NOT NULL, device TEXT NOT NULL
      ) STRICT;
    `)
    store.sql
      .run`INSERT OR IGNORE INTO access_settings VALUES(1,0,${randomBytes(32).toString('base64url')})`
    // Older clients already have valid cookies. Preserve them without
    // pretending to know their device name or most recent interaction.
    store.sql.run`INSERT OR IGNORE INTO devices(session,id,device,created,active)
      SELECT hash,lower(hex(randomblob(16))),'Existing session',expires-${lifetimeSeconds * 1000},0
      FROM sessions WHERE expires>${Date.now()}`
    this.#trim()
  }

  #trim() {
    this.#store.sql.run`DELETE FROM access_log WHERE time<${Date.now() - 90 * 86400000} OR
      id <= (SELECT id FROM access_log ORDER BY id DESC LIMIT 1 OFFSET 200)`
  }

  record(event: AccessEvent, device: string) {
    this.#store.sql
      .run`INSERT INTO access_log(time,event,device) VALUES(${Date.now()},${event},${device})`
    this.#trim()
  }

  admin(path: string, session: string) {
    const action = actions.get(path)
    if (!action) return
    const device = this.#store.sql.get`SELECT device FROM devices WHERE session=${session}`?.device
    if (device) this.record(action, String(device))
  }

  #minutes() {
    return Number(this.#store.sql.get`SELECT minutes FROM access_settings WHERE id=1`?.minutes)
  }

  #deadline(created: number, now: number, minutes: number) {
    const absolute = created + this.lifetimeSeconds * 1000
    return minutes ? Math.min(absolute, now + minutes * 60000) : absolute
  }

  issue(session: string, device: string, event: AccessEvent, passkey?: number) {
    const { sql } = this.#store
    const now = Date.now()
    const expires = this.#deadline(now, now, this.#minutes())
    sql.run`DELETE FROM sessions WHERE expires<=${now}`
    sql.run`INSERT INTO sessions(hash,expires) VALUES(${session},${expires})`
    sql.run`INSERT INTO devices VALUES(${session},${randomBytes(16).toString('hex')},${device},${now},${now},${passkey ?? null})`
    this.record(event, device)
  }

  remaining(session: string) {
    const minutes = this.#minutes()
    if (!minutes) return
    const expires = Number(
      this.#store.sql.get`SELECT expires FROM sessions WHERE hash=${session}`?.expires,
    )
    return { minutes, remainingMs: Math.max(0, expires - Date.now()) }
  }

  touch(session: string) {
    const { sql } = this.#store
    const row = sql.get`SELECT active,created FROM devices WHERE session=${session}`
    const minutes = this.#minutes()
    const now = Date.now()
    if (!row || now - Number(row.active) < (minutes ? 5000 : 60000)) return
    this.#store.transaction(() => {
      check(this.#store.active(session), 'Sign in again.', 401)
      sql.run`UPDATE devices SET active=${now} WHERE session=${session}`
      if (minutes) {
        const expires = this.#deadline(Number(row.created), now, minutes)
        sql.run`UPDATE sessions SET expires=${expires} WHERE hash=${session}`
      }
    })
  }

  info(
    session: string,
    passkeysEnabled: boolean,
    subscribed: (id: string) => boolean,
  ): SecurityInfo {
    const { sql } = this.#store
    const now = Date.now()
    const devices = sql.all`SELECT d.*,s.expires FROM devices d JOIN sessions s ON s.hash=d.session
      WHERE s.expires>${now} ORDER BY d.session=${session} DESC,d.active DESC`
    const passkeys = sql.all`SELECT id,device,created,used FROM passkeys ORDER BY created DESC`
    const log = sql.all`SELECT time,event,device FROM access_log WHERE time>=${now - 90 * 86400000} ORDER BY id DESC LIMIT 100`
    return {
      lockMinutes: this.#minutes(),
      passkeysEnabled,
      devices: devices.map((row) => ({
        id: String(row.id),
        device: String(row.device),
        createdAt: Number(row.created),
        lastActive: Number(row.active),
        expiresAt: Number(row.expires),
        push: subscribed(String(row.session)),
        passkey: row.passkey !== null,
        current: row.session === session,
      })),
      passkeys: passkeys.map((row) => ({
        id: Number(row.id),
        device: String(row.device),
        createdAt: Number(row.created),
        lastUsed: Number(row.used),
        current: devices.some((device) => device.session === session && device.passkey === row.id),
      })),
      log: log.map((row) => ({
        time: Number(row.time),
        event: String(row.event),
        device: String(row.device),
      })),
    }
  }

  change(session: string, device: string, body: Record<string, unknown>) {
    const { sql } = this.#store
    this.#store.transaction(() => {
      check(this.#store.active(session), 'Sign in again.', 401)
      check(Object.keys(body).length === 2 && 'password' in body, 'Select one security setting.')
      if ('revoke' in body) {
        const id = string(body.revoke, 'device', 32)
        const result = sql.run`DELETE FROM sessions WHERE hash!=${session} AND hash=(SELECT session FROM devices WHERE id=${id})`
        check(result.changes, 'Select another active session.', 409)
        this.record('Session revoked', device)
      } else if (body.revokeOthers === true) {
        sql.run`DELETE FROM sessions WHERE hash!=${session}`
        this.record('Other sessions revoked', device)
      } else if ('removePasskey' in body) {
        const id = integer(body.removePasskey, 1)
        // Current session was just reauthenticated with the password.
        sql.run`DELETE FROM sessions WHERE hash!=${session} AND hash IN (SELECT session FROM devices WHERE passkey=${id})`
        check(
          sql.run`DELETE FROM passkeys WHERE id=${id}`.changes,
          'Passkey no longer exists.',
          409,
        )
        this.record('Passkey removed', device)
      } else if ('lockMinutes' in body) {
        const minutes = integer(body.lockMinutes)
        check([0, 1, 5, 15, 30, 60].includes(minutes), 'Choose a supported timeout.')
        const now = Date.now()
        sql.run`UPDATE access_settings SET minutes=${minutes} WHERE id=1`
        for (const row of sql.all`SELECT session,created FROM devices JOIN sessions ON session=hash WHERE expires>${now}`) {
          const expires = this.#deadline(Number(row.created), now, minutes)
          sql.run`UPDATE sessions SET expires=${expires} WHERE hash=${row.session}`
        }
        this.record('Idle timeout changed', device)
      } else check(false, 'Invalid security setting.')
    })
  }
}
