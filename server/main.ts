import { createWeb } from './app.ts'
import { Database, databasePath } from './database.ts'
import { Pastes } from './pastes.ts'
import { Uploads } from './uploads.ts'

process.umask(0o077)
const database = new Database(databasePath())
const uploads = new Uploads('/data/uploads')
const pastes = new Pastes('/data/pastes')
function pruneFiles() {
  void uploads.prune().catch(() => console.error('Could not clean up uploaded images.'))
  void pastes.prune().catch(() => console.error('Could not clean up text pastes.'))
}
pruneFiles()
const cleanup = setInterval(pruneFiles, 60 * 60 * 1000).unref()
const app = createWeb(database, {
  pushKeyFile: '/run/notifications/key',
  communityOrigin:
    process.env.HOSTING === '1' ? process.env.COMMUNITY_ORIGIN || undefined : undefined,
  hostingSocket: process.env.HOSTING === '1' ? '/run/hosting/hosting.sock' : undefined,
  sessionSocket: '/run/sessions/irc.sock',
  origin: process.env.ORIGIN ?? '',
  publicDir: '/app/public',
  uploads,
  pastes,
})
app.server.listen(8080, '0.0.0.0', () => console.log('Ghostlight listening on port 8080.'))

async function shutdown() {
  clearInterval(cleanup)
  await app.stop()
  database.close()
}
process.once('SIGTERM', shutdown)
process.once('SIGINT', shutdown)
