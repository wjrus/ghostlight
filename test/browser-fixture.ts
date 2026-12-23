import { createHash, randomBytes } from 'node:crypto'
import { once } from 'node:events'
import { mkdtempSync, rmSync } from 'node:fs'
import { createServer } from 'node:http'
import type { AddressInfo } from 'node:net'
import type { TestContext } from 'node:test'
import type { Browser } from 'playwright-core'
import { createWeb } from '../server/app.ts'
import { startSessions } from '../server/session-server.ts'
import { Store } from '../server/store.ts'
import { launchBrowser } from './accessibility.ts'

export async function browserFixture(
  t: TestContext,
  seed?: (store: Store) => void,
  hostingSocket?: string,
) {
  const directory = mkdtempSync('/tmp/ghostlight-security-')
  const store = new Store(':memory:', randomBytes(32))
  seed?.(store)
  const socket = directory + '/irc.sock'
  const setup = randomBytes(32).toString('base64url')
  const password = randomBytes(18).toString('hex')
  store.sql.run`UPDATE owner SET setup_hash=${createHash('sha256').update(setup).digest('hex')}`
  const sessions = await startSessions(store, socket, { hostingSocket })
  const reserve = createServer()
  reserve.listen(0, '127.0.0.1')
  await once(reserve, 'listening')
  const port = (reserve.address() as AddressInfo).port
  await new Promise<void>((resolve) => reserve.close(() => resolve()))
  const origin = 'http://localhost:' + port
  const offline = async () => {
    throw new Error('Offline fixture')
  }
  const app = createWeb(store, {
    origin,
    hostingSocket,
    sessionSocket: socket,
    publicDir: 'client/dist',
    fetchPage: offline,
    fetchPreview: offline,
  })
  app.server.listen(port, '127.0.0.1')
  let browser: Browser | undefined
  t.after(async () => {
    await browser?.close()
    await app.stop()
    await sessions.stop()
    store.close()
    rmSync(directory, { recursive: true, force: true })
  })

  browser = await launchBrowser()
  return { origin, browser, setup, password, store }
}
