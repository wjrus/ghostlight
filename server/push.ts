import { createHash, createHmac, randomBytes } from 'node:crypto'
import { readFileSync, writeFileSync, existsSync } from 'node:fs'
import { request } from 'node:https'
import {
  generateRequestDetails,
  generateVAPIDKeys,
  type PushSubscription,
  type VapidKeys,
} from 'web-push'
import type { Database } from './database.ts'
import type { Blocked } from './watches.ts'
import { open, seal } from './seal.ts'
import { onPublicAddress } from './transport.ts'
import { check, object, string } from './validation.ts'

type VapidDetails = VapidKeys & { subject: string }
export type WebIdentity = VapidKeys & { key: Buffer }
const providers = new Set([
  'fcm.googleapis.com',
  'updates.push.services.mozilla.com',
  'web.push.apple.com',
])

function subscription(value: unknown): PushSubscription {
  const data = object(value)
  const endpoint = string(data.endpoint, 'push endpoint', 2048)
  const url = URL.canParse(endpoint) ? new URL(endpoint) : undefined
  check(
    url &&
      url.protocol === 'https:' &&
      !url.username &&
      !url.password &&
      !url.port &&
      !url.hash &&
      providers.has(url.hostname) &&
      url.pathname.length > 1,
    'Unsupported push provider.',
  )
  const keys = object(data.keys)
  function key(name: string, size: number) {
    const value = string(keys[name], 'subscription key', 90)
    const bytes = Buffer.from(value, 'base64url')
    check(
      bytes.length === size && bytes.toString('base64url') === value,
      'Invalid subscription key.',
    )
    return value
  }
  return { endpoint: url.href, keys: { p256dh: key('p256dh', 65), auth: key('auth', 16) } }
}

type Alert = { id: number; kind: 'message' | 'reminder' | 'watch' }
export function pushRequest(details: VapidDetails, sub: PushSubscription, alert: Alert) {
  return generateRequestDetails(sub, JSON.stringify(alert), {
    TTL: 300,
    vapidDetails: details,
    topic: alert.kind,
  })
}

async function send(details: VapidDetails, sub: PushSubscription, alert: Alert) {
  const data = pushRequest(details, sub, alert)
  const url = new URL(sub.endpoint)
  const signal = AbortSignal.timeout(8000)
  return onPublicAddress(
    url.hostname,
    signal,
    (address) =>
      new Promise<number>((resolve, reject) => {
        const delivery = request(
          {
            host: address,
            servername: url.hostname,
            method: 'POST',
            agent: false,
            signal,
            path: url.pathname + url.search,
            headers: { ...data.headers, Host: url.hostname },
          },
          (response) => {
            resolve(response.statusCode ?? 500)
            response.destroy()
          },
        )
        delivery.once('error', reject)
        delivery.end(data.body)
      }),
  )
}

// Older installations may lack some tables. Subscriptions alone can be
// replaced by re-enrolling, but a new key cannot recover personal content.
function needsIdentity({ sql }: Database) {
  const table = (name: string) =>
    sql.get`SELECT 1 FROM sqlite_schema WHERE type='table' AND name=${name}`
  return (
    (table('personal_notes') && sql.get`SELECT 1 FROM personal_notes LIMIT 1`) ||
    (table('saved_searches') && sql.get`SELECT 1 FROM saved_searches LIMIT 1`) ||
    (table('watches') && sql.get`SELECT 1 FROM watches LIMIT 1`)
  )
}

export function webIdentity(database: Database, path: string): WebIdentity {
  const recovery =
    'Restore the matching web notification key in the notifications volume before starting web.'
  if (!existsSync(path)) {
    if (needsIdentity(database)) throw new Error(recovery)
    writeFileSync(
      path,
      JSON.stringify({ ...generateVAPIDKeys(), key: randomBytes(32).toString('base64url') }),
      { flag: 'wx', mode: 0o600 },
    )
  }
  try {
    const data = object(JSON.parse(readFileSync(path, 'utf8')))
    const key = Buffer.from(string(data.key, 'notification key'), 'base64url')
    check(key.length === 32, 'Invalid web notification key.')
    return {
      publicKey: string(data.publicKey, 'public key'),
      privateKey: string(data.privateKey, 'private key'),
      key,
    }
  } catch {
    // JSON parser errors can include excerpts of the key file.
    throw new Error('Unreadable web notification identity. ' + recovery)
  }
}

