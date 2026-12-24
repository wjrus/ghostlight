import { validChannel } from '../irc-rules.ts'
import type { Database } from './database.ts'
import type { PersonalStore } from './personal.ts'
import type { Watches } from './watches.ts'
import type { PreparedSettings } from './portable.ts'
import { fold } from './irc.ts'
import { readingList } from './reading-list.ts'
import { badFile, maxPlain, tooLarge } from './backup-file.ts'
import { check, HttpError, integer, object, string, targetName } from './validation.ts'

export type Stores = { database: Database; personal: PersonalStore; watches: Watches }
const day = 86400000
const maxMeta = 12 * 1024 * 1024
const maxMessages = 12 * 100500
const maxRowBytes = 256 * 1024
const maxOpenChats = 512
const ascii = (value: string) => fold(value, 'ascii')
const keyOf = (network: string, target: string) => network + '/' + ascii(target)

function rows(value: unknown, limit: number) {
  check(Array.isArray(value) && value.length <= limit, badFile)
  return value.map(object)
}

function withinChatLimit(chats: Record<string, unknown>[]) {
  const open = new Map<string, number>()
  for (const chat of chats) {
    if (chat.hidden) continue
    const network = string(chat.network, 'network', 64)
    const count = (open.get(network) ?? 0) + 1
    if (count > maxOpenChats) return false
    open.set(network, count)
  }
  return true
}

export function backupStatus({ sql }: Database) {
  if (!sql.get`SELECT 1 FROM sqlite_schema WHERE name='backup_status'`) return {}
  const row = sql.get`SELECT exported,restored FROM backup_status WHERE id=1`
  return {
    ...(row?.exported ? { exportedAt: Number(row.exported) } : {}),
    ...(row?.restored ? { restoredAt: Number(row.restored) } : {}),
  }
}

export function canRestore({ sql }: Database) {
  return (
    !sql.get`SELECT 1 FROM networks LIMIT 1` &&
    !sql.get`SELECT 1 FROM scripts LIMIT 1` &&
    !sql.get`SELECT 1 FROM saved_searches LIMIT 1` &&
    !sql.get`SELECT 1 FROM watches LIMIT 1` &&
    !sql.get`SELECT 1 FROM sqlite_schema WHERE name IN ('theme_library','preferences')` &&
    !sql.get`SELECT 1 FROM backup_status WHERE restored>0`
  )
}

function limits(policies: Record<string, unknown>[]) {
  const sensitive = new Set<string>()
  const permanent = new Set<string>()
  const cutoff = new Map<string, number>()
  const now = Date.now()
  for (const row of policies) {
    const network = string(row.network, 'network', 64)
    const target = row.key === '' ? '' : targetName(row.key)
    const days = integer(row.days)
    check([0, 1, 7, 30, 90, 365].includes(days), badFile)
    const key = keyOf(network, target)
    if (flag(row.sensitive)) {
      check(target && target !== '*', badFile)
      sensitive.add(key)
    }
    // Older archives have no permanent flag. Only an explicit channel opt-in
    // can override the network limit, both on export and on restore.
    if (row.permanent !== undefined && flag(row.permanent)) {
      check(validChannel(target) && !days && !row.sensitive, badFile)
      permanent.add(key)
    }
    if (days) cutoff.set(key, now - days * day)
  }
  function retain(network: string, key: string, time: number) {
    const chat = network + '/' + key
    return (
      !sensitive.has(chat) &&
      (permanent.has(chat) ||
        time >= Math.max(cutoff.get(network + '/') ?? 0, cutoff.get(chat) ?? 0))
    )
  }
  return { sensitive, permanent, retain }
}

