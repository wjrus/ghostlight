import type { HistoryPolicy } from '../contract.ts'
import { validChannel } from '../irc-rules.ts'
import { fold, type IrcState } from './irc.ts'
import type { Store } from './store.ts'
import { check, integer, targetName } from './validation.ts'

const day = 86_400_000
function limit(value: unknown) {
  const days = integer(value)
  check([0, 1, 7, 30, 90, 365].includes(days), 'Invalid history limit.')
  return days
}

// The empty key stores the network default and the revision for all its
// dialogs. Keep chat policies through a close and reopen, even if old hidden
// rows are later trimmed. They disappear when their network is removed.
export class HistoryPolicies {
  readonly #store: Store
  readonly #current = new Map<string, Map<string, HistoryPolicy>>()
  readonly #sensitive = new Map<string, Map<string, string[]>>()
  constructor(store: Store) {
    this.#store = store
    store.db.exec(`CREATE TABLE IF NOT EXISTS history_policy(
      network TEXT NOT NULL REFERENCES networks(id) ON DELETE CASCADE,
      key TEXT NOT NULL,
      days INTEGER NOT NULL CHECK(days IN (0,1,7,30,90,365)),
      sensitive INTEGER NOT NULL CHECK(sensitive IN (0,1) AND (key!='' OR sensitive=0)),
      revision INTEGER NOT NULL,
      PRIMARY KEY(network,key)
    ) STRICT`)
    if (!store.sql.get`SELECT 1 FROM pragma_table_info('history_policy') WHERE name='permanent'`)
      store.db.exec(`ALTER TABLE history_policy ADD COLUMN permanent INTEGER NOT NULL DEFAULT 0
        CHECK(permanent=0 OR (permanent=1 AND substr(key,1,1) IN ('#','&') AND days=0 AND sensitive=0))`)
    this.reload()
  }