// This v1 KDF prefix is part of the storage format. Changing it would make
// existing encrypted notes and watches unreadable.
const keyDomainV1 = Buffer.from('657069637765623a', 'hex')

// Domain-separate saved rules from subscriptions. Production also supplies
// this file for local HTTP deployments with push delivery disabled.
export function webKey(
  identity: Pick<WebIdentity, 'key'> | undefined,
  purpose: 'personal' | 'watches',
) {
  if (!identity) return randomBytes(32)
  return createHmac('sha256', identity.key)
    .update(keyDomainV1)
    .update(purpose + ':v1')
    .digest()
}

function watchThrough(database: Database) {
  const { sql } = database
  return sql.get`SELECT 1 FROM sqlite_schema WHERE name='watch_alerts'`
    ? Number(sql.get`SELECT coalesce(max(id),0) AS id FROM watch_alerts`?.id)
    : 0
}

// A session deletion cascades through subscriptions even while the web process is stopped.
export class PushService {
  readonly #database: Database
  readonly #details: VapidDetails
  readonly #key: Buffer
  readonly #deliver: typeof send
  readonly #allowed?: () => boolean
  readonly #blocked: Blocked
  readonly #timer: NodeJS.Timeout
  #stopped = false
  #busy = false

  constructor(
    database: Database,
    origin: string,
    identity: WebIdentity,
    deliver = send,
    blocked: Blocked = () => false,
    allowed?: () => boolean,
  ) {
    this.#database = database
    this.#deliver = deliver
    this.#blocked = blocked
    this.#allowed = allowed
    const { publicKey, privateKey, key } = identity
    this.#details = { subject: origin, publicKey, privateKey }
    this.#key = key
    database.db.exec(`CREATE TABLE IF NOT EXISTS subscriptions(
      session TEXT PRIMARY KEY REFERENCES sessions(hash) ON DELETE CASCADE,
      endpoint_hash TEXT UNIQUE NOT NULL, payload BLOB NOT NULL, through INTEGER NOT NULL, checked INTEGER NOT NULL
    ) STRICT;
    CREATE TABLE IF NOT EXISTS watch_delivery (
      session TEXT PRIMARY KEY REFERENCES subscriptions(session) ON DELETE CASCADE,
      through INTEGER NOT NULL
    ) STRICT`)
    this.#timer = setInterval(
      () => void this.poll().catch(() => console.error('Push delivery paused.')),
      10000,
    ).unref()
  }

  stop() {
    this.#stopped = true
    clearInterval(this.#timer)
  }

  status(session: string) {
    if (this.#allowed && !this.#allowed()) return { enabled: false, publicKey: '' }
    const row = this.#database.sql.get`SELECT payload FROM subscriptions WHERE session=${session}`
    let enabled = false
    if (row) {
      // After an identity volume is replaced the owner can subscribe again.
      try {
        open(this.#key, session, row.payload)
        enabled = true
      } catch {
        enabled = false
      }
    }
    return { publicKey: this.#details.publicKey, enabled }
  }

  configure(session: string, body: Record<string, unknown>) {
    const { sql } = this.#database
    if (body.enabled === false) {
      sql.run`DELETE FROM subscriptions WHERE session=${session}`
      return { enabled: false }
    }
    check(!this.#allowed || this.#allowed(), 'Push is disabled.', 403)
    const sub = subscription(body.subscription)
    try {
      pushRequest(this.#details, sub, { id: 1, kind: 'message' })
    } catch {
      check(false, 'Invalid subscription.')
    }
    const hash = createHash('sha256').update(sub.endpoint).digest('hex')
    const payload = seal(this.#key, session, JSON.stringify(sub))
    this.#database.transaction(() => {
      sql.run`DELETE FROM subscriptions WHERE session=${session} OR endpoint_hash=${hash} OR session IN (SELECT hash FROM sessions WHERE expires<=${Date.now()})`
      check(
        Number(sql.get`SELECT count(*) AS n FROM subscriptions`?.n) < (this.#allowed ? 4 : 12),
        'Too many push subscriptions.',
      )
      sql.run`INSERT INTO subscriptions VALUES(${session},${hash},${payload},(SELECT coalesce(max(id),0) FROM messages),${Date.now()})`
      sql.run`INSERT INTO watch_delivery VALUES(${session},${watchThrough(this.#database)})`
    })
    return { enabled: true }
  }

  #acknowledge(session: string, payload: Uint8Array, through: number) {
    this.#database.sql.run`INSERT INTO watch_delivery(session,through)
      SELECT session,${through} FROM subscriptions WHERE session=${session} AND payload=${payload}
      ON CONFLICT(session) DO UPDATE SET through=excluded.through`
  }

  async poll() {
    if (this.#busy || this.#stopped || (this.#allowed && !this.#allowed())) return
    this.#busy = true
    try {
      const { sql } = this.#database
      const now = Date.now()
      const clients = sql.all`SELECT subscriptions.*,coalesce(w.through,0) AS watched FROM subscriptions JOIN sessions ON sessions.hash=subscriptions.session
        LEFT JOIN watch_delivery w ON w.session=subscriptions.session WHERE expires>${now}`
      if (!clients.length) return
      const through = Number(sql.get`SELECT coalesce(max(id),0) AS id FROM messages`?.id)
      const latestWatch = watchThrough(this.#database)
      const alerts = sql.get`SELECT 1 FROM sqlite_schema WHERE name='message_alerts'`
      const reminders = sql.get`SELECT 1 FROM sqlite_schema WHERE name='reading_list'`
      await Promise.allSettled(
        clients.map(async (client) => {
          const session = String(client.session)
          const payload = client.payload
          if (!(payload instanceof Uint8Array)) return
          // Coalesce bursts and skip stale activity after a long outage.
          const since = Math.max(Number(client.checked), now - 300000)
          const message =
            alerts && through > Number(client.through)
              ? sql.get`SELECT m.id,m.network,c.target FROM message_alerts a
          JOIN messages m ON m.id=a.id JOIN chats c ON c.network=m.network AND c.key=m.key
          WHERE a.id>${Number(client.through)} AND a.id<=${through} AND m.time>${now - 300000} AND c.hidden=0 AND m.id>c.read_through
          ORDER BY a.id DESC LIMIT 1`
              : undefined
          const reminder =
            reminders &&
            sql.get`SELECT id FROM reading_list WHERE due>${since} AND due<=${now} ORDER BY due DESC LIMIT 1`
          const watch =
            latestWatch > Number(client.watched)
              ? sql.get`SELECT a.id,a.message,a.network,c.target FROM watch_alerts a
              JOIN chats c ON c.network=a.network AND c.key=a.key
              WHERE a.id>${Number(client.watched)} AND a.id<=${latestWatch} AND a.time>${now - 300000}
                AND c.hidden=0 AND (a.message IS NULL OR a.message>c.read_through)
              ORDER BY a.id DESC LIMIT 1`
              : undefined
          if (
            !reminder &&
            through === Number(client.through) &&
            latestWatch <= Number(client.watched)
          )
            return
          const alreadySent =
            watch?.message &&
            alerts &&
            Number(watch.message) <= Number(client.through) &&
            sql.get`SELECT 1 FROM message_alerts WHERE id=${watch.message}`
          for (const [kind, row] of [
            ['reminder', reminder],
            ['watch', alreadySent ? undefined : watch],
            ['message', message?.id === watch?.message ? undefined : message],
          ] as const) {
            if (kind === 'watch' && !row && latestWatch > Number(client.watched))
              this.#acknowledge(session, payload, latestWatch)
            if (!row) continue
            if (
              kind !== 'reminder' &&
              this.#blocked(String(row.network), String(row.target), Date.now())
            ) {
              if (kind === 'watch') this.#acknowledge(session, payload, latestWatch)
              continue
            }
            if (
              this.#stopped ||
              (this.#allowed && !this.#allowed()) ||
              !this.#database.active(session) ||
              !sql.get`SELECT 1 FROM subscriptions WHERE session=${session} AND payload=${payload}`
            )
              return
            const sub = subscription(JSON.parse(open(this.#key, session, client.payload)))
            const status = await this.#deliver(this.#details, sub, { id: Number(row.id), kind })
            if (this.#stopped) return
            if (status === 404 || status === 410) {
              sql.run`DELETE FROM subscriptions WHERE session=${session} AND payload=${payload}`
              return
            }
            if (status >= 500 || status === 429) return
            if (kind === 'watch') this.#acknowledge(session, payload, latestWatch)
            if (kind === 'reminder')
              sql.run`UPDATE subscriptions SET checked=${now} WHERE session=${session} AND payload=${payload}`
          }
          if (through !== Number(client.through))
            sql.run`UPDATE subscriptions SET through=${through} WHERE session=${session} AND payload=${payload}`
        }),
      )
    } finally {
      this.#busy = false
    }
  }
}
