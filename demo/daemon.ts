import { readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs'
import { setTimeout as sleep } from 'node:timers/promises'
import type { IrcDaemon } from '../contract.ts'
import { HttpError } from '../server/validation.ts'

// Only a fixed daemon ID crosses this volume. The IRC supervisor has no
// access to the control socket, user database or browser sessions.
export function signalDaemon(directory: string, daemon?: IrcDaemon) {
  const path = directory + '/active'
  if (!daemon) return rmSync(path, { force: true })
  writeFileSync(path + '.new', daemon + '\n', { mode: 0o600 })
  renameSync(path + '.new', path)
}

export async function waitForDaemon(directory: string, daemon?: IrcDaemon) {
  const deadline = Date.now() + 15000
  while (Date.now() < deadline) {
    try {
      if (readFileSync(directory + '/ready', 'utf8').trim() === daemon) return
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error
      if (!daemon) return
    }
    await sleep(150)
  }
  throw new HttpError(503, 'The IRC server did not respond. Check the hosting service.')
}
