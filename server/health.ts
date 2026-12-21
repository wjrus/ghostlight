import { lstat, statfs } from 'node:fs/promises'
import type { SystemHealth } from '../contract.ts'
import { backupStatus } from './backup-data.ts'
import type { Database } from './database.ts'
import type { SessionClient } from './session-client.ts'
import type { Pastes } from './pastes.ts'
import type { Uploads } from './uploads.ts'

// SQLite provides these figures from its page headers. Avoid counting chat
// rows, running an integrity scan or forcing a WAL checkpoint on the web loop.
async function storage(database: Database): Promise<SystemHealth['database']> {
  const { sql } = database
  if (!sql.get`SELECT 1 FROM owner WHERE id=1`) return null
  const size = Number(sql.get`PRAGMA page_size`?.page_size)
  const bytes = size * Number(sql.get`PRAGMA page_count`?.page_count)
  const reusableBytes = size * Number(sql.get`PRAGMA freelist_count`?.freelist_count)
  const path = database.db.location()
  if (!path) return { bytes, reusableBytes }
  // A transient filesystem error should not hide a successful database read.
  const [availableBytes, walBytes] = await Promise.all([
    statfs(path).then(
      ({ bavail, bsize }) => Math.max(0, bavail * bsize),
      () => undefined,
    ),
    lstat(path + '-wal').then(
      (file) => (file.isFile() ? file.size : undefined),
      (error: NodeJS.ErrnoException) => (error.code === 'ENOENT' ? 0 : undefined),
    ),
  ])
  return { bytes, reusableBytes, availableBytes, walBytes }
}

// The session service checks its own database independently. Failure to
// reach it says nothing about the state of an individual IRC connection.
export async function systemHealth(
  database: Database,
  sessions: Pick<SessionClient, 'health'>,
  uploads?: Uploads,
  streams?: SystemHealth['streams'],
  pastes?: Pastes,
): Promise<SystemHealth> {
  const [sessionService, data] = await Promise.all([
    sessions.health().then(
      () => true,
      () => false,
    ),
    storage(database).catch(() => null),
  ])
  return {
    checkedAt: Date.now(),
    uptimeSeconds: Math.floor(process.uptime()),
    memoryBytes: process.memoryUsage.rss(),
    sessionService,
    backup: backupStatus(database),
    database: data,
    uploads: uploads?.stats(),
    pastes: pastes?.stats(),
    streams,
  }
}
