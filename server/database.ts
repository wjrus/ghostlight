import { readdirSync } from 'node:fs'
import { join } from 'node:path'
import { DatabaseSync, type SQLTagStore } from 'node:sqlite'
import { pathToFileURL } from 'node:url'
import { legacyNamespace } from '../compat.ts'

// Both services must open the same file, including its WAL and shared memory.
// Never move a live database or silently choose between two installations.
export function databasePath(directory = '/data') {
  const current = 'ghostlight.sqlite'
  const previous = legacyNamespace + '.sqlite'
  const files = readdirSync(directory)
  if (!files.includes(previous)) return join(directory, current)
  if (files.includes(current)) throw new Error('Found two databases. Check the data volume.')
  return join(directory, previous)
}

export class Database {
  readonly db: DatabaseSync
  readonly sql: SQLTagStore

  constructor(path: string, mode: 'existing' | 'initialize' = 'existing') {
    // Only the IRC service initializes the database. SQLite's rw mode
    // fails at open if the shared volume is missing the expected file.
    const file = mode === 'existing' ? pathToFileURL(path).href + '?mode=rw' : path
    this.db = new DatabaseSync(file, { timeout: 5000 })
    this.db.exec(
      'PRAGMA journal_mode=WAL; PRAGMA foreign_keys=ON; PRAGMA trusted_schema=OFF; PRAGMA secure_delete=ON;',
    )
    this.sql = this.db.createTagStore()
  }

  active(session: string): boolean {
    return Boolean(
      session &&
      this.sql.get`SELECT 1 FROM sessions WHERE hash=${session} AND expires>${Date.now()}`,
    )
  }

  transaction<T>(work: () => T): T {
    // A portable restore reuses the ordinary mutators inside one outer
    // transaction. Roll back a failing nested operation as a unit.
    const nested = this.db.isTransaction
    this.db.exec(nested ? 'SAVEPOINT nested' : 'BEGIN IMMEDIATE')
    try {
      const result = work()
      this.db.exec(nested ? 'RELEASE nested' : 'COMMIT')
      return result
    } catch (error) {
      this.db.exec(nested ? 'ROLLBACK TO nested; RELEASE nested' : 'ROLLBACK')
      throw error
    }
  }

  close(): void {
    this.db.close()
  }
}