  // Build this only on installations using channel logs. Date-range statistics
  // can then seek past years of older lines. Restores can also introduce logs.
  #indexLogs() {
    this.#store.db.exec('CREATE INDEX IF NOT EXISTS chat_time ON messages(network,key,time)')
  }

  reload() {
    const rows = this.#store.sql.all`SELECT * FROM history_policy`
    if (rows.some((row) => row.permanent)) this.#indexLogs()
    this.#current.clear()
    this.#sensitive.clear()
    for (const row of rows) {
      const network = String(row.network)
      const key = String(row.key)
      const entries = this.#current.get(network) ?? new Map<string, HistoryPolicy>()
      entries.set(key, {
        days: Number(row.days),
        sensitive: Boolean(row.sensitive),
        ...(row.permanent && { permanent: true }),
        revision: Number(row.revision),
      })
      this.#current.set(network, entries)
      if (row.sensitive) {
        // Index the broadest possible equivalence class. An ISUPPORT change
        // can narrow it without changing any durable ASCII chat keys.
        const aliases = this.#sensitive.get(network) ?? new Map<string, string[]>()
        const folded = fold(key, 'rfc1459')
        const names = aliases.get(folded) ?? []
        names.push(key)
        aliases.set(folded, names)
        this.#sensitive.set(network, aliases)
      }
    }
  }

  get(network: string, target = '') {
    return this.#current.get(network)?.get(fold(target, 'ascii'))
  }

  // Prefer the exact private view. If multiple saved views match a third
  // spelling, discard the line to avoid publishing it to the wrong view.
  sensitiveTarget(network: string, target: string, irc: IrcState) {
    const names = this.#sensitive.get(network)?.get(fold(target, 'rfc1459'))
    if (!names) return
    if (this.get(network, target)?.sensitive) return target
    const live = irc.fold(target)
    let result: string | undefined
    for (const key of names) {
      if (irc.fold(key) !== live) continue
      if (result) return null
      result = key
    }
    return result
  }

  #save(
    network: string,
    key: string,
    days: number,
    sensitive: boolean,
    revision: number,
    permanent = false,
  ) {
    this.#store.sql.run`INSERT INTO history_policy(network,key,days,sensitive,revision,permanent)
      VALUES(${network},${key},${days},${Number(sensitive)},${revision},${Number(permanent)})
      ON CONFLICT(network,key) DO UPDATE SET days=excluded.days,sensitive=excluded.sensitive,
        revision=excluded.revision,permanent=excluded.permanent`
  }

  // DELETE cascades to saved messages, alerts and attached notes. Rebuild
  // counters and the tail only for chats which actually lost messages.
  #erase(network: string, key: string, scope: unknown, value: unknown) {
    const { sql } = this.#store
    const affected = new Set<string>()
    const remove = (chat: string) => {
      let count
      if (scope === 'message') {
        const id = integer(value, 1)
        count = sql.run`DELETE FROM messages WHERE network=${network} AND key=${chat} AND id=${id}`
          .changes
        check(count, 'Message is no longer available.', 404)
      } else if (scope === 'all') {
        count = sql.run`DELETE FROM messages WHERE network=${network} AND key=${chat}`.changes
      } else {
        const time = integer(value, 1)
        check(scope === 'before' || scope === 'since', 'Choose a deletion range.')
        count =
          scope === 'before'
            ? sql.run`DELETE FROM messages WHERE network=${network} AND key=${chat} AND time<${time}`
                .changes
            : sql.run`DELETE FROM messages WHERE network=${network} AND key=${chat} AND time>=${time}`
                .changes
      }
      if (count) affected.add(chat)
      return Number(count)
    }
    let count = 0
    if (key) count = remove(key)
    else {
      // Only automatic network expiration uses the empty key. Select eligible
      // chats first so the sweep never walks a permanent channel's history.
      for (const row of sql.all`SELECT key FROM chats WHERE network=${network}
        AND key NOT IN (SELECT key FROM history_policy WHERE network=${network} AND permanent=1)`)
        count += remove(String(row.key))
    }
    for (const target of affected) this.#store.recount(network, target)
    return count
  }

  #enforce(network: string, now: number) {
    const { sql } = this.#store
    let removed = 0
    for (const row of sql.all`SELECT key,days FROM history_policy WHERE network=${network} AND days>0`)
      removed += this.#erase(network, String(row.key), 'before', now - Number(row.days) * day)
    return removed
  }

  #suppress(network: string, key: string) {
    const { sql } = this.#store
    const exists = (name: string) => sql.get`SELECT 1 FROM sqlite_schema WHERE name=${name}`
    sql.run`UPDATE chats SET read_through=last_id,unread=0,mentions=0 WHERE network=${network} AND key=${key}`
    if (exists('message_alerts'))
      sql.run`DELETE FROM message_alerts WHERE id IN (SELECT id FROM messages WHERE network=${network} AND key=${key})`
    if (exists('watch_alerts'))
      sql.run`DELETE FROM watch_alerts WHERE network=${network} AND key=${key}`
    if (exists('reading_list'))
      sql.run`UPDATE reading_list SET due=0 WHERE id IN (SELECT id FROM messages WHERE network=${network} AND key=${key})`
  }

  change(network: string, body: Record<string, unknown>) {
    const target = targetName(body.target)
    const key = fold(target, 'ascii')
    check(body.confirm === true, 'Confirm this history change.')
    const prior = this.get(network)
    const wasPermanent = this.get(network, key)?.permanent
    const revision = integer(body.revision)
    check(
      revision === (prior?.revision ?? 0),
      'History changed elsewhere. Reopen this dialog.',
      409,
    )
    const removed = this.#store.transaction(() => {
      check(this.#store.isOpen(network, target), 'Chat is no longer open.', 409)
      let count = 0
      let networkDays = prior?.days ?? 0
      if (body.action === 'save') {
        networkDays = limit(body.networkDays)
        const days = limit(body.days)
        const { sensitive, eraseExisting, permanent = false } = body
        check(
          !wasPermanent || body.permanent !== undefined,
          'Reload Ghostlight to change permanent logging.',
          409,
        )
        check(
          typeof sensitive === 'boolean' &&
            typeof eraseExisting === 'boolean' &&
            typeof permanent === 'boolean' &&
            (!permanent || (validChannel(target) && !days && !sensitive)) &&
            (!sensitive || target !== '*') &&
            (!eraseExisting || sensitive),
          'Invalid privacy setting.',
        )
        if (!days && !sensitive && !permanent)
          this.#store.sql.run`DELETE FROM history_policy WHERE network=${network} AND key=${key}`
        else {
          this.#save(network, key, days, sensitive, revision + 1, permanent)
          check(
            !this.#store.sql
              .get`SELECT 1 FROM history_policy WHERE network=${network} AND key!='' LIMIT 1 OFFSET 512`,
            'Customize at most 512 chats per network.',
          )
          if (permanent && !wasPermanent) this.#indexLogs()
        }
        if (eraseExisting) count += this.#erase(network, key, 'all', undefined)
        if (sensitive) this.#suppress(network, key)
      } else {
        check(body.action === 'erase', 'Choose a history action.')
        count += this.#erase(network, key, body.scope, body.value)
      }
      this.#save(network, '', networkDays, false, revision + 1)
      if (body.action === 'save') {
        count += this.#enforce(network, Date.now())
        if (wasPermanent && !body.permanent) {
          const { removed } = this.#store.trimHistory(network)
          // The whole former log may have fallen outside the network window.
          if (removed) this.#store.recount(network, key)
          count += removed
        }
      }
      return count
    })
    this.reload()
    return { removed }
  }

  // The IRC process owns writes. A clock sweep also covers quiet networks
  // and periods when no browser is connected.
  expire(now = Date.now()) {
    let removed = 0
    for (const [network, policies] of this.#current) {
      if (![...policies.values()].some((policy) => policy.days)) continue
      const prior = this.get(network)
      removed += this.#store.transaction(() => {
        const count = this.#enforce(network, now)
        if (count) this.#save(network, '', prior?.days ?? 0, false, (prior?.revision ?? 0) + 1)
        return count
      })
    }
    if (removed) this.reload()
    return removed
  }
}
