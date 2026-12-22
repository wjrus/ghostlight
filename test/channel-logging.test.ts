import assert from 'node:assert/strict'
import { randomBytes } from 'node:crypto'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import type { Network } from '../contract.ts'
import { Store } from '../server/store.ts'
import { fixture, network } from './fixture.ts'

const save = {
  action: 'save',
  target: '#FiXTure',
  networkDays: 0,
  days: 0,
  revision: 0,
  sensitive: false,
  eraseExisting: false,
  confirm: true,
}
const line = {
  networkId: 'n',
  target: '#fixture',
  nick: 'Bob',
  kind: 'message' as const,
  text: 'Example',
  self: false,
  highlight: true,
}
const day = 86_400_000

test('logging requires an explicit, current channel choice and rejects incompatible privacy settings', async (t) => {
  const app = await fixture()
  t.after(app.stop)
  const cookie = await app.login()
  const { id: networkId } = (await app.http('network', network, cookie)).json as Network
  app.store.openChat(networkId, 'Bob')
  const change = (patch: object) =>
    app.http('privacy', { ...save, networkId, permanent: true, ...patch }, cookie)
  for (const invalid of [
    { confirm: false },
    { target: 'Bob' },
    { target: '*' },
    { permanent: 1 },
    { permanent: null },
    { permanent: 'true' },
    { days: 30 },
    { sensitive: true },
    { sensitive: true, eraseExisting: true },
    { eraseExisting: true },
  ])
    assert.equal((await change(invalid)).status, 400)
  assert.equal((await change({})).status, 200)
  assert.equal((await change({ permanent: false })).status, 409)
  // Even after fetching fresh state, an older client cannot silently clear a log.
  assert.equal((await change({ permanent: undefined, revision: 1 })).status, 409)
  const state = await app.http('state', undefined, cookie)
  const [saved] = (state.json as { networks: Network[] }).networks
  assert.deepEqual(saved.chats.find((chat) => chat.target === line.target)?.history, {
    days: 0,
    revision: 1,
    sensitive: false,
    permanent: true,
  })
  assert.equal((await change({ permanent: false, revision: 1, days: 7 })).status, 200)
  assert.deepEqual(app.store.historyPolicy.get(networkId, line.target), {
    days: 7,
    revision: 2,
    sensitive: false,
  })
})

test('upgrading old policies leaves them unchanged and a hidden log survives pruning and restart', (t) => {
  const directory = mkdtempSync(join(tmpdir(), 'ghostlight-logs-'))
  t.after(() => rmSync(directory, { recursive: true, force: true }))
  const file = join(directory, 'store.sqlite')
  const key = randomBytes(32)
  const legacy = new Store(file, key)
  legacy.saveNetwork('n', network)
  legacy.historyPolicy.change('n', { ...save, days: 7 })
  legacy.db.exec('ALTER TABLE history_policy DROP COLUMN permanent')
  legacy.close()

  const store = new Store(file, key, 2)
  assert.deepEqual(store.historyPolicy.get('n', line.target), {
    days: 7,
    revision: 1,
    sensitive: false,
  })
  assert.equal(store.sql.get`SELECT 1 FROM sqlite_schema WHERE name='chat_time'`, undefined)
  const local = { ...line, target: '&Local' }
  const first = store.append(local, Date.now() - 8 * day).message
  store.historyPolicy.change('n', {
    ...save,
    target: '&local',
    revision: 1,
    permanent: true,
    networkDays: 1,
  })
  assert.ok(store.sql.get`SELECT 1 FROM sqlite_schema WHERE name='chat_time'`)
  store.hideChat('n', '&LOCAL')
  for (let i = 0; i < 5; i++) store.append(line)
  assert.equal(store.isOpen('n', '&local'), false)
  store.close()

  const restored = new Store(file, key, 2)
  t.after(() => restored.close())
  assert.ok(restored.historyPolicy.get('n', '&LOCAL')?.permanent)
  assert.equal(restored.historyPolicy.expire(Date.now() + 2 * day), 2)
  // A new line still belongs in its existing log when the sidebar is full.
  for (let i = 0; i < 254; i++) restored.openChat('n', 'sender' + i)
  const next = restored.append(local).message
  assert.equal(next.target, local.target)
  assert.equal(restored.isOpen('n', '&local'), true)
  assert.deepEqual(restored.history('n', '&Local', 100, '').messages, [first, next])
  assert.equal(restored.counts('n', '&local').unread, 1)
  restored.deleteNetwork('n')
  assert.equal(restored.sql.get`SELECT count(*) AS n FROM messages`?.n, 0)
  assert.equal(restored.historyPolicy.get('n', '&local'), undefined)
})

test('age and network pruning skip logged lines and counts until logging is explicitly disabled', (t) => {
  const store = new Store(':memory:', randomBytes(32), 3)
  t.after(() => store.close())
  store.saveNetwork('n', network)
  store.saveNetwork('other', network)
  const old = Date.now() - 2 * day
  const first = store.append(line, old).message
  const ordinary = { ...line, target: '#ordinary' }
  store.append(ordinary, old)
  store.append({ ...line, networkId: 'other' }, old)
  const change = { ...save, permanent: true, networkDays: 1 }
  assert.equal(store.historyPolicy.change('n', change).removed, 1)
  const second = store.append(line).message
  // A retained channel can have an unbounded unread backlog. Even a recount
  // that would preserve the same values must skip it on ordinary trims.
  store.db.exec(`CREATE TEMP TRIGGER guard_counts BEFORE UPDATE OF unread,mentions ON chats
    WHEN old.network='n' AND old.key='#fixture'
    BEGIN SELECT RAISE(ABORT, 'Recounted a permanent log'); END`)
  for (let i = 0; i < 6; i++) store.append(ordinary)
  assert.equal(store.historyPolicy.expire(), 0)
  assert.equal(store.counts('n', ordinary.target).unread, 3)
  assert.equal(store.counts('other', line.target).unread, 1)
  assert.deepEqual(store.history('n', line.target, 100, '').messages, [first, second])
  assert.equal(store.counts('n', line.target).mentions, 2)
  store.db.exec('DROP TRIGGER guard_counts')
  // The old line expires by age and the recent line falls outside the window.
  assert.equal(
    store.historyPolicy.change('n', { ...change, permanent: false, revision: 1 }).removed,
    2,
  )
  assert.deepEqual(store.history('n', line.target, 100, '').messages, [])
  assert.equal(store.counts('n', line.target).mentions, 0)
  assert.equal(store.counts('n', line.target).lastId, 0)
})

test('explicit local deletion still works and later messages continue to be logged', (t) => {
  const store = new Store(':memory:', randomBytes(32), 2)
  t.after(() => store.close())
  store.saveNetwork('n', network)
  store.historyPolicy.change('n', { ...save, permanent: true })
  const id = store.append(line, 100).message.id
  store.append(line, 200)
  store.append(line, 300)
  const erase = (scope: string, value: number, revision: number) =>
    store.historyPolicy.change('n', { ...save, action: 'erase', scope, value, revision })
  assert.equal(erase('message', id, 1).removed, 1)
  assert.equal(erase('before', 300, 2).removed, 1)
  assert.equal(erase('all', 0, 3).removed, 1)
  assert.ok(store.historyPolicy.get('n', line.target)?.permanent)
  for (let i = 0; i < 5; i++) store.append(line)
  assert.equal(store.counts('n', line.target).unread, 5)
})
