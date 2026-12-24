import type { DatabaseSync, SQLInputValue } from 'node:sqlite'
import type { History, Message } from '../contract.ts'
import { channelStats } from './history-stats.ts'
import { fold } from './irc.ts'
import { check, integer, string, targetName } from './validation.ts'

const incoming = "m.self=0 AND m.kind IN ('message','action','notice')"
const dm = "c.target!='*' AND substr(c.target,1,1) NOT IN ('#','&')"
const pageSize = 100

function positiveId(value: string | null) {
  check(value && /^\d+$/.test(value), 'Invalid message ID.')
  return integer(Number(value), 1)
}

// Local days may be shorter or longer at daylight saving transitions. Use
// the browser's boundaries so calendar days and transcript headings agree.
// Only the bounded number of placeholders is interpolated into this query.
function calendar(db: DatabaseSync, filters: Filter, raw: string): History {
  check(raw.length <= 512, 'Invalid calendar range.')
  const edges = raw.split(',').map((part) => {
    check(/^\d{1,15}$/.test(part), 'Invalid calendar date.')
    return Number(part)
  })
  check(edges.length >= 2 && edges.length <= 32, 'Choose up to 31 days.')
  for (let i = 1; i < edges.length; i++) {
    const hours = (edges[i]! - edges[i - 1]!) / 3600000
    check(hours >= 20 && hours <= 28, 'Use consecutive local days.')
  }
  filters.add('m.time>=? AND m.time<?', edges[0]!, edges.at(-1)!)
  const thresholds = edges.slice(1)
  const day = thresholds.map((_, i) => 'WHEN m.time<? THEN ' + (i + 1)).join(' ')
  const rows = db
    .prepare(
      `SELECT CASE ${day} END AS day, count(*) AS count, min(id) AS firstId
       FROM messages m WHERE ${filters.clauses.join(' AND ')}
       GROUP BY day ORDER BY day`,
    )
    .all(...thresholds, ...filters.values)
  return {
    activity: rows.map(({ day, count, firstId }) => ({
      day: Number(day),
      count: Number(count),
      firstId: Number(firstId),
    })),
    messages: [],
    hasMore: false,
  }
}

function imageLink(text: string) {
  // Only inspect URLs in the message. Never resolve a hostname or fetch a link.
  for (const [url] of text.matchAll(/https?:\/\/[^\s<>\x00-\x1f]+/gi)) {
    const raw = url.replace(/[),.!?\]'"]+$/, '')
    if (raw.length > 4096 || !URL.canParse(raw)) continue
    const { pathname, searchParams } = new URL(raw)
    const image = /^(?:png|jpe?g|gif|webp)$/i
    if (
      /\.(?:png|jpe?g|gif|webp)$/i.test(pathname) ||
      image.test(searchParams.get('format') ?? '') ||
      image.test(searchParams.get('fm') ?? '')
    )
      return 1
  }
  return 0
}

class Filter {
  readonly clauses: string[] = []
  readonly values: SQLInputValue[] = []

  add(clause: string, ...values: SQLInputValue[]) {
    this.clauses.push(clause)
    this.values.push(...values)
  }

  // Search operators belong to global search only. Preserve the original
  // literal substring semantics of /api/history, including % and _.
  parse(query: string) {
    const literal = query.replace(
      /(^|\s)(from|in|before|after|has):(\S+)/gi,
      (token, space, name, value) => {
        switch (name.toLowerCase()) {
          case 'from':
            this.add('lower(m.nick)=lower(?)', value)
            break
          case 'in':
            this.add('m.key=?', fold(targetName(value), 'ascii'))
            break
          case 'before':
          case 'after': {
            const date = new Date(value + 'T00:00:00Z')
            check(
              /^\d{4}-\d{2}-\d{2}$/.test(value) &&
                Number.isFinite(+date) &&
                date.toISOString().startsWith(value),
              'Use a valid date in YYYY-MM-DD format.',
            )
            this.add(name.toLowerCase() === 'before' ? 'm.time<?' : 'm.time>=?', +date)
            break
          }
          case 'has':
            if (value.toLowerCase() === 'image')
              this.add("instr(m.text,'://')>0 AND has_image(m.text)")
            else if (value.toLowerCase() === 'mention') this.add('m.highlight=1')
            else return token
        }
        return space
      },
    )
    return literal.trim().replace(/ {2,}/g, ' ')
  }
}

