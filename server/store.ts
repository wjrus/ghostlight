import { seal, open } from './seal.ts'
import type { DatabaseSync } from 'node:sqlite'
import type {
  AccountPreferences,
  Chat,
  Counts,
  History,
  Message,
  ScriptFile,
  ScriptInfo,
} from '../contract.ts'
import { validChannel } from '../irc-rules.ts'
import { defaultLibrary, parseLibrary, type ThemeLibrary } from '../themes.ts'
import type { SavedNetwork } from './certificates.ts'
import { HistoryPolicies } from './history-policy.ts'
import { Database } from './database.ts'
import { fold as ircFold } from './irc.ts'
import { updatePreferences } from './preferences.ts'
import { check, HttpError } from './validation.ts'

const schema = `
  CREATE TABLE owner (
    id INTEGER PRIMARY KEY CHECK(id = 1),
    password TEXT,
    setup_hash TEXT
  ) STRICT;
  INSERT INTO owner(id) VALUES (1);
  CREATE TABLE sessions (
    hash TEXT PRIMARY KEY,
    expires INTEGER NOT NULL
  ) STRICT;
  CREATE TABLE networks (
    id TEXT PRIMARY KEY,
    settings BLOB NOT NULL
  ) STRICT;
  CREATE TABLE scripts (
    name TEXT PRIMARY KEY,
    content BLOB NOT NULL,
    autoload INTEGER NOT NULL CHECK(autoload IN (0,1)),
    updated_at INTEGER NOT NULL
  ) STRICT;
  CREATE TABLE chats (
    network TEXT NOT NULL REFERENCES networks ON DELETE CASCADE,
    key TEXT NOT NULL,
    target TEXT NOT NULL,
    hidden INTEGER NOT NULL DEFAULT 0,
    read_through INTEGER NOT NULL DEFAULT 0,
    last_id INTEGER NOT NULL DEFAULT 0,
    unread INTEGER NOT NULL DEFAULT 0,
    mentions INTEGER NOT NULL DEFAULT 0,
    PRIMARY KEY(network, key)
  ) STRICT;
  CREATE TABLE messages (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    network TEXT NOT NULL,
    key TEXT NOT NULL,
    time INTEGER NOT NULL,
    kind TEXT NOT NULL CHECK(kind IN ('message','action','notice','event','error','output')),
    nick TEXT NOT NULL,
    text TEXT NOT NULL,
    self INTEGER NOT NULL CHECK(self IN (0,1)),
    highlight INTEGER NOT NULL CHECK(highlight IN (0,1)),
    FOREIGN KEY(network, key) REFERENCES chats ON DELETE CASCADE
  ) STRICT;
  CREATE INDEX chat_history ON messages(network, key, id);
  CREATE INDEX network_history ON messages(network, id);
  PRAGMA user_version = 1;
`

// Never merge recipients that can be distinct on an ASCII-casemapping network.
function fold(target: string) {
  return ircFold(target, 'ascii')
}

type SavedChat = Omit<Chat, 'topic' | 'joined' | 'members'>
type NewMessage = Omit<Message, 'id' | 'time' | 'muted'>
type NewScript = Omit<ScriptFile, 'updatedAt'> & { updatedAt?: number }

function info(row: Record<string, unknown>): ScriptInfo {
  return {
    name: String(row.name),
    autoload: Boolean(row.autoload),
    updatedAt: Number(row.updated_at),
  }
}

