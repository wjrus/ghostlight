import { existsSync, readFileSync } from 'node:fs'
import { DatabaseSync } from 'node:sqlite'
import { makeSetup } from './setup.ts'

// Reissuing a link replaces its digest only until the owner chooses a password.
export function registerSetup(db: DatabaseSync, digest: string) {
  if (!/^[a-f0-9]{64}$/.test(digest))
    throw new Error('Supply the SHA-256 digest of the setup code on stdin.')
  const result = db
    .prepare('UPDATE owner SET setup_hash=? WHERE id=1 AND password IS NULL')
    .run(digest)
  if (!result.changes) throw new Error('An owner has already completed setup.')
}

export function writeSetup(
  db: DatabaseSync,
  origin: string,
  output: { isTTY?: boolean; write(html: string): void },
) {
  if (output.isTTY) throw new Error('Redirect the setup page to a private HTML file.')
  const { digest, html } = makeSetup(origin)
  registerSetup(db, digest)
  output.write(html)
}

if (import.meta.main) {
  process.umask(0o077)
  const [mode, extra] = process.argv.slice(2)
  if (extra !== undefined || (mode !== undefined && mode !== '--setup-html'))
    throw new Error('Usage: node server/owner.ts [--setup-html]')
  const file = '/data/epic.sqlite'
  if (!existsSync(file)) throw new Error('Start the web service before issuing a setup link.')
  const db = new DatabaseSync(file, { timeout: 5000 })
  try {
    if (mode === '--setup-html') writeSetup(db, process.env.ORIGIN ?? '', process.stdout)
    else registerSetup(db, readFileSync(0, 'utf8').trim())
  } finally {
    db.close()
  }
}