// A bounded JSON header and one compact JSON row per line avoid building
// an object graph for hundreds of thousands of messages. The snapshot uses
// a read transaction, leaving the WAL writer available to IRC.
export function collect(
  { database, personal, watches }: Stores,
  settings: Record<string, unknown>,
  history: boolean,
) {
  const { db, sql } = database
  db.exec('BEGIN')
  try {
    const ids = rows(settings.networks, 12).map((row) => row.id)
    const current = sql.all`SELECT id FROM networks ORDER BY rowid`
    check(
      ids.length === current.length && current.every((row, i) => row.id === ids[i]),
      'Networks changed. Try again.',
      409,
    )
    const policies = sql.all`SELECT network,key,days,sensitive,permanent FROM history_policy
      WHERE days>0 OR sensitive=1 OR permanent=1 LIMIT 49153`
    const { sensitive, retain } = limits(policies)
    const allowed = (item: { networkId: string; target?: string }) =>
      !item.target || !sensitive.has(keyOf(item.networkId, item.target))
    const personalData = personal.list()
    const list = watches.list()
    const chats = sql.all`SELECT network,target,hidden FROM chats ORDER BY rowid LIMIT 49153`
    check(chats.length <= 49152 && policies.length <= 49152, tooLarge, 413)
    check(
      withinChatLimit(chats),
      `Close chats until each network has at most ${maxOpenChats} open chats, then try again.`,
      413,
    )
    const reading = history ? readingList(database) : undefined
    // Alert counts are derived from unread history. Restored messages start read.
    if (reading) delete reading.dismissedAlerts
    const header = {
      settings,
      policies,
      chats,
      history,
      notes: personalData.notes.filter((item) => allowed(item) && (!item.messageId || history)),
      snoozes: personalData.snoozes.filter(allowed),
      watches: list.watches.filter(
        (rule) => !rule.networkId || allowed({ ...rule, networkId: rule.networkId }),
      ),
      searches: list.searches,
      reading,
    }
    const meta = Buffer.from(JSON.stringify(header) + '\n')
    check(meta.length <= maxMeta, tooLarge, 413)
    if (!history) return meta
    const data = Buffer.alloc(maxPlain)
    let used = meta.copy(data)
    let count = 0
    const hasMutes = sql.get`SELECT 1 FROM sqlite_schema WHERE name='muted_messages'`
    const muted = hasMutes ? 'id IN (SELECT id FROM muted_messages)' : '0'
    const entries = db.prepare(
      `SELECT id, network, key, time, kind, nick, text, self, highlight, ${muted} AS muted FROM messages ORDER BY id`,
    )
    for (const row of entries.iterate()) {
      if (!retain(String(row.network), String(row.key), Number(row.time))) continue
      const line = JSON.stringify(Object.values(row)) + '\n'
      const bytes = Buffer.byteLength(line)
      check(
        ++count <= maxMessages && bytes - 1 <= maxRowBytes && used + bytes <= maxPlain,
        tooLarge,
        413,
      )
      used += data.write(line, used)
    }
    return data.subarray(0, used)
  } finally {
    db.exec('ROLLBACK')
  }
}

const utf8 = new TextDecoder('utf-8', { fatal: true })
function parse(line: Buffer): unknown {
  try {
    return JSON.parse(utf8.decode(line))
  } catch {
    throw new HttpError(400, badFile)
  }
}
export function contents(data: Buffer) {
  const end = data.indexOf(10)
  check(end > 0 && end < maxMeta, badFile)
  const header = object(parse(data.subarray(0, end)))
  check(typeof header.history === 'boolean' && (header.history || end === data.length - 1), badFile)
  return { header, history: data.subarray(end + 1) }
}

function profiles(database: Database, data: PreparedSettings) {
  const { sql, db } = database
  for (const row of data.networks)
    sql.run`INSERT INTO networks(id,settings) VALUES(${row.id},${Buffer.from(row.settings, 'base64')})`
  for (const row of data.scripts)
    sql.run`INSERT INTO scripts(name,content,autoload,updated_at) VALUES(${row.name},${Buffer.from(row.content, 'base64')},0,${Date.now()})`
  db.exec(
    'CREATE TABLE theme_library(id INTEGER PRIMARY KEY CHECK(id=1),revision INTEGER NOT NULL CHECK(revision>0),library BLOB NOT NULL) STRICT',
  )
  sql.run`INSERT INTO theme_library(id,revision,library) VALUES(1,1,${Buffer.from(data.themes, 'base64')})`
  if (data.preferences) {
    db.exec(
      'CREATE TABLE preferences(id INTEGER PRIMARY KEY CHECK(id=1),settings BLOB NOT NULL) STRICT',
    )
    sql.run`INSERT INTO preferences(id,settings) VALUES(1,${Buffer.from(data.preferences, 'base64')})`
  }
}

