import { createWeb } from './app.ts'
import { Database } from './database.ts'
import { Uploads } from './uploads.ts'

process.umask(0o077)
const database = new Database('/data/epic.sqlite')
const uploads = new Uploads('/data/uploads')
function pruneImages() {
  void uploads.prune().catch(() => console.error('Could not clean up uploaded images.'))
}
pruneImages()
const cleanup = setInterval(pruneImages, 60 * 60 * 1000).unref()
const app = createWeb(database, {
  pushKeyFile: '/run/notifications/key',
  sessionSocket: '/run/sessions/irc.sock',
  origin: process.env.ORIGIN ?? '',
  publicDir: '/app/public',
  uploads,
})
app.server.listen(8080, '0.0.0.0', () => console.log('EPIC Web listening on port 8080.'))

async function shutdown() {
  clearInterval(cleanup)
  await app.stop()
  database.close()
}
process.once('SIGTERM', shutdown)
process.once('SIGINT', shutdown)
