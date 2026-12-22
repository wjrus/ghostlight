import assert from 'node:assert/strict'
import { randomBytes } from 'node:crypto'
import { mkdtempSync, rmSync, statSync, utimesSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test, type TestContext } from 'node:test'
import type { SystemHealth } from '../contract.ts'
import { systemHealth } from '../server/health.ts'
import { SessionClient } from '../server/session-client.ts'
import { Store } from '../server/store.ts'
import { Pastes } from '../server/pastes.ts'
import { Uploads } from '../server/uploads.ts'
import { fixture, network } from './fixture.ts'

function temporary(t: TestContext) {
  const directory = mkdtempSync(join(tmpdir(), 'ghostlight-health-'))
  t.after(() => rmSync(directory, { recursive: true, force: true }))
  return directory
}

const image = Buffer.from('UklGRhoAAABXRUJQVlA4TA0AAAAvAAAAEAcQERGIiP4HAA==', 'base64')

test('only a signed-in owner can read health and it contains only aggregate metrics', async (t) => {
  const directory = temporary(t)
  const uploads = new Uploads(directory)
  const { http, login, stop } = await fixture({ uploads })
  t.after(stop)
  assert.equal((await http('health')).status, 401)
  const cookie = await login()
  assert.equal((await http('network', network, cookie)).status, 200)
  const file = await uploads.save(image, 'image/webp')
  const request = () => http('health', undefined, cookie)
  const response = await request()
  assert.equal(response.status, 200)
  assert.equal(response.headers['cache-control'], 'no-store')
  for (const secret of [directory, file, network.host, network.nick, cookie.split('=')[1]])
    assert.ok(!response.raw.includes(secret))
  const data = response.json as SystemHealth
  assert.ok(data.checkedAt > 0 && data.memoryBytes > 0 && data.uptimeSeconds >= 0)
  assert.equal(data.sessionService, true)
  assert.ok(data.database && data.database.bytes > 0)
  assert.equal(data.database.availableBytes, undefined)
  assert.equal(data.streams?.streams, 0)
  assert.equal(data.streams?.replayBytes, 0)
  assert.equal(data.uploads?.usage?.bytes, image.length)
  assert.equal(data.uploads?.usage?.count, 1)
  assert.equal((await http('expire-upload', { name: file }, cookie)).status, 200)
  const after = (await request()).json as SystemHealth
  assert.equal(after.uploads?.usage?.bytes, 0)
  assert.equal(after.uploads?.usage?.count, 0)
  assert.equal((await http('logout', {}, cookie)).status, 200)
  assert.equal((await request()).status, 401)
})

test('disk metrics work independently of IRC and leave the database untouched', async (t) => {
  const path = join(temporary(t), 'data.sqlite')
  const db = new Store(path, randomBytes(32))
  t.after(() => db.close())
  db.db.exec('PRAGMA query_only=ON')
  const wal = statSync(path + '-wal').size
  const data = await systemHealth(db, {
    health: async () => {
      throw new Error('Synthetic failure')
    },
  })
  assert.equal(data.sessionService, false)
  assert.equal(data.uploads, undefined)
  assert.equal(data.database?.walBytes, wal)
  assert.equal(statSync(path + '-wal').size, wal)
  assert.ok(data.database.bytes > 0 && data.database.reusableBytes >= 0)
  assert.ok((data.database.availableBytes ?? -1) >= 0)
  assert.ok(!JSON.stringify(data).includes(path))
  assert.ok(!JSON.stringify(data).includes('Synthetic failure'))
})

test('a session revoked during a health check cannot receive its results', async (t) => {
  const { http, login, stop, store } = await fixture()
  t.after(stop)
  const cookie = await login()
  t.mock.method(SessionClient.prototype, 'health', async () => {
    store.sql.run`DELETE FROM sessions`
  })
  const result = await http('health', undefined, cookie)
  assert.equal(result.status, 401)
  assert.doesNotMatch(result.raw, /uptimeSeconds|memoryBytes/)
})

test('media statistics follow scheduled cleanup, errors, and recovery without starting a scan', async (t) => {
  const path = join(temporary(t), 'uploads')
  writeFileSync(path, 'file in place of directory')
  const uploads = new Uploads(path)
  assert.equal(uploads.stats().usage, undefined)
  await assert.rejects(uploads.prune())
  assert.equal(uploads.stats().cleanupFailed, true)
  rmSync(path)
  const file = await uploads.save(image, 'image/webp')
  assert.equal(uploads.stats().cleanupFailed, false)
  const at = new Date(0)
  utimesSync(join(path, file), at, at)
  assert.equal(uploads.stats().usage?.count, 1)
  await uploads.prune()
  assert.equal(uploads.stats().usage?.count, 0)
  assert.equal(uploads.stats().usage?.removed, 1)
})

test('storage cleanup removes only expired files and reports upcoming paste expiry without private names', async (t) => {
  const dir = temporary(t)
  const uploads = new Uploads(join(dir, 'media')),
    pastes = new Pastes(join(dir, 'text'))
  const { http, login, stop } = await fixture({ uploads, pastes })
  t.after(stop)
  assert.equal((await http('prune-files', {})).status, 401)
  const cookie = await login()
  const expired = await uploads.save(image, 'image/webp')
  const name = await pastes.save(Buffer.from('fixture text'), 1, () => true)
  utimesSync(join(dir, 'media', expired), new Date(0), new Date(0))
  assert.equal((await http('prune-files', {}, cookie)).status, 200)
  const response = await http('health', undefined, cookie)
  assert.equal(response.raw.includes(name), false)
  const data = response.json as SystemHealth
  assert.equal(data.uploads?.usage?.removed, 1)
  assert.equal(data.pastes?.usage?.count, 1)
  assert.equal(data.pastes?.usage?.expiring, 1)
  assert.ok(data.pastes?.usage?.nextExpiry! > Date.now())
  await pastes.expire(name, () => true)
  assert.equal(pastes.stats().usage?.nextExpiry, undefined)
})
