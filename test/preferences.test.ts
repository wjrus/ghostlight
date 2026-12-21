import assert from 'node:assert/strict'
import { randomBytes } from 'node:crypto'
import { mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test, type TestContext } from 'node:test'
import type { Network, State } from '../contract.ts'
import { Store } from '../server/store.ts'
import { fixture, network } from './fixture.ts'

test('preferences survive a restart in an encrypted row on an existing database', (t) => {
  const directory = mkdtempSync(join(tmpdir(), 'epic-preferences-'))
  t.after(() => rmSync(directory, { recursive: true, force: true }))
  const file = join(directory, 'test.sqlite')
  const key = randomBytes(32)
  const store = new Store(file, key)
  store.saveNetwork('first', network)
  store.saveNetwork('second', network)
  assert.equal(store.preferences().revision, 0)
  assert.equal(store.sql.get`SELECT 1 FROM sqlite_schema WHERE name='preferences'`, undefined)
  const saved = store.savePreferences({
    display: { previewsCollapsed: true },
    channels: [{ networkId: 'first', target: '#fixture', imagesOnly: true }],
    order: ['second', 'first'],
  })
  store.close()
  assert.ok(!readFileSync(file).includes('previewsCollapsed'))
  const wrongKey = new Store(file, randomBytes(32))
  assert.throws(() => wrongKey.preferences())
  wrongKey.close()
  const reopened = new Store(file, key)
  t.after(() => reopened.close())
  assert.deepEqual(reopened.preferences(), saved)
  assert.deepEqual(
    reopened.networks().map(({ id }) => id),
    ['first', 'second'],
  )
  assert.equal(reopened.sql.get`PRAGMA user_version`?.user_version, 1)
})

async function account(t: TestContext) {
  const app = await fixture()
  t.after(app.stop)
  const cookie = await app.login()
  const save = (patch: object, owner = cookie) => app.http('preferences', patch, owner)
  const state = async () => (await app.http('state', undefined, cookie)).json as State
  async function add(name: string) {
    const result = await app.http('network', { ...network, name }, cookie)
    assert.equal(result.status, 200)
    return (result.json as Network).id
  }
  return { app, cookie, save, state, add }
}

test('different browsers merge independent edits and imports preserve explicit false settings', async (t) => {
  const { app, save, state, add } = await account(t)
  const other = await app.http('login', { password: app.password })
  assert.equal(other.status, 200)
  const first = await add('First')
  const second = await add('Second')
  const channel = { networkId: first, target: '#FiXtUrE', imagesOnly: false }
  const edits = await Promise.all([
    save({ display: { externalPreviews: false }, channels: [channel] }),
    save({ display: { seconds: true, collapseActivity: false } }, other.cookie),
  ])
  assert.deepEqual(
    edits.map(({ status }) => status),
    [200, 200],
  )
  const legacy = {
    importOnly: true,
    display: { externalPreviews: true, imagePreviews: false, seconds: false },
    channels: [first, second].map((networkId) => ({
      networkId,
      target: '#fixture',
      imagesOnly: true,
    })),
  }
  const expected = {
    revision: 3,
    display: {
      externalPreviews: false,
      imagePreviews: false,
      seconds: true,
      collapseActivity: false,
    },
    imagesOnly: { [first + '/#fixture']: false, [second + '/#fixture']: true },
    order: [],
  }
  assert.deepEqual((await save(legacy, other.cookie)).json, expected)
  assert.deepEqual((await save(legacy)).json, expected)
  assert.deepEqual((await state()).preferences, expected)
})

test('network order appends new networks and deleting a network removes only its settings', async (t) => {
  const { app, cookie, save, state, add } = await account(t)
  const first = await add('First')
  const second = await add('Second')
  const order = [second, first]
  const display = { linkPreviews: false }
  const channels = order.map((networkId) => ({ networkId, target: '#fixture', imagesOnly: true }))
  assert.equal((await save({ order, display, channels })).status, 200)
  const third = await add('Third')
  assert.deepEqual(
    (await state()).networks.map((item) => item.id),
    [second, first, third],
  )
  assert.equal((await save({ order })).status, 409)
  assert.equal((await app.http('remove', { networkId: first }, cookie)).status, 200)
  const snapshot = await state()
  assert.deepEqual(
    snapshot.networks.map((item) => item.id),
    [second, third],
  )
  assert.deepEqual(snapshot.preferences, {
    revision: 2,
    display,
    imagesOnly: { [second + '/#fixture']: true },
    order: [second],
  })
})

test('preference patches reject invalid fields, stale channels and invalid order atomically', async (t) => {
  const { app, cookie, save, state, add } = await account(t)
  const networkId = await add('First')
  const channel = { networkId, target: '#fixture', imagesOnly: true }
  const before = (await state()).preferences
  const display = { linkPreviews: false }
  const crossOrigin = await app.http('preferences', { display }, cookie, {
    Origin: 'https://other.example.org',
  })
  assert.equal(crossOrigin.status, 403)
  for (const patch of [
    {},
    { display, unknown: true },
    { display: { notify: true } },
    { display: { linkPreviews: 'false' } },
    { importOnly: 'yes', display },
    { channels: [{ ...channel, target: 'Alice' }] },
    { channels: [{ ...channel, target: '*' }] },
    { channels: [{ ...channel, imagesOnly: 1 }] },
    { channels: Array(101).fill(channel) },
    { order: [networkId, networkId] },
    { order: [networkId], importOnly: true },
  ])
    assert.equal((await save(patch)).status, 400)
  assert.equal((await save({ display, order: ['missing'] })).status, 409)
  const channels = [channel, { ...channel, target: '#missing' }]
  assert.equal((await save({ display, channels })).status, 409)
  assert.equal((await app.http('close', channel, cookie)).status, 200)
  assert.equal((await save({ channels: [channel] })).status, 409)
  assert.deepEqual((await state()).preferences, before)
})
