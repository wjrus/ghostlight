import { randomBytes } from 'node:crypto'
import { existsSync, readFileSync, writeFileSync } from 'node:fs'
import { databasePath } from './database.ts'
import { Store } from './store.ts'
import { startSessions } from './session-server.ts'

process.umask(0o077)
const dbFile = databasePath()
const keyFile = '/keys/storage.key'
if (!existsSync(keyFile)) {
  if (existsSync(dbFile))
    throw new Error('Restore the matching storage key before using this database.')
  writeFileSync(keyFile, randomBytes(32), { flag: 'wx', mode: 0o600 })
}
const store = new Store(dbFile, readFileSync(keyFile))
const sessions = await startSessions(store, '/run/sessions/irc.sock', {
  hostingSocket: process.env.HOSTING === '1' ? '/run/hosting/hosting.sock' : undefined,
  identSocket: '/run/sessions/ident.sock',
})
async function shutdown() {
  await sessions.stop()
  store.close()
}
process.once('SIGTERM', shutdown)
process.once('SIGINT', shutdown)
