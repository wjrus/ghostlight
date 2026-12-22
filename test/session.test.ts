import assert from 'node:assert/strict'
import { createHash, randomBytes } from 'node:crypto'
import { once } from 'node:events'
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { createServer } from 'node:http'
import type { AddressInfo } from 'node:net'
import { buffer } from 'node:stream/consumers'
import { test, type TestContext } from 'node:test'
import { legacyNamespace } from '../compat.ts'
import { createWeb } from '../server/app.ts'
import { Database, databasePath } from '../server/database.ts'
import { SessionClient } from '../server/session-client.ts'
import { startSessions } from '../server/session-server.ts'
import { Store } from '../server/store.ts'
import { api, origin } from './fixture.ts'

function shared(t: TestContext) {
  const directory = mkdtempSync('/tmp/ghostlight-worker-')
  const file = databasePath(directory)
  assert.equal(file, directory + '/ghostlight.sqlite')
  const socket = directory + '/irc.sock'
  assert.throws(() => new Database(file), /unable to open database/i)
  assert.equal(existsSync(file), false)
  const store = new Store(file, randomBytes(32))
  const database = new Database(file)
  const token = randomBytes(32).toString('hex')
  const digest = createHash('sha256').update(token).digest('hex')
  database.sql.run`INSERT INTO sessions(hash, expires) VALUES (${digest}, ${Date.now() + 60_000})`
  t.after(() => {
    database.close()
    store.close()
    rmSync(directory, { recursive: true, force: true })
  })
  return { store, socket, database, digest, cookie: '__Host-ghostlight=' + token }
}

test('upgrades keep the original SQLite file and WAL, refusing ambiguous volumes', (t) => {
  const directory = mkdtempSync('/tmp/ghostlight-data-')
  t.after(() => rmSync(directory, { recursive: true, force: true }))
  const current = databasePath(directory)
  const previous = directory + '/' + legacyNamespace + '.sqlite'
  const store = new Store(previous, randomBytes(32))
  t.after(() => store.close())
  const session = randomBytes(32).toString('hex')
  store.sql.run`INSERT INTO sessions VALUES(${session},${Date.now() + 60_000})`
  assert.equal(databasePath(directory), previous)
  const web = new Database(databasePath(directory))
  t.after(() => web.close())
  assert.ok(web.active(session))
  assert.equal(existsSync(current), false)
  writeFileSync(current, '')
  assert.throws(() => databasePath(directory), /two databases/)
})

test('the private listener refuses a duplicate IRC owner and validates active sessions', async (t) => {
  const { store, database, socket, digest } = shared(t)
  const sessions = await startSessions(store, socket)
  const client = new SessionClient(socket)
  async function status(session: string) {
    const response = await client.request('/api/state', session)
    await buffer(response)
    return response.statusCode
  }
  try {
    await assert.rejects(startSessions(store, socket), /already running/)
    await client.health()
    assert.equal(await status(''), 401)
    assert.equal(await status(digest), 200)
    database.sql.run`DELETE FROM sessions`
    assert.equal(await status(digest), 401)
  } finally {
    client.stop()
    await sessions.stop()
  }
  writeFileSync(socket, 'fixture')
  await assert.rejects(startSessions(store, socket), /Unexpected session socket path/)
  assert.equal(readFileSync(socket, 'utf8'), 'fixture')
})

test('web reports a missing session service and recovers without losing login or replaying commands', async (t) => {
  const { store, database, socket, cookie, digest } = shared(t)
  const web = createWeb(database, { origin, sessionSocket: socket })
  web.server.listen(0, '127.0.0.1')
  await once(web.server, 'listening')
  const http = api(web.server)
  const { port } = web.server.address() as AddressInfo
  const health = async () => {
    const response = await fetch('http://127.0.0.1:' + port + '/healthz')
    await response.text()
    return response.status
  }
  let attempts = 0
  const interrupted = createServer((request, response) => {
    attempts++
    assert.equal(request.headers.cookie, undefined)
    assert.equal(request.headers['x-ghostlight-session'], digest)
    response.destroy()
  })
  try {
    assert.equal(await health(), 503)
    assert.equal((await http('state', undefined, cookie)).status, 503)
    assert.equal(
      (await http('state', undefined, '', { 'X-Ghostlight-Session': digest })).status,
      401,
    )
    interrupted.listen(socket)
    await once(interrupted, 'listening')
    const result = await http('input', { text: 'fixture' }, cookie, {
      'X-Ghostlight-Session': 'ignored',
    })
    assert.equal(result.status, 503)
    assert.equal(attempts, 1)
    await new Promise<void>((resolve) => interrupted.close(() => resolve()))
    const sessions = await startSessions(store, socket)
    try {
      assert.equal(await health(), 200)
      assert.equal((await http('state', undefined, cookie)).status, 200)
      assert.equal((await http('logout', {}, cookie)).status, 200)
      assert.equal(store.active(digest), false)
    } finally {
      await sessions.stop()
    }
  } finally {
    if (interrupted.listening) interrupted.close()
    await web.stop()
  }
})