function publicText(raw: unknown, max: number) {
  check(
    typeof raw === 'string' && raw.length <= max && raw.isWellFormed() && !/[\0\r\n]/.test(raw),
    badFile,
  )
  return raw
}
function flag(raw: unknown) {
  check(raw === 0 || raw === 1, badFile)
  return raw
}
function historyRows(
  database: Database,
  history: Buffer,
  retain: ReturnType<typeof limits>['retain'],
) {
  const { sql, db } = database
  db.exec(
    'CREATE TABLE IF NOT EXISTS muted_messages(id INTEGER PRIMARY KEY REFERENCES messages ON DELETE CASCADE) STRICT',
  )
  const insert = db.prepare(
    'INSERT INTO messages(id,network,key,time,kind,nick,text,self,highlight) VALUES (?,?,?,?,?,?,?,?,?)',
  )
  let previous = 0
  let count = 0
  for (let at = 0; at < history.length;) {
    const end = history.indexOf(10, at)
    check(end > at && end - at <= maxRowBytes && ++count <= maxMessages, badFile)
    const line = parse(history.subarray(at, end))
    check(Array.isArray(line) && line.length === 10, badFile)
    const id = integer(line[0], previous + 1)
    check(id < Number.MAX_SAFE_INTEGER - 10000000, badFile)
    previous = id
    const network = string(line[1], 'network', 64)
    const key = targetName(line[2])
    const time = integer(line[3])
    check(time <= Date.now() + day && key === ascii(key), badFile)
    if (retain(network, key, time)) {
      insert.run(
        id,
        network,
        key,
        time,
        string(line[4], 'kind', 10),
        publicText(line[5], 256),
        publicText(line[6], 65536),
        flag(line[7]),
        flag(line[8]),
      )
      if (flag(line[9])) sql.run`INSERT INTO muted_messages VALUES(${id})`
    }
    at = end + 1
  }
  // Restored history is read. Do not create pending alerts from old text.
  sql.run`UPDATE chats SET last_id=coalesce((SELECT max(id) FROM messages m WHERE m.network=chats.network AND m.key=chats.key),0)`
  sql.run`UPDATE chats SET read_through=last_id`
}

function reading(database: Database, data: Record<string, unknown>) {
  const { sql, db } = database
  db.exec(`CREATE TABLE IF NOT EXISTS reading_list(
   id INTEGER PRIMARY KEY REFERENCES messages ON DELETE CASCADE,
   bookmark INTEGER NOT NULL DEFAULT 0, due INTEGER NOT NULL DEFAULT 0, handled INTEGER NOT NULL DEFAULT 0
 ) STRICT`)
  const { bookmarks, handled, reminders } = data
  check(
    Array.isArray(bookmarks) &&
      bookmarks.length <= 100 &&
      Array.isArray(handled) &&
      handled.length <= 1000,
    badFile,
  )
  for (const id of bookmarks)
    sql.run`INSERT INTO reading_list(id,bookmark) SELECT id,1 FROM messages WHERE id=${integer(id, 1)} ON CONFLICT(id) DO UPDATE SET bookmark=1`
  for (const id of handled)
    sql.run`INSERT INTO reading_list(id,handled) SELECT id,1 FROM messages WHERE id=${integer(id, 1)} ON CONFLICT(id) DO UPDATE SET handled=1`
  for (const item of rows(reminders, 100)) {
    const due = integer(item.due)
    check(due <= Date.now() + 366 * day, badFile)
    if (due > Date.now())
      sql.run`INSERT INTO reading_list(id,due) SELECT id,${due} FROM messages WHERE id=${integer(item.id, 1)} ON CONFLICT(id) DO UPDATE SET due=excluded.due`
  }
}

