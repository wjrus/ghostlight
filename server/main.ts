import { randomBytes } from 'node:crypto'
import { existsSync, readFileSync, writeFileSync } from 'node:fs'
import { Store } from './store.ts'
import { createApp } from './app.ts'
import { Uploads } from './uploads.ts'

process.umask(0o077)
const dbFile = '/data/epic.sqlite'
const keyFile = '/keys/storage.key'
if (!existsSync(keyFile)) {
  if (existsSync(dbFile))
    throw new Error('Restore the matching storage key before using this database.')
  writeFileSync(keyFile, randomBytes(32), { flag: 'wx', mode: 0o600 })
}
const store = new Store(dbFile, readFileSync(keyFile))
const uploads = new Uploads('/data/uploads')
function pruneImages() {
  void uploads.prune().catch(() => console.error('Could not clean up uploaded images.'))
}
pruneImages()
const cleanup = setInterval(pruneImages, 60 * 60 * 1000).unref()
const app = createApp(store, {
  origin: process.env.ORIGIN ?? '',
  publicDir: '/app/public',
  uploads,
})
app.server.listen(8080, '0.0.0.0', () => console.log('EPIC Web listening on port 8080.'))

async function shutdown() {
  clearInterval(cleanup)
  await app.stop()
  store.close()
}
process.once('SIGTERM', shutdown)
process.once('SIGINT', shutdown)