export function validateSearch(query: string) {
  new Filter().parse(query)
}

function message(row: Record<string, unknown>): Message {
  const result: Message = {
    id: Number(row.id),
    networkId: String(row.network),
    target: String(row.target),
    time: Number(row.time),
    kind: row.kind as Message['kind'],
    nick: String(row.nick),
    text: String(row.text),
    self: Boolean(row.self),
    highlight: Boolean(row.highlight),
  }
  if (row.muted) result.muted = true
  if (row.lookup_id)
    result.lookup = {
      type: row.type as NonNullable<Message['lookup']>['type'],
      id: String(row.lookup_id),
    }
  return result
}

// A bounded, disposable index in this worker's private TEMP database. Messages
// are immutable and IDs are AUTOINCREMENT. The live join below drops pruned
// rows immediately, even if their trigrams are still in the index.
export class HistoryQuery {
  readonly #db: DatabaseSync
  #low = 0
  #high = 0
  #disabled = false
  #restored = false

  constructor(db: DatabaseSync) {
    this.#db = db
    db.function('has_image', { deterministic: true, directOnly: true }, (text) =>
      imageLink(String(text)),
    )
  }

  // Yield to requests after every batch. Keep the most recent history indexed
  // first and bound growth independently of network count or retention limits.
  warm(): boolean {
    if (this.#disabled) return false
    try {
      const db = this.#db
      const newest = Number(db.prepare('SELECT max(id) AS id FROM messages').get()?.id)
      if (!newest) return false
      if (this.#high) {
        const pages =
          Number(db.prepare('PRAGMA temp.page_count').get()?.page_count) -
          Number(db.prepare('PRAGMA temp.freelist_count').get()?.freelist_count)
        const size = Number(db.prepare('PRAGMA temp.page_size').get()?.page_size)
        if (pages * size >= 24 * 1024 * 1024) {
          if (newest - this.#high < 2000) return false
          this.#low = this.#high = 0
        }
      }
      if (!this.#high) {
        this.#restored = Boolean(
          db.prepare("SELECT 1 FROM sqlite_schema WHERE name='backup_status'").get() &&
          db.prepare('SELECT 1 FROM backup_status WHERE restored>0').get(),
        )
        db.exec(
          "DROP TABLE IF EXISTS temp.trigrams; CREATE VIRTUAL TABLE temp.trigrams USING fts5(text,content='',tokenize='trigram',detail='none',columnsize=0)",
        )
      }
      const newer = this.#high && newest > this.#high
      const batch = db
        .prepare(
          `SELECT min(id) AS low,max(id) AS high FROM (
          SELECT id FROM messages WHERE ${newer ? 'id>? ORDER BY id ASC' : 'id<? ORDER BY id DESC'} LIMIT 128
        )`,
        )
        .get(newer ? this.#high : this.#low || Number.MAX_SAFE_INTEGER)
      if (!batch?.low) return false
      db.prepare(
        'INSERT INTO temp.trigrams(rowid,text) SELECT id,text FROM messages WHERE id BETWEEN ? AND ?',
      ).run(batch.low, batch.high)
      this.#low = Math.min(this.#low || Infinity, Number(batch.low))
      this.#high = Math.max(this.#high, Number(batch.high))
      return true
    } catch {
      // FTS5 is optional. A failed batch cannot affect correctness.
      this.#disabled = true
      this.#high = 0
      return false
    }
  }

  read(path: string, params: URLSearchParams): History {
    this.#db.exec('BEGIN')
    try {
      return this.#query(path, params)
    } finally {
      this.#db.exec('ROLLBACK')
    }
  }

  #query(path: string, params: URLSearchParams): History {
    const db = this.#db
    const global = path === '/api/search'
    check(global || path === '/api/history', 'Not found.', 404)
    if (params.has('stats') || params.has('timeZone')) {
      check(!global, 'Statistics require one channel.')
      return { messages: [], hasMore: false, stats: channelStats(db, params) }
    }
    const tables = db
      .prepare(
        "SELECT name FROM sqlite_master WHERE type='table' AND name IN ('muted_messages','message_lookups','reading_list','history_policy','backup_status')",
      )
      .all()
      .map((row) => row.name)
    const muted = tables.includes('muted_messages')
      ? 'm.id IN (SELECT id FROM muted_messages)'
      : '0'
    const lookup = tables.includes('message_lookups')
    const chats = 'JOIN chats c ON c.network=m.network AND c.key=m.key'
    const from = `FROM messages m ${chats}`
    const fields = `SELECT m.*,c.target,${muted} AS muted${lookup ? ',l.type,l.lookup_id' : ''}`
    const joins = lookup ? 'LEFT JOIN message_lookups l ON l.id=m.id' : ''
    const filters = new Filter()
    if (tables.includes('history_policy'))
      filters.add(
        'NOT EXISTS(SELECT 1 FROM history_policy p WHERE p.network=m.network AND p.key=m.key AND p.sensitive=1)',
      )
    if (!global || params.has('networkId')) {
      const network = string(params.get('networkId'), 'network', 100)
      check(db.prepare('SELECT 1 FROM networks WHERE id=?').get(network), 'Network not found.', 404)
      filters.add('m.network=?', network)
    }
    let text = string(params.get('q') ?? '', 'search text', 256, 0)
    const links = params.has('links')
    const cursors = ['before', 'around', 'after'].filter((name) => params.has(name))
    check(
      cursors.length <= 1 && ((!global && !links) || !cursors.length || cursors[0] === 'before'),
      'Invalid history range.',
    )
    check(!links || (!global && params.get('links') === '1'), 'Invalid links filter.')
    check(
      !params.has('calendar') || (!global && !links && !text && !cursors.length),
      'Invalid calendar filter.',
    )
    let firstUnread: number | undefined
    if (global) {
      if (params.has('ids')) {
        const ids = params.get('ids')!.split(',')
        check(ids.length <= 100, 'Select at most 100 messages.')
        filters.add(`m.id IN (${ids.map(() => '?').join(',')})`, ...ids.map(positiveId))
      } else filters.add('c.hidden=0')
      const mode = params.get('mode') ?? 'all'
      check(['all', 'mentions', 'attention', 'dm'].includes(mode), 'Invalid search mode.')
      const unread = params.get('unread') ?? '0'
      check(unread === '0' || unread === '1', 'Invalid unread filter.')
      if (mode !== 'all' || unread === '1') filters.add(`${incoming} AND NOT (${muted})`)
      if (mode === 'mentions') filters.add('m.highlight=1')
      if (mode === 'dm') filters.add(dm)
      if (mode === 'attention') filters.add(`(m.highlight=1 OR (${dm}))`)
      if (unread === '1') filters.add('m.id>c.read_through')
      const unhandled = params.get('unhandled') ?? '0'
      check(unhandled === '0' || unhandled === '1', 'Invalid handled filter.')
      if (unhandled === '1' && tables.includes('reading_list'))
        filters.add('m.id NOT IN (SELECT id FROM reading_list WHERE handled=1)')
      text = filters.parse(text)
    } else {
      filters.add('m.key=?', fold(targetName(params.get('target')), 'ascii'))
      if (params.has('calendar')) return calendar(db, filters, params.get('calendar')!)
      if (links) {
        // Narrow the candidate set using the existing trigram index. Let
        // the renderer handle URL syntax and media types on a single page.
        filters.add("m.kind IN ('message','notice','action') AND instr(m.text,'://')>0")
      } else {
        const row = db
          .prepare(
            `SELECT m.id ${from} WHERE ${filters.clauses.join(' AND ')}
        AND c.unread>0 AND m.id>c.read_through AND ${incoming} AND NOT (${muted}) ORDER BY m.id LIMIT 1`,
          )
          .get(...filters.values)
        if (row) firstUnread = Number(row.id)
      }
    }
    const before = params.has('before') ? positiveId(params.get('before')) : Number.MAX_SAFE_INTEGER
    if (text) filters.add('instr(lower(m.text),lower(?))>0', text)
    const where = filters.clauses.join(' AND ')
    const rows: Message[] = []
    const fetch = (
      range: string,
      values: SQLInputValue[],
      ascending = false,
      limit = pageSize + 1,
      indexed = false,
    ) => {
      if (limit <= 0) return
      // Stream candidates in descending ID order. Materializing the entire
      // posting list for a common phrase defeats the page limit.
      const source = indexed
        ? `FROM temp.trigrams CROSS JOIN messages m ON m.id=trigrams.rowid ${chats}`
        : from
      const order = indexed ? 'trigrams.rowid' : 'm.id'
      rows.push(
        ...db
          .prepare(
            `${fields} ${source} ${joins} WHERE ${where} AND ${range}
          ORDER BY ${order} ${ascending ? 'ASC' : 'DESC'} LIMIT ?`,
          )
          .all(...filters.values, ...values, limit)
          .map(message),
      )
    }
    if (params.has('around') || params.has('after')) {
      check(!text, 'Context requires an unfiltered chat.')
      const around = params.has('around')
      const id = positiveId(params.get(around ? 'around' : 'after'))
      // Include as many neighbours as possible on either side of a jump.
      if (around) fetch('m.id<?', [id])
      const older = rows.length
      fetch(around ? 'm.id>=?' : 'm.id>?', [id], true)
      const take = Math.min(older, Math.max(pageSize / 2, pageSize - (rows.length - older)))
      const end = older + pageSize - take
      const hasMore = around
        ? older > take
        : Boolean(
            db
              .prepare(`SELECT 1 ${from} WHERE ${where} AND m.id<=? LIMIT 1`)
              .get(...filters.values, id),
          )
      return {
        messages: [...rows.slice(0, take).reverse(), ...rows.slice(older, end)],
        hasMore,
        hasNewer: rows.length > end,
        firstUnread,
      }
    }

    // Never wait for index warmup. Search the uncovered tail and prefix too.
    // Trigrams select candidates only. instr() above verifies the entire
    // literal, including punctuation, against the live row.
    const chars = [...text]
    // The one permitted restore inserts explicit IDs and can reuse the IDs
    // of a deleted network. Check the marker in the same read snapshot.
    // Rebuild outside this rolled-back transaction on the next warm batch.
    const searchable = links || chars.length >= 3
    if (
      searchable &&
      this.#high &&
      !this.#restored &&
      tables.includes('backup_status') &&
      db.prepare('SELECT 1 FROM backup_status WHERE restored>0').get()
    )
      this.#low = this.#high = 0
    if (this.#high && searchable) {
      const quote = (part: string[]) => '"' + part.join('').replaceAll('"', '""') + '"'
      const terms = new Set<string>()
      if (links) terms.add('"://"')
      if (chars.length >= 3) {
        terms.add(quote(chars.slice(0, 3)))
        terms.add(quote(chars.slice(-3)))
      }
      if (before > this.#high) fetch('m.id>? AND m.id<?', [this.#high, before])
      if (before > this.#low)
        fetch(
          'trigrams.rowid<? AND trigrams MATCH ?',
          [before, [...terms].join(' AND ')],
          false,
          pageSize + 1 - rows.length,
          true,
        )
      fetch('m.id<?', [Math.min(before, this.#low)], false, pageSize + 1 - rows.length)
    } else fetch('m.id<?', [before])
    const messages = rows.slice(0, pageSize)
    if (!global) messages.reverse()
    return { messages, hasMore: rows.length > pageSize, ...(firstUnread && { firstUnread }) }
  }
}
