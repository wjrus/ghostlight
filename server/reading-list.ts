import type { ReadingList } from '../contract.ts'
import type { Database } from './database.ts'
import { check, integer } from './validation.ts'

export function readingList({ sql }: Database): ReadingList {
  const result: ReadingList = { bookmarks: [], reminders: [], handled: [] }
  if (!sql.get`SELECT 1 FROM sqlite_schema WHERE name='reading_list'`) return result
  for (const row of sql.all`SELECT r.* FROM reading_list r JOIN messages m ON m.id=r.id
    WHERE NOT EXISTS(SELECT 1 FROM history_policy p WHERE p.network=m.network AND p.key=m.key AND p.sensitive=1)
    ORDER BY r.id DESC`) {
    const id = Number(row.id)
    if (row.bookmark) result.bookmarks.push(id)
    if (row.due) result.reminders.push({ id, due: Number(row.due) })
    if (row.handled) result.handled.push(id)
  }
  result.reminders.sort((a, b) => a.due - b.due)
  return result
}

export function changeReading(database: Database, body: Record<string, unknown>): ReadingList {
  const id = integer(body.id, 1)
  const { bookmark, due, handled } = body
  check(Object.keys(body).length === 2, 'Choose one action.')
  const { db, sql } = database
  return database.transaction(() => {
    check(
      sql.get`SELECT 1 FROM messages m WHERE id=${id}
      AND NOT EXISTS(SELECT 1 FROM history_policy p WHERE p.network=m.network AND p.key=m.key AND p.sensitive=1)`,
      'Message is no longer available.',
      404,
    )
    db.exec(`CREATE TABLE IF NOT EXISTS reading_list(
      id INTEGER PRIMARY KEY REFERENCES messages(id) ON DELETE CASCADE,
      bookmark INTEGER NOT NULL DEFAULT 0, due INTEGER NOT NULL DEFAULT 0, handled INTEGER NOT NULL DEFAULT 0
    ) STRICT`)
    sql.run`INSERT OR IGNORE INTO reading_list(id) VALUES (${id})`
    if (typeof bookmark === 'boolean')
      sql.run`UPDATE reading_list SET bookmark=${Number(bookmark)} WHERE id=${id}`
    else if (typeof handled === 'boolean') {
      sql.run`UPDATE reading_list SET handled=${Number(handled)} WHERE id=${id}`
      sql.run`UPDATE reading_list SET handled=0 WHERE id IN (SELECT id FROM reading_list WHERE handled=1 ORDER BY id DESC LIMIT -1 OFFSET 1000)`
    } else {
      const when = integer(due)
      check(
        !when || (when > Date.now() && when <= Date.now() + 366 * 86400000),
        'Choose a reminder within the next year.',
      )
      sql.run`UPDATE reading_list SET due=${when} WHERE id=${id}`
    }
    sql.run`DELETE FROM reading_list WHERE bookmark=0 AND due=0 AND handled=0`
    const result = readingList(database)
    check(
      result.bookmarks.length <= 100 && result.reminders.length <= 100,
      'You can keep up to 100 saved messages and 100 reminders.',
    )
    return result
  })
}
