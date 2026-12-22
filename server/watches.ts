import type {
  AccountPreferences,
  Member,
  SavedSearch,
  State,
  Watch,
  WatchList,
} from '../contract.ts'
import { validChannel, validNick } from '../irc-rules.ts'
import type { Database } from './database.ts'
import { validateSearch } from './history-query.ts'
import { fold } from './irc.ts'
import { open, seal } from './seal.ts'
import { check, integer, object, string, targetName } from './validation.ts'

export type Blocked = (networkId: string, target: string, time: number) => boolean

const batchSize = 128
const ascii = (value: string) => fold(value, 'ascii')
const messages = (rule: Watch) => rule.kind === 'speaker' || rule.kind === 'phrase'

function fields(data: Record<string, unknown>, allowed: string[]) {
  check(
    Object.keys(data).every((key) => allowed.includes(key)),
    'Invalid watch settings.',
  )
}

function network(database: Database, data: Record<string, unknown>) {
  if (data.networkId === undefined) return {}
  const networkId = string(data.networkId, 'network', 100)
  check(database.sql.get`SELECT 1 FROM networks WHERE id=${networkId}`, 'Network not found.', 404)
  return { networkId }
}

function ruleInput(database: Database, data: Record<string, unknown>): Omit<Watch, 'id'> {
  fields(data, ['kind', 'value', 'networkId', 'target', 'once', 'expiresAt'])
  const { kind, once } = data
  check(
    kind === 'speaker' || kind === 'phrase' || kind === 'join' || kind === 'op' || kind === 'topic',
    'Invalid watch.',
  )
  check(typeof once === 'boolean', 'Invalid repeat setting.')
  const expiresAt = integer(data.expiresAt)
  const now = Date.now()
  check(
    !expiresAt || (expiresAt > now && expiresAt <= now + 365 * 86400000),
    'Choose an expiration within one year.',
  )
  const value = string(data.value, 'watch text', 128, 0).trim()
  if (kind === 'speaker' || kind === 'join') check(validNick(value), 'Enter a valid nickname.')
  else if (kind === 'phrase') check(value, 'Enter a phrase.')
  else check(!value, 'Unexpected watch text.')
  const scope = network(database, data)
  const target = data.target === undefined ? undefined : targetName(data.target)
  if (target) {
    check(scope.networkId && target !== '*', 'Select a network and conversation.')
    check(
      !database.sql
        .get`SELECT 1 FROM history_policy WHERE network=${scope.networkId} AND key=${ascii(target)} AND sensitive=1`,
      'Watches are disabled for sensitive chats.',
      409,
    )
    check(
      database.sql
        .get`SELECT 1 FROM chats WHERE network=${scope.networkId} AND key=${ascii(target)} AND hidden=0`,
      'Chat not found.',
      404,
    )
  }
  if (kind === 'join' || kind === 'op' || kind === 'topic')
    check(target && validChannel(target), 'Select a channel.')
  return { kind, value, ...scope, ...(target && { target }), once, expiresAt }
}

// applySync preserves unchanged arrays. Index each watched roster once even
// when several rules follow the same busy channel. EPIC5 accepts ASCII nicks.
const rosters = new WeakMap<Member[], Map<string, string>>()

// Compare only published EPIC5 membership. A fresh stream or network connection
// establishes a new baseline. No guesswork from human-readable event lines.
function presence(state: State, rule: Watch) {
  const network = state.networks.find((item) => item.id === rule.networkId)
  if (network?.status !== 'online') return
  const key = ascii(rule.target!)
  const chat = network.chats.find((item) => item.joined && ascii(item.target) === key)
  if (!chat) return
  let roster = rosters.get(chat.members)
  if (!roster) {
    roster = new Map()
    for (const member of chat.members) roster.set(member.nick.toLowerCase(), member.prefix)
    rosters.set(chat.members, roster)
  }
  const prefix = roster.get(ascii(network.currentNick))
  if (prefix === undefined) return
  const value =
    rule.kind === 'topic'
      ? chat.topic
      : rule.kind === 'join'
        ? roster.has(ascii(rule.value))
        : ['@', '&', '~'].includes(prefix)
  return { value, connection: network.connectedAt, target: chat.target }
}

// Keep the criteria only once, sealed under the web identity. Inactive
// criteria are retained only while a match still refers to them. References
// to messages and networks follow the existing retention/deletion policy.
export class Watches {
  readonly #database: Database
  readonly #key: Buffer
  readonly #blocked: Blocked