// Older stores have no mute ledger. Prepare the appropriate queries once, with
// the same delivery-time decision for partial reads, pruning and scrollback.
function messageQueries(db: DatabaseSync, hasMutes: boolean) {
  const muted = hasMutes ? 'messages.id IN (SELECT id FROM muted_messages)' : '0'
  const rolling =
    'key NOT IN (SELECT key FROM history_policy WHERE network=$network AND permanent=1)'
  const counts = (through: '$through' | 'read_through') => {
    const newer = `FROM messages WHERE messages.network=chats.network
      AND messages.key=chats.key AND messages.id>${through}`
    const unread = `${newer} AND self=0 AND kind IN ('message','action','notice') AND NOT (${muted})`
    return `unread=(SELECT count(*) ${unread}),
      mentions=(SELECT count(*) ${unread} AND highlight=1)`
  }
  return {
    read: db.prepare(`UPDATE chats SET read_through=min(last_id, $through), ${counts('$through')}
      WHERE network=$network AND key=$key AND read_through<$through AND read_through<last_id`),
    // Seek straight to each ordinary chat's expired prefix. A network-wide
    // scan would revisit every saved line in a permanent log on every trim.
    prune: db.prepare(`DELETE FROM messages INDEXED BY chat_history WHERE network=$network
      AND key IN (SELECT key FROM chats WHERE network=$network AND ${rolling}) AND id<=$cutoff`),
    pruneHidden: db.prepare(`DELETE FROM chats WHERE network=$network
      AND hidden=1 AND last_id<=$cutoff AND ${rolling}`),
    trim: db.prepare(`UPDATE chats SET ${counts('read_through')}
      WHERE network=$network AND read_through<$cutoff AND (unread>0 OR mentions>0) AND ${rolling}`),
    recount: db.prepare(`UPDATE chats SET last_id=coalesce((SELECT max(id) FROM messages
      WHERE network=$network AND key=$key),0), ${counts('read_through')}
      WHERE network=$network AND key=$key`),
    history: db.prepare(`SELECT *, ${muted} AS muted FROM messages
      WHERE network=$networkId AND key=$key AND id<$before
      AND ($query='' OR instr(lower(text),lower($query))>0) ORDER BY id DESC LIMIT 101`),
  }
}

export class Store extends Database {
  readonly historyPolicy: HistoryPolicies
  #liveId = 0
  readonly #key: Buffer
  readonly #historyLimit: number
  #pendingTrim = new Map<string, number>()
  #rooms?: AccountPreferences['rooms']
  #muted?: Map<string, Set<string>>
  #queries?: ReturnType<typeof messageQueries>

  constructor(path: string, key: Buffer, historyLimit = 100_000) {
    if (key.length !== 32) throw new Error('Expected a 32-byte storage key')
    super(path, 'initialize')
    this.db.exec('PRAGMA busy_timeout=100')
    this.#key = key
    this.#historyLimit = historyLimit
    const version = this.sql.get`PRAGMA user_version`?.user_version
    if (version === 0) this.transaction(() => this.db.exec(schema))
    else if (version !== 1)
      throw new Error('Unrecognized data format. Check the release and data directory.')
    this.historyPolicy = new HistoryPolicies(this)
  }

  reloadPolicies() {
    this.#muted = undefined
    this.#rooms = undefined
    this.#queries = undefined
    this.#pendingTrim.clear()
    this.historyPolicy.reload()
  }

  recount(network: string, key: string) {
    this.#messages().recount.run({ network, key })
    this.sql
      .run`UPDATE chats SET read_through=min(read_through,last_id) WHERE network=${network} AND key=${key}`
  }

