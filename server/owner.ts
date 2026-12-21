import { DatabaseSync } from 'node:sqlite'
import { readFileSync } from 'node:fs'

// Run in the web container. Only a digest enters the server or the database.
// A new invitation is possible up to the moment a password is first set.
process.umask(0o077)
const digest = readFileSync(0, 'utf8').trim()
if (!/^[a-f0-9]{64}$/.test(digest))
  throw new Error('Supply the SHA-256 digest of the setup code on stdin.')
const db = new DatabaseSync('/data/epic.sqlite', { timeout: 5000 })
const result = db
  .prepare('UPDATE owner SET setup_hash=? WHERE id=1 AND password IS NULL')
  .run(digest)
db.close()
if (!result.changes) throw new Error('An owner has already completed setup.')