  constructor(database: Database, key: Buffer, blocked: Blocked = () => false) {
    this.#database = database
    this.#key = key
    this.#blocked = blocked
    database.db.exec(`
      CREATE TABLE IF NOT EXISTS saved_searches (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        network TEXT REFERENCES networks ON DELETE CASCADE,
        settings BLOB NOT NULL
      ) STRICT;
      CREATE TABLE IF NOT EXISTS watches (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        network TEXT REFERENCES networks ON DELETE CASCADE,
        settings BLOB NOT NULL, through INTEGER NOT NULL,
        expires INTEGER NOT NULL, active INTEGER NOT NULL DEFAULT 1
      ) STRICT;
      CREATE TABLE IF NOT EXISTS watch_alerts (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        watch INTEGER NOT NULL REFERENCES watches ON DELETE CASCADE,
        network TEXT NOT NULL, key TEXT NOT NULL, time INTEGER NOT NULL,
        message INTEGER REFERENCES messages ON DELETE CASCADE,
        FOREIGN KEY(network,key) REFERENCES chats ON DELETE CASCADE
      ) STRICT;
      CREATE INDEX IF NOT EXISTS watch_messages ON watch_alerts(message);
      CREATE TRIGGER IF NOT EXISTS discard_watch AFTER DELETE ON watch_alerts
      BEGIN
        DELETE FROM watches WHERE id=old.watch AND active=0
          AND NOT EXISTS(SELECT 1 FROM watch_alerts WHERE watch=old.watch);
      END;
    `)
  }

  #read<T>(name: string, id: number, settings: unknown): T {
    try {
      return { id, ...JSON.parse(open(this.#key, name + id, settings)) }
    } catch {
      check(
        false,
        'Restore the matching web notification key to access saved watches and searches.',
        503,
      )
    }
  }

  #searches() {
    return this.#database.sql.all`SELECT id,settings FROM saved_searches ORDER BY id`.map((row) =>
      this.#read<SavedSearch>('search:', Number(row.id), row.settings),
    )
  }

  list(): WatchList {
    const { sql } = this.#database
    const rules = new Map<number, Watch>()
    const watches: Watch[] = []
    for (const row of sql.all`SELECT id,active,settings,expires FROM watches ORDER BY id`) {
      const rule = this.#read<Watch>('watch:', Number(row.id), row.settings)
      rules.set(rule.id, rule)
      if (row.active && (!row.expires || Number(row.expires) > Date.now())) watches.push(rule)
    }
    const alerts =
      sql.all`SELECT a.*,c.target FROM watch_alerts a JOIN chats c ON c.network=a.network AND c.key=a.key ORDER BY a.id DESC`.map(
        (row) => ({
          id: Number(row.id),
          watch: rules.get(Number(row.watch))!,
          networkId: String(row.network),
          target: String(row.target),
          time: Number(row.time),
          ...(row.message != null && { messageId: Number(row.message) }),
        }),
      )
    return { watches, searches: this.#searches(), alerts }
  }

  #discard() {
    this.#database.sql
      .run`DELETE FROM watches WHERE active=0 AND id NOT IN (SELECT watch FROM watch_alerts)`
  }

