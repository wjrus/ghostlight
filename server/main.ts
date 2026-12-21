import { randomBytes } from 'node:crypto'
import { existsSync, readFileSync, writeFileSync } from 'node:fs'
import { Store } from './store.ts'
import { createApp } from './app.ts'

process.umask(0o077)
const dbFile = '/data/epic.sqlite'
const keyFile = '/keys/storage.key'
if (!existsSync(keyFile)) {
  if (existsSync(dbFile))
    throw new Error('Restore the matching storage key before using this database.')
  writeFileSync(keyFile, randomBytes(32), { flag: 'wx', mode: 0o600 })
}
const store = new Store(dbFile, readFileSync(keyFile))
const app = createApp(store, { origin: process.env.ORIGIN ?? '', publicDir: '/app/public' })
app.server.listen(8080, '0.0.0.0', () => console.log('EPIC Web listening on port 8080.'))

async function shutdown() {
  await app.stop()
  store.close()
}
process.once('SIGTERM', shutdown)
process.once('SIGINT', shutdown)