export function restore(
  stores: Stores,
  source: ReturnType<typeof contents>,
  prepared: PreparedSettings,
  active: () => boolean,
) {
  const { database, personal, watches } = stores
  const { sql } = database
  const { header, history } = source
  return database.transaction(() => {
    check(canRestore(database), 'Restore requires an empty installation.', 409)
    try {
      profiles(database, prepared)
      const policies = rows(header.policies, 49152)
      const { sensitive, permanent, retain } = limits(policies)
      for (const rule of policies) {
        const network = string(rule.network, 'network', 64)
        const key = ascii(String(rule.key))
        const keep = Number(permanent.has(network + '/' + key))
        sql.run`INSERT INTO history_policy(network,key,days,sensitive,revision,permanent)
          VALUES(${network},${key},${integer(rule.days)},${flag(rule.sensitive)},1,${keep})`
      }
      const hidden: { network: string; key: string }[] = []
      const chats = rows(header.chats, 49152)
      check(withinChatLimit(chats), badFile)
      for (const chat of chats) {
        const network = string(chat.network, 'network', 64)
        const target = targetName(chat.target)
        const key = ascii(target)
        if (flag(chat.hidden)) {
          check(key !== '*', badFile)
          hidden.push({ network, key })
        }
        sql.run`INSERT INTO chats(network,key,target) VALUES(${network},${key},${target})`
      }
      for (const { id } of prepared.networks)
        check(sql.get`SELECT 1 FROM chats WHERE network=${id} AND key='*'`, badFile)
      historyRows(database, history, retain)
      if (header.history) reading(database, object(header.reading))
      const allowed = (row: Record<string, unknown>) =>
        !row.target ||
        !sensitive.has(keyOf(string(row.networkId, 'network', 64), targetName(row.target)))
      // Notes and scoped watches can outlive a pruned chat. Give the normal
      // validators a conversation only for this operation. Keep the original
      // pruned state, including at the archive's maximum chat count.
      function withChat(row: Record<string, unknown>, apply: () => void) {
        const network = string(row.networkId, 'network', 64)
        const target = targetName(row.target)
        const key = ascii(target)
        const { changes } = sql.run`INSERT INTO chats(network,key,target)
          VALUES(${network},${key},${target}) ON CONFLICT(network,key) DO NOTHING`
        apply()
        if (changes) sql.run`DELETE FROM chats WHERE network=${network} AND key=${key}`
      }
      for (const note of rows(header.notes, 256)) {
        if (!allowed(note)) continue
        if (
          note.kind === 'message' &&
          (!header.history ||
            !sql.get`SELECT 1 FROM messages WHERE id=${integer(note.messageId, 1)}`)
        )
          continue
        check(note.kind === 'chat' || note.kind === 'nick' || note.kind === 'message', badFile)
        const save = () => personal.change({ ...note, version: '' })
        if (note.kind === 'chat') withChat(note, save)
        else save()
      }
      for (const row of rows(header.snoozes, 6144)) {
        if (allowed(row) && integer(row.until) > Date.now())
          personal.change({ ...row, kind: 'snooze' })
      }
      for (const { id: _, ...search } of rows(header.searches, 24)) watches.change({ search })
      for (const { id: _, ...watch } of rows(header.watches, 32)) {
        if (!allowed(watch) || (watch.expiresAt && integer(watch.expiresAt) <= Date.now())) continue
        const save = () => watches.change({ watch })
        if (watch.target !== undefined) withChat(watch, save)
        else save()
      }
      for (const { network, key } of hidden)
        sql.run`UPDATE chats SET hidden=1 WHERE network=${network} AND key=${key}`
    } catch (error) {
      if (
        error instanceof HttpError ||
        (error instanceof Error &&
          'code' in error &&
          error.code === 'ERR_SQLITE_ERROR' &&
          'errcode' in error &&
          (Number(error.errcode) & 255) === 19)
      )
        throw new HttpError(400, badFile)
      throw error
    }
    check(active(), 'Sign in to continue.', 401)
    sql.run`UPDATE backup_status SET restored=${Date.now()} WHERE id=1`
  })
}