  expire() {
    const { sql } = this.#database
    const now = Date.now()
    if (!sql.get`SELECT 1 FROM watches WHERE active AND expires>0 AND expires<=${now}`) return false
    return this.#database.transaction(() => {
      sql.run`UPDATE watches SET active=0 WHERE active AND expires>0 AND expires<=${now}`
      this.#discard()
      return true
    })
  }

  active() {
    return Boolean(this.#database.sql.get`SELECT 1 FROM watches WHERE active LIMIT 1`)
  }

  change(body: Record<string, unknown>) {
    const { sql } = this.#database
    check(Object.keys(body).length === 1, 'Choose one watch action.')
    this.expire()
    return this.#database.transaction(() => {
      if ('watch' in body) {
        const rule = ruleInput(this.#database, object(body.watch))
        check(
          Number(sql.get`SELECT count(*) AS n FROM watches WHERE active`?.n) < 32,
          'Keep up to 32 watches.',
        )
        const id = sql.run`INSERT INTO watches(network,through,expires,settings)
          VALUES(${rule.networkId ?? null},(SELECT coalesce(max(id),0) FROM messages),${rule.expiresAt},x'')`
          .lastInsertRowid
        const settings = seal(this.#key, 'watch:' + id, JSON.stringify(rule))
        sql.run`UPDATE watches SET settings=${settings} WHERE id=${id}`
      } else if ('search' in body) {
        const data = object(body.search)
        fields(data, ['name', 'query', 'networkId'])
        const name = string(data.name, 'saved search name', 64).trim()
        const query = string(data.query, 'search text', 256).trim()
        check(name && query, 'Enter a name and search query.')
        validateSearch(query)
        const saved = this.#searches()
        check(saved.length < 24, 'Keep up to 24 saved searches.')
        check(
          !saved.some((item) => ascii(item.name) === ascii(name)),
          'Choose a different search name.',
        )
        const search = { name, query, ...network(this.#database, data) }
        const id =
          sql.run`INSERT INTO saved_searches(network,settings) VALUES(${search.networkId ?? null},x'')`
            .lastInsertRowid
        const settings = seal(this.#key, 'search:' + id, JSON.stringify(search))
        sql.run`UPDATE saved_searches SET settings=${settings} WHERE id=${id}`
      } else if ('removeWatch' in body) {
        sql.run`UPDATE watches SET active=0 WHERE id=${integer(body.removeWatch, 1)}`
        this.#discard()
      } else if ('removeSearch' in body) {
        sql.run`DELETE FROM saved_searches WHERE id=${integer(body.removeSearch, 1)}`
      } else if ('dismiss' in body) {
        sql.run`DELETE FROM watch_alerts WHERE id=${integer(body.dismiss, 1)}`
      } else check(false, 'Invalid watch action.')
      return this.list()
    })
  }

  #rules() {
    return this.#database.sql
      .all`SELECT * FROM watches WHERE active AND (expires=0 OR expires>${Date.now()})`.map(
      (row) => ({
        rule: this.#read<Watch>('watch:', Number(row.id), row.settings),
        through: Number(row.through),
      }),
    )
  }

  #quiet(
    prefs: AccountPreferences,
    networkId: string,
    target: string,
    time: number,
    nick?: string,
  ) {
    return (
      prefs.rooms?.[networkId + '/' + ascii(target)]?.notifications === 'none' ||
      (nick && prefs.mutedNicks?.[networkId]?.some((item) => ascii(item) === ascii(nick))) ||
      !!this.#database.sql
        .get`SELECT 1 FROM history_policy WHERE network=${networkId} AND key=${ascii(target)} AND sensitive=1` ||
      this.#blocked(networkId, target, time)
    )
  }

  #match(rule: Watch, networkId: string, target: string, time: number, messageId?: number) {
    const { sql } = this.#database
    sql.run`INSERT INTO watch_alerts(watch,network,key,time,message)
      VALUES(${rule.id},${networkId},${ascii(target)},${time},${messageId ?? null})`
    if (rule.once) sql.run`UPDATE watches SET active=0 WHERE id=${rule.id}`
  }

  #trim() {
    this.#database.sql.run`DELETE FROM watch_alerts WHERE id <=
      (SELECT id FROM watch_alerts ORDER BY id DESC LIMIT 1 OFFSET 100)`
  }

  observe(previous: State, next: State) {
    const matches: Watch[] = []
    for (const { rule } of this.#rules()) {
      if (messages(rule)) continue
      const before = presence(previous, rule)
      const after = presence(next, rule)
      if (
        !before ||
        !after ||
        before.connection !== after.connection ||
        before.value === after.value ||
        after.value === false
      )
        continue
      if (
        this.#quiet(
          next.preferences,
          rule.networkId!,
          after.target,
          Date.now(),
          rule.kind === 'join' ? rule.value : undefined,
        )
      )
        continue
      matches.push(rule)
    }
    if (!matches.length) return false
    return this.#database.transaction(() => {
      for (const rule of matches) this.#match(rule, rule.networkId!, rule.target!, Date.now())
      this.#trim()
      return true
    })
  }

  // Message IDs are AUTOINCREMENT. Catch up across web restarts in bounded
  // batches. Update cursors atomically with any alerts, even for muted traffic.
  scan(prefs: AccountPreferences) {
    const { sql } = this.#database
    const rules = this.#rules().filter(({ rule }) => messages(rule))
    const start = Math.min(...rules.map((item) => item.through))
    let changed = false
    if (!rules.length || !sql.get`SELECT 1 FROM messages WHERE id>${start} LIMIT 1`)
      return { changed, more: false }
    return this.#database.transaction(() => {
      const rows = sql.all`SELECT m.id,m.network,m.key,m.time,m.kind,m.self,m.nick,m.text,c.target,c.hidden
        FROM messages m JOIN chats c ON c.network=m.network AND c.key=m.key
        WHERE m.id>${start} ORDER BY m.id LIMIT ${batchSize}`
      if (!rows.length) return { changed, more: false }
      const last = Number(rows.at(-1)!.id)
      const muted = new Set(
        sql.get`SELECT 1 FROM sqlite_schema WHERE name='muted_messages'`
          ? sql.all`SELECT id FROM muted_messages WHERE id>${start} AND id<=${last}`.map((row) =>
              Number(row.id),
            )
          : [],
      )
      const done = new Set<number>()
      for (const row of rows) {
        const id = Number(row.id)
        if (
          row.self ||
          row.hidden ||
          row.target === '*' ||
          muted.has(id) ||
          !['message', 'action', 'notice'].includes(String(row.kind))
        )
          continue
        const networkId = String(row.network),
          target = String(row.target),
          time = Number(row.time),
          nick = String(row.nick)
        if (this.#quiet(prefs, networkId, target, time, nick)) continue
        const text = String(row.text).toLowerCase()
        for (const { rule, through } of rules) {
          if (
            id <= through ||
            done.has(rule.id) ||
            (rule.networkId && networkId !== rule.networkId) ||
            (rule.target && row.key !== ascii(rule.target))
          )
            continue
          const matched =
            rule.kind === 'speaker'
              ? ascii(nick) === ascii(rule.value)
              : text.includes(rule.value.toLowerCase())
          if (!matched) continue
          this.#match(rule, networkId, target, time, id)
          if (rule.once) done.add(rule.id)
          changed = true
        }
      }
      if (changed) this.#trim()
      sql.run`UPDATE watches SET through=${last} WHERE active AND through<${last}`
      return { changed, more: rows.length === batchSize }
    })
  }
}
