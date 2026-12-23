import { randomBytes } from 'node:crypto'
import { readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs'
import { setTimeout as sleep } from 'node:timers/promises'
import type { IrcDaemon, ServerIdentity } from '../contract.ts'
import { HttpError } from '../server/validation.ts'

// Only the selector and public IRC identity cross this volume. The supervisor has no
// access to the control socket, user database or browser sessions.
export function signalDaemon(directory: string, daemon?: IrcDaemon) {
  const path = directory + '/active'
  if (!daemon) return rmSync(path, { force: true })
  writeFileSync(path + '.new', daemon + '\n', { mode: 0o600 })
  renameSync(path + '.new', path)
}

// Publish a fresh marker last, so the supervisor only reloads complete changes.
export function signalIdentity(directory: string, { networkName, channel, motd }: ServerIdentity) {
  const token = randomBytes(16).toString('hex')
  for (const [file, value] of [
    ['network-name', networkName],
    ['channel', channel],
    ['motd', motd],
    ['identity', token],
  ]) {
    const path = directory + '/' + file
    writeFileSync(path + '.new', value, { mode: 0o600 })
    renameSync(path + '.new', path)
  }
  return token
}

export function waitForDaemon(directory: string, daemon?: IrcDaemon) {
  return waitForMarker(directory + '/ready', daemon, 15000)
}

export function waitForIdentity(directory: string, marker: string) {
  return waitForMarker(directory + '/identity', marker, 11000)
}

async function waitForMarker(path: string, expected: string | undefined, timeout: number) {
  const deadline = Date.now() + timeout
  while (Date.now() < deadline) {
    try {
      if (readFileSync(path, 'utf8').trim() === expected) return
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error
      if (!expected) return
    }
    await sleep(150)
  }
  throw new HttpError(503, 'The IRC server did not respond. Check the hosting service.')
}