  // Validate an import with the same validators and sealing key as the
  // destination, without changing any live rows or loading an interpreter.
  emptyCopy() {
    return new Store(':memory:', this.#key)
  }

  networks(): { id: string; config: SavedNetwork }[] {
    return this.sql.all`SELECT id, settings FROM networks ORDER BY rowid`.map((row) => {
      const id = String(row.id)
      return {
        id,
        config: JSON.parse(open(this.#key, 'network:' + id, row.settings)) as SavedNetwork,
      }
    })
  }

  saveNetwork(id: string, config: SavedNetwork): void {
    const settings = seal(this.#key, 'network:' + id, JSON.stringify(config))
    this.transaction(() => {
      this.sql.run`INSERT INTO networks(id, settings) VALUES (${id}, ${settings})
        ON CONFLICT(id) DO UPDATE SET settings=excluded.settings`
      this.openChat(id, '*')
      for (const target of config.channels) this.openChat(id, target)
    })
  }

  deleteNetwork(id: string): void {
    this.transaction(() => {
      this.sql.run`DELETE FROM networks WHERE id=${id}`
      const next = structuredClone(this.preferences())
      const order = next.order.filter((item) => item !== id)
      let changed = order.length !== next.order.length || next.mutedNicks?.[id] !== undefined
      delete next.mutedNicks?.[id]
      for (const channels of [next.imagesOnly, next.channelPreviews, next.rooms]) {
        if (!channels) continue
        for (const key of Object.keys(channels)) {
          if (!key.startsWith(id + '/')) continue
          delete channels[key]
          changed = true
        }
      }
      if (changed) this.#writePreferences({ ...next, order })
    })
    this.historyPolicy.reload()
    this.#pendingTrim.delete(id)
  }

  preferences(): AccountPreferences {
    if (!this.sql.get`SELECT 1 FROM sqlite_schema WHERE type='table' AND name='preferences'`)
      return { revision: 0, display: {}, imagesOnly: {}, order: [] }
    const row = this.sql.get`SELECT settings FROM preferences WHERE id=1`
    return JSON.parse(open(this.#key, 'preferences', row?.settings)) as AccountPreferences
  }

  #writePreferences(next: AccountPreferences) {
    if (!next.revision)
      this.db.exec(`CREATE TABLE IF NOT EXISTS preferences (
        id INTEGER PRIMARY KEY CHECK(id=1),
        settings BLOB NOT NULL
      ) STRICT`)
    next.revision++
    const settings = seal(this.#key, 'preferences', JSON.stringify(next))
    this.sql.run`INSERT INTO preferences(id,settings) VALUES (1,${settings})
      ON CONFLICT(id) DO UPDATE SET settings=excluded.settings`
    this.#muted = undefined
  }

  savePreferences(patch: Record<string, unknown>): AccountPreferences {
    return this.transaction(() => {
      const current = this.preferences()
      const ids = this.sql.all`SELECT id FROM networks`.map((row) => String(row.id))
      const next = updatePreferences(current, patch, ids, (id, target) => this.isOpen(id, target))
      if (next === current) return current
      if (
        !Object.keys(current.mutedNicks ?? {}).length &&
        Object.keys(next.mutedNicks ?? {}).length
      ) {
        // Only the first explicit mute needs storage. Keep existing messages
        // untouched and let older versions continue to read the same database.
        this.db.exec(`CREATE TABLE IF NOT EXISTS muted_messages (
          id INTEGER PRIMARY KEY REFERENCES messages(id) ON DELETE CASCADE
        ) STRICT`)
        this.#queries = undefined
      }
      this.#writePreferences(next)
      return next
    })
  }

  // The optional theme library is created on the owner's first save. Existing
  // version-1 installations can start and roll back without rewriting a row.
  themeRevision(): number {
    if (!this.sql.get`SELECT 1 FROM sqlite_schema WHERE type='table' AND name='theme_library'`)
      return 0
    return Number(this.sql.get`SELECT revision FROM theme_library WHERE id=1`?.revision ?? 0)
  }

  themes(): ThemeLibrary {
    if (!this.themeRevision()) return structuredClone(defaultLibrary)
    const row = this.sql.get`SELECT library FROM theme_library WHERE id=1`
    return parseLibrary(JSON.parse(open(this.#key, 'theme-library', row?.library)))
  }

  saveThemes(input: unknown): ThemeLibrary {
    let library: ThemeLibrary
    try {
      library = parseLibrary(input)
    } catch {
      throw new HttpError(
        400,
        'Invalid theme library. Check the theme names, colors and layout settings.',
      )
    }
    return this.transaction(() => {
      check(
        library.revision === this.themeRevision(),
        'Themes changed elsewhere. Reopen Themes before saving.',
        409,
      )
      if (!library.revision) {
        this.db.exec(`CREATE TABLE IF NOT EXISTS theme_library (
          id INTEGER PRIMARY KEY CHECK(id=1),
          revision INTEGER NOT NULL CHECK(revision>0),
          library BLOB NOT NULL
        ) STRICT`)
      }
      library.revision++
      const sealed = seal(this.#key, 'theme-library', JSON.stringify(library))
      this.sql
        .run`INSERT INTO theme_library(id,revision,library) VALUES (1,${library.revision},${sealed})
        ON CONFLICT(id) DO UPDATE SET revision=excluded.revision, library=excluded.library`
      return library
    })
  }

  scripts(): ScriptInfo[] {
    return this.sql.all`SELECT name, autoload, updated_at FROM scripts ORDER BY name`.map(info)
  }

  scriptVersions(name: string): ScriptInfo[] {
    check(this.sql.get`SELECT 1 FROM scripts WHERE name=${name}`, 'Script not found.', 404)
    if (!this.sql.get`SELECT 1 FROM sqlite_schema WHERE name='script_versions'`) return []
    return this.sql
      .all`SELECT name,autoload,updated_at FROM script_versions WHERE name=${name} ORDER BY updated_at DESC LIMIT 10`.map(
      info,
    )
  }

  script(name: string, updatedAt?: number): ScriptFile {
    const row = this.sql.get`SELECT * FROM scripts WHERE name = ${name}`
    check(row, 'Script not found.', 404)
    if (updatedAt !== undefined && Number(row.updated_at) !== updatedAt) {
      check(
        this.scriptVersions(name).some((item) => item.updatedAt === updatedAt),
        'Script revision not found.',
        404,
      )
      const prior = this.sql
        .get`SELECT * FROM script_versions WHERE name=${name} AND updated_at=${updatedAt}`
      check(prior, 'Script revision not found.', 404)
      return {
        ...info(prior),
        content: open(this.#key, 'revision:' + name + ':' + updatedAt, prior.content),
      }
    }
    return { ...info(row), content: open(this.#key, 'script:' + name, row.content) }
  }

  allScripts(): ScriptFile[] {
    return this.sql.all`SELECT * FROM scripts ORDER BY name`.map((row) => ({
      ...info(row),
      content: open(this.#key, 'script:' + row.name, row.content),
    }))
  }

  saveScript({ name, content, autoload, updatedAt }: NewScript, hosted = false): ScriptInfo {
    const existing = this.sql.get`SELECT updated_at FROM scripts WHERE name=${name}`
    const priorTime = Number(existing?.updated_at ?? 0)
    check(
      updatedAt === undefined || updatedAt === priorTime,
      'This script changed elsewhere. Reopen it before saving.',
      409,
    )
    const sizes = this.sql.get`SELECT COUNT(*) AS n, COALESCE(SUM(length(content)-28), 0) AS bytes
      FROM scripts WHERE name <> ${name}`
    check(
      Number(sizes?.n) < 32 && Number(sizes?.bytes) + Buffer.byteLength(content) <= 1024 * 1024,
      'The script library is limited to 32 files and 1 MiB.',
    )
    const sealed = seal(this.#key, 'script:' + name, content)
    const time = Math.max(Date.now(), priorTime + 1)
    this.transaction(() => {
      if (existing) {
        const prior = this.script(name)
        const encrypted = seal(this.#key, 'revision:' + name + ':' + priorTime, prior.content)
        this.db.exec(`CREATE TABLE IF NOT EXISTS script_versions(
          name TEXT NOT NULL REFERENCES scripts(name) ON DELETE CASCADE, updated_at INTEGER NOT NULL, content BLOB NOT NULL,
          autoload INTEGER NOT NULL, PRIMARY KEY(name,updated_at)
        ) STRICT`)
        this.sql
          .run`INSERT INTO script_versions VALUES(${name},${priorTime},${encrypted},${Number(prior.autoload)})`
        // Public workspaces share a bounded tmpfs. Keep the newest half MiB
        // of revisions across files, in addition to the per-file limit.
        if (hosted)
          this.db.exec(`DELETE FROM script_versions WHERE rowid IN (
          SELECT rowid FROM (SELECT rowid, sum(length(content)) OVER
            (ORDER BY updated_at DESC, rowid DESC) AS size FROM script_versions)
          WHERE size > 524288)`)
        this.sql.run`DELETE FROM script_versions WHERE name=${name} AND updated_at NOT IN
        (SELECT updated_at FROM script_versions WHERE name=${name} ORDER BY updated_at DESC LIMIT 10)`
      }
      this.sql
        .run`INSERT INTO scripts(name, content, autoload, updated_at) VALUES (${name}, ${sealed}, ${Number(autoload)}, ${time})
      ON CONFLICT(name) DO UPDATE SET content=excluded.content, autoload=excluded.autoload, updated_at=excluded.updated_at`
    })
    return { name, autoload, updatedAt: time }
  }

  deleteScript(name: string, updatedAt?: number): void {
    if (updatedAt !== undefined) {
      check(
        this.script(name).updatedAt === updatedAt,
        'This script changed elsewhere. Reopen it before deleting.',
        409,
      )
    }
    check(this.sql.run`DELETE FROM scripts WHERE name=${name}`.changes, 'Script not found.', 404)
  }

  chats(network: string): SavedChat[] {
    return this.sql
      .all`SELECT * FROM chats WHERE network=${network} AND hidden=0 ORDER BY rowid`.map((row) => {
      const target = String(row.target)
      const policy = this.historyPolicy.get(network, target)
      return {
        ...(policy && { history: policy }),
        target,
        kind: target === '*' ? 'server' : validChannel(target) ? 'channel' : 'query',
        readThrough: Number(row.read_through),
        lastId: Number(row.last_id),
        unread: Number(row.unread),
        mentions: Number(row.mentions),
      }
    })
  }

  openChat(network: string, target: string): boolean {
    return (
      this.sql
        .run`INSERT INTO chats(network,key,target) VALUES (${network},${fold(target)},${target})
      ON CONFLICT(network,key) DO UPDATE SET hidden=0 WHERE hidden=1`.changes !== 0
    )
  }

  isOpen(network: string, target: string): boolean {
    return Boolean(
      this.sql
        .get`SELECT 1 FROM chats WHERE network=${network} AND key=${fold(target)} AND hidden=0`,
    )
  }

  // An IRC server can introduce arbitrarily many senders. Keep their messages
  // visible in the server console once the sidebar is full. The owner can still
  // explicitly open a conversation, and active chats always keep their routes.
  #boundedTarget(event: NewMessage): NewMessage {
    if (event.self || event.target === '*' || this.isOpen(event.networkId, event.target))
      return event
    if (
      !this.sql
        .get`SELECT 1 FROM chats WHERE network=${event.networkId} AND hidden=0 LIMIT 1 OFFSET 255`
    )
      return event
    return { ...event, target: '*', text: '[' + event.target + '] ' + event.text }
  }

  counts(networkId: string, target: string): Counts {
    const row = this.sql.get`SELECT * FROM chats WHERE network=${networkId} AND key=${fold(target)}`
    check(row, 'Chat not found.', 404)
    return {
      networkId,
      target: String(row.target),
      unread: Number(row.unread),
      mentions: Number(row.mentions),
      readThrough: Number(row.read_through),
      lastId: Number(row.last_id),
    }
  }

  hideChat(network: string, target: string): void {
    check(target !== '*', 'The server window must stay open.')
    this.sql.run`UPDATE chats SET hidden=1, read_through=last_id, unread=0, mentions=0
       WHERE network=${network} AND key=${fold(target)}`
  }

  #messages() {
    return (this.#queries ??= messageQueries(
      this.db,
      Boolean(
        this.sql.get`SELECT 1 FROM sqlite_schema WHERE type='table' AND name='muted_messages'`,
      ),
    ))
  }

  #isMuted(networkId: string, nick: string): boolean {
    if (!this.#muted) {
      const prefs = this.preferences()
      this.#rooms = prefs.rooms
      const lists = prefs.mutedNicks ?? {}
      this.#muted = new Map(
        Object.entries(lists).map(([id, names]) => [id, new Set(names.map(fold))]),
      )
    }
    return this.#muted.get(networkId)?.has(fold(nick)) ?? false
  }

  read(network: string, target: string, through: number): boolean {
    const result = this.#messages().read.run({ network, key: fold(target), through })
    return result.changes !== 0
  }

  append(input: NewMessage, time = Date.now()): { message: Message; changed: boolean } {
    // Check the original recipient before a hidden or overflowing chat
    // could be redirected to the server console. No SQLite write or count.
    const policy = this.historyPolicy.get(input.networkId, input.target)
    if (policy?.sensitive) {
      this.#liveId = Math.max(this.#liveId + 1, Date.now() * 1000)
      return {
        changed: false,
        message: {
          ...input,
          id: this.#liveId,
          time,
          ephemeral: true,
          highlight: false,
          muted: true,
        },
      }
    }
    // An explicitly logged channel must retain its own history even when
    // reopening it would exceed the limit for unsolicited senders.
    const event = policy?.permanent ? input : this.#boundedTarget(input)
    const { networkId, target, kind, nick, text, self } = event
    const key = fold(target)
    const incoming = !self && ['message', 'action', 'notice'].includes(kind)
    const muted = incoming && this.#isMuted(networkId, nick)
    const unread = incoming && !muted
    const room = this.#rooms?.[networkId + '/' + key]
    const highlight =
      !muted &&
      (event.highlight ||
        (incoming &&
          !!room?.highlights.some((word) => text.toLowerCase().includes(word.toLowerCase()))))
    const notify =
      unread &&
      target !== '*' &&
      room?.notifications !== 'none' &&
      (room?.notifications === 'all' || highlight || !validChannel(target))
    return this.transaction(() => {
      const opened = this.openChat(networkId, target)
      const { lastInsertRowid } = this.sql
        .run`INSERT INTO messages(network,key,time,kind,nick,text,self,highlight)
        VALUES (${networkId},${key},${time},${kind},${nick},${text},${Number(self)},${Number(highlight)})`
      const id = Number(lastInsertRowid)
      if (event.lookup) {
        this.db.exec(`CREATE TABLE IF NOT EXISTS message_lookups (
          id INTEGER PRIMARY KEY REFERENCES messages(id) ON DELETE CASCADE,
          type TEXT NOT NULL, lookup_id TEXT NOT NULL
        ) STRICT`)
        this.sql
          .run`INSERT INTO message_lookups VALUES (${id},${event.lookup.type},${event.lookup.id})`
      }
      if (notify) {
        this.db.exec(
          'CREATE TABLE IF NOT EXISTS message_alerts(id INTEGER PRIMARY KEY REFERENCES messages(id) ON DELETE CASCADE) STRICT',
        )
        this.sql.run`INSERT INTO message_alerts VALUES (${id})`
      }
      if (muted) this.sql.run`INSERT INTO muted_messages(id) VALUES (${id})`
      const row = this.sql
        .get`UPDATE chats SET last_id=${id}, unread=unread+${Number(unread)}, mentions=mentions+${Number(unread && highlight)}
        WHERE network=${networkId} AND key=${key} RETURNING target`
      const pending = (this.#pendingTrim.get(networkId) ?? 0) + 1
      let changed = opened
      if (pending >= Math.min(500, this.#historyLimit)) {
        changed = this.trimHistory(networkId).changed || changed
        this.#pendingTrim.set(networkId, 0)
      } else this.#pendingTrim.set(networkId, pending)
      const message: Message = { ...event, target: String(row?.target), time, id, highlight }
      if (muted) message.muted = true
      return { message, changed }
    })
  }

  // Keep the most recent network window plus all earlier logged lines.
  // Also called within the policy transaction when logging is turned off.
  trimHistory(network: string) {
    const oldest = this.sql
      .get`SELECT id FROM messages WHERE network=${network} ORDER BY id DESC LIMIT 1 OFFSET ${this.#historyLimit}`
    if (!oldest) return { removed: 0, changed: false }
    const cutoff = Number(oldest.id)
    const queries = this.#messages()
    const removed = Number(queries.prune.run({ network, cutoff }).changes)
    queries.pruneHidden.run({ network, cutoff })
    const changed = removed > 0 && queries.trim.run({ network, cutoff }).changes !== 0
    return { removed, changed }
  }

  history(networkId: string, target: string, before: number, query: string): History {
    if (this.historyPolicy.get(networkId, target)?.sensitive)
      return { messages: [], hasMore: false }
    const rows = this.#messages().history.all({ networkId, key: fold(target), before, query })
    const messages = rows
      .slice(0, 100)
      .reverse()
      .map((row): Message => ({
        id: Number(row.id),
        networkId,
        target,
        time: Number(row.time),
        kind: row.kind as Message['kind'],
        nick: String(row.nick),
        text: String(row.text),
        self: Boolean(row.self),
        highlight: Boolean(row.highlight),
        ...(row.muted && { muted: true }),
      }))
    return { messages, hasMore: rows.length > 100 }
  }
}
