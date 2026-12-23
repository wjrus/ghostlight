import { existsSync, readFileSync } from 'node:fs'
import { createInterface } from 'node:readline'
import type { DatabaseSync } from 'node:sqlite'
import { Writable } from 'node:stream'
import { Access } from './access.ts'
import { passwordHash } from './auth.ts'
import { Database, databasePath } from './database.ts'
import { publicOrigin } from './origin.ts'
import { makeSetup } from './setup.ts'

const alreadySetup = 'An owner has already completed setup.'
type Output = { isTTY?: boolean; write(text: string): void }
type Input = NodeJS.ReadableStream & { isTTY?: boolean; isRaw?: boolean }

// Reissuing a link replaces its digest only until the owner chooses a password.
export function registerSetup(db: DatabaseSync, digest: string) {
  if (!/^[a-f0-9]{64}$/.test(digest))
    throw new Error('Supply the SHA-256 digest of the setup code on stdin.')
  const result = db
    .prepare('UPDATE owner SET setup_hash=? WHERE id=1 AND password IS NULL')
    .run(digest)
  if (!result.changes) throw new Error(alreadySetup)
}

export function writeSetup(db: DatabaseSync, origin: string, output: Output) {
  if (output.isTTY) throw new Error('Redirect the setup page to a private HTML file.')
  const { digest, html } = makeSetup(origin)
  registerSetup(db, digest)
  output.write(html)
}

function requireTerminal(input: Input, output: Output) {
  if (!input.isTTY || !output.isTTY)
    throw new Error('Use an interactive terminal for --create. Remove -T and any redirection.')
}

async function promptPassword(input: Input, output: Output) {
  // Keep raw mode active for both prompts. Discard readline's redraws and
  // disable its history so it never echoes or recalls either entry.
  const silent = new Writable({
    write(_chunk, _encoding, done) {
      done()
    },
  })
  const terminal = createInterface({ input, output: silent, terminal: true, historySize: 0 })
  terminal.once('SIGINT', () => terminal.close())
  terminal.once('SIGTSTP', () => terminal.close())
  try {
    if (!input.isRaw) throw new Error('Could not disable terminal echo. Setup cancelled.')
    output.write('New owner password (at least 12 characters): ')
    let password: string | undefined
    for await (const line of terminal) {
      // Closing stdin can deliver a final partial line without Enter.
      if (!input.isRaw) break
      if (password === undefined) {
        password = line
        output.write('\nConfirm password: ')
      } else {
        if (line !== password) throw new Error('Passwords do not match. Run --create again.')
        return password
      }
    }
    throw new Error('Setup cancelled.')
  } finally {
    terminal.close()
    output.write('\n')
  }
}

export async function createOwner(store: Database, input: Input, output: Output, origin: string) {
  requireTerminal(input, output)
  const address = publicOrigin(origin).origin
  if (!store.sql.get`SELECT 1 FROM owner WHERE id=1 AND password IS NULL`)
    throw new Error(alreadySetup)
  const password = await passwordHash(await promptPassword(input, output))
  // A browser or another command may have finished setup during the prompts
  // or hashing. Claim the account and record the event in one transaction.
  store.transaction(() => {
    const result = store.sql.run`UPDATE owner SET password=${password}, setup_hash=NULL
      WHERE id=1 AND password IS NULL`
    if (!result.changes) throw new Error(alreadySetup)
    new Access(store).record('Account created', 'Server terminal')
  })
  output.write(`Owner account created. Sign in at ${address}\n`)
}

async function main() {
  process.umask(0o077)
  const [mode, extra] = process.argv.slice(2)
  if (extra !== undefined || (mode !== undefined && mode !== '--setup-html' && mode !== '--create'))
    throw new Error('Usage: node server/owner.ts [--setup-html | --create]')
  if (mode === '--create') requireTerminal(process.stdin, process.stdout)
  const file = databasePath()
  if (!existsSync(file)) throw new Error('Start the IRC service before setting up the owner.')
  const store = new Database(file)
  try {
    const origin = process.env.ORIGIN ?? ''
    if (mode === '--create') {
      await createOwner(store, process.stdin, process.stdout, origin)
      if (process.env.HOSTING === '1')
        process.stdout.write('If this address also serves public chat, open /owner to sign in.\n')
    } else if (mode === '--setup-html') writeSetup(store.db, origin, process.stdout)
    else registerSetup(store.db, readFileSync(0, 'utf8').trim())
  } finally {
    store.close()
  }
}

if (import.meta.main) {
  try {
    await main()
  } catch (error) {
    console.error(error instanceof Error ? error.message : 'Owner setup failed.')
    process.exitCode = 1
  }
}
